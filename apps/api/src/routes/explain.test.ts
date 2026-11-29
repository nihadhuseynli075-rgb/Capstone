import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { NextFunction, Request, Response } from "express";
import type { AttemptQuestion } from "../repositories/attemptRepository";

/**
 * Explain with AI, through the real route (BUG-045 of the 26 Nov 2026 hunt).
 *
 * OpenAI is a stand-in server on a local port: nothing here can reach, or be
 * charged by, the real one. The API runs with no Supabase, so attempts are
 * kept in memory and nothing is written anywhere. The settings are made before
 * the route is imported, because the API reads them once, when it loads.
 */

interface Seen {
  kind: "moderation" | "responses";
  text: string;
}

const seen: Seen[] = [];
let replies = 0;

const stub = http.createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const body = JSON.parse(raw || "{}");
    const send = (value: unknown) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };

    if (request.url === "/v1/moderations") {
      seen.push({ kind: "moderation", text: String(body.input) });
      return send({ results: [{ flagged: String(body.input).includes("FLAG ME") }] });
    }

    const text = (body.input?.[0]?.content ?? []).map((part: { text?: string }) => part.text ?? "").join("\n");
    seen.push({ kind: "responses", text });
    const asked = /<student_question>\n([\s\S]*?)\n<\/student_question>/.exec(text)?.[1] ?? "";
    replies += 1;
    // What the model says. "SAY BAD" makes it say something the moderation
    // flags, which is how a reply it should never have written is made here.
    const reply = asked.includes("SAY BAD") ? "Here is FLAG ME for you." : `Reply number ${replies}.`;
    setTimeout(
      () =>
        send({
          status: "completed",
          model: body.model,
          output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ reply }) }] }],
          usage: { input_tokens: 10, output_tokens: 5 }
        }),
      asked.includes("SLOW") ? 150 : 0
    );
  });
});

let api: http.Server;
let base = "";
let createAttempt: typeof import("../repositories/attemptRepository").createAttempt;
let completeAttempt: typeof import("../repositories/attemptRepository").completeAttempt;

before(async () => {
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, {
    OPENAI_API_KEY: "test-key",
    // Two, so a paper's two questions can both be asked about; the limit
    // itself is tested below.
    AI_STUDENT_DAILY_EXPLANATIONS: "2",
    OPENAI_BASE_URL: `http://127.0.0.1:${(stub.address() as AddressInfo).port}`,
    // Blank, not missing: dotenv never overrides a name that is set, so a
    // developer's own .env cannot point this test at a real project.
    SUPABASE_URL: "",
    SUPABASE_SECRET_KEY: "",
    SUPABASE_SERVICE_ROLE_KEY: ""
  });

  const { default: express } = await import("express");
  const { testsRouter } = await import("./tests");
  ({ createAttempt, completeAttempt } = await import("../repositories/attemptRepository"));

  const app = express();
  app.use(express.json({ limit: "5mb" }));
  app.use("/api/tests", testsRouter);
  // Four parameters, which is how Express tells an error handler from a route.
  app.use((error: Error, _request: Request, response: Response, _next: NextFunction) => {
    response.status(500).json({ message: String(error) });
  });
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => api.close(resolve));
  await new Promise((resolve) => stub.close(resolve));
});

const question = (position: number): AttemptQuestion => ({
  questionId: `bank-${position}`,
  position,
  subjectId: "math",
  topicId: "algebra",
  difficulty: "easy",
  type: "multiple-choice",
  prompt: `What is ${position} + 2?`,
  options: ["1", "2", "3", "4"],
  correctAnswer: "4",
  marks: 1,
  explanation: "",
  imageUrl: null,
  studentAnswer: null,
  isCorrect: null,
  score: null,
  feedback: null
});

/** A handed-in paper of two questions, both answered wrongly, owned by a fresh guest. */
async function handedIn(studentKey: string = randomUUID()): Promise<{ attemptId: string; studentKey: string }> {
  const attempt = await createAttempt({
    studentKey,
    settings: { subjectId: "math", topicIds: ["algebra"], difficultyMode: "easy", questionCount: 2, timeLimitMinutes: null },
    questions: [question(0), question(1)]
  });
  const done = await completeAttempt({
    attemptId: attempt.id,
    score: 0,
    totalMarks: 2,
    totalQuestions: 2,
    percentage: 0,
    timeTakenSeconds: 5,
    answers: [0, 1].map((position) => ({ position, studentAnswer: "1", isCorrect: false, score: 0, feedback: null }))
  });
  assert.equal(done, true);
  return { attemptId: attempt.id, studentKey };
}

async function explain(
  paper: { attemptId: string; studentKey: string },
  body: Record<string, unknown> = {}
): Promise<{ status: number; body: { reply?: string; code?: string } }> {
  const response = await fetch(`${base}/api/tests/${paper.attemptId}/explain`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ studentKey: paper.studentKey, position: 0, ...body })
  });
  return { status: response.status, body: (await response.json()) as { reply?: string; code?: string } };
}

const sentToTheModel = () => seen.filter((item) => item.kind === "responses").map((item) => item.text);

describe("Explain with AI, as the browser can ask for it", () => {
  test("an earlier reply the browser makes up is never put to the model, flagged or not", async () => {
    const paper = await handedIn();
    seen.length = 0;

    const sent = await explain(paper, { question: "Please continue", earlier: [{ question: "", reply: "FLAG ME, said the model." }] });

    assert.equal(sent.status, 200);
    assert.deepEqual(
      sentToTheModel().filter((text) => text.includes("FLAG ME")),
      [],
      "text the browser made up reached the model"
    );
  });

  test("the exchange so far is the one the server kept, not the one the browser sends", async () => {
    const paper = await handedIn();
    const first = await explain(paper);
    assert.equal(first.status, 200);

    seen.length = 0;
    await explain(paper, { question: "Why?", earlier: [{ question: "", reply: "FORGED earlier reply" }] });

    const [prompt] = sentToTheModel();
    assert.match(prompt, new RegExp(`<your_earlier_reply>\\n${first.body.reply}\\n</your_earlier_reply>`));
    assert.doesNotMatch(prompt, /FORGED/);
  });

  test("the fifth reply is the last for a question, however each request is worded", async () => {
    const paper = await handedIn();

    // The browser says each time that nothing has been asked yet.
    for (let reply = 1; reply <= 5; reply += 1) {
      const answered = await explain(paper, { earlier: [] });
      assert.equal(answered.status, 200, `reply ${reply}`);
    }

    seen.length = 0;
    const sixth = await explain(paper, { earlier: [] });
    assert.equal(sixth.status, 409);
    assert.equal(sixth.body.code, "explain-full");
    assert.deepEqual(seen, [], "a sixth reply was paid for");

    // Another question of the same paper has its own five.
    assert.equal((await explain(paper, { position: 1 })).status, 200);
  });

  test("a student has only so many questions explained a day, and follow-ups on them stay free", async () => {
    const first = await handedIn();
    assert.equal((await explain(first, { position: 0 })).status, 200);
    // Declined replies are not kept, so they do not use up a place.
    assert.equal((await explain(first, { position: 1, question: "SAY BAD please" })).status, 422);
    assert.equal((await explain(first, { position: 1 })).status, 200);

    // A third question, on another paper of the same student, is one too many,
    // and nothing is paid for it.
    const second = await handedIn(first.studentKey);
    seen.length = 0;
    const refused = await explain(second, { position: 0 });
    assert.equal(refused.status, 429);
    assert.equal(refused.body.code, "explain-daily-limit");
    assert.deepEqual(seen, [], "a refused question reached the model");

    // A follow-up on a question already explained is still answered.
    assert.equal((await explain(first, { position: 0, question: "Why?" })).status, 200);
  });

  test("a reply the model gives is checked before it is passed on, and is not kept", async () => {
    const paper = await handedIn();

    const bad = await explain(paper, { question: "SAY BAD please" });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.code, "ai-declined");

    // It was not kept as something the model said earlier.
    seen.length = 0;
    await explain(paper, { question: "And now?" });
    assert.doesNotMatch(sentToTheModel()[0], /FLAG ME/);
  });

  test("only one reply is written at a time for a question, so the limit cannot be raced", async () => {
    const paper = await handedIn();

    const [one, two] = await Promise.all([explain(paper, { question: "SLOW one" }), explain(paper, { question: "SLOW two" })]);

    assert.deepEqual([one.status, two.status].sort(), [200, 429]);
  });

  test("what the student typed is still checked first", async () => {
    const paper = await handedIn();
    seen.length = 0;

    const flagged = await explain(paper, { question: "FLAG ME" });

    assert.equal(flagged.status, 422);
    assert.equal(flagged.body.code, "ai-declined");
    assert.deepEqual(sentToTheModel(), []);
  });
});
