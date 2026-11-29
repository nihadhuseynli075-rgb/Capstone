import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { explainLimits, type ExplainTurn } from "@grade9/shared";
import { createExplainExchanges } from "./explainExchanges";

const turn = (n: number): ExplainTurn => ({ question: n === 1 ? "" : `Question ${n}`, reply: `Reply ${n}` });

/** The turn's slot, or a failure naming why it was refused. */
function slotOf(claim: ReturnType<ReturnType<typeof createExplainExchanges>["claim"]>) {
  if (!("slot" in claim)) throw new Error(`refused as ${claim.refused}`);
  return claim.slot;
}

describe("the exchange the API keeps about one question", () => {
  test("starts empty, and hands back each reply it was told to keep, in order", () => {
    const exchanges = createExplainExchanges();

    const first = slotOf(exchanges.claim("paper:0"));
    assert.deepEqual(first.turns, []);
    first.end(turn(1));

    const second = slotOf(exchanges.claim("paper:0"));
    assert.deepEqual(second.turns, [turn(1)]);
    second.end(turn(2));

    assert.deepEqual(slotOf(exchanges.claim("paper:0")).turns, [turn(1), turn(2)]);
  });

  test("the fifth reply is the last: a sixth turn is refused as full", () => {
    const exchanges = createExplainExchanges();

    for (let reply = 1; reply <= explainLimits.maxTurns; reply += 1) slotOf(exchanges.claim("paper:0")).end(turn(reply));

    assert.deepEqual(exchanges.claim("paper:0"), { refused: "full" });
    // It stays full, however often it is asked.
    assert.deepEqual(exchanges.claim("paper:0"), { refused: "full" });
  });

  test("a turn that ends with no reply does not count towards the limit", () => {
    const exchanges = createExplainExchanges();

    for (let attempt = 0; attempt < 20; attempt += 1) slotOf(exchanges.claim("paper:0")).end(null);

    assert.deepEqual(slotOf(exchanges.claim("paper:0")).turns, []);
  });

  test("one turn at a time: a second claim is refused as busy until the first ends", () => {
    const exchanges = createExplainExchanges();
    const open = slotOf(exchanges.claim("paper:0"));

    assert.deepEqual(exchanges.claim("paper:0"), { refused: "busy" });

    open.end(null);
    assert.ok("slot" in exchanges.claim("paper:0"));
  });

  test("a turn ended twice is ended once: the second call keeps nothing and frees nothing of someone else's", () => {
    const exchanges = createExplainExchanges();
    const first = slotOf(exchanges.claim("paper:0"));
    first.end(turn(1));
    const second = slotOf(exchanges.claim("paper:0"));

    first.end(turn(2));

    assert.deepEqual(exchanges.claim("paper:0"), { refused: "busy" });
    second.end(null);
    assert.deepEqual(slotOf(exchanges.claim("paper:0")).turns, [turn(1)]);
  });

  test("what a caller does to the turns it was handed changes nothing that is kept", () => {
    const exchanges = createExplainExchanges();
    slotOf(exchanges.claim("paper:0")).end(turn(1));

    const open = slotOf(exchanges.claim("paper:0"));
    open.turns.push({ question: "made up", reply: "made up" });
    open.turns[0].reply = "changed";
    open.end(null);

    assert.deepEqual(slotOf(exchanges.claim("paper:0")).turns, [turn(1)]);
  });

  test("each question has its own exchange", () => {
    const exchanges = createExplainExchanges();
    for (let reply = 1; reply <= explainLimits.maxTurns; reply += 1) slotOf(exchanges.claim("paper:0")).end(turn(reply));

    assert.deepEqual(slotOf(exchanges.claim("paper:1")).turns, []);
    assert.deepEqual(slotOf(exchanges.claim("other-paper:0")).turns, []);
  });

  test("an exchange left alone for a day is forgotten, and one used since is not", () => {
    let now = 1_000_000;
    const exchanges = createExplainExchanges({ now: () => now, keepMs: 24 * 60 * 60 * 1000 });
    slotOf(exchanges.claim("quiet:0")).end(turn(1));
    slotOf(exchanges.claim("used:0")).end(turn(1));

    now += 20 * 60 * 60 * 1000;
    slotOf(exchanges.claim("used:0")).end(turn(2));
    now += 5 * 60 * 60 * 1000;

    assert.deepEqual(slotOf(exchanges.claim("quiet:0")).turns, []);
    assert.deepEqual(slotOf(exchanges.claim("used:0")).turns, [turn(1), turn(2)]);
  });

  test("never holds more than it is allowed to: the one left alone longest goes first", () => {
    let now = 1;
    const exchanges = createExplainExchanges({ now: () => (now += 1), maxKept: 3 });
    for (const key of ["a:0", "b:0", "c:0"]) slotOf(exchanges.claim(key)).end(turn(1));
    // Used again, so it is no longer the one left alone longest.
    slotOf(exchanges.claim("a:0")).end(turn(2));

    slotOf(exchanges.claim("d:0")).end(turn(1));

    assert.deepEqual(slotOf(exchanges.claim("b:0")).turns, [], "the oldest should have gone");
    assert.deepEqual(slotOf(exchanges.claim("a:0")).turns, [turn(1), turn(2)]);
    assert.deepEqual(slotOf(exchanges.claim("d:0")).turns, [turn(1)]);
  });

  test("a turn in progress is never the one pushed out to make room", () => {
    let now = 1;
    const exchanges = createExplainExchanges({ now: () => (now += 1), maxKept: 2 });
    slotOf(exchanges.claim("a:0")).end(turn(1));
    const open = slotOf(exchanges.claim("a:0"));
    slotOf(exchanges.claim("b:0")).end(turn(1));

    slotOf(exchanges.claim("c:0")).end(turn(1));

    assert.deepEqual(exchanges.claim("a:0"), { refused: "busy" });
    open.end(turn(2));
  });
});
