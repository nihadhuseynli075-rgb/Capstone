import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { canPause } from "@grade9/shared";
import { pausedSecondsAfter, secondsRun } from "./attemptClock";

const start = Date.parse("2026-11-25T10:00:00.000Z");
const at = (seconds: number) => start + seconds * 1000;
const clock = (pausedAt: number | null, pausedSeconds: number) => ({
  createdAt: new Date(start).toISOString(),
  pausedAt: pausedAt === null ? null : new Date(at(pausedAt)).toISOString(),
  pausedSeconds
});

describe("a paper's clock", () => {
  test("runs from when the paper was made", () => {
    assert.equal(secondsRun(clock(null, 0), at(90)), 90);
  });

  test("leaves finished pauses out", () => {
    assert.equal(secondsRun(clock(null, 60), at(90)), 30);
  });

  test("stands still while paused, however long that is", () => {
    assert.equal(secondsRun(clock(40, 0), at(45)), 40);
    assert.equal(secondsRun(clock(40, 10), at(60 * 60 * 24)), 30);
  });

  test("is never below zero, and a database clock running ahead does not add time", () => {
    assert.equal(secondsRun(clock(null, 500), at(90)), 0);
    assert.equal(secondsRun(clock(100, 0), at(90)), 90);
  });

  test("adds a pause to the ones before it, part-seconds in the student's favour", () => {
    assert.equal(pausedSecondsAfter(clock(40, 10), at(45.2)), 16);
    assert.equal(pausedSecondsAfter(clock(null, 10), at(45)), 10);
    assert.equal(pausedSecondsAfter(clock(50, 10), at(45)), 10);
  });
});

describe("what can be paused", () => {
  test("only a timed custom test of the student's own", () => {
    assert.equal(canPause({ difficultyMode: "custom", timeLimitMinutes: 20 }), true);
    assert.equal(canPause({ difficultyMode: "custom", timeLimitMinutes: 20 }, null), true);
    assert.equal(canPause({ difficultyMode: "custom", timeLimitMinutes: null }), false);
    assert.equal(canPause({ difficultyMode: "hard", timeLimitMinutes: 50 }), false);
    assert.equal(canPause({ difficultyMode: "custom", timeLimitMinutes: 20 }, "a-student-test"), false);
  });
});
