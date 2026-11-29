import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AttemptQuestion } from "../repositories/attemptRepository";
import { explainChecked, explainMistake } from "./aiExplain";
import { OpenAiError, type OpenAiClient } from "./openai";

/**
 * What the API promises about Explain with AI whatever the browser sends
 * (BUG-045). OpenAI is a stub here: nothing in this file can reach it.
 */

const question: AttemptQuestion = {
  questionId: "q",
  position: 0,
  subjectId: "math",
  topicId: "algebra",
  difficulty: "easy",
  type: "multiple-choice",
  prompt: "What is 2 + 2?",
  options: ["3", "4", "5"],
  correctAnswer: "4",
  marks: 1,
  explanation: "",
  imageUrl: null,
  studentAnswer: "5",
  isCorrect: false,
  score: 0,
  feedback: null
};

const input = {
  ask: "",
  earlier: [],
  language: "en" as const,
  passage: null,
  loadImage: async () => ({ mimeType: "image/png", data: "AAAA" })
};

/** A stub whose moderation flags any text that says "FLAG ME", and whose model says `reply`. */
function stub(reply: unknown = "Because.") {
  const calls = { asked: [] as string[], moderated: [] as string[] };
  const client: OpenAiClient = {
    async askForJson(request) {
      calls.asked.push(request.parts.map((part) => (part.type === "input_text" ? part.text : "[picture]")).join("\n"));
      return { value: { reply }, model: "m", inputTokens: 1, outputTokens: 1 };
    },
    async isFlagged(text) {
      calls.moderated.push(text);
      return text.includes("FLAG ME");
    }
  };
  return { client, calls };
}

describe("explainMistake checks every word that came from the browser", () => {
  test("an earlier reply is checked as well as an earlier question", async () => {
    const { client, calls } = stub();

    const result = await explainMistake(
      question,
      { ...input, ask: "Please continue", earlier: [{ question: "", reply: "FLAG ME, said the model." }] },
      client
    );

    assert.deepEqual(result, { declined: true });
    assert.deepEqual(calls.asked, [], "nothing flagged is sent on");
    assert.match(calls.moderated.join("\n"), /FLAG ME, said the model\./);
  });

  test("an earlier question that is flagged still stops it", async () => {
    const { client, calls } = stub();

    const result = await explainMistake(
      question,
      { ...input, ask: "Fine", earlier: [{ question: "FLAG ME", reply: "A reply." }] },
      client
    );

    assert.deepEqual(result, { declined: true });
    assert.deepEqual(calls.asked, []);
  });

  test("a clean exchange is checked once, in one request", async () => {
    const { client, calls } = stub();

    await explainMistake(question, { ...input, ask: "Why?", earlier: [{ question: "", reply: "First." }] }, client);

    assert.equal(calls.moderated.length, 1);
  });
});

describe("explainChecked also checks what the model says", () => {
  test("a clean reply is passed on, after it has been checked", async () => {
    const { client, calls } = stub("Because 2 + 2 is 4.");

    assert.deepEqual(await explainChecked(question, input, client), { reply: "Because 2 + 2 is 4." });
    assert.deepEqual(calls.moderated, ["Because 2 + 2 is 4."]);
  });

  test("a flagged reply is turned away, and the student gets nothing of it", async () => {
    const { client } = stub("Here is FLAG ME for you.");

    assert.deepEqual(await explainChecked(question, input, client), { declined: true });
  });

  test("what was declined before the model was asked is not asked again", async () => {
    const { client, calls } = stub();

    assert.deepEqual(await explainChecked(question, { ...input, ask: "FLAG ME" }, client), { declined: true });
    assert.deepEqual(calls.moderated, ["FLAG ME"], "only the student's own words were checked");
    assert.deepEqual(calls.asked, []);
  });

  test("a check that cannot be made lets nothing through", async () => {
    const { client } = stub("Fine.");
    let checks = 0;
    client.isFlagged = async () => {
      checks += 1;
      // The student's words (none here) need no check, so the first check is the reply's.
      throw new OpenAiError("unreachable", "down");
    };

    await assert.rejects(explainChecked(question, input, client), (error) => error instanceof OpenAiError);
    assert.equal(checks, 1);
  });

  test("a reply with nothing in it is not checked, and not passed on", async () => {
    const { client, calls } = stub("   ");

    assert.deepEqual(await explainChecked(question, input, client), { declined: true });
    assert.deepEqual(calls.moderated, []);
  });
});
