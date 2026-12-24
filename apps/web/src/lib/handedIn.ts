import { ApiError } from "../services/apiClient";
import type { ActiveTest } from "./examSession";

/**
 * Another hand-in of this paper is still being marked: one sent before a
 * reload, or from another tab. It can still fail and leave the paper open, so
 * this is not "already handed in", and the paper must not be put down yet.
 */
export function isStillMarking(cause: unknown): boolean {
  return cause instanceof ApiError && cause.code === "submission-in-progress";
}

/**
 * The API says that the test is not there any more: one never handed in is
 * deleted after 30 days. Only its own word counts. Any other 404 can come from
 * a server that is broken, or from something in front of it, and the answers
 * must still be here when it is back.
 */
export function isGone(cause: unknown): boolean {
  return cause instanceof ApiError && cause.status === 404 && cause.code === "test-gone";
}

/** Less than the fewest days after which the API can delete an unfinished test (UNFINISHED_TEST_DAYS). */
const SURELY_THERE_MS = 15 * 24 * 60 * 60_000;

/** Whether to ask what became of a paper (findHandIn) before it is gone on with: it was sent in, or is so old that it may be deleted. */
export function mustAskFirst(paper: Pick<ActiveTest, "handedInAt" | "startedAt">, now = Date.now()): boolean {
  return paper.handedInAt !== undefined || now - paper.startedAt > SURELY_THERE_MS;
}

/**
 * How often a paper that is still being marked elsewhere is asked about, or
 * sent, again, and for how long at most. Marking written answers can take a
 * few minutes (the marker is given up to three for each), so the wait covers
 * that; after it the usual "try sending again" is offered, with the paper
 * still here.
 */
export const STILL_MARKING_RETRY_MS = 3000;
export const STILL_MARKING_MAX_WAIT_MS = 4 * 60_000;

/**
 * What became of a paper this browser had sent in before the page was
 * reloaded or left: "marked" once its result is there, or "open" when it was
 * not taken, or that cannot be found out, and it is still the student's to
 * hand in, or "gone" when the API no longer has the test. While it is being marked this waits and asks again, telling
 * `onMarking` first. `ask` reads the result (fetchAttempt); null means that
 * nobody `wanted` the answer any more.
 */
export async function findHandIn(
  ask: () => Promise<unknown>,
  { wanted, onMarking, retryMs = STILL_MARKING_RETRY_MS }: { wanted: () => boolean; onMarking: () => void; retryMs?: number }
): Promise<"marked" | "open" | "gone" | null> {
  const giveUpAt = Date.now() + STILL_MARKING_MAX_WAIT_MS;

  for (;;) {
    try {
      await ask();
      return wanted() ? "marked" : null;
    } catch (cause) {
      if (!wanted()) return null;
      if (isGone(cause)) return "gone";
      if (!isStillMarking(cause) || Date.now() >= giveUpAt) return "open";
      onMarking();
      await new Promise((resolve) => setTimeout(resolve, retryMs));
      if (!wanted()) return null;
    }
  }
}

/**
 * Whether a failed "Continue" proves that the clock still stands: only a clear
 * refusal does. When just the answer was lost, the API has already started
 * the clock again.
 */
export function pauseSurelyStands(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return false;
  return (cause.status >= 400 && cause.status < 500) || cause.code === "pause-unavailable";
}
