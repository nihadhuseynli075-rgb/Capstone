import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createReport, forgetReporter, listReports, type NewReport } from "./reportRepository";

function report(changes: Partial<NewReport>): NewReport {
  return {
    reporterKey: "guest-1",
    reporterId: null,
    attemptId: null,
    position: 0,
    questionId: null,
    studentTestId: null,
    subjectId: "math",
    prompt: "2 + 2",
    options: [],
    correctAnswer: "4",
    imageUrl: null,
    reason: "other",
    details: "My own words",
    ...changes
  };
}

describe("forgetReporter", () => {
  test("takes the account out of its reports, also one sent as a guest, and leaves the others", async () => {
    await createReport(report({ reporterKey: "account-1", reporterId: "account-1", attemptId: "a1" }));
    await createReport(report({ reporterKey: "guest-1", attemptId: "a2" }));
    await createReport(report({ reporterKey: "account-2", reporterId: "account-2", attemptId: "a3" }));

    await forgetReporter("account-1", ["a1", "a2"]);

    const byAttempt = new Map((await listReports("all")).map((item) => [item.attemptId, item]));
    for (const id of ["a1", "a2"]) {
      const cleared = byAttempt.get(id);
      assert.deepEqual([cleared?.reporterKey, cleared?.reporterId, cleared?.details], ["deleted", null, ""]);
      assert.equal(cleared?.prompt, "2 + 2");
    }
    assert.equal(byAttempt.get("a3")?.reporterKey, "account-2");
    assert.equal(byAttempt.get("a3")?.details, "My own words");
  });
});
