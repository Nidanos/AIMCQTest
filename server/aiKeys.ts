// Each student's papers, marking and interviews run on their own free Groq key.
// The key is opened only here, and never returned, logged or put in a message.
import type { Express } from "express";
import type OpenAI from "openai";
import { z } from "zod";
import type { AiKeyView } from "@shared/schema";
import { aiKeyStore } from "./aiKeyStore";
import { isAuthenticated } from "./auth";
import { handle, HttpError, NEEDS_KEY } from "./handle";
import { checkKey, clientFor } from "./llm";
import { open, seal } from "./secretBox";
import { GenerationLimiter } from "./security";

/** 32 random bytes in base64. Without it a production server refuses to start, and the old version stays live. */
export function readSecret(value: string | undefined, required: boolean): Buffer | undefined {
  if (!value && !required) return undefined;
  const secret = Buffer.from(value ?? "", "base64");
  if (secret.length !== 32) throw new Error("AI_KEY_SECRET must be 32 random bytes in base64 (openssl rand -base64 32)");
  return secret;
}
const SECRET = readSecret(process.env.AI_KEY_SECRET, process.env.NODE_ENV === "production");

/** The AI client for a student, or a 428 that makes the page ask for a key. */
export async function aiFor(userId: string): Promise<OpenAI> {
  const key = await aiKeyStore.find(userId);
  if (!key) throw new HttpError(NEEDS_KEY, "Add your free Groq key to continue.");
  if (key.refused) throw new HttpError(NEEDS_KEY, "Groq refused your key. Add a new one to continue. Your work is saved.");
  if (!SECRET) throw new HttpError(503, "This server can't use AI keys yet.");
  try {
    return clientFor(open(key.sealedKey, SECRET, userId));
  } catch {
    // Sealed with another AI_KEY_SECRET
    await aiKeyStore.markRefused(userId, key.last4);
    throw new HttpError(NEEDS_KEY, "Please add your Groq key again. Your work is saved.");
  }
}

async function view(userId: string): Promise<AiKeyView | null> {
  const key = await aiKeyStore.find(userId);
  return key ? { last4: key.last4, refused: key.refused, addedAt: key.addedAt } : null;
}

const newKey = z.object({ apiKey: z.string().trim().max(200) });
const KEY_SHAPE = /^gsk_[A-Za-z0-9]{20,}$/;

/** Stops the form from being used to test stolen keys. */
const checks = new GenerationLimiter({ maxPerWindow: 5, windowMs: 10 * 60 * 1000, maxConcurrent: 1, maxPerDay: Infinity });
setInterval(() => checks.sweep(), 5 * 60 * 1000).unref();

export function registerAiKeyRoutes(app: Express) {
  app.get("/api/me/ai-key", isAuthenticated, handle((_req, user) => view(user.id)));

  app.put("/api/me/ai-key", isAuthenticated, handle(async (req, user) => {
    const { apiKey } = newKey.parse(req.body);
    if (!SECRET) throw new HttpError(503, "This server can't store AI keys yet.");
    if (!KEY_SHAPE.test(apiKey)) throw new HttpError(422, "That isn't a Groq key. Groq keys start with gsk_. Copy the whole key and try again.");
    if (!checks.tryStart(user.id, 0, 0).allowed) throw new HttpError(429, "Too many tries. Please wait 10 minutes.");
    const problem = await checkKey(apiKey);
    if (problem) throw new HttpError(422, problem);
    await aiKeyStore.save(user.id, seal(apiKey, SECRET, user.id), apiKey.slice(-4));
    return view(user.id);
  }));

  app.delete("/api/me/ai-key", isAuthenticated, handle(async (_req, user) => {
    await aiKeyStore.remove(user.id);
    return null;
  }));
}
