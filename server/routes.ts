import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { generateMCQTest, generateMCQTestBatched, type MCQQuestion } from "./openai";
import { z } from "zod";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { isAuthenticated } from "./auth"; // Our new middleware
import { randomUUID } from "crypto";
import {
  toPublicQuestion,
  GenerationLimiter,
  generationLimitsFromEnv,
  GENERATION_FIELD_LIMITS,
} from "./security";

type JobStatus = "pending" | "completed" | "failed";
interface GenerationJob {
  status: JobStatus;
  userId: string;
  progress: { current: number; total: number };
  result?: { testId: string; attemptId: string };
  error?: string;
  createdAt: number;
}

const generationJobs = new Map<string, GenerationJob>();

const generationLimits = generationLimitsFromEnv(process.env);
const generationLimiter = new GenerationLimiter(generationLimits);
setInterval(() => generationLimiter.sweep(), 5 * 60 * 1000);

function runningJobsFor(userId: string): number {
  let count = 0;
  for (const job of generationJobs.values()) {
    if (job.userId === userId && job.status === "pending") count++;
  }
  return count;
}

// Cleanup jobs older than 30 minutes to prevent memory growth
setInterval(() => {
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const [id, job] of generationJobs.entries()) {
    if (job.createdAt < cutoff) generationJobs.delete(id);
  }
}, 60 * 1000);

export async function registerRoutes(app: Express): Promise<Server> {
  // Password signup and login were removed from the app in April 2026, when
  // sign-in moved to GradPlacifyr, but the endpoints stayed live. They let
  // anyone create an account for any email without proving they own it, and
  // the SSO handler below then reused that account for the real student.
  // They stay closed until AIMCQTest has its own verified signup.
  const closedAuthRoute = (_req: Request, res: Response) => {
    res.status(410).json({
      message: "Password sign-in is no longer available. Sign in with GradPlacifyr.",
    });
  };
  app.post("/api/auth/register", closedAuthRoute);
  app.post("/api/auth/login", closedAuthRoute);

  // SSO endpoint: validates a one-time ticket issued by GradPlacifyr.
  // The frontend calls this after the user lands on /sso?ticket=...
  app.post("/api/auth/sso", async (req, res, next) => {
    try {
      const { ticket } = req.body;
      if (!ticket || typeof ticket !== "string") {
        return res.status(400).json({ message: "Ticket is required." });
      }

      const verifyUrl = process.env.GRADPLACIFYR_VERIFY_URL!;
      const apiKey = process.env.GRADPLACIFYR_INTERNAL_API_KEY!;

      // Server-to-server call: ask GradPlacifyr whether the ticket is valid.
      const gpResponse = await fetch(verifyUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Api-Key": apiKey,
        },
        body: JSON.stringify({ ticket }),
      });

      if (!gpResponse.ok) {
        return res.status(401).json({ message: "Invalid or expired SSO ticket." });
      }

      const gpData = await gpResponse.json() as {
        success: boolean;
        user?: {
          email?: string;
          firstName?: string;
          lastName?: string;
        };
      };

      if (!gpData.success || !gpData.user?.email) {
        return res.status(401).json({ message: "Invalid or expired SSO ticket." });
      }

      const email = gpData.user.email.toLowerCase();

      // Look up the user in our local database; silently create one if absent.
      let user = await storage.getUserByEmail(email);

      if (!user) {
        // SSO users never type this password — it exists only to satisfy the schema.
        const randomHashedPassword = await bcrypt.hash(
          crypto.randomBytes(32).toString("hex"),
          10
        );

        user = await storage.upsertUser({
          email,
          hashedPassword: randomHashedPassword,
          firstName: gpData.user.firstName || null,
          lastName: gpData.user.lastName || null,
        });
      }

      // Establish a local session (strip the hashed password before storing).
      const { hashedPassword, ...userWithoutPassword } = user;

      // Defence-in-depth for Bug 2: if the incoming request already carries
      // a session cookie belonging to a previous user (e.g. Student A left a
      // cookie in the browser and Student B is now SSO-ing in), we must
      // evict that identity before binding the new one. We:
      //   1. req.logout — clears req.user / passport data
      //   2. session.regenerate — issues a brand-new session ID so the old
      //      cookie can never be replayed to impersonate the new user
      //   3. req.login — attaches the SSO user to the fresh session
      // This also prevents session-fixation attacks on the SSO endpoint.
      const finishLogin = () => {
        req.login(userWithoutPassword, (err) => {
          if (err) return next(err);
	  req.session.save((saveErr) => {
	     if (saveErr) return next(saveErr);
             res.json({ message: "SSO login successful", user: userWithoutPassword }); });
        });
      };

      req.logout((logoutErr) => {
        if (logoutErr) return next(logoutErr);
        req.session.regenerate((regenErr) => {
          if (regenErr) return next(regenErr);
          finishLogin();
        });
      });
    } catch (error) {
      console.error("Error in /api/auth/sso:", error);
      next(error);
    }
  });

  app.post("/api/auth/logout", (req, res, next) => {
    req.logout((err) => {
      if (err) {
        return next(err);
      }
      req.session.destroy((destroyErr) => {
        if (destroyErr) {
          return next(destroyErr);
        }
        res.clearCookie("connect.sid");
        res.json({ message: "Logged out successfully" });
      });
    });
  });

  app.get("/api/auth/user", (req: any, res) => {
    if (req.isAuthenticated()) {
      res.json(req.user);
    } else {
      res.status(401).json(null);
    }
  });

  app.post("/api/tests/generate", isAuthenticated, async (req: any, res) => {
  const userId = req.user.id;

  const schema = z.object({
    company: z.string().trim().max(GENERATION_FIELD_LIMITS.company).optional(),
    subject: z.string().trim().min(1).max(GENERATION_FIELD_LIMITS.subject),
    difficulty: z.enum(["easy", "medium", "hard"]),
    numberOfQuestions: z.number().int().min(5).max(50),
    context: z.string().trim().max(GENERATION_FIELD_LIMITS.context).optional(),
  });

  const validation = schema.safeParse(req.body);
  if (!validation.success) {
    return res.status(400).json({ message: "Invalid input" });
  }
  const data = validation.data;

  // Every generation spends LLM budget, so each user gets a few per window,
  // one at a time, and a daily cap counted from the database.
  let createdLastDay: number;
  try {
    createdLastDay = await storage.countTestsCreatedSince(
      userId,
      new Date(Date.now() - 24 * 60 * 60 * 1000),
    );
  } catch (err) {
    console.error("countTestsCreatedSince error:", err);
    return res.status(500).json({ message: "Failed to start test generation" });
  }
  const decision = generationLimiter.tryStart(
    userId,
    runningJobsFor(userId),
    createdLastDay,
  );
  if (!decision.allowed) {
    res.set("Retry-After", String(decision.retryAfterSeconds));
    return res.status(429).json({ message: decision.reason });
  }

  // Create a job and return its ID immediately. Generation runs in background.
  const jobId = randomUUID();
  generationJobs.set(jobId, {
    status: "pending",
    userId,
    progress: { current: 0, total: data.numberOfQuestions },
    createdAt: Date.now(),
  });

  res.json({ jobId, status: "pending" });

  // Fire-and-forget background work. We're past the HTTP cycle now —
  // Cloudflare's 100s limit is no longer relevant.
  (async () => {
    try {
      const generatedQuestions = await generateMCQTestBatched(
        data,
        (count) => {
          const job = generationJobs.get(jobId);
          if (job) job.progress.current = count;
        },
      );

      const test = await storage.createTest({
        userId,
        title: `${data.subject} - ${data.difficulty} ${
          data.company ? `(${data.company})` : ""
        }`,
        company: data.company,
        subject: data.subject,
        difficulty: data.difficulty,
        context: data.context,
        totalQuestions: generatedQuestions.length,
      });

      const questionsData = generatedQuestions.map((q: MCQQuestion) => ({
        testId: test.id,
        questionNumber: q.questionNumber,
        questionText: q.questionText,
        options: [...q.options],
        correctAnswer: q.correctAnswer,
        reasoning: q.reasoning,
      }));
      await storage.createQuestions(questionsData);

      const attempt = await storage.createTestAttempt({
        userId,
        testId: test.id,
      });

      const job = generationJobs.get(jobId);
      if (job) {
        job.status = "completed";
        job.result = { testId: test.id, attemptId: attempt.id };
        job.progress.current = generatedQuestions.length;
      }
    } catch (error: any) {
      console.error("Background generation error:", error);
      const job = generationJobs.get(jobId);
      if (job) {
        job.status = "failed";
        job.error = "Failed to generate test";
      }
    }
  })();
});

// Poll for job status
app.get("/api/tests/generate/:jobId", isAuthenticated, (req: any, res) => {
  const job = generationJobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ message: "Job not found or expired" });
  }
  if (job.userId !== req.user.id) {
    return res.status(403).json({ message: "Forbidden" });
  }

  res.json({
    status: job.status,
    progress: job.progress,
    ...(job.status === "completed" && { result: job.result }),
    ...(job.status === "failed" && { message: job.error }),
  });
});

// Returns every test this user has ever generated, attempted or not.
// Dashboard joins this against /api/attempts to show full history.
app.get("/api/tests", isAuthenticated, async (req: any, res) => {
  try {
    const tests = await storage.getUserTests(req.user.id);
    res.json(tests);
  } catch (err) {
    console.error("getUserTests error:", err);
    res.status(500).json({ message: "Failed to load tests" });
  }
});

  app.get(
    "/api/attempts/:attemptId",
    isAuthenticated,
    async (req: any, res) => {
      try {
        const userId = req.user.id;
        const { attemptId } = req.params;

        const attempt = await storage.getTestAttempt(attemptId);
        if (!attempt) {
          return res.status(404).json({ message: "Test attempt not found" });
        }
        if (attempt.userId !== userId) {
          return res.status(403).json({ message: "Forbidden" });
        }

        const test = await storage.getTest(attempt.testId);
        if (!test) {
          return res.status(404).json({ message: "Test not found" });
        }

        const questions = await storage.getQuestionsByTestId(test.id);

        // The test page never needs the key. Answers and explanations are
        // served only by /results, after the attempt is submitted.
        res.json({
          attemptId: attempt.id,
          testTitle: test.title,
          questions: questions.map(toPublicQuestion),
          startedAt: attempt.startedAt,
        });
      } catch (error) {
        console.error("Error fetching test attempt:", error);
        res.status(500).json({ message: "Failed to fetch test attempt" });
      }
    }
  );

  app.post(
    "/api/attempts/:attemptId/submit",
    isAuthenticated,
    async (req: any, res) => {
      try {
        const userId = req.user.id;
        const { attemptId } = req.params;
        const schema = z.object({
          answers: z.array(
            z.object({
              questionId: z.string(),
              selectedAnswer: z.number().min(0).max(3).nullable(),
            })
          ),
          timeTaken: z.number(),
        });
        const { answers, timeTaken } = schema.parse(req.body);

        const attempt = await storage.getTestAttempt(attemptId);
        if (!attempt) {
          return res.status(404).json({ message: "Test attempt not found" });
        }
        if (attempt.userId !== userId) {
          return res.status(403).json({ message: "Forbidden" });
        }

        const questions = await storage.getQuestionsByTestId(attempt.testId);
        const questionMap = new Map(questions.map((q) => [q.id, q]));

        let correctCount = 0;
        const userAnswersData = answers.map((answer) => {
          const question = questionMap.get(answer.questionId);
          const isCorrect =
            question && answer.selectedAnswer === question.correctAnswer;
          if (isCorrect) correctCount++;

          return {
            attemptId,
            questionId: answer.questionId,
            selectedAnswer: answer.selectedAnswer,
            isCorrect: isCorrect || false,
          };
        });

        await storage.createUserAnswers(userAnswersData); // This uses the variable defined above

        const percentage = Math.round((correctCount / questions.length) * 100);
        const grade =
          percentage >= 90
            ? "A+"
            : percentage >= 85
            ? "A"
            : percentage >= 80
            ? "B+"
            : percentage >= 75
            ? "B"
            : percentage >= 70
            ? "C+"
            : percentage >= 65
            ? "C"
            : percentage >= 60
            ? "D"
            : "F";

        await storage.updateTestAttempt(attemptId, {
          completedAt: new Date(),
          score: correctCount,
          percentage,
          grade,
          timeTaken,
        });

        res.json({
          message: "Test submitted successfully",
          score: correctCount,
          percentage,
          grade,
        });
      } catch (error: any) {
        // This is the typo fix
        console.error("Error submitting test:", error);
        res
          .status(500)
          .json({ message: error.message || "Failed to submit test" });
      }
    }
  );

  app.get("/api/attempts", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const attempts = await storage.getUserAttempts(userId);
      res.json(attempts);
    } catch (error) {
      console.error("Error fetching attempts:", error);
      res.status(500).json({ message: "Failed to fetch test attempts" });
    }
  });

  app.get(
    "/api/attempts/:attemptId/results",
    isAuthenticated,
    async (req: any, res) => {
      try {
        const userId = req.user.id;
        const { attemptId } = req.params;

        const result = await storage.getAttemptWithDetails(attemptId);
        if (!result) {
          return res.status(404).json({ message: "Test results not found" });
        }
        if (result.userId !== userId) {
          return res.status(403).json({ message: "Forbidden" });
        }

        res.json(result);
      } catch (error) {
        console.error("Error fetching results:", error);
        res.status(500).json({ message: "Failed to fetch test results" });
      }
    }
  );

  app.post(
    "/api/tests/:testId/reattempt",
    isAuthenticated,
    async (req: any, res) => {
      try {
        const userId = req.user.id;
        const { testId } = req.params;

        const test = await storage.getTest(testId);
        if (!test) {
          return res.status(404).json({ message: "Test not found" });
        }
        // Only the student who generated a test may start a new attempt on it.
        // Without this, anyone holding a test id could open it with its answers.
        if (test.userId !== userId) {
          return res.status(403).json({ message: "Forbidden" });
        }

        const attempt = await storage.createTestAttempt({
          userId,
          testId: test.id,
        });

        res.json({
          attemptId: attempt.id,
          message: "New attempt created successfully",
        });
      } catch (error: any) {
        console.error("Error creating re-attempt:", error);
        res
          .status(500)
          .json({ message: error.message || "Failed to create re-attempt" });
      }
    }
  );

  const httpServer = createServer(app);
  return httpServer;
}
