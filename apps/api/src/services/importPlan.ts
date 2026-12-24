import type {
  BankQuestion,
  Passage,
  PassageDraft,
  QuestionDraft,
  QuestionStatus,
  QuestionTranslation,
  QuestionTranslations,
  QuestionType
} from "@grade9/shared";
import { decodeAnswerSet, encodeAnswerSet, hasOptions, readableAnswer, siteLanguages, topicName } from "@grade9/shared";
import {
  excelProblem,
  excelTurned,
  givesAnswer,
  lookAlike,
  needsPicture,
  noOptionsYet,
  parseSheetDate,
  questionKey,
  readAnswer,
  squeezed,
  titleSlug,
  type ImportedPassage,
  type ImportedRow,
  type ImportResult,
  type ImportRowError,
  type Paper
} from "./questionImport";
import { languageNames, translationProblems } from "./questionTranslations";

/**
 * What an import does to the bank, decided before anything is saved.
 *
 * A sheet sent again used to replace the whole question with its row, blank
 * cells included, so the picture, the translations and the explanation an
 * admin had added by hand were gone. Here a row is joined with the question it
 * is about first: only the cells that are filled in change it, whether it is
 * ready is worked out from the two together, and every change is listed, so
 * the page can show them and ask before it saves.
 */

/** A question in the bank with the sheet key it is kept under. */
export type ImportBankQuestion = BankQuestion & { externalRef: string | null };

/** One value an import would change, in words. */
export interface FieldChange {
  field: string;
  from: string;
  to: string;
}

/** The parts of a question an update can write (see saveImportedQuestions). */
export type SavedField = keyof QuestionDraft | "status" | "subtopic" | "externalRef";

/** A question ready to be saved: the draft, how finished it is, and its sheet key. */
export interface PlannedQuestion {
  row: number;
  draft: QuestionDraft;
  status: QuestionStatus;
  subtopic: string | null;
  externalRef: string | null;
  /** Why the question is a draft, in plain English, or null when it is ready. */
  reason: string | null;
  /** The question in the bank this row is, or null for a new one. */
  existingId: string | null;
  /** What differs from the question in the bank: all an update writes. */
  changed: SavedField[];
  /** The same for the admin to read, without what does not show (the key, the place in a passage). */
  changes: FieldChange[];
}

/** A passage ready to be saved. */
export interface PlannedPassage {
  row: number;
  externalRef: string;
  draft: PassageDraft;
  existing: Passage | null;
  changes: FieldChange[];
}

/** A remark about a row that is imported or left out as it should be. */
export type ImportNote = ImportRowError;

const tidy = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

// ---------------------------------------------------------------------------
// Which paper
// ---------------------------------------------------------------------------

function sectorName(value: string): string {
  if (/^\s*(ru|ру)/i.test(value)) return "ru";
  if (/^\s*(az|аз)/i.test(value)) return "az";
  return lookAlike(value);
}

/** The paper a source names: "DİM 05.04.2026, AZ sector, Variant C", with or without a question number. */
function paperOf(source: string | null): Paper {
  const paper: Paper = { date: "", sector: "", variant: "" };
  for (const part of (source ?? "").split(",").map((item) => item.trim())) {
    const date = parseSheetDate(part.replace(/^d[iİ]m\s+/i, ""));
    const sector = /^(.+) sector$/i.exec(part);
    const variant = /^variant (.+)$/i.exec(part);
    if (date) paper.date = date.iso;
    if (sector) paper.sector = sector[1];
    if (variant) paper.variant = variant[1];
  }
  return paper;
}

/** Whether the two are certainly not one paper: something both of them say is different. */
function differentPapers(a: Paper, b: Paper): boolean {
  const differ = (x: string, y: string) => x.length > 0 && y.length > 0 && x !== y;
  return (
    differ(a.date, b.date) ||
    differ(lookAlike(a.variant), lookAlike(b.variant)) ||
    differ(sectorName(a.sector), sectorName(b.sector))
  );
}

/**
 * Whether a passage in the bank belongs to another paper or subject than the
 * row that names it. A Passage ID such as "05-P1" is only the sheet's own, and
 * the next paper's sheet can use it again.
 */
export function anotherPapersPassage(
  passage: { subjectId?: string; source?: string | null },
  subjectId: string,
  paper: Paper
): boolean {
  return (
    (passage.subjectId !== undefined && passage.subjectId !== subjectId) ||
    differentPapers(paperOf(passage.source ?? null), paper)
  );
}

/** Whether a passage in the bank is the one a row knows by this title, with its paper's sector or variant written another way. */
export function isTitledPassage(
  passage: { subjectId: string; title: string; source: string | null },
  ref: string,
  subjectId: string,
  paper: Paper
): boolean {
  const own = paperOf(passage.source);
  return (
    passage.subjectId === subjectId &&
    titleSlug(passage.title) === ref.slice(ref.indexOf(":") + 1) &&
    own.date.length > 0 &&
    own.date === paper.date &&
    sectorName(own.sector) === sectorName(paper.sector) &&
    lookAlike(own.variant) === lookAlike(paper.variant)
  );
}

// ---------------------------------------------------------------------------
// Changes, in words
// ---------------------------------------------------------------------------

const SHOWN = 160;

/** The two values, cut so that the first difference between them is still there. */
function change(field: string, from: string, to: string): FieldChange {
  let same = 0;
  while (same < from.length && same < to.length && from[same] === to[same]) same += 1;
  const start = Math.max(from.length, to.length) > SHOWN ? Math.max(0, same - 40) : 0;
  const cut = (text: string) =>
    text.trim().length === 0
      ? "(empty)"
      : `${start > 0 ? "…" : ""}${text.slice(start, start + SHOWN)}${text.length > start + SHOWN ? "…" : ""}`;
  return { field, from: cut(from), to: cut(to) };
}

const kindLabels: Record<QuestionType, string> = {
  "multiple-choice": "multiple choice",
  "multiple-select": "several right answers",
  "short-answer": "short answer",
  "open-ended": "written answer"
};

const statusLabels: Record<QuestionStatus, string> = {
  ready: "ready, in tests",
  draft: "draft, out of tests",
  "image-pending": "needs its picture, out of tests"
};

const optionsText = (options: readonly string[]) =>
  options.map((option, index) => `${String.fromCharCode(65 + index)}) ${option}`).join("  ");

const translationText = (translation: QuestionTranslation | undefined) =>
  translation === undefined
    ? ""
    : [translation.prompt, optionsText(translation.options ?? []), translation.correctAnswer ?? "", translation.explanation ?? ""]
        .filter((part) => part.length > 0)
        .join(" / ");

function compare(
  bank: ImportBankQuestion,
  next: Pick<PlannedQuestion, "draft" | "status" | "subtopic" | "externalRef">,
  passages: ReadonlyMap<string, { id: string; title?: string }>
): { changed: SavedField[]; changes: FieldChange[] } {
  const changed: SavedField[] = [];
  const changes: FieldChange[] = [];
  const { draft } = next;
  const note = (key: SavedField, field: string, from: string, to: string) => {
    if (from === to) return;
    changed.push(key);
    changes.push(change(field, from, to));
  };
  const titleOf = (id: string | null) =>
    id === null ? "" : ([...passages.values()].find((passage) => passage.id === id)?.title ?? "another text");

  note("prompt", "Question", bank.prompt, draft.prompt);
  note("topicId", "Topic", topicName(bank.subjectId, bank.topicId), topicName(draft.subjectId, draft.topicId));
  note("type", "Type", kindLabels[bank.type], kindLabels[draft.type]);
  if (!sameList(bank.options, draft.options)) {
    changed.push("options");
    changes.push(change("Options", optionsText(bank.options), optionsText(draft.options)));
  }
  if (bank.correctAnswer !== draft.correctAnswer) {
    changed.push("correctAnswer");
    changes.push(
      change("Correct answer", readableAnswer(bank.type, bank.correctAnswer), readableAnswer(draft.type, draft.correctAnswer))
    );
  }
  note("marks", "Marks", String(bank.marks), String(draft.marks));
  note("difficulty", "Difficulty", bank.difficulty, draft.difficulty);
  note("explanation", "Explanation", bank.explanation, draft.explanation);
  note("imageUrl", "Picture", bank.imageUrl ?? "", draft.imageUrl ?? "");
  note("paperYear", "Year", String(bank.paperYear ?? ""), String(draft.paperYear ?? ""));
  note("source", "Source", bank.source ?? "", draft.source ?? "");
  note("subtopic", "Subtopic", bank.subtopic ?? "", next.subtopic ?? "");
  for (const language of siteLanguages) {
    const from = translationText(bank.translations[language]);
    const to = translationText(draft.translations[language]);
    if (from === to) continue;
    if (!changed.includes("translations")) changed.push("translations");
    changes.push(change(`${languageNames[language]} translation`, from, to));
  }
  if (bank.passageId !== draft.passageId) {
    changed.push("passageId");
    changes.push(change("Reading text", titleOf(bank.passageId), titleOf(draft.passageId)));
  }
  if (bank.passageOrder !== draft.passageOrder) changed.push("passageOrder");
  note("status", "Status", statusLabels[bank.status], statusLabels[next.status]);
  if (bank.externalRef !== next.externalRef) changed.push("externalRef");
  return { changed, changes };
}

// ---------------------------------------------------------------------------
// One row joined with the question it is about
// ---------------------------------------------------------------------------

/**
 * The translations after an update: the sheet's where it has them, the saved
 * ones for the rest. Options are read by position, so saved ones follow the
 * question's when those only changed places, and are left out when there are
 * now more or fewer of them. A translated short answer goes with the answer it
 * translated: kept beside a corrected one, it would mark right answers wrong.
 */
function joinTranslations(
  sheet: QuestionTranslations,
  bank: ImportBankQuestion,
  next: Pick<QuestionDraft, "prompt" | "type" | "options" | "correctAnswer">,
  note: (message: string) => void
): QuestionTranslations {
  const joined: QuestionTranslations = {};

  for (const language of siteLanguages) {
    const fresh = sheet[language];
    const saved = bank.translations[language];
    const prompt = fresh?.prompt ?? saved?.prompt;
    if (prompt === undefined) continue;
    const name = languageNames[language];
    if (!fresh && numbersIn(prompt) !== numbersIn(next.prompt) && numbersIn(bank.prompt) !== numbersIn(next.prompt)) {
      note(`its ${name} text has the numbers of the old question and was taken off: add it again in the admin form`);
      continue;
    }
    const translation: QuestionTranslation = { prompt };

    if (hasOptions(next.type)) {
      const savedOptions = saved?.options ?? [];
      if (fresh?.options) {
        translation.options = fresh.options;
      } else if (savedOptions.length > 0) {
        const places = next.options.map((option) => bank.options.indexOf(option));
        if (savedOptions.length !== next.options.length || bank.options.length !== next.options.length) {
          note(`its ${name} options no longer fit the question's and were taken off: add them again in the admin form`);
        } else if (!places.includes(-1)) {
          translation.options = places.map((place) => savedOptions[place]);
        } else {
          translation.options = savedOptions;
          note(`its ${name} options were kept: check that they still say the same as the new ones`);
        }
      }
    } else if (next.type === "short-answer") {
      if (fresh?.correctAnswer) {
        translation.correctAnswer = fresh.correctAnswer;
      } else if (saved?.correctAnswer) {
        if (bank.correctAnswer === next.correctAnswer) translation.correctAnswer = saved.correctAnswer;
        else note(`its ${name} answer "${saved.correctAnswer}" was for the old answer and was taken off`);
      }
    }

    const explanation = fresh?.explanation ?? saved?.explanation;
    if (explanation) translation.explanation = explanation;
    if (!fresh && tidy(bank.prompt) !== tidy(next.prompt)) {
      note(`its ${name} text was kept: check that it still says the same as the new question`);
    }
    joined[language] = translation;
  }

  return joined;
}

interface PassageLink {
  passageId: string | null;
  passageOrder: number | null;
  reason: string | null;
}

/** The row's cells over the question in the bank: a blank cell leaves what is there. */
function joinWithBank(
  sheet: QuestionDraft,
  info: ImportedRow,
  bank: ImportBankQuestion,
  link: PassageLink,
  note: (message: string) => void
): { draft: QuestionDraft; status: QuestionStatus; subtopic: string | null; reasons: string[] } | { error: string } {
  const { cells } = info;
  const reasons: string[] = [];
  const isMath = sheet.subjectId === "math";

  // A question saved before the import knew better: a short answer that is
  // only the letter of a lost option, or a marking guide. One that is ready
  // or only waits for its picture may be what an admin chose in the form, so
  // that is only pointed out.
  const readsMisread =
    bank.type === "short-answer" && !cells.typeGiven && sheet.type !== "short-answer" && cells.options.length < 2 &&
    bank.correctAnswer.trim() === cells.rawAnswer;
  const wasMisread = readsMisread && bank.status === "draft";
  if (readsMisread && !wasMisread) {
    note(
      sheet.type === "open-ended"
        ? "its answer reads like a marking guide, but it is a short answer in the bank: check the kind"
        : "its answer is only an option's letter, but it is a short answer in the bank: check the kind"
    );
  }

  let useSheetOptions = cells.options.length >= 2;
  const turned = isMath && useSheetOptions ? excelTurned(cells.options) : null;
  if (turned !== null && !sameList(cells.options, bank.options)) {
    if (bank.options.length >= 2 && excelTurned(bank.options) === null) {
      useSheetOptions = false;
      note(`the options in the sheet were not used: ${excelProblem(turned).reason}`);
    } else {
      reasons.push(excelProblem(turned).reason);
    }
  } else if (turned !== null && bank.status !== "ready") {
    reasons.push(excelProblem(turned).reason);
  }

  let type: QuestionType;
  if (cells.typeGiven || wasMisread) type = sheet.type;
  else if (cells.options.length >= 2) type = hasOptions(bank.type) ? bank.type : "multiple-choice";
  else type = bank.type;

  const options = !hasOptions(type) ? [] : useSheetOptions ? cells.options : bank.options.length > 0 ? bank.options : cells.options;
  const optionCells = useSheetOptions ? cells.optionCells : options;

  // The saved answer, as long as it still is one for this question.
  let savedAnswer: string | null = null;
  if (bank.correctAnswer.trim().length > 0) {
    if (type === "multiple-select") {
      const chosen = bank.type === "multiple-select" ? decodeAnswerSet(bank.correctAnswer) : [bank.correctAnswer];
      if (chosen.length > 0 && chosen.every((option) => options.includes(option))) savedAnswer = encodeAnswerSet(options, chosen);
    } else if (type === "multiple-choice") {
      if (options.includes(bank.correctAnswer)) savedAnswer = bank.correctAnswer;
    } else if (!hasOptions(bank.type)) {
      savedAnswer = bank.correctAnswer;
    }
  }

  let correctAnswer = "";
  let answered = false;
  if (hasOptions(type) && options.length < 2) {
    reasons.push(noOptionsYet(type).reason);
  } else {
    const read = readAnswer(cells.rawAnswer, { subjectId: sheet.subjectId, type, options, optionCells });
    if ("answer" in read) {
      correctAnswer = read.answer;
      answered = true;
    } else if (savedAnswer !== null) {
      correctAnswer = savedAnswer;
      answered = true;
      if (givesAnswer(cells.rawAnswer, type) && cells.rawAnswer !== savedAnswer) {
        note(`the saved answer was kept, because the one in the sheet could not be used: ${read.reason}`);
      }
    } else {
      reasons.push(read.reason);
    }
  }
  if (cells.guess !== null && (wasMisread || (bank.status !== "ready" && type === sheet.type))) reasons.push(cells.guess.reason);
  if (link.reason !== null) reasons.push(link.reason);

  const imageUrl = sheet.imageUrl ?? bank.imageUrl;
  const pictureMissing = !imageUrl && (cells.pictureNote !== null || bank.status === "image-pending");
  if (pictureMissing) reasons.push(needsPicture(cells.pictureNote));

  // Complete, and still a draft: a reading question whose text was not in the
  // bank is saved that way. A sheet without the text must not finish it.
  if (
    reasons.length === 0 && answered && bank.status === "draft" && savedAnswer !== null &&
    sheet.topicId === "reading" && link.passageId === null
  ) {
    reasons.push("it was saved as a draft before and this sheet gives no reading text; if it needs none, save it in the admin form");
  }

  const carried = [
    imageUrl && sheet.imageUrl === null ? "picture" : "",
    bank.explanation && !cells.filled.has("explanation") ? "explanation" : ""
  ].filter((part) => part.length > 0);
  if (carried.length > 0 && tidy(bank.prompt) !== tidy(sheet.prompt)) {
    note(`its ${carried.join(" and ")} stayed: check that this still fits the new text`);
  }

  const kept = <T>(cell: "difficulty" | "marks" | "explanation" | "paperYear" | "source", mine: T, theirs: T) =>
    cells.filled.has(cell) ? mine : theirs;
  const next = { prompt: sheet.prompt, type, options, correctAnswer };
  const draft: QuestionDraft = {
    subjectId: sheet.subjectId,
    topicId: sheet.topicId,
    ...next,
    difficulty: kept("difficulty", sheet.difficulty, bank.difficulty),
    marks: kept("marks", sheet.marks, bank.marks),
    explanation: kept("explanation", sheet.explanation, bank.explanation),
    imageUrl,
    paperYear: kept("paperYear", sheet.paperYear, bank.paperYear),
    source: kept("source", sheet.source, bank.source),
    translations: joinTranslations(sheet.translations, bank, next, note),
    passageId: link.passageId,
    passageOrder: link.passageOrder
  };

  if (reasons.length === 0) {
    const problem = translationProblems(draft)[0];
    if (problem) return { error: `${problem.message} The question in the bank was not changed.` };
  }

  return {
    draft,
    status: pictureMissing ? "image-pending" : reasons.length > 0 ? "draft" : "ready",
    subtopic: cells.filled.has("subtopic") ? info.subtopic : bank.subtopic,
    reasons
  };
}

// ---------------------------------------------------------------------------
// The whole sheet
// ---------------------------------------------------------------------------

/** Worked out once for each question: a sheet is compared with the whole bank row by row. */
function remembered<K extends object, V>(work: (key: K) => V): (key: K) => V {
  const known = new WeakMap<K, V>();
  return (key) => {
    if (!known.has(key)) known.set(key, work(key));
    return known.get(key) as V;
  };
}

const textKey = remembered((question: Pick<QuestionDraft, "prompt" | "options">) =>
  JSON.stringify([tidy(question.prompt), question.options.map(tidy)])
);

/** The same text and options. Without options the text alone can be as short as "Find x", so the answer has to match. */
const sameQuestion = (question: ImportBankQuestion, draft: QuestionDraft) =>
  question.subjectId === draft.subjectId &&
  textKey(question) === textKey(draft) &&
  (draft.options.length >= 2 || tidy(question.correctAnswer) === tidy(draft.correctAnswer));

/** The paper and number a question in the bank is from, by its source and else by its key. */
const placeOf = remembered((question: ImportBankQuestion): Paper & { number: number | null } => {
  const paper = paperOf(question.source);
  const key = /^dim-(\d{4}-\d\d-\d\d)-(.+)-([^-]+):q(\d+)$/.exec(question.externalRef ?? "");
  const written = /, Q(\d+)$/.exec(question.source ?? "");
  const number = key?.[4] ?? written?.[1];
  return {
    date: paper.date || (key?.[1] ?? ""),
    sector: paper.sector || (key && key[2] !== "variant" ? key[2] : ""),
    variant: paper.variant || (key?.[3] ?? ""),
    number: number === undefined ? null : Number(number)
  };
});

/** Whether a question in the bank is from the paper a row names, however its sector and variant are written. */
function isFromPaper(question: ImportBankQuestion, paper: Paper): boolean {
  const place = placeOf(question);
  return place.date === paper.date && place.variant.length > 0 && !differentPapers(place, paper);
}

/** Words that nearly every question has, and that say nothing about which one it is. */
const commonWords = new Set(
  ("a an the of in on at to is are was were be has have had do does did how many much what which who when where and or for with from by it its " +
    "и в на с у к о из по от за не что как это какой какая какое какие сколько чему равно равен равна " +
    "və bu bir nə neçə hansı ilə üçün olan").split(" ")
);

/** The words and numbers of a question, and those of them that tell it from others. */
const wordsOf = remembered(({ prompt }: Pick<QuestionDraft, "prompt">) => {
  const all: string[] = tidy(prompt).match(/\p{L}+|\d+/gu) ?? [];
  return { all, telling: all.filter((word) => !commonWords.has(word)) };
});

/** The numbers in a text, in one string: two equations can be the same but for these. */
const numbersIn = (text: string) => (text.match(/\d+/g) ?? []).sort().join(" ");

/** How much of two lists of words is the same, from 0 to 1. */
function shareOf(before: readonly string[], after: readonly string[]): number {
  if (before.length === 0 || after.length === 0) return 1;
  const left = [...before];
  const shared = after.filter((word) => {
    const at = left.indexOf(word);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  }).length;
  return (2 * shared) / (before.length + after.length);
}

/** How much two questions say the same: "How many sides ...?" and "How many days ...?" are not alike for their first words. */
function likeness(one: Pick<QuestionDraft, "prompt">, other: Pick<QuestionDraft, "prompt">): number {
  const [before, after] = [wordsOf(one), wordsOf(other)];
  return Math.min(shareOf(before.all, after.all), shareOf(before.telling, after.telling));
}

/** An option that any question can have: a number, a letter, True or False. */
const plainOption = /^(?:[^\p{L}]*|\p{L}|true|false|yes|no|да|нет|верно|неверно|hə|bəli|xeyr|yox|doğru|yanlış)$/u;

/**
 * Whether the row under a question's number is about something else entirely:
 * not half of its words are the same, or hardly any when it has the same
 * options and those are more than "1" to "5". Another equation in the same
 * sentence is one too: it has other numbers and another answer.
 */
function isAnotherQuestion(bank: ImportBankQuestion, draft: QuestionDraft): boolean {
  const answers = [bank.correctAnswer, draft.correctAnswer].map(tidy);
  if (numbersIn(bank.prompt) !== numbersIn(draft.prompt) && !answers.includes("") && answers[0] !== answers[1]) return true;
  const sorted = (options: readonly string[]) => options.map(tidy).sort();
  const sameOptions =
    bank.options.some((option) => !plainOption.test(tidy(option))) && sameList(sorted(bank.options), sorted(draft.options));
  return likeness(bank, draft) < (sameOptions ? 0.25 : 0.5);
}

/** A question in the bank without what was added for the one it no longer is, so that none of it is put on the new one. */
const withoutItsParts = (bank: ImportBankQuestion, sheet: QuestionDraft): ImportBankQuestion => ({
  ...bank,
  type: sheet.type,
  options: [],
  correctAnswer: "",
  difficulty: sheet.difficulty,
  marks: sheet.marks,
  explanation: "",
  imageUrl: null,
  subtopic: null,
  translations: {},
  passageId: null,
  passageOrder: null,
  // As a new row, so that what is only guessed still has to be confirmed.
  status: "draft"
});

function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/** A row that names its paper and number, to be matched with a question in the bank. */
interface WantedRow {
  index: number;
  draft: QuestionDraft;
  info: ImportedRow;
  ref: string;
}

/**
 * Finds the question in the bank each row of a sheet is, or null for a new
 * one, with a remark where that is not certain.
 *
 * The key alone is not trusted: when a forgotten question is put in, every one
 * after it moves up a number, and its picture, explanation and translations
 * have to move with it. So the questions of the row's own paper are looked
 * through by what they say first (see matchPaper), and what is under the row's
 * key is taken only when no row is that question. A question from another
 * paper is never taken: two papers can ask the same thing.
 */
function matchRows(
  bank: readonly ImportBankQuestion[],
  { drafts, rows }: Pick<ImportResult, "drafts" | "rows">
): { matches: Array<ImportBankQuestion | null>; remarks: Map<number, string> } {
  const byRef = new Map(bank.flatMap((question) => (question.externalRef === null ? [] : [[question.externalRef, question] as const])));
  const matches: Array<ImportBankQuestion | null> = drafts.map(() => null);
  const remarks = new Map<number, string>();
  const claimed = new Set<string>();
  const seen = new Set<string>();
  const wanted = drafts.flatMap((draft, index): WantedRow[] => {
    const info = rows[index];
    if (info.externalRef === null || seen.has(info.externalRef)) return [];
    seen.add(info.externalRef);
    return [{ index, draft, info, ref: info.externalRef }];
  });
  const take = (row: WantedRow, question: ImportBankQuestion) => {
    claimed.add(question.id);
    matches[row.index] = question;
  };

  const byDate = groupBy(bank, (question) => placeOf(question).date);
  const papers = groupBy(wanted, ({ draft, info: { paper } }) =>
    JSON.stringify([draft.subjectId, paper.date, sectorName(paper.sector), lookAlike(paper.variant)])
  );
  for (const paperRows of papers.values()) {
    const { draft, info } = paperRows[0];
    const questions = new Set((byDate.get(info.paper.date) ?? []).filter((question) => isFromPaper(question, info.paper)));
    for (const { ref } of paperRows) {
      const keyed = byRef.get(ref);
      if (keyed) questions.add(keyed);
    }
    const free = [...questions].filter((question) => question.subjectId === draft.subjectId && !claimed.has(question.id));
    matchPaper(paperRows, free, take, (row, remark) => remarks.set(row.index, remark));
  }

  for (const row of wanted) {
    const keyed = byRef.get(row.ref);
    if (matches[row.index] === null && keyed && !claimed.has(keyed.id)) take(row, keyed);
  }

  // Questions without a key, or with one from the seed files or an earlier import.
  const withoutKey = bank.filter((question) => question.externalRef === null);
  const bySource = groupBy(withoutKey, (question) => question.source);
  const byText = groupBy(withoutKey, textKey);
  for (const row of wanted) {
    if (matches[row.index] !== null) continue;
    const { draft, info } = row;
    const usable = (question: ImportBankQuestion) => question.subjectId === draft.subjectId && !claimed.has(question.id);
    const earlier = info.earlierRefs.flatMap((ref) => byRef.get(ref) ?? []).filter(usable);
    const samePaperKnown = (question: ImportBankQuestion) => {
      const paper = paperOf(question.source);
      return (
        paper.sector.length > 0 &&
        sectorName(paper.sector) === sectorName(info.paper.sector) &&
        !differentPapers(paper, info.paper)
      );
    };
    const found =
      // The same words in Source: paper, sector, variant and number. One that
      // was taken out of the sheet still has them when another question gets its number.
      earlier.find((question) => question.source !== null && question.source === draft.source) ??
      (draft.source === null ? [] : (bySource.get(draft.source) ?? [])).find(
        (question) => usable(question) && !isAnotherQuestion(question, draft)
      ) ??
      // The key of the seed files, with the same text, or for the same sector.
      earlier.find(
        (question) =>
          samePaperKnown(question) || (textKey(question) === textKey(draft) && !differentPapers(paperOf(question.source), info.paper))
      ) ??
      // No key, and nothing that says it is another question.
      (byText.get(textKey(draft)) ?? []).find((question) => {
        const { number } = placeOf(question);
        return (
          usable(question) &&
          sameQuestion(question, draft) &&
          (number === null || number === info.number) &&
          !differentPapers(paperOf(question.source), info.paper)
        );
      });
    if (found) take(row, found);
  }
  return { matches, remarks };
}

/**
 * The questions of one paper: whatever their numbers, first the ones with the
 * same text, options and answer, then those where the answer or the options
 * were corrected, then those with some words changed. A paper can have the
 * same words twice ("Find x in the picture"), so those are told apart by where
 * they stand among the questions around them.
 *
 * A question whose own number is not in the sheet is not taken for a number
 * that is new: the sheet is then another part of the paper, and the row can be
 * a second question with the same text.
 */
function matchPaper(
  rows: readonly WantedRow[],
  questions: readonly ImportBankQuestion[],
  take: (row: WantedRow, question: ImportBankQuestion) => void,
  remark: (row: WantedRow, message: string) => void
): void {
  const numberOf = (question: ImportBankQuestion) => placeOf(question).number;
  const inSheet = new Set(rows.map((row) => row.info.number));
  const inBank = new Set(questions.map(numberOf));
  const taken = new Set<WantedRow | ImportBankQuestion>();
  const isFree = (item: WantedRow | ImportBankQuestion) => !taken.has(item);

  // How the numbers of the questions already found have moved.
  let moves: Array<{ from: number; to: number }> = [];
  /** The numbers a question can have now, going by the found ones before and after it. */
  const expected = (question: ImportBankQuestion): number[] => {
    const number = numberOf(question);
    if (number === null) return [];
    const before = moves.filter((move) => move.from < number).at(-1);
    const after = moves.find((move) => move.from > number);
    return [before, after].flatMap((move) => (move ? [number + move.to - move.from] : [])).concat(number);
  };
  const settle = () => (moves = [...moves].sort((a, b) => a.from - b.from));

  const accept = (row: WantedRow, question: ImportBankQuestion): boolean => {
    const from = numberOf(question);
    const to = row.info.number;
    const moved = from !== null && from !== to;
    const sameAnswer = tidy(question.correctAnswer) === tidy(row.draft.correctAnswer);
    // Moved by as much as the questions beside it, it is no other part of the paper.
    const leavesNumber = moved && !inSheet.has(from) && !(to !== null && expected(question).includes(to));
    // One without a key has given its number up already.
    if (leavesNumber && !inBank.has(to) && !(question.externalRef === null && sameAnswer)) return false;
    taken.add(row).add(question);
    take(row, question);
    if (from !== null && to !== null) moves.push({ from, to });
    if (moved && question.externalRef !== null && (leavesNumber || !sameAnswer)) {
      remark(row, `this is taken to be question ${from} of this paper in the bank${sameAnswer ? "" : ", with another answer"}: check that it is the same one.`);
    }
    return true;
  };

  const inOrder = (number: number | null) => number ?? Number.MAX_SAFE_INTEGER;
  /** Pairs the rows and questions that `keyOf` gives one key. `sure` when that leaves no doubt what they say. */
  const pairUp = (keyOf: (question: QuestionDraft | ImportBankQuestion) => string, sure: boolean) => {
    const rowsOf = groupBy(rows.filter(isFree), (row) => keyOf(row.draft));
    const groups = [...groupBy(questions.filter(isFree), keyOf)].flatMap(([key, same]) => {
      const its = rowsOf.get(key);
      return its
        ? [{
            its: its.sort((a, b) => inOrder(a.info.number) - inOrder(b.info.number)),
            same: same.sort((a, b) => inOrder(numberOf(a)) - inOrder(numberOf(b)))
          }]
        : [];
    });

    // The ones that are there only once show how the numbers have moved.
    const [single, several] = [true, false].map((one) => groups.filter(({ its, same }) => (its.length === 1 && same.length === 1) === one));
    const [staying, leaving] = [true, false].map((stays) => single.filter(({ same }) => inSheet.has(numberOf(same[0])) === stays));
    for (const { its, same } of staying) accept(its[0], same[0]);
    settle();
    for (const { its, same } of leaving) accept(its[0], same[0]);
    settle();

    for (const { its, same } of several) {
      const allThere = moves.length === 0 && its.length === same.length && same.every((question) => inSheet.has(numberOf(question)));
      if (!allThere) {
        for (const question of same) {
          const row = expected(question).flatMap((number) => its.find((item) => item.info.number === number && isFree(item)) ?? [])[0];
          if (row) accept(row, question);
        }
      }
      const restRows = its.filter(isFree);
      const rest = same.filter(isFree);
      if (!sure && (restRows.length > 1 || rest.length > 1)) continue;
      restRows.forEach((row, index) => {
        if (rest[index] && accept(row, rest[index]) && !allThere) {
          remark(row, "this paper has more than one question with this text: check that this one has the right picture and explanation.");
        }
      });
    }
    settle();
  };

  pairUp((question) => JSON.stringify([textKey(question), tidy(question.correctAnswer)]), true);
  pairUp(textKey, false);
  pairUp((question) => tidy(question.prompt), false);

  // The ones with some words changed, the most alike first. Under another
  // number a question has to keep the numbers in its text, since two equations
  // can differ in nothing else, and away from the place it is expected in most
  // of its words too.
  const left = questions.filter(isFree);
  const byNumbers = groupBy(left, (question) => numbersIn(question.prompt));
  const byPlace = groupBy(left.flatMap((question) => expected(question).map((number) => ({ number, question }))), ({ number }) => number);
  const pairs = rows.filter(isFree).flatMap((row) => {
    const here = new Set((byPlace.get(row.info.number ?? -1) ?? []).map(({ question }) => question));
    const candidates = new Set([...here, ...(byNumbers.get(numbersIn(row.draft.prompt)) ?? [])]);
    return [...candidates].flatMap((question) => {
      const alike = likeness(question, row.draft);
      const stays = question.externalRef !== null && numberOf(question) === row.info.number;
      const sameNumbers = stays || numbersIn(question.prompt) === numbersIn(row.draft.prompt);
      const fits = sameNumbers && (here.has(question) ? !isAnotherQuestion(question, row.draft) : alike >= 0.7);
      return fits ? [{ row, question, score: alike + (here.has(question) ? 0.05 : 0) }] : [];
    });
  });
  const pairsOfRow = groupBy(pairs, (pair) => pair.row);
  const pairsOfQuestion = groupBy(pairs, (pair) => pair.question);
  for (const pair of pairs.sort((a, b) => b.score - a.score)) {
    const open = ({ row, question }: typeof pair) => isFree(row) && isFree(question);
    const rivals = [...(pairsOfRow.get(pair.row) ?? []), ...(pairsOfQuestion.get(pair.question) ?? [])];
    if (open(pair) && !rivals.some((other) => other !== pair && other.score === pair.score && open(other))) accept(pair.row, pair.question);
  }
}

export interface ImportContext {
  bank: readonly ImportBankQuestion[];
  /** The bank's passages by the sheet's id for them. */
  passages: ReadonlyMap<string, { id: string; title?: string; subjectId?: string; source?: string | null }>;
  /** Passage ids whose text in this sheet is not the one in the bank under that id (see planPassages). */
  foreignPassages?: ReadonlySet<string>;
  /** Passage ids whose text is the same as another paper's, which both can use. */
  sharedPassages?: ReadonlySet<string>;
  keepDrafts: boolean;
}

/** The passage a row's question goes on, or what stops that. */
function linkOf(draft: QuestionDraft, info: ImportedRow, bank: ImportBankQuestion | null, context: ImportContext): PassageLink {
  const none = (reason: string | null): PassageLink => ({ passageId: null, passageOrder: null, reason });
  const own: PassageLink | null =
    bank !== null && bank.passageId !== null
      ? { passageId: bank.passageId, passageOrder: bank.passageOrder, reason: null }
      : null;

  const ref = info.passageRef;
  if (ref === null) return own ?? none(info.cells.textProblem?.reason ?? null);

  const passage = context.passages.get(ref);
  if (passage) {
    const linked = own !== null && own.passageId === passage.id;
    const foreign =
      (context.foreignPassages?.has(ref) ?? false) ||
      (!linked && !(context.sharedPassages?.has(ref) ?? false) && anotherPapersPassage(passage, draft.subjectId, info.paper));
    if (foreign) return own !== null && !linked ? own : none(foreignPassage(ref, passage.source ?? null));
    return { passageId: passage.id, passageOrder: linked ? own.passageOrder : info.passageOrder, reason: null };
  }

  if (own) return own;
  if (info.lostTextRow !== null) {
    return none(`row ${info.lostTextRow}, which has the text of this passage, was skipped; correct it and import the whole sheet again`);
  }
  return none(
    info.passageByTitle
      ? "the text of its passage is in no row of this sheet and not in the bank; put it on the first question about it and import again"
      : `passage ${ref} not in the bank yet; import the Reading texts sheet`
  );
}

const foreignPassage = (ref: string, source: string | null) =>
  `Passage ID ${ref} belongs to another paper or subject${source ? ` (${source})` : ""}; give this text an ID of its own`;

/**
 * Decides what is saved from what the sheet held, once the passages the rows
 * point at are known.
 *
 * - A row on a passage is linked to it, in its order among that passage's
 *   questions. If the passage is not in the bank, the question cannot be
 *   answered without its text: with keepDrafts it is saved as a draft that says
 *   so, without it the row is reported as an error.
 * - A row with a sheet key updates the same question of its paper, or the one
 *   already holding its key (see matchRows and matchPaper). A key that belongs to a
 *   question of another subject, or to another row of the paste, leaves the
 *   row out.
 * - A row without a key is left out if the same question is already in the
 *   bank or earlier in the paste, as it always was (see withoutDuplicates).
 */
export function planImport(
  result: Pick<ImportResult, "drafts" | "rows">,
  context: ImportContext
): {
  items: PlannedQuestion[];
  duplicateRows: number[];
  errors: ImportRowError[];
  notes: ImportNote[];
  /** Passages whose questions need numbering again once this is saved (see renumberPassages). */
  renumber: string[];
  /** Questions in the bank whose key goes to another one, which has to be free before it is written. */
  freed: string[];
} {
  const inBank = new Map(context.bank.map((question) => [questionKey(question), question] as const));
  // For a row whose kind is only a guess, which may have been guessed another way before.
  const anyKindKey = (question: Parameters<typeof questionKey>[0]) => questionKey({ ...question, type: "short-answer" });
  const inBankAnyKind = new Map(context.bank.map((question) => [anyKindKey(question), question] as const));
  const inPaste = new Set<string>();
  const refsSeen = new Map<string, { row: number; key: string; subjectId: string }>();
  const { matches, remarks } = matchRows(context.bank, result);
  const matched = new Set(matches);
  const byText = groupBy(context.bank, textKey);
  const items: PlannedQuestion[] = [];
  const duplicateRows: number[] = [];
  const errors: ImportRowError[] = [];
  const notes: ImportNote[] = [];
  const touchedPassages = new Set<string>();
  const renumber = new Set<string>();

  result.drafts.forEach((sheet, index) => {
    const info = result.rows[index];
    const note = (message: string) => notes.push({ row: info.row, message });
    const key = questionKey(sheet);

    if (info.externalRef !== null) {
      const earlier = refsSeen.get(info.externalRef);
      if (earlier) {
        if (earlier.key === key) {
          duplicateRows.push(info.row);
        } else {
          errors.push({
            row: info.row,
            message: `Row ${earlier.row} has the same date, sector, variant and question number${
              earlier.subjectId === sheet.subjectId ? "" : " for another subject"
            }, so this row was left out. Give each question of a paper its own number.`
          });
        }
        return;
      }
      refsSeen.set(info.externalRef, { row: info.row, key, subjectId: sheet.subjectId });
    } else {
      const same = inBank.get(key) ?? (info.cells.typeGiven ? undefined : inBankAnyKind.get(anyKindKey(sheet)));
      if (same || inPaste.has(key)) {
        duplicateRows.push(info.row);
        if (same && sheet.correctAnswer.length > 0 && sheet.correctAnswer !== same.correctAnswer) {
          note(
            `the question is already in the bank with another correct answer ("${readableAnswer(same.type, same.correctAnswer)}"), which was not changed. ` +
              "Correct it in the admin form, or give the row its Date, Sector, Variant and question number."
          );
        }
        return;
      }
      inPaste.add(key);
      if (info.keyProblem !== null) note(`${info.keyProblem}, so importing this row again adds a second copy once its text has changed.`);
    }

    const existing = matches[index];
    if (existing && existing.subjectId !== sheet.subjectId) {
      errors.push({
        row: info.row,
        message: `The bank already has a question of another subject with this date, sector, variant and question number (${topicLine(existing)}), so this row was left out. Give each question of a paper its own number.`
      });
      return;
    }

    // Another question under the same number: nothing that was added to the old one is put on it.
    const replaced = existing !== null && isAnotherQuestion(existing, sheet);
    const base = replaced ? withoutItsParts(existing, sheet) : existing;
    if (replaced) {
      note(
        `another question had this number (${topicLine(existing)}) and is replaced. Its picture, explanation, translations and reading text are not used for the new one.`
      );
    } else if (existing === null && info.externalRef !== null) {
      // Two papers can ask "Find x" with other answers, so there the answer has to be the same.
      const twins = (byText.get(textKey(sheet)) ?? []).filter(
        (question) =>
          question.subjectId === sheet.subjectId &&
          !matched.has(question) &&
          (sameQuestion(question, sheet) || !differentPapers(placeOf(question), info.paper))
      );
      const twin = twins.find((question) => sameQuestion(question, sheet)) ?? twins[0];
      if (twin) {
        const place = twin.source ?? twin.externalRef;
        note(
          `${tidy(twin.correctAnswer) === tidy(sheet.correctAnswer) ? "the same question" : "a question with the same text and another answer"} ` +
            `is already in the bank ${place === null ? "without a paper" : `under ${place}`}. If this row only corrects its date, sector, variant, number or answer, delete that one.`
        );
      }
    }
    const remark = remarks.get(index);
    if (remark !== undefined) note(remark);

    const link = linkOf(sheet, info, base, context);
    let planned: Omit<PlannedQuestion, "existingId" | "changed" | "changes">;
    let reasons: string[];

    if (base) {
      const joined = joinWithBank(sheet, info, base, link, note);
      if ("error" in joined) {
        errors.push({ row: info.row, message: joined.error });
        return;
      }
      reasons = joined.reasons;
      planned = {
        row: info.row,
        draft: joined.draft,
        status: joined.status,
        subtopic: joined.subtopic,
        externalRef: info.externalRef,
        reason: null
      };
    } else {
      // What the row itself is missing is in its reason already, the text it
      // could not be tied to a passage by included.
      reasons = [info.reason, info.passageRef === null ? null : link.reason].flatMap((reason) => (reason === null ? [] : [reason]));
      planned = {
        row: info.row,
        draft: { ...sheet, passageId: link.passageId, passageOrder: link.passageOrder },
        status: info.status === "ready" && reasons.length > 0 ? "draft" : info.status,
        subtopic: info.subtopic,
        externalRef: info.externalRef,
        reason: null
      };
    }

    if (reasons.length > 0 && !context.keepDrafts) {
      errors.push({ row: info.row, message: (existing === null ? info.problem : null) ?? `Not imported: ${reasons.join("; ")}.` });
      return;
    }

    // A browser shows these, but the AI that marks a written answer does not take them.
    const kind = planned.draft.type === "open-ended" && /\.(svg|gif)$/i.exec((planned.draft.imageUrl ?? "").split(/[?#]/)[0]);
    if (kind) {
      note(`the picture is ${kind[1].toLowerCase() === "svg" ? "an SVG" : "a GIF"}, which the AI cannot read, so written answers to this question are not marked. Use a PNG, JPG or WebP picture.`);
    }

    const passageId = planned.draft.passageId;
    if (passageId !== null) {
      touchedPassages.add(passageId);
      if (existing?.passageId !== passageId || existing.externalRef !== planned.externalRef) renumber.add(passageId);
    }
    items.push({
      ...planned,
      reason: reasons.length > 0 ? reasons.join("; ") : null,
      existingId: existing?.id ?? null,
      ...(existing ? compare(existing, planned, context.passages) : { changed: [], changes: [] })
    });
  });

  // Two questions in one place: an earlier import of part of a text's rows.
  const places = new Set<string>();
  for (const question of context.bank) {
    if (question.passageId === null || !touchedPassages.has(question.passageId)) continue;
    const place = `${question.passageId}:${question.passageOrder ?? ""}`;
    if (places.has(place)) renumber.add(question.passageId);
    places.add(place);
  }

  const keyFor = new Map(items.flatMap((item) => (item.externalRef === null ? [] : [[item.externalRef, item] as const])));
  const updated = new Set(items.map((item) => item.existingId));
  const freed = context.bank.filter((question) => {
    const item = question.externalRef === null ? undefined : keyFor.get(question.externalRef);
    if (!item || item.existingId === question.id) return false;
    if (!updated.has(question.id)) {
      notes.push({ row: item.row, message: `the question that had this number before (${topicLine(question)}) was not found in this sheet. It stays in the bank without a number, and in tests if it is ready: check whether a row here is the same question, and delete the old one then.` });
    }
    return true;
  });

  return { items, duplicateRows, errors, notes, renumber: [...renumber], freed: freed.map((question) => question.id) };
}

const topicLine = (question: BankQuestion) => `"${question.prompt.slice(0, 60)}${question.prompt.length > 60 ? "…" : ""}"`;

/**
 * Decides which passages of a sheet are saved. One already in the bank under
 * the same id is updated from the cells that are filled in, unless it is
 * another paper's: replacing it would put that paper's questions under this
 * text. The same text in two papers is left as it is and shared.
 */
export function planPassages(
  sheet: readonly ImportedPassage[],
  bank: ReadonlyMap<string, Passage>
): { save: PlannedPassage[]; errors: ImportRowError[]; foreign: Set<string>; shared: Set<string> } {
  const save: PlannedPassage[] = [];
  const errors: ImportRowError[] = [];
  const foreign = new Set<string>();
  const shared = new Set<string>();

  for (const { row, externalRef, draft, subjectGiven, given, paper } of sheet) {
    const existing = bank.get(externalRef) ?? null;
    if (!existing) {
      save.push({ row, externalRef, draft, existing, changes: [] });
      continue;
    }

    // When the sheet names no subject, the one in the bank is kept rather than guessed again.
    const subjectId = subjectGiven ? draft.subjectId : existing.subjectId;
    if (anotherPapersPassage(existing, subjectId, paper)) {
      if (existing.subjectId === subjectId && squeezed(existing.body) === squeezed(draft.body)) {
        shared.add(externalRef);
      } else {
        foreign.add(externalRef);
        errors.push({ row, message: `${foreignPassage(externalRef, existing.source)}. The text in the bank was not changed.` });
      }
      continue;
    }

    const next: PassageDraft = {
      subjectId,
      title: given.title ? draft.title : existing.title,
      body: draft.body,
      paperYear: given.paperYear ? draft.paperYear : existing.paperYear,
      source: given.source ? draft.source : existing.source
    };
    const changes = [
      change("Title", existing.title, next.title),
      change("Text", existing.body, next.body),
      change("Year", String(existing.paperYear ?? ""), String(next.paperYear ?? "")),
      change("Source", existing.source ?? "", next.source ?? "")
    ].filter((_, index) =>
      [
        existing.title !== next.title,
        existing.body !== next.body,
        existing.paperYear !== next.paperYear,
        existing.source !== next.source
      ][index]
    );
    save.push({ row, externalRef, draft: next, existing, changes });
  }

  return { save, errors, foreign, shared };
}
