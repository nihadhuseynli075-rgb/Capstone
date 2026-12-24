import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ExamQuestion } from "@grade9/shared";
import { picksAgain } from "../src/features/studentTests/bankPicks";

const question = (id: string, topicId: string, prompt: string) => ({ id, subjectId: "math", topicId, prompt }) as ExamQuestion;

describe("bank questions in a test, after a change of language (R1223-Nihad-B03)", () => {
  const picks = { a: question("a", "algebra", "Find x"), b: question("b", "algebra", "Solve"), c: question("c", "geometry", "The angle"), gone: null };

  test("come back in the new one, a topic asked for once, and nothing else with them", async () => {
    const asked: string[] = [];
    const again = await picksAgain(picks, async (subjectId, topicId) => {
      asked.push(`${subjectId} ${topicId}`);
      return topicId === "algebra"
        ? [question("a", topicId, "Найдите x"), question("other", topicId, "Другой вопрос"), question("b", topicId, "Решите")]
        : [];
    });
    assert.deepEqual(asked, ["math algebra", "math geometry"]);
    // c was not found: it is left out, and so keeps its text on the page.
    assert.deepEqual(again, { a: question("a", "algebra", "Найдите x"), b: question("b", "algebra", "Решите") });
  });

  test("a failed load fails as a whole, so that no test is half in each language", async () => {
    await assert.rejects(picksAgain(picks, async (_, topicId) => (topicId === "algebra" ? [] : Promise.reject(new Error("offline")))));
  });
});
