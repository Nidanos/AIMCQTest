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

/** Letter grade for a percentage. Each band starts at its number: 90 is A+, 89 is A. */
export function letterGrade(percentage: number): string {
  if (percentage >= 90) return "A+";
  if (percentage >= 85) return "A";
  if (percentage >= 80) return "B+";
  if (percentage >= 75) return "B";
  if (percentage >= 70) return "C+";
  if (percentage >= 65) return "C";
  if (percentage >= 60) return "D";
  return "F";
}

/** Marks the answers and works out what goes on the attempt: score, rounded percentage and grade. */
export function scoreAttempt(
  questions: { id: string; correctAnswer: number }[],
  answers: Answer[],
) {
  const { graded, correctCount } = gradeAnswers(questions, answers);
  const percentage = Math.round((correctCount / questions.length) * 100);
  return { graded, correctCount, percentage, grade: letterGrade(percentage) };
}
