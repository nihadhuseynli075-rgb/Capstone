import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BankQuestion, Passage } from "@grade9/shared";
import { oldTranslatedAnswers, usablePassageFilter, withSaved, writtenAsNow } from "../src/features/admin/questionLists";

const question = (id: string, correctAnswer: string, updatedAt: string) =>
  ({ id, correctAnswer, updatedAt }) as unknown as BankQuestion;

describe("the admin's Write with AI list", () => {
  const draft = question("a", "10", "2026-12-24T10:00:00.12+00:00");
  const saved = question("a", "12", "2026-12-24T10:00:00.123+00:00");

  // X104: a search left in All questions hid the correction, and the old draft was opened and saved again.
  test("shows a corrected question while the list is filtered to others", () => {
    assert.deepEqual(writtenAsNow(withSaved([draft], saved), [], true), [saved]);
  });

  test("shows the newer of the two copies, whichever list holds it", () => {
    assert.deepEqual(writtenAsNow([draft], [saved], false), [saved]);
    assert.deepEqual(writtenAsNow([saved], [draft], false), [saved]);
  });

  test("drops one that is not in the whole bank any more", () => {
    assert.deepEqual(writtenAsNow([draft], [], false), []);
  });
});

// X105: the box said "Any" while the list was still narrowed to a deleted text.
test("a passage filter whose passage is gone is no filter", () => {
  const offered = [{ id: "p1" }] as Passage[];
  assert.equal(usablePassageFilter("p1", offered), "p1");
  assert.equal(usablePassageFilter("none", offered), "none");
  assert.equal(usablePassageFilter("p2", offered), "");
  assert.equal(usablePassageFilter("", offered), "");
});

// D33: 27 cm typed over 26 cm left "26 см", which Russian students went on being marked by.
test("a translated answer left behind by a corrected one is named", () => {
  const answers = (correctAnswer: string, ru?: string, az?: string) => ({
    type: "short-answer" as const,
    correctAnswer,
    translations: { ru: { prompt: "p", correctAnswer: ru }, az: { prompt: "p", correctAnswer: az } }
  });
  const before = answers("26 cm", "26 см", "26 sm");
  assert.deepEqual(oldTranslatedAnswers(before, answers("27 cm", "26 см", "27 sm")), [{ language: "ru", answer: "26 см" }]);
  assert.deepEqual(oldTranslatedAnswers(before, answers("27 cm")), []);
  assert.deepEqual(oldTranslatedAnswers(before, answers("26 cm ", "26 см", "26 sm")), []);
});
