import type { Request, Response } from "express";
import type { User } from "@shared/schema";
import { z } from "zod";
import { aiKeyStore } from "./aiKeyStore";
import { AiUnavailableError, KeyRefusedError } from "./llm";

/** 428 Precondition Required: the page answers it by asking for a Groq key. */
export const NEEDS_KEY = 428;

/** A refusal with its HTTP status. The message is shown to the student. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Finds nothing → 404, someone else's → 403. */
export function ownedBy<T extends { userId: string }>(row: T | undefined, userId: string, what: string): T {
  if (!row) throw new HttpError(404, `${what} not found`);
  if (row.userId !== userId) throw new HttpError(403, "Forbidden");
  return row;
}

type SignedInUser = Omit<User, "hashedPassword">;

/** Wraps a signed-in route: sends what it returns as JSON and turns errors into clear responses. */
export function handle(work: (req: Request, user: SignedInUser) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      res.json(await work(req, req.user as SignedInUser));
    } catch (err) {
      if (err instanceof HttpError) return res.status(err.status).json({ message: err.message });
      if (err instanceof AiUnavailableError) return res.status(err.busy ? 429 : 503).json({ message: err.message });
      if (err instanceof KeyRefusedError) {
        await aiKeyStore
          .markRefused((req.user as SignedInUser).id, err.last4)
          .catch((e: unknown) => console.error("Couldn't mark a key as refused:", e));
        return res.status(NEEDS_KEY).json({ message: err.message });
      }
      if (err instanceof z.ZodError) return res.status(400).json({ message: "Invalid input" });
      console.error(`${req.method} ${req.path} failed:`, err);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  };
}
