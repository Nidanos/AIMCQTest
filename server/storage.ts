import {
  users,
  tests,
  questions,
  testAttempts,
  userAnswers,
  type User,
  type UpsertUser,
  type Test,
  type InsertTest,
  type Question,
  type InsertQuestion,
  type TestAttempt,
  type InsertTestAttempt,
  type UserAnswer,
  type InsertUserAnswer,
  type TestWithQuestions,
  type AttemptWithDetails,
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, gte, count, isNull, sql } from "drizzle-orm";

export interface IStorage {
  // User operations
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  upsertUser(user: UpsertUser): Promise<User>;

  // Test operations
  createTest(test: InsertTest): Promise<Test>;
  getTest(id: string): Promise<Test | undefined>;
  getTestWithQuestions(id: string): Promise<TestWithQuestions | undefined>;
  getUserTests(userId: string): Promise<Test[]>;
  countTestsCreatedSince(userId: string, since: Date): Promise<number>;

  // Question operations
  createQuestions(questions: InsertQuestion[]): Promise<Question[]>;
  getQuestionsByTestId(testId: string): Promise<Question[]>;
  getRecentQuestionTexts(userId: string, subject: string): Promise<string[]>;

  // Test attempt operations
  createTestAttempt(attempt: InsertTestAttempt): Promise<TestAttempt>;
  getTestAttempt(id: string): Promise<TestAttempt | undefined>;
  completeAttempt(
    id: string,
    result: Partial<TestAttempt>,
    answers: InsertUserAnswer[]
  ): Promise<boolean>;
  saveSectionStarts(attemptId: string, sectionStarts: number[]): Promise<void>;
  saveMarks(marks: Pick<UserAnswer, "id" | "marksAwarded" | "feedback">[]): Promise<void>;
  finishMarking(attemptId: string, result: Partial<TestAttempt>): Promise<void>;
  getUserAttempts(userId: string): Promise<(TestAttempt & { test: Test })[]>;
  getAttemptWithDetails(id: string): Promise<AttemptWithDetails | undefined>;

  // User answer operations
  getUserAnswersByAttempt(attemptId: string): Promise<UserAnswer[]>;
}

export class DatabaseStorage implements IStorage {
  // User operations
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  }

  async upsertUser(userData: UpsertUser): Promise<User> {
    const { id, ...updateData } = userData;
    const [user] = await db
      .insert(users)
      .values(userData)
      .onConflictDoUpdate({
        target: users.id,
        set: {
          ...updateData,
          updatedAt: new Date(),
        },
      })
      .returning();
    return user;
  }

  // Test operations
  async createTest(testData: InsertTest): Promise<Test> {
    const [test] = await db.insert(tests).values(testData).returning();
    return test;
  }

  async getTest(id: string): Promise<Test | undefined> {
    const [test] = await db.select().from(tests).where(eq(tests.id, id));
    return test;
  }

  async getTestWithQuestions(
    id: string
  ): Promise<TestWithQuestions | undefined> {
    const [test] = await db.select().from(tests).where(eq(tests.id, id));
    if (!test) return undefined;

    const questionsList = await db
      .select()
      .from(questions)
      .where(eq(questions.testId, id))
      .orderBy(questions.questionNumber);

    return {
      ...test,
      questions: questionsList,
    };
  }

  async getUserTests(userId: string): Promise<Test[]> {
    return await db
      .select()
      .from(tests)
      .where(eq(tests.userId, userId))
      .orderBy(desc(tests.createdAt));
  }

  async countTestsCreatedSince(userId: string, since: Date): Promise<number> {
    const [row] = await db
      .select({ value: count() })
      .from(tests)
      .where(and(eq(tests.userId, userId), gte(tests.createdAt, since)));
    return Number(row?.value ?? 0);
  }

  // Question operations
  async createQuestions(questionsData: InsertQuestion[]): Promise<Question[]> {
    if (questionsData.length === 0) return [];
    // During a deploy the old and the new server can both write the same batch. The first one counts.
    return await db.insert(questions).values(questionsData).onConflictDoNothing().returning();
  }

  async getQuestionsByTestId(testId: string): Promise<Question[]> {
    return await db
      .select()
      .from(questions)
      .where(eq(questions.testId, testId))
      .orderBy(questions.questionNumber);
  }

  /** The start of the student's latest questions on a subject, so a new paper asks something else. */
  async getRecentQuestionTexts(userId: string, subject: string): Promise<string[]> {
    const rows = await db
      .select({ text: sql<string>`left(${questions.questionText}, 100)` })
      .from(questions)
      .innerJoin(tests, eq(questions.testId, tests.id))
      .where(and(eq(tests.userId, userId), eq(tests.subject, subject)))
      .orderBy(desc(tests.createdAt), desc(questions.questionNumber))
      .limit(40);
    return rows.map((row) => row.text);
  }

  // Test attempt operations
  async createTestAttempt(
    attemptData: InsertTestAttempt
  ): Promise<TestAttempt> {
    const [attempt] = await db
      .insert(testAttempts)
      .values(attemptData)
      .returning();
    return attempt;
  }

  async getTestAttempt(id: string): Promise<TestAttempt | undefined> {
    const [attempt] = await db
      .select()
      .from(testAttempts)
      .where(eq(testAttempts.id, id));
    return attempt;
  }

  /** Saves the result and answers once; false if the attempt was already submitted. */
  async completeAttempt(
    id: string,
    result: Partial<TestAttempt>,
    answers: InsertUserAnswer[]
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      const updated = await tx
        .update(testAttempts)
        .set(result)
        .where(and(eq(testAttempts.id, id), isNull(testAttempts.completedAt)))
        .returning({ id: testAttempts.id });
      if (updated.length === 0) return false;
      if (answers.length > 0) await tx.insert(userAnswers).values(answers);
      return true;
    });
  }

  async saveSectionStarts(attemptId: string, sectionStarts: number[]): Promise<void> {
    await db
      .update(testAttempts)
      .set({ sectionStarts })
      .where(and(eq(testAttempts.id, attemptId), isNull(testAttempts.completedAt)));
  }

  async saveMarks(marks: Pick<UserAnswer, "id" | "marksAwarded" | "feedback">[]): Promise<void> {
    await db.transaction(async (tx) => {
      for (const { id, marksAwarded, feedback } of marks) {
        await tx.update(userAnswers).set({ marksAwarded, feedback }).where(eq(userAnswers.id, id));
      }
    });
  }

  async finishMarking(attemptId: string, result: Partial<TestAttempt>): Promise<void> {
    await db
      .update(testAttempts)
      .set(result)
      .where(and(eq(testAttempts.id, attemptId), isNull(testAttempts.percentage)));
  }

  async getUserAttempts(
    userId: string
  ): Promise<(TestAttempt & { test: Test })[]> {
    const attempts = await db
      .select({
        attempt: testAttempts,
        test: tests,
      })
      .from(testAttempts)
      .innerJoin(tests, eq(testAttempts.testId, tests.id))
      .where(eq(testAttempts.userId, userId))
      .orderBy(desc(testAttempts.startedAt));

    return attempts.map((row) => ({
      ...row.attempt,
      test: row.test,
    }));
  }

  async getAttemptWithDetails(
    id: string
  ): Promise<AttemptWithDetails | undefined> {
    const [attempt] = await db
      .select()
      .from(testAttempts)
      .where(eq(testAttempts.id, id));

    if (!attempt) return undefined;

    const [test] = await db
      .select()
      .from(tests)
      .where(eq(tests.id, attempt.testId));

    if (!test) return undefined;

    const answers = await db
      .select({
        answer: userAnswers,
        question: questions,
      })
      .from(userAnswers)
      .innerJoin(questions, eq(userAnswers.questionId, questions.id))
      .where(eq(userAnswers.attemptId, id))
      .orderBy(questions.questionNumber);

    return {
      ...attempt,
      test,
      userAnswers: answers.map((row) => ({
        ...row.answer,
        question: row.question,
      })),
    };
  }

  // User answer operations
  async getUserAnswersByAttempt(attemptId: string): Promise<UserAnswer[]> {
    return await db
      .select()
      .from(userAnswers)
      .where(eq(userAnswers.attemptId, attemptId));
  }
}

export const storage = new DatabaseStorage();

//
