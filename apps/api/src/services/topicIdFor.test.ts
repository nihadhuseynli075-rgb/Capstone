import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { subjects, topicIdFor } from "@grade9/shared";

// The admin form's topic box (apps/web/src/components/QuestionForm.tsx) turns
// what was typed into a topic id with this. It is in the shared package, which
// has no test runner of its own, so it is tested here with the rest.

const math = subjects.find((subject) => subject.id === "math")!.topics;

describe("topicIdFor", () => {
  test("a known topic's name is that topic, not a near-duplicate of it", () => {
    assert.equal(topicIdFor("Functions and Graphs", math), "functions");
    assert.equal(topicIdFor("Probability and Statistics", math), "probability");
  });

  test("however the name is cased or spaced", () => {
    assert.equal(topicIdFor("functions and graphs", math), "functions");
    assert.equal(topicIdFor("  Functions   And  Graphs ", math), "functions");
    assert.equal(topicIdFor("functions-and-graphs", math), "functions");
  });

  test("a known id stays itself, in any case", () => {
    assert.equal(topicIdFor("algebra", math), "algebra");
    assert.equal(topicIdFor("Algebra", math), "algebra");
    assert.equal(topicIdFor("functions", math), "functions");
  });

  test("a topic that is not known becomes a new id, written the way ids are", () => {
    assert.equal(topicIdFor("Number Theory", math), "number-theory");
    assert.equal(topicIdFor("coordinate-geometry", math), "coordinate-geometry");
  });

  // Questions are already saved under these ids, so the way they are written
  // must not change, whatever the names they are shown by.
  test("a topic typed in any alphabet, or with an apostrophe, keeps the id it always had", () => {
    assert.equal(topicIdFor("Üçbucaqlar", math), "üçbucaqlar");
    assert.equal(topicIdFor("Тригонометрия", math), "тригонометрия");
    assert.equal(topicIdFor("pupil's book", math), "pupil's-book");
    assert.equal(topicIdFor("İkinci dərəcə", math), "i\u0307kinci-dərəcə");
  });

  test("a typed topic is found again by the name it is shown by", () => {
    const typed = [{ id: "həndəsə", name: "Həndəsə" }, { id: "pupil's-book", name: "Pupil's Book" }];
    assert.equal(topicIdFor("HƏNDƏSƏ", typed), "həndəsə");
    assert.equal(topicIdFor("Pupil's Book", typed), "pupil's-book");
  });

  // X109: "Грамматика" typed in the form became a second topic called Грамматика.
  test("the names the site shows in Russian and Azerbaijani are the topics they name", () => {
    const dictionary = readFileSync(new URL("../../../web/src/lib/i18n.tsx", import.meta.url), "utf8");
    const shown = new Map<string, string[]>();
    for (const [, id, name] of dictionary.matchAll(/^\s*"topic\.([a-z-]+)": "([^"]+)"/gm)) {
      shown.set(id, [...(shown.get(id) ?? []), name]);
    }
    let checked = 0;
    for (const subject of subjects) {
      for (const topic of subject.topics) {
        for (const name of shown.get(topic.id) ?? []) {
          for (const typed of [name, name.toLowerCase(), `  ${name} `]) assert.equal(topicIdFor(typed, subject.topics), topic.id, typed);
          checked += 1;
        }
      }
    }
    assert.equal(checked, 78);
  });

  test("a known topic's other name typed on an English keyboard, or saved as an id before, is that topic", () => {
    assert.equal(topicIdFor("hendese", math), "geometry");
    assert.equal(topicIdFor("funksiyalar-və-qrafiklər", math), "functions");
  });

  test("only the subject's own topics count", () => {
    const english = subjects.find((subject) => subject.id === "english")!.topics;
    // "Functions and Graphs" is a maths topic; in English it is a new one.
    assert.equal(topicIdFor("Functions and Graphs", english), "functions-and-graphs");
    assert.equal(topicIdFor("Reading Comprehension", english), "reading");
    assert.equal(topicIdFor("Алгебра", english), "алгебра");
  });
});
