// The fixed shape of every paper and interview. The AI writes the content; these rules decide
// how many questions there are, what they are worth and how long the candidate gets.

export const QUESTION_TYPES = ["mcq", "short", "long", "problem"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const SECTIONS: Record<QuestionType, { title: string; marks: number; maxAnswer: number; hint: string }> = {
  mcq: { title: "Objective", marks: 1, maxAnswer: 0, hint: "Choose one option." },
  short: { title: "Short answers", marks: 5, maxAnswer: 2000, hint: "Answer in 60 to 100 words." },
  long: { title: "Long answers", marks: 10, maxAnswer: 5000, hint: "Answer in 200 to 300 words." },
  problem: { title: "Problem solving", marks: 10, maxAnswer: 8000, hint: "Write your full solution and explain it. Code is not run." },
};

/** Every written question is marked against this many points, each worth an equal share. */
export const MARKING_POINTS = 5;

export const PAPER_FORMATS = ["objective", "half", "full"] as const;
export type PaperFormat = (typeof PAPER_FORMATS)[number];

const WRITTEN_PAPERS = {
  half: { minutes: 60, counts: { mcq: 10, short: 4, long: 1, problem: 1 } },
  full: { minutes: 120, counts: { mcq: 30, short: 4, long: 2, problem: 3 } },
} as const;

export type Section = { type: QuestionType; count: number };

/** Sections in the order they are sat. An objective test has one, of the size the student picked. */
export function paperPlan(format: PaperFormat, objectiveQuestions = 0) {
  const paper = format === "objective" ? null : WRITTEN_PAPERS[format];
  const sections: Section[] = paper
    ? QUESTION_TYPES.map((type) => ({ type, count: paper.counts[type] }))
    : [{ type: "mcq", count: objectiveQuestions }];
  return {
    sections,
    minutes: paper?.minutes ?? objectiveQuestions,
    totalQuestions: sections.reduce((sum, s) => sum + s.count, 0),
    totalMarks: sections.reduce((sum, s) => sum + s.count * SECTIONS[s.type].marks, 0),
  };
}

export const INTERVIEW_ROUNDS = ["technical", "hr", "mixed"] as const;
export type InterviewRound = (typeof INTERVIEW_ROUNDS)[number];

export const ROUND_LABELS: Record<InterviewRound, string> = {
  technical: "Technical round",
  hr: "HR round",
  mixed: "Full interview (technical and HR)",
};

/** Questions in one interview, the opening introduction included. */
export const INTERVIEW_QUESTIONS = 8;
export const MAX_ANSWER_SECONDS = 120;
export const MAX_TYPED_ANSWER = 2000;
