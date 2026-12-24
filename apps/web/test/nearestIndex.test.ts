import assert from "node:assert/strict";
import { test } from "node:test";
import { nearestIndex } from "../src/lib/nearestIndex";

test("a tap on a climb point picks that point, not a later one whose touch area covers it", () => {
  const points = [0, 18, 36, 54].map((x) => ({ x, y: 100 }));
  assert.equal(nearestIndex(points, 1, 101), 0);
  assert.equal(nearestIndex(points, 20, 96), 1);
  assert.equal(nearestIndex(points, 70, 100), 3);
});
