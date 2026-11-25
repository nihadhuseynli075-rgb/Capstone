/**
 * How long a paper has been open by the server's clock, without the time it
 * was paused for.
 *
 * Only a timed custom test can be paused (see canPause in the shared package).
 * The pause is kept on the attempt rather than taken from the browser, so the
 * time limit stays the server's to measure: a browser that never asked for a
 * pause cannot claim one when it hands the paper in late.
 */
export interface AttemptClock {
  createdAt: string;
  pausedAt: string | null;
  pausedSeconds: number;
}

/** Seconds the clock has run. While the paper is paused it stands at the moment of the pause. */
export function secondsRun(clock: AttemptClock, now: number): number {
  const until = clock.pausedAt === null ? now : Math.min(now, new Date(clock.pausedAt).getTime());
  const open = (until - new Date(clock.createdAt).getTime()) / 1000;
  return Math.max(0, Math.round(open - clock.pausedSeconds));
}

/**
 * Every finished pause once the current one ends now. Rounded up, so a run of
 * short pauses never costs the student the part-seconds of each.
 */
export function pausedSecondsAfter(clock: AttemptClock, now: number): number {
  if (clock.pausedAt === null) return clock.pausedSeconds;
  const pause = Math.max(0, now - new Date(clock.pausedAt).getTime()) / 1000;
  return clock.pausedSeconds + Math.ceil(pause);
}
