import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { z } from "zod";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { aiFor, registerAiKeyRoutes } from "./aiKeys";
import { isAuthenticated } from "./auth"; // Our new middleware
import { companyPattern, OFFERED_FORMATS, paperPlan, questionsThrough, SECTIONS } from "@shared/exam";
import type { Test, TestAttempt } from "@shared/schema";
import { finalResult, gradeAnswers, secondsTaken, sectionClock } from "./grading";
import { handle, HttpError, ownedBy } from "./handle";
import { registerInterviewRoutes } from "./interviewRoutes";
import { firstGroup, markAnswers } from "./marking";
import { countRunning, once } from "./once";
import { writeNextQuestions } from "./papers";
import { exchangeSsoTicket } from "./sso";
import {
  toPublicQuestion,
  GenerationLimiter,
  generationLimitsFromEnv,
  GENERATION_FIELD_LIMITS,
} from "./security";

const generationLimits = generationLimitsFromEnv(process.env);
const generationLimiter = new GenerationLimiter(generationLimits);
setInterval(() => generationLimiter.sweep(), 5 * 60 * 1000);

const newTest = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("objective"),
    subject: z.string().trim().min(1).max(GENERATION_FIELD_LIMITS.subject),
    difficulty: z.enum(["easy", "medium", "hard"]),
    numberOfQuestions: z.number().int().min(5).max(50),
    context: z.string().trim().max(GENERATION_FIELD_LIMITS.context).optional(),
  }),
  // A company paper is fixed: nothing else to choose
  z.object({ format: z.enum(OFFERED_FORMATS).exclude(["objective"]) }),
]);

/** The clock of a running attempt: one for the whole paper, or one for the section being sat. */
function clockOf(test: Test, attempt: TestAttempt) {
  if (attempt.sectionStarts) return sectionClock(paperPlan(test.format, test.totalQuestions).sections, attempt.sectionStarts);
  const secondsElapsed = secondsTaken(attempt.startedAt ?? new Date(), test.durationMinutes);
  return { index: null, secondsElapsed, secondsLeft: test.durationMinutes === null ? null : test.durationMinutes * 60 - secondsElapsed };
}

const submission = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string(),
        selectedAnswer: z.number().int().min(0).max(3).nullish(),
        answerText: z.string().max(SECTIONS.problem.maxAnswer).nullish(),
      }),
    )
    .max(100),
});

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
      // Ask GradPlacifyr whether the ticket is valid (server to server), then
      // find or create the local account for the email it vouches for.
      const result = await exchangeSsoTicket(req.body?.ticket, {
        verifyUrl: process.env.GRADPLACIFYR_VERIFY_URL!,
        apiKey: process.env.GRADPLACIFYR_INTERNAL_API_KEY!,
        fetch,
        findUserByEmail: (email) => storage.getUserByEmail(email),
        createUser: async ({ email, firstName, lastName }) =>
          storage.upsertUser({
            email,
            // SSO users never type this password; it exists only to satisfy the schema.
            hashedPassword: await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10),
            firstName,
            lastName,
          }),
      });
      if (!result.ok) {
        return res.status(result.status).json({ message: result.message });
      }
      const user = result.user;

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

  // Saves the plan of a paper. Its questions are written by /build, a few at a time.
  app.post("/api/tests/generate", isAuthenticated, handle(async (req, user) => {
    const data = newTest.parse(req.body);
    await aiFor(user.id); // no key, no paper

    // Every paper spends LLM budget, so each user gets a few per window,
    // one at a time, and a daily cap counted from the database.
    const decision = generationLimiter.tryStart(
      user.id,
      countRunning(`build:${user.id}:`),
      await storage.countTestsCreatedSince(user.id, new Date(Date.now() - 24 * 60 * 60 * 1000)),
    );
    if (!decision.allowed) throw new HttpError(429, decision.reason);

    const pattern = companyPattern(data.format);
    const plan = paperPlan(data.format, data.format === "objective" ? data.numberOfQuestions : 0);
    const test = await storage.createTest({
      userId: user.id,
      ...(data.format === "objective"
        ? { title: `${data.subject} - ${data.difficulty}`, subject: data.subject, difficulty: data.difficulty, context: data.context }
        : { title: pattern!.label, subject: pattern!.label, difficulty: "medium", company: pattern!.company }),
      format: data.format,
      totalQuestions: plan.totalQuestions,
      durationMinutes: plan.minutes,
    });
    return { testId: test.id };
  }));

  app.get("/api/tests/:testId", isAuthenticated, handle(async (req, user) => {
    const test = ownedBy(await storage.getTest(req.params.testId), user.id, "Test");
    return { ...test, questionsReady: (await storage.getQuestionsByTestId(test.id)).length };
  }));

  // Writes the next few questions inside this request and saves them. The page calls it until the
  // paper is complete, so a reload or a failed call carries on from what is already saved.
  app.post("/api/tests/:testId/build", isAuthenticated, handle((req, user) =>
    once(`build:${user.id}:${req.params.testId}`, async () => {
      const test = ownedBy(await storage.getTest(req.params.testId), user.id, "Test");
      const ready = (await storage.getQuestionsByTestId(test.id)).length;
      const written = await writeNextQuestions(await aiFor(user.id), test, ready, await storage.getRecentQuestionTexts(user.id, test.subject));
      await storage.createQuestions(written.map((q) => ({ ...q, testId: test.id })));
      return { ...test, questionsReady: ready + written.length };
    }),
  ));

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

  // The test page never gets the answer key. Answers and explanations are served only by /results,
  // after the attempt is submitted, and the questions of a later section only once it has started.
  app.get("/api/attempts/:attemptId", isAuthenticated, handle(async (req, user) => {
    const attempt = ownedBy(await storage.getTestAttempt(req.params.attemptId), user.id, "Test attempt");
    const test = ownedBy(await storage.getTest(attempt.testId), user.id, "Test");
    const { index, ...clock } = clockOf(test, attempt);
    const { sections } = paperPlan(test.format, test.totalQuestions);
    const opened = index === null ? Infinity : questionsThrough(sections, index);
    const questions = await storage.getQuestionsByTestId(test.id);
    return {
      attemptId: attempt.id,
      testId: test.id,
      testTitle: test.title,
      format: test.format,
      totalQuestions: test.totalQuestions,
      questions: questions.filter((q) => q.questionNumber <= opened).map(toPublicQuestion),
      completed: attempt.completedAt !== null,
      sectionIndex: index, // null when the paper has one clock
      // Seconds, not a clock time, so a wrong clock on the student's device doesn't matter
      ...clock,
    };
  }));

  // Opens the next section and starts its clock. The one before it can't be opened again.
  app.post("/api/attempts/:attemptId/sections/:index/start", isAuthenticated, handle((req, user) =>
    once(`section:${req.params.attemptId}`, async () => {
      const attempt = ownedBy(await storage.getTestAttempt(req.params.attemptId), user.id, "Test attempt");
      const test = ownedBy(await storage.getTest(attempt.testId), user.id, "Test");
      const { sections } = paperPlan(test.format, test.totalQuestions);
      const index = Number(req.params.index), starts = attempt.sectionStarts ?? [];
      if (attempt.completedAt || !sections[index] || index > starts.length) throw new HttpError(409, "This section can't be started.");
      if (index < starts.length) return { sectionIndex: starts.length - 1 }; // a second click
      const ready = (await storage.getQuestionsByTestId(test.id)).length;
      if (ready < questionsThrough(sections, index)) throw new HttpError(409, "This section is still being written.");
      await storage.saveSectionStarts(attempt.id, [...starts, Date.now()]);
      return { sectionIndex: index };
    }),
  ));

  app.post("/api/attempts/:attemptId/submit", isAuthenticated, handle(async (req, user) => {
    const { answers } = submission.parse(req.body);
    const attempt = ownedBy(await storage.getTestAttempt(req.params.attemptId), user.id, "Test attempt");
    const test = ownedBy(await storage.getTest(attempt.testId), user.id, "Test");
    const questions = await storage.getQuestionsByTestId(test.id);
    if (attempt.sectionStarts && attempt.sectionStarts.length < paperPlan(test.format, test.totalQuestions).sections.length) {
      throw new HttpError(409, "Finish every section before you submit.");
    }
    const graded = gradeAnswers(questions, answers);
    const result = finalResult(questions, graded);

    // Results show the answer key, so only the first submission counts.
    const saved = await storage.completeAttempt(
      attempt.id,
      {
        completedAt: new Date(),
        timeTaken: clockOf(test, attempt).secondsElapsed,
        ...result,
      },
      graded.map((answer) => ({ attemptId: attempt.id, ...answer })),
    );
    if (!saved) throw new HttpError(409, "This test was already submitted.");
    return { message: "Test submitted successfully", marked: result !== null, ...result };
  }));

  // Marks the next few written answers and saves the marks. The results page calls it until none
  // are left, so nothing is lost or marked twice if a call fails.
  app.post("/api/attempts/:attemptId/mark", isAuthenticated, handle((req, user) =>
    once(`mark:${req.params.attemptId}`, async () => {
      const attempt = ownedBy(await storage.getAttemptWithDetails(req.params.attemptId), user.id, "Test attempt");
      if (!attempt.completedAt) throw new HttpError(409, "Submit the test first.");
      if (attempt.percentage !== null) return { remaining: 0 };

      const unmarked = attempt.userAnswers.filter((a) => a.marksAwarded === null);
      const marks = unmarked.length > 0 ? await markAnswers(await aiFor(user.id), firstGroup(unmarked)) : [];
      await storage.saveMarks(marks);

      const marksById = new Map(marks.map((m) => [m.id, m.marksAwarded]));
      const result = finalResult(
        attempt.userAnswers.map((a) => a.question),
        attempt.userAnswers.map((a) => ({ marksAwarded: marksById.get(a.id) ?? a.marksAwarded })),
      );
      if (result) await storage.finishMarking(attempt.id, result);
      return { remaining: unmarked.length - marks.length };
    }),
  ));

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

  // Starts the clock on a new attempt. Only the student who made a test may take it:
  // otherwise anyone holding a test id could open it with its answers.
  app.post("/api/tests/:testId/reattempt", isAuthenticated, handle(async (req, user) => {
    const test = ownedBy(await storage.getTest(req.params.testId), user.id, "Test");
    const ready = (await storage.getQuestionsByTestId(test.id)).length;
    const { sections, timedBySection } = paperPlan(test.format, test.totalQuestions);
    // Later sections can still be written while the first one is sat
    const needed = timedBySection ? questionsThrough(sections, 0) : test.totalQuestions;
    if (ready < needed) throw new HttpError(409, "This paper isn't ready yet.");
    const startedAt = new Date();
    const attempt = await storage.createTestAttempt({
      userId: user.id,
      testId: test.id,
      startedAt,
      sectionStarts: timedBySection ? [startedAt.getTime()] : null,
    });
    return { attemptId: attempt.id, message: "New attempt created successfully" };
  }));

  registerAiKeyRoutes(app);
  registerInterviewRoutes(app);

  const httpServer = createServer(app);
  return httpServer;
}
