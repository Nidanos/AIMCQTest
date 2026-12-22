// Saving a submitted test, against a real, empty PostgreSQL database.
//
// Run with: TEST_DATABASE_URL=postgresql://user:pass@localhost/aq_test npm run test:db
// The database must have the migrations applied (npm run db:migrate with DATABASE_URL set to it).
// These tests delete every row, so they refuse to run unless the database is on this machine.
// Without TEST_DATABASE_URL they are skipped.
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const TEST_DB = process.env.TEST_DATABASE_URL;
const skip = TEST_DB ? false : "TEST_DATABASE_URL is not set";

if (TEST_DB) {
  const host = new URL(TEST_DB).hostname;
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error(`TEST_DATABASE_URL must point at a local database, not ${host}. These tests delete data.`);
  }
  // server/db.ts reads this when it is first imported
  process.env.DATABASE_URL = TEST_DB;
}

describe("completeAttempt", { skip }, () => {
  let storage: typeof import("../../storage").storage;
  let pool: typeof import("../../db").pool;
  let attemptId: string;
  let questionIds: string[];

  before(async () => {
    ({ storage } = await import("../../storage"));
    ({ pool } = await import("../../db"));
  });

  after(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE users, tests, questions, test_attempts, user_answers CASCADE");
    const user = await storage.upsertUser({ email: "asha@example.com", hashedPassword: "x" });
    const t = await storage.createTest({
      userId: user.id,
      title: "Arrays",
      subject: "DSA",
      difficulty: "easy",
      totalQuestions: 2,
    });
    const qs = await storage.createQuestions(
      [0, 1].map((i) => ({
        testId: t.id,
        questionNumber: i + 1,
        questionText: `Q${i + 1}`,
        options: ["a", "b", "c", "d"],
        correctAnswer: i,
        reasoning: "because",
      })),
    );
    questionIds = qs.map((q) => q.id);
    attemptId = (await storage.createTestAttempt({ userId: user.id, testId: t.id })).id;
  });

  function submission(score: number) {
    return {
      result: { completedAt: new Date(), score, percentage: score * 50, grade: score === 2 ? "A+" : "F", timeTaken: 30 },
      answers: questionIds.map((questionId, i) => ({
        attemptId,
        questionId,
        selectedAnswer: score === 2 ? i : null,
        isCorrect: score === 2,
      })),
    };
  }

  async function answerCount() {
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM user_answers WHERE attempt_id = $1", [attemptId]);
    return rows[0].n as number;
  }

  test("the first submission saves the result and one answer per question", async () => {
    const { result, answers } = submission(2);
    assert.equal(await storage.completeAttempt(attemptId, result, answers), true);
    const saved = await storage.getTestAttempt(attemptId);
    assert.equal(saved?.score, 2);
    assert.equal(saved?.grade, "A+");
    assert.ok(saved?.completedAt);
    assert.equal(await answerCount(), 2);
  });

  test("a second submission is refused and changes nothing", async () => {
    const first = submission(0);
    await storage.completeAttempt(attemptId, first.result, first.answers);
    const second = submission(2);
    assert.equal(await storage.completeAttempt(attemptId, second.result, second.answers), false);
    const saved = await storage.getTestAttempt(attemptId);
    assert.equal(saved?.score, 0);
    assert.equal(await answerCount(), 2);
  });

  test("two submissions at the same moment save only one", async () => {
    const a = submission(0);
    const b = submission(2);
    const results = await Promise.all([
      storage.completeAttempt(attemptId, a.result, a.answers),
      storage.completeAttempt(attemptId, b.result, b.answers),
    ]);
    assert.deepEqual(results.filter(Boolean).length, 1);
    assert.equal(await answerCount(), 2);
  });
});
