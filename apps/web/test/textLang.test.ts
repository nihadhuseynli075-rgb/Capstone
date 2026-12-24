import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Language } from "../src/lib/i18n";
import { lettersLang, questionLang } from "../src/lib/textLang";

describe("the language a text is marked with, for a screen reader (R1223-Nihad-C13)", () => {
  const all = (expected: string | undefined, sites: Language[], texts: string[]) => {
    for (const site of sites) for (const text of texts) assert.equal(lettersLang(text, site), expected, `${site}: ${text}`);
  };

  test("is read from its letters", () => {
    all("ru", ["en", "ru", "az"], ["Решите уравнение 2x + 6 = 14.", "sin x равен 1/2", "5 см"]);
    all("az", ["en", "ru", "az"], ["Tənliyi həll edin: 2x = 4", "20%-i neçədir? Tapın", "İki"]);
    all("en", ["en", "ru", "az"], ["Find x if 2x = 4.", "The sum of the angles is 180°"]);
    all("en", ["en", "ru"], ["Monday", "no solution"]);
  });

  test("is left open when the letters do not say it", () => {
    all(undefined, ["en", "ru", "az"], ["", "x² + 3x = 5", "(−3; 0)", "sin x + log y", "5 cm", "ABC", "12 min", "üçün", "Слово house"]);
    // "Hesabla" has none of the letters that show Azerbaijani.
    all(undefined, ["az"], ["Hesabla: 5 + 3", "Monday"]);
  });

  test("is the subject's in a language test, whatever the letters", () => {
    assert.equal(questionLang("english", "5", "az"), "en");
    assert.equal(questionLang("russian", "house", "en"), "ru");
    assert.equal(questionLang("math", "Найдите x", "en"), "ru");
    assert.equal(questionLang("math", "x = 3", "ru"), undefined);
  });
});
