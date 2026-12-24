import { and, asc, count, desc, eq, gte, isNull } from "drizzle-orm";
import { interviews, interviewTurns, type InterviewReport, type InterviewWithTurns } from "@shared/schema";
import { db } from "./db";

export const interviewStore = {
  async create(details: typeof interviews.$inferInsert, openingQuestion: string): Promise<string> {
    return db.transaction(async (tx) => {
      const [{ id }] = await tx.insert(interviews).values(details).returning({ id: interviews.id });
      await tx.insert(interviewTurns).values({ interviewId: id, turnNumber: 1, question: openingQuestion });
      return id;
    });
  },

  async get(id: string): Promise<InterviewWithTurns | undefined> {
    const [interview] = await db.select().from(interviews).where(eq(interviews.id, id));
    if (!interview) return undefined;
    const turns = await db
      .select()
      .from(interviewTurns)
      .where(eq(interviewTurns.interviewId, id))
      .orderBy(asc(interviewTurns.turnNumber));
    return { ...interview, turns };
  },

  listFor: (userId: string) =>
    db
      .select({
        id: interviews.id,
        role: interviews.role,
        company: interviews.company,
        round: interviews.round,
        score: interviews.score,
        createdAt: interviews.createdAt,
        completedAt: interviews.completedAt,
      })
      .from(interviews)
      .where(eq(interviews.userId, userId))
      .orderBy(desc(interviews.createdAt)),

  async countSince(userId: string, since: Date): Promise<number> {
    const [row] = await db
      .select({ value: count() })
      .from(interviews)
      .where(and(eq(interviews.userId, userId), gte(interviews.createdAt, since)));
    return row.value;
  },

  async saveAnswer(turnId: string, answer: string) {
    await db.update(interviewTurns).set({ answer }).where(and(eq(interviewTurns.id, turnId), isNull(interviewTurns.answer)));
  },

  async addTurn(interviewId: string, turnNumber: number, question: string) {
    await db.insert(interviewTurns).values({ interviewId, turnNumber, question });
  },

  async finish(id: string, report: InterviewReport, score: number) {
    await db.update(interviews).set({ report, score, completedAt: new Date() }).where(eq(interviews.id, id));
  },
};

export type InterviewListItem = Awaited<ReturnType<typeof interviewStore.listFor>>[number];
