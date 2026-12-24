import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, describe, test } from "node:test";

/**
 * Whose things are, in a browser that several students use: tests taken here
 * without an account, what was said with the AI about a result, the year typed
 * on the sign-up form and a picture its author removed.
 */

// Vite takes import.meta.env in and Node cannot (as in mathText.test.ts).
registerHooks({
  load: (url, context, nextLoad) => {
    const loaded = nextLoad(url, context);
    if (!/\/apps\/web\/src\/(lib|services|features)\//.test(url)) return loaded;
    return { ...loaded, source: String(loaded.source).replaceAll("import.meta.env", "({})") };
  }
});

class Store {
  values = new Map<string, string>();
  full = false;
  get length() {
    return this.values.size;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.full) throw new Error("full");
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

const page = Object.assign(new EventTarget(), {
  localStorage: new Store(),
  sessionStorage: new Store(),
  setInterval: () => 0,
  clearInterval: () => undefined,
  setTimeout: (run: () => void) => setTimeout(run, 0),
  clearTimeout
});
(globalThis as unknown as { window: unknown }).window = page;

// The type check of the tests knows only Node, so "as string" keeps it out.
const session = await import("../src/lib/examSession" as string);
const keys = await import("../src/lib/studentKey" as string);
const { beginClaim } = await import("../src/services/testsApi" as string);
const { birthYearStep } = await import("../src/features/auth/authValidation" as string);
const { isRemovedByAuthor } = await import("../src/lib/removedPicture" as string);

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

/** What the page asked for, and what it is answered. */
let asked: Array<{ path: string; body: Record<string, unknown> }> = [];
let answer: (path: string) => { status: number; body: unknown } = () => ({ status: 200, body: {} });
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const path = new URL(String(url), "http://here.test").pathname;
  asked.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
  const { status, body } = answer(path);
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}) as typeof fetch;

beforeEach(() => {
  page.localStorage = new Store();
  page.sessionStorage = new Store();
  keys.setSignedInUserId(null);
  asked = [];
});

describe("tests taken here without an account", () => {
  const claims = () => asked.map(({ path, body }) => [path.replace("/api/tests/", ""), body.onlyOpen]);

  test("handed-in ones are only counted, and the open one moves", async () => {
    keys.setSignedInUserId(ACCOUNT);
    answer = (path) => ({ status: 200, body: path.endsWith("/count") ? { handedIn: 2 } : { claimed: 1 } });
    assert.deepEqual(await beginClaim("guest-key", ["open-paper"]), { handedIn: 2, claimed: 1 });
    assert.deepEqual(claims(), [["claim/count", undefined], ["claim", ["open-paper"]]]);
  });

  test("with none handed in, there is nothing to ask and everything moves", async () => {
    keys.setSignedInUserId(ACCOUNT);
    answer = (path) => ({ status: 200, body: path.endsWith("/count") ? { handedIn: 0 } : { claimed: 1 } });
    await beginClaim("guest-key", ["open-paper"]);
    assert.deepEqual(claims(), [["claim/count", undefined], ["claim", undefined]]);
  });

  test("when they cannot be counted, nothing moves", async () => {
    keys.setSignedInUserId(ACCOUNT);
    for (const status of [500, 404]) {
      asked = [];
      answer = () => ({ status, body: { message: "No" } });
      await assert.rejects(beginClaim("guest-key", ["open-paper"]));
      assert.ok(claims().every(([path]) => path === "claim/count"));
    }
  });

  test("a No is kept for this account and this key only", () => {
    keys.markNotTheirs("guest-key", ACCOUNT);
    assert.equal(keys.saidNotTheirs("guest-key", ACCOUNT), true);
    assert.equal(keys.saidNotTheirs("guest-key", OTHER), false);
    assert.equal(keys.saidNotTheirs("a later key", ACCOUNT), false);
    keys.markNotTheirs("guest-key", OTHER);
    assert.equal(keys.saidNotTheirs("guest-key", ACCOUNT), true);
  });
});

describe("what was said with the AI about a result", () => {
  const turn = (question: string) => ({ question, reply: `About ${question}` });

  test("is shown again in this tab, by question, to the same student", () => {
    keys.setSignedInUserId(ACCOUNT);
    session.saveExplained(session.askingNow(), "attempt", 0, turn(""));
    session.saveExplained(session.askingNow(), "attempt", 0, turn("Why?"));
    session.saveExplained(session.askingNow(), "attempt", 3, turn("What?"));
    assert.deepEqual(session.loadExplained("attempt", 0), [turn(""), turn("Why?")]);
    assert.deepEqual(session.loadExplained("attempt", 3), [turn("What?")]);
    assert.deepEqual(session.loadExplained("other attempt", 0), []);
    assert.equal(page.localStorage.length === 0 || ![...page.localStorage.values.values()].some((kept) => kept.includes("Why?")), true);
  });

  test("is gone for another account, at a sign-out and after a day", (context) => {
    keys.setSignedInUserId(ACCOUNT);
    const save = () => session.saveExplained(session.askingNow(), "attempt", 0, turn("Why?"));
    save();
    keys.setSignedInUserId(OTHER);
    assert.deepEqual(session.loadExplained("attempt", 0), []);
    session.settleSessionRecords();
    keys.setSignedInUserId(ACCOUNT);
    assert.deepEqual(session.loadExplained("attempt", 0), []);

    save();
    session.clearSessionRecords();
    assert.deepEqual(session.loadExplained("attempt", 0), []);

    save();
    context.mock.timers.enable({ apis: ["Date"], now: Date.now() + 25 * 60 * 60_000 });
    assert.deepEqual(session.loadExplained("attempt", 0), []);
  });

  test("a reply that comes after somebody else signed in is not kept", () => {
    keys.setSignedInUserId(ACCOUNT);
    const askedBy = session.askingNow();
    keys.setSignedInUserId(OTHER);
    session.saveExplained(askedBy, "attempt", 0, turn("Why?"));
    assert.deepEqual(session.loadExplained("attempt", 0), []);
  });

  test("a browser with no room for it goes on without it", () => {
    keys.setSignedInUserId(ACCOUNT);
    page.sessionStorage.full = true;
    session.saveExplained(session.askingNow(), "attempt", 0, turn("Why?"));
    page.sessionStorage.full = false;
    assert.deepEqual(session.loadExplained("attempt", 0), []);
  });
});

describe("the year of birth on the sign-up form", () => {
  const today = new Date("2026-12-24T00:00:00Z");

  test("is asked about once, whatever year it is, and again when it is changed", () => {
    for (const year of ["2016", "2005", "1980"]) assert.equal(birthYearStep(year, null, today), "ask");
    assert.equal(birthYearStep("2005", 2005, today), "go-on");
    assert.equal(birthYearStep("2016", 2016, today), "too-young");
    assert.equal(birthYearStep("2004", 2005, today), "ask");
    assert.equal(birthYearStep("20 11", null, today), "invalid");
  });
});

describe("a picture that does not load", () => {
  const folder = "https://files.test/storage/v1/object/public/question-images/";
  const students = `${folder}${ACCOUNT}/33333333-3333-4333-8333-333333333333.png`;
  const gone = { status: 400, body: { statusCode: "404", error: "not_found", message: "Object not found" } };

  test("was removed only when the storage says it is not there", async () => {
    answer = () => gone;
    assert.equal(await isRemovedByAuthor(students), true);
    for (const other of [
      { status: 200, body: {} },
      { status: 500, body: {} },
      { status: 400, body: { statusCode: "404", error: "Bucket not found", message: "Bucket not found" } }
    ]) {
      answer = () => other;
      assert.equal(await isRemovedByAuthor(students), false);
    }
    answer = () => {
      throw new TypeError("Failed to fetch");
    };
    assert.equal(await isRemovedByAuthor(students), false);
  });

  test("a picture of the bank is never said to be removed by an author", async () => {
    answer = () => gone;
    assert.equal(await isRemovedByAuthor(`${folder}33333333-3333-4333-8333-333333333333.png`), false);
    assert.deepEqual(asked, []);
  });
});
