import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { importQuestionsFromCsv } from "../../api/src/services/questionImport";
import { isTemplateExample } from "../../api/src/services/templateExamples";
import { templateCsv, templateExampleQuestions, templateFileName } from "../src/lib/importTemplate";

const subjects = ["math", "english", "russian", "azerbaijani"] as const;

/** The template is written here and read by the API's import, so it is tested against that. */
describe("the import template", () => {
  for (const id of subjects) {
    test(`${id}: every example row is known to the import and left out`, () => {
      const examples = templateExampleQuestions(id);
      assert.ok(examples.length > 0);
      assert.ok(examples.every((question) => isTemplateExample(question, "Template example")));
      for (const separator of [",", ";"] as const) {
        const result = importQuestionsFromCsv(templateCsv(id, separator), { keepDrafts: true });
        assert.equal(result.exampleRows.length, examples.length, separator);
        assert.deepEqual([result.drafts.length, result.errors.length, result.passages.length], [0, 0, 0], separator);
      }
    });

    test(`${id}: with commas or semicolons, the same questions are read`, () => {
      const read = (separator: "," | ";") =>
        importQuestionsFromCsv(templateCsv(id, separator).replaceAll("Template example", "My own"), { keepDrafts: true }).drafts;
      assert.equal(read(",").length, templateExampleQuestions(id).length);
      assert.deepEqual(read(";"), read(","));
    });
  }

  test("a written question can be told from a short answer", () => {
    const [header] = templateCsv("english").split("\r\n");
    const row = header.split(",").map((name) => ({ Subject: "English", Topic: "writing", Type: "open-ended", "Question (English)": "Write.", "Correct Answer": "Names the day and the place." })[name.replace("\uFEFF", "")] ?? "");
    const { drafts, rows } = importQuestionsFromCsv([header, row.join(",")].join("\n"));
    assert.deepEqual([drafts[0].type, drafts[0].correctAnswer, rows[0].status], ["open-ended", "Names the day and the place.", "ready"]);
  });

  test("the two files have names of their own", () => {
    assert.notEqual(templateFileName("math", ";"), templateFileName("math"));
  });
});
