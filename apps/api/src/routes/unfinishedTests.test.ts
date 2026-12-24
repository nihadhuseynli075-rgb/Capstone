import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";
import type { AttemptQuestion } from "../repositories/attemptRepository";

/**
 * Tests that were started and never handed in, on the repository's stand-in
 * for Supabase: which are deleted (S04 of the 23 Dec 2026 hunt), and what the
 * browser is then told. The settings are made before the routes are imported,
 * because the API reads them once, when it loads.
 */

const DAY = 24 * 60 * 60 * 1000;
const headers = { apikey: "standin-secret", authorization: "Bearer standin-secret", "content-type": "application/json" };

let standin: { url: string; close: () => Promise<void> };
let api: http.Server;
let base = "";
let repository: typeof import("../repositories/attemptRepository");

async function rows<T>(path: string, method = "GET", body?: unknown): Promise<T[]> {
  const response = await fetch(`${standin.url}/rest/v1/${path}`, {
    method,
    headers: { ...headers, prefer: "return=representation" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  assert.ok(response.ok, `${method} ${path}: ${response.status}`);
  return (await response.json()) as T[];
}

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
  repository = await import("../repositories/attemptRepository");

  const app = express();
  app.use(express.json());
  app.use("/api/tests", testsRouter);
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api/tests`;
});

after(async () => {
  api.closeAllConnections();
  await new Promise((resolve) => api.close(resolve));
  await standin.close();
});

beforeEach(async () => {
  await rows("test_attempts?created_at=gt.1970-01-01T00:00:00Z", "DELETE");
});

const question: AttemptQuestion = {
  questionId: null,
  position: 0,
  subjectId: "math",
  topicId: "algebra",
  difficulty: "easy",
  type: "multiple-choice",
  prompt: "What is 2 + 2?",
  options: ["1", "2", "3", "4"],
  correctAnswer: "4",
  marks: 1,
  explanation: "",
  imageUrl: null,
  studentAnswer: null,
  isCorrect: null,
  score: null,
  feedback: null
};

/** A test started so many days ago, with whatever else its row holds. */
async function started(days: number, more: Record<string, unknown> = {}, studentKey: string = randomUUID()): Promise<string> {
  const attempt = await repository.createAttempt({
    studentKey,
    settings: { subjectId: "math", topicIds: ["algebra"], difficultyMode: "custom", questionCount: 1, timeLimitMinutes: null },
    questions: [question]
  });
  await rows(`test_attempts?id=eq.${attempt.id}`, "PATCH", { created_at: ago(days), ...more });
  return attempt.id;
}

const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const left = async () => new Set((await rows<{ id: string }>("test_attempts?select=id")).map((row) => row.id));
const cleanUp = (days = 30, keep?: ReadonlySet<string>) => repository.deleteUnfinishedAttempts(days, { restMs: 0, keep });

describe("unfinished tests are deleted", () => {
  test("only those never handed in, of a guest and of an account, with their questions", async () => {
    const account = randomUUID();
    await rows("profiles", "POST", { id: account, email: "a@example.test" });
    const guestOld = await started(31);
    const accountOld = await started(31, { student_id: account }, account);
    const pausedOld = await started(60, { time_limit_minutes: 20, paused_at: ago(31) });
    const timedOld = await started(31, { time_limit_minutes: 20, paused_seconds: 60 });
    const stay = [
      await started(29),
      await started(29, { student_id: account }, account),
      await started(60, { time_limit_minutes: 20, paused_at: ago(29) }),
      await started(30.1, { time_limit_minutes: 180 }),
      await started(400, { submitted_at: ago(399), score: 1 }),
      await started(400, { submitted_at: ago(399), score: 1, student_id: account }, account)
    ];

    assert.equal(await cleanUp(), 4);
    assert.deepEqual(await left(), new Set(stay));
    const questions = await rows<{ attempt_id: string }>("attempt_questions?select=attempt_id");
    assert.deepEqual(new Set(questions.map((row) => row.attempt_id)), new Set(stay));
    for (const id of [guestOld, accountOld, pausedOld, timedOld]) assert.equal(await repository.getAttempt(id), null);
  });

  test("the setting: 0 is never, 40 is after 40 days", async () => {
    const [old, older] = [await started(39), await started(41)];
    assert.equal(await cleanUp(0), 0);
    assert.equal(await cleanUp(40), 1);
    assert.deepEqual(await left(), new Set([old]));
    assert.ok(older);
  });

  test("more than one portion, past those that stay, and by two servers at once", async () => {
    const stay: string[] = [];
    for (let index = 0; index < 130; index += 1) {
      if (index % 3 === 0) stay.push(await started(60, { time_limit_minutes: 20, paused_at: ago(2) }));
      else await started(31);
    }
    const [one, other] = await Promise.all([cleanUp(), cleanUp()]);
    assert.equal(one + other, 130 - stay.length);
    assert.deepEqual(await left(), new Set(stay));
  });

  test("not one whose hand-in is being marked", async () => {
    const id = await started(31);
    assert.equal(await cleanUp(30, new Set([id])), 0);
    assert.equal(await cleanUp(), 1);
  });
});

describe("a test that is not there any more", () => {
  const studentKey = randomUUID();
  const ask = async (id: string) => {
    const answers = [
      await fetch(`${base}/attempts/${id}?studentKey=${studentKey}`),
      ...(await Promise.all(
        [
          ["submit", { studentKey, timeTakenSeconds: 1, answers: [] }],
          ["pause", { studentKey }],
          ["resume", { studentKey }]
        ].map(([action, body]) =>
          fetch(`${base}/${id}/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
        )
      ))
    ];
    return Promise.all(answers.map(async (answer) => [answer.status, ((await answer.json()) as { code?: string }).code]));
  };

  test("is only called gone while the database shows what only the secret key can read", async () => {
    // An empty question bank is what a wrong key or a wrong project looks like.
    assert.deepEqual(await ask(randomUUID()), Array(4).fill([404, undefined]));

    await rows("questions", "POST", {
      subject_id: "math",
      topic_id: "algebra",
      difficulty: "easy",
      type: "multiple-choice",
      prompt: "2 + 2?",
      options: ["1", "4"],
      correct_answer: "4"
    });
    assert.deepEqual(await ask(randomUUID()), Array(4).fill([404, "test-gone"]));
  });
});
