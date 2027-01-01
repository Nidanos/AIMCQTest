// The checks that stand between the AI's replies and the database. No AI is called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COMPANY_PATTERNS, paperPlan, questionsThrough, sectionIndexOf } from "@shared/exam";
import type { Question, UserAnswer } from "@shared/schema";
import { checkMcqs, checkWritten, keepAgreed, keepSound, nextBatch } from "../papers";
import { checkMarks, firstGroup } from "../marking";
import { z } from "zod";
import { checkReport, openingQuestion } from "../interview";
import { replyFormat } from "../llm";

const mcq = { questionText: "2 + 2?", solution: "Two pairs make four.", correctOption: "4", wrongOptions: ["3", "5", "6"] };
const five = ["a", "b", "c", "d", "e"];

test("the paper formats add up", () => {
  const half = paperPlan("half"), full = paperPlan("full"), objective = paperPlan("objective", 15);
  assert.deepEqual([half.totalQuestions, half.totalMarks, half.minutes], [16, 50, 60]);
  assert.deepEqual([full.totalQuestions, full.totalMarks, full.minutes], [39, 100, 120]);
  assert.deepEqual([objective.totalQuestions, objective.totalMarks, objective.minutes], [15, 15, 15]);
});

test("the company papers have the shape of the real tests", () => {
  const tcs = paperPlan("tcs-nqt"), accenture = paperPlan("accenture");
  assert.deepEqual([tcs.totalQuestions, tcs.minutes, tcs.timedBySection], [65, 75, true]);
  assert.deepEqual([accenture.totalQuestions, accenture.minutes, accenture.timedBySection], [45, 45, false]);
  assert.equal(tcs.sections.reduce((sum, s) => sum + (s.minutes ?? 0), 0), tcs.minutes);
  assert.ok([...tcs.sections, ...accenture.sections].every((s) => s.type === "mcq" && s.topics && s.topics.length > 5));
  assert.deepEqual([1, 20, 21, 45, 46, 65].map((n) => sectionIndexOf(tcs.sections, n)), [0, 0, 1, 1, 2, 2]);
  assert.equal(questionsThrough(tcs.sections, 1), 45);
  for (const pattern of Object.values(COMPANY_PATTERNS)) assert.ok(pattern.leftOut && pattern.checkedOn && pattern.basedOn);
});

test("a batch never crosses into the next section", () => {
  const paper = { format: "tcs-nqt" as const, totalQuestions: 65 };
  const at = (ready: number) => { const b = nextBatch(paper, ready); return b && [b.section.title, b.done, b.count]; };
  assert.deepEqual(at(0), ["Numerical Ability", 0, 10]);
  assert.deepEqual(at(18), ["Numerical Ability", 18, 2]);
  assert.deepEqual(at(20), ["Verbal Ability", 0, 10]);
  assert.deepEqual(at(64), ["Reasoning Ability", 19, 1]);
  assert.equal(at(65), null);
});

test("a paper is written section by section until nothing is missing", () => {
  const paper = { format: "full" as const, totalQuestions: 39 };
  const steps: string[] = [];
  let ready = 0;
  for (let batch = nextBatch(paper, ready); batch; batch = nextBatch(paper, ready)) {
    steps.push(`${batch.count} ${batch.section.type}`);
    ready += batch.count;
  }
  assert.deepEqual(steps, ["10 mcq", "10 mcq", "10 mcq", "4 short", "2 long", "2 problem", "1 problem"]);
  assert.equal(ready, 39);
});

test("shuffling options keeps the right answer right", () => {
  for (let i = 0; i < 50; i++) {
    const [q] = checkMcqs({ questions: [mcq] }, 1);
    assert.equal(q.options[q.correctAnswer!], "4");
    assert.deepEqual([...q.options].sort(), ["3", "4", "5", "6"]);
  }
});

test("broken multiple-choice questions are dropped, and a reply with none left is refused", () => {
  const broken = [
    { ...mcq, wrongOptions: ["3", "5"] },
    { ...mcq, wrongOptions: ["4 ", "5", "6"] },
    { ...mcq, wrongOptions: ["3", "", "6"] },
    { ...mcq, solution: "" },
    { ...mcq, correctOption: "The data is inconsistent" },
    { ...mcq, correctOption: "4, because two pairs of two always make four in ordinary arithmetic" },
    { ...mcq, questionText: " " },
  ];
  assert.equal(checkMcqs({ questions: [...broken, mcq] }, 6).length, 1);
  assert.throws(() => checkMcqs({ questions: broken }, 5), /4 different options/);
  assert.equal(checkMcqs({ questions: [mcq, mcq, mcq] }, 2).length, 2, "never more than asked for");
});

test("a question where the AI argues with itself is dropped", () => {
  const q = { working: "Wait, 4 rows, not 5.", questionText: "How many rows?", modelAnswer: "4 rows.", markingPoints: five };
  assert.equal(checkWritten({ questions: [q] }, "short", 1).length, 1, "the private notes may");
  assert.throws(() => checkWritten({ questions: [{ ...q, questionText: "Wait, the snippet provided in the prompt is:" }] }, "short", 1));
  assert.throws(() => checkWritten({ questions: [{ ...q, modelAnswer: "That is 4 rows? Let's re-evaluate." }] }, "short", 1));
  assert.equal(checkWritten({ questions: [{ ...q, questionText: "Why does a thread wait, and for what?" }] }, "short", 1).length, 1);
});

test("a question stays only if a blind solver reaches the same answer", () => {
  const questions = checkMcqs({ questions: [mcq, mcq, mcq, mcq] }, 4);
  const letter = (i: number) => "ABCD"[questions[i].correctAnswer!] as "A" | "B" | "C" | "D";
  const wrong = letter(1) === "A" ? "B" : "A";
  const kept = keepAgreed(questions, {
    answers: [
      { number: 1, working: "", choice: letter(0) },
      { number: 2, working: "", choice: wrong },
      { number: 3, working: "", choice: "none" },
      // number 4 was never checked
    ],
  });
  assert.deepEqual(kept, [questions[0]]);
});

test("a short question can't have an essay for its model answer", () => {
  const essay = { working: "", questionText: "Why?", modelAnswer: "word ".repeat(200), markingPoints: five };
  assert.throws(() => checkWritten({ questions: [essay] }, "short", 1), /right length/);
  assert.equal(checkWritten({ questions: [essay] }, "long", 1).length, 1);
  assert.equal(checkWritten({ questions: [{ ...essay, modelAnswer: "word ".repeat(900) }] }, "problem", 1).length, 1);
});

test("a written question stays only if it is complete and its answer is right", () => {
  const q = { working: "", questionText: "Explain indexes.", modelAnswer: "An index is...", markingPoints: five };
  const questions = checkWritten({ questions: [q, q, q, q] }, "short", 4);
  const kept = keepSound(questions, {
    reviews: [
      { number: 1, working: "", complete: true, correct: true },
      { number: 2, working: "", complete: false, correct: true },
      { number: 3, working: "", complete: true, correct: false },
      // number 4 was never reviewed
    ],
  });
  assert.equal(kept.length, 1);
  assert.equal(kept[0], questions[0]);
});

test("written questions need a model answer and exactly five marking points", () => {
  const q = { working: "notes", questionText: "Explain indexes.", modelAnswer: "An index is...", markingPoints: five };
  const [saved] = checkWritten({ questions: [q] }, "long", 1);
  assert.deepEqual([saved.type, saved.marks, saved.options, saved.reasoning], ["long", 10, [], "An index is..."]);
  assert.throws(() => checkWritten({ questions: [{ ...q, markingPoints: five.slice(1) }, { ...q, modelAnswer: "" }] }, "long", 2));
});

const answer = (id: string, marks: number, answerText = "text") =>
  ({ id, answerText, question: { marks, questionText: "Q", reasoning: "R", markingPoints: five } }) as UserAnswer & { question: Question };

test("marks are worked out by the code from the points", () => {
  const met = five.map(() => "met" as const);
  const marks = checkMarks([answer("db-1", 5), answer("db-2", 10)], [
    { id: "answer-2", points: ["met", "met", "missed", "missed", "missed"], feedback: "Two points." },
    { id: "answer-1", points: met, feedback: " Good. " },
  ]);
  assert.deepEqual(marks, [
    { id: "db-1", marksAwarded: 5, feedback: "Good." },
    { id: "db-2", marksAwarded: 4, feedback: "Two points." },
  ]);
  assert.throws(() => checkMarks([answer("db-1", 5)], []), /answer-1 is missing/);
  assert.throws(() => checkMarks([answer("db-1", 5)], [{ id: "answer-1", points: ["met"], feedback: "" }]), /exactly 5 points/);
});

test("long answers are marked in smaller groups, always at least one", () => {
  const long = Array.from({ length: 4 }, (_, i) => answer(String(i), 10, "x".repeat(5000)));
  assert.equal(firstGroup(long).length, 2);
  assert.equal(firstGroup([answer("huge", 10, "x".repeat(50_000)), answer("b", 5)]).length, 1);
  assert.equal(firstGroup([answer("a", 5), answer("b", 5)]).length, 2);
});

test("the interview score is the average of its answers", () => {
  const reply = {
    summary: "Fair.", strengths: ["Clear."], improvements: ["Depth.", "Examples.", "Structure."],
    answers: [7, 4].map((score, i) => ({ turnNumber: i + 1, score, feedback: "f", betterAnswer: "b" })),
  };
  assert.equal(checkReport([1, 2], reply).score, 55);
  assert.throws(() => checkReport([1, 2, 3], reply), /turnNumber 3/);
  assert.throws(() => checkReport([1], { ...reply, answers: [{ ...reply.answers[0], score: 11 }] }), /from 0 to 10/);
  assert.throws(() => checkReport([1, 2], { ...reply, strengths: [] }), /must not be empty/);
});

test("the interview opens like a person would", () => {
  assert.match(openingQuestion("Asha", "Backend Developer", "Acme"), /^Hello Asha, .*Backend Developer role at Acme\./);
  assert.match(openingQuestion(null, "Data Analyst", null), /^Hello, .*Data Analyst role\. /);
});

test("whole numbers are asked for without the limits Zod adds", () => {
  const format = replyFormat(z.object({ score: z.number().int() }), "reply");
  assert.deepEqual(format.json_schema.schema?.properties, { score: { type: "integer" } });
});
