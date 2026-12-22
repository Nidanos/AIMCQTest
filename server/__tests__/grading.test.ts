// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeAnswers, letterGrade, scoreAttempt } from "../grading.ts";

const questions = [
  { id: "q1", correctAnswer: 0 },
  { id: "q2", correctAnswer: 2 },
];

test("counts correct answers and records unanswered questions", () => {
  const { correctCount, graded } = gradeAnswers(questions, [{ questionId: "q1", selectedAnswer: 0 }]);
  assert.equal(correctCount, 1);
  assert.deepEqual(graded[1], { questionId: "q2", selectedAnswer: null, isCorrect: false });
});

test("a repeated or foreign question cannot raise the score", () => {
  const { correctCount, graded } = gradeAnswers(questions, [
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
    { id: "a", correctAnswer: 1 },
    { id: "b", correctAnswer: 1 },
    { id: "c", correctAnswer: 1 },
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
