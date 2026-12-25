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

describe("saving attempts and interviews", { skip }, () => {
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

  test("a batch written twice, by the old and the new server during a deploy, is saved once", async () => {
    const [q] = await storage.getQuestionsByTestId((await storage.getTestAttempt(attemptId))!.testId);
    const { id: _id, ...again } = q;
    assert.deepEqual(await storage.createQuestions([{ ...again, questionText: "another question 1" }]), []);
    const saved = await storage.getQuestionsByTestId(q.testId);
    assert.deepEqual(saved.map((s) => s.questionText), ["Q1", "Q2"]);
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

  test("written marks are saved, and the final result is set only once", async () => {
    const waiting = submission(0);
    const result = { ...waiting.result, score: null, percentage: null, grade: null };
    await storage.completeAttempt(attemptId, result, waiting.answers.map((a) => ({ ...a, isCorrect: null, answerText: "text" })));
    const answers = await storage.getUserAnswersByAttempt(attemptId);
    assert.ok(answers.every((a) => a.marksAwarded === null));

    await storage.saveMarks([{ id: answers[0].id, marksAwarded: 1, feedback: "Right idea." }]);
    const [marked, unmarked] = answers.map((a) => a.id);
    const after = new Map((await storage.getUserAnswersByAttempt(attemptId)).map((a) => [a.id, a]));
    assert.deepEqual([after.get(marked)?.marksAwarded, after.get(marked)?.feedback], [1, "Right idea."]);
    assert.equal(after.get(unmarked)?.marksAwarded, null);

    await storage.finishMarking(attemptId, { score: 1, percentage: 50, grade: "F" });
    await storage.finishMarking(attemptId, { score: 2, percentage: 100, grade: "A+" });
    assert.equal((await storage.getTestAttempt(attemptId))?.percentage, 50);
  });

  test("a new paper is told what the student was already asked, on that subject only", async () => {
    const userId = (await storage.getTestAttempt(attemptId))!.userId;
    assert.deepEqual(await storage.getRecentQuestionTexts(userId, "DSA"), ["Q2", "Q1"]);
    assert.deepEqual(await storage.getRecentQuestionTexts(userId, "Networking"), []);
  });

  test("an interview keeps its first answer and goes when the account goes", async () => {
    const { interviewStore } = await import("../../interviewStore");
    const userId = (await storage.getTestAttempt(attemptId))!.userId;
    const id = await interviewStore.create({ userId, role: "Tester", round: "hr", difficulty: "easy" }, "Hello?");
    const [turn] = (await interviewStore.get(id))!.turns;
    await interviewStore.saveAnswer(turn.id, "first");
    await interviewStore.saveAnswer(turn.id, "second");
    await interviewStore.addTurn(id, 2, "Next?");
    await assert.rejects(interviewStore.addTurn(id, 2, "Twice?"));
    assert.deepEqual((await interviewStore.get(id))!.turns.map((t) => [t.question, t.answer]), [["Hello?", "first"], ["Next?", null]]);
    assert.equal(await interviewStore.countSince(userId, new Date(0)), 1);

    await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    assert.equal(await interviewStore.get(id), undefined);
  });
});
