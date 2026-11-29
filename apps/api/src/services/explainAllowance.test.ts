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

  it("starts again a day after the first", () => {
    let time = 0;
    const allowance = createExplainAllowance({ perDay: 1, now: () => time });
    allowance.claim("s", "a:1");
    allowance.settle("s", "a:1", true);
    time = 24 * 60 * 60 * 1000;
    assert.equal(allowance.claim("s", "a:2"), true);
  });
});
