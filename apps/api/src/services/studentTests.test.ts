import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BankQuestion, OwnQuestion, StudentTestDraft } from "@grade9/shared";
import { studentTestLimits } from "@grade9/shared";
import { questionsOf, readListRows } from "../repositories/studentTestRepository";
import {
  bankForPicking,
  buildPaper,
  canSeeTest,
  checkDraft,
  isUploadedPicture,
  OWN_QUESTION_TOPIC,
  shownPicks,
  studentTestSchema
} from "./studentTests";

const BUCKET = "https://project.supabase.co/storage/v1/object/public/question-images/";

function own(overrides: Partial<OwnQuestion> = {}): OwnQuestion {
  return {
    kind: "own",
    type: "multiple-choice",
    prompt: "What is 2 + 2?",
    options: ["3", "4", "5"],
    correctAnswer: "4",
    explanation: "",
    imageUrl: null,
    ...overrides
  };
}

function draft(overrides: Partial<StudentTestDraft> = {}): StudentTestDraft {
  return {
    title: "My quiz",
    subjectId: "math",
    difficulty: "medium",
    visibility: "friends",
    timeLimitMinutes: null,
    items: [own()],
    ...overrides
  };
}

function bankQuestion(overrides: Partial<BankQuestion> = {}): BankQuestion {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    subjectId: "math",
    topicId: "algebra",
    difficulty: "easy",
    type: "multiple-choice",
    prompt: "Bank question",
    options: ["a", "b"],
    correctAnswer: "a",
    marks: 2,
    explanation: "because",
    imageUrl: null,
    paperYear: null,
    source: null,
    status: "ready",
    translations: {},
    passageId: null,
    ...overrides
  } as BankQuestion;
}

const problemOf = (input: unknown) => {
  const result = checkDraft(input, { bucketPrefix: BUCKET });
  return "problem" in result ? result.problem : null;
};

describe("checkDraft", () => {
  test("a complete test passes", () => {
    assert.equal(problemOf(draft()), null);
  });

  test("needs a title, a known subject and at least one question", () => {
    assert.match(problemOf(draft({ title: "  " })) ?? "", /title/);
    assert.match(problemOf(draft({ subjectId: "chemistry" })) ?? "", /subject/);
    assert.match(problemOf(draft({ items: [] })) ?? "", /at least one question/);
  });

  test("a multiple choice question needs its answer among two or more distinct options", () => {
    assert.match(problemOf(draft({ items: [own({ options: ["4"] })] })) ?? "", /at least 2 options/);
    assert.match(problemOf(draft({ items: [own({ correctAnswer: "6" })] })) ?? "", /right one/);
    assert.match(problemOf(draft({ items: [own({ options: ["4", "4", "5"] })] })) ?? "", /twice/);
  });

  test("a short answer has no options", () => {
    assert.equal(problemOf(draft({ items: [own({ type: "short-answer", options: [], correctAnswer: "4" })] })), null);
    assert.match(
      problemOf(draft({ items: [own({ type: "short-answer", options: ["4"], correctAnswer: "4" })] })) ?? "",
      /no options/
    );
  });

  test("a multiple-select answer is stored in the options' order", () => {
    const result = checkDraft(
      draft({ items: [own({ type: "multiple-select", options: ["a", "b", "c"], correctAnswer: '["c","a"]' })] }),
      { bucketPrefix: BUCKET }
    );
    assert.ok("draft" in result);
    assert.equal((result.draft.items[0] as OwnQuestion).correctAnswer, '["a","c"]');
    assert.match(
      problemOf(draft({ items: [own({ type: "multiple-select", options: ["a", "b"], correctAnswer: '["z"]' })] })) ?? "",
      /one of the options/
    );
  });

  test("the same bank question cannot be picked twice", () => {
    const pick = { kind: "bank" as const, questionId: "11111111-1111-4111-8111-111111111111" };
    assert.match(problemOf(draft({ items: [pick, pick] })) ?? "", /already in the test/);
  });

  test("a picture must be one the upload made", () => {
    assert.equal(problemOf(draft({ items: [own({ imageUrl: `${BUCKET}abc.png` })] })), null);
    assert.match(problemOf(draft({ items: [own({ imageUrl: "https://evil.example/x.png" })] })) ?? "", /upload button/);
    assert.match(problemOf(draft({ items: [own({ imageUrl: `${BUCKET}../other/x.png` })] })) ?? "", /upload button/);
  });

  test("odd but fair text is taken as it is; too long is refused in words", () => {
    const odd = draft({
      title: "Şagirdlər üçün 🚀 test — ünvan",
      items: [own({ prompt: "Найдите x: 2x + 3 = 7 ✏️", options: ["2", "x²", "√(4)"], correctAnswer: "2" })]
    });
    assert.equal(problemOf(odd), null);
    assert.equal(problemOf(draft({ title: "t".repeat(120) })), null);
    assert.match(problemOf(draft({ title: "t".repeat(121) })) ?? "", /at most 120/);
    assert.match(problemOf(draft({ items: [own({ prompt: "p".repeat(2001) })] })) ?? "", /at most 2000/);
    assert.match(problemOf(draft({ items: [own({ options: ["a", "b", "c", "d", "e", "f", "g"], correctAnswer: "a" })] })) ?? "", /at most 6/);
  });

  test("no more questions than the limit", () => {
    assert.match(problemOf(draft({ items: Array.from({ length: 31 }, () => own()) })) ?? "", /at most 30/);
  });
});

describe("isUploadedPicture", () => {
  test("an inline picture only counts with no bucket (memory mode)", () => {
    const inline = "data:image/png;base64,iVBORw0KGgo=";
    assert.equal(isUploadedPicture(inline, null), true);
    assert.equal(isUploadedPicture(inline, BUCKET), false);
    assert.equal(isUploadedPicture("data:text/html;base64,PGI+", null), false);
  });
});

describe("canSeeTest", () => {
  const owner = "owner";
  test("a public test is for everyone, guests included", () => {
    assert.equal(canSeeTest({ ownerId: owner, visibility: "public" }, null, new Set()), true);
  });

  test("a friends-only test is for the owner and their friends", () => {
    const test = { ownerId: owner, visibility: "friends" as const };
    assert.equal(canSeeTest(test, owner, new Set()), true);
    assert.equal(canSeeTest(test, "friend", new Set([owner])), true);
    assert.equal(canSeeTest(test, "stranger", new Set(["someone-else"])), false);
    assert.equal(canSeeTest(test, null, new Set()), false);
  });
});

describe("buildPaper", () => {
  test("own questions and bank picks in order, positions closing up over a missing pick", () => {
    const kept = bankQuestion();
    const paper = buildPaper(
      {
        subjectId: "math",
        difficulty: "hard",
        items: [
          own(),
          { kind: "bank", questionId: "22222222-2222-4222-8222-222222222222" },
          { kind: "bank", questionId: kept.id },
          own({ type: "short-answer", options: [], correctAnswer: "1/5" })
        ]
      },
      new Map([[kept.id, kept]]),
      undefined
    );

    assert.deepEqual(
      paper.attempt.map((question) => question.position),
      [0, 1, 2]
    );
    assert.equal(paper.attempt[0].topicId, OWN_QUESTION_TOPIC);
    assert.equal(paper.attempt[0].difficulty, "hard");
    assert.equal(paper.attempt[0].questionId, null);
    assert.equal(paper.attempt[1].questionId, kept.id);
    assert.equal(paper.attempt[1].marks, 2);
    assert.equal(paper.attempt[2].correctAnswer, "1/5");
    assert.equal(paper.exam[0].id, "own-0");
  });

  test("the browser's copy carries no answers or explanations", () => {
    const paper = buildPaper({ subjectId: "math", difficulty: "easy", items: [own({ explanation: "secret" })] }, new Map(), undefined);
    const shown = JSON.stringify(paper.exam);
    assert.equal(shown.includes("correctAnswer"), false);
    assert.equal(shown.includes("secret"), false);
  });

  test("a pick that is no longer ready, or is a written answer, is left out", () => {
    const draftQuestion = bankQuestion({ id: "33333333-3333-4333-8333-333333333333", status: "draft" });
    const written = bankQuestion({ id: "44444444-4444-4444-8444-444444444444", type: "open-ended" });
    const paper = buildPaper(
      {
        subjectId: "math",
        difficulty: "easy",
        items: [
          { kind: "bank", questionId: draftQuestion.id },
          { kind: "bank", questionId: written.id }
        ]
      },
      new Map([
        [draftQuestion.id, draftQuestion],
        [written.id, written]
      ]),
      undefined
    );
    assert.equal(paper.exam.length, 0);
  });
});

describe("studentTestSchema", () => {
  // GHSA-mrhx-c7xc-m3w5: before zod 4.6.6 a list over its cap still had every
  // item checked, one issue each. The route only answers with the first, but
  // all of them were made in memory first, so the cap is now the only issue.
  test("a test with more questions than allowed gives one issue, not one per question", () => {
    const parsed = studentTestSchema.safeParse({ ...draft(), items: Array.from({ length: 1000 }, () => ({})) });

    assert.equal(parsed.success, false);
    assert.deepEqual(
      parsed.error?.issues.map((issue) => issue.message),
      [`A test can have at most ${studentTestLimits.maxQuestions} questions.`]
    );
  });

  test("a question with more options than allowed gives one issue, not one per option", () => {
    const parsed = studentTestSchema.safeParse({
      ...draft(),
      items: [own({ options: Array.from({ length: 1000 }, () => "") })]
    });

    assert.equal(parsed.success, false);
    assert.deepEqual(
      parsed.error?.issues.map((issue) => issue.message),
      [`A question can have at most ${studentTestLimits.maxOptions} options.`]
    );
  });

  test("a bank pick's id is any id a Postgres uuid column holds, not only an RFC 9562 one", () => {
    // z.guid(), as zod 3's .uuid() took them. zod 4's .uuid() also wants the
    // version and variant bits, and would refuse this id.
    const parsed = studentTestSchema.safeParse({
      ...draft(),
      items: [{ kind: "bank", questionId: "11111111-1111-1111-1111-111111111111" }]
    });

    assert.equal(parsed.success, true);
  });
});

describe("how much a test may hold (R1223-Nihad-S16)", () => {
  const long = (count: number, explanation = 2000) =>
    draft({ items: Array.from({ length: count }, () => own({ explanation: "e".repeat(explanation) })) });

  test("a picture link longer than any the upload makes is refused", () => {
    const link = `${BUCKET}11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg`;
    assert.equal(problemOf(draft({ items: [own({ imageUrl: link })] })), null);
    assert.match(problemOf(draft({ items: [own({ imageUrl: `${BUCKET}${"a".repeat(150_000)}.jpg` })] })) ?? "", /upload button/);
  });

  test("a full test of ordinary questions is saved, one filled to every limit is not", () => {
    assert.equal(problemOf(long(30, 1500)), null);
    const filled = own({ prompt: "p".repeat(2000), options: ["a", "b", "c", "d"].map((o) => o.repeat(300)), correctAnswer: "a".repeat(300), explanation: "e".repeat(2000) });
    assert.match(problemOf(draft({ items: Array.from({ length: 30 }, () => filled) })) ?? "", /too much text/);
  });

  test("a long test from before the limit can still be edited, but not made longer", () => {
    const saved = long(30, 2000);
    const savedTextLength = 70_000;
    assert.ok("problem" in checkDraft(saved, { bucketPrefix: BUCKET }));
    assert.ok("draft" in checkDraft(saved, { bucketPrefix: BUCKET, savedTextLength }));
    assert.ok("problem" in checkDraft(saved, { bucketPrefix: BUCKET, savedTextLength: 60_100 }));
  });
});

describe("the question bank in the site language (R1223-Nihad-B03)", () => {
  const translated = bankQuestion({
    prompt: "Find the area of the circle",
    translations: { ru: { prompt: "Найдите площадь круга", options: ["а", "б"] } }
  });
  const plain = bankQuestion({ id: "22222222-2222-4222-8222-222222222222", prompt: "Solve the equation" });
  const prompts = (options: Parameters<typeof bankForPicking>[1]) =>
    bankForPicking([translated, plain], options).map((question) => question.prompt);

  test("is shown translated, and in its own words where it is not", () => {
    assert.deepEqual(prompts({ language: "ru" }), ["Найдите площадь круга", "Solve the equation"]);
    assert.deepEqual(prompts({}), ["Find the area of the circle", "Solve the equation"]);
  });

  test("is searched in the words that are shown, and still in its own", () => {
    assert.deepEqual(prompts({ language: "ru", search: "ПЛОЩАДЬ" }), ["Найдите площадь круга"]);
    assert.deepEqual(prompts({ language: "ru", search: "circle" }), ["Найдите площадь круга"]);
    assert.deepEqual(prompts({ language: "en", search: "площадь" }), []);
  });

  test("never shows an answer, or one question of a reading passage", () => {
    const [shown] = bankForPicking([translated, bankQuestion({ passageId: "p" })], { language: "ru" });
    assert.equal("correctAnswer" in shown, false);
    assert.equal(bankForPicking([bankQuestion({ passageId: "p" })], {}).length, 0);
  });

  test("picks of a saved test come in the site language, and null once they have left the bank", () => {
    const picks = shownPicks([translated.id, "gone"], new Map([[translated.id, translated]]), "ru");
    assert.equal(picks[translated.id]?.prompt, "Найдите площадь круга");
    assert.equal(picks.gone, null);
  });
});

describe("a list of tests reads no questions (R1223-Nihad-S16)", () => {
  test("asks for the two columns that count them", async () => {
    const asked: string[] = [];
    const { data } = await readListRows(async (columns) => {
      asked.push(columns);
      return { data: [{ question_count: 5, bank_question_ids: ["x", "y"] }], error: null };
    });
    assert.equal(asked.length, 1);
    assert.doesNotMatch(asked[0], /\bitems\b/);
    assert.deepEqual(questionsOf(data[0]), { written: 3, bankIds: ["x", "y"] });
  });

  test("and counts from the questions on a database without migration 0022", async () => {
    const items = [own(), { kind: "bank", questionId: "x" }];
    const { data, error } = await readListRows(async (columns) =>
      columns.includes("question_count")
        ? { data: null, error: { code: "42703", message: "column student_tests.question_count does not exist" } }
        : { data: [{ items }], error: null }
    );
    assert.equal(error, null);
    assert.deepEqual(questionsOf(data[0]), { written: 1, bankIds: ["x"] });
  });

  test("another failure is not tried again", async () => {
    let tries = 0;
    const { error } = await readListRows(async () => ({ data: null, error: { code: `5${(tries += 1)}`, message: "down" } }));
    assert.equal(tries, 1);
    assert.equal(error?.message, "down");
  });
});
