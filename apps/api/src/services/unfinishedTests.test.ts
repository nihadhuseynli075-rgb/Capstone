import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cleanUpDaily, isLeftUnfinished, unfinishedTestDays, type UnfinishedTest } from "./unfinishedTests";

/** Which tests that were never handed in are old enough to be deleted (S04 of the 23 Dec 2026 hunt). */

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2027-03-01T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

const untimed = (days: number, more: Partial<UnfinishedTest> = {}): UnfinishedTest => ({
  created_at: ago(days),
  submitted_at: null,
  time_limit_minutes: null,
  paused_at: null,
  paused_seconds: 0,
  ...more
});
const isLeft = (row: UnfinishedTest, days = 30) => isLeftUnfinished(row, days, NOW);

describe("a test that was never handed in", () => {
  test("goes after 30 days, not after 29", () => {
    assert.equal(isLeft(untimed(29)), false);
    assert.equal(isLeft(untimed(31)), true);
  });

  test("a timed one counts from the end of its time, with its pauses", () => {
    const timed = { time_limit_minutes: 180 };
    assert.equal(isLeft(untimed(30.1, timed)), false);
    assert.equal(isLeft(untimed(30.2, timed)), true);
    assert.equal(isLeft(untimed(33, { ...timed, paused_seconds: 4 * 24 * 60 * 60 })), false);
    assert.equal(isLeft(untimed(35, { ...timed, paused_seconds: 4 * 24 * 60 * 60 })), true);
  });

  test("a paused one counts from the pause", () => {
    assert.equal(isLeft(untimed(60, { time_limit_minutes: 20, paused_at: ago(29) })), false);
    assert.equal(isLeft(untimed(60, { time_limit_minutes: 20, paused_at: ago(31) })), true);
  });

  test("one that was handed in never goes", () => {
    assert.equal(isLeft(untimed(400, { submitted_at: ago(399) })), false);
    assert.equal(isLeft(untimed(400, { submitted_at: undefined })), false);
  });

  test("nor does one whose times cannot be read", () => {
    for (const row of [
      { created_at: null },
      { created_at: "soon" },
      { paused_at: "soon" },
      { time_limit_minutes: "20" },
      { paused_seconds: "x" },
      { paused_seconds: NaN }
    ]) {
      assert.equal(isLeft(untimed(400, row)), false, JSON.stringify(row));
    }
  });

  test("a database without the columns for a pause works too", () => {
    const { paused_at: _at, paused_seconds: _seconds, ...before0021 } = untimed(31);
    assert.equal(isLeft(before0021), true);
  });

  test("the setting is the number of days, and 0 is never", () => {
    assert.equal(isLeft(untimed(39), 40), false);
    assert.equal(isLeft(untimed(41), 40), true);
    assert.equal(isLeft(untimed(4000), 0), false);
  });
});

test("UNFINISHED_TEST_DAYS: 30 when not set, 0 for never, 16 or more; anything else is refused", () => {
  assert.equal(unfinishedTestDays(undefined), 30);
  assert.equal(unfinishedTestDays("0"), 0);
  assert.equal(unfinishedTestDays("16"), 16);
  assert.equal(unfinishedTestDays("40"), 40);
  for (const value of ["1", "10", "15", "-5", "30.5", "thirty", "NaN"]) {
    assert.throws(() => unfinishedTestDays(value), /UNFINISHED_TEST_DAYS is ".*"\. Set it to 16 or more days, or to 0/);
  }
});

test("the clean-up runs again after one that failed, and logs only the number", async (context) => {
  const lines: string[] = [];
  context.mock.method(console, "log", (line: string) => lines.push(line));
  const errors = context.mock.method(console, "error", () => undefined);

  let runs = 0;
  await new Promise<void>((resolve) => {
    const stop = cleanUpDaily(
      async () => {
        runs += 1;
        if (runs === 1) throw new Error("the database is down");
        if (runs === 3) {
          stop();
          setTimeout(resolve, 5);
        }
        return 7;
      },
      5,
      5
    );
    // The clean-up never keeps a process alive by itself, so this does.
    setTimeout(resolve, 2000);
  });

  assert.equal(runs, 3);
  assert.equal(errors.mock.callCount(), 1);
  assert.deepEqual(lines, ["[cleanup] Unfinished tests deleted: 7", "[cleanup] Unfinished tests deleted: 7"]);
});
