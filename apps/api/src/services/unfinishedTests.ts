const DAY_MS = 24 * 60 * 60 * 1000;

/** The first clean-up waits until the server has started and served whoever woke it; then one a day. */
const FIRST_RUN_MS = 5 * 60 * 1000;

/** The fewest days UNFINISHED_TEST_DAYS takes: a browser hands a late test in for 14 days (KEPT_AFTER_TIME_UP_MS in the web app). */
const FEWEST_DAYS = 16;

/**
 * UNFINISHED_TEST_DAYS as a number of days, 0 for never. A value that would
 * delete tests which can still arrive, or that is no number, stops the server
 * at its start rather than being guessed at.
 */
export function unfinishedTestDays(value: string | undefined): number {
  if (value === undefined) return 30;
  const days = /^\d{1,5}$/.test(value) ? Number(value) : NaN;
  if (days === 0 || days >= FEWEST_DAYS) return days;
  throw new Error(
    `UNFINISHED_TEST_DAYS is "${value}". Set it to ${FEWEST_DAYS} or more days, or to 0 to never delete unfinished tests. ` +
      "Browsers keep a late test for 14 days and hand it in then, so it must still be here. Without the setting it is 30."
  );
}

/** What says how old an unfinished test is, as the database keeps it. A database without 0021 has no pauses. */
export interface UnfinishedTest {
  created_at: unknown;
  submitted_at: unknown;
  time_limit_minutes: unknown;
  paused_at?: unknown;
  paused_seconds?: unknown;
}

/**
 * Whether a test was started and left for more than `days`: since its start,
 * the end of its time, or the moment it was paused, whichever is last. The
 * answers are only saved with the hand-in, so nothing later is known of it.
 * Never one that was handed in, or whose times cannot be read.
 */
export function isLeftUnfinished(test: UnfinishedTest, days: number, now: number): boolean {
  if (days <= 0 || test.submitted_at !== null) return false;

  const started = Date.parse(String(test.created_at));
  const minutes = test.time_limit_minutes ?? 0;
  const pausedSeconds = test.paused_seconds ?? 0;
  const paused = test.paused_at === null || test.paused_at === undefined ? started : Date.parse(String(test.paused_at));
  if (typeof minutes !== "number" || typeof pausedSeconds !== "number") return false;

  // A time that cannot be read makes this NaN, which is never before anything.
  const last = Math.max(started + minutes * 60_000 + pausedSeconds * 1000, paused);
  return last < now - days * DAY_MS;
}

/** Runs the clean-up some minutes from now and then once a day. It logs only how many tests went, and a failure waits for the next day. */
export function cleanUpDaily(cleanUp: () => Promise<number>, firstRunMs = FIRST_RUN_MS, everyMs = DAY_MS): () => void {
  const run = async () => {
    try {
      console.log(`[cleanup] Unfinished tests deleted: ${await cleanUp()}`);
    } catch (error) {
      console.error("[cleanup] Unfinished tests could not be deleted, trying again tomorrow:", error);
    }
  };

  let daily: ReturnType<typeof setInterval> | undefined;
  const first = setTimeout(() => {
    void run();
    daily = setInterval(() => void run(), everyMs);
    daily.unref();
  }, firstRunMs);
  // Never what keeps a server alive that is being stopped.
  first.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
