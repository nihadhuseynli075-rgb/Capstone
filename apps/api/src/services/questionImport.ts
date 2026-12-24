import type {
  Difficulty,
  PassageDraft,
  QuestionDraft,
  QuestionStatus,
  QuestionTranslation,
  QuestionTranslations,
  QuestionType
} from "@grade9/shared";
import {
  encodeAnswerSet,
  markLimits,
  paperYearLimits,
  hasOptions,
  passageLimits,
  repeatedOption,
  subjects,
  testScopeLimits,
  topicIdFor
} from "@grade9/shared";
import { checkPictureLink, httpsPicturesOnly, quotedLink, type PictureLinkRules } from "./pictureLinks";
import { languageNames, translationProblems } from "./questionTranslations";
import { isTemplateExample } from "./templateExamples";

/**
 * Imports questions pasted straight out of a spreadsheet.
 *
 * Nihad is compiling past-paper questions in Google Sheets, so the fastest path
 * into the bank is File -> Download -> CSV, then paste. Retyping fifty questions
 * into a form by hand is the thing this avoids.
 */

export interface ImportRowError {
  row: number;
  message: string;
}

export interface ImportResult {
  drafts: QuestionDraft[];
  /** The spreadsheet row each draft came from, in the same order as `drafts`. */
  draftRows: number[];
  errors: ImportRowError[];
  /**
   * What each draft needs besides the draft itself, in the same order: whether
   * it is ready or still a draft and why, its subtopic, its sheet key, and the
   * passage it belongs to.
   */
  rows: ImportedRow[];
  /** The passages the question rows carry the text of, to save before the questions that point at them. */
  passages: ImportedPassage[];
  /** Rows that still are the template's own examples, left out of the bank. */
  exampleRows: number[];
  /**
   * Set when the one problem is the header row itself: a column missing, or
   * no question rows under it. No row of questions was left out then, so the
   * dashboard does not count one as skipped.
   */
  headerProblem?: true;
}

/** The characters a sheet's columns can be separated by. Comma is first, so it wins a tie. */
const delimiters = [",", "\t", ";"] as const;
type Delimiter = (typeof delimiters)[number];

/**
 * Which character separates the columns, read from the header row.
 *
 * Google Sheets offers a tab-separated download next to the CSV one, and copying
 * cells out of a sheet gives tabs too. Excel saves its CSV with semicolons
 * wherever the comma is the decimal mark, Azerbaijani and Russian Windows among
 * them, and a sheet saved there was read as one long column and refused for
 * missing every column it has.
 *
 * The header is split by each separator in turn, and the one that turns the
 * most of its cells into column names this import knows wins: a wrong one
 * leaves the names run together in cells that match nothing. A header with no
 * name it knows is split by the separator it holds most of, comma on a tie. A
 * header with no tab or semicolon is one cell either of those ways, so it stays
 * comma-separated, as it always was. Only the header decides, because the
 * question text below it is full of commas and semicolons of its own.
 */
function detectDelimiter(text: string): Delimiter {
  // The first line with anything on it: blank rows above the header are
  // skipped when the rows are read, so they must not decide this either. Only
  // its start is weighed. A header is a few hundred characters, and a paste
  // that is one enormous line was otherwise read three times over here, which
  // held up the API for seconds before the import had even begun.
  const headerLine = (text.split("\n").find((line) => line.trim().length > 0) ?? "").slice(0, 10_000);

  let best = { delimiter: "," as Delimiter, known: -1, separators: -1 };
  for (const delimiter of delimiters) {
    const cells = headerCells(headerLine, delimiter);
    const known = Object.keys(mapHeaders(cells)).length;
    const separators = cells.length - 1;
    if (known > best.known || (known === best.known && separators > best.separators)) {
      best = { delimiter, known, separators };
    }
  }
  return best.delimiter;
}

/**
 * The header line's cells, split by one separator and read the way
 * readSheetRows reads a row: a quote opens a quoted cell only at the start of
 * one, and a separator inside a quoted cell is part of its text, not a column.
 */
function headerCells(line: string, delimiter: Delimiter): string[] {
  const cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let atCellStart = true;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];

    if (inQuotes) {
      if (char === '"' && line[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && atCellStart) {
      inQuotes = true;
    } else if (char === delimiter) {
      cells.push(cell);
      cell = "";
      atCellStart = true;
      continue;
    } else if (char !== "\r") {
      cell += char;
    }
    atCellStart = false;
  }

  cells.push(cell);
  return cells;
}

/**
 * Minimal RFC 4180 CSV reader.
 *
 * Handles quoted fields, escaped quotes, commas and newlines inside quotes, and
 * both LF and CRLF line endings. Written out rather than pulled from a package
 * so the whole import path stays readable in one file. A sheet separated by
 * tabs or semicolons is read the same way, with those where the commas would be.
 */
export function parseCsv(input: string): string[][] {
  return parseCsvChecked(input).rows;
}

/** One row of the sheet, with the number the spreadsheet shows beside it. */
export interface SheetRow {
  row: number;
  cells: string[];
}

/** The rows readSheetRows finds, without their spreadsheet numbers. */
export function parseCsvChecked(input: string): { rows: string[][]; unterminatedRow?: number } {
  const { rows, unterminatedRow } = readSheetRows(input);
  return { rows: rows.map((entry) => entry.cells), unterminatedRow };
}

/**
 * The same reader, but it also says where a quote was opened and never closed.
 *
 * A quote only opens a quoted field when it is the first character of the
 * field. That is what both formats mean by it: a CSV writer quotes the whole
 * cell, and Google Sheets does the same in a tab-separated download, where it
 * quotes only the cells that hold a newline, a tab or a quote and leaves every
 * other cell bare. A quote in the middle of a bare cell (`Choose the "right"
 * word`, `He is 6' 2" tall`) is just text. If the text ends inside a quote, the
 * rows from the one where that quote opened are left out and its number is
 * returned, instead of the quote swallowing every row after it.
 *
 * Each record is one spreadsheet row, however many lines a quoted cell spans,
 * so a row's number is its record's position. It is taken before blank rows
 * are left out: numbering what was left once they had gone reported every row
 * below a gap in the sheet one row too early, pointing at the wrong question.
 */
export function readSheetRows(input: string): { rows: SheetRow[]; unterminatedRow?: number } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let atFieldStart = true;
  let openedAtRow = 0;
  let index = 0;

  // A leading byte order mark survives most spreadsheet exports.
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = detectDelimiter(text);

  while (index < text.length) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
      openedAtRow = rows.length + 1;
      index += 1;
      continue;
    }

    if (char === delimiter) {
      row.push(field);
      field = "";
      atFieldStart = true;
      index += 1;
      continue;
    }

    if (char === "\r") {
      index += 1;
      continue;
    }

    if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      atFieldStart = true;
      index += 1;
      continue;
    }

    field += char;
    atFieldStart = false;
    index += 1;
  }

  const numbered = (records: string[][]): SheetRow[] =>
    records
      .map((cells, position) => ({ row: position + 1, cells }))
      .filter((entry) => hasContent(entry.cells));

  if (inQuotes) {
    return { rows: numbered(rows), unterminatedRow: openedAtRow };
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return { rows: numbered(rows) };
}

const hasContent = (entry: string[]) => entry.some((value) => value.trim().length > 0);

/** Header names we accept for each field, so the sheet does not have to be exact. */
const headerAliases: Record<string, string[]> = {
  subjectId: ["subject", "subject_id", "subjectid"],
  topicId: ["topic", "topic_id", "topicid"],
  difficulty: ["difficulty", "level"],
  type: ["type", "question_type", "questiontype", "answer_type"],
  prompt: ["question", "prompt", "question_text", "text", "question_(original_az)", "question_(original)"],
  optionA: ["option_a", "a", "optiona", "answer_a"],
  optionB: ["option_b", "b", "optionb", "answer_b"],
  optionC: ["option_c", "c", "optionc", "answer_c"],
  optionD: ["option_d", "d", "optiond", "answer_d"],
  optionE: ["option_e", "e", "optione", "answer_e"],
  correctAnswer: ["correct_answer", "answer", "correct", "correctanswer", "correct_answer_(dim)", "correct_answer_(official)"],
  marks: ["marks", "mark", "points", "point", "weight"],
  explanation: ["explanation", "reason", "why"],
  imageUrl: ["image_url", "image", "picture", "imageurl"],
  paperYear: ["paper_year", "year", "paperyear"],
  source: ["source", "paper", "origin", "school"],
  // The columns of Nihad's own workbook (see docs/question-format.md). Each is
  // optional: a sheet without them imports exactly as it always did.
  number: ["q#", "q_#", "q_no", "q_number", "question_number", "question_no", "no", "number"],
  subtopic: ["subtopic", "sub_topic", "sub-topic"],
  optionsFull: ["answer_options_(full)", "answer_options_(raw)", "answer_options_raw", "answer_options", "options_full", "options"],
  date: ["date", "paper_date", "exam_date"],
  sector: ["sector", "sector_(az)", "sector_(ru)"],
  variant: ["variant", "paper_variant"],
  passageRef: ["passage_id", "passage_ref", "passageid", "passage"],
  passageTitle: ["passage_title", "passagetitle"],
  // The one-table layout (DIM_2026_AZ_ONE_TABLE_ENGLISH_COLUMNS) names its text
  // column "Passage / Text Related to the Question".
  passageBody: [
    "passage_(separate_column)",
    "passage_text",
    "passage_body",
    "passage_/_text_related_to_the_question",
    "passage_/_text",
    "text_related_to_the_question"
  ]
};

/**
 * The columns that can be given again in another language, and the languages a
 * sheet can give them in. Each is the column's usual name with the language on
 * the end: `question_ru`, `option_a_en`, `explanation_ru`.
 */
const translatedFields = [
  "prompt",
  "optionA",
  "optionB",
  "optionC",
  "optionD",
  "optionE",
  "correctAnswer",
  "explanation"
] as const;

const importLanguages = [
  { id: "en", name: "english" },
  { id: "ru", name: "russian" },
  { id: "az", name: "azerbaijani" }
] as const;

/** The key a translated column is kept under: "prompt:ru". */
const translatedField = (field: string, language: string) => `${field}:${language}`;

// A translated column answers to each of the column's names with the language
// added, in the three ways a sheet is likely to write it: `question_ru`,
// `question_russian` and `Question (Russian)`.
for (const field of translatedFields) {
  for (const language of importLanguages) {
    headerAliases[translatedField(field, language.id)] = headerAliases[field].flatMap((alias) => [
      `${alias}_${language.id}`,
      `${alias}_${language.name}`,
      `${alias}_(${language.name})`,
      `${alias}_(${language.id})`
    ]);
  }
}

function normalizeHeader(value: string): string {
  // Lowercasing the Turkic capital "İ" (as in "DİM") leaves a loose combining
  // dot behind. It is dropped, so a header typed with the capital still matches.
  return value.trim().toLowerCase().replace(/̇/g, "").replace(/\s+/g, "_");
}

function mapHeaders(headerRow: string[]): Record<string, number> {
  const mapping: Record<string, number> = {};

  headerRow.forEach((raw, columnIndex) => {
    const header = normalizeHeader(raw);
    for (const [field, aliases] of Object.entries(headerAliases)) {
      if (aliases.includes(header)) {
        // First matching column wins, so a duplicate header cannot clobber it.
        if (mapping[field] === undefined) mapping[field] = columnIndex;
      }
    }
  });

  // A column called just "Passage" is the id of the text while it is the only
  // passage column there is. Beside an id or a title column it is the text.
  const headers = headerRow.map(normalizeHeader);
  const passageColumn = headers.indexOf("passage");
  if (passageColumn >= 0 && mapping.passageBody === undefined) {
    const idColumn = headers.findIndex(
      (header) => header !== "passage" && headerAliases.passageRef.includes(header)
    );
    if (idColumn >= 0 || mapping.passageTitle !== undefined) {
      mapping.passageBody = passageColumn;
      if (idColumn >= 0) mapping.passageRef = idColumn;
      else delete mapping.passageRef;
    }
  }

  // A sheet that only has "Question (English)" and "Question (Russian)" has no
  // plain question column. The bank's own text is English, so the English
  // columns are the question and the Russian ones its translation. Without this
  // the whole sheet would be refused for a column it has under another name.
  //
  // Decided by the question column alone, so a sheet that does have a plain one
  // is never half English-based because it also has an `explanation_en`.
  if (mapping.prompt === undefined && mapping[translatedField("prompt", "en")] !== undefined) {
    for (const field of translatedFields) {
      const english = mapping[translatedField(field, "en")];
      if (mapping[field] === undefined && english !== undefined) {
        mapping[field] = english;
        delete mapping[translatedField(field, "en")];
      }
    }
  }

  return mapping;
}

/** Other ways a sheet writes each subject, besides its id and display name. */
const subjectAliases: Record<string, string[]> = {
  math: ["maths", "mathematics", "математика", "riyaziyyat"],
  english: ["english language", "английский язык", "ingilis dili", "\u0130ngilis dili".toLowerCase()],
  russian: ["russian language", "русский язык", "rus dili"],
  azerbaijani: ["azerbaijani", "azerbaijani language", "азербайджанский язык", "azərbaycan dili"]
};

/**
 * The known subject id a cell means, or null. Folded (see fold), so capitals
 * do not matter: lowercasing "RİYAZİYYAT" on its own leaves a loose dot on
 * each i, and the row was refused.
 */
function resolveSubject(value: string): string | null {
  const typed = fold(value);
  const match = subjects.find(
    (subject) =>
      subject.id === typed ||
      fold(subject.name) === typed ||
      subjectAliases[subject.id]?.some((alias) => fold(alias) === typed)
  );
  return match?.id ?? null;
}

const difficulties: Difficulty[] = ["easy", "medium", "hard"];

/**
 * easy, medium or hard by name, or 1, 2 or 3. Excel turns a typed 1 into "1.0"
 * when a sheet is exported, so that is read as 1 too.
 */
function parseDifficulty(value: string): Difficulty | null {
  const normalized = value.trim().toLowerCase();
  if (difficulties.includes(normalized as Difficulty)) return normalized as Difficulty;
  const level = /^([123])(?:[.,]0+)?$/.exec(normalized);
  return level ? difficulties[Number(level[1]) - 1] : null;
}

/** A whole number within a column's limits, the rule the API applies too. */
function isWholeNumberWithin(value: number, limits: { min: number; max: number }): boolean {
  return Number.isInteger(value) && value >= limits.min && value <= limits.max;
}

/**
 * What the "Answer Options (full)" column says about a question that has no
 * lettered options: that it is a written answer, a short answer, or that it
 * lists choices in some way the options columns cannot take ("1) as 2) if").
 */
type OptionsHint = "open-ended" | "short-answer" | "choices" | null;

/** Every way a sheet names a kind of question, written as kindOf writes the cell. */
const kindNames: Record<QuestionType, string[]> = {
  // Tick every right option.
  "multiple-select": [
    "multiple-select", "multi-select", "multi", "select-all", "select-all-that-apply",
    "multiple-answers", "multiple-answer", "checkbox"
  ],
  "short-answer": ["short-answer", "short", "text", "краткий-ответ", "короткий-ответ", "qısa-cavab"],
  "multiple-choice": ["multiple-choice", "mcq", "multiple"],
  // Written answers marked by the AI marker; the answer column holds the
  // marking guide.
  "open-ended": [
    "open-ended", "open", "open-response", "open-answer", "open-question", "written", "written-answer",
    "written-response", "essay", "открытый-ответ", "открытый-вопрос", "развернутый-ответ", "письменный-ответ",
    "açıq-cavab", "açıq-sual", "yazılı-cavab", "yazılı-açıq-cavab"
  ]
};

/** The kind of question a cell names, or null when it is blank or names none. */
function kindOf(value: string): QuestionType | null {
  const named = fold(value).replace(/[\s_-]+/g, "-");
  const found = Object.entries(kindNames).find(([, names]) => names.map(fold).includes(named));
  return found ? (found[0] as QuestionType) : null;
}

/** A capital option letter on its own ("C", "(C)", "C."), typed on either keyboard. */
const bareLetter = /^\(?[A-EАВСЕ]\)?[.)]?$/;

/**
 * Whether an answer reads like the marking guide of a written question rather
 * than something a student could type: eight words or more, or four with words
 * about marks among them.
 */
function readsLikeGuide(answer: string): boolean {
  const words = answer.match(/\p{L}{2,}/gu)?.length ?? 0;
  return (
    words >= 8 ||
    (words >= 4 &&
      /\b(full|one|two|three|\d+) (marks?|points?)\b|marking guide|mark scheme|(^|[^\p{L}])(балл|bal([^\p{L}]|$))/iu.test(answer))
  );
}

/**
 * Resolves the correct answer to option text.
 *
 * Spreadsheets normally record the letter, but the bank stores the answer text
 * so that marking never has to care about option ordering.
 *
 * `options` is the option columns as they are in the sheet, blanks included. A
 * letter names a column, so with option_b left empty "C" is still whatever is
 * under option_c; counting only the filled-in options would quietly make it
 * option_d, and the question would mark the wrong answer as right.
 */
export function resolveCorrectAnswer(raw: string, options: string[]): string | null {
  const value = raw.trim();
  if (value.length === 0) return null;

  const filled = options.filter((option) => option.length > 0);
  if (filled.length === 0) return value;

  const exact = filled.find((option) => option === value);
  if (exact) return exact;

  const named = (letter: string) => {
    const chosen = options[letter.toUpperCase().charCodeAt(0) - 65] ?? "";
    return chosen.length > 0 ? chosen : null;
  };
  const letterMatch = /^\(?([a-eA-E])\)?[.)]?$/.exec(value);
  if (letterMatch) return named(letterMatch[1]);

  const caseInsensitive = filled.find(
    (option) => option.trim().toLowerCase() === value.toLowerCase()
  );
  if (caseInsensitive) return caseInsensitive;

  // Last, so that it never wins over an option that reads the same ("а", "с").
  const russian = /^\(?([АСЕасе])\)?[.)]?$/.exec(value);
  return russian ? named(latinLetters(russian[1])) : null;
}

/**
 * The letters А, С and Е of a Russian keyboard as the Latin ones they look
 * like. В is left alone: counted А, Б, В it is the third option, so taking it
 * for B could put a wrong key into tests.
 */
function latinLetters(value: string): string {
  return value.replace(/[Аа]/g, "A").replace(/[Сс]/g, "C").replace(/[Ее]/g, "E");
}

/**
 * Whether a bare letter answer could mean two different options.
 *
 * Grammar questions about articles have options such as "the", "an" and "a".
 * An answer of "a" there could be the letter naming the first column or the
 * text of the third, and whichever reading won, half the time students would
 * be marked against the wrong key. A letter in brackets or with a stop, "(A)"
 * or "A.", is only ever a letter, so that is the way out offered.
 */
export function isAmbiguousLetterAnswer(raw: string, options: string[]): boolean {
  const value = raw.trim();
  if (!/^[a-eA-E]$/.test(value)) return false;

  const letterIndex = value.toUpperCase().charCodeAt(0) - 65;
  if ((options[letterIndex] ?? "").length === 0) return false;

  return options.some(
    (option, index) => index !== letterIndex && option.trim().toLowerCase() === value.toLowerCase()
  );
}

/**
 * A cell holding a whole number written plainly, digits only.
 *
 * Number() alone also reads "0x10" as 16, "1e1" as 10 and "2.024e3" as 2024,
 * none of which anyone typing a mark or a year meant, so those are reported
 * like any other value that is not a number.
 */
function parseWholeNumber(raw: string): number {
  return /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
}

/**
 * Folds a name down to plain lowercase letters so "Qrammatika", "QRAMMATİKA"
 * and "qrammatika" are one word, and the Azerbaijani letters match the
 * English-keyboard way of typing them. Used to recognise topic names only.
 */
function fold(value: string): string {
  return value
    .toLowerCase()
    .replace(/̇/g, "")
    .replace(/ə/g, "e")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Topic names as Nihad's workbook, and a Russian one, write them, and the
 * starter topic each means. Only used when the subject has that topic, so
 * "Probability" is `probability` in maths and a new topic anywhere else.
 */
const topicNames: Record<string, string[]> = {
  grammar: ["qrammatika", "grammar", "грамматика"],
  reading: [
    "oxu / metn", "oxu", "metn", "oxu/metn", "reading", "reading comprehension", "чтение", "текст", "чтение / текст",
    // The English-column workbooks: "Reading / Passage" (Azerbaijani) and
    // "Reading / Writing" (Russian). Without these they became the topics
    // `reading-/-passage` and `reading-/-writing` beside Reading.
    "reading / passage", "reading/passage", "reading / writing", "reading/writing"
  ],
  vocabulary: ["leksika", "vocabulary", "лексика", "словарный запас"],
  spelling: ["orfoqrafiya", "spelling", "орфография", "orthography"],
  punctuation: ["durgu isareleri", "punktuasiya", "punctuation", "пунктуация"],
  phonetics: ["fonetika", "phonetics", "фонетика"],
  writing: ["yazi", "writing", "письмо"],
  "sets-logic": ["sets & logic", "sets and logic", "множества и логика"],
  probability: ["probability", "statistics", "probability and statistics", "ehtimal", "ehtimal ve statistika", "вероятность", "вероятность и статистика"],
  algebra: ["cebr", "алгебра"],
  geometry: ["həndəsə", "hendese", "геометрия"],
  arithmetic: ["hesab", "арифметика"]
};

/**
 * The topic id a cell means.
 *
 * Nihad's workbook writes "<subject> / <topic>" ("Azərbaycan dili / Qrammatika"),
 * so a leading subject name is dropped first. A topic that is only the subject's
 * own name ("Riyaziyyat" under Mathematics) says nothing about what the question
 * covers, so those go into one topic called `general` rather than a topic named
 * after the subject. Anything the starter list does not know becomes a new topic,
 * as it always has.
 */
function resolveTopic(rawTopic: string, subjectId: string): string {
  const subject = subjects.find((item) => item.id === subjectId);
  const known = subject?.topics ?? [];

  let typed = rawTopic.trim();
  const slash = typed.indexOf("/");
  if (slash > 0 && resolveSubject(typed.slice(0, slash)) !== null && typed.slice(slash + 1).trim().length > 0) {
    typed = typed.slice(slash + 1).trim();
  }

  if (resolveSubject(typed) !== null) return "general";

  const folded = fold(typed);
  for (const [id, names] of Object.entries(topicNames)) {
    if (known.some((topic) => topic.id === id) && names.map(fold).includes(folded)) return id;
  }
  return topicIdFor(typed, known);
}

/** How each month begins, in English, Russian and Azerbaijani ("Apr", "April", "апреля", "aprel"). */
const monthStarts = [
  ["jan", "янв", "yan"],
  ["feb", "фев", "fev"],
  ["mar", "мар"],
  ["apr", "апр"],
  ["may", "май", "мая"],
  ["jun", "июн", "iyn", "iyun"],
  ["jul", "июл", "iyl", "iyul"],
  ["aug", "авг", "avq"],
  ["sep", "сен", "sen"],
  ["oct", "окт", "okt"],
  ["nov", "ноя", "noy"],
  ["dec", "дек", "dek"]
];

/**
 * A date as the workbook writes it, "05.04.2026", or 2026-04-05, 5/4/2026,
 * 05.04.26, 12 April 2026, 12-Apr-26, 12 апреля 2026. Day before month.
 */
export function parseSheetDate(value: string): { iso: string; display: string; year: number } | null {
  // A time after the date, and the "г." after a Russian year, say nothing here.
  const text = value
    .trim()
    .replace(/[T ]\d{1,2}:\d{2}(:\d{2})?.*$/, "")
    .replace(/\s*(г|года|il)\.?$/i, "");
  let year: number;
  let month: number;
  let day: number;

  const dotted = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(text);
  const iso = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/.exec(text);
  // "12 April 2026", as the 12 and 26 April workbook writes it.
  const named = /^(\d{1,2})[\s.-]+(\p{L}+)[\s.,-]+(\d{4}|\d{2})$/u.exec(text);
  const namedMonth = named
    ? monthStarts.findIndex((starts) =>
        starts.some((start) => named[2].toLowerCase().replace(/\u0307/g, "").startsWith(start))
      )
    : -1;
  const fullYear = (written: string) => (written.length === 2 ? 2000 + Number(written) : Number(written));
  if (named && namedMonth >= 0) {
    day = Number(named[1]);
    month = namedMonth + 1;
    year = fullYear(named[3]);
  } else if (dotted) {
    day = Number(dotted[1]);
    month = Number(dotted[2]);
    year = fullYear(dotted[3]);
  } else if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    return null;
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const two = (n: number) => String(n).padStart(2, "0");
  return { iso: `${year}-${two(month)}-${two(day)}`, display: `${two(day)}.${two(month)}.${year}`, year };
}

/** The question number from a Q# cell: "37", "Q37", "№ 37", "37." and Excel's "37.0". */
function parseQuestionNumber(value: string): number | null {
  const match = /^(?:(?:q|no|n|№|#|question|sual|вопрос)\s*[.:#№]?\s*)?(\d+)(?:[.,]0+)?\s*[.)]?$/i.exec(value.trim());
  return match ? Number(match[1]) : null;
}

/**
 * A sector or variant as it stands in a question's key. Every letter is kept,
 * whatever its alphabet: dropping the Russian ones left variants А and Б with
 * no key, or with one key between them.
 */
export const slugOf = (value: string) =>
  value.trim().toLowerCase().replace(/\u0307/g, "").replace(/[^\p{L}\p{N}]+/gu, "");

/** The key's letters as they were kept until December 2026: the Latin ones only. */
const latinSlugOf = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");

/** A variant or sector for comparing only: "С" typed on a Russian keyboard is the "C" it looks like. */
export const lookAlike = (value: string) =>
  slugOf(value).replace(/а/g, "a").replace(/в/g, "b").replace(/с/g, "c").replace(/е/g, "e");

/** A passage's title as it stands in the id made from it. */
export const titleSlug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[“”"«»'’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

const monthWords = monthStarts.flat().join("|");
const excelDate = new RegExp(
  `^(\\d{1,2}[-. ](${monthWords})\\.?|(${monthWords})[-. ]\\d{1,2}|\\d{1,2}[./]\\d{1,2}[./]\\d{4})$`,
  "i"
);
/** Only times a ratio typed as 1:3 is not written like: a leading nought, or seconds. */
const excelTime = /^(0\d:\d\d|\d{1,2}:0\d|\d{1,2}:\d\d:\d\d)$/;

/**
 * The first of these that reads like the date or time Excel makes of a
 * fraction or a ratio: 1/5 becomes "01-May" and 1:3 "01:03". Or null.
 */
export function excelTurned(values: readonly string[]): string | null {
  return values.find((value) => excelDate.test(value.trim()) || excelTime.test(value.trim())) ?? null;
}

/**
 * "A, D", "A;D" and "AD" all mean options A and D. Null when the cell is not a
 * list of letters at all, or names a letter twice.
 */
function parseAnswerLetters(raw: string): string[] | null {
  const compact = latinLetters(raw.toUpperCase()).replace(/[\s,;/&+.()]/g, "");
  if (!/^[A-E]+$/.test(compact)) return null;
  const letters = compact.split("");
  return new Set(letters).size === letters.length ? letters : null;
}

/**
 * The options of an "Answer Options (full)" cell, when it is a clean lettered
 * list ("A) x" on its own lines, A first, no gaps). Anything else is left alone
 * rather than guessed at: a wrong option in front of students is worse than a
 * question waiting as a draft.
 */
function parseLetteredOptions(text: string): string[] | null {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length < 2 || lines.length > 5) return null;

  const options: string[] = [];
  for (const [index, line] of lines.entries()) {
    // Typed on a Russian keyboard the letters look the same. Here В can only
    // be B, because it has to be the second line.
    const match = /^\(?([A-Ea-eАВСЕавсе])[).]\s*(.+)$/.exec(line);
    if (!match || latinLetters(match[1].toUpperCase()).replace("В", "B").charCodeAt(0) - 65 !== index) return null;
    options.push(match[2].trim());
  }
  return options;
}

/** A Subtopic cell, folded (see fold), that names the kind of question rather than a subtopic. */
const subtopicTypeWords =
  /^\s*(multiple[\s-]choice|multiple[\s-]answers?|short[\s-]answer|open[\s-](response|ended|answer|question)|written[\s-](answer|response)|открытый[\s-](ответ|вопрос)|развернутый[\s-]ответ|письменный[\s-]ответ|(yazili[\s-])?aciq[\s-](cavab|sual)|yazili[\s-]cavab)\s*$/;

/**
 * Whether a note in the Image column says the question comes with a picture
 * ("Original printed image", "Рис. 5", "ŞƏKİL", "yes"), as opposed to where its
 * page was scanned ("Scans: 05.04.2026 · C · p. 5"), a maybe ("Illustrations
 * from the original XLSM (if present)"), a no, or a page number.
 *
 * A note that is none of those counts as a promise. Taking it for "no picture"
 * put questions about a drawing into tests without the drawing.
 */
function picturePromised(note: string): boolean {
  // Only the capital İ is swapped first: lowercasing the Azerbaijani way would
  // turn "PICTURE" into "pıcture".
  const text = note.trim().replace(/İ/g, "i").toLowerCase();
  if (/if present|^scans?:/.test(text)) return false;
  if (/^(no|none|not|without|нет|без|yox)([\s.,!]|$)|yox(dur)?\.?$|^n\s*\/\s*a$|^şəkilsiz/.test(text)) return false;
  if (/picture|image|scan crop|embedded|diagram|figure|drawing|chart|рисун|чертёж|чертеж|схем|şəkil|təsvir|cədvəl/.test(text)) return true;
  return !/^[\d\s.,;:–—-]*$|^(p|pp|page|pages|стр|страница|с|səh|səhifə)[.\s]*\d[\d\s.,–-]*$/.test(text);
}

/** Whether a correct-answer cell says the official key leaves this question out. */
const keyNotPublished = (raw: string) => /не опубликован|нет ключа|not published|açıqlanmayıb/i.test(raw);

/**
 * A sign typed where an answer is still to come, or an error of the
 * spreadsheet's own. A fixed list, and only for questions without options:
 * "nothing but signs" would also take right answers such as ">".
 */
const noAnswerYet = (raw: string) =>
  /^([-–—]+|\.+|…+|\?+|n\/a|#(ref|n\/a|value|div\/0|name|null|num|error|spill|calc)[!?]?)$/i.test(raw.trim());

/** Something that keeps a question out of tests: the row's error without keepDrafts, the draft's reason with it. */
export interface Problem {
  error: string;
  reason: string;
}

/**
 * Whether an answer cell holds an answer at all, for a question that already
 * has one: blank, "not published" and "-" leave the saved answer as it is.
 */
export function givesAnswer(rawAnswer: string, type: QuestionType): boolean {
  return rawAnswer.length > 0 && !keyNotPublished(rawAnswer) && (hasOptions(type) || !noAnswerYet(rawAnswer));
}

/**
 * The answer cell read against the question's options.
 *
 * `options` is the filled-in ones and `optionCells` the columns as they are in
 * the sheet (see resolveCorrectAnswer). `ambiguous` marks the one problem that
 * keeps a row out even as a draft.
 */
export function readAnswer(
  rawAnswer: string,
  question: { subjectId: string; type: QuestionType; options: string[]; optionCells: string[] }
): { answer: string } | (Problem & { ambiguous?: true }) {
  const { type, options } = question;
  const cells = hasOptions(type) ? question.optionCells : [];
  const noMatch = `Correct answer "${rawAnswer}" does not match any of the options.`;
  const nothingYet = {
    error: noMatch,
    reason: type === "open-ended" ? "written answer has no marking guide yet" : "no correct answer in the key yet"
  };

  if (type !== "multiple-select" && isAmbiguousLetterAnswer(rawAnswer, cells)) {
    const letter = rawAnswer.toUpperCase();
    const error = `Correct answer "${rawAnswer}" could be option ${letter} or the option that reads "${rawAnswer}". Write the right option's letter in brackets instead, such as "(${letter})".`;
    return { error, reason: error, ambiguous: true };
  }

  if (keyNotPublished(rawAnswer)) {
    return {
      error: `Correct answer "${rawAnswer}" says the key is not published, so there is no answer to save.`,
      reason:
        type === "open-ended"
          ? "written answer has no marking guide: the official key does not publish one"
          : "key not published: the official key does not give this answer"
    };
  }

  if (!hasOptions(type)) {
    if (rawAnswer.length === 0) return nothingYet;
    if (noAnswerYet(rawAnswer)) return { ...nothingYet, error: `Correct answer "${rawAnswer}" is not an answer.` };
    if (type === "short-answer" && question.subjectId === "math" && excelTurned([rawAnswer]) !== null) {
      return excelProblem(rawAnswer);
    }
    return { answer: rawAnswer };
  }

  const russianB =
    `the answer "${rawAnswer}" has the Russian letter В, which could mean option B or the third option; ` +
    "type the letter on an English keyboard";

  if (type === "multiple-select") {
    const letters = parseAnswerLetters(rawAnswer);
    const chosen = letters?.map((letter) => cells[letter.charCodeAt(0) - 65] ?? "") ?? [];
    if (letters !== null && chosen.every((option) => option.length > 0)) {
      return { answer: encodeAnswerSet(options, chosen) };
    }
    return {
      error: noMatch,
      reason:
        rawAnswer.length === 0
          ? "no correct answers ticked yet"
          : /^[A-EАВСЕ\s,;/&+.()]+$/i.test(rawAnswer) && /в/i.test(rawAnswer)
            ? russianB
            : `the correct answers "${rawAnswer}" are not letters of options that exist (write them like A, D)`
    };
  }

  const whole = resolveCorrectAnswer(rawAnswer, cells);
  if (whole !== null) return { answer: whole };
  // "C — sentence 4": the key's letter, then a note on why. Only a capital
  // letter followed by a dash and more text counts, and only when the whole
  // cell is not an option itself ("A - level exam").
  const annotated = /^\(?([A-EАСЕ])\)?\s*[—–-]\s+\S/.exec(rawAnswer);
  const letterOnly = annotated ? resolveCorrectAnswer(annotated[1], cells) : null;
  if (letterOnly !== null) return { answer: letterOnly };

  if (rawAnswer.length === 0) return nothingYet;
  const letter = /^\(?([a-eA-EАСЕасе])\)?[.)]?$/.exec(rawAnswer);
  if (letter) {
    const name = latinLetters(letter[1]).toUpperCase();
    return { error: noMatch, reason: `the key says ${name} but option ${name} is empty` };
  }
  if (/^\(?[Вв]\)?[.)]?$/.test(rawAnswer)) return { error: noMatch, reason: russianB };
  if (/^\d+\.\d+$/.test(rawAnswer)) return { error: noMatch, reason: excelDecimal(rawAnswer) };
  return { error: noMatch, reason: `the key "${rawAnswer}" does not match any option` };
}

/** Excel's own doing: an answer typed as 1,4 arrives as the number 1.4. */
export const excelDecimal = (raw: string) => `Excel turned the answer ${raw.replace(".", ",")} into ${raw}; check the key`;

/** The draft reason for a value that reads like a date or time in a maths row. */
export function excelProblem(value: string): Problem {
  const reason = `"${value}" looks like a fraction or ratio that Excel turned into a date or time; format the column as Text and type it again (a real date or time can be typed in the admin form)`;
  return { error: `${reason}.`, reason };
}

/**
 * One row that came through the import, in the same order as `drafts`, with what
 * a draft itself does not carry.
 */
export interface ImportedRow {
  row: number;
  /** `draft` when something is still missing: options, the key, the passage text. */
  status: QuestionStatus;
  /** Why a row is a draft, in plain English, or null for a ready row. */
  reason: string | null;
  subtopic: string | null;
  /** What the row's own cells hold, for joining it with the question in the bank it updates (see importPlan.ts). */
  cells: SheetCells;
  /** The paper the row says it comes from, as far as it does. */
  paper: Paper;
  /** The question's number on the paper, or null. */
  number: number | null;
  /** Keys an earlier version of the import, or the seed files, gave this same question. */
  earlierRefs: string[];
  /** Why the row has no key although it names its paper, or null. */
  keyProblem: string | null;
  /**
   * What stops the row when unfinished rows are not kept, or null. Only the
   * question in the bank it corrects can already have what it is missing.
   */
  problem: string | null;
  /** The question's paper and number ("dim-2026-04-05-az-c:q37"), or null when the sheet gives no date, variant and Q#. */
  externalRef: string | null;
  /** The sheet's id of the passage the question is about ("05-P1"), or null. */
  passageRef: string | null;
  /** Ids an earlier version of the import, or a look-alike letter, gave the same text, when it is known by its title. */
  earlierPassageRefs: string[];
  /** Where the question comes among the questions on that passage, counted from 1. */
  passageOrder: number | null;
  /** True when the passage is known by its title, in a sheet with no Passage ID column. */
  passageByTitle: boolean;
  /** The row that carried the passage's text and was skipped, when no other row has the text. */
  lostTextRow: number | null;
}

/** Which paper a row or a passage is from. Blank where the sheet does not say. */
export interface Paper {
  /** "2026-04-05" */
  date: string;
  sector: string;
  variant: string;
}

/** The columns a row can leave blank without that meaning "none". */
export type OptionalCell = "difficulty" | "marks" | "explanation" | "paperYear" | "source" | "subtopic";

/** One row's cells, before anything is filled in for the ones left blank. */
export interface SheetCells {
  /** Whether the sheet says what kind of question it is, rather than that being worked out. */
  typeGiven: boolean;
  /** Set when the kind was guessed from the answer, which an admin has to confirm. */
  guess: Problem | null;
  /** The filled-in options, and the option columns with their blanks. */
  options: string[];
  optionCells: string[];
  rawAnswer: string;
  /** What the Image column says when it promises a picture without a link. */
  pictureNote: string | null;
  /** A text, or a title, that cannot be tied to a passage. */
  textProblem: Problem | null;
  filled: ReadonlySet<OptionalCell>;
}

/** A passage a question row carries the text of, to be created or updated by its sheet id. */
export interface ImportedPassage {
  row: number;
  externalRef: string;
  draft: PassageDraft;
  /** False when the sheet has no subject column and the subject is a guess. */
  subjectGiven: boolean;
  /** Which of these the sheet filled in; the rest of an existing passage stays as it is. */
  given: { title: boolean; source: boolean; paperYear: boolean };
  paper: Paper;
}

export interface ImportOptions {
  /**
   * Save a row that is missing something (options, a published key, the
   * passage text) as a draft instead of leaving it out. Off by default, so an
   * import behaves as it always did unless the caller asks.
   */
  keepDrafts?: boolean;
  /**
   * The rows go through planImport next, which knows the bank. Without
   * keepDrafts an unfinished row with a key is then left to it (see
   * ImportedRow.problem), since its question may have the missing part already.
   */
  joinsBank?: boolean;
  /**
   * Which image_url values are links to a picture, as the admin form's own
   * save does (see pictureLinks.ts). Without it only https:// links are taken.
   */
  pictureLinks?: PictureLinkRules;
}

/**
 * Reads a sheet of questions. See ImportOptions for the two settings.
 *
 * With keepDrafts, a row that has a subject, a topic and question text but is
 * not yet answerable comes through with status "draft" and a reason, instead of
 * being reported as an error. Rows that cannot be a question at all (no text,
 * unknown subject, a bad year) are errors either way.
 */
export function importQuestionsFromCsv(csv: string, options: ImportOptions = {}): ImportResult {
  const pictureLinks = options.pictureLinks ?? httpsPicturesOnly;
  const keepDrafts = options.keepDrafts === true;
  const joinsBank = options.joinsBank === true;
  const { rows, unterminatedRow } = readSheetRows(csv);
  const drafts: QuestionDraft[] = [];
  const draftRows: number[] = [];
  const imported: ImportedRow[] = [];
  let passages: ImportedPassage[] = [];
  const exampleRows: number[] = [];
  const errors: ImportRowError[] = [];
  const done = (extra: Partial<ImportResult> = {}): ImportResult => ({
    drafts,
    draftRows,
    rows: imported,
    passages,
    exampleRows,
    errors,
    ...extra
  });

  if (unterminatedRow !== undefined) {
    errors.push({
      row: unterminatedRow,
      message: `A quote opened in this row is never closed, so this row and the ones after it were not read. Close the quote, or remove it if it is part of the text.`
    });
  }

  if (rows.length === 0) {
    if (errors.length > 0) return done();
    errors.push({ row: 0, message: "The pasted text was empty." });
    return done();
  }

  const [headerRow, ...dataRows] = rows;
  const mapping = mapHeaders(headerRow.cells);

  const missing = ["subjectId", "topicId", "prompt", "correctAnswer"].filter(
    (field) => mapping[field] === undefined
  );

  if (missing.length > 0) {
    // Named as the sheet names them (the first of each field's aliases), not
    // by the field names inside this file: "subjectId, topicId" meant nothing
    // to someone looking at a spreadsheet.
    const columns = missing.map((field) => headerAliases[field][0]);

    errors.push({
      row: headerRow.row,
      message: `Missing column(s): ${columns.join(", ")}. The header row needs at least subject, topic, question and correct_answer.`
    });
    return done({ headerProblem: true });
  }

  // A header with nothing under it imported nothing and said only "Imported 0
  // questions.", with no reason. Blank rows are gone by now, so a header with
  // only those below it is the same. A quote left open below the header has
  // already said why its rows were not read.
  if (dataRows.length === 0 && errors.length === 0) {
    errors.push({ row: headerRow.row, message: "There are no question rows under the header row." });
    return done({ headerProblem: true });
  }

  const cell = (row: string[], field: string): string => {
    const columnIndex = mapping[field];
    if (columnIndex === undefined) return "";
    return (row[columnIndex] ?? "").trim();
  };

  // The Q# of each row that is on a passage, to put the questions in order.
  const orderKeys: Array<number | null> = [];
  /** The first text of each passage in the sheet, and the rows whose text went with the row. */
  const passageTexts = new Map<string, { row: number; text: string }>();
  const lostTexts = new Map<string, number>();

  // Each row carries the number the spreadsheet shows beside it (see readSheetRows).
  dataRows.forEach(({ row: rowNumber, cells: row }) => {
    const prompt = cell(row, "prompt");
    if (isTemplateExample(prompt, cell(row, "source"))) {
      exampleRows.push(rowNumber);
      return;
    }

    // Only the subjects the site has. Any other text used to be stored as a
    // subject of its own, which put "Maths 1" and "Physics 1" chips beside the
    // real ones in the test builder with no admin filter that could reach them.
    const rawSubject = cell(row, "subjectId");
    const subjectId = resolveSubject(rawSubject);

    const rawDate = cell(row, "date");
    const date = parseSheetDate(rawDate);
    const rawNumber = cell(row, "number");
    const number = parseQuestionNumber(rawNumber);
    const sector = cell(row, "sector");
    const variant = cell(row, "variant");
    const paper: Paper = { date: date?.iso ?? "", sector, variant };

    // Blank means the year is not known, unless the sheet gives the paper's
    // date, which then says it. Held to the rule the admin form applies below.
    const rawYear = cell(row, "paperYear");
    const paperYear = rawYear.length === 0 ? (date?.year ?? null) : parseWholeNumber(rawYear);
    const yearIsValid = paperYear === null || isWholeNumberWithin(paperYear, paperYearLimits);

    // The passage the question is about. The first row of a passage that
    // carries its text creates or updates it; the others only point at it.
    // Read before the rest of the row, so a mistake in one cell of the row
    // that carries the text does not take the text from all its questions.
    //
    // The one-table sheet has no passage id: it puts the title (and the text,
    // on the first row or on every row) on each question about it. There the
    // passage is known by its paper and title ("2026-04-05-az-c:bir-xatirə"),
    // so the rows that share a title are one passage, and importing the sheet
    // again updates it. Only when the sheet has no Passage ID column, so a
    // sheet that has one keeps working exactly as before.
    const passageTitleCell = cell(row, "passageTitle");
    const body = cell(row, "passageBody");
    const passageByTitle = mapping.passageRef === undefined;
    const passageRefWith = (letters: (value: string) => string) =>
      passageByTitle && passageTitleCell.length > 0
        ? [date?.iso ?? "", letters(sector), letters(variant)].filter((part) => part.length > 0).join("-") +
          (date || sector || variant ? ":" : "") +
          titleSlug(passageTitleCell)
        : null;
    let passageRef = cell(row, "passageRef") || passageRefWith(slugOf) || null;
    const earlierPassageRefs = [passageRefWith(latinSlugOf), passageRefWith(lookAlike)].flatMap((ref) =>
      ref !== null && ref !== passageRef ? [ref] : []
    );

    // A text that cannot be tied to a passage used to be thrown away without a
    // word, and the question went into tests without it.
    let textProblem: string | null = null;
    if (passageRef === null && body.length > 0) {
      textProblem = passageByTitle
        ? "this row has a text but no Passage Title or Passage ID"
        : "this row has a text but no Passage ID";
    } else if (passageRef === null && passageTitleCell.length > 0) {
      textProblem = "this row has a Passage Title but no Passage ID";
    } else if (passageRef !== null && body.length > 0) {
      // The same text on every row is allowed, whatever its spaces and line breaks.
      const text = squeezed(body);
      const first = passageTexts.get(passageRef);
      if (first && first.text !== text) {
        textProblem = `row ${first.row} has a different text under the same ${passageByTitle ? "Passage Title" : "Passage ID"}`;
        passageRef = null;
      } else if (!first && subjectId === null) {
        if (!lostTexts.has(passageRef)) lostTexts.set(passageRef, rowNumber);
      } else if (!first && body.length > passageLimits.bodyMax) {
        errors.push({
          row: rowNumber,
          message: `Passage ${passageRef} is longer than ${passageLimits.bodyMax} characters, so it was not saved.`
        });
      } else if (!first && subjectId !== null) {
        passageTexts.set(passageRef, { row: rowNumber, text });
        const source = cell(row, "source");
        passages.push({
          row: rowNumber,
          externalRef: passageRef,
          subjectGiven: true,
          given: {
            title: passageTitleCell.length > 0,
            source: date !== null || source.length > 0,
            paperYear: paperYear !== null && yearIsValid
          },
          paper,
          draft: {
            subjectId,
            title: (passageTitleCell || passageRef).slice(0, passageLimits.titleMax),
            body,
            paperYear: yearIsValid ? paperYear : null,
            source: date
              ? [`DİM ${date.display}`, sector ? `${sector} sector` : "", variant ? `Variant ${variant}` : ""]
                  .filter((part) => part.length > 0)
                  .join(", ")
              : source || null
          }
        });
      }
    }

    if (prompt.length === 0) {
      errors.push({ row: rowNumber, message: "Question text is empty." });
      return;
    }

    // Having the column is not the same as having the value. A question with no
    // subject or no topic is not a question anyone can ever be asked: the
    // builder filters on both, so it sits in the bank unreachable and uncounted.
    // Saying so is the difference between a row that failed and a row that
    // vanished.
    if (rawSubject.length === 0) {
      errors.push({ row: rowNumber, message: "Subject is empty." });
      return;
    }

    if (subjectId === null) {
      errors.push({
        row: rowNumber,
        message: `Subject "${rawSubject}" is not one of ${subjects.map((subject) => subject.id).join(", ")}.`
      });
      return;
    }

    const rawTopic = cell(row, "topicId");
    if (rawTopic.length === 0) {
      errors.push({ row: rowNumber, message: "Topic is empty." });
      return;
    }
    // A topic's name means the topic: "Functions and Graphs" is `functions`,
    // and Nihad's "Azərbaycan dili / Qrammatika" is `grammar`. Only a topic the
    // subject does not have becomes a new id.
    const topicId = resolveTopic(rawTopic, subjectId);
    // Held to the length a test can ask for, as the admin form is: a longer
    // topic would import but never be drawn into a paper.
    if (topicId.length > testScopeLimits.maxIdLength) {
      errors.push({ row: rowNumber, message: `Topic is longer than ${testScopeLimits.maxIdLength} characters.` });
      return;
    }

    // What is still missing on this row, in words. Without keepDrafts the same
    // problem is an error and the row stops, unless its key can lead to a
    // question in the bank that has the missing part (see planImport).
    const reasons: string[] = [];
    let problem: string | null = null;
    const mayBeInBank = joinsBank && date !== null && number !== null && slugOf(sector).length > 0 && slugOf(variant).length > 0;
    const incomplete = ({ error, reason }: Problem): boolean => {
      if (!keepDrafts && !mayBeInBank) {
        errors.push({ row: rowNumber, message: error });
        return true;
      }
      if (!keepDrafts) problem ??= error;
      reasons.push(reason);
      return false;
    };

    const optionCells = [
      cell(row, "optionA"),
      cell(row, "optionB"),
      cell(row, "optionC"),
      cell(row, "optionD"),
      cell(row, "optionE")
    ];

    // The "Answer Options (full)" column is a second place for the options,
    // used only when the A to E columns are empty and the text is a clean
    // lettered list. Otherwise it is read for what it says about the kind of
    // question: a written answer, a short answer, or a list of choices.
    const fullOptions = (mapping.optionsFull === undefined ? "" : (row[mapping.optionsFull] ?? "")).trim();
    let hint: OptionsHint = null;
    if (optionCells.every((option) => option.length === 0) && fullOptions.length > 0) {
      const lettered = parseLetteredOptions(fullOptions);
      if (lettered) {
        lettered.forEach((option, index) => {
          optionCells[index] = option;
        });
      } else if (/open-ended|yazılı açıq cavab/i.test(fullOptions)) {
        hint = "open-ended";
      } else if (/short-answer|short answer/i.test(fullOptions)) {
        hint = "short-answer";
      } else {
        hint = "choices";
      }
    }
    const options = optionCells.filter((option) => option.length > 0);

    const rawAnswer = cell(row, "correctAnswer");
    // The one-table Azerbaijani sheet has no type column and writes the kind of
    // question in Subtopic instead ("Multiple choice", "Open response"). Read
    // there as the type, it is not kept as a subtopic, where it would only
    // repeat what the question's type already says.
    const subtopicType = cell(row, "type").length === 0 && subtopicTypeWords.test(fold(cell(row, "subtopic")));
    const named = kindOf(subtopicType ? cell(row, "subtopic") : cell(row, "type"));
    const stated = named ?? (options.length < 2 && hint !== "choices" ? hint : null);

    // No kind, and no options either: worked out from the answer. A letter on
    // its own is the key of a choice question whose options were forgotten,
    // and a marking guide belongs to a written question. Both are drafts, since
    // as short answers they marked every student wrong. Everything else without
    // options is a short answer, as it always was.
    let type: QuestionType;
    let guess: Problem | null = null;
    if (stated !== null) {
      type = stated;
    } else if (options.length >= 2 || hint === "choices" || bareLetter.test(rawAnswer)) {
      type = "multiple-choice";
    } else if (options.length === 0 && readsLikeGuide(rawAnswer)) {
      type = "open-ended";
      guess = {
        error: `Correct answer reads like a marking guide, but nothing says this is a written question. Write open-ended in the type column.`,
        reason:
          "the answer reads like a marking guide, but nothing says this is a written question: write open-ended in the Type column, or choose the kind in the admin form"
      };
    } else {
      type = "short-answer";
    }
    const choiceType = hasOptions(type);

    // Held to the same rule as the admin form: two options reading the same
    // would both be marked right, or both wrong.
    const repeated = choiceType ? repeatedOption(options) : null;
    if (repeated !== null) {
      errors.push({ row: rowNumber, message: `Two options are the same ("${repeated}"). Each option has to be different.` });
      return;
    }

    // A question that lists its choices (the type column says so, or the key is
    // a letter) but has fewer than two of them cannot be answered yet.
    let correctAnswer = "";
    if (choiceType && options.length < 2) {
      if (incomplete(noOptionsYet(type))) return;
      // Choices listed as 1) 2) 3) with a key of "1.4": Excel's doing, and said
      // so rather than only "no options".
      if (/^\d+\.\d+$/.test(rawAnswer)) reasons.push(excelDecimal(rawAnswer));
    } else {
      const read = readAnswer(rawAnswer, { subjectId, type, options, optionCells });
      if ("answer" in read) {
        correctAnswer = read.answer;
      } else if (read.ambiguous) {
        errors.push({ row: rowNumber, message: read.error });
        return;
      } else if (incomplete(read)) {
        return;
      }
      const turned = choiceType && subjectId === "math" ? excelTurned(options) : null;
      if (turned !== null && incomplete(excelProblem(turned))) return;
      if (guess !== null && incomplete(guess)) return;
    }

    const unlinked: Problem | null =
      textProblem === null
        ? null
        : { error: `${textProblem[0].toUpperCase()}${textProblem.slice(1)}, so the question would be shown without it.`, reason: textProblem };
    if (unlinked !== null && incomplete(unlinked)) return;

    const rawDifficulty = cell(row, "difficulty");
    const difficulty = parseDifficulty(rawDifficulty);
    if (rawDifficulty.length > 0 && !difficulty) {
      errors.push({
        row: rowNumber,
        message: `Difficulty "${rawDifficulty}" is not easy, medium or hard.`
      });
      return;
    }

    // Blank means one mark, which is what the paper means by saying nothing.
    // A value that is there but nonsense is a mistake worth reporting rather
    // than quietly rounding to one.
    const rawMarks = cell(row, "marks");
    const marks = rawMarks.length === 0 ? markLimits.min : parseWholeNumber(rawMarks);

    // Digits only rather than parseInt: "2.5" and "3 marks" are mistakes worth
    // reporting, not values to round down to something plausible. The ceiling is
    // the one the admin form and the API already enforce, so a cell typed into
    // the wrong column cannot quietly weight one question above the whole paper.
    if (!isWholeNumberWithin(marks, markLimits)) {
      errors.push({
        row: rowNumber,
        message: `Marks "${rawMarks}" is not a whole number between ${markLimits.min} and ${markLimits.max}.`
      });
      return;
    }

    // A year that is there is held to the rule the admin form and the API
    // apply, like marks above: parseInt read "2024.5" as 2024 and "20 24" as
    // 20, and a number too big for the column failed the whole import instead
    // of this one row.
    if (!yearIsValid) {
      errors.push({
        row: rowNumber,
        message: `Paper year "${rawYear}" is not a year between ${paperYearLimits.min} and ${paperYearLimits.max}.`
      });
      return;
    }

    // A link to the picture, never the picture's file name. "diagram1.png"
    // imported as ready showed students a broken picture, and a written
    // answer on it could never be marked. Kept written out in full, as the
    // admin form's save keeps it.
    //
    // Nihad's workbooks use their Image column for a note in words instead
    // ("Scans: 05.04.2026 · C · p. 5", "Original printed image"). A note is
    // not a link, and refusing it refused all 198 rows of the one-table sheet.
    // So words with spaces and no "://" are read as a note: one that says the
    // question has a picture keeps it a draft until the picture is attached in
    // the admin form; one that only says where the page was found is ignored.
    // A file name ("diagram1.png", "picture 3.jpg") ends in an image type and
    // is still refused, spaces or not.
    const imageCell = cell(row, "imageUrl");
    // A single word ("picture") is a note too; a word with a dot or slash in
    // it ("site.com/q5") was meant as an address, and is refused as one.
    const imageIsNote =
      imageCell.length > 0 &&
      (/\s/.test(imageCell) || !/[./]/.test(imageCell) || /^n\/a$/i.test(imageCell)) &&
      !imageCell.includes("://") &&
      // "javascript:..." or "data:...", but not a note like "Scans: 05.04.2026".
      !/^[a-z][a-z0-9+.-]*:\S/i.test(imageCell) &&
      !/\.(png|jpe?g|gif|webp|svg|bmp|tiff?|heic)$/i.test(imageCell);
    const pictureNote = imageIsNote && picturePromised(imageCell) ? imageCell : null;
    if (pictureNote !== null) {
      const missing = incomplete({
        error: `Image says "${imageCell}" but there is no link to the picture. Leave Image empty, import the question, and attach the picture in the admin form.`,
        reason: needsPicture(pictureNote)
      });
      if (missing) return;
    }
    const rawImageUrl = imageIsNote ? "" : imageCell;
    const picture = rawImageUrl.length > 0 ? checkPictureLink(rawImageUrl, pictureLinks) : null;
    if (picture !== null && "problem" in picture) {
      errors.push({
        row: rowNumber,
        message:
          picture.problem === "inline-with-storage"
            ? "image_url holds a picture itself (a data: link), which only works while no Supabase storage is connected. Leave image_url empty and add the picture in the admin form."
            : `image_url "${quotedLink(rawImageUrl)}" is not a full link starting with https://. Put the picture's full link there, or leave image_url empty and add the picture in the admin form.`
      });
      return;
    }
    const imageUrl = picture === null ? null : picture.link;

    const draftOptions = choiceType ? options : [];

    // The other languages, each only if the sheet gave it something. A language
    // with the question text left blank but options or an explanation filled in
    // is a mistake worth naming, not a translation to guess the text of.
    const translations: QuestionTranslations = {};
    let translationError: string | null = null;

    for (const language of importLanguages) {
      const translatedPrompt = cell(row, translatedField("prompt", language.id));
      const translatedOptions = (["optionA", "optionB", "optionC", "optionD", "optionE"] as const)
        .map((field) => cell(row, translatedField(field, language.id)))
        .filter((option) => option.length > 0);
      const translatedExplanation = cell(row, translatedField("explanation", language.id));
      // Only a short answer has an answer that reads differently by language.
      // For multiple choice the column usually repeats the letter, which the
      // position of the options already says.
      const translatedAnswer =
        type === "short-answer" ? cell(row, translatedField("correctAnswer", language.id)) : "";

      if (
        translatedPrompt.length === 0 &&
        translatedOptions.length === 0 &&
        translatedExplanation.length === 0 &&
        translatedAnswer.length === 0
      ) {
        continue;
      }

      if (translatedPrompt.length === 0) {
        translationError = `The ${languageNames[language.id]} translation has no question text.`;
        break;
      }

      const translation: QuestionTranslation = { prompt: translatedPrompt };
      if (translatedOptions.length > 0) translation.options = translatedOptions;
      if (translatedExplanation.length > 0) translation.explanation = translatedExplanation;
      if (translatedAnswer.length > 0) translation.correctAnswer = translatedAnswer;
      translations[language.id] = translation;
    }

    // The same rules the admin form is held to: options in step with the
    // question's own, and only for a subject that follows the site language.
    // A row still waiting on its options or key is checked when it is finished
    // in the admin form, where the rest of it is there to compare against.
    if (reasons.length === 0) {
      translationError ??=
        translationProblems({ subjectId, type, options: draftOptions, correctAnswer, translations })[0]?.message ?? null;
    }

    if (translationError) {
      errors.push({ row: rowNumber, message: translationError });
      return;
    }

    // Where the question comes from, in words and as a key. The key is what
    // lets the same sheet be imported again to fix a row: a row whose key is
    // already in the bank updates that question rather than adding a second.
    let source = cell(row, "source") || null;
    if (date) {
      source = [
        `DİM ${date.display}`,
        sector ? `${sector} sector` : "",
        variant ? `Variant ${variant}` : "",
        number !== null ? `Q${number}` : ""
      ]
        .filter((part) => part.length > 0)
        .join(", ");
    }
    const keyed = (sectorPart: string, variantPart: string) =>
      date && number !== null && sectorPart.length > 0 && variantPart.length > 0
        ? `dim-${date.iso}-${sectorPart}-${variantPart}:q${number}`
        : null;
    const externalRef = keyed(slugOf(sector), slugOf(variant));
    // The seed files name the paper without its sector ("dim-2026-04-12-variant-a:q13").
    const earlierRefs = [
      keyed("variant", slugOf(variant)),
      keyed("variant", lookAlike(variant)),
      keyed(latinSlugOf(sector), latinSlugOf(variant))
    ].flatMap((ref) => (ref !== null && ref !== externalRef ? [ref] : []));

    // A row that names its paper is meant to be sent again, so it is told when
    // that cannot work. A sheet that says nothing about a paper is not.
    let keyProblem: string | null = null;
    if (externalRef === null && (rawDate.length > 0 || variant.length > 0)) {
      const part = (name: string, raw: string, read: boolean) =>
        raw.length === 0 ? [`${name} is empty`] : read ? [] : [`${name} "${raw}" could not be read`];
      keyProblem = [
        ...part("Date", rawDate, date !== null),
        ...part("Sector", sector, slugOf(sector).length > 0),
        ...part("Variant", variant, slugOf(variant).length > 0),
        ...part("the question number", rawNumber, number !== null)
      ].join(", ");
    }

    const filled = new Set<OptionalCell>();
    const subtopic = subtopicType ? null : cell(row, "subtopic") || null;
    if (difficulty !== null) filled.add("difficulty");
    if (rawMarks.length > 0) filled.add("marks");
    if (cell(row, "explanation").length > 0) filled.add("explanation");
    if (paperYear !== null) filled.add("paperYear");
    if (source !== null) filled.add("source");
    if (subtopic !== null) filled.add("subtopic");

    orderKeys.push(number);
    draftRows.push(rowNumber);
    imported.push({
      row: rowNumber,
      status: pictureNote !== null ? "image-pending" : reasons.length > 0 ? "draft" : "ready",
      reason: reasons.length > 0 ? reasons.join("; ") : null,
      subtopic,
      cells: { typeGiven: stated !== null, guess, options, optionCells, rawAnswer, pictureNote, textProblem: unlinked, filled },
      paper,
      number,
      earlierRefs,
      keyProblem,
      problem,
      externalRef,
      passageRef,
      earlierPassageRefs,
      passageOrder: null,
      passageByTitle,
      lostTextRow: null
    });
    drafts.push({
      subjectId,
      topicId,
      difficulty: difficulty ?? "medium",
      type,
      prompt,
      options: draftOptions,
      correctAnswer,
      marks,
      explanation: cell(row, "explanation"),
      imageUrl,
      paperYear,
      source,
      translations,
      passageId: null,
      passageOrder: null
    });
  });

  // Only the texts a question here is about: the row that carried one may have
  // been left out, and with it the only question on it.
  const wantedPassages = new Set(imported.map((entry) => entry.passageRef));
  passages = passages.filter((passage) => wantedPassages.has(passage.externalRef));
  for (const entry of imported) {
    if (entry.passageRef !== null && !passageTexts.has(entry.passageRef)) {
      entry.lostTextRow = lostTexts.get(entry.passageRef) ?? null;
    }
  }

  // Questions on one passage are served in the order of their numbers. Counted
  // from 1 within the passage, so it does not matter that the paper numbers
  // them 37 to 46; a row with no number follows the numbered ones, in sheet order.
  const byPassage = new Map<string, number[]>();
  imported.forEach((entry, index) => {
    if (entry.passageRef === null) return;
    byPassage.set(entry.passageRef, [...(byPassage.get(entry.passageRef) ?? []), index]);
  });
  for (const indexes of byPassage.values()) {
    indexes
      .sort((a, b) => (orderKeys[a] ?? Number.MAX_SAFE_INTEGER) - (orderKeys[b] ?? Number.MAX_SAFE_INTEGER) || a - b)
      .forEach((index, position) => {
        imported[index].passageOrder = position + 1;
      });
  }

  return done();
}

/** A text without its spaces and line breaks, to tell whether two are the same. */
export const squeezed = (text: string) => text.replace(/\s+/g, "");

export function noOptionsYet(type: QuestionType): Problem {
  return {
    error:
      type === "multiple-select"
        ? "Multiple select needs at least two options in option_a / option_b."
        : "Multiple choice needs at least two options in option_a / option_b.",
    reason: "no options yet: the A to E columns are empty and the options could not be read from Answer Options (full)"
  };
}

export const needsPicture = (note: string | null) =>
  `needs its picture${note === null ? "" : ` ("${note}")`}: attach it in the admin form, or tick there that it needs none`;

/**
 * What makes two questions the same question: subject, topic, type, the text
 * and the options, ignoring capitals and runs of spaces.
 *
 * Pasting a sheet a second time, after fixing the rows that failed the first
 * time, used to import every good row again. Difficulty, marks and the answer
 * are left out on purpose: a row that differs only there is the same question
 * typed twice, and the copy in the bank is the one to edit.
 */
export function questionKey(question: Pick<QuestionDraft, "subjectId" | "topicId" | "type" | "prompt" | "options">): string {
  const tidy = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
  return JSON.stringify([question.subjectId, question.topicId, question.type, tidy(question.prompt), question.options.map(tidy)]);
}

/**
 * The drafts that are not already in the bank, and the rows of the ones that
 * were left out because they are (or repeat an earlier row of the same paste).
 */
export function withoutDuplicates(
  result: Pick<ImportResult, "drafts" | "draftRows">,
  bank: Array<Parameters<typeof questionKey>[0]>
): { drafts: QuestionDraft[]; duplicateRows: number[] } {
  const seen = new Set(bank.map(questionKey));
  const drafts: QuestionDraft[] = [];
  const duplicateRows: number[] = [];

  result.drafts.forEach((draft, index) => {
    const key = questionKey(draft);
    if (seen.has(key)) {
      duplicateRows.push(result.draftRows[index]);
      return;
    }
    seen.add(key);
    drafts.push(draft);
  });

  return { drafts, duplicateRows };
}

export interface PassageImportResult {
  passages: ImportedPassage[];
  errors: ImportRowError[];
  headerProblem?: true;
}

const passageHeaderAliases: Record<string, string[]> = {
  ref: ["id_текста", "passage_id", "passage_ref", "passageid", "ref", "id"],
  title: ["название", "title", "passage_title", "name"],
  body: ["полный_текст_/_перепечатка", "полный_текст", "passage_text", "passage_body", "text", "body", "passage"],
  date: ["дата", "date"],
  variant: ["вариант", "variant"],
  sector: ["sector", "сектор"],
  subject: ["subject", "предмет"]
};

/** Columns only a sheet of questions has. A sheet with one of them is questions, not passages. */
const questionOnlyHeaders = [
  "question",
  "prompt",
  "question_text",
  "question_(original_az)",
  "question_(original)",
  "correct_answer",
  "correct_answer_(dim)",
  "correct_answer_(official)",
  "correctanswer"
];

function passageColumns(headerCells: string[]): Record<string, number> {
  const mapping: Record<string, number> = {};
  headerCells.forEach((raw, columnIndex) => {
    const header = normalizeHeader(raw);
    for (const [field, aliases] of Object.entries(passageHeaderAliases)) {
      if (aliases.includes(header) && mapping[field] === undefined) mapping[field] = columnIndex;
    }
  });
  return mapping;
}

/**
 * Whether a pasted sheet is a list of reading passages (Nihad's "Reading texts"
 * sheet, or English passage_id, title, text) rather than questions: it has a
 * passage id column and a text column, and no question or answer column.
 */
export function looksLikePassageSheet(csv: string): boolean {
  const first = readSheetRows(csv).rows[0];
  if (!first) return false;
  const headers = first.cells.map(normalizeHeader);
  const mapping = passageColumns(first.cells);
  // Whatever its columns are called, a sheet the questions import can read is
  // one of questions: it has a subject, a topic, a question and an answer.
  const questions = mapHeaders(first.cells);
  if (["subjectId", "topicId", "prompt", "correctAnswer"].every((field) => questions[field] !== undefined)) return false;
  return (
    mapping.ref !== undefined &&
    mapping.body !== undefined &&
    !headers.some((header) => questionOnlyHeaders.includes(header))
  );
}

/** A guess at the subject of a text from its letters, for a sheet that does not say. */
function guessPassageSubject(text: string): string {
  if (/[а-яё]/i.test(text)) return "russian";
  if (/[əğıöüşç]/i.test(text)) return "azerbaijani";
  return (text.match(/\b(the|and|was|were)\b/gi) ?? []).length >= 3 ? "english" : "azerbaijani";
}

/**
 * Reads a Reading texts sheet: one passage per row, keyed by its id ("05-P1"),
 * so importing it again updates the passages rather than adding copies.
 */
export function importPassagesFromCsv(csv: string): PassageImportResult {
  const { rows, unterminatedRow } = readSheetRows(csv);
  const passages: ImportedPassage[] = [];
  const errors: ImportRowError[] = [];

  if (unterminatedRow !== undefined) {
    errors.push({
      row: unterminatedRow,
      message:
        "A quote opened in this row is never closed, so this row and the ones after it were not read. Close the quote, or remove it if it is part of the text."
    });
  }
  if (rows.length === 0) {
    if (errors.length === 0) errors.push({ row: 0, message: "The pasted text was empty." });
    return { passages, errors };
  }

  const [headerRow, ...dataRows] = rows;
  const mapping = passageColumns(headerRow.cells);
  if (mapping.ref === undefined || mapping.body === undefined) {
    errors.push({
      row: headerRow.row,
      message:
        "Missing column(s): passage_id, text. A Reading texts sheet needs an id column (ID текста or passage_id) and the text (Полный текст or text)."
    });
    return { passages, errors, headerProblem: true };
  }
  if (dataRows.length === 0 && errors.length === 0) {
    errors.push({ row: headerRow.row, message: "There are no passage rows under the header row." });
    return { passages, errors, headerProblem: true };
  }

  const cell = (row: string[], field: string) =>
    mapping[field] === undefined ? "" : (row[mapping[field]] ?? "").trim();
  const firstRowOf = new Map<string, number>();

  for (const { row: rowNumber, cells: row } of dataRows) {
    const externalRef = cell(row, "ref");
    const body = cell(row, "body");
    if (externalRef.length === 0) {
      errors.push({ row: rowNumber, message: "Passage id is empty." });
      continue;
    }
    if (body.length === 0) {
      errors.push({ row: rowNumber, message: `Passage ${externalRef} has no text.` });
      continue;
    }
    if (body.length > passageLimits.bodyMax) {
      errors.push({
        row: rowNumber,
        message: `Passage ${externalRef} is longer than ${passageLimits.bodyMax} characters.`
      });
      continue;
    }
    const earlier = firstRowOf.get(externalRef);
    if (earlier !== undefined) {
      errors.push({ row: rowNumber, message: `Passage id ${externalRef} is already used in row ${earlier}.` });
      continue;
    }
    firstRowOf.set(externalRef, rowNumber);

    const rawSubject = cell(row, "subject");
    const given = rawSubject.length > 0 ? resolveSubject(rawSubject) : null;
    if (rawSubject.length > 0 && given === null) {
      errors.push({
        row: rowNumber,
        message: `Subject "${rawSubject}" is not one of ${subjects.map((subject) => subject.id).join(", ")}.`
      });
      continue;
    }

    const date = parseSheetDate(cell(row, "date"));
    const sector = cell(row, "sector");
    const variant = cell(row, "variant");
    passages.push({
      row: rowNumber,
      externalRef,
      subjectGiven: given !== null,
      given: { title: cell(row, "title").length > 0, source: date !== null, paperYear: date !== null },
      paper: { date: date?.iso ?? "", sector, variant },
      draft: {
        subjectId: given ?? guessPassageSubject(body),
        title: (cell(row, "title") || externalRef).slice(0, passageLimits.titleMax),
        body,
        paperYear: date?.year ?? null,
        source: date
          ? [`DİM ${date.display}`, sector ? `${sector} sector` : "", variant ? `Variant ${variant}` : ""]
              .filter((part) => part.length > 0)
              .join(", ")
          : null
      }
    });
  }

  return { passages, errors };
}
