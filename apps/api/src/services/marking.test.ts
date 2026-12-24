import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AttemptSummary } from "@grade9/shared";
import type { AttemptQuestion } from "../repositories/attemptRepository";
import { compareToPrevious, isAnswerCorrect, isScored, markAttempt, writtenAnswersToMark } from "./marking";
import type { WrittenMark } from "./writtenMarking";

function question(overrides: Partial<AttemptQuestion> = {}): AttemptQuestion {
  return {
    questionId: "q1",
    position: 1,
    subjectId: "math",
    topicId: "algebra",
    difficulty: "medium",
    type: "multiple-choice",
    prompt: "2 + 2 = ?",
    options: ["3", "4", "5"],
    correctAnswer: "4",
    marks: 1,
    explanation: "",
    imageUrl: null,
    studentAnswer: null,
    isCorrect: null,
    score: null,
    feedback: null,
    ...overrides
  };
}

function summary(overrides: Partial<AttemptSummary>): AttemptSummary {
  return {
    id: "a1",
    subjectId: "math",
    topicIds: ["algebra"],
    difficultyMode: "medium",
    score: 0,
    totalMarks: 10,
    totalQuestions: 10,
    percentage: 0,
    timeTakenSeconds: 600,
    submittedAt: "2026-09-01T10:00:00.000Z",
    ...overrides
  };
}

describe("isAnswerCorrect", () => {
  test("multiple choice must match the option exactly", () => {
    const mcq = question();
    assert.equal(isAnswerCorrect(mcq, "4"), true);
    assert.equal(isAnswerCorrect(mcq, "3"), false);
    assert.equal(isAnswerCorrect(mcq, " 4"), false);
  });

  test("short answer ignores case and extra spacing, nothing more", () => {
    const short = question({ type: "short-answer", options: [], correctAnswer: "New York" });
    assert.equal(isAnswerCorrect(short, "  new   york "), true);
    assert.equal(isAnswerCorrect(short, "NEW YORK"), true);
    assert.equal(isAnswerCorrect(short, "newyork"), false);
    assert.equal(isAnswerCorrect(short, "New York City"), false);
  });

  test("a blank answer is never correct", () => {
    assert.equal(isAnswerCorrect(question({ type: "short-answer", correctAnswer: " " }), "   "), false);
    assert.equal(isAnswerCorrect(question(), ""), false);
  });

  test("Azerbaijani answers ignore case the way an Azerbaijani reader does", () => {
    const iki = question({ type: "short-answer", options: [], correctAnswer: "İki" });
    assert.equal(isAnswerCorrect(iki, "iki"), true);
    assert.equal(isAnswerCorrect(iki, "İKİ"), true);
    assert.equal(isAnswerCorrect(iki, " İki "), true);
    // "İ" typed as an "I" with a combining dot, as some keyboards send it.
    assert.equal(isAnswerCorrect(iki, "I\u0307ki"), true);

    const alti = question({ type: "short-answer", options: [], correctAnswer: "altı" });
    assert.equal(isAnswerCorrect(alti, "ALTI"), true);
    assert.equal(isAnswerCorrect(alti, "Altı"), true);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "ALTI" }), "altı"), true);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "İKİ" }), "iki"), true);
  });

  test("i and ı are still different letters", () => {
    const alti = question({ type: "short-answer", options: [], correctAnswer: "altı" });
    assert.equal(isAnswerCorrect(alti, "alti"), false);
    assert.equal(isAnswerCorrect(alti, "ALTİ"), false);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "İki" }), "ıki"), false);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "iki" }), "ıkı"), false);
  });

  test("English and Russian answers are marked exactly as before", () => {
    const english = question({ type: "short-answer", options: [], correctAnswer: "It is IN the box" });
    assert.equal(isAnswerCorrect(english, "it is in the box"), true);
    assert.equal(isAnswerCorrect(english, "IT IS IN THE BOX"), true);
    assert.equal(isAnswerCorrect(english, "it is on the box"), false);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "I" }), "i"), true);
    // Nothing says which language an answer is in, so a capital I is still
    // the capital of i as well, as it always was.
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "ALTI" }), "alti"), true);

    const russian = question({ type: "short-answer", options: [], correctAnswer: "Ёлка" });
    assert.equal(isAnswerCorrect(russian, "ёлка"), true);
    assert.equal(isAnswerCorrect(russian, "ЁЛКА"), true);
    // Russian is printed with е for ё as often as not (A03, 23 Dec 2026).
    assert.equal(isAnswerCorrect(russian, "елка"), true);
    assert.equal(isAnswerCorrect(russian, "ёлки"), false);

    const units = question({ type: "short-answer", options: [], correctAnswer: "26 см" });
    assert.equal(isAnswerCorrect(units, "26 СМ"), true);
  });

  test("short answer takes a number with or without its unit, but not another unit", () => {
    const angle = question({ type: "short-answer", options: [], correctAnswer: "115°" });
    assert.equal(isAnswerCorrect(angle, "115"), true);
    assert.equal(isAnswerCorrect(angle, "115 °"), true);
    assert.equal(isAnswerCorrect(angle, "115 градусов"), true);
    assert.equal(isAnswerCorrect(angle, "116"), false);

    // The question's own text says which unit, or which word, fits.
    const seconds = question({ type: "short-answer", options: [], correctAnswer: "252", prompt: "Give the answer in seconds." });
    assert.equal(isAnswerCorrect(seconds, "252 seconds"), true);
    assert.equal(isAnswerCorrect(seconds, "252 minutes"), false);

    // Keys are now written bare, and a student may still add the unit.
    const bare = question({ type: "short-answer", options: [], correctAnswer: "16" });
    assert.equal(isAnswerCorrect(bare, "16 cm"), true);
    assert.equal(isAnswerCorrect(bare, "16cm"), true);
    assert.equal(isAnswerCorrect(bare, "16 см"), true);
    assert.equal(isAnswerCorrect(bare, "16 sm"), true);

    const length = question({ type: "short-answer", options: [], correctAnswer: "26 см" });
    assert.equal(isAnswerCorrect(length, "26 cm"), true);
    assert.equal(isAnswerCorrect(length, "26"), true);
    assert.equal(isAnswerCorrect(length, "26 m"), false);
    assert.equal(isAnswerCorrect(length, "26 mm"), false);

    const area = question({ type: "short-answer", options: [], correctAnswer: "24 cm²" });
    assert.equal(isAnswerCorrect(area, "24"), true);
    assert.equal(isAnswerCorrect(area, "24 см²"), true);
    assert.equal(isAnswerCorrect(area, "24 cm³"), false);

    // A letter that is not a unit is part of the answer.
    const five = question({ type: "short-answer", options: [], correctAnswer: "5" });
    assert.equal(isAnswerCorrect(five, "5x"), false);
    assert.equal(isAnswerCorrect(five, "5 apples"), false);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "4" }), "4²"), false);
  });

  test("short answer takes the same number written another way, only when exactly equal", () => {
    const fifth = question({ type: "short-answer", options: [], correctAnswer: "1/5" });
    assert.equal(isAnswerCorrect(fifth, "2/10"), true);
    assert.equal(isAnswerCorrect(fifth, "0.2"), true);
    assert.equal(isAnswerCorrect(fifth, "0,2"), true);
    assert.equal(isAnswerCorrect(fifth, "2 / 10"), true);
    assert.equal(isAnswerCorrect(fifth, "1/4"), false);

    const half = question({ type: "short-answer", options: [], correctAnswer: "1.5" });
    assert.equal(isAnswerCorrect(half, "3/2"), true);
    assert.equal(isAnswerCorrect(half, "1 1/2"), true);
    assert.equal(isAnswerCorrect(half, "1,5"), true);
    assert.equal(isAnswerCorrect(half, "1.50"), true);
    assert.equal(isAnswerCorrect(half, "15"), false);

    // A rounded decimal is a different answer.
    const third = question({ type: "short-answer", options: [], correctAnswer: "1/3" });
    assert.equal(isAnswerCorrect(third, "0.33"), false);
    assert.equal(isAnswerCorrect(third, "0.333333"), false);

    // The bank prints the minus sign, which a phone keyboard does not have.
    const negative = question({ type: "short-answer", options: [], correctAnswer: "−4" });
    assert.equal(isAnswerCorrect(negative, "-4"), true);
    assert.equal(isAnswerCorrect(negative, "4"), false);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "-3/2" }), "−1.5"), true);

    // Mixed numbers, and what is not one.
    const mixed = question({ type: "short-answer", options: [], correctAnswer: "5 1/7" });
    assert.equal(isAnswerCorrect(mixed, "36/7"), true);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "13" }), "1 3"), false);

    // A zero denominator is not a number, and an expression stays text.
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "0" }), "0/0"), false);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "2√3" }), "2√3"), true);
    assert.equal(isAnswerCorrect(question({ type: "short-answer", options: [], correctAnswer: "2√3" }), "√12"), false);
  });
});

describe("markAttempt", () => {
  test("scores by marks, not by questions answered", () => {
    const questions = [
      question({ questionId: "q1", position: 1, marks: 1 }),
      question({ questionId: "q2", position: 2, marks: 3 })
    ];

    const result = markAttempt(questions, [
      { questionId: "q1", position: 1, answer: "3" },
      { questionId: "q2", position: 2, answer: "4" }
    ]);

    assert.equal(result.score, 3);
    assert.equal(result.totalMarks, 4);
    assert.equal(result.percentage, 75);
    assert.equal(result.correctAnswers, 1);
    assert.equal(result.incorrectAnswers, 1);
    assert.deepEqual(
      result.answers.map((answer) => answer.score),
      [0, 3]
    );
  });

  test("rounds the percentage to one decimal place", () => {
    const questions = [1, 2, 3].map((position) => question({ questionId: `q${position}`, position }));
    const result = markAttempt(questions, [{ questionId: "q1", position: 1, answer: "4" }]);
    assert.equal(result.percentage, 33.3);
  });

  test("an unanswered question is blank and wrong", () => {
    const result = markAttempt([question()], []);
    assert.equal(result.score, 0);
    assert.equal(result.reviews[0].studentAnswer, "");
    assert.equal(result.reviews[0].isCorrect, false);
  });

  test("matches by position, so a question deleted from the bank still marks", () => {
    const deleted = question({ questionId: null, position: 1 });
    const result = markAttempt([deleted], [{ questionId: "q1", position: 1, answer: "4" }]);
    assert.equal(result.score, 1);
    assert.equal(result.reviews[0].questionId, "position-1");
  });

  test("falls back to the question id when an older tab sends no position", () => {
    const result = markAttempt([question()], [{ questionId: "q1", answer: "4" }]);
    assert.equal(result.score, 1);
  });

  test("breaks the score down by topic", () => {
    const questions = [
      question({ questionId: "q1", position: 1, topicId: "algebra", marks: 2 }),
      question({ questionId: "q2", position: 2, topicId: "algebra", marks: 1 }),
      question({ questionId: "q3", position: 3, topicId: "geometry", marks: 1 })
    ];

    const result = markAttempt(questions, [
      { questionId: "q1", position: 1, answer: "4" },
      { questionId: "q3", position: 3, answer: "4" }
    ]);

    assert.deepEqual(result.topicBreakdown, [
      { subjectId: "math", topicId: "algebra", score: 2, marks: 3 },
      { subjectId: "math", topicId: "geometry", score: 1, marks: 1 }
    ]);
  });

  test("an empty paper scores zero rather than dividing by zero", () => {
    const result = markAttempt([], []);
    assert.equal(result.percentage, 0);
    assert.equal(result.totalMarks, 0);
  });

  test("a paper whose every answer is a written one left unmarked has nothing to score out of", () => {
    const written = (position: number) =>
      question({ questionId: `w${position}`, position, type: "open-ended", options: [], marks: 3 });
    const result = markAttempt(
      [written(1), written(2)],
      [
        { questionId: "w1", position: 1, answer: "An answer the marker never saw." },
        { questionId: "w2", position: 2, answer: "Another one." }
      ],
      new Map<number, WrittenMark>([
        [1, { status: "unmarked", reason: "The marker could not be reached." }],
        [2, { status: "unmarked", reason: "The marker could not be reached." }]
      ])
    );

    assert.equal(result.totalMarks, 0);
    assert.equal(isScored(result), false);
  });
});

describe("writtenAnswersToMark", () => {
  test("counts the written answers with something in them, and nothing else", () => {
    const questions = [
      question({ questionId: "mc", position: 0 }),
      question({ questionId: "short", position: 1, type: "short-answer", options: [] }),
      question({ questionId: "w1", position: 2, type: "open-ended", options: [] }),
      question({ questionId: "w2", position: 3, type: "open-ended", options: [] }),
      question({ questionId: "w3", position: 4, type: "open-ended", options: [] })
    ];
    const answers = new Map([
      [0, "4"],
      [1, "something"],
      [2, "A written answer."],
      // Blank ones score 0 without the marker, so they cost nothing.
      [3, "   \n "]
    ]);

    assert.equal(writtenAnswersToMark(questions, answers), 1);
  });

  test("a paper with no written questions has none", () => {
    assert.equal(writtenAnswersToMark([question()], new Map([[1, "4"]])), 0);
  });
});

describe("isScored", () => {
  test("a test with marks available has a score, even a score of nothing", () => {
    assert.equal(isScored({ totalMarks: 10 }), true);
    assert.equal(isScored(summary({ score: 0, totalMarks: 4, percentage: 0 })), true);
  });

  test("a test with no marks available has none", () => {
    assert.equal(isScored({ totalMarks: 0 }), false);
  });
});

describe("compareToPrevious", () => {
  test("the first attempt is a personal best", () => {
    const current = { percentage: 40, totalMarks: 10, totalQuestions: 10, difficultyMode: "easy" as const };
    assert.deepEqual(compareToPrevious(current, []), { isPersonalBest: true, matchedBest: false, previousBest: null });
  });

  test("a perfect easy test does not outrank a strong hard one", () => {
    const hard = summary({ id: "hard", difficultyMode: "hard", percentage: 90, totalQuestions: 50 });
    const current = { percentage: 100, totalMarks: 10, totalQuestions: 10, difficultyMode: "easy" as const };

    const comparison = compareToPrevious(current, [hard]);

    assert.equal(comparison.isPersonalBest, false);
    assert.equal(comparison.previousBest?.percentage, 90);
    assert.equal(comparison.previousBest?.difficultyMode, "hard");
  });

  test("reports the strongest earlier attempt as the one to beat", () => {
    const history = [
      summary({ id: "a", percentage: 50 }),
      summary({ id: "b", percentage: 80, submittedAt: "2026-09-10T10:00:00.000Z" }),
      summary({ id: "c", percentage: 60 })
    ];
    const current = { percentage: 70, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const };

    const comparison = compareToPrevious(current, history);

    assert.equal(comparison.isPersonalBest, false);
    assert.equal(comparison.previousBest?.takenAt, "2026-09-10T10:00:00.000Z");
  });

  test("equalling the best is a match, not a new personal best", () => {
    const history = [summary({ percentage: 80 })];
    const current = { percentage: 80, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const };
    const comparison = compareToPrevious(current, history);

    assert.equal(comparison.isPersonalBest, false);
    assert.equal(comparison.matchedBest, true);
  });

  test("beating the best is a new personal best and not a match", () => {
    const history = [summary({ percentage: 80 })];
    const current = { percentage: 90, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const };
    const comparison = compareToPrevious(current, history);

    assert.equal(comparison.isPersonalBest, true);
    assert.equal(comparison.matchedBest, false);
  });

  test("names the subject the best was in, which can differ from this test's", () => {
    const history = [summary({ subjectId: "math", percentage: 30, difficultyMode: "easy" })];
    const current = { percentage: 20, totalMarks: 10, totalQuestions: 10, difficultyMode: "easy" as const };
    assert.equal(compareToPrevious(current, history).previousBest?.subjectId, "math");
  });

  test("an earlier test with no score is not a best to beat: the first scored test is still the first", () => {
    // Saved as 0/0 and 0% when nothing on it could be marked. Compared, it
    // made the next test "a new personal best" over a previous best of 0/0.
    const history = [summary({ id: "unmarked", score: 0, totalMarks: 0, percentage: 0 })];
    const current = { percentage: 40, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const };

    assert.deepEqual(compareToPrevious(current, history), { isPersonalBest: true, matchedBest: false, previousBest: null });
  });

  test("nor is it the best, whatever its placeholder percentage", () => {
    const history = [
      summary({ id: "scored", percentage: 10 }),
      summary({ id: "unmarked", score: 0, totalMarks: 0, percentage: 100, submittedAt: "2026-09-10T10:00:00.000Z" })
    ];
    const current = { percentage: 20, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const };
    const comparison = compareToPrevious(current, history);

    assert.equal(comparison.isPersonalBest, true);
    assert.equal(comparison.previousBest?.percentage, 10);
  });

  test("a test with no score is neither a new best nor level with one", () => {
    const unmarked = { percentage: 0, totalMarks: 0, totalQuestions: 2, difficultyMode: "medium" as const };

    assert.deepEqual(compareToPrevious(unmarked, []), { isPersonalBest: false, matchedBest: false, previousBest: null });

    // 0% against a best of 0% used to read as matching it.
    const comparison = compareToPrevious(unmarked, [summary({ percentage: 0 })]);
    assert.equal(comparison.isPersonalBest, false);
    assert.equal(comparison.matchedBest, false);
    assert.equal(comparison.previousBest?.percentage, 0);
  });
});

describe("a very short test, and one handed in late (24 Dec 2026)", () => {
  const current = { percentage: 100, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const };
  const short = { ...current, totalMarks: 4, totalQuestions: 4 };
  const nothing = { isPersonalBest: false, matchedBest: false };

  test("neither is a new personal best", () => {
    const history = [summary({ percentage: 10 })];
    assert.partialDeepStrictEqual(compareToPrevious(short, history), nothing);
    assert.partialDeepStrictEqual(compareToPrevious({ ...current, late: true }, history), nothing);
    // As long as the shortest test the builder makes, it counts.
    assert.equal(compareToPrevious({ ...short, totalMarks: 5, totalQuestions: 5 }, history).isPersonalBest, true);
  });

  test("neither is a best to beat", () => {
    const history = [summary({ percentage: 100, totalQuestions: 1 }), summary({ percentage: 100, late: true })];
    assert.deepEqual(compareToPrevious({ ...current, percentage: 40 }, history), {
      isPersonalBest: true,
      matchedBest: false,
      previousBest: null
    });
  });

  test("one that does not say how many questions it had is counted", () => {
    assert.equal(compareToPrevious({ ...current, percentage: 40 }, [summary({ percentage: 60, totalQuestions: 0 })]).isPersonalBest, false);
  });
});

describe("tests with a question a student wrote", () => {
  // The answer key of such a test is its maker's own, so the figure it gives
  // says nothing about how the student does against the bank (BUG-052).
  const OWN = ["student-made"];

  test("one the student wrote is no new personal best, however well it went", () => {
    const history = [summary({ id: "bank", score: 0, percentage: 0 })];
    const current = { percentage: 100, totalMarks: 1, totalQuestions: 1, difficultyMode: "easy" as const, topicIds: OWN };

    const comparison = compareToPrevious(current, history);

    assert.equal(comparison.isPersonalBest, false);
    assert.equal(comparison.matchedBest, false);
    assert.equal(comparison.previousBest?.percentage, 0, "still shows the best of the tests that count");
  });

  test("it is not a best to beat either: a bank test after it is still the first", () => {
    const history = [summary({ id: "own", percentage: 100, topicIds: OWN })];
    const current = { percentage: 40, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const, topicIds: ["algebra"] };

    assert.deepEqual(compareToPrevious(current, history), { isPersonalBest: true, matchedBest: false, previousBest: null });
  });

  test("a bank test is matched against the best of the tests that count, not against the one it never could match", () => {
    const history = [
      summary({ id: "bank", percentage: 80 }),
      summary({ id: "own", percentage: 95, topicIds: OWN, submittedAt: "2026-09-05T10:00:00.000Z" })
    ];
    const current = { percentage: 80, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const, topicIds: ["algebra"] };

    const comparison = compareToPrevious(current, history);

    assert.equal(comparison.matchedBest, true);
    assert.equal(comparison.previousBest?.takenAt, "2026-09-01T10:00:00.000Z");
  });

  test("a paper with one question of its own among bank questions counts as theirs", () => {
    const current = { percentage: 90, totalMarks: 10, totalQuestions: 10, difficultyMode: "custom" as const, topicIds: ["algebra", "student-made"] };

    assert.equal(compareToPrevious(current, [summary({ percentage: 10 })]).isPersonalBest, false);
  });

  test("a result that says nothing of its topics is compared as it always was", () => {
    const current = { percentage: 90, totalMarks: 10, totalQuestions: 10, difficultyMode: "medium" as const };

    assert.equal(compareToPrevious(current, [summary({ percentage: 10 })]).isPersonalBest, true);
  });
});
