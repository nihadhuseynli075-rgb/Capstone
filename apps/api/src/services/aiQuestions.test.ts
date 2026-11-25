import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AiQuestionRequest, BankQuestion, QuestionDraft } from "@grade9/shared";
import { agrees, questionsSchema, toDraft, writeQuestions, writeText } from "./aiQuestions";
import type { OpenAiClient } from "./openai";
import { translationProblems } from "./questionTranslations";

const request: AiQuestionRequest = {
  subjectId: "math",
  topicId: "algebra",
  difficulty: "hard",
  type: "multiple-choice",
  count: 2,
  note: ""
};

const wording = (prompt: string, options: string[]) => ({ prompt, options, explanation: "So." });
const raw = (prompt: string, correctOptions: number[] = [1]) => ({
  ...wording(prompt, ["1", "2", "3", "4", "5"]),
  correctOptions,
  ru: wording(`${prompt} ru`, ["1", "2", "3", "4", "5"]),
  az: wording(`${prompt} az`, ["1", "2", "3", "4", "5"])
});

describe("an AI-written question as a draft", () => {
  test("takes the answer by position and keeps both translations", () => {
    const draft = toDraft(raw("Q?"), request) as QuestionDraft;
    assert.equal(draft.correctAnswer, "2");
    assert.equal(draft.difficulty, "hard");
    assert.deepEqual(Object.keys(draft.translations), ["ru", "az"]);
    assert.deepEqual(translationProblems(draft), []);
  });

  test("several right answers are stored as any multiple-select answer is", () => {
    const draft = toDraft(raw("Q?", [2, 0]), { ...request, type: "multiple-select" }) as QuestionDraft;
    assert.equal(draft.correctAnswer, JSON.stringify(["1", "3"]));
  });

  test("one that does not hold together is refused", () => {
    assert.equal(toDraft(raw("Q?", []), request), null);
    assert.equal(toDraft(raw("Q?", [7]), request), null);
    assert.equal(toDraft(raw("Q?", [0, 1]), request), null);
    assert.equal(toDraft(raw("  "), request), null);
    assert.equal(toDraft("nonsense", request), null);
    assert.equal(toDraft(raw("Q?", [0]), { ...request, type: "multiple-select" }), null);
    assert.equal(toDraft(raw("Q?", [0, 1, 2, 3, 4]), { ...request, type: "multiple-select" }), null);
  });

  test("a translation whose options do not line up is left out", () => {
    const draft = toDraft({ ...raw("Q?"), az: wording("az", ["1", "2"]) }, request) as QuestionDraft;
    assert.deepEqual(Object.keys(draft.translations), ["ru"]);
  });

  test("a subject kept in one language is never translated", () => {
    const draft = toDraft(raw("Q?"), { ...request, subjectId: "english", topicId: "grammar" }) as QuestionDraft;
    assert.deepEqual(draft.translations, {});
    assert.doesNotMatch(JSON.stringify(questionsSchema("multiple-choice", false)), /"ru"/);
  });

  test("a short answer may be worded differently in each language", () => {
    const short = (answer: string) => ({ prompt: "P", shortAnswer: answer, explanation: "E" });
    const draft = toDraft({ ...short("7"), ru: short("7"), az: short("7") }, { ...request, type: "short-answer" }) as QuestionDraft;
    assert.equal(draft.correctAnswer, "7");
    assert.deepEqual(draft.options, []);
    assert.deepEqual(translationProblems(draft), []);
  });
});

describe("the check made without the key", () => {
  const draft = toDraft(raw("Q?"), request) as QuestionDraft;

  test("agrees only on the same option", () => {
    assert.equal(agrees(draft, { options: [1], shortAnswer: "" }), true);
    assert.equal(agrees(draft, { options: [0], shortAnswer: "" }), false);
    assert.equal(agrees(draft, { options: [1, 2], shortAnswer: "" }), false);
    assert.equal(agrees(draft, { options: [], shortAnswer: "" }), false);
    assert.equal(agrees(draft, { options: [99], shortAnswer: "" }), false);
    assert.equal(agrees(draft, undefined), false);
  });

  test("takes an equal number as the same short answer", () => {
    const short = { ...draft, type: "short-answer" as const, options: [], correctAnswer: "1/5" };
    assert.equal(agrees(short, { options: [], shortAnswer: "0.2" }), true);
    assert.equal(agrees(short, { options: [], shortAnswer: "" }), false);
  });
});

describe("writing questions", () => {
  const bank = [
    { type: "multiple-choice", difficulty: "easy", prompt: "Old one?", options: ["a", "b"], correctAnswer: "a" },
    { type: "multiple-choice", difficulty: "hard", prompt: "With a picture", options: ["a", "b"], correctAnswer: "a", imageUrl: "https://x/y.png" }
  ] as BankQuestion[];

  function client(questions: unknown[], check: unknown | Error): OpenAiClient {
    return {
      async askForJson(asked) {
        const value = asked.name === "new_questions" ? { questions } : check;
        if (value instanceof Error) throw value;
        return { value, model: "m", inputTokens: 1, outputTokens: 1 };
      },
      isFlagged: async () => false
    };
  }

  test("marks which answers were confirmed, whatever order the check answers in", async () => {
    const check = {
      answers: [
        { question: 1, options: [0], shortAnswer: "" },
        { question: 0, options: [1], shortAnswer: "" }
      ]
    };
    const result = await writeQuestions(request, bank, () => true, client([raw("One"), raw("Two")], check));
    assert.deepEqual(result.questions.map((item) => item.confirmed), [true, false]);
    assert.deepEqual(
      result.questions.map((item) => item.draft.source),
      ["AI-generated", "AI-generated, answer not confirmed"]
    );
    assert.equal(result.dropped, 0);
  });

  test("leaves out repeats, what the form would refuse, and more than was asked for", async () => {
    const check = { answers: [] };
    const repeat = await writeQuestions(request, bank, () => true, client([raw("old  ONE?"), raw("New")], check));
    assert.deepEqual(repeat.questions.map((item) => item.draft.prompt), ["New"]);
    assert.equal(repeat.dropped, 1);

    const refused = await writeQuestions(request, bank, () => false, client([raw("New")], check));
    assert.deepEqual(refused, { questions: [], dropped: 1 });

    const extra = await writeQuestions(request, bank, () => true, client([raw("A"), raw("B"), raw("C")], check));
    assert.equal(extra.questions.length, 2);
  });

  test("a check that fails keeps the questions, unconfirmed", async () => {
    const result = await writeQuestions(request, bank, () => true, client([raw("One")], new Error("down")));
    assert.deepEqual(result.questions.map((item) => item.confirmed), [false]);
  });

  test("shows the bank for style, without questions that need a picture", () => {
    const text = writeText({ ...request, note: "about trains" }, bank);
    assert.match(text, /Old one\?/);
    assert.doesNotMatch(text, /With a picture/);
    assert.match(text, /<admin_note>\nabout trains/);
  });
});
