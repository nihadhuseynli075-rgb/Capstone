import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createExplainAllowance } from "./explainAllowance";

describe("createExplainAllowance", () => {
  it("allows one new question a day, and follow-ups on it", () => {
    const allowance = createExplainAllowance({ perDay: 1, now: () => 0 });
    assert.equal(allowance.claim("s", "a:1"), true);
    allowance.settle("s", "a:1", true);
    assert.equal(allowance.claim("s", "a:1"), true, "a follow-up on the same question");
    assert.equal(allowance.claim("s", "a:2"), false, "a second question");
    assert.equal(allowance.claim("other", "a:2"), true, "another student has their own");
  });

  it("does not count a question whose explanation failed", () => {
    const allowance = createExplainAllowance({ perDay: 1, now: () => 0 });
    assert.equal(allowance.claim("s", "a:1"), true);
    allowance.settle("s", "a:1", false);
    assert.equal(allowance.claim("s", "a:2"), true);
  });

  it("holds a place while one is being written, so two at once cannot both pass", () => {
    const allowance = createExplainAllowance({ perDay: 1, now: () => 0 });
    assert.equal(allowance.claim("s", "a:1"), true);
    assert.equal(allowance.claim("s", "a:2"), false);
  });

  it("starts again at midnight in Baku, not 24 hours after the first", () => {
    // 20:00 in Baku is 16:00 UTC.
    let time = Date.UTC(2026, 11, 1, 16);
    const allowance = createExplainAllowance({ perDay: 1, now: () => time });
    allowance.claim("s", "a:1");
    allowance.settle("s", "a:1", true);
    time = Date.UTC(2026, 11, 1, 19, 59);
    assert.equal(allowance.claim("s", "a:2"), false, "23:59 the same day");
    time = Date.UTC(2026, 11, 1, 20);
    assert.equal(allowance.claim("s", "a:1"), true, "a follow-up on yesterday's question is free");
    assert.equal(allowance.claim("s", "a:2"), true, "midnight");
    allowance.settle("s", "a:2", true);
    assert.equal(allowance.claim("s", "a:3"), false, "and the new day has its own limit");
  });

  it("does not change the day while an explanation is being written", () => {
    let time = Date.UTC(2026, 11, 1, 19, 59);
    const allowance = createExplainAllowance({ perDay: 1, now: () => time });
    allowance.claim("s", "a:1");
    time = Date.UTC(2026, 11, 1, 20, 1);
    assert.equal(allowance.claim("s", "a:2"), false);
    allowance.settle("s", "a:1", true);
    assert.equal(allowance.claim("s", "a:2"), true);
  });
});
