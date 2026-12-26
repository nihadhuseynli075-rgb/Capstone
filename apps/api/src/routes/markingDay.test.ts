import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { NextFunction, Request, Response } from "express";
import type { TestResult } from "@grade9/shared";
import type { AttemptQuestion } from "../repositories/attemptRepository";

/**
 * The day's total of written answers marked for everybody together
 * (SEC-Nihad-03), through the real hand-in route.
 *
 * Every hand-in here is a new guest from a new address, so the hourly limits
 * per student and per address never come into it: only the total can stop
 * them. OpenAI is a stand-in server on a local port, so nothing here can
 * reach, or be charged by, the real one, and attempts are kept in memory. The
 * settings are made before the route is imported, because the API reads them
 * once, when it loads. The tests run in order and share the one total.
 */

const DAILY = 4;
/** How many of those are marked before the marker fails on the rest. */
const MARKED = 3;

/** Answers the marker was asked to mark, which are the paid calls. */
let asked = 0;
/** Set while the stand-in answers every request with an error. */
let down = false;

const stub = http.createServer((request, response) => {
  request.resume();
  request.on("end", () => {
    asked += 1;
    response.writeHead(down ? 400 : 200, { "content-type": "application/json" });
    response.end(
      JSON.stringify(
        down
          ? { error: { message: "The service is down." } }
          : {
              status: "completed",
              model: "test-model",
              output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ score: 1, feedback: "Good." }) }] }],
              usage: { input_tokens: 10, output_tokens: 5 }
            }
      )
    );
  });
});

let api: http.Server;
let base = "";
let createAttempt: typeof import("../repositories/attemptRepository").createAttempt;

before(async () => {
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, {
    AI_DAILY_MARKING: String(DAILY),
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: `http://127.0.0.1:${(stub.address() as AddressInfo).port}`,
    // Blank, not missing: dotenv never overrides a name that is set, so a
    // developer's own .env cannot point this test at anything real.
    GEMINI_API_KEY: "",
    SUPABASE_URL: "",
    SUPABASE_SECRET_KEY: "",
    SUPABASE_SERVICE_ROLE_KEY: ""
  });

  const { default: express } = await import("express");
  const { testsRouter } = await import("./tests");
  ({ createAttempt } = await import("../repositories/attemptRepository"));

  const app = express();
  // So each hand-in can come from an address of its own.
  app.set("trust proxy", 1);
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
  await new Promise((resolve) => api.close(resolve));
  await new Promise((resolve) => stub.close(resolve));
});

const question = (position: number, type: "open-ended" | "multiple-choice"): AttemptQuestion => ({
  questionId: null,
  position,
  subjectId: "math",
  topicId: "algebra",
  difficulty: "easy",
  type,
  prompt: `Question ${position}`,
  options: type === "multiple-choice" ? ["1", "2", "3", "4"] : [],
  correctAnswer: type === "multiple-choice" ? "4" : "1 mark: a sentence.",
  marks: 1,
  explanation: "",
  imageUrl: null,
  studentAnswer: null,
  isCorrect: null,
  score: null,
  feedback: null
});

let visitors = 0;

/** A new guest at a new address hands in a paper of `written` written answers and one right choice. */
async function handIn(written: number, answer = "My answer.") {
  visitors += 1;
  const studentKey = randomUUID();
  const questions = [
    ...Array.from({ length: written }, (_, position) => question(position, "open-ended")),
    question(written, "multiple-choice")
  ];
  const attempt = await createAttempt({
    studentKey,
    settings: { subjectId: "math", topicIds: ["algebra"], difficultyMode: "easy", questionCount: questions.length, timeLimitMinutes: null },
    questions
  });
  const response = await fetch(`${base}/${attempt.id}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `203.0.113.${visitors}` },
    body: JSON.stringify({
      studentKey,
      timeTakenSeconds: 5,
      answers: questions.map(({ position, type }) => ({
        questionId: `position-${position}`,
        position,
        answer: type === "multiple-choice" ? "4" : answer
      }))
    })
  });
  return { status: response.status, result: (await response.json()) as TestResult, studentKey };
}

describe("The day's total of written answers marked", () => {
  test("written answers are marked as ever up to the total", async () => {
    const { status, result } = await handIn(MARKED);
    assert.equal(status, 200);
    assert.equal(result.score, MARKED + 1);
    assert.equal(result.reviews[0].feedback, "Good.");
    assert.equal(result.markingDayLimit, undefined);
    assert.equal(asked, MARKED);
  });

  test("one the marker fails on counts too, as it may have been charged, but is not said to be the day's limit", async () => {
    down = true;
    const { status, result } = await handIn(DAILY - MARKED);
    down = false;
    assert.equal(status, 200);
    assert.equal(result.reviews[0].counted, false);
    assert.equal(result.markingDayLimit, undefined);
  });

  test("past it nobody's are sent, and the test is still finished, saved and scored on the rest", async () => {
    asked = 0;
    for (let visitor = 0; visitor < 3; visitor += 1) {
      const { status, result, studentKey } = await handIn(1);
      assert.equal(status, 200);
      assert.equal(asked, 0, "a paid call was made past the day's total");
      assert.equal(result.markingDayLimit, true);
      assert.equal(result.reviews[0].counted, false);
      assert.equal(`${result.score}/${result.totalMarks}`, "1/1", "the other question still counts");

      const reopened = await fetch(`${base}/attempts/${result.attemptId}?studentKey=${studentKey}`);
      assert.equal(reopened.status, 200);
      const saved = (await reopened.json()) as TestResult;
      assert.equal(saved.reviews[0].studentAnswer, "My answer.");
      assert.equal(saved.reviews[0].counted, false);
    }
  });

  test("a blank written answer needs no marker, so it still counts, as 0", async () => {
    const { result } = await handIn(1, "  ");
    assert.equal(`${result.score}/${result.totalMarks}`, "1/2");
    assert.equal(result.markingDayLimit, undefined);
  });
});
