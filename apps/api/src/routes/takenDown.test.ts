import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { NextFunction, Request, Response } from "express";

/**
 * A test an admin took off the public list, through the real routes and the
 * repository's own Supabase stand-in: it is not listed again until the admin
 * allows it, and everything works on a database without migration 0023 too. A
 * small server in front of the stand-in answers as such a database does.
 */

const headers = { apikey: "standin-secret", authorization: "Bearer standin-secret", "content-type": "application/json" };
const realNow = Date.now;

let standin: { url: string; close: () => Promise<void> };
let front: http.Server;
let api: http.Server;
let base = "";
let admin = "";
let migrated = false;

before(async () => {
  // A variable, so that the compiler does not look for types in a script that has none.
  const standinScript = "../../../../scripts/supabase-standin.mjs";
  const { startStandin } = await import(standinScript);
  standin = await startStandin({ port: 0 });

  front = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks);
      if (!migrated && request.url?.startsWith("/rest/v1/student_tests") && `${request.url}${raw}`.includes("taken_down_at")) {
        response.writeHead(400, { "content-type": "application/json" });
        return response.end(JSON.stringify({ code: "42703", message: "column student_tests.taken_down_at does not exist" }));
      }
      const passed = http.request(`${standin.url}${request.url}`, { method: request.method, headers: request.headers }, (back) => {
        response.writeHead(back.statusCode ?? 500, back.headers);
        back.pipe(response);
      });
      passed.end(raw);
    });
  });
  await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));

  const password = `admin-${randomUUID()}`;
  Object.assign(process.env, {
    SUPABASE_URL: `http://127.0.0.1:${(front.address() as AddressInfo).port}`,
    SUPABASE_SECRET_KEY: "standin-secret",
    SUPABASE_SERVICE_ROLE_KEY: "standin-secret",
    ADMIN_PASSWORD: password,
    OPENAI_API_KEY: "",
    GEMINI_API_KEY: ""
  });

  const { default: express } = await import("express");
  const { studentTestSittingRouter, studentTestsRouter } = await import("./studentTests");
  const { adminRouter } = await import("./admin");
  const app = express();
  app.use(express.json());
  app.use("/api/student-tests", studentTestSittingRouter);
  app.use("/api/student-tests", studentTestsRouter);
  app.use("/api/admin", adminRouter);
  // Four parameters, which is how Express tells an error handler from a route.
  app.use((error: Error, _request: Request, response: Response, _next: NextFunction) => {
    response.status(500).json({ message: String(error) });
  });
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api`;
  admin = (await call("", "POST", "/admin/login", { password })).body.token;
});

after(async () => {
  Date.now = realNow;
  for (const server of [api, front]) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await standin.close();
});

async function call(token: string, method: string, route: string, body?: unknown): Promise<{ status: number; body: Record<string, any> }> {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

const draft = (visibility: "friends" | "public", title = "Fractions") => ({
  title,
  subjectId: "math",
  difficulty: "easy",
  visibility,
  timeLimitMinutes: null,
  items: [{ kind: "own", type: "multiple-choice", prompt: "Half of 4?", options: ["2", "3"], correctAnswer: "2", explanation: "", imageUrl: null }]
});

/** A published test of a new student, and a report about it. */
async function reported(status = "open") {
  const made = await fetch(`${standin.url}/__standin/users`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `${randomUUID()}@standin.test`, password: "password1", fullName: "Test Maker" })
  });
  const token = ((await made.json()) as { session: { access_token: string } }).session.access_token;
  const saved = await call(token, "POST", "/student-tests", draft("public"));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));

  const report = randomUUID();
  const inserted = await fetch(`${standin.url}/rest/v1/question_reports`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      id: report,
      reporter_key: randomUUID(),
      position: 0,
      student_test_id: saved.body.test.id,
      subject_id: "math",
      prompt: "Half of 4?",
      reason: "wrong-answer",
      status
    })
  });
  assert.ok(inserted.ok, await inserted.text());
  return { token, report, id: saved.body.test.id as string, opened: saved.body.test.updatedAt as string };
}

const listed = async (token: string, id: string) =>
  ((await call(token, "GET", "/student-tests/community")).body.tests as Array<{ id: string }>).some((shown) => shown.id === id);
const mine = async (token: string) => (await call(token, "GET", "/student-tests/mine")).body.tests[0] as Record<string, any>;
const save = (made: { token: string; id: string }, body: Record<string, unknown>) =>
  call(made.token, "PUT", `/student-tests/${made.id}`, body);

describe("a test an admin takes off the public list", () => {
  test("before migration 0023, it goes back to friends as it always did", async () => {
    const made = await reported();
    assert.equal(await listed(made.token, made.id), true);

    const taken = await call(admin, "POST", `/admin/reports/${made.report}/unpublish`);

    assert.equal(taken.status, 200, JSON.stringify(taken.body));
    assert.equal(taken.body.studentTest.visibility, "friends");
    assert.equal(taken.body.studentTest.takenDownAt, null);
    assert.equal(await listed(made.token, made.id), false);
    assert.equal((await call(admin, "POST", `/admin/reports/${made.report}/allow-public`)).status, 200);
    assert.equal((await save(made, draft("public"))).body.test.visibility, "public");
    assert.equal(await listed(made.token, made.id), true);
  });

  describe("once migration 0023 has been run", () => {
    before(() => {
      migrated = true;
      // The API asks for the column again after a few minutes.
      Date.now = () => realNow() + 6 * 60_000;
    });

    test("its maker is told, and an old editor cannot make it public again", async () => {
      const made = await reported();
      assert.equal((await mine(made.token)).takenDownAt, null);
      await call(admin, "POST", `/admin/reports/${made.report}/unpublish`);
      assert.ok((await mine(made.token)).takenDownAt);

      // An editor that sends no version, as the older ones do.
      const again = await save(made, draft("public", "Fractions, corrected"));

      assert.equal(again.status, 200, JSON.stringify(again.body));
      assert.equal(again.body.test.title, "Fractions, corrected");
      assert.equal(again.body.test.visibility, "friends");
      assert.ok(again.body.test.takenDownAt);
      assert.equal(await listed(made.token, made.id), false);
    });

    test("an editor that was open before is told why, and can save for friends", async () => {
      const made = await reported();
      await call(admin, "POST", `/admin/reports/${made.report}/unpublish`);

      const refused = await save(made, { ...draft("public", "Corrected"), updatedAt: made.opened });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.code, "taken-down");

      const saved = await save(made, { ...draft("friends", "Corrected"), updatedAt: (await mine(made.token)).updatedAt });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.test.title, "Corrected");
      assert.equal((await call(made.token, "DELETE", `/student-tests/${made.id}`)).status < 300, true);
    });

    test("the admin can allow it again, from a report that is already marked fixed", async () => {
      const made = await reported("resolved");
      await call(admin, "POST", `/admin/reports/${made.report}/unpublish`);
      const reports = (await call(admin, "GET", "/admin/reports?status=resolved")).body.reports as Array<Record<string, any>>;
      assert.ok(reports.find((report) => report.id === made.report)?.studentTest.takenDownAt);

      const allowed = await call(admin, "POST", `/admin/reports/${made.report}/allow-public`);

      assert.equal(allowed.status, 200);
      assert.equal(allowed.body.studentTest.takenDownAt, null);
      // Only the mark goes: publishing stays the maker's choice.
      assert.equal(allowed.body.studentTest.visibility, "friends");
      assert.equal(await listed(made.token, made.id), false);
      assert.equal((await save(made, draft("public"))).body.test.visibility, "public");
      assert.equal(await listed(made.token, made.id), true);
    });
  });
});
