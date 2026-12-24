import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { NextFunction, Request, Response } from "express";
import { countsForProgress } from "@grade9/shared";
import type { AttemptQuestion } from "../repositories/attemptRepository";

/**
 * A test that is handed in after its time was up, through the real routes
 * (A01 of the 23 Dec 2026 hunt): it is marked and shown as late, and counts
 * nowhere. A phone asleep or offline at 0:00 used to cost the whole test.
 *
 * Supabase is the repository's own stand-in, with a small server in front of
 * it that plays the database function complete_attempt (0022), which the
 * stand-in does not have. The settings are made before the routes are
 * imported, because the API reads them once, when it loads.
 */

const LIMIT_MINUTES = 5;
const LIMIT = LIMIT_MINUTES * 60;
const headers = { apikey: "standin-secret", authorization: "Bearer standin-secret", "content-type": "application/json" };

let standin: { url: string; close: () => Promise<void> };
let front: http.Server;
let api: http.Server;
let base = "";
let withFunction = true;
let refuseSave = false;
let createAttempt: typeof import("../repositories/attemptRepository").createAttempt;

async function rows<T>(path: string, method = "GET", body?: unknown): Promise<T[]> {
  const response = await fetch(`${standin.url}/rest/v1/${path}`, {
    method,
    headers: { ...headers, prefer: "return=representation" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  assert.ok(response.ok, `${method} ${path}: ${response.status}`);
  return (await response.json()) as T[];
}

/** What complete_attempt does, as in migration 0022. */
async function completeInOneStep(input: Record<string, unknown>): Promise<boolean> {
  const taken = await rows(`test_attempts?id=eq.${input.p_attempt_id}&submitted_at=is.null`, "PATCH", {
    score: input.p_score,
    total_marks: input.p_total_marks,
    total_questions: input.p_total_questions,
    percentage: input.p_percentage,
    time_taken_seconds: input.p_time_taken_seconds,
    submitted_at: input.p_submitted_at
  });
  if (taken.length === 0) return false;
  for (const { position, ...answer } of input.p_answers as Array<Record<string, unknown>>) {
    await rows(`attempt_questions?attempt_id=eq.${input.p_attempt_id}&position=eq.${position}`, "PATCH", answer);
  }
  return true;
}

before(async () => {
  // A variable, so that the compiler does not look for types in a script that has none.
  const standinScript = "../../../../scripts/supabase-standin.mjs";
  const { startStandin } = await import(standinScript);
  standin = await startStandin({ port: 0 });

  front = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", async () => {
      const raw = Buffer.concat(chunks);
      const answer = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (request.url === "/rest/v1/rpc/complete_attempt" && refuseSave) {
        return answer(400, { code: "23514", message: "refused" });
      }
      if (request.url === "/rest/v1/rpc/complete_attempt") {
        return withFunction
          ? answer(200, await completeInOneStep(JSON.parse(raw.toString())))
          : answer(404, { code: "PGRST202", message: "Could not find the function" });
      }
      const passed = http.request(
        `${standin.url}${request.url}`,
        { method: request.method, headers: request.headers },
        (back) => {
          response.writeHead(back.statusCode ?? 500, back.headers);
          back.pipe(response);
        }
      );
      passed.end(raw);
    });
  });
  await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));

  Object.assign(process.env, {
    SUPABASE_URL: `http://127.0.0.1:${(front.address() as AddressInfo).port}`,
    SUPABASE_SECRET_KEY: "standin-secret",
    SUPABASE_SERVICE_ROLE_KEY: "standin-secret",
    OPENAI_API_KEY: "",
    GEMINI_API_KEY: ""
  });

  const { default: express } = await import("express");
  const { testsRouter } = await import("./tests");
  ({ createAttempt } = await import("../repositories/attemptRepository"));

  const app = express();
  app.use(express.json({ limit: "5mb" }));
  app.use("/api/tests", testsRouter);
  // Four parameters, which is how Express tells an error handler from a route.
  app.use((error: Error, _request: Request, response: Response, _next: NextFunction) => {
    response.status(500).json({ message: String(error) });
  });
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api/tests`;
});

after(async () => {
  for (const server of [api, front]) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await standin.close();
});

const question = (position: number): AttemptQuestion => ({
  questionId: null,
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

/** Turns the clock of a paper: it was started this many seconds ago. */
const startedAgo = (id: string, seconds: number, more: Record<string, unknown> = {}) =>
  rows(`test_attempts?id=eq.${id}`, "PATCH", { created_at: new Date(Date.now() - seconds * 1000).toISOString(), ...more });

async function paper(
  secondsAgo: number,
  { studentKey = randomUUID(), limit = LIMIT_MINUTES, ...more }: { studentKey?: string; limit?: number | null; paused_at?: string; paused_seconds?: number } = {}
) {
  const attempt = await createAttempt({
    studentKey,
    settings: { subjectId: "math", topicIds: ["algebra"], difficultyMode: "custom", questionCount: 5, timeLimitMinutes: limit },
    questions: [0, 1, 2, 3, 4].map(question)
  });
  await startedAgo(attempt.id, secondsAgo, more);
  return { id: attempt.id, studentKey };
}

interface Answered {
  code?: string;
  late?: true;
  timeTakenSeconds: number;
  totalQuestions: number;
  percentage: number;
  comparison: { isPersonalBest: boolean; previousBest: unknown };
}

async function handIn({ id, studentKey }: { id: string; studentKey: string }, right = 5) {
  const response = await fetch(`${base}/${id}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      studentKey,
      timeTakenSeconds: LIMIT,
      answers: [0, 1, 2, 3, 4].map((position) => ({ questionId: "gone", position, answer: position < right ? "4" : "1" }))
    })
  });
  return { status: response.status, body: (await response.json()) as Answered };
}

const get = async (path: string) => (await fetch(`${base}/${path}`)).json();
const storedSeconds = async (id: string) =>
  (await rows<{ time_taken_seconds: number }>(`test_attempts?id=eq.${id}&select=time_taken_seconds`))[0].time_taken_seconds;

for (const present of [true, false]) {
  describe(`a hand-in after the time, with the database function ${present ? "present" : "missing"}`, () => {
    before(() => {
      withFunction = present;
    });

    test("58 seconds after the limit it is an ordinary one", async () => {
      const sat = await paper(LIMIT + 58);
      const { status, body } = await handIn(sat);
      assert.equal(status, 200);
      assert.equal("late" in body, false);
      assert.equal(body.timeTakenSeconds, LIMIT);
      assert.equal(body.comparison.isPersonalBest, true);
      assert.equal(await storedSeconds(sat.id), LIMIT);
    });

    for (const [name, over] of [["62 seconds", 62], ["three days", 3 * 24 * 60 * 60]] as const) {
      test(`${name} after it, it is marked, kept and late, and counts nowhere`, async () => {
        const studentKey = randomUUID();
        await handIn(await paper(60, { studentKey }), 3);

        const sat = await paper(LIMIT + over, { studentKey });
        const { status, body } = await handIn(sat);
        assert.equal(status, 200);
        assert.equal(body.percentage, 100);
        assert.equal(body.late, true);
        assert.equal(body.timeTakenSeconds, LIMIT);
        assert.equal(body.comparison.isPersonalBest, false);
        assert.ok(Math.abs((await storedSeconds(sat.id)) - (LIMIT + over)) <= 2);

        // Shown in the history and opened again, it still says so.
        const { attempts } = await get(`history?studentKey=${studentKey}`);
        assert.deepEqual(attempts.map((row: Answered) => [row.percentage, row.late, countsForProgress(row)]), [
          [100, true, false],
          [60, undefined, true]
        ]);
        assert.equal(attempts[0].timeTakenSeconds, LIMIT);
        const opened = await get(`attempts/${sat.id}?studentKey=${studentKey}`);
        assert.deepEqual([opened.late, opened.timeTakenSeconds, opened.score], [true, LIMIT, 5]);

        // The next test is compared with the one that was on time.
        const next = await handIn(await paper(60, { studentKey }), 4);
        assert.equal(next.body.comparison.isPersonalBest, true);
      });
    }

    test("time that a paused paper stood still does not make it late", async () => {
      const stillPaused = await paper(LIMIT * 10, { paused_at: new Date(Date.now() - LIMIT * 9.5 * 1000).toISOString() });
      assert.equal("late" in (await handIn(stillPaused)).body, false);
      const wentOn = await paper(LIMIT * 10, { paused_seconds: LIMIT * 9 });
      assert.equal("late" in (await handIn(wentOn)).body, false);
      const lateAnyway = await paper(LIMIT * 10, { paused_seconds: LIMIT * 8 });
      assert.equal((await handIn(lateAnyway)).body.late, true);
    });

    test("an untimed paper is never late", async () => {
      const { body } = await handIn(await paper(LIMIT * 100, { limit: null }));
      assert.equal("late" in body, false);
      assert.ok(body.timeTakenSeconds > LIMIT);
    });

    test("sent twice at once it is marked once", async () => {
      const sat = await paper(LIMIT + 600);
      const both = await Promise.all([handIn(sat), handIn(sat)]);
      assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
      assert.equal(both.find(({ status }) => status === 409)?.body.code, "submission-in-progress");
      assert.equal(both.find(({ status }) => status === 200)?.body.late, true);
      assert.equal((await handIn(sat)).body.code, "already-submitted");
    });

    if (present) {
      test("the retry of one handed in on time stays on time", async () => {
        const sat = await paper(LIMIT + 30);
        refuseSave = true;
        assert.equal((await handIn(sat)).status, 500);
        refuseSave = false;
        await startedAgo(sat.id, LIMIT + 300);
        const { status, body } = await handIn(sat);
        assert.equal(status, 200);
        assert.equal("late" in body, false);
        assert.equal(await storedSeconds(sat.id), LIMIT);
      });
    }
  });
}

test("a test handed in before late ones were taken is not late, whatever time it holds", async () => {
  const sat = await paper(60);
  await handIn(sat);
  await rows(`test_attempts?id=eq.${sat.id}`, "PATCH", { time_taken_seconds: 9999, submitted_at: "2026-12-23T12:00:00Z" });
  const { attempts } = await get(`history?studentKey=${sat.studentKey}`);
  assert.deepEqual([attempts[0].late, attempts[0].timeTakenSeconds], [undefined, 9999]);
});
