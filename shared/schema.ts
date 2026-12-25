import { sql } from "drizzle-orm";
import { relations } from "drizzle-orm";
import {
  index,
  jsonb,
  pgTable,
  timestamp,
  varchar,
  text,
  integer,
  boolean,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { InterviewRound, PaperFormat, QuestionType } from "./exam";

export type InterviewReport = {
  summary: string;
  strengths: string[];
  improvements: string[];
  answers: { turnNumber: number; score: number; feedback: string; betterAnswer: string }[];
};

// Session storage table for Replit Auth
export const sessions = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire").notNull(),
  },
  (table) => [index("IDX_session_expire").on(table.expire)]
);

// User storage table for Replit Auth
export const users = pgTable("users", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  email: varchar("email").unique().notNull(),
  hashedPassword: varchar("hashed_password").notNull(),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Tests table - stores generated tests
export const tests = pgTable("tests", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  company: text("company"),
  subject: text("subject").notNull(),
  difficulty: varchar("difficulty", { length: 20 }).notNull(), // easy, medium, hard
  context: text("context"),
  format: varchar("format", { length: 20 }).notNull().default("objective").$type<PaperFormat>(),
  totalQuestions: integer("total_questions").notNull(), // planned; the paper is ready once this many are saved
  durationMinutes: integer("duration_minutes"), // null on tests made before papers were timed
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [index("tests_user_id_idx").on(table.userId)]);

// Questions table - stores individual questions for each test
export const questions = pgTable("questions", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  testId: varchar("test_id")
    .notNull()
    .references(() => tests.id, { onDelete: "cascade" }),
  questionNumber: integer("question_number").notNull(),
  questionText: text("question_text").notNull(),
  type: varchar("type", { length: 10 }).notNull().default("mcq").$type<QuestionType>(),
  marks: integer("marks").notNull().default(1),
  options: jsonb("options").notNull().$type<string[]>(), // empty for written questions
  correctAnswer: integer("correct_answer"), // 0-3 index, null for written questions
  reasoning: text("reasoning").notNull(), // why the answer is right; the model answer for written questions
  markingPoints: jsonb("marking_points").$type<string[]>(), // written questions only
}, (table) => [uniqueIndex("questions_number_idx").on(table.testId, table.questionNumber)]);

// Test attempts table - tracks when users take tests
export const testAttempts = pgTable("test_attempts", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  testId: varchar("test_id")
    .notNull()
    .references(() => tests.id, { onDelete: "cascade" }),
  startedAt: timestamp("started_at").defaultNow(),
  sectionStarts: jsonb("section_starts").$type<number[]>(), // when each section was started (ms), for papers timed by section
  completedAt: timestamp("completed_at"),
  score: integer("score"), // marks
  percentage: integer("percentage"), // null after completion means written answers are still being marked
  grade: varchar("grade", { length: 2 }),
  timeTaken: integer("time_taken"), // in seconds
}, (table) => [index("test_attempts_user_id_idx").on(table.userId)]);

// User answers table - stores answers for each question in an attempt
export const userAnswers = pgTable("user_answers", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  attemptId: varchar("attempt_id")
    .notNull()
    .references(() => testAttempts.id, { onDelete: "cascade" }),
  questionId: varchar("question_id")
    .notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  selectedAnswer: integer("selected_answer"), // 0-3 index, null if not answered
  isCorrect: boolean("is_correct"), // null for written answers
  answerText: text("answer_text"),
  marksAwarded: integer("marks_awarded"), // null until a written answer is marked
  feedback: text("feedback"),
}, (table) => [index("user_answers_attempt_id_idx").on(table.attemptId)]);

// Voice mock interviews. Recordings are never stored, only the text of the answers.
export const interviews = pgTable(
  "interviews",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    company: text("company"),
    round: varchar("round", { length: 20 }).notNull().$type<InterviewRound>(),
    difficulty: varchar("difficulty", { length: 20 }).notNull(),
    background: text("background"), // skills and projects the candidate typed in
    createdAt: timestamp("created_at").notNull().defaultNow(), // also when the candidate agreed to the voice notice
    completedAt: timestamp("completed_at"),
    score: integer("score"), // 0-100
    report: jsonb("report").$type<InterviewReport>(),
  },
  (table) => [index("interviews_user_id_idx").on(table.userId)]
);

export const interviewTurns = pgTable(
  "interview_turns",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    interviewId: varchar("interview_id")
      .notNull()
      .references(() => interviews.id, { onDelete: "cascade" }),
    turnNumber: integer("turn_number").notNull(),
    question: text("question").notNull(),
    answer: text("answer"),
  },
  (table) => [uniqueIndex("interview_turns_number_idx").on(table.interviewId, table.turnNumber)]
);

// A student's own Groq key, which pays for their papers and interviews with their own free allowance.
export const aiKeys = pgTable("ai_keys", {
  userId: varchar("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  sealedKey: text("sealed_key").notNull(), // encrypted, see server/secretBox.ts
  last4: varchar("last4", { length: 4 }).notNull(),
  refused: boolean("refused").notNull().default(false), // Groq said the key no longer works
  addedAt: timestamp("added_at").notNull(),
});

// Define relations
export const usersRelations = relations(users, ({ many }) => ({
  tests: many(tests),
  testAttempts: many(testAttempts),
}));

export const testsRelations = relations(tests, ({ one, many }) => ({
  user: one(users, {
    fields: [tests.userId],
    references: [users.id],
  }),
  questions: many(questions),
  attempts: many(testAttempts),
}));

export const questionsRelations = relations(questions, ({ one, many }) => ({
  test: one(tests, {
    fields: [questions.testId],
    references: [tests.id],
  }),
  userAnswers: many(userAnswers),
}));

export const testAttemptsRelations = relations(
  testAttempts,
  ({ one, many }) => ({
    user: one(users, {
      fields: [testAttempts.userId],
      references: [users.id],
    }),
    test: one(tests, {
      fields: [testAttempts.testId],
      references: [tests.id],
    }),
    userAnswers: many(userAnswers),
  })
);

export const userAnswersRelations = relations(userAnswers, ({ one }) => ({
  attempt: one(testAttempts, {
    fields: [userAnswers.attemptId],
    references: [testAttempts.id],
  }),
  question: one(questions, {
    fields: [userAnswers.questionId],
    references: [questions.id],
  }),
}));

// Row types
export type UpsertUser = typeof users.$inferInsert;
export type User = typeof users.$inferSelect;

export type InsertTest = typeof tests.$inferInsert;
export type Test = typeof tests.$inferSelect;

export type InsertQuestion = typeof questions.$inferInsert;
export type Question = typeof questions.$inferSelect;

export type InsertTestAttempt = typeof testAttempts.$inferInsert;
export type TestAttempt = typeof testAttempts.$inferSelect;

export type InsertUserAnswer = typeof userAnswers.$inferInsert;
export type UserAnswer = typeof userAnswers.$inferSelect;

export type AiKey = typeof aiKeys.$inferSelect;
/** All a student ever sees of their key. */
export type AiKeyView = Pick<AiKey, "last4" | "refused" | "addedAt">;

export type Interview = typeof interviews.$inferSelect;
export type InterviewTurn = typeof interviewTurns.$inferSelect;
export type InterviewWithTurns = Interview & { turns: InterviewTurn[] };

// Additional types for API responses
export type TestWithQuestions = Test & {
  questions: Question[];
};

export type AttemptWithDetails = TestAttempt & {
  test: Test;
  userAnswers: (UserAnswer & {
    question: Question;
  })[];
};
