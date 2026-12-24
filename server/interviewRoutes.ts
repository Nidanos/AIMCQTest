import express, { type Express } from "express";
import type OpenAI from "openai";
import { z } from "zod";
import { INTERVIEW_QUESTIONS, INTERVIEW_ROUNDS, MAX_TYPED_ANSWER } from "@shared/exam";
import { aiFor } from "./aiKeys";
import { isAuthenticated } from "./auth";
import { handle, HttpError, ownedBy } from "./handle";
import { askNextQuestion, openingQuestion, writeReport } from "./interview";
import { interviewStore } from "./interviewStore";
import { transcribe } from "./llm";
import { once } from "./once";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PER_DAY = Number(process.env.INTERVIEW_MAX_PER_DAY) || 3;
/** Fewer answers than this say too little to evaluate. */
const MIN_ANSWERS = 3;

const newInterview = z.object({
  role: z.string().trim().min(1).max(100),
  company: z.string().trim().max(100).optional(),
  round: z.enum(INTERVIEW_ROUNDS),
  difficulty: z.enum(["easy", "medium", "hard"]),
  background: z.string().trim().max(1500).optional(),
  // The page explains that speech goes to Groq; nothing starts until the candidate agrees
  agreedToVoiceNotice: z.literal(true),
});

const AUDIO_EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "mp4",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
};

export function registerInterviewRoutes(app: Express) {
  app.get("/api/interviews", isAuthenticated, handle((_req, user) => interviewStore.listFor(user.id)));

  app.get("/api/interviews/:id", isAuthenticated, handle(async (req, user) =>
    ownedBy(await interviewStore.get(req.params.id), user.id, "Interview"),
  ));

  app.post("/api/interviews", isAuthenticated, handle(async (req, user) => {
    const { agreedToVoiceNotice: _agreed, ...details } = newInterview.parse(req.body);
    await aiFor(user.id); // no key, no interview
    const today = await interviewStore.countSince(user.id, new Date(Date.now() - DAY_MS));
    if (today >= MAX_PER_DAY) throw new HttpError(429, `You can take ${MAX_PER_DAY} mock interviews a day. Try again tomorrow.`);
    const opening = openingQuestion(user.firstName, details.role, details.company || null);
    return { id: await interviewStore.create({ ...details, userId: user.id }, opening) };
  }));

  // Takes a recording, or { text } from a candidate who types. Sending it again after a failure is safe:
  // an answer that is already saved is kept, and only the missing next question is written.
  app.post(
    "/api/interviews/:id/turns/:turn/answer",
    isAuthenticated,
    express.raw({ type: Object.keys(AUDIO_EXTENSIONS), limit: "5mb" }),
    handle((req, user) => once(`answer:${user.id}:${req.params.id}`, async () => {
      const interview = ownedBy(await interviewStore.get(req.params.id), user.id, "Interview");
      const turn = interview.turns.find((t) => t.turnNumber === Number(req.params.turn));
      if (!turn) throw new HttpError(404, "Question not found");
      if (interview.completedAt) throw new HttpError(409, "This interview is over.");

      const ai = await aiFor(user.id);
      if (turn.answer === null) {
        turn.answer = await readAnswer(ai, req, interview.role);
        await interviewStore.saveAnswer(turn.id, turn.answer);
      }
      if (interview.turns.length === turn.turnNumber && turn.turnNumber < INTERVIEW_QUESTIONS) {
        const question = await askNextQuestion(ai, interview, interview.turns);
        await interviewStore.addTurn(interview.id, turn.turnNumber + 1, question);
      }
      return interviewStore.get(interview.id);
    })),
  );

  app.post("/api/interviews/:id/report", isAuthenticated, handle((req, user) => once(`report:${user.id}:${req.params.id}`, async () => {
    const interview = ownedBy(await interviewStore.get(req.params.id), user.id, "Interview");
    if (!interview.completedAt) {
      const answered = interview.turns.filter((t) => t.answer !== null);
      if (answered.length < MIN_ANSWERS) throw new HttpError(409, `Answer at least ${MIN_ANSWERS} questions to get an evaluation.`);
      const { report, score } = await writeReport(await aiFor(user.id), interview, answered);
      await interviewStore.finish(interview.id, report, score);
    }
    return interviewStore.get(interview.id);
  })));
}

async function readAnswer(ai: OpenAI, req: express.Request, role: string): Promise<string> {
  if (!Buffer.isBuffer(req.body)) {
    return z.object({ text: z.string().trim().min(1).max(MAX_TYPED_ANSWER) }).parse(req.body).text;
  }
  const mime = (req.get("content-type") ?? "").split(";")[0].trim();
  const text = await transcribe(ai, req.body, `answer.${AUDIO_EXTENSIONS[mime]}`, `Job interview for the role of ${role}.`);
  if (!text) throw new HttpError(422, "We couldn't hear an answer. Check your microphone and say it again.");
  return text;
}
