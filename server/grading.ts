type Answer = { questionId: string; selectedAnswer: number | null };

/** Marks every question of the test once; questions without an answer are saved as unanswered. */
export function gradeAnswers(
  questions: { id: string; correctAnswer: number }[],
  answers: Answer[],
) {
  const chosen = new Map(answers.map((a) => [a.questionId, a.selectedAnswer]));
  const graded = questions.map((q) => {
    const selectedAnswer = chosen.get(q.id) ?? null;
    return { questionId: q.id, selectedAnswer, isCorrect: selectedAnswer === q.correctAnswer };
  });
  return { graded, correctCount: graded.filter((a) => a.isCorrect).length };
}
