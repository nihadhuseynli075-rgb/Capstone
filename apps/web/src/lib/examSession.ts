import type { AttemptComparison, MockTest, TestResult } from "@grade9/shared";
import { questionTypes, recordOwner, storedRecordFate } from "@grade9/shared";
import { safeSessionStorage } from "./safeStorage";
import { peekIdentity } from "./studentKey";

const ACTIVE_TEST_KEY = "examPeak.activeTest";
const PROGRESS_KEY = "examPeak.activeTestProgress";
const LAST_RESULT_KEY = "examPeak.lastResult";
const RESULTS_DUE_KEY = "examPeak.resultsDue";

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
  /**
   * When this tab first sent the paper in, by its own clock. Absent until
   * then. A timed paper taken in on time is taken again for a while after its
   * time runs out (handInLimits), and the resume banner reads this to know so.
   */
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
 * The in-progress test lives in session storage rather than React state so that
 * an accidental refresh mid-exam does not wipe the paper, and so the countdown
 * can be recalculated from the original start time instead of counting ticks.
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
  safeSessionStorage.setItem(ACTIVE_TEST_KEY, JSON.stringify({ ...paper, owner: recordOwner(peekIdentity()) }));
  saveProgress(paper.test.id, answers, currentIndex);
  // A new paper is what the exam page is for now (see markResultsDue).
  safeSessionStorage.removeItem(RESULTS_DUE_KEY);
}

/** Records the answers and the question on screen for the paper in progress. */
export function saveProgress(testId: string, answers: Record<string, string>, currentIndex: number): void {
  safeSessionStorage.setItem(PROGRESS_KEY, JSON.stringify({ testId, answers, currentIndex }));
}

/** Notes a pause, or the end of one, on the saved paper, so a refresh keeps the clock where it stands. */
export function savePause(testId: string, pause: { pausedAt: number | undefined; pausedMs: number }): void {
  const raw = safeSessionStorage.getItem(ACTIVE_TEST_KEY);
  const stored = raw === null ? null : parseStored(raw);
  if (!isRecord(stored) || !isRecord(stored.test) || stored.test.id !== testId) return;

  // JSON leaves an undefined pausedAt out, which is how a running clock is kept.
  safeSessionStorage.setItem(ACTIVE_TEST_KEY, JSON.stringify({ ...stored, ...pause }));
}

/**
 * Notes on the saved paper when it was first sent in.
 *
 * The API takes a timed paper handed in on time again for a while after its
 * time has run out, as the retry of a hand-in whose save failed. Without this
 * note the resume banner took such a paper for one simply left too long, said
 * its time had run out and threw its answers away. Only the first send counts,
 * as the API's window runs from that one.
 */
export function markHandedIn(testId: string, at: number): void {
  const raw = safeSessionStorage.getItem(ACTIVE_TEST_KEY);
  const stored = raw === null ? null : parseStored(raw);
  if (!isRecord(stored) || !isRecord(stored.test) || stored.test.id !== testId || stored.handedInAt !== undefined) return;

  safeSessionStorage.setItem(ACTIVE_TEST_KEY, JSON.stringify({ ...stored, handedInAt: at }));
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

export function loadActiveTest(): ActiveTest | null {
  const raw = safeSessionStorage.getItem(ACTIVE_TEST_KEY);
  if (!raw) return null;

  const stored = parseStored(raw);

  // Someone else's paper is not shown, and not kept for them either: it could
  // only ever be sent back as a test that is not theirs.
  if (!isThisTabs(stored)) {
    clearActiveTest();
    return null;
  }

  const progress = safeSessionStorage.getItem(PROGRESS_KEY);
  const active = readActiveTest(stored, progress === null ? null : parseStored(progress));

  // It can never be resumed, so drop it rather than meet it on every visit.
  if (!active) clearActiveTest();
  return active;
}

/**
 * Forgets the paper in progress. Given a test id, only while the saved paper
 * is still that one: a hand-in that finishes after its page was left must not
 * take a newer paper, started since, with it.
 */
export function clearActiveTest(testId?: string): void {
  if (testId !== undefined) {
    const raw = safeSessionStorage.getItem(ACTIVE_TEST_KEY);
    const stored = raw === null ? null : parseStored(raw);
    if (isRecord(stored) && isRecord(stored.test) && stored.test.id !== testId) return;
  }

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

/** Forgets the paper, its progress and the last result: all that the tab keeps about a test. */
export function clearSessionRecords(): void {
  clearActiveTest();
  safeSessionStorage.removeItem(LAST_RESULT_KEY);
  safeSessionStorage.removeItem(RESULTS_DUE_KEY);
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

  for (const key of [ACTIVE_TEST_KEY, LAST_RESULT_KEY, RESULTS_DUE_KEY]) {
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

  // Progress only means something beside its paper.
  if (safeSessionStorage.getItem(ACTIVE_TEST_KEY) === null) safeSessionStorage.removeItem(PROGRESS_KEY);
}
