import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BankQuestion, Difficulty } from "@grade9/shared";
import { attemptScoreValue, levelsDrawn } from "@grade9/shared";
import { fullMockId, fullMockSector, resolveSettings, subjectName, subjectsCovered, timeForServed } from "@grade9/shared";
import { mixTargets, recordedDifficultyMode, shareQuestions, takeMixed } from "./mockTestGenerator";

describe("a full mock's share of each subject", () => {
  test("is even when every subject has enough", () => {
    assert.deepEqual(shareQuestions(9, [50, 50, 50]), [3, 3, 3]);
  });

  test("gives what is left after an even split to the first subjects", () => {
    assert.deepEqual(shareQuestions(10, [50, 50, 50]), [4, 3, 3]);
    assert.deepEqual(shareQuestions(50, [50, 50, 50]), [17, 17, 16]);
  });

  test("hands a subject's shortfall to the others", () => {
    assert.deepEqual(shareQuestions(10, [50, 50, 0]), [5, 5, 0]);
    assert.deepEqual(shareQuestions(12, [2, 50, 50]), [2, 5, 5]);
  });

  test("is short only when the whole bank is", () => {
    assert.deepEqual(shareQuestions(25, [3, 4, 0]), [3, 4, 0]);
    assert.deepEqual(shareQuestions(5, [0, 0, 0]), [0, 0, 0]);
  });

  test("a single subject takes the whole paper", () => {
    assert.deepEqual(shareQuestions(10, [7]), [7]);
    assert.deepEqual(shareQuestions(10, [70]), [10]);
  });
});

describe("full mock ids", () => {
  test("each sector covers Maths, English and its own language", () => {
    assert.deepEqual(subjectsCovered(fullMockId("az")), ["math", "english", "azerbaijani"]);
    assert.deepEqual(subjectsCovered(fullMockId("ru")), ["math", "english", "russian"]);
  });

  test("an ordinary subject covers only itself", () => {
    assert.deepEqual(subjectsCovered("azerbaijani"), ["azerbaijani"]);
    assert.equal(fullMockSector("math"), null);
    assert.equal(fullMockSector("mock-de"), null);
  });

  test("a mock has a name of its own", () => {
    assert.equal(subjectName("mock-az"), "Full mock (Azerbaijani sector)");
    assert.equal(subjectName("azerbaijani"), "Azerbaijani Language");
  });
});

describe("a pace is for each paper", () => {
  test("one subject keeps the preset as it is", () => {
    assert.deepEqual(resolveSettings("medium"), { questionCount: 25, timeLimitMinutes: 30 });
  });

  test("a full mock's three papers each get the whole pace", () => {
    assert.deepEqual(resolveSettings("medium", undefined, 3), { questionCount: 75, timeLimitMinutes: 90 });
    assert.deepEqual(resolveSettings("custom", { questionCount: 10, timeLimitMinutes: 20 }, 3), {
      questionCount: 30,
      timeLimitMinutes: 60
    });
  });

  test("an untimed custom mock stays untimed", () => {
    assert.deepEqual(resolveSettings("custom", { questionCount: 5, timeLimitMinutes: null }, 3), {
      questionCount: 15,
      timeLimitMinutes: null
    });
  });
});

describe("a test the bank could not fill", () => {
  test("keeps the minutes per question it was asked for", () => {
    assert.equal(timeForServed(90, 14, 75), 17);
    assert.equal(timeForServed(30, 20, 25), 24);
  });

  test("keeps its full time when it is not short", () => {
    assert.equal(timeForServed(30, 25, 25), 30);
  });

  test("never drops below the shortest timer, and untimed stays untimed", () => {
    assert.equal(timeForServed(30, 1, 25), 5);
    assert.equal(timeForServed(null, 3, 25), null);
  });
});

let counter = 0;
function single(difficulty: Difficulty): BankQuestion[] {
  counter += 1;
  return [{ id: `q${counter}`, difficulty } as BankQuestion];
}
const units = (counts: Partial<Record<Difficulty, number>>) =>
  (Object.entries(counts) as Array<[Difficulty, number]>).flatMap(([level, count]) =>
    Array.from({ length: count }, () => single(level))
  );
function tally(questions: BankQuestion[]): Record<Difficulty, number> {
  const counts = { easy: 0, medium: 0, hard: 0 };
  for (const question of questions) counts[question.difficulty] += 1;
  return counts;
}

describe("the levels a test draws from", () => {
  test("Easy its own, Medium easy too, Hard all three", () => {
    assert.deepEqual(levelsDrawn("easy"), ["easy"]);
    assert.deepEqual(levelsDrawn("medium"), ["medium", "easy"]);
    assert.deepEqual(levelsDrawn("hard"), ["hard", "medium", "easy"]);
  });

  test("a custom test draws from all of them, or keeps to the one chosen", () => {
    assert.deepEqual(levelsDrawn("custom"), ["hard", "medium", "easy"]);
    assert.deepEqual(levelsDrawn("custom", "mixed"), ["hard", "medium", "easy"]);
    assert.deepEqual(levelsDrawn("custom", "medium"), ["medium"]);
  });
});

describe("how a preset test is made up", () => {
  test("each level has its share, and rounding goes to the test's own", () => {
    assert.deepEqual(mixTargets("hard", 50), { hard: 25, medium: 15, easy: 10 });
    assert.deepEqual(mixTargets("medium", 25), { hard: 0, medium: 15, easy: 10 });
    assert.deepEqual(mixTargets("hard", 10), { hard: 5, medium: 3, easy: 2 });
    assert.deepEqual(mixTargets("hard", 3), { hard: 3, medium: 0, easy: 0 });
    for (let count = 1; count <= 150; count += 1) {
      for (const mode of ["easy", "medium", "hard"] as const) {
        const { easy, medium, hard } = mixTargets(mode, count);
        assert.equal(easy + medium + hard, count);
      }
    }
  });

  test("a full bank gives exactly the shares", () => {
    assert.deepEqual(tally(takeMixed(units({ easy: 60, medium: 60, hard: 60 }), 50, "hard")), { hard: 25, medium: 15, easy: 10 });
    assert.deepEqual(tally(takeMixed(units({ easy: 60, medium: 60 }), 25, "medium")), { hard: 0, medium: 15, easy: 10 });
  });

  test("two hard questions still make a whole Hard test, with both of them in it", () => {
    const paper = takeMixed(units({ easy: 60, medium: 60, hard: 2 }), 50, "hard");
    assert.equal(paper.length, 50);
    // The missing hard ones are made up from medium, the next hardest.
    assert.deepEqual(tally(paper), { hard: 2, medium: 38, easy: 10 });
  });

  test("no question is taken twice, and a short bank gives all it has", () => {
    const paper = takeMixed(units({ easy: 4, medium: 3, hard: 2 }), 50, "hard");
    assert.equal(paper.length, 9);
    assert.equal(new Set(paper.map((question) => question.id)).size, 9);
  });

  test("a passage's questions stay together, in order, even when one share cuts it short", () => {
    const passage = [1, 2, 3, 4].map((n) => ({ id: `p${n}`, difficulty: "medium", passageId: "p", passageOrder: n }) as BankQuestion);
    for (let round = 0; round < 30; round += 1) {
      const ids = takeMixed([passage, ...units({ easy: 1 })], 5, "medium").map((question) => question.id);
      assert.equal(ids.length, 5);
      const at = ids.indexOf("p1");
      assert.deepEqual(ids.slice(at, at + 4), ["p1", "p2", "p3", "p4"]);
    }
  });
});

describe("the level a preset test is recorded as (BUG-051)", () => {
  const served = (...levels: Difficulty[]) => levels.map((difficulty) => ({ difficulty }));

  test("a preset with a question of its own level keeps its level", () => {
    assert.equal(recordedDifficultyMode("hard", served("hard", "medium", "easy")), "hard");
    assert.equal(recordedDifficultyMode("hard", served("easy", "easy", "hard")), "hard");
    assert.equal(recordedDifficultyMode("medium", served("medium", "easy")), "medium");
    assert.equal(recordedDifficultyMode("easy", served("easy")), "easy");
  });

  test("a Hard test with no hard question in it is a mix of easier ones, and is recorded as custom", () => {
    assert.equal(recordedDifficultyMode("hard", served("medium", "medium", "easy")), "custom");
    assert.equal(recordedDifficultyMode("hard", served("easy")), "custom");
  });

  test("so is a Medium one with no medium question", () => {
    assert.equal(recordedDifficultyMode("medium", served("easy", "easy")), "custom");
  });

  test("a custom test stays custom, whatever it holds", () => {
    assert.equal(recordedDifficultyMode("custom", served("easy")), "custom");
    assert.equal(recordedDifficultyMode("custom", served("hard", "medium")), "custom");
  });

  test("so it no longer outranks a harder test it was never as hard as", () => {
    const medium = { percentage: 80, totalQuestions: 40, difficultyMode: "medium" as const };
    const asChosen = { percentage: 80, totalQuestions: 40, difficultyMode: "hard" as const };
    const asRecorded = { ...asChosen, difficultyMode: recordedDifficultyMode("hard", served("medium", "easy")) };

    assert.ok(attemptScoreValue(asChosen) > attemptScoreValue(medium), "this is the bug: Hard outranks a Medium it is not harder than");
    assert.ok(attemptScoreValue(asRecorded) < attemptScoreValue(medium));
  });
});
