import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, describe, test } from "node:test";

/**
 * What the browser keeps of a test in progress: across a closed tab, between
 * tabs, and across a sign-out. Run with `npm --workspace apps/web run test`.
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
const { findHandIn, pauseSurelyStands } = await import("../src/lib/handedIn" as string);
const { ApiError, apiRequest } = await import("../src/services/apiClient" as string);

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

/** What "Duplicate tab" makes: a page of its own that starts with a copy of all the tab has stored. Returns the tab left. */
function duplicateTab(): Store {
  const copy = new Store();
  copy.values = new Map(page.sessionStorage.values);
  return newTab(copy);
}

beforeEach(() => {
  page.localStorage = new Store();
  page.sessionStorage = new Store();
  setSignedInUserId("student-a");
});

describe("a test in progress outlasts its tab (P10)", () => {
  test("a closed tab's paper is found again, with its answers", () => {
    session.saveActiveTest(paper("t1"));
    session.saveProgress("t1", { q1: "5" }, 0);
    newTab();
    assert.equal(session.loadActiveTest()?.test.id, "t1");
    assert.equal(session.loadActiveTest()?.answers.q1, "5");
  });

  test("a paused one too, with its clock where it stood", () => {
    session.saveActiveTest(paper("t1"));
    session.savePause("t1", { pausedAt: 123, pausedMs: 0 });
    newTab();
    assert.equal(session.loadActiveTest()?.pausedAt, 123);
  });

  test("not while it is open in another tab", async () => {
    session.saveActiveTest(paper("t1"));
    const letGo = session.holdPaper("t1");
    const other = await newPage();
    const first = newTab();
    assert.equal(other.loadActiveTest(), null);
    const second = newTab(first);
    letGo();
    newTab(second);
    assert.equal(other.loadActiveTest()?.test.id, "t1");
  });

  test("a page that crashed holds it only for a while", () => {
    session.saveActiveTest(paper("t1"));
    page.localStorage.setItem("examPeak.paperOpen.t1", JSON.stringify({ tab: "gone", at: Date.now() - 2 * MINUTE }));
    newTab();
    assert.equal(session.loadActiveTest()?.test.id, "t1");
  });

  test("two tabs with the same test each keep their own answers (duplicated tab)", async () => {
    session.saveActiveTest(paper("t1"));
    session.holdPaper("t1");
    const copy = newTab(duplicateTab());
    await new Promise((resolve) => setTimeout(resolve, 5));
    session.saveProgress("t1", { q1: "newest" }, 0);
    const other = await newPage();
    const first = newTab(copy);
    other.holdPaper("t1");
    other.saveProgress("t1", { q1: "older" }, 0);
    // The kept copy stays the first tab's, and each tab gets its own back.
    assert.equal(other.loadActiveTest()?.answers.q1, "older");
    const second = newTab(first);
    assert.equal(session.loadActiveTest()?.answers.q1, "newest");
    newTab(second);
    page.localStorage.removeItem("examPeak.paperOpen.t1");
    // Not even with the first tab gone does the older one write over it.
    other.saveProgress("t1", { q1: "older still" }, 0);
    newTab();
    assert.equal(session.loadActiveTest()?.answers.q1, "newest");
  });

  test("one carried on in another tab comes back with the later answers", () => {
    session.saveActiveTest(paper("t1"));
    const first = newTab();
    session.takeActiveTest();
    session.saveProgress("t1", { q1: "later" }, 0);
    newTab(first);
    assert.equal(session.loadActiveTest()?.answers.q1, "later");
  });

  // S1-2
  test("two tabs duplicated from Home each keep their own answers", async () => {
    session.saveActiveTest(paper("t1", { answers: {} }));
    const other = await newPage();
    const first = duplicateTab();
    other.takeActiveTest();
    other.holdPaper("t1");
    other.saveProgress("t1", {}, 0);
    const second = newTab(first);
    session.takeActiveTest();
    session.holdPaper("t1");
    session.saveProgress("t1", { q1: "the first tab's" }, 0);
    newTab(second);
    other.saveProgress("t1", {}, 1);
    newTab(first);
    page.dispatchEvent(new Event("pagehide"));
    assert.equal((await newPage()).loadActiveTest()?.answers.q1, "the first tab's");
  });

  test("a tab duplicated from the results is not offered the test its copy starts", async () => {
    session.saveActiveTest(paper("t1"));
    session.clearActiveTest("t1");
    const other = await newPage();
    const first = duplicateTab();
    other.saveActiveTest(paper("t2"));
    other.holdPaper("t2");
    newTab(first);
    assert.equal(session.loadActiveTest(), null);
  });

  test("a reloaded page goes on holding its paper, and a copy of the tab does not take it", async () => {
    session.saveActiveTest(paper("t1"));
    session.holdPaper("t1");
    const copy = await newPage();
    const reloaded = await newPage();
    const first = duplicateTab();
    const second = newTab(first);
    page.dispatchEvent(new Event("pagehide"));
    newTab(second);
    copy.holdPaper("t1");
    copy.saveProgress("t1", { q1: "copy" }, 0);
    newTab(first);
    reloaded.holdPaper("t1");
    reloaded.saveProgress("t1", { q1: "reloaded" }, 0);
    assert.match(page.localStorage.getItem("examPeak.paperProgress.t1") as string, /reloaded/);
  });

  // S1-7
  test("answers given after the device's clock was put back are kept", async (context) => {
    session.saveActiveTest(paper("t1"));
    const now = Date.now();
    context.mock.method(Date, "now", () => now - 5 * MINUTE);
    session.saveProgress("t1", { q1: "after" }, 0);
    assert.equal((await newPage()).loadActiveTest()?.answers.q1, "after");
  });

  test("a reload of its page does not hand it to another tab", async () => {
    session.saveActiveTest(paper("t1"));
    session.holdPaper("t1");
    page.dispatchEvent(new Event("pagehide"));
    const other = await newPage();
    const first = newTab();
    assert.equal(other.loadActiveTest(), null);
    const mark = JSON.parse(page.localStorage.getItem("examPeak.paperOpen.t1") as string);
    page.localStorage.setItem("examPeak.paperOpen.t1", JSON.stringify({ ...mark, at: Date.now() - 6_000 }));
    // Gone for longer: offered, but only looked at until it is resumed.
    assert.equal(other.loadActiveTest()?.test.id, "t1");
    assert.equal(page.sessionStorage.getItem("examPeak.activeTest"), null);
    other.saveActiveTest(paper("t2"));
    newTab(first);
    assert.equal(session.loadActiveTest()?.test.id, "t1");
  });

  test("a browser without randomUUID can sit a test (R1-3)", () => {
    const { randomUUID } = crypto;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      session.saveActiveTest(paper("t1"));
      session.holdPaper("t1")();
      assert.equal(session.loadActiveTest()?.test.id, "t1");
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: randomUUID, configurable: true });
    }
  });

  test("signing out counts a test open in another tab", async () => {
    assert.equal(session.hasOpenPaper(), false);
    session.saveActiveTest(paper("t1"));
    session.holdPaper("t1");
    const other = await newPage();
    newTab();
    assert.equal(other.loadActiveTest(), null);
    assert.equal(other.hasOpenPaper(), true);
    setSignedInUserId("student-b");
    assert.equal(other.hasOpenPaper(), false);
  });

  test("somebody else never gets it, and their sign-in removes it", () => {
    session.saveActiveTest(paper("t1"));
    newTab();
    setSignedInUserId("student-b");
    assert.equal(session.loadActiveTest(), null);
    session.settleSessionRecords();
    setSignedInUserId("student-a");
    assert.equal(session.loadActiveTest(), null);
  });

  test("signing out leaves nothing of any test behind", () => {
    session.saveActiveTest(paper("t1"));
    newTab();
    session.saveActiveTest(paper("t2"));
    session.clearSessionRecords();
    assert.deepEqual([...page.localStorage.values.keys()].filter((key) => key.includes("paper")), []);
    // The page still open must not write the answers back (P02).
    session.saveProgress("t2", { q1: "secret" }, 0);
    assert.equal([...page.localStorage.values.values(), ...page.sessionStorage.values.values()].join().includes("secret"), false);
  });

  test("one finished in another tab is not offered here any more", () => {
    session.saveActiveTest(paper("t1"));
    const first = newTab();
    session.loadActiveTest();
    session.clearActiveTest("t1");
    newTab(first);
    assert.equal(session.loadActiveTest(), null);
  });

  test("long after its time it is dropped", () => {
    session.saveActiveTest(paper("t1", { startedAt: Date.now() - 14 * 24 * 60 * MINUTE }));
    newTab();
    assert.equal(session.loadActiveTest()?.answers.q1, "4");
    session.clearActiveTest("t1");
    session.saveActiveTest(paper("t1", { startedAt: Date.now() - 14 * 24 * 60 * MINUTE - 21 * MINUTE }));
    newTab();
    assert.deepEqual(session.papersToHandIn(), []);
    assert.equal(page.localStorage.getItem("examPeak.paper.t1"), null);
  });

  test("one without a time limit is offered for the 30 days that the page names", () => {
    const DAY = 24 * 60 * MINUTE;
    const left = (days: number) => {
      const untimed = paper("t1", { startedAt: Date.now() - days * DAY });
      untimed.test.settings.timeLimitMinutes = null;
      session.saveActiveTest(untimed);
      const progress = JSON.parse(page.localStorage.getItem("examPeak.paperProgress.t1") ?? "{}");
      page.localStorage.setItem("examPeak.paperProgress.t1", JSON.stringify({ ...progress, savedAt: Date.now() - days * DAY }));
      newTab();
      return session.paperToResume()?.test.id;
    };
    assert.equal(left(29), "t1");
    session.clearActiveTest("t1");
    assert.equal(left(31), undefined);
  });

  test("a hand-in that fails can say that the browser has no room for the test (S1-3)", () => {
    session.saveActiveTest(paper("t1"));
    session.markHandedIn("t1", Date.now());
    assert.equal(session.hasNoRoomFor("t1"), false);

    page.localStorage.full = true;
    session.saveActiveTest(paper("t2"));
    session.markHandedIn("t2", Date.now());
    assert.equal(session.hasNoRoomFor("t2"), true);
    // Only of the test it was asked about.
    assert.equal(session.hasNoRoomFor("t1"), false);
  });

  test("a test too large for the second copy has room while the tab's own holds it", () => {
    const large = paper("t1");
    large.test.questions[0].prompt = "x".repeat(1_600_000);
    session.saveActiveTest(large);
    assert.equal(session.hasNoRoomFor("t1"), false);
    page.sessionStorage.full = true;
    assert.equal(session.hasNoRoomFor("t1"), true);
  });

  test("a full store only costs the second copy", () => {
    page.localStorage.full = true;
    session.saveActiveTest(paper("t1"));
    assert.equal(session.loadActiveTest()?.answers.q1, "4");
  });

  test("a new test replaces the one before it", () => {
    session.saveActiveTest(paper("t1"));
    session.saveActiveTest(paper("t2"));
    newTab();
    assert.equal(session.takeActiveTest()?.test.id, "t2");
    session.clearActiveTest();
    assert.equal(session.loadActiveTest(), null);
  });
});

describe("the box of a tab whose test goes on in another one", () => {
  /** A paper whose time ran out ten minutes ago, as the first tab still has it, and the page it was resumed in. */
  async function resumedElsewhere() {
    session.saveActiveTest(paper("t1", { startedAt: Date.now() - 30 * MINUTE }));
    const other = await newPage();
    const first = newTab();
    other.takeActiveTest();
    other.saveProgress("t1", { q1: "later" }, 0);
    return { other, first };
  }

  // S1-1
  test("a pause there is seen, and the test is offered, not handed in", async () => {
    const { other, first } = await resumedElsewhere();
    other.savePause("t1", { pausedAt: Date.now() - 12 * MINUTE, pausedMs: 0 });
    newTab(first);
    assert.equal(session.paperToResume()?.answers.q1, "later");
    assert.deepEqual(session.papersToHandIn(), []);
  });

  test("one still open there is left to it, and one nobody goes on with is to be handed in", async () => {
    const { other, first } = await resumedElsewhere();
    const letGo = other.holdPaper("t1");
    newTab(first);
    assert.deepEqual(session.papersToHandIn(), []);
    letGo();
    assert.deepEqual(session.papersToHandIn().map((item: { answers: { q1: string } }) => item.answers.q1), ["later"]);
    // It is not one to go on with, and nothing has thrown it away.
    assert.equal(session.paperToResume(), null);
    assert.notEqual(page.localStorage.getItem("examPeak.paper.t1"), null);
  });

  // S1-4
  test("a pause made there is not forgotten by a hand-in here", async () => {
    session.saveActiveTest(paper("t1"));
    const other = await newPage();
    const first = newTab();
    other.takeActiveTest();
    other.savePause("t1", { pausedAt: undefined, pausedMs: 8 * MINUTE });
    newTab(first);
    session.loadActiveTest();
    session.markHandedIn("t1", Date.now());
    assert.equal(session.loadActiveTest()?.pausedMs, 8 * MINUTE);
  });
});

// S1-3
describe("a hand-in of a test that has no second copy", () => {
  test("a test kept by the version before comes back with its answers", () => {
    const { answers, currentIndex, ...old } = paper("t1");
    page.sessionStorage.setItem("examPeak.activeTest", JSON.stringify({ ...old, owner: "student-a" }));
    page.sessionStorage.setItem("examPeak.activeTestProgress", JSON.stringify({ testId: "t1", answers, currentIndex }));
    session.loadActiveTest();
    session.markHandedIn("t1", Date.now());
    newTab();
    assert.equal(session.loadActiveTest()?.answers.q1, "4");
  });

  test("a store with no room for the answers keeps nothing of the test", () => {
    session.saveActiveTest(paper("t1"));
    const set = page.localStorage.setItem.bind(page.localStorage);
    page.localStorage.setItem = (key: string, value: string) => {
      if (key.includes("paperProgress")) throw new Error("full");
      set(key, value);
    };
    session.saveProgress("t1", { q1: "5" }, 0);
    session.markHandedIn("t1", Date.now());
    assert.equal(session.loadActiveTest()?.answers.q1, "5");
    newTab();
    assert.equal(session.loadActiveTest(), null);
  });

  test("a test whose answers are missing is not offered", () => {
    session.saveActiveTest(paper("t1"));
    page.localStorage.removeItem("examPeak.paperProgress.t1");
    newTab();
    assert.equal(session.loadActiveTest(), null);
  });
});

describe("a test whose start took long (P05)", () => {
  test("opens on the page it was started from", () => {
    assert.equal(session.saveStartedTest(paper("t1"), { here: true, userId: "student-a" }), true);
  });

  test("only waits to be resumed when that page was left", () => {
    assert.equal(session.saveStartedTest(paper("t1"), { here: false, userId: "student-a" }), false);
    assert.equal(session.loadActiveTest()?.test.id, "t1");
  });

  test("never replaces a test under way, or lands with somebody else", () => {
    session.saveActiveTest(paper("t1"));
    session.saveStartedTest(paper("t2"), { here: false, userId: "student-a" });
    assert.equal(session.loadActiveTest()?.test.id, "t1");
    session.clearSessionRecords();
    session.saveStartedTest(paper("t3"), { here: false, userId: "student-b" });
    assert.equal(session.loadActiveTest(), null);
  });
});

describe("a paper already sent in (P24)", () => {
  const marking = new ApiError("", 409, undefined, "submission-in-progress");
  const ask = (...answers: unknown[]) => async () => {
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };

  test("waits while it is marked, then finds the result", async () => {
    let told = 0;
    const found = await findHandIn(ask(marking, marking, {}), { wanted: () => true, onMarking: () => (told += 1), retryMs: 1 });
    assert.equal(found, "marked");
    assert.equal(told, 2);
  });

  test("stays open when it was not taken, or that cannot be found out", async () => {
    for (const cause of [new ApiError("", 409), new ApiError("", 0), new Error("other")]) {
      assert.equal(await findHandIn(ask(cause), { wanted: () => true, onMarking: () => undefined }), "open");
    }
  });

  test("says nothing to a page that has gone", async () => {
    assert.equal(await findHandIn(ask({}), { wanted: () => false, onMarking: () => undefined }), null);
  });
});

test("only a clear refusal proves that the clock still stands (A10)", () => {
  assert.equal(pauseSurelyStands(new ApiError("", 429)), true);
  assert.equal(pauseSurelyStands(new ApiError("", 503, undefined, "pause-unavailable")), true);
  assert.equal(pauseSurelyStands(new ApiError("", 503)), false);
  assert.equal(pauseSurelyStands(new ApiError("", 0)), false);
  assert.equal(pauseSurelyStands(new TypeError("x")), false);
});

test("a request that is never answered ends in an error (P07)", async (context) => {
  context.mock.method(console, "error", () => undefined);
  context.mock.method(
    globalThis,
    "fetch",
    (_url: string, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
  );
  const outcome = await Promise.race([
    apiRequest("/api/x", { timeoutMs: 20 }).catch((cause: { status: number }) => cause.status),
    new Promise((resolve) => setTimeout(() => resolve("still waiting"), 500))
  ]);
  assert.equal(outcome, 0);
});
