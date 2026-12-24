// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { finalResult, gradeAnswers, letterGrade, marksForPoints, secondsTaken, sectionClock, type Answer } from "../grading.ts";

const mcq = (id: string, correctAnswer: number) => ({ id, type: "mcq" as const, marks: 1, correctAnswer });
const written = (id: string, marks: number) => ({ id, type: "short" as const, marks, correctAnswer: null });
const questions = [mcq("q1", 0), mcq("q2", 2)];

/** Grades and totals a test the way the submit route does. */
function scoreAttempt(qs: Parameters<typeof gradeAnswers>[0], answers: Answer[]) {
  const graded = gradeAnswers(qs, answers);
  const result = finalResult(qs, graded);
  assert.ok(result);
  return { graded, correctCount: graded.filter((a) => a.isCorrect).length, ...result };
}

test("counts correct answers and records unanswered questions", () => {
  const { correctCount, graded } = scoreAttempt(questions, [{ questionId: "q1", selectedAnswer: 0 }]);
  assert.equal(correctCount, 1);
  assert.deepEqual(graded[1], { questionId: "q2", selectedAnswer: null, isCorrect: false, marksAwarded: 0 });
});

test("a repeated or foreign question cannot raise the score", () => {
  const { correctCount, graded } = scoreAttempt(questions, [
    { questionId: "q1", selectedAnswer: 0 },
    { questionId: "q1", selectedAnswer: 0 },
    { questionId: "from-another-test", selectedAnswer: 1 },
  ]);
  assert.equal(correctCount, 1);
  assert.equal(graded.length, 2);
});

test("each grade band starts at its own number", () => {
  const bands: [number, string][] = [
    [100, "A+"], [90, "A+"], [89, "A"], [85, "A"], [84, "B+"], [80, "B+"], [79, "B"],
    [75, "B"], [74, "C+"], [70, "C+"], [69, "C"], [65, "C"], [64, "D"], [60, "D"], [59, "F"], [0, "F"],
  ];
  for (const [percentage, grade] of bands) {
    assert.equal(letterGrade(percentage), grade, `${percentage}%`);
  }
});

test("the percentage is rounded before the grade is picked", () => {
  const three = [
    mcq("a", 1),
    mcq("b", 1),
    mcq("c", 1),
  ];
  // 2 of 3 is 66.67%, saved as 67, which is a C
  const r = scoreAttempt(three, [
    { questionId: "a", selectedAnswer: 1 },
    { questionId: "b", selectedAnswer: 1 },
  ]);
  assert.deepEqual([r.correctCount, r.percentage, r.grade], [2, 67, "C"]);
});

test("all right is 100% A+, nothing answered is 0% F", () => {
  const all = scoreAttempt(questions, [
    { questionId: "q1", selectedAnswer: 0 },
    { questionId: "q2", selectedAnswer: 2 },
  ]);
  assert.deepEqual([all.correctCount, all.percentage, all.grade], [2, 100, "A+"]);
  const none = scoreAttempt(questions, []);
  assert.deepEqual([none.correctCount, none.percentage, none.grade], [0, 0, "F"]);
  assert.equal(none.graded.length, 2);
});

test("a wrong choice and a skipped question both count as not correct", () => {
  const r = scoreAttempt(questions, [
    { questionId: "q1", selectedAnswer: 3 },
    { questionId: "q2", selectedAnswer: null },
  ]);
  assert.equal(r.correctCount, 0);
  assert.deepEqual(r.graded.map((a) => a.isCorrect), [false, false]);
  assert.deepEqual(r.graded.map((a) => a.selectedAnswer), [3, null]);
});

test("a written answer waits for the examiner, a blank one gets 0 straight away", () => {
  const graded = gradeAnswers([written("w1", 5), written("w2", 5)], [
    { questionId: "w1", answerText: "  An index is a sorted copy.  " },
    { questionId: "w2", answerText: "   " },
  ]);
  assert.deepEqual(graded.map((a) => [a.answerText, a.marksAwarded, a.isCorrect]), [
    ["An index is a sorted copy.", null, null],
    [null, 0, null],
  ]);
  assert.equal(finalResult([written("w1", 5), written("w2", 5)], graded), null);
});

test("the percentage is of marks, not of questions", () => {
  const result = finalResult([mcq("q", 0), written("w", 9)], [{ marksAwarded: 0 }, { marksAwarded: 9 }]);
  assert.deepEqual(result, { score: 9, percentage: 90, grade: "A+" });
});

test("an answer sent for a written question can't pass as a choice, or the other way round", () => {
  const graded = gradeAnswers([mcq("q", 0), written("w", 5)], [
    { questionId: "q", answerText: "0" },
    { questionId: "w", selectedAnswer: 0 },
  ]);
  assert.deepEqual(graded.map((a) => a.marksAwarded), [0, 0]);
});

test("marking points share the marks equally, partly counts half", () => {
  assert.equal(marksForPoints(5, ["met", "met", "met", "met", "met"]), 5);
  assert.equal(marksForPoints(10, ["met", "met", "partly", "missed", "missed"]), 5);
  assert.equal(marksForPoints(5, ["missed", "missed", "missed", "missed", "missed"]), 0);
});

test("time taken stops at the paper's limit", () => {
  const start = new Date("2027-01-11T10:00:00Z");
  const after = (minutes: number) => start.getTime() + minutes * 60_000;
  assert.equal(secondsTaken(start, 60, after(10)), 600);
  assert.equal(secondsTaken(start, 60, after(500)), 3600);
  assert.equal(secondsTaken(start, null, after(5000)), 3 * 3600);
  assert.equal(secondsTaken(start, 60, after(-1)), 0);
});

test("each section has its own clock, and breaks between them don't count", () => {
  const sections = [{ minutes: 25 }, { minutes: 25 }, { minutes: 25 }];
  const min = (n: number) => n * 60_000;
  assert.deepEqual(sectionClock(sections, [0], min(10)), { index: 0, secondsLeft: 900, secondsElapsed: 600 });
  assert.deepEqual(sectionClock(sections, [0], min(90)), { index: 0, secondsLeft: 0, secondsElapsed: 1500 });
  // finished the first early after 15 minutes, straight into the second
  assert.deepEqual(sectionClock(sections, [0, min(15)], min(20)), { index: 1, secondsLeft: 1200, secondsElapsed: 1200 });
  // an hour's break before the second
  assert.deepEqual(sectionClock(sections, [0, min(85)], min(90)), { index: 1, secondsLeft: 1200, secondsElapsed: 1800 });
});
