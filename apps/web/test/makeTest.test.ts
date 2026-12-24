import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { forgetTestDraft, keepTestDraft, findTestDraft, type KeptTestDraft } from "../src/features/studentTests/testDraft";
import { drawnSize, waysToStore } from "../src/services/questionPicture";

/** Make a test: the parts that can be checked without a browser. */

describe("a picture for a question", () => {
  test("is drawn whole, no larger than 1600 on its longest side, and never blown up", () => {
    assert.deepEqual(drawnSize(4000, 3000), { width: 1600, height: 1200 });
    assert.deepEqual(drawnSize(3000, 4000), { width: 1200, height: 1600 });
    assert.deepEqual(drawnSize(640, 480), { width: 640, height: 480 });
    // A long thin strip keeps at least a line of itself.
    assert.deepEqual(drawnSize(8000, 2), { width: 1600, height: 1 });
  });

  test("stays a PNG when it is one, unless that is too big to store", () => {
    assert.deepEqual(waysToStore("image/png").map((way) => way.type), ["image/png", "image/jpeg", "image/jpeg"]);
    assert.ok(waysToStore("image/jpeg").every((way) => way.type === "image/jpeg"));
    assert.ok(waysToStore("").every((way) => way.type === "image/jpeg"));
  });
});

describe("a test kept over a sign-in (R1223-Nihad-P08)", () => {
  const kept = (overrides: Partial<KeptTestDraft> = {}): KeptTestDraft => ({
    account: "ann",
    editingId: null,
    newId: "n",
    opened: { textLength: 0 },
    baseline: "{}",
    form: "{}",
    picks: {},
    ...overrides
  });

  test("comes back to the account that wrote it, until it is forgotten", () => {
    keepTestDraft(kept());
    assert.equal(findTestDraft("ann", null)?.newId, "n");
    forgetTestDraft();
    assert.equal(findTestDraft("ann", null), null);
  });

  test("is never handed to somebody else, and is thrown away then", () => {
    keepTestDraft(kept());
    assert.equal(findTestDraft("ben", null), null);
    assert.equal(findTestDraft("ann", null), null);
  });

  test("waits while another test is opened", () => {
    keepTestDraft(kept({ editingId: "test-1" }));
    assert.equal(findTestDraft("ann", null), null);
    assert.equal(findTestDraft("ann", "test-1")?.editingId, "test-1");
  });
});
