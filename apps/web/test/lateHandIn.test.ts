import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, describe, test } from "node:test";

/**
 * A paper whose time ran out is handed in from any page, for its own owner,
 * once, and never thrown away before it is (A01 of the 23 Dec 2026 hunt). Run
 * with `npm --workspace apps/web run test`.
 */

// Vite takes import.meta.env in and Node cannot (as in mathText.test.ts).
registerHooks({
  load: (url, context, nextLoad) => {
    const loaded = nextLoad(url, context);
    if (!/\/apps\/web\/src\/(lib|services)\//.test(url)) return loaded;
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
  clearInterval: () => undefined
});
(globalThis as unknown as { window: unknown }).window = page;

// The type check of the tests knows only Node, so "as string" keeps it out.
const session = await import("../src/lib/examSession" as string);
const { setSignedInUserId } = await import("../src/lib/studentKey" as string);
const { handInTimeUp, handInTimeUpPapers } = await import("../src/lib/lateHandIn" as string);
const { findHandIn, mustAskFirst } = await import("../src/lib/handedIn" as string);
const { ApiError } = await import("../src/services/apiClient" as string);

const MINUTE = 60_000;

function paper(id: string, more: Record<string, unknown> = {}, minutes: number | null = 20) {
  const question = { id: "q1", subjectId: "math", topicId: "algebra", difficulty: "easy", type: "short-answer", prompt: "2 + 2?", options: [], marks: 1 };
  return {
    test: { id, title: "Maths", settings: { subjectId: "math", difficultyMode: "custom", questionCount: 1, timeLimitMinutes: minutes }, questions: [question] },
    startedAt: Date.now(),
    short: false,
    requestedCount: 1,
    answers: { q1: "4" },
    currentIndex: 0,
    ...more
  };
}

/** Another tab, or the same browser opened again: its own session store, the same local one. Returns the tab left. */
function newTab(back?: Store): Store {
  const left = page.sessionStorage;
  page.sessionStorage = back ?? new Store();
  return left;
}

/** The code of one more page: a tab duplicated, opened or reloaded runs its own, with its own memory. */
let pages = 0;
const newPage = () => import(`../src/lib/examSession?page-${(pages += 1)}` as string);

/** A paper of twenty minutes, started so long ago. */
const startedAgo = (id: string, minutes: number, more: Record<string, unknown> = {}) =>
  paper(id, { startedAt: Date.now() - minutes * MINUTE, ...more });

const offline = () => Promise.reject(new ApiError("Could not reach the server.", 0));
const refusal = (code: string) => () => Promise.reject(new ApiError("No.", 409, undefined, code));

/** Hands in what there is to hand in as a page does, and says what was sent and reported. */
async function run(answer: () => Promise<unknown> = () => Promise.resolve({}), skip = new Set<string>()) {
  const sent: Array<{ id: string; answer: string; seconds: number }> = [];
  const reported: Array<[string, unknown]> = [];
  await handInTimeUpPapers({
    send: (id: string, answers: Array<{ answer: string }>, seconds: number) => {
      sent.push({ id, answer: answers[0].answer, seconds });
      return answer();
    },
    skip,
    wanted: () => true,
    report: (item: { test: { id: string } }, outcome: unknown) => reported.push([item.test.id, outcome])
  });
  return { sent, reported };
}

beforeEach(() => {
  page.localStorage = new Store();
  page.sessionStorage = new Store();
  setSignedInUserId("student-a");
});

describe("a paper whose time ran out while its page was not open", () => {
  test("no connection at 0:00: every answer is kept, and it is sent once when the connection is back", async () => {
    session.saveActiveTest(startedAgo("t1", 21));
    const without = await run(offline);
    assert.equal(without.sent.length, 1);
    assert.equal((without.reported[0][1] as { cause: { status: number } }).cause.status, 0);
    assert.equal(session.loadActiveTest()?.answers.q1, "4");

    const back = await run();
    assert.deepEqual(back.reported, [["t1", "sent"]]);
    assert.equal(back.sent[0].answer, "4");
    assert.ok(Math.abs(back.sent[0].seconds - 21 * 60) <= 1);
    assert.equal(session.loadActiveTest(), null);
    assert.deepEqual((await run()).sent, []);
  });

  test("the tab was closed: it is sent from the next page, days later too", async () => {
    session.saveActiveTest(startedAgo("t1", 3 * 24 * 60));
    newTab();
    assert.deepEqual((await run()).reported, [["t1", "sent"]]);
    assert.equal(page.localStorage.getItem("examPeak.paper.t1"), null);
  });

  test("the time runs out with another page open: not a second before, and it is known when", async () => {
    session.saveActiveTest(startedAgo("t1", 19.8));
    assert.deepEqual((await run()).sent, []);
    assert.equal(session.papersToHandIn(Date.now() + 30_000).length, 1);
    assert.equal(session.paperToResume()?.test.id, "t1");
  });

  test("a paused paper and one without a time limit are never sent", async () => {
    session.saveActiveTest(startedAgo("t1", 60, { pausedAt: Date.now() - 50 * MINUTE }));
    newTab();
    session.saveActiveTest({ ...paper("t2", {}, null), startedAt: Date.now() - 600 * MINUTE });
    assert.deepEqual((await run()).sent, []);
  });

  test("one with no answers is handed in as the exam page does at 0:00", async () => {
    session.saveActiveTest(startedAgo("t1", 21, { answers: {} }));
    assert.deepEqual((await run()).sent.map((item) => item.answer), [""]);
  });

  test("a new test does not push out one that still has to be handed in", async () => {
    session.saveActiveTest(startedAgo("t1", 21));
    session.saveActiveTest(paper("t2"));
    assert.deepEqual((await run()).reported, [["t1", "sent"]]);
    assert.equal(session.loadActiveTest()?.test.id, "t2");
  });

  test("signing out asks about one that is not handed in yet", () => {
    session.saveActiveTest(startedAgo("t1", 21));
    assert.equal(session.hasOpenPaper(), true);
  });
});

describe("whose it is, and how often", () => {
  test("a guest's paper goes from a guest's page, and from their account once they sign in", async () => {
    setSignedInUserId(null);
    page.localStorage.setItem("examPeak.studentKey", "guest-key-0000-0000-000000000001");
    session.saveActiveTest(startedAgo("t1", 21));
    session.saveActiveTest(startedAgo("t2", 21));
    newTab();
    assert.equal((await run(offline)).sent.length, 1);
    setSignedInUserId("student-a");
    assert.deepEqual((await run()).reported.map(([id]) => id).sort(), ["t1", "t2"]);
  });

  test("another student's paper is never sent, and a guest does not send a student's", async () => {
    session.saveActiveTest(startedAgo("t1", 21));
    newTab();
    setSignedInUserId("student-b");
    assert.deepEqual((await run()).sent, []);
    setSignedInUserId(null);
    assert.deepEqual((await run()).sent, []);
  });

  test("two looks at once send it once", async () => {
    session.saveActiveTest(startedAgo("t1", 21));
    const [one, two] = await Promise.all([run(), run()]);
    assert.equal(one.sent.length + two.sent.length, 1);
  });

  test("two tabs send it once: the second finds the first at it, and then nothing to send", async () => {
    let held = false;
    const request = async (_name: string, _options: unknown, work: (lock: unknown) => unknown) => {
      if (held) return work(null);
      held = true;
      try {
        return await work({});
      } finally {
        held = false;
      }
    };
    const before = Object.getOwnPropertyDescriptor(globalThis, "navigator") as PropertyDescriptor;
    Object.defineProperty(globalThis, "navigator", { value: { locks: { request } }, configurable: true });
    try {
      session.saveActiveTest(startedAgo("t1", 21));
      const secondTab = await import("../src/lib/lateHandIn?second-tab" as string);
      const sent: string[] = [];
      const options = (tab: string) => ({
        send: async () => void sent.push(tab),
        skip: new Set<string>(),
        wanted: () => true,
        report: () => undefined
      });
      await Promise.all([handInTimeUpPapers(options("first")), secondTab.handInTimeUpPapers(options("second"))]);
      await secondTab.handInTimeUpPapers(options("second"));
      assert.deepEqual(sent, ["first"]);
    } finally {
      Object.defineProperty(globalThis, "navigator", before);
    }
  });

  test("one that is refused is kept, and not tried again until it is asked for", async () => {
    session.saveActiveTest(startedAgo("t1", 21));
    await run(() => Promise.reject(new ApiError("Not yours", 403, undefined, "not-yours")));
    assert.deepEqual((await run(undefined, new Set(["t1"]))).sent, []);
    assert.deepEqual((await run()).reported, [["t1", "sent"]]);
  });
});

describe("what the API can answer", () => {
  test("marked already, or still being marked: that is a hand-in too", async () => {
    session.saveActiveTest(startedAgo("t1", 21));
    let asked = 0;
    const answer = () => (asked++ === 0 ? refusal("submission-in-progress")() : refusal("already-submitted")());
    assert.equal(await handInTimeUp(session.loadActiveTest(), answer, 1), "sent");
    assert.equal(asked, 2);
    assert.equal(session.loadActiveTest(), null);
  });

  test("an API from before late tests refuses it: said once, as it was", async () => {
    session.saveActiveTest(startedAgo("t1", 21));
    assert.deepEqual((await run(refusal("time-expired"))).reported, [["t1", "refused"]]);
    assert.deepEqual((await run()).sent, []);
  });

  test("the test is gone: said once, and dropped with its answers", async () => {
    const gone = () => Promise.reject(new ApiError("Not found.", 404, undefined, "test-gone"));
    session.saveActiveTest(startedAgo("t1", 21));
    assert.deepEqual((await run(gone)).reported, [["t1", "gone"]]);
    assert.deepEqual((await run()).sent, []);
    assert.equal(page.localStorage.getItem("examPeak.paper.t1"), null);
    assert.equal(await findHandIn(gone, { wanted: () => true, onMarking: () => undefined }), "gone");
  });

  test("a server that is broken or cannot be reached never counts as gone", async () => {
    session.saveActiveTest(startedAgo("t1", 21));
    for (const [status, code] of [[404, undefined], [404, "test-not-found"], [500, "test-gone"], [503, undefined], [0, undefined]]) {
      const answer = () => Promise.reject(new ApiError("No.", status, undefined, code));
      assert.equal(typeof (await run(answer)).reported[0][1], "object", String(status));
      assert.equal(await findHandIn(answer, { wanted: () => true, onMarking: () => undefined }), "open");
      assert.equal(session.loadActiveTest()?.answers.q1, "4");
    }
  });

  test("a test is asked about before it is gone on with once it was sent in, or is old enough to be deleted", () => {
    const DAYS = 24 * 60;
    assert.equal(mustAskFirst(startedAgo("t1", 14 * DAYS)), false);
    assert.equal(mustAskFirst(startedAgo("t1", 16 * DAYS)), true);
    assert.equal(mustAskFirst(startedAgo("t1", 1, { handedInAt: Date.now() })), true);
  });
});
