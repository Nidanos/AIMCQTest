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

/** What a student can practise by subject. */
export const SUBJECTS = {
  "data-structures": "Data Structures",
  algorithms: "Algorithms",
  "system-design": "System Design",
  databases: "Databases",
  "operating-systems": "Operating Systems",
  networking: "Networking",
  "web-development": "Web Development",
  "machine-learning": "Machine Learning",
  "cloud-computing": "Cloud Computing",
  javascript: "JavaScript",
  python: "Python",
  java: "Java",
  cpp: "C++",
  "aptitude-and-reasoning": "Aptitude and Reasoning",
} as const;
export type Subject = keyof typeof SUBJECTS;

/** Every written question is marked against this many points, each worth an equal share. */
export const MARKING_POINTS = 5;

export type Section = {
  title: string;
  type: QuestionType;
  count: number;
  /** Set when the section has its own clock. Otherwise the whole paper shares one. */
  minutes?: number;
  /** One per question in turn, so a section covers everything it should. */
  topics?: string[];
};

/** A paper that copies the shape of a company's test. The questions are always new. */
export type CompanyPattern = {
  label: string;
  company: string;
  basedOn: string;
  checkedOn: string;
  leftOut: string;
  minutes: number;
  sections: Section[];
};

/** Saved papers are read with these, so when a company changes its test, add a new entry instead of editing one. */
export const COMPANY_PATTERNS = {
  "tcs-nqt": {
    label: "TCS NQT style: Foundation",
    company: "TCS",
    basedOn: "Section times and the total of 65 questions are from TCS and TCS iON. The split between sections is from preparation sites.",
    checkedOn: "25 December 2026",
    leftOut: "the Advanced part (harder aptitude and 2 coding problems) and questions with pictures",
    minutes: 75,
    sections: [
      {
        title: "Numerical Ability", type: "mcq", count: 20, minutes: 25,
        topics: [
          "percentages", "profit, loss and discount", "ratio and proportion", "averages", "time and work", "speed, time and distance",
          "simple and compound interest", "number system: factors, remainders, HCF and LCM", "probability", "permutations and combinations",
          "mixtures", "ages", "area and volume", "data interpretation from a small table written in the question",
        ],
      },
      {
        title: "Verbal Ability", type: "mcq", count: 25, minutes: 25,
        topics: [
          "sentence completion", "choosing the right word for a blank", "reading comprehension of a passage of 60 to 100 words written in the question",
          "putting jumbled sentences in order", "finding the grammar error in a sentence", "sentence correction", "idioms and phrases",
          "synonyms and antonyms in a sentence", "prepositions and articles",
        ],
      },
      {
        title: "Reasoning Ability", type: "mcq", count: 20, minutes: 25,
        topics: [
          "number series", "letter series", "coding and decoding", "blood relations", "directions and distance",
          "seating arrangement with the number of seats and the facing direction given", "syllogisms", "statement and conclusion",
          "ordering and ranking", "odd one out",
        ],
      },
    ],
  },
  accenture: {
    label: "Accenture style: Technical",
    company: "Accenture",
    basedOn: "We found no pattern published by Accenture. This one is from preparation sites and what candidates report.",
    checkedOn: "25 December 2026",
    leftOut: "coding, the behaviour questions, the games and the spoken English test",
    minutes: 45,
    sections: [
      {
        title: "Common Applications and MS Office", type: "mcq", count: 12,
        topics: ["Excel formulas", "Excel features: sorting, filters, pivot tables, charts", "Word", "PowerPoint", "Outlook and email", "Access and basic database use", "keyboard shortcuts in MS Office on Windows", "files, folders and common applications"],
      },
      {
        title: "Pseudocode", type: "mcq", count: 22,
        topics: [
          "output of a loop of at most 6 steps", "output of nested conditions", "output of a function call", "recursion of at most 5 calls",
          "arrays", "strings", "bitwise and logical operators", "operator precedence and integer division", "stacks and queues",
          "searching and sorting", "object-oriented programming concepts", "basic SQL and database concepts", "storage classes in C", "input and output",
        ],
      },
      {
        title: "Networking, Security and Cloud", type: "mcq", count: 11,
        topics: [
          "OSI and TCP/IP layers", "IP addressing and subnetting", "common protocols and their ports", "network types and devices",
          "firewalls and VPNs", "common attacks and how to prevent them", "encryption and authentication", "IaaS, PaaS and SaaS",
          "public, private and hybrid cloud", "cloud security and data protection",
        ],
      },
    ],
  },
} satisfies Record<string, CompanyPattern>;

export const PAPER_FORMATS = ["objective", "tcs-nqt", "accenture", "half", "full"] as const;
export type PaperFormat = (typeof PAPER_FORMATS)[number];

/** What a student can create now. Half and full papers, with written answers, may return as college exam practice. */
export const OFFERED_FORMATS = ["tcs-nqt", "accenture", "objective"] as const;

export const companyPattern = (format: PaperFormat): CompanyPattern | null =>
  format === "tcs-nqt" || format === "accenture" ? COMPANY_PATTERNS[format] : null;

const WRITTEN_PAPERS = {
  half: { minutes: 60, counts: { mcq: 10, short: 4, long: 1, problem: 1 } },
  full: { minutes: 120, counts: { mcq: 30, short: 4, long: 2, problem: 3 } },
} as const;

function sectionsOf(format: PaperFormat, objectiveQuestions: number): Section[] {
  if (format === "half" || format === "full") {
    return QUESTION_TYPES.map((type) => ({ title: SECTIONS[type].title, type, count: WRITTEN_PAPERS[format].counts[type] }));
  }
  return companyPattern(format)?.sections ?? [{ title: SECTIONS.mcq.title, type: "mcq", count: objectiveQuestions }];
}

/** Sections in the order they are sat. Questions are numbered through the paper in the same order. */
export function paperPlan(format: PaperFormat, objectiveQuestions = 0) {
  const sections = sectionsOf(format, objectiveQuestions);
  return {
    sections,
    minutes:
      format === "half" || format === "full" ? WRITTEN_PAPERS[format].minutes : companyPattern(format)?.minutes ?? objectiveQuestions,
    /** Each section has its own clock and closes for good when it ends. */
    timedBySection: sections.every((s) => s.minutes !== undefined),
    totalQuestions: sections.reduce((sum, s) => sum + s.count, 0),
    totalMarks: sections.reduce((sum, s) => sum + s.count * SECTIONS[s.type].marks, 0),
  };
}

/** How many questions there are up to and including a section. */
export const questionsThrough = (sections: Section[], index: number) =>
  sections.slice(0, index + 1).reduce((sum, s) => sum + s.count, 0);

/** The section a question belongs to, by its number in the paper (from 1). */
export function sectionIndexOf(sections: Section[], questionNumber: number): number {
  const index = sections.findIndex((_, i) => questionNumber <= questionsThrough(sections, i));
  return index === -1 ? sections.length - 1 : index;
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
