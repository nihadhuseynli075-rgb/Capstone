import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";

/**
 * How a hand-in is saved: by the database function complete_attempt (0022) in
 * one step, or in steps where the database does not have it yet (S05 and P37
 * of the 23 Dec 2026 hunt).
 *
 * The database is a stand-in on a local port that answers each request with
 * what the test tells it to. The settings are made before the repository is
 * imported, because the API reads them once, when it loads.
 */

interface Asked {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

const RPC = "/rest/v1/rpc/complete_attempt";
let asked: Asked[] = [];
/** What the function answers, one entry for each call, the last one from then on. "drop" cuts the connection. */
let answers: Array<"drop" | { status: number; body: unknown }> = [];

const database = http.createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const path = (request.url ?? "").split("?")[0];
    asked.push({ method: request.method ?? "", path, body: raw ? JSON.parse(raw) : {} });
    const reply = path === RPC ? (answers.length > 1 ? answers.shift()! : answers[0]) : { status: 200, body: [{ id: "taken" }] };
    if (reply === "drop") return void request.socket.destroy();
    response.writeHead(reply.status, { "content-type": "application/json" });
    response.end(JSON.stringify(reply.body));
  });
});

let completeAttempt: typeof import("./attemptRepository").completeAttempt;

before(async () => {
  await new Promise<void>((resolve) => database.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, {
    SUPABASE_URL: `http://127.0.0.1:${(database.address() as AddressInfo).port}`,
    SUPABASE_SECRET_KEY: "test-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-key"
  });
  ({ completeAttempt } = await import("./attemptRepository"));
});

after(async () => {
  database.closeAllConnections();
  await new Promise((resolve) => database.close(resolve));
});

beforeEach(() => {
  asked = [];
});

const handIn = () =>
  completeAttempt({
    attemptId: randomUUID(),
    score: 1,
    totalMarks: 2,
    totalQuestions: 2,
    percentage: 50,
    timeTakenSeconds: 60,
    answers: [
      { position: 1, studentAnswer: "4", isCorrect: true, score: 1, feedback: null },
      { position: 2, studentAnswer: "", isCorrect: false, score: 0, feedback: null }
    ]
  });

describe("a hand-in is saved by the database in one step", () => {
  test("the result and every answer go in one request", async () => {
    answers = [{ status: 200, body: true }];
    assert.equal(await handIn(), true);
    assert.deepEqual(asked.map((request) => request.path), [RPC]);
    assert.deepEqual(asked[0].body.p_answers, [
      { position: 1, student_answer: "4", is_correct: true, score: 1, feedback: null },
      { position: 2, student_answer: "", is_correct: false, score: 0, feedback: null }
    ]);
  });

  test("a hand-in that came second is told so", async () => {
    answers = [{ status: 200, body: false }];
    assert.equal(await handIn(), false);
    assert.equal(asked.length, 1);
  });

  test("a lost reply is asked for again as the same hand-in", async () => {
    answers = ["drop", { status: 200, body: true }];
    assert.equal(await handIn(), true);
    assert.equal(asked.length, 2);
    assert.deepEqual(asked[1].body, asked[0].body);
  });

  test("a refusal is an error, and nothing else is written", async () => {
    answers = [{ status: 400, body: { code: "23514", message: "refused" } }];
    await assert.rejects(handIn(), /Failed to save result: refused/);
    assert.deepEqual(asked.map((request) => request.path), [RPC]);
  });

  // Last: from here on the database counts as one without the function.
  test("a database without the function is written to in steps, and not asked again at once", async () => {
    answers = [{ status: 404, body: { code: "PGRST202", message: "Could not find the function" } }];
    const steps = ["/rest/v1/test_attempts", "/rest/v1/attempt_questions", "/rest/v1/attempt_questions"];
    assert.equal(await handIn(), true);
    assert.deepEqual(asked.map((request) => request.path), [RPC, ...steps]);

    asked = [];
    assert.equal(await handIn(), true);
    assert.deepEqual(asked.map((request) => request.path), steps);
  });
});
