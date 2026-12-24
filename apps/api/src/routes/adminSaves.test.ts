import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";

/**
 * Two saves of the same question or reading text by the admin: from a page
 * that was open while somebody else corrected it (X201), and the same press
 * twice because the first answer was lost (P27). On the repository's own
 * Supabase stand-in, in memory, on a local port.
 */

let standin: { url: string; close: () => Promise<void> };
let api: http.Server;
let base = "";
let token = "";

before(async () => {
  const standinScript = "../../../../scripts/supabase-standin.mjs";
  const { startStandin } = await import(standinScript);
  standin = await startStandin({ port: 0 });
  const password = `admin-${randomUUID()}`;
  Object.assign(process.env, {
    SUPABASE_URL: standin.url,
    SUPABASE_SECRET_KEY: "standin-secret",
    SUPABASE_SERVICE_ROLE_KEY: "standin-secret",
    ADMIN_PASSWORD: password,
    OPENAI_API_KEY: "",
    GEMINI_API_KEY: ""
  });

  const { default: express } = await import("express");
  const { adminRouter } = await import("./admin");
  const app = express();
  app.use(express.json());
  app.use("/api/admin", adminRouter);
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api/admin`;
  token = (await send("POST", "/login", { password })).body.token;
});

after(async () => {
  await new Promise((resolve) => api.close(resolve));
  await standin.close();
});

async function send(method: string, route: string, body?: unknown): Promise<{ status: number; body: Record<string, any> }> {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

const question = {
  subjectId: "math",
  topicId: "algebra",
  difficulty: "easy",
  type: "multiple-choice",
  prompt: "What is 2 + 3?",
  options: ["4", "5"],
  correctAnswer: "4"
};
const text = { subjectId: "english", title: "At the market", body: "Farid sells pomegranets." };

/** The stand-in's clock counts in milliseconds; two saves within one would look like the same version. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const all = async () => (await send("GET", "/questions")).body.questions as Array<Record<string, any>>;

describe("a save from a page that was open before somebody else's correction", () => {
  test("does not put the old answer of a question back", async () => {
    const opened = (await send("POST", "/questions", question)).body.question;
    await tick();
    const corrected = await send("PUT", `/questions/${opened.id}`, { ...question, correctAnswer: "5", updatedAt: opened.updatedAt });
    assert.equal(corrected.status, 200);

    const late = await send("PUT", `/questions/${opened.id}`, { ...question, explanation: "Count on.", updatedAt: opened.updatedAt });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, "changed-elsewhere");
    assert.equal((await all()).find((item) => item.id === opened.id)?.correctAnswer, "5");

    // From the newest version it goes through.
    const again = await send("PUT", `/questions/${opened.id}`, {
      ...question,
      correctAnswer: "5",
      explanation: "Count on.",
      updatedAt: corrected.body.question.updatedAt
    });
    assert.equal(again.status, 200);
  });

  test("the same save pressed again after its answer was lost is not a clash", async () => {
    const opened = (await send("POST", "/questions", question)).body.question;
    await tick();
    const save = { ...question, correctAnswer: "5", updatedAt: opened.updatedAt };
    assert.equal((await send("PUT", `/questions/${opened.id}`, save)).status, 200);
    assert.equal((await send("PUT", `/questions/${opened.id}`, save)).status, 200);
  });

  test("a deleted question is still not found, and a page without the version still saves", async () => {
    const opened = (await send("POST", "/questions", question)).body.question;
    assert.equal((await send("PUT", `/questions/${opened.id}`, question)).status, 200);
    await send("DELETE", `/questions/${opened.id}`);
    assert.equal((await send("PUT", `/questions/${opened.id}`, { ...question, updatedAt: opened.updatedAt })).status, 404);
  });

  test("does not put the old words of a reading text back", async () => {
    const opened = (await send("POST", "/passages", text)).body.passage;
    await tick();
    const right = { ...text, body: "Farid sells pomegranates.", updatedAt: opened.updatedAt };
    assert.equal((await send("PUT", `/passages/${opened.id}`, right)).status, 200);
    assert.equal((await send("PUT", `/passages/${opened.id}`, right)).status, 200);
    assert.equal((await send("PUT", `/passages/${opened.id}`, { ...text, updatedAt: opened.updatedAt })).status, 409);
    const { passages } = (await send("GET", "/passages")).body;
    assert.equal(passages.find((item: { id: string }) => item.id === opened.id).body, "Farid sells pomegranates.");
  });
});

describe("Add pressed again after its answer was lost", () => {
  test("leaves one question, as the form last had it", async () => {
    const id = randomUUID();
    const before = (await all()).length;
    assert.equal((await send("POST", "/questions", { ...question, id })).status, 201);
    const second = await send("POST", "/questions", { ...question, correctAnswer: "5", id });
    assert.equal(second.status, 201);
    assert.equal(second.body.question.id, id);
    assert.equal(second.body.question.correctAnswer, "5");
    assert.equal((await all()).length, before + 1);
  });

  test("leaves one reading text", async () => {
    const id = randomUUID();
    const texts = async () => (await send("GET", "/passages")).body.passages.length as number;
    const before = await texts();
    assert.equal((await send("POST", "/passages", { ...text, id })).status, 201);
    assert.equal((await send("POST", "/passages", { ...text, id })).status, 201);
    assert.equal(await texts(), before + 1);
  });
});
