import assert from "node:assert/strict";
import { describe, test } from "node:test";

// The type check of the tests knows only Node, so "as string" keeps it out.
const { boxAfter, sendSheet } = await import("../src/features/admin/importFlow" as string);

type Answer = Record<string, unknown>;
const answer = (values: Answer): Answer => ({ importedCount: 0, skippedCount: 0, errors: [], questions: [], ...values });
const changes = [{ row: 2, what: "Q", fields: [{ field: "Correct answer", from: "2", to: "1" }] }];
const listed = answer({ preview: true, planned: "one", changes });

/** An API that gives these answers in turn, and what it was sent. */
function api(...answers: Answer[]) {
  const asked: unknown[] = [];
  return { asked, send: async (csv: string, options = {}) => (asked.push({ csv, ...options }), answers.shift()!) };
}

describe("sending a sheet", () => {
  // X204, R3-2: april-6.csv was put in the box while april-5.csv waited for its list.
  test("a sheet put in meanwhile stays in the box after the list is saved", async () => {
    const first = await sendSheet(api(listed).send, { csv: "april-5", keepDrafts: true }, null);
    assert.ok("pending" in first);
    const { asked, send } = api(answer({ preview: false, importedCount: 1 }));
    const second = await sendSheet(send, { csv: "april-6", keepDrafts: false }, first.pending);
    assert.ok("result" in second);
    assert.deepEqual(asked, [{ csv: "april-5", keepDrafts: true, seen: "one" }]);
    assert.equal(boxAfter("april-6", second.csv), "april-6");
    assert.equal(boxAfter("april-5", second.csv), "");
  });

  test("a sheet of new questions only goes straight on", async () => {
    const { asked, send } = api(answer({ preview: true, planned: "one" }), answer({ preview: false, importedCount: 3 }));
    const sent = await sendSheet(send, { csv: "a", keepDrafts: true }, null);
    assert.ok("result" in sent && sent.result.importedCount === 3);
    assert.equal(asked.length, 2);
  });

  // R3-7
  test("a bank that changed after the list was made brings a new list", async () => {
    const pending = { csv: "a", keepDrafts: true, preview: listed };
    const sent = await sendSheet(api(answer({ preview: true, planned: "two", changes })).send, { csv: "a", keepDrafts: true }, pending);
    assert.ok("pending" in sent && sent.pending.preview.planned === "two");
  });

  // S2-8
  test("so does one where the changed question was deleted and would be added again", async () => {
    const pending = { csv: "a", keepDrafts: true, preview: listed };
    const again = answer({ preview: true, planned: "two", changes: [], importedCount: 1 });
    const sent = await sendSheet(api(again).send, { csv: "a", keepDrafts: true }, pending);
    assert.ok("pending" in sent && sent.pending.preview.importedCount === 1);
  });
});
