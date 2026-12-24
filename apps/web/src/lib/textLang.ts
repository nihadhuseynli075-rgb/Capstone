import type { Language } from "./i18n";

/**
 * The language a question of this subject is written in, for `lang`: a screen
 * reader read Russian and English questions in the voice of the site language.
 * Undefined for maths, which is served in more than one and does not say which.
 */
export function subjectLang(subjectId: string | undefined): string | undefined {
  if (subjectId === "english") return "en";
  if (subjectId === "russian") return "ru";
  return subjectId === "azerbaijani" ? "az" : undefined;
}

/** The language of a question's own text: its subject's, or in maths what its letters say. */
export function questionLang(subjectId: string | undefined, text: string, site: Language): string | undefined {
  return subjectLang(subjectId) ?? lettersLang(text, site);
}

/** Words of a formula: functions, and "min", which is a unit too. */
const FORMULA_WORD = /^(?:(?:arc)?(?:sin|cos|tan|ctg|cot)|log|lim|min|max)$/;
const ENGLISH_WORD = /^(?:the|of|is|are|and|what|which|how|find|with|from|that|this|for)$/i;

/**
 * The language a text's letters show, for `lang`, or undefined when they leave
 * it open: a formula, a mix of two alphabets, or Latin letters that may be
 * Azerbaijani. No mark reads better than a wrong one.
 */
export function lettersLang(text: string, site: Language): string | undefined {
  const words = (text.match(/(?<![\p{L}\\])\p{L}\p{Ll}*(?!\p{L})/gu) ?? []).filter((word) => !FORMULA_WORD.test(word));
  const latin = words.some((word) => /^[A-Za-z][a-z]{2,}$/.test(word));
  const english = words.some((word) => ENGLISH_WORD.test(word));
  const azerbaijani = /[əğışƏĞİŞ]/.test(text);
  if (/\p{Script=Cyrillic}/u.test(text)) return latin || azerbaijani ? undefined : "ru";
  if (azerbaijani) return english ? undefined : "az";
  // "üçün" and "ölçü" have none of the letters above.
  if (!latin || /[çöüÇÖÜ]/.test(text)) return undefined;
  return english || site !== "az" ? "en" : undefined;
}
