import { ApiError } from "../services/apiClient";

/**
 * Another hand-in of this paper is still being marked: one sent before a
 * reload, or from another tab. It can still fail and leave the paper open, so
 * this is not "already handed in", and the paper must not be put down yet.
 */
export function isStillMarking(cause: unknown): boolean {
  return cause instanceof ApiError && cause.code === "submission-in-progress";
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
 * hand in. While it is being marked this waits and asks again, telling
 * `onMarking` first. `ask` reads the result (fetchAttempt); null means that
 * nobody `wanted` the answer any more.
 */
export async function findHandIn(
  ask: () => Promise<unknown>,
  { wanted, onMarking, retryMs = STILL_MARKING_RETRY_MS }: { wanted: () => boolean; onMarking: () => void; retryMs?: number }
): Promise<"marked" | "open" | null> {
  const giveUpAt = Date.now() + STILL_MARKING_MAX_WAIT_MS;

  for (;;) {
    try {
      await ask();
      return wanted() ? "marked" : null;
    } catch (cause) {
      if (!wanted()) return null;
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
