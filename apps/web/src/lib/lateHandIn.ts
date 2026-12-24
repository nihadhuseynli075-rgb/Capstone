import { ApiError } from "../services/apiClient";
import { answersToSend, clearActiveTest, markHandedIn, papersToHandIn, secondsTaken, type ActiveTest } from "./examSession";
import { STILL_MARKING_MAX_WAIT_MS, STILL_MARKING_RETRY_MS, isGone, isStillMarking } from "./handedIn";

/*
 * Papers whose time ran out while no exam page was open for them: the student
 * was on another page, had no connection, or had closed the tab. They are
 * handed in from whatever page is open (TimeUpNotice), and marked. The API
 * says itself whether one came in too late to count (handedInLate in the
 * shared package).
 */

/** What became of one: marked, refused by an API that still refuses late tests, gone from the API, or not sent, with the reason. */
export type LateHandIn = "sent" | "refused" | "gone" | { cause: unknown };

type Send = (testId: string, answers: ReturnType<typeof answersToSend>, timeTakenSeconds: number) => Promise<unknown>;

/** Hands in one paper, waiting while another hand-in of it is being marked. Its answers are kept unless it is settled. */
export async function handInTimeUp(paper: ActiveTest, send: Send, retryMs = STILL_MARKING_RETRY_MS): Promise<LateHandIn> {
  const testId = paper.test.id;
  const giveUpAt = Date.now() + STILL_MARKING_MAX_WAIT_MS;
  markHandedIn(testId, Date.now());

  for (;;) {
    try {
      await send(testId, answersToSend(paper), secondsTaken(paper));
      clearActiveTest(testId);
      return "sent";
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : null;
      if (code === "already-submitted" || code === "time-expired") {
        clearActiveTest(testId);
        return code === "time-expired" ? "refused" : "sent";
      }
      if (isGone(cause)) {
        clearActiveTest(testId);
        return "gone";
      }
      if (!isStillMarking(cause) || Date.now() >= giveUpAt) return { cause };
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
  }
}

let handingIn = false;

/** Runs `work` unless this or another tab is at it already. A browser without locks leaves two tabs to the API, which marks a paper once. */
async function inOneTab(work: () => Promise<void>): Promise<void> {
  if (handingIn) return;
  handingIn = true;
  try {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks) await work();
    else await locks.request("examPeak.handIn", { ifAvailable: true }, (lock) => (lock === null ? undefined : work()));
  } finally {
    handingIn = false;
  }
}

/**
 * Hands in this student's papers whose time is over, one after another. Each
 * is read when its turn comes, so one that another tab has sent meanwhile is
 * not sent again. `skip` names the ones not to try, and nothing more is sent
 * once `wanted` says so or the connection turns out to be gone.
 */
export function handInTimeUpPapers(options: {
  send: Send;
  skip: ReadonlySet<string>;
  wanted: () => boolean;
  report: (paper: ActiveTest, outcome: LateHandIn) => void;
}): Promise<void> {
  const { send, skip, wanted, report } = options;
  return inOneTab(async () => {
    const tried = new Set<string>();
    while (wanted()) {
      const paper = papersToHandIn().find(({ test }) => !tried.has(test.id) && !skip.has(test.id));
      if (paper === undefined) return;
      tried.add(paper.test.id);
      const outcome = await handInTimeUp(paper, send);
      if (wanted()) report(paper, outcome);
      if (isOffline(outcome)) return;
    }
  });
}

/** Whether a paper was not sent because the API could not be reached. */
export function isOffline(outcome: LateHandIn): boolean {
  return typeof outcome === "object" && outcome.cause instanceof ApiError && outcome.cause.status === 0;
}
