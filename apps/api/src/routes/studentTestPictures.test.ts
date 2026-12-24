import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { NextFunction, Request, Response } from "express";

/**
 * The pictures students put in their tests, through the real routes (BUG-048
 * of the 26 Nov 2026 hunt): which folder they go in, and that they are deleted
 * with the question, the test and the account that they belong to.
 *
 * Supabase is the repository's own stand-in (scripts/supabase-standin.mjs),
 * started here on a local port and held in memory: nothing in this file can
 * reach a real project. The settings are made before the routes are imported,
 * because the API reads them once, when it loads.
 */

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

let standin: { url: string; close: () => Promise<void> };
let api: http.Server;
let base = "";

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
  const { studentTestSittingRouter, studentTestsRouter } = await import("./studentTests");
  const { profileRouter } = await import("./profile");
  const { AgeRequiredError, ageRequired } = await import("../modules/student/accountAge");

  const app = express();
  app.use(express.json({ limit: "5mb" }));
  app.use("/api/profile", profileRouter);
  app.use("/api/student-tests", studentTestSittingRouter);
  app.use("/api/student-tests", studentTestsRouter);
  // Four parameters, which is how Express tells an error handler from a route.
  app.use((error: Error, _request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof AgeRequiredError) return response.status(403).json(ageRequired);
    console.error(error);
    response.status(500).json({ message: String(error) });
  });
  api = http.createServer(app);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => api.close(resolve));
  await standin.close();
});

interface Student {
  id: string;
  email: string;
  token: string;
}

async function newStudent(): Promise<Student> {
  const email = `${randomUUID()}@standin.test`;
  const response = await fetch(`${standin.url}/__standin/users`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "password1", fullName: "Picture Maker" })
  });
  const made = (await response.json()) as { user: { id: string }; session: { access_token: string } };
  return { id: made.user.id, email, token: made.session.access_token };
}

async function call(
  student: Student,
  method: string,
  route: string,
  body?: unknown
): Promise<{ status: number; body: Record<string, any> }> {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${student.token}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

/** Every object in the bucket whose path starts with `prefix`, as the stand-in holds them. */
async function stored(prefix = ""): Promise<string[]> {
  const response = await fetch(`${standin.url}/__standin/objects?prefix=${encodeURIComponent(`question-images/${prefix}`)}`);
  const { objects } = (await response.json()) as { objects: string[] };
  return objects.map((path) => path.replace(/^question-images\//, ""));
}

/** A file at the top of the bucket, as the admin's pictures for the bank are put there. */
async function putAtTop(name: string): Promise<string> {
  const response = await fetch(`${standin.url}/storage/v1/object/question-images/${name}`, {
    method: "POST",
    headers: { "content-type": "image/png", authorization: "Bearer standin-secret" },
    body: PNG
  });
  assert.equal(response.status, 200);
  return `${standin.url}/storage/v1/object/public/question-images/${name}`;
}

async function upload(student: Student): Promise<string> {
  const sent = await call(student, "POST", "/api/student-tests/image", {
    fileName: "picture.png",
    contentType: "image/png",
    dataBase64: PNG.toString("base64")
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  return sent.body.imageUrl as string;
}

const pathOf = (url: string) => url.replace(/^.*\/object\/public\/question-images\//, "");

/** Whether the picture a link points at is still in the bucket, wherever in it. */
async function present(url: string): Promise<boolean> {
  return (await stored()).includes(pathOf(url));
}

const question = (prompt: string, imageUrl: string | null) => ({
  kind: "own",
  type: "multiple-choice",
  prompt,
  options: ["yes", "no"],
  correctAnswer: "yes",
  explanation: "",
  imageUrl
});

const draft = (title: string, items: unknown[]) => ({
  title,
  subjectId: "math",
  difficulty: "easy",
  visibility: "friends",
  timeLimitMinutes: null,
  items
});

async function save(student: Student, title: string, items: unknown[]): Promise<string> {
  const made = await call(student, "POST", "/api/student-tests", draft(title, items));
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.test.id as string;
}

describe("a student's picture for a question of their test", () => {
  test("is stored in a folder named after the account", async () => {
    const student = await newStudent();

    const url = await upload(student);

    assert.match(pathOf(url), new RegExp(`^${student.id}/[0-9a-f-]{36}\\.png$`));
    assert.deepEqual(await stored(`${student.id}/`), [pathOf(url)]);
  });

  test("is deleted when its test is deleted", async () => {
    const student = await newStudent();
    const first = await upload(student);
    const second = await upload(student);
    const id = await save(student, "Two pictures", [question("One?", first), question("Two?", second)]);
    assert.equal(await present(first), true);
    assert.equal(await present(second), true);

    const deleted = await call(student, "DELETE", `/api/student-tests/${id}`);

    assert.equal(deleted.status, 200);
    assert.equal(await present(first), false, "the first picture is still in the bucket");
    assert.equal(await present(second), false, "the second picture is still in the bucket");
  });

  test("is deleted when an edit takes it out of its question, and the ones still shown stay", async () => {
    const student = await newStudent();
    const kept = await upload(student);
    const dropped = await upload(student);
    const id = await save(student, "Edited", [question("Kept?", kept), question("Dropped?", dropped)]);

    const edited = await call(student, "PUT", `/api/student-tests/${id}`, draft("Edited", [question("Kept?", kept), question("Dropped?", null)]));

    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(await present(dropped), false, "the dropped picture is still in the bucket");
    assert.equal(await present(kept), true, "the picture still shown was deleted");
  });

  test("is deleted when an edit replaces it with another", async () => {
    const student = await newStudent();
    const old = await upload(student);
    const id = await save(student, "Replaced", [question("Which?", old)]);
    const fresh = await upload(student);

    await call(student, "PUT", `/api/student-tests/${id}`, draft("Replaced", [question("Which?", fresh)]));

    assert.equal(await present(old), false, "the replaced picture is still in the bucket");
    assert.equal(await present(fresh), true);
  });

  test("stays while another test of the account still shows it", async () => {
    const student = await newStudent();
    const shared = await upload(student);
    const first = await save(student, "First", [question("One?", shared)]);
    await save(student, "Second", [question("Two?", shared)]);

    await call(student, "DELETE", `/api/student-tests/${first}`);

    assert.equal(await present(shared), true);
  });

  test("a test that shows somebody else's picture, or one of the bank's, never deletes it", async () => {
    const mine = await newStudent();
    const theirs = await newStudent();
    const bank = await putAtTop(`bank-${randomUUID()}.png`);
    const someoneElses = await upload(theirs);
    const id = await save(mine, "Borrowed", [question("Bank?", bank), question("Theirs?", someoneElses)]);

    const deleted = await call(mine, "DELETE", `/api/student-tests/${id}`);

    assert.equal(deleted.status, 200);
    assert.equal(await present(someoneElses), true, "another student's picture was deleted");
    assert.equal(await present(bank), true, "the bank's picture was deleted");
  });

  test("goes with the account, whether or not a test shows it, and nobody else's does", async () => {
    const leaving = await newStudent();
    const staying = await newStudent();
    const shown = await upload(leaving);
    await save(leaving, "Mine", [question("Shown?", shown)]);
    const unsaved = await upload(leaving);
    const others = await upload(staying);
    assert.equal(await present(shown), true);
    assert.equal(await present(unsaved), true);

    const erased = await call(leaving, "DELETE", "/api/profile", { confirmEmail: leaving.email });

    assert.equal(erased.status, 200, JSON.stringify(erased.body));
    assert.equal(await present(shown), false, "a picture a test showed is still in the bucket");
    assert.equal(await present(unsaved), false, "a picture never saved is still in the bucket");
    assert.equal(await present(others), true, "another student's picture was deleted");
  });
});

describe("a photo's details", () => {
  test("are not in the file that is stored (R1223-Nihad-S01)", async () => {
    const student = await newStudent();
    // A PNG with a text note, put in after its header. The note's check sum is not looked at.
    const note = Buffer.from("Comment\0taken at a secret place", "latin1");
    const length = Buffer.alloc(4);
    length.writeUInt32BE(note.length);
    const noted = Buffer.concat([PNG.subarray(0, 33), length, Buffer.from("tEXt"), note, Buffer.alloc(4), PNG.subarray(33)]);

    const sent = await call(student, "POST", "/api/student-tests/image", {
      fileName: "photo.png",
      contentType: "image/png",
      dataBase64: noted.toString("base64")
    });

    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const kept = Buffer.from(await (await fetch(sent.body.imageUrl as string)).arrayBuffer());
    assert.deepEqual(kept, PNG);
  });
});

describe("saving a test twice, or from two places", () => {
  const titles = async (student: Student) =>
    ((await call(student, "GET", "/api/student-tests/mine")).body.tests as Array<{ title: string }>).map((test) => test.title);

  test("a new test sent again under the same id is one test, with what was sent last (R1223-Nihad-P15)", async () => {
    const student = await newStudent();
    const id = randomUUID();

    const first = await call(student, "POST", "/api/student-tests", { ...draft("Once", [question("One?", null)]), id });
    const again = await call(student, "POST", "/api/student-tests", { ...draft("Once more", [question("One?", null)]), id });

    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.test.id, id);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual(await titles(student), ["Once more"]);
  });

  test("two at the same moment are one test as well", async () => {
    const student = await newStudent();
    const body = { ...draft("Same moment", [question("One?", null)]), id: randomUUID() };
    const sent = await Promise.all([1, 2, 3].map(() => call(student, "POST", "/api/student-tests", body)));
    assert.ok(sent.every(({ status }) => status === 200 || status === 201), JSON.stringify(sent.map(({ status }) => status)));
    assert.deepEqual(await titles(student), ["Same moment"]);
  });

  test("an id that is somebody else's test changes nothing", async () => {
    const owner = await newStudent();
    const other = await newStudent();
    const id = await save(owner, "Mine", [question("One?", null)]);

    const sent = await call(other, "POST", "/api/student-tests", { ...draft("Taken over", [question("Two?", null)]), id });

    assert.equal(sent.status, 404);
    assert.deepEqual(await titles(owner), ["Mine"]);
    assert.deepEqual(await titles(other), []);
  });

  test("an older copy does not save over a newer one until it is told to (R1223-Nihad-D10)", async () => {
    const student = await newStudent();
    const id = await save(student, "First", [question("One?", null)]);
    const opened = ((await call(student, "GET", "/api/student-tests/mine")).body.tests as Array<{ updatedAt: string }>)[0].updatedAt;
    const picture = await upload(student);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const route = `/api/student-tests/${id}`;

    const phone = await call(student, "PUT", route, { ...draft("Phone", [question("One?", picture)]), updatedAt: opened });
    const laptop = await call(student, "PUT", route, { ...draft("Laptop", [question("One?", null)]), updatedAt: opened });

    assert.equal(phone.status, 200, JSON.stringify(phone.body));
    assert.equal(laptop.status, 409);
    assert.equal(laptop.body.code, "changed");
    assert.deepEqual(await titles(student), ["Phone"]);
    assert.equal(await present(picture), true, "the newer version's picture was deleted");

    // The phone's own save sent again, because its answer was lost, is not somebody else's change.
    const resent = await call(student, "PUT", route, { ...draft("Phone", [question("One?", picture)]), updatedAt: opened });
    assert.equal(resent.status, 200, JSON.stringify(resent.body));

    const anyway = await call(student, "PUT", route, draft("Laptop", [question("One?", null)]));
    assert.equal(anyway.status, 200);
    assert.deepEqual(await titles(student), ["Laptop"]);
  });

  test("a test that was deleted meanwhile is answered as gone, not as changed", async () => {
    const student = await newStudent();
    const id = await save(student, "Short-lived", [question("One?", null)]);
    await call(student, "DELETE", `/api/student-tests/${id}`);
    const sent = await call(student, "PUT", `/api/student-tests/${id}`, { ...draft("Late", [question("One?", null)]), updatedAt: new Date().toISOString() });
    assert.equal(sent.status, 404);
    assert.equal(sent.body.code, "gone");
  });
});

describe("lists of tests", () => {
  test("Everyone's tests goes on after the first fifty, and counts only questions still in the bank", async () => {
    const { createQuestions, deleteQuestion } = await import("../repositories/questionRepository");
    const picked = await createQuestions(
      ["Kept?", "Deleted?"].map((prompt) => ({
        subjectId: "math",
        topicId: "algebra",
        difficulty: "easy" as const,
        type: "multiple-choice" as const,
        prompt,
        options: ["a", "b"],
        correctAnswer: "a",
        marks: 1,
        explanation: "",
        imageUrl: null,
        paperYear: null,
        source: null,
        translations: {},
        passageId: null,
        passageOrder: null
      })) as unknown as Parameters<typeof createQuestions>[0]
    );
    const makers = [await newStudent(), await newStudent()];
    const publish = (student: Student, title: string, items: unknown[]) =>
      call(student, "POST", "/api/student-tests", { ...draft(title, items), visibility: "public" });
    const oldest = await publish(makers[0], "Oldest", [question("Own?", null), ...picked.map(({ id }) => ({ kind: "bank", questionId: id }))]);
    assert.equal(oldest.status, 201, JSON.stringify(oldest.body));
    await new Promise((resolve) => setTimeout(resolve, 5));
    for (let index = 0; index < 52; index += 1) await publish(makers[index % 2], `Test ${index}`, [question("Own?", null)]);
    await deleteQuestion(picked[1].id);

    const first = await call(makers[1], "GET", "/api/student-tests/community");
    const second = await call(makers[1], "GET", `/api/student-tests/community?from=${first.body.next}`);

    assert.equal(first.body.tests.length, 50);
    assert.equal(first.body.next, 50);
    assert.equal(second.body.tests.length, 3);
    assert.equal(second.body.next, null);
    const last = second.body.tests.at(-1);
    assert.equal(last.title, "Oldest");
    assert.equal(last.questionCount, 2);
    assert.equal("items" in last, false);
  });

  test("the question bank says how many questions there are beyond the ones shown", async () => {
    const student = await newStudent();
    const found = await call(student, "GET", "/api/student-tests/bank?subject=math&language=ru&search=kept");
    assert.equal(found.status, 200);
    assert.equal(found.body.total, 1);
    assert.equal(found.body.questions.length, 1);
  });
});
