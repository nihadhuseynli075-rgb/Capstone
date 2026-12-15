import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { NextFunction, Request, Response } from "express";
import { subjects, testScopeLimits } from "@grade9/shared";

/**
 * What the routes refuse, and in which words, where moving to zod 4 (15 Dec
 * 2026, for advisory GHSA-mrhx-c7xc-m3w5) changed how a request is checked.
 *
 * Supabase is the repository's own stand-in (scripts/supabase-standin.mjs),
 * started here on a local port and held in memory, and the AI client points at
 * a local port nothing listens on: nothing in this file can reach a real
 * project or a paid service. The settings are made before the routes are
 * imported, because the API reads them once, when it loads.
 */

const ADMIN_PASSWORD = `admin-${randomUUID()}`;

/** The refusal admin.ts gives for a subject that is not one of ours. */
const unknownSubject = `The subject must be one of: ${subjects.map((subject) => subject.id).join(", ")}.`;

let standin: { url: string; close: () => Promise<void> };
let api: http.Server;
let base = "";
let adminToken = "";

before(async () => {
  // A variable, so that the compiler does not look for types in a script that has none.
  const standinScript = "../../../../scripts/supabase-standin.mjs";
  const { startStandin } = await import(standinScript);
  standin = await startStandin({ port: 0 });

  Object.assign(process.env, {
    SUPABASE_URL: standin.url,
    SUPABASE_SECRET_KEY: "standin-secret",
    SUPABASE_SERVICE_ROLE_KEY: "standin-secret",
    ADMIN_PASSWORD,
    OPENAI_API_KEY: "",
    // A key, so the AI route goes on to check what it was sent, and a local
    // port nothing listens on, so a request that got past the check by
    // mistake could not leave this machine.
    GEMINI_API_KEY: "not-a-key",
    GEMINI_BASE_URL: "http://127.0.0.1:9"
  });

  const { default: express } = await import("express");
  const { testsRouter } = await import("./tests");
  const { profileRouter } = await import("./profile");
  const { adminRouter } = await import("./admin");
  const { AgeRequiredError, ageRequired } = await import("../modules/student/accountAge");

  const app = express();
  app.use(express.json({ limit: "5mb" }));
  app.use("/api/tests", testsRouter);
  app.use("/api/profile", profileRouter);
  app.use("/api/admin", adminRouter);
  // Four parameters, which is how Express tells an error handler from a route.
  app.use((error: Error, _request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof AgeRequiredError) return response.status(403).json(ageRequired);
    console.error(error);
    response.status(500).json({ message: String(error) });
  });
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;

  const login = await send("POST", "/api/admin/login", { password: ADMIN_PASSWORD });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  adminToken = login.body.token as string;
});

after(async () => {
  await new Promise((resolve) => api.close(resolve));
  await standin.close();
});

async function send(
  method: string,
  route: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; body: Record<string, any> }> {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

/** A signed-in account on the stand-in that has given its year of birth, as the profile routes need. */
async function newStudent(): Promise<string> {
  const response = await fetch(`${standin.url}/__standin/users`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `${randomUUID()}@standin.test`, password: "password1", fullName: "Request Checker" })
  });
  const made = (await response.json()) as { session: { access_token: string } };
  const token = made.session.access_token;
  const aged = await send("POST", "/api/profile/age", { birthYear: 2008 }, token);
  assert.equal(aged.status, 200, JSON.stringify(aged.body));
  return token;
}

/** A bank question the admin form could send. A value of undefined leaves that field out. */
function question(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    subjectId: "math",
    topicId: "algebra",
    difficulty: "easy",
    type: "multiple-choice",
    prompt: "What is 2 + 2?",
    options: ["3", "4", "5"],
    correctAnswer: "4",
    ...overrides
  };
}

describe("a list longer than its cap is refused at the cap (GHSA-mrhx-c7xc-m3w5)", () => {
  // Before zod 4.6.6 a cap added its issue and every item was still checked,
  // one issue each, so a 5 MB body of tiny items made millions of them and ran
  // the API out of memory. Now the cap is the only issue.
  test("a hand-in with more answers than any paper has gives one issue, not one per answer", async () => {
    const sent = await send("POST", `/api/tests/${randomUUID()}/submit`, {
      studentKey: randomUUID(),
      timeTakenSeconds: 60,
      answers: Array.from({ length: 1000 }, () => ({}))
    });

    assert.equal(sent.status, 400);
    assert.equal(sent.body.message, "That submission is not valid.");
    assert.equal(sent.body.issues.fieldErrors.answers.length, 1);
  });

  test("a test asked for with more topics than allowed gives one issue, in its own words", async () => {
    const sent = await send("POST", "/api/tests/generate", {
      subjectId: "math",
      difficultyMode: "easy",
      topicIds: Array.from({ length: 1000 }, () => "")
    });

    assert.equal(sent.status, 400);
    assert.deepEqual(sent.body.issues.fieldErrors.topicIds, [`Choose at most ${testScopeLimits.maxTopics} topics.`]);
  });

  test("a bank question, or a translation of one, with more options than allowed gives one issue", async () => {
    // These lists had no cap at all, so zod 4 checked every option too, and
    // 5 MB of them still ran the API out of memory. The cap of 20 stops it.
    const tooMany = Array.from({ length: 1000 }, () => "");

    const inQuestion = await send("POST", "/api/admin/questions", question({ options: tooMany }), adminToken);
    assert.equal(inQuestion.status, 400);
    assert.equal(inQuestion.body.message, "That question is not valid yet. A question can have at most 20 options");
    assert.deepEqual(inQuestion.body.issues.fieldErrors.options, ["A question can have at most 20 options"]);

    const inTranslation = await send(
      "POST",
      "/api/admin/questions",
      question({ translations: { ru: { prompt: "Сколько будет 2 + 2?", options: tooMany } } }),
      adminToken
    );
    assert.equal(inTranslation.status, 400);
    assert.equal(inTranslation.body.message, "That question is not valid yet. A translation can have at most 20 options");
    assert.deepEqual(inTranslation.body.issues.fieldErrors.translations, ["A translation can have at most 20 options"]);
  });
});

describe("a question translated into some of the site languages", () => {
  // Translations are keyed by site language, and a question is often
  // translated into one before the other. zod 4 wants every key of a record
  // keyed by an enum, so the schema uses partialRecord to keep taking these.
  test("is saved with the translations it has", async () => {
    const sent = await send(
      "POST",
      "/api/admin/questions",
      question({ translations: { ru: { prompt: "Сколько будет 2 + 2?" } } }),
      adminToken
    );

    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.equal(sent.body.question.translations.ru.prompt, "Сколько будет 2 + 2?");
    assert.equal(sent.body.question.translations.az, undefined);
  });
});

describe("a name is measured as the form measures it", () => {
  // In UTF-16 units, as zod 3 measured it: "𠮷" is one character outside the
  // BMP and two units, so the form lets it through as long enough, and the API
  // has to take it too, while 31 of them are 62 units, too long for both. One
  // character inside the BMP is still too short.
  test("a character outside the BMP counts as two: one is long enough, 31 are too long", async () => {
    const token = await newStudent();

    const saved = await send("PATCH", "/api/profile", { fullName: "𠮷" }, token);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));

    const short = await send("PATCH", "/api/profile", { fullName: "李" }, token);
    assert.equal(short.status, 400);
    assert.equal(short.body.code, "name-invalid");
    assert.equal(short.body.message, "That name is too short.");

    const long = await send("PATCH", "/api/profile", { fullName: "𠮷".repeat(31) }, token);
    assert.equal(long.status, 400);
    assert.equal(long.body.code, "name-invalid");
    assert.equal(long.body.message, "That name is too long.");
  });
});

describe("refusals keep their own words", () => {
  // zod 4 no longer reads required_error or invalid_type_error. These
  // messages now come from an error function: without it each one would fall
  // back to zod's own wording, which names a type instead of what to send.
  test("a question with no subject, or a subject that is not text, lists the subjects", async () => {
    for (const subjectId of [undefined, 7]) {
      const sent = await send("POST", "/api/admin/questions", question({ subjectId }), adminToken);

      assert.equal(sent.status, 400);
      assert.equal(sent.body.message, `That question is not valid yet. ${unknownSubject}`);
    }
  });

  test("so does a batch of questions asked of the AI", async () => {
    for (const subjectId of [undefined, 7]) {
      const sent = await send(
        "POST",
        "/api/admin/questions/generate",
        { subjectId, topicId: "algebra", difficulty: "easy", type: "multiple-choice", count: 1 },
        adminToken
      );

      assert.equal(sent.status, 400);
      assert.equal(sent.body.message, unknownSubject);
    }
  });

  test("and a reading passage", async () => {
    for (const subjectId of [undefined, 7]) {
      const sent = await send(
        "POST",
        "/api/admin/passages",
        { subjectId, title: "A passage", body: "Some text to read." },
        adminToken
      );

      assert.equal(sent.status, 400);
      assert.equal(sent.body.message, `That passage is not valid yet. ${unknownSubject}`);
    }
  });

  test("a name or a username that is not text says so", async () => {
    const token = await newStudent();

    for (const fullName of [7, null]) {
      const sent = await send("PATCH", "/api/profile", { fullName }, token);

      assert.equal(sent.status, 400);
      assert.equal(sent.body.code, "name-invalid");
      assert.equal(sent.body.message, "That name is not valid.");
    }

    for (const username of [7, null]) {
      const sent = await send("PATCH", "/api/profile", { username }, token);

      assert.equal(sent.status, 400);
      assert.equal(sent.body.message, "That username is not valid.");
    }
  });
});
