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
/** Set while the stand-in answers every request with an error. */
let down = false;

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

    if (down) {
      response.writeHead(400, { "content-type": "application/json" });
      return response.end(JSON.stringify({ error: { message: "The service is down." } }));
    }

    const text = (body.input?.[0]?.content ?? []).map((part: { text?: string }) => part.text ?? "").join("\n");
    seen.push({ kind: "responses", text });
    const asked = /<student_question>\n([\s\S]*?)\n<\/student_question>/.exec(text)?.[1] ?? "";
    replies += 1;
    // What the model says. "SAY BAD" makes it say something the moderation
    // flags, which is how a reply it should never have written is made here.
    const isMark = body.text?.format?.name === "mark";
    const reply = asked.includes("SAY BAD") ? "Here is FLAG ME for you." : `Reply number ${replies}.`;
    setTimeout(
      () =>
        send({
          status: "completed",
          model: body.model,
          output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(isMark ? { score: 1, feedback: "Good." } : { reply }) }] }],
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
): Promise<{ status: number; body: { reply?: string; earlier?: number; code?: string } }> {
  const response = await fetch(`${base}/api/tests/${paper.attemptId}/explain`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ studentKey: paper.studentKey, position: 0, ...body })
  });
  return { status: response.status, body: (await response.json()) as { reply?: string; code?: string } };
}

/** A bank question about a reading text, and a paper of it, started but not handed in. */
async function paperWithText(type: "open-ended" | "multiple-choice", studentKey: string = randomUUID()) {
  const { createPassage } = await import("../repositories/passageRepository");
  const { createQuestions } = await import("../repositories/questionRepository");
  const passage = await createPassage({ subjectId: "english", title: "The fox", body: "A fox lived in the wood.", paperYear: null, source: null });
  const bank = await createQuestions(
    [0, 1].map((position) => ({
      ...question(position),
      subjectId: "english",
      topicId: "reading",
      difficulty: "easy" as const,
      type,
      paperYear: null,
      source: null,
      translations: {},
      passageId: passage.id,
      passageOrder: position + 1
    }))
  );
  const attempt = await createAttempt({
    studentKey,
    settings: { subjectId: "english", topicIds: ["reading"], difficultyMode: "easy", questionCount: 2, timeLimitMinutes: null },
    questions: bank.map((item, position) => ({ ...question(position), questionId: item.id, subjectId: "english", type }))
  });
  return { attemptId: attempt.id, studentKey };
}

async function post(path: string, body: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(`${base}/api/tests/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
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

  test("each reply says how many earlier ones of the exchange the AI was given", async () => {
    const paper = await handedIn();
    const said = [];
    for (const question of ["", "Why?", "And then?"]) said.push((await explain(paper, { question })).body.earlier);
    assert.deepEqual(said, [0, 1, 2]);
    // Another question's exchange is its own.
    assert.equal((await explain(paper, { position: 1 })).body.earlier, 0);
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
    // Its own code: the student has not asked for a lot of explanations.
    assert.equal((one.status === 429 ? one : two).body.code, "explain-busy");
  });

  test("a press the AI service failed on does not count, so an outage uses up nobody's hour", async () => {
    const paper = await handedIn();
    down = true;
    try {
      for (let press = 1; press <= 31; press += 1) {
        assert.equal((await explain(paper)).body.code, "ai-error", `press ${press}`);
      }
    } finally {
      down = false;
    }
    assert.equal((await explain(paper)).status, 200);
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

describe("a paper with a reading text", () => {
  test("the marker is given the text, and the result carries it once with its questions", async () => {
    const paper = await paperWithText("open-ended");
    seen.length = 0;
    const handed = await post(`${paper.attemptId}/submit`, {
      studentKey: paper.studentKey,
      timeTakenSeconds: 5,
      answers: [
        { questionId: "x", position: 0, answer: "A fox \ud83e lived\u0000 there." },
        { questionId: "x", position: 1, answer: "" }
      ]
    });
    assert.equal(handed.status, 200, JSON.stringify(handed.body));
    assert.equal(handed.body.reviews[0].score, 1);
    // Half an emoji is one more thing Postgres cannot hold (S05).
    assert.equal(handed.body.reviews[0].studentAnswer, "A fox  lived there.");
    assert.match(sentToTheModel()[0], /<reading_text>\nThe fox\n\nA fox lived in the wood\.\n<\/reading_text>/);

    const shown = [{ title: "The fox", body: "A fox lived in the wood.", positions: [0, 1] }];
    const withoutId = (passages: Array<{ id: string }>) => passages.map(({ id: _id, ...rest }) => rest);
    assert.deepEqual(withoutId(handed.body.passages), shown);

    const again = await fetch(`${base}/api/tests/attempts/${paper.attemptId}?studentKey=${paper.studentKey}`);
    assert.deepEqual(withoutId(((await again.json()) as { passages: Array<{ id: string }> }).passages), shown);
  });
});

describe("reports one student may send", () => {
  test("requests that are turned away use up nobody's", async () => {
    const paper = await handedIn();
    const open = await paperWithText("multiple-choice", paper.studentKey);
    const report = (attemptId: string, studentKey: string, position = 0) =>
      post(`${attemptId}/report`, { studentKey, position, reason: "unclear", details: "" });

    // Somebody who knows the student's id, against a test that is not handed
    // in, one that does not exist, and one that is not theirs.
    for (let press = 0; press < 15; press += 1) {
      assert.equal((await report(open.attemptId, paper.studentKey)).status, 409);
      assert.equal((await report(randomUUID(), paper.studentKey)).status, 404);
      assert.equal((await report(paper.attemptId, randomUUID())).status, 403);
    }
    assert.equal((await report(paper.attemptId, paper.studentKey)).status, 201);
    assert.equal((await report(paper.attemptId, paper.studentKey)).body.code, "already-reported");
  });
});
