// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeAnswers } from "../grading.ts";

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
