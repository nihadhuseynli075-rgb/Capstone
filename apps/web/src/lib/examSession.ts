import type { AttemptComparison, ExplainTurn, MockTest, SubmittedAnswer, TestResult } from "@grade9/shared";
import { questionTypes, recordOwner, storedRecordFate, writtenAnswerMaxLength } from "@grade9/shared";
import { safeLocalStorage, safeSessionStorage } from "./safeStorage";
import { peekIdentity } from "./studentKey";

const ACTIVE_TEST_KEY = "examPeak.activeTest";
const PROGRESS_KEY = "examPeak.activeTestProgress";
const LAST_RESULT_KEY = "examPeak.lastResult";
const RESULTS_DUE_KEY = "examPeak.resultsDue";
const EXPLAINED_KEY = "examPeak.explained";

/*
 * The same paper and progress once more, one entry for each test, in the store
 * that outlasts the tab: a tab or browser closed during a test took the paper
 * and every answer with it, although the server still held the test open. A
 * tab with no paper of its own is offered the latest one from here (see
 * loadActiveTest). HELD marks a paper that is open on an exam page right now,
 * so that another tab does not offer it meanwhile (see holdPaper).
 */
const KEPT_PREFIX = "examPeak.paper.";
const KEPT_PROGRESS_PREFIX = "examPeak.paperProgress.";
const HELD_PREFIX = "examPeak.paperOpen.";
const LEFT_KEY = "examPeak.paperLeft";

const HOUR_MS = 60 * 60_000;

/** How long a timed paper that could not be sent is kept once its time has run out (see lateHandIn). */
const KEPT_AFTER_TIME_UP_MS = 14 * 24 * HOUR_MS;
/** How long an untimed or paused paper is kept after its last answer: as long as the page says (exam.resumeDeleted), and the API keeps it. */
const KEPT_UNUSED_MS = 30 * 24 * HOUR_MS;
/** Longer than this (diagrams inside it, without Supabase), a paper stays in its tab only: the store is small and holds the sign-in too. */
const KEPT_MAX_LENGTH = 1_500_000;

/** An open exam page says so this often, and counts as closed after this long without. A tab in the background may only run once a minute. */
const HELD_EVERY_MS = 15_000;
const HELD_FOR_MS = 75_000;
/** A page that is only reloading lets go of its paper too, so the paper counts as open for this long after. */
const RELOAD_MS = 5_000;

export interface ActiveTest {
  test: MockTest;
  /** Wall-clock start, so the timer stays accurate across a page refresh. */
  startedAt: number;
  short: boolean;
  requestedCount: number;
  /** Answers so far, by question id. */
  answers: Record<string, string>;
  /** The question on screen. */
  currentIndex: number;
  /** When this tab first sent the paper in, by its own clock. Absent until then. */
  handedInAt?: number;
  /** When this tab's clock was paused, while it is. Timed custom tests only (see canPause). */
  pausedAt?: number;
  /** Every finished pause, in milliseconds, as the server counted them. */
  pausedMs?: number;
}

/**
 * When a timed paper's time runs out, or null for an untimed one. A pause puts
 * it off by its own length; while one is under way the clock stands still, so
 * the time left is measured from the moment it began (see secondsLeftOn).
 */
export function deadlineOf(paper: ActiveTest): number | null {
  const limit = paper.test.settings.timeLimitMinutes;
  return limit === null ? null : paper.startedAt + limit * 60_000 + (paper.pausedMs ?? 0);
}

/** Seconds left on a paper's clock, or null when it has none. */
export function secondsLeftOn(paper: ActiveTest, now: number): number | null {
  const deadline = deadlineOf(paper);
  return deadline === null ? null : Math.round((deadline - (paper.pausedAt ?? now)) / 1000);
}

/**
 * Whether a paper's time is over, so that it can only be handed in: by the
 * exam page, or from any other page by itself (see lateHandIn). Never an
 * untimed one, or a paused one, whose clock is standing still.
 */
export function isTimeUp(paper: ActiveTest, now: number): boolean {
  const left = paper.pausedAt === undefined ? secondsLeftOn(paper, now) : null;
  return left !== null && left <= 0;
}

/** A paper's answers as they are handed in. */
export function answersToSend(paper: Pick<ActiveTest, "test" | "answers">): SubmittedAnswer[] {
  return paper.test.questions.map((question, index) => ({
    questionId: question.id,
    // The paper's own numbering, which survives the question being deleted
    // from the bank while this test is open.
    position: index,
    // Cut to what the API accepts. The boxes keep to it, but an answer
    // can also come back from saved progress, and one too long gets the
    // whole paper refused on every retry.
    answer: (paper.answers[question.id] ?? "").slice(0, writtenAnswerMaxLength)
  }));
}

/** The seconds a paper has been open by this browser's clock, without its pauses. */
export function secondsTaken(paper: ActiveTest): number {
  return Math.max(0, Math.round((Date.now() - paper.startedAt - (paper.pausedMs ?? 0)) / 1000));
}

/**
 * The in-progress test lives in browser storage rather than React state so that
 * an accidental refresh mid-exam does not wipe the paper, and so the countdown
 * can be recalculated from the original start time instead of counting ticks.
 * The tab has its own copy, and a second one outlasts the tab (see KEPT_PREFIX).
 *
 * The paper and the student's progress through it are kept apart. The paper
 * never changes once the test starts and can be large (without Supabase,
 * diagrams travel inside it as data URLs), so it is written once, here, and
 * once more when it is first handed in (markHandedIn). Every answer after
 * that rewrites only the small progress record (saveProgress).
 *
 * The paper carries who it was saved for, and so does the last result below.
 * Signing out does not empty session storage, so without that the next person
 * in the tab was handed the previous student's paper and result.
 */
export function saveActiveTest(active: ActiveTest): void {
  const { answers, currentIndex, ...paper } = active;

  // The new paper replaces the one this tab had, wherever that is stored,
  // unless another tab has that one open, or its time is over and it still
  // has to be handed in.
  const before = loadOwnPaper();
  const replaced = before?.test.id;
  if (
    replaced !== undefined &&
    replaced !== paper.test.id &&
    !isTimeUp(before as ActiveTest, Date.now()) &&
    !isOpenElsewhere(replaced, Date.now())
  ) {
    forgetKept(replaced);
  }

  writePaper({ ...paper, owner: recordOwner(peekIdentity()) });
  saveProgress(paper.test.id, answers, currentIndex);
  // A new paper is what the exam page is for now (see markResultsDue).
  safeSessionStorage.removeItem(RESULTS_DUE_KEY);
  announcePapers();
}

/**
 * Saves a test whose start has just been answered, and says whether to open
 * it. One that took long can arrive after the student has left the page they
 * started it on (`here` is false): it then only waits to be resumed, and not
 * even that when another test is under way or somebody else is signed in.
 */
export function saveStartedTest(active: ActiveTest, started: { here: boolean; userId: string | null }): boolean {
  if (!started.here && (peekIdentity().userId !== started.userId || paperToResume() !== null)) return false;
  saveActiveTest(active);
  return started.here;
}

/** Records the answers and the question on screen for a paper in progress. Nothing is written for one that is no longer kept. */
export function saveProgress(testId: string, answers: Record<string, string>, currentIndex: number): void {
  if (storedTestId(readRecord(safeSessionStorage.getItem(ACTIVE_TEST_KEY))) !== testId) return;

  const before = progressOf(testId, safeSessionStorage.getItem(PROGRESS_KEY));
  const seen = before === null ? undefined : before.tab === pageMark ? before.seen : before.savedAt;
  // Always later than the save before it, also when the device's clock was put back in between.
  const savedAt = Math.max(Date.now(), isFiniteNumber(before?.savedAt) ? before.savedAt + 1 : 0);
  const progress = { testId, answers, currentIndex, savedAt, tab: pageMark, seen };
  safeSessionStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  keepProgress(testId, progress);
}

function progressOf(testId: string, raw: string | null): Record<string, unknown> | null {
  const progress = readRecord(raw);
  return progress?.testId === testId ? progress : null;
}

/**
 * Whether one progress record goes on from another: the same page wrote it
 * later, or its page had read that one first (`seen`). Two tabs with the same
 * paper, a duplicated one say, each go their own way instead, and the later of
 * the two then says nothing about the other's answers.
 */
function goesOnFrom(next: Record<string, unknown>, earlier: Record<string, unknown>): boolean {
  if (!isFiniteNumber(earlier.savedAt)) return true;
  if (next.tab === earlier.tab) return isFiniteNumber(next.savedAt) && next.savedAt >= earlier.savedAt;
  return isFiniteNumber(next.seen) && next.seen >= earlier.savedAt;
}

/** Writes the tab's progress to the copy that outlasts it, unless another tab has the paper open or has got further with it. */
function keepProgress(testId: string, progress: Record<string, unknown>): void {
  if (safeLocalStorage.getItem(KEPT_PREFIX + testId) === null || isOpenElsewhere(testId, Date.now())) return;
  const kept = progressOf(testId, safeLocalStorage.getItem(KEPT_PROGRESS_PREFIX + testId));
  if (kept !== null && !goesOnFrom(progress, kept)) return;
  // Without its answers the second copy would bring an older state back.
  if (!safeLocalStorage.setItem(KEPT_PROGRESS_PREFIX + testId, JSON.stringify(progress))) giveUpKept(testId);
}

/** Notes a pause, or the end of one, on the saved paper, so a refresh keeps the clock where it stands. */
export function savePause(testId: string, pause: { pausedAt: number | undefined; pausedMs: number }): void {
  // JSON leaves an undefined pausedAt out, which is how a running clock is kept.
  changePaper(testId, (stored) => ({ ...stored, ...pause }));
}

/**
 * Notes on the saved paper when it was first sent in, so that a page opened
 * later asks what became of it before it offers the paper again (findHandIn).
 */
export function markHandedIn(testId: string, at: number): void {
  changePaper(testId, (stored) => (stored.handedInAt === undefined ? { ...stored, handedInAt: at } : stored));
}

/**
 * Writes a paper to the tab, and to the store that outlasts it. `kept` on the
 * tab's copy says that the second one was made: when that is gone later, the
 * test was finished, replaced or signed out of in another tab. The answers this
 * tab has go with it: a second copy without them came back as an empty test.
 */
function writePaper(record: Record<string, unknown>): void {
  const testId = storedTestId(record);
  if (testId === null) return;

  const { kept: _kept, ...paper } = record;
  const text = JSON.stringify(paper);
  const kept = text.length <= KEPT_MAX_LENGTH && safeLocalStorage.setItem(KEPT_PREFIX + testId, text);
  // Refused (a full store): a copy in memory only would not outlast the tab.
  if (!kept) forgetKept(testId);

  safeSessionStorage.setItem(ACTIVE_TEST_KEY, JSON.stringify({ ...paper, kept }));
  const progress = progressOf(testId, safeSessionStorage.getItem(PROGRESS_KEY));
  if (kept && progress !== null) keepProgress(testId, progress);
}

/** Changes the saved paper, while it is still this tab's. The copy that outlasts the tab is the newer one: a pause made in another tab is noted there. */
function changePaper(testId: string, change: (stored: Record<string, unknown>) => Record<string, unknown>): void {
  const own = readRecord(safeSessionStorage.getItem(ACTIVE_TEST_KEY));
  if (own === null || storedTestId(own) !== testId) return;

  const stored = (own.kept === true ? readRecord(safeLocalStorage.getItem(KEPT_PREFIX + testId)) : null) ?? own;
  const next = change(stored);
  if (next !== stored) writePaper(next);
}

/** Forgets the copy that outlasts the tab. */
function forgetKept(testId: string): void {
  safeLocalStorage.removeItem(KEPT_PREFIX + testId);
  safeLocalStorage.removeItem(KEPT_PROGRESS_PREFIX + testId);
  safeLocalStorage.removeItem(HELD_PREFIX + testId);
}

/** The same when the store would not take it, so the tab goes on with its own copy. */
function giveUpKept(testId: string): void {
  forgetKept(testId);
  const stored = readRecord(safeSessionStorage.getItem(ACTIVE_TEST_KEY));
  if (stored !== null && storedTestId(stored) === testId) {
    safeSessionStorage.setItem(ACTIVE_TEST_KEY, JSON.stringify({ ...stored, kept: false }));
  }
}

/** Whether this tab's paper has its second copy, which is still there once the tab is closed. */
export function outlastsTab(testId: string): boolean {
  const stored = readRecord(safeSessionStorage.getItem(ACTIVE_TEST_KEY));
  return storedTestId(stored) === testId && stored?.kept === true;
}

/**
 * Whether the browser had no room for this test and its answers, so that they
 * are gone once the tab is closed. A test too large for the copy that outlasts
 * the tab never had one, and only has to fit the tab's own.
 */
export function hasNoRoomFor(testId: string): boolean {
  const text = safeSessionStorage.getItem(ACTIVE_TEST_KEY);
  const stored = readRecord(text);
  if (text === null || storedTestId(stored) !== testId || stored?.kept === true) return false;
  if (text.length <= KEPT_MAX_LENGTH) return true;
  const progress = safeSessionStorage.getItem(PROGRESS_KEY);
  return !safeSessionStorage.setItem(ACTIVE_TEST_KEY, text) || (progress !== null && !safeSessionStorage.setItem(PROGRESS_KEY, progress));
}

function keptTestIds(): string[] {
  return safeLocalStorage.keys(KEPT_PREFIX).map((key) => key.slice(KEPT_PREFIX.length));
}

// Only a mark, not a secret: older browsers, and plain http pages, have no randomUUID.
const newMark = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * This page's own mark, made anew each time a page loads and kept nowhere
 * else: a duplicated tab starts with a copy of everything the tab has stored,
 * and two tabs with one mark took each other's paper for their own. A reload
 * is known by the note its page left behind instead (see leave in holdPaper).
 */
const pageMark = newMark();

function isHeld(held: Record<string, unknown>, now: number): boolean {
  return isFiniteNumber(held.at) && Math.abs(now - held.at) < (held.left === undefined ? HELD_FOR_MS : RELOAD_MS);
}

/** Whether a paper is open on another tab's exam page. */
function isOpenElsewhere(testId: string, now: number): boolean {
  const held = readRecord(safeLocalStorage.getItem(HELD_PREFIX + testId));
  if (held === null || held.tab === pageMark || !isHeld(held, now)) return false;
  // Left by the page this one is the reload of.
  return typeof held.left !== "string" || held.left !== safeSessionStorage.getItem(LEFT_KEY);
}

/**
 * Marks a paper as open on this page until the function returned is called.
 * Two tabs answering one paper would each hand in only their own half. While
 * another tab has it open the mark stays that tab's.
 */
export function holdPaper(testId: string): () => void {
  const isMine = () => readRecord(safeLocalStorage.getItem(HELD_PREFIX + testId))?.tab === pageMark;
  const hold = () => {
    if (safeLocalStorage.getItem(KEPT_PREFIX + testId) === null || isOpenElsewhere(testId, Date.now())) return;
    const taken = !isMine();
    safeLocalStorage.setItem(HELD_PREFIX + testId, JSON.stringify({ tab: pageMark, at: Date.now() }));
    // What was answered here while another tab had it.
    const progress = taken ? progressOf(testId, safeSessionStorage.getItem(PROGRESS_KEY)) : null;
    if (progress !== null) keepProgress(testId, progress);
  };
  // The page may be going for good, or only be reloading (see RELOAD_MS). The
  // note is made as it goes, so that no tab duplicated from it before has it.
  const leave = () => {
    if (!isMine()) return;
    const left = newMark();
    safeSessionStorage.setItem(LEFT_KEY, left);
    safeLocalStorage.setItem(HELD_PREFIX + testId, JSON.stringify({ tab: pageMark, at: Date.now(), left }));
  };
  const letGo = () => {
    if (isMine()) safeLocalStorage.removeItem(HELD_PREFIX + testId);
  };

  hold();
  const timer = window.setInterval(hold, HELD_EVERY_MS);
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", hold);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("pageshow", hold);
    letGo();
  };
}

const paperListeners = new Set<() => void>();

function announcePapers(): void {
  for (const listener of paperListeners) listener();
}

/** Calls `listener` whenever the saved paper may be another one: saved here, or changed by another tab. */
export function subscribeToPapers(listener: () => void): () => void {
  // A paper let go of is only free once its tab is surely not just reloading.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lookLater = () => {
    clearTimeout(timer);
    timer = setTimeout(listener, RELOAD_MS + 100);
  };
  const onStorage = (event: StorageEvent) => {
    // Not every answer another tab writes, only papers that come, go or close.
    if (event.key === null || event.key.startsWith(KEPT_PREFIX) || event.key.startsWith(HELD_PREFIX)) {
      listener();
      lookLater();
    }
  };

  paperListeners.add(listener);
  window.addEventListener("storage", onStorage);
  lookLater();
  return () => {
    clearTimeout(timer);
    paperListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStored(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function readRecord(raw: string | null): Record<string, unknown> | null {
  const stored = raw === null ? null : parseStored(raw);
  return isRecord(stored) ? stored : null;
}

function storedTestId(stored: Record<string, unknown> | null): string | null {
  return stored !== null && isRecord(stored.test) && typeof stored.test.id === "string" ? stored.test.id : null;
}

function isExamQuestion(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.subjectId === "string" &&
    typeof value.topicId === "string" &&
    typeof value.difficulty === "string" &&
    // Every type the API serves: a paper with one it did not know was thrown
    // away whole on loading, as if nothing were saved.
    (questionTypes as readonly unknown[]).includes(value.type) &&
    typeof value.prompt === "string" &&
    Array.isArray(value.options) &&
    value.options.every((option) => typeof option === "string") &&
    (value.marks === undefined || typeof value.marks === "number") &&
    (value.imageUrl === undefined || value.imageUrl === null || typeof value.imageUrl === "string") &&
    // A reading passage (7 Nov 2026), absent on a paper saved before then.
    (value.passage === undefined ||
      value.passage === null ||
      (isRecord(value.passage) &&
        typeof value.passage.id === "string" &&
        typeof value.passage.title === "string" &&
        typeof value.passage.body === "string"))
  );
}

/**
 * A saved paper, checked before the exam screen trusts it.
 *
 * Session storage outlives a deploy, so a tab can hold a paper saved by an
 * older build, or anything else written under this key. The exam screen used
 * whatever it found and threw on the first field that was not there, leaving a
 * blank page that reloading only repeated. What the screen cannot do without is
 * required; the answers and the question on screen are repaired rather than
 * refused, since dropping a bad value there costs nothing that matters.
 *
 * Progress is taken from the progress record when it is for this paper. A paper
 * saved by an older build carries its answers inside it instead.
 */
function readActiveTest(value: unknown, progress: unknown): ActiveTest | null {
  if (!isRecord(value) || !isRecord(value.test) || !isRecord(value.test.settings)) return null;

  const test = value.test;
  const questions = test.questions;
  const limit = (test.settings as Record<string, unknown>).timeLimitMinutes;

  if (
    typeof test.id !== "string" ||
    typeof test.title !== "string" ||
    !(limit === null || (typeof limit === "number" && Number.isFinite(limit))) ||
    !Array.isArray(questions) ||
    questions.length === 0 ||
    !questions.every(isExamQuestion) ||
    typeof value.startedAt !== "number" ||
    !Number.isFinite(value.startedAt)
  ) {
    return null;
  }

  const saved = isRecord(progress) && progress.testId === test.id ? progress : value;

  const answers: Record<string, string> = {};
  if (isRecord(saved.answers)) {
    for (const [questionId, answer] of Object.entries(saved.answers)) {
      if (typeof answer === "string") answers[questionId] = answer;
    }
  }

  const index = saved.currentIndex;

  return {
    test: {
      ...(test as unknown as MockTest),
      // A paper saved before marks existed: every question was worth one.
      questions: questions.map((question) => ({
        ...question,
        marks: typeof question.marks === "number" ? question.marks : 1
      })) as unknown as MockTest["questions"]
    },
    startedAt: value.startedAt,
    short: value.short === true,
    requestedCount: typeof value.requestedCount === "number" ? value.requestedCount : questions.length,
    answers,
    currentIndex:
      typeof index === "number" && Number.isInteger(index)
        ? Math.min(Math.max(index, 0), questions.length - 1)
        : 0,
    ...(isFiniteNumber(value.handedInAt) ? { handedInAt: value.handedInAt } : {}),
    ...(isFiniteNumber(value.pausedAt) ? { pausedAt: value.pausedAt } : {}),
    ...(isFiniteNumber(value.pausedMs) && value.pausedMs > 0 ? { pausedMs: value.pausedMs } : {})
  };
}

/**
 * Whether a stored record is this tab's to show.
 *
 * The check made when the record is read, in case it outlived the sign out that
 * should have cleared it: a session that ended in another tab, say, or one
 * saved by a build from before records were stamped. A guest's record counts as
 * the account's once they have signed in, which is the same moment their
 * history is moved onto it.
 */
function isThisTabs(value: unknown): boolean {
  return isRecord(value) && storedRecordFate(value.owner, peekIdentity()) !== "drop";
}

/**
 * The paper in progress: this tab's own, or without one the latest that a
 * closed tab left behind. That one is only looked at here, and becomes this
 * tab's when the exam page opens it (see takeActiveTest). `ownOnly` leaves
 * those alone.
 */
export function loadActiveTest({ ownOnly = false }: { ownOnly?: boolean } = {}): ActiveTest | null {
  return loadOwnPaper() ?? (ownOnly ? null : (findKeptPaper()?.active ?? null));
}

/** The same for the exam page, which goes on with the paper: one that a closed tab left is this tab's from then on. */
export function takeActiveTest(): ActiveTest | null {
  const own = loadOwnPaper();
  if (own !== null) return own;
  const found = findKeptPaper();
  if (found === null) return null;

  safeSessionStorage.setItem(ACTIVE_TEST_KEY, JSON.stringify({ ...found.paper, kept: true }));
  if (found.progress === null) safeSessionStorage.removeItem(PROGRESS_KEY);
  else safeSessionStorage.setItem(PROGRESS_KEY, JSON.stringify(found.progress));
  return found.active;
}

function loadOwnPaper(): ActiveTest | null {
  const raw = safeSessionStorage.getItem(ACTIVE_TEST_KEY);
  if (!raw) return null;

  let stored = readRecord(raw);
  let progress = readRecord(safeSessionStorage.getItem(PROGRESS_KEY));

  // The same test can have been carried on, or finished, in another tab. The
  // other copy's answers count only when they go on from the ones here.
  const testId = storedTestId(stored);
  if (testId !== null && stored?.kept === true) {
    stored = readRecord(safeLocalStorage.getItem(KEPT_PREFIX + testId));
    const kept = progressOf(testId, safeLocalStorage.getItem(KEPT_PROGRESS_PREFIX + testId));
    if (stored !== null && kept !== null && (progress?.testId !== testId || goesOnFrom(kept, progress))) {
      progress = kept;
      safeSessionStorage.setItem(PROGRESS_KEY, JSON.stringify(kept));
    }
  }

  // Someone else's paper is not shown, and not kept for them either: it could
  // only ever be sent back as a test that is not theirs.
  if (!isThisTabs(stored)) {
    clearActiveTest();
    return null;
  }

  const active = readActiveTest(stored, progress);

  // It can never be resumed, so drop it rather than meet it on every visit.
  if (!active) clearActiveTest();
  return active;
}

interface KeptPaper {
  paper: Record<string, unknown>;
  progress: Record<string, unknown> | null;
  active: ActiveTest;
  open: boolean;
  savedAt: number;
}

/** The paper a closed tab left: the latest that can still be answered, or else the latest. */
function findKeptPaper(): KeptPaper | null {
  const now = Date.now();
  let best: KeptPaper | null = null;

  for (const testId of keptTestIds()) {
    const paper = readRecord(safeLocalStorage.getItem(KEPT_PREFIX + testId));
    const progress = readRecord(safeLocalStorage.getItem(KEPT_PROGRESS_PREFIX + testId));
    const active = readActiveTest(paper, progress);

    if (paper === null || active === null) {
      forgetKept(testId);
      continue;
    }

    const savedAt = isFiniteNumber(progress?.savedAt) ? progress.savedAt : active.startedAt;
    const deadline = active.pausedAt === undefined ? deadlineOf(active) : null;
    if (now > (deadline === null ? savedAt + KEPT_UNUSED_MS : deadline + KEPT_AFTER_TIME_UP_MS)) {
      forgetKept(testId);
      continue;
    }

    if (!isThisTabs(paper) || isOpenElsewhere(testId, now)) continue;
    // Its answers were lost: handing it in would only mark an empty test.
    if (progress === null && !isRecord(paper.answers)) continue;

    const open = !isTimeUp(active, now);
    if (best === null || (open !== best.open ? open : savedAt > best.savedAt)) best = { paper, progress, active, open, savedAt };
  }

  return best;
}

/** The paper that can be gone on with. Not one whose time is over: that is only to be handed in (papersToHandIn). */
export function paperToResume(): ActiveTest | null {
  const paper = loadActiveTest();
  return paper === null || isTimeUp(paper, Date.now()) ? null : paper;
}

/**
 * This student's papers whose time is over and that are not handed in yet:
 * this tab's own, and the ones that closed tabs left. Not one that is open on
 * another tab's exam page, which sends it itself. `at` can be a time to come.
 */
export function papersToHandIn(at: number = Date.now()): ActiveTest[] {
  const now = Date.now();
  const found = new Map<string, ActiveTest>();
  const add = (paper: ActiveTest | null) => {
    if (paper !== null && !found.has(paper.test.id) && isTimeUp(paper, at) && !isOpenElsewhere(paper.test.id, now)) {
      found.set(paper.test.id, paper);
    }
  };

  add(loadOwnPaper());
  // Which forgets the ones that have been kept long enough.
  findKeptPaper();
  for (const testId of keptTestIds()) {
    const paper = readRecord(safeLocalStorage.getItem(KEPT_PREFIX + testId));
    const progress = readRecord(safeLocalStorage.getItem(KEPT_PROGRESS_PREFIX + testId));
    // One whose answers were lost would only be marked as an empty test.
    if (isThisTabs(paper) && (progress !== null || isRecord(paper?.answers))) add(readActiveTest(paper, progress));
  }
  return [...found.values()];
}

/** Whether this student has a test that can still be handed in, one open in another tab included: signing out deletes that too. */
export function hasOpenPaper(): boolean {
  return (
    loadOwnPaper() !== null ||
    keptTestIds().some((testId) => {
      const paper = readRecord(safeLocalStorage.getItem(KEPT_PREFIX + testId));
      return isThisTabs(paper) && readActiveTest(paper, null) !== null;
    })
  );
}

/** The tests under way in this browser that are this student's, one open in another tab included: they go on as theirs when they sign in. */
export function openPaperIds(): string[] {
  const own = readRecord(safeSessionStorage.getItem(ACTIVE_TEST_KEY));
  const papers = [own, ...keptTestIds().map((testId) => readRecord(safeLocalStorage.getItem(KEPT_PREFIX + testId)))];
  return [...new Set(papers.filter(isThisTabs).flatMap((paper) => storedTestId(paper) ?? []))];
}

/** Whether any paper is saved in this browser, whoever it is stamped for: for asking before a sign-out while the account is not known. */
export function hasSavedPaper(): boolean {
  return safeSessionStorage.getItem(ACTIVE_TEST_KEY) !== null || keptTestIds().length > 0;
}

/**
 * Forgets the paper in progress. Given a test id, only that one: a hand-in
 * that finishes after its page was left must not take a newer paper, started
 * since, with it.
 */
export function clearActiveTest(testId?: string): void {
  const own = storedTestId(readRecord(safeSessionStorage.getItem(ACTIVE_TEST_KEY)));
  const gone = testId ?? own;
  if (gone !== null) forgetKept(gone);
  if (testId !== undefined && own !== null && own !== testId) return;

  safeSessionStorage.removeItem(ACTIVE_TEST_KEY);
  safeSessionStorage.removeItem(PROGRESS_KEY);
}

/**
 * A just-marked result, plus the subject it came from.
 *
 * The API returns topic ids but not the subject, and topic names are only
 * resolvable within a subject. Carrying it here is what lets the results screen
 * say "Functions and Graphs" rather than falling back to the tidied-up id.
 */
export interface StoredResult extends Omit<TestResult, "comparison"> {
  subjectId?: string;
  /** The title a student-made test's maker gave it (absent for a test from the bank). */
  studentTestTitle?: string;
  /** Null when the stored line could not be trusted (see readComparison). */
  comparison: AttemptComparison | null;
}

/**
 * Keeps the fresh result for the results screen. Throws when the tab's store
 * would not take it (full, or blocked): a copy held only in memory is gone on
 * a reload, and the exam page then sends the student to the saved copy on the
 * server instead, which survives one.
 *
 * `handedInAs` is the key the paper went in under (see submitTest).
 */
export function saveLastResult(result: StoredResult, handedInAs?: string): void {
  const kept = safeSessionStorage.setItem(
    LAST_RESULT_KEY,
    JSON.stringify({ ...result, owner: resultOwner(handedInAs) })
  );

  if (!kept) throw new Error("The result could not be kept in this tab's storage.");
}

/**
 * Whose a fresh result is: the key its paper was handed in under, while that
 * is still the tab's own, and otherwise whoever the tab is now.
 *
 * A paper sat as a guest is handed in as the guest when the account signed in
 * meanwhile is not ready to take it (see submitTest): a new account still to
 * give its year. Stamped as the account's, the result was dropped from the tab
 * when the account was then refused, although the test stays the guest's. As
 * the guest's, it is handed over to the account with the paper and the rest of
 * the guest's tests once the account has passed (settleSessionRecords), and
 * stays the guest's if it does not. A guest key claimed in the meantime owns
 * nothing any more, so its result is the account's already.
 */
function resultOwner(handedInAs: string | undefined): string | null {
  const who = peekIdentity();
  if (handedInAs !== undefined && (handedInAs === who.userId || handedInAs === who.guestKey)) return handedInAs;
  return recordOwner(who);
}

/**
 * Notes a paper handed in while its exam page was not on screen, so that the
 * page, the next time it opens with nothing to sit, goes on to the results
 * rather than to the builder.
 *
 * The year-of-birth step takes the place of every page while a new account
 * still has to give its year, and the hand-in itself can be what brings it up
 * (see submitTest). The student never left the paper, and used to land on the
 * builder after the step with the result unseen. The note is stamped like the
 * result, so it follows the same rules about whose it is.
 */
export function markResultsDue(testId: string, handedInAs?: string): void {
  safeSessionStorage.setItem(RESULTS_DUE_KEY, JSON.stringify({ testId, owner: resultOwner(handedInAs) }));
}

/**
 * Drops the note, once the exam page has gone on to the results itself. A
 * new paper replaces the note anyway (saveActiveTest), so any note left is
 * for the paper on that page.
 */
export function forgetResultsDue(): void {
  safeSessionStorage.removeItem(RESULTS_DUE_KEY);
}

/** The paper whose results are waiting to be shown, if it is this tab's. Taken, so it is used once. */
export function takeResultsDue(): string | null {
  const raw = safeSessionStorage.getItem(RESULTS_DUE_KEY);
  if (raw === null) return null;
  safeSessionStorage.removeItem(RESULTS_DUE_KEY);

  const stored = parseStored(raw);
  return isThisTabs(stored) && isRecord(stored) && typeof stored.testId === "string" ? stored.testId : null;
}

function isOptionalNumber(value: unknown): boolean {
  return value === undefined || typeof value === "number";
}

function isReview(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.questionId === "string" &&
    typeof value.prompt === "string" &&
    typeof value.topicId === "string" &&
    typeof value.studentAnswer === "string" &&
    typeof value.correctAnswer === "string" &&
    typeof value.explanation === "string" &&
    typeof value.isCorrect === "boolean" &&
    isOptionalNumber(value.score) &&
    isOptionalNumber(value.marks)
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The line comparing this result with the best before it, or null when what is
 * stored is not one. The results screen reads the earlier best's subject and
 * marks straight into the page, so a subject that was not a string threw and
 * blanked it. The line is a nicety: one that cannot be trusted is left out
 * rather than costing the whole result.
 */
function readComparison(value: unknown): AttemptComparison | null {
  if (!isRecord(value) || typeof value.isPersonalBest !== "boolean") return null;

  const best = value.previousBest;
  if (best === null || best === undefined) return { ...(value as unknown as AttemptComparison), previousBest: null };

  if (
    !isRecord(best) ||
    !isFiniteNumber(best.score) ||
    !isFiniteNumber(best.totalMarks) ||
    typeof best.difficultyMode !== "string" ||
    !(best.subjectId === undefined || typeof best.subjectId === "string")
  ) {
    return null;
  }

  return value as unknown as AttemptComparison;
}

/**
 * A stored result, checked before the results screen trusts it, for the same
 * reason as readActiveTest: a missing field there blanked the page instead of
 * falling back to the history list.
 *
 * The headline figures are drawn straight into the page as well, so they are
 * required to be numbers: an object there made React throw and left the tab
 * blank, with no header to leave by, on every reload. The subject and the
 * comparison only add to the page, so a bad one is dropped instead.
 */
function readLastResult(value: unknown): StoredResult | null {
  if (
    !isRecord(value) ||
    typeof value.attemptId !== "string" ||
    !isFiniteNumber(value.score) ||
    !isFiniteNumber(value.totalMarks) ||
    !isFiniteNumber(value.totalQuestions) ||
    !isFiniteNumber(value.percentage) ||
    !isFiniteNumber(value.timeTakenSeconds) ||
    !Array.isArray(value.reviews) ||
    !value.reviews.every(isReview) ||
    !Array.isArray(value.topicBreakdown) ||
    !value.topicBreakdown.every(
      (topic) =>
        isRecord(topic) &&
        typeof topic.topicId === "string" &&
        isFiniteNumber(topic.score) &&
        isFiniteNumber(topic.marks)
    )
  ) {
    return null;
  }

  return {
    ...(value as unknown as StoredResult),
    subjectId: typeof value.subjectId === "string" ? value.subjectId : undefined,
    comparison: readComparison(value.comparison)
  };
}

export function loadLastResult(): StoredResult | null {
  const raw = safeSessionStorage.getItem(LAST_RESULT_KEY);
  if (!raw) return null;

  const stored = parseStored(raw);

  if (!isThisTabs(stored)) {
    safeSessionStorage.removeItem(LAST_RESULT_KEY);
    return null;
  }

  const result = readLastResult(stored);
  if (!result) return null;

  // The stamp is for the checks in this file, not part of the result.
  const { owner: _owner, ...rest } = result as StoredResult & { owner?: unknown };
  return rest;
}

/** A reply of the AI as the results page shows it. `forgotten`: it was written without all that was said before it. */
export interface ShownTurn extends ExplainTurn {
  forgotten?: boolean;
}

/** As long as the API keeps its own copy, which the privacy page names. */
const EXPLAINED_KEPT_MS = 24 * HOUR_MS;
/** Questions whose exchange is kept, the latest ones, so that they never take the room a test needs. */
const EXPLAINED_AT_MOST = 20;

function isShownTurn(value: unknown): value is ShownTurn {
  return isRecord(value) && typeof value.question === "string" && typeof value.reply === "string";
}

/** What this tab holds of this student's exchanges with the AI, by attempt and question, oldest first. */
function explained(): Array<[string, { at: number; turns: ShownTurn[] }]> {
  const stored = readRecord(safeSessionStorage.getItem(EXPLAINED_KEY));
  if (!isThisTabs(stored) || !isRecord(stored?.exchanges)) return [];
  return Object.entries(stored.exchanges).flatMap(([key, value]) =>
    isRecord(value) &&
    isFiniteNumber(value.at) &&
    Date.now() - value.at < EXPLAINED_KEPT_MS &&
    Array.isArray(value.turns) &&
    value.turns.every(isShownTurn)
      ? [[key, { at: value.at, turns: value.turns }]]
      : []
  );
}

/** What was said about a question of a result, to show it again after a reload or on coming back. Empty when it is not kept. */
export function loadExplained(attemptId: string, position: number): ShownTurn[] {
  const key = `${attemptId}:${position}`;
  return explained().find(([kept]) => kept === key)?.[1].turns ?? [];
}

/** Who is asking the AI right now, for saveExplained: a reply can come after they have signed out. */
export function askingNow(): string | null {
  return recordOwner(peekIdentity());
}

/**
 * Keeps one more reply about a question, in this tab only, while whoever asked
 * is still here. A browser with no room for it keeps none of the exchange.
 */
export function saveExplained(askedBy: string | null, attemptId: string, position: number, turn: ShownTurn): void {
  if (askedBy === null || askedBy !== askingNow()) return;
  const key = `${attemptId}:${position}`;
  const others = explained().filter(([kept]) => kept !== key);
  const turns = [...loadExplained(attemptId, position), turn];
  const exchanges = Object.fromEntries([...others.slice(1 - EXPLAINED_AT_MOST), [key, { at: Date.now(), turns }]]);
  if (!safeSessionStorage.setItem(EXPLAINED_KEY, JSON.stringify({ owner: askedBy, exchanges }))) forgetExplained();
}

export function forgetExplained(): void {
  safeSessionStorage.removeItem(EXPLAINED_KEY);
}

/** Forgets every paper, its progress and the last result: all that the browser keeps about tests. */
export function clearSessionRecords(): void {
  clearActiveTest();
  for (const testId of keptTestIds()) forgetKept(testId);
  safeSessionStorage.removeItem(LAST_RESULT_KEY);
  safeSessionStorage.removeItem(RESULTS_DUE_KEY);
  forgetExplained();
}

/**
 * Brings what the tab holds in line with who is signed in, once that changes.
 *
 * Called by the auth provider whenever the signed-in account is a different one
 * than before, including the first time it is known on a page load. Anything
 * stamped for someone else goes. The one thing kept across a change is a
 * guest's own record when that guest has just signed in: they sat the test
 * before making an account, and it would be strange for it to vanish as they
 * did. It is stamped as the account's, since their history moves onto it.
 */
export function settleSessionRecords(): void {
  const who = peekIdentity();

  for (const key of [ACTIVE_TEST_KEY, LAST_RESULT_KEY, RESULTS_DUE_KEY, EXPLAINED_KEY]) {
    const raw = safeSessionStorage.getItem(key);
    if (raw === null) continue;

    const stored = parseStored(raw);
    const fate = isRecord(stored) ? storedRecordFate(stored.owner, who) : "drop";

    if (fate === "drop") {
      safeSessionStorage.removeItem(key);
    } else if (fate === "hand-over" && isRecord(stored)) {
      try {
        safeSessionStorage.setItem(key, JSON.stringify({ ...stored, owner: who.userId }));
      } catch {
        // No room to write it again. A record that cannot be re-stamped must not
        // stay as the guest's.
        safeSessionStorage.removeItem(key);
      }
    }
  }

  // The papers that outlast their tab, in the same way.
  for (const testId of keptTestIds()) {
    const stored = readRecord(safeLocalStorage.getItem(KEPT_PREFIX + testId));
    const fate = stored === null ? "drop" : storedRecordFate(stored.owner, who);

    if (fate === "drop") {
      forgetKept(testId);
    } else if (fate === "hand-over") {
      if (!safeLocalStorage.setItem(KEPT_PREFIX + testId, JSON.stringify({ ...stored, owner: who.userId }))) {
        giveUpKept(testId);
      }
    }
  }

  // Progress only means something beside its paper.
  if (safeSessionStorage.getItem(ACTIVE_TEST_KEY) === null) safeSessionStorage.removeItem(PROGRESS_KEY);
  announcePapers();
}
