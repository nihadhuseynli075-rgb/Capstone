import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { NextFunction, Request, Response } from "express";

/**
 * Who sees what of the student who published a test for everyone
 * (R1223-Nihad-S03), read from the raw answers of the real routes over the
 * repository's Supabase stand-in: the name and the photo are for friends, and
 * must not be in any answer another student, or nobody signed in, is given.
 */

const headers = { apikey: "standin-secret", authorization: "Bearer standin-secret", "content-type": "application/json" };
const NAME = "Leyla Testova";
const PHOTO = "https://lh3.googleusercontent.com/a/leyla-photo";

interface Student {
  id: string;
  token: string;
}

let standin: { url: string; close: () => Promise<void> };
let api: http.Server;
let base = "";
let admin = "";
let author: Student;
let username = "";
let testId = "";

async function call(token: string | null, method: string, route: string, body?: unknown) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const raw = await response.text();
  return { status: response.status, raw, body: JSON.parse(raw) as Record<string, any> };
}

async function rest(method: string, route: string, body?: unknown) {
  const response = await fetch(`${standin.url}/rest/v1/${route}`, {
    method,
    headers: { ...headers, prefer: "return=representation" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const raw = await response.text();
  assert.ok(response.ok, raw);
  return JSON.parse(raw) as Array<Record<string, any>>;
}

async function student(fullName: string): Promise<Student> {
  const made = await fetch(`${standin.url}/__standin/users`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `${randomUUID()}@standin.test`, password: "password1", fullName })
  });
  const { session } = (await made.json()) as { session: { access_token: string; user: { id: string } } };
  return { id: session.user.id, token: session.access_token };
}

const befriend = (one: Student, other: Student, status: "accepted" | "pending") =>
  rest("POST", "friendships", { user_id: one.id, friend_id: other.id, status });

/** The author as the list of tests for everyone gives them to this student, and that whole answer as it was sent. */
async function authorFor(reader: Student) {
  const answer = await call(reader.token, "GET", "/student-tests/community");
  assert.equal(answer.status, 200, answer.raw);
  const listed = (answer.body.tests as Array<Record<string, any>>).find((shown) => shown.id === testId);
  assert.ok(listed, "the published test is not listed");
  return { author: listed.author as Record<string, unknown>, raw: answer.raw };
}

/** Nothing of the name, in either order or alone, and nothing of the photo. */
function givesNothingAway(raw: string): void {
  assert.doesNotMatch(raw, /leyla|testova/i);
  assert.ok(!raw.includes("leyla-photo") && !raw.includes("googleusercontent"), raw);
}

before(async () => {
  // A variable, so that the compiler does not look for types in a script that has none.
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
  const { studentTestSittingRouter, studentTestsRouter } = await import("./studentTests");
  const { friendsRouter } = await import("./friends");
  const { testsRouter } = await import("./tests");
  const { adminRouter } = await import("./admin");
  const app = express();
  app.use(express.json());
  app.use("/api/student-tests", studentTestSittingRouter);
  app.use("/api/student-tests", studentTestsRouter);
  app.use("/api/friends", friendsRouter);
  app.use("/api/tests", testsRouter);
  app.use("/api/admin", adminRouter);
  // Four parameters, which is how Express tells an error handler from a route.
  app.use((error: Error, _request: Request, response: Response, _next: NextFunction) => {
    response.status(500).json({ message: String(error) });
  });
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api`;
  admin = (await call(null, "POST", "/admin/login", { password })).body.token;

  author = await student(NAME);
  // A username with nothing of the name in it, unlike the one made at sign-up,
  // so that every trace of the name in an answer counts.
  const [profile] = await rest("PATCH", `profiles?id=eq.${author.id}`, { avatar_url: PHOTO, username: "blue_kite" });
  username = profile.username;
  assert.ok(username, "the author has no username");

  const saved = await call(author.token, "POST", "/student-tests", {
    title: "Fractions",
    subjectId: "math",
    difficulty: "easy",
    visibility: "public",
    timeLimitMinutes: null,
    items: [
      { kind: "own", type: "multiple-choice", prompt: "Half of 4?", options: ["2", "3"], correctAnswer: "2", explanation: "", imageUrl: null }
    ]
  });
  assert.equal(saved.status, 201, saved.raw);
  testId = saved.body.test.id;
});

after(async () => {
  api.closeAllConnections();
  await new Promise((resolve) => api.close(resolve));
  await standin.close();
});

describe("a friend request", () => {
  const known = () => ({ id: author.id, fullName: NAME, username, avatarUrl: PHOTO });
  const stranger = () => ({ id: author.id, fullName: `@${username}`, username, avatarUrl: null });
  const ask = (from: Student, whom: string) => call(from.token, "POST", "/friends/requests", { emailOrUsername: whom });
  const friendsPage = async (reader: Student) => {
    const answer = await call(reader.token, "GET", "/friends");
    assert.equal(answer.status, 200, answer.raw);
    return answer;
  };

  test("shows whoever asks only the username until it is accepted, asked by username or by email", async () => {
    const [{ email }] = await rest("GET", `profiles?id=eq.${author.id}&select=email`);

    for (const whom of [`@${username}`, email as string]) {
      const asking = await student("Other Student");
      const sent = await ask(asking, whom);
      assert.equal(sent.status, 201, sent.raw);
      assert.deepEqual(sent.body, { outcome: "requested", person: stranger() });
      givesNothingAway(sent.raw);

      const waiting = await friendsPage(asking);
      const [{ requestId, sentAt, ...person }] = waiting.body.outgoing;
      assert.ok(requestId && sentAt);
      assert.deepEqual(person, stranger());
      givesNothingAway(waiting.raw);
      // Asking twice is refused, and says no more than that.
      givesNothingAway((await ask(asking, whom)).raw);

      const accepted = await call(author.token, "POST", `/friends/requests/${requestId}/accept`);
      assert.equal(accepted.status, 200, accepted.raw);
      const [{ id, fullName, username: handle, avatarUrl }] = (await friendsPage(asking)).body.friends;
      assert.deepEqual({ id, fullName, username: handle, avatarUrl }, known());
    }
  });

  test("shows whoever is asked who is asking", async () => {
    const asked = await student("Other Student");
    await befriend(author, asked, "pending");
    const [{ id, fullName, username: handle, avatarUrl }] = (await friendsPage(asked)).body.incoming;
    assert.deepEqual({ id, fullName, username: handle, avatarUrl }, known());
  });

  test("answers with the name at once when the other student had already asked", async () => {
    const asked = await student("Other Student");
    await befriend(author, asked, "pending");
    const sent = await ask(asked, `@${username}`);
    assert.equal(sent.status, 200, sent.raw);
    assert.deepEqual(sent.body, { outcome: "accepted", person: known() });
  });

  test("shows only the username again after a friendship has ended", async () => {
    const former = await student("Former Friend");
    const [{ id }] = await befriend(former, author, "accepted");
    assert.equal((await call(author.token, "DELETE", `/friends/${id}`)).status, 200);
    givesNothingAway((await ask(former, `@${username}`)).raw);
    givesNothingAway((await friendsPage(former)).raw);
  });
});

describe("the author of a test for everyone", () => {
  test("is a username to a student who is not a friend", async () => {
    const shown = await authorFor(await student("Other Student"));
    // Every field there is, so that a new one is noticed here. The name's
    // place holds the username, for a page from before that prints it.
    assert.deepEqual(shown.author, { id: author.id, fullName: `@${username}`, username, avatarUrl: null });
    givesNothingAway(shown.raw);
  });

  test("is still only a username while a friend request waits, whoever sent it", async () => {
    const asked = await student("Other Student");
    await befriend(author, asked, "pending");
    givesNothingAway((await authorFor(asked)).raw);

    const asking = await student("Other Student");
    await befriend(asking, author, "pending");
    givesNothingAway((await authorFor(asking)).raw);
  });

  test("has a name and a photo to a friend, whoever asked, and to themselves", async () => {
    const known = { id: author.id, fullName: NAME, username, avatarUrl: PHOTO };
    const one = await student("First Friend");
    await befriend(author, one, "accepted");
    const two = await student("Second Friend");
    await befriend(two, author, "accepted");

    for (const reader of [one, two, author]) assert.deepEqual((await authorFor(reader)).author, known);
    const page = await call(one.token, "GET", `/student-tests/people/${author.id}`);
    assert.equal(page.status, 200, page.raw);
    assert.equal(page.body.person.fullName, NAME);
    assert.deepEqual(page.body.tests[0].author, known);
  });

  test("is not named by the test a stranger or a guest opens, nor by its result", async () => {
    const stranger = await student("Other Student");
    const readers = [
      { token: stranger.token, studentKey: stranger.id },
      { token: null, studentKey: randomUUID() }
    ];
    for (const { token, studentKey } of readers) {
      const started = await call(token, "POST", `/student-tests/${testId}/start`, { studentKey });
      assert.equal(started.status, 200, started.raw);
      givesNothingAway(started.raw);

      const attempt = started.body.test.id;
      const submitted = await call(token, "POST", `/tests/${attempt}/submit`, {
        studentKey,
        answers: [{ questionId: started.body.test.questions[0].id, answer: "2" }],
        timeTakenSeconds: 5
      });
      assert.equal(submitted.status, 200, submitted.raw);
      givesNothingAway(submitted.raw);
      const result = await call(token, "GET", `/tests/attempts/${attempt}?studentKey=${studentKey}`);
      assert.equal(result.status, 200, result.raw);
      givesNothingAway(result.raw);
      givesNothingAway((await call(token, "GET", `/tests/history?studentKey=${studentKey}`)).raw);
    }
  });

  test("cannot be found by a stranger through the full name", async () => {
    const stranger = await student("Other Student");
    const byName = encodeURIComponent(NAME);
    for (const query of [`search=${byName}`, `q=${byName}`, `author=${byName}`]) {
      givesNothingAway((await call(stranger.token, "GET", `/student-tests/community?${query}`)).raw);
    }
    const page = await call(stranger.token, "GET", `/student-tests/people/${author.id}`);
    assert.equal(page.status, 404);
    givesNothingAway(page.raw);
  });

  test("is nobody to a reader who is not signed in", async () => {
    const list = await call(null, "GET", "/student-tests/community");
    assert.equal(list.status, 401);
    givesNothingAway(list.raw);
  });

  test("is not named by the admin's list of reports either, which shows the test", async () => {
    await rest("POST", "question_reports", {
      reporter_key: randomUUID(),
      position: 0,
      student_test_id: testId,
      subject_id: "math",
      prompt: "Half of 4?",
      reason: "wrong-answer",
      status: "open"
    });
    const reports = await call(admin, "GET", "/admin/reports");
    assert.equal(reports.status, 200, reports.raw);
    assert.match(reports.raw, new RegExp(testId));
    givesNothingAway(reports.raw);
  });
});
