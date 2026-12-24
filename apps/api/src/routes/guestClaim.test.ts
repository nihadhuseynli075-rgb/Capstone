import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { AttemptQuestion } from "../repositories/attemptRepository";

/**
 * Tests taken in a browser before signing in, through the real routes and the
 * repository's own Supabase stand-in: they can be counted before they are
 * moved, and the ones still open can be moved without the handed-in ones.
 */

let standin: { url: string; close: () => Promise<void> };
let api: http.Server;
let base = "";
let attempts: typeof import("../repositories/attemptRepository");

before(async () => {
  // A variable, so that the compiler does not look for types in a script that has none.
  const standinScript = "../../../../scripts/supabase-standin.mjs";
  const { startStandin } = await import(standinScript);
  standin = await startStandin({ port: 0 });
  Object.assign(process.env, {
    SUPABASE_URL: standin.url,
    SUPABASE_SECRET_KEY: "standin-secret",
    SUPABASE_SERVICE_ROLE_KEY: "standin-secret",
    OPENAI_API_KEY: "",
    GEMINI_API_KEY: ""
  });

  const { default: express } = await import("express");
  const { testsRouter } = await import("./tests");
  attempts = await import("../repositories/attemptRepository");
  const app = express();
  app.use(express.json());
  app.use("/api/tests", testsRouter);
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api/tests`;
});

after(async () => {
  await new Promise((resolve) => api.close(resolve));
  await standin.close();
});

async function newStudent(): Promise<{ id: string; token: string }> {
  const response = await fetch(`${standin.url}/__standin/users`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `${randomUUID()}@standin.test`, password: "password1", fullName: "New Student" })
  });
  const made = (await response.json()) as { user: { id: string }; session: { access_token: string } };
  return { id: made.user.id, token: made.session.access_token };
}

async function post(student: { id: string; token: string }, path: string, body: object) {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${student.token}` },
    body: JSON.stringify({ studentKey: student.id, ...body })
  });
  return { status: response.status, body: (await response.json()) as { handedIn?: number; claimed?: number } };
}

const question: AttemptQuestion = {
  questionId: null,
  position: 0,
  subjectId: "math",
  topicId: "algebra",
  difficulty: "easy",
  type: "multiple-choice",
  prompt: "What is 2 + 2?",
  options: ["3", "4"],
  correctAnswer: "4",
  marks: 1,
  explanation: "",
  imageUrl: null,
  studentAnswer: null,
  isCorrect: null,
  score: null,
  feedback: null
};

async function paper(studentKey: string, handedIn: boolean): Promise<string> {
  const { id } = await attempts.createAttempt({
    studentKey,
    settings: { subjectId: "math", topicIds: ["algebra"], difficultyMode: "easy", questionCount: 1, timeLimitMinutes: null },
    questions: [question]
  });
  if (handedIn) {
    const done = await attempts.completeAttempt({
      attemptId: id,
      score: 1,
      totalMarks: 1,
      totalQuestions: 1,
      percentage: 100,
      timeTakenSeconds: 5,
      answers: [{ position: 0, studentAnswer: "4", isCorrect: true, score: 1, feedback: null }]
    });
    assert.equal(done, true);
  }
  return id;
}

/** Whose key a paper is under. */
const ownerOf = async (id: string) => {
  const response = await fetch(`${standin.url}/rest/v1/test_attempts?id=eq.${id}&select=student_key`, {
    headers: { apikey: "standin-secret", authorization: "Bearer standin-secret" }
  });
  return ((await response.json()) as Array<{ student_key: string }>)[0].student_key;
};

describe("tests taken here without an account", () => {
  test("are counted without being moved, the handed-in ones only", async () => {
    const guestKey = randomUUID();
    const student = await newStudent();
    const done = [await paper(guestKey, true), await paper(guestKey, true)];
    await paper(guestKey, false);

    const counted = await post(student, "/claim/count", { guestKey });

    assert.deepEqual(counted, { status: 200, body: { handedIn: 2 } });
    for (const id of done) assert.equal(await ownerOf(id), guestKey);
  });

  test("one still open moves by itself, and a handed-in one never does so", async () => {
    const guestKey = randomUUID();
    const student = await newStudent();
    const done = await paper(guestKey, true);
    const open = await paper(guestKey, false);
    const left = await paper(guestKey, false);
    const somebodyElses = await paper(randomUUID(), false);

    const moved = await post(student, "/claim", { guestKey, onlyOpen: [open, done, somebodyElses] });

    assert.deepEqual(moved, { status: 200, body: { claimed: 1 } });
    assert.equal(await ownerOf(open), student.id);
    assert.equal(await ownerOf(done), guestKey);
    assert.equal(await ownerOf(left), guestKey);
    assert.notEqual(await ownerOf(somebodyElses), student.id);

    // The answer was yes: everything moves, as before.
    assert.equal((await post(student, "/claim", { guestKey })).body.claimed, 2);
    assert.equal(await ownerOf(done), student.id);
  });

  test("another account's cannot be counted, nor any without signing in", async () => {
    const owner = await newStudent();
    await paper(owner.id, true);
    const student = await newStudent();
    assert.equal((await post(student, "/claim/count", { guestKey: owner.id })).status, 403);
    assert.equal((await post({ id: student.id, token: "" }, "/claim/count", { guestKey: randomUUID() })).status, 401);
  });
});
