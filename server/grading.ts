// Marks and grades. No runtime imports from the app, so it is easy to test.
import type { QuestionType } from "@shared/exam";

export type Answer = { questionId: string; selectedAnswer?: number | null; answerText?: string | null };
type MarkedQuestion = { id: string; type: QuestionType; marks: number; correctAnswer: number | null };

/**
 * Marks every question of the test once; questions without an answer are saved as unanswered.
 * Written answers get `marksAwarded: null`, which means the examiner still has to mark them.
 */
export function gradeAnswers(questions: MarkedQuestion[], answers: Answer[]) {
  const given = new Map(answers.map((a) => [a.questionId, a]));
  return questions.map((q) => {
    const answer = given.get(q.id);
    if (q.type !== "mcq") {
      const answerText = answer?.answerText?.trim() || null;
      return {
        questionId: q.id,
        selectedAnswer: null,
        isCorrect: null,
        answerText,
        marksAwarded: answerText ? null : 0,
        feedback: answerText ? null : "Not answered.",
      };
    }
    const selectedAnswer = answer?.selectedAnswer ?? null;
    const isCorrect = selectedAnswer !== null && selectedAnswer === q.correctAnswer;
    return { questionId: q.id, selectedAnswer, isCorrect, marksAwarded: isCorrect ? q.marks : 0 };
  });
}

export const POINT_RESULTS = ["met", "partly", "missed"] as const;
const POINT_VALUE = { met: 1, partly: 0.5, missed: 0 };

/** Each marking point is worth an equal share of the question's marks. */
export function marksForPoints(marks: number, points: (typeof POINT_RESULTS)[number][]): number {
  const earned = points.reduce((sum, p) => sum + POINT_VALUE[p], 0);
  return Math.round((marks * earned) / points.length);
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

/** Score, rounded percentage and grade, or null while a written answer is still unmarked. */
export function finalResult(questions: { marks: number }[], graded: { marksAwarded: number | null }[]) {
  if (graded.some((a) => a.marksAwarded === null)) return null;
  const total = questions.reduce((sum, q) => sum + q.marks, 0);
  const score = graded.reduce((sum, a) => sum + (a.marksAwarded ?? 0), 0);
  const percentage = Math.round((score / total) * 100);
  return { score, percentage, grade: letterGrade(percentage) };
}

/** Seconds since the attempt started, never more than the paper allows. Untimed old tests stop at 3 hours. */
export function secondsTaken(startedAt: Date, durationMinutes: number | null, now = Date.now()): number {
  const elapsed = Math.max(0, Math.round((now - startedAt.getTime()) / 1000));
  return Math.min(elapsed, (durationMinutes ?? 180) * 60);
}

/** Where a student is in a paper timed by section. `starts` holds when each section was started. */
export function sectionClock(sections: { minutes?: number }[], starts: number[], now = Date.now()) {
  const index = starts.length - 1;
  const limit = (i: number) => (sections[i].minutes ?? 0) * 60;
  const spent = (i: number) => Math.min(limit(i), Math.max(0, Math.round(((starts[i + 1] ?? now) - starts[i]) / 1000)));
  return {
    index,
    secondsLeft: limit(index) - spent(index),
    /** Time spent in all sections so far, without the breaks between them. */
    secondsElapsed: starts.reduce((sum, _, i) => sum + spent(i), 0),
  };
}
