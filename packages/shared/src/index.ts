/**
 * Shared contracts between the ExamPeak web app and API.
 *
 * Everything both sides need to agree on lives here: subjects, the difficulty
 * model, the question-bank record, and the result shapes.
 */

export type SubjectId = "math" | "english" | "russian" | "azerbaijani";

/** The languages the site is offered in, which is also the languages a question can be translated into. */
export const siteLanguages = ["en", "ru", "az"] as const;

export type SiteLanguage = (typeof siteLanguages)[number];

export function isSiteLanguage(value: unknown): value is SiteLanguage {
  return typeof value === "string" && (siteLanguages as readonly string[]).includes(value);
}

/**
 * The subjects whose questions follow the language the student chose for the site.
 *
 * English questions are always in English, Russian ones always in Russian and
 * Azerbaijani ones always in Azerbaijani, because reading the language is the
 * thing being tested. Maths is the only
 * subject where the language is just the wrapper around the problem.
 *
 * This is the one place that says so. Serving, the admin form and the importer
 * all ask here, so a translation added to an English or Russian question by
 * mistake (or by a seed script) is never served in place of the real text.
 */
export const translatableSubjects: readonly SubjectId[] = ["math"];

export function followsSiteLanguage(subjectId: string): boolean {
  return (translatableSubjects as readonly string[]).includes(subjectId);
}

/** Difficulty of an individual question in the bank. */
export type Difficulty = "easy" | "medium" | "hard";

/**
 * How the student sized their test.
 *
 * Picking easy/medium/hard applies a preset question count and timer.
 * Picking custom means they set the count and timer themselves.
 * It is one or the other, never both.
 */
export type DifficultyMode = Difficulty | "custom";

/**
 * Which questions a custom test draws from. "mixed" is every difficulty, as
 * custom tests always did; the others keep to that one band, while the count
 * and the timer stay the student's own.
 */
export const customDifficulties = ["mixed", "easy", "medium", "hard"] as const;

export type CustomDifficulty = (typeof customDifficulties)[number];

/**
 * The two sectors of the Grade 9 exam, by the language the school teaches in.
 *
 * A student sits Maths, English and the sector's own language: Azerbaijani
 * Language in the Azerbaijani sector, Russian Language in the Russian one.
 * The choice only matters for a full mock, which covers all three; a test of
 * one subject is the same whichever sector the student is in.
 */
export type Sector = "az" | "ru";

export const sectors: readonly Sector[] = ["az", "ru"];

export const sectorSubjects: Record<Sector, readonly SubjectId[]> = {
  az: ["math", "english", "azerbaijani"],
  ru: ["math", "english", "russian"]
};

/**
 * A full mock is stored on its attempt under one subject id of its own,
 * "mock-az" or "mock-ru", rather than under any one of its three subjects.
 * The attempt row has a single subject column, and history, the personal best
 * and the subject filter all read it: a mock kept as "math" would have been
 * counted as a maths test. Each question still carries its own subject.
 */
export function fullMockId(sector: Sector): string {
  return `mock-${sector}`;
}

/** The sector a full mock's subject id stands for, or null for an ordinary subject. */
export function fullMockSector(subjectId: string): Sector | null {
  const sector = subjectId.startsWith("mock-") ? subjectId.slice("mock-".length) : "";
  return (sectors as readonly string[]).includes(sector) ? (sector as Sector) : null;
}

/** The subjects a test's subject id covers: a full mock's three, or just the one. */
export function subjectsCovered(subjectId: string): string[] {
  const sector = fullMockSector(subjectId);
  return sector ? [...sectorSubjects[sector]] : [subjectId];
}

/**
 * The language papers that belong to one sector only. Russian Language is the
 * Russian sector's own paper and Azerbaijani Language the Azerbaijani
 * sector's. A Russian-sector student can also sit Azerbaijani, but as a second
 * language, which is a different paper from this one (Nihad, 7 Nov 2026), so
 * the subject is labelled with its sector wherever a student picks it.
 */
export const subjectSectors: Readonly<Partial<Record<string, Sector>>> = {
  russian: "ru",
  azerbaijani: "az"
};

/** The sector a subject's paper is for, or null for one every student sits (Maths, English). */
export function subjectSector(subjectId: string): Sector | null {
  return subjectSectors[subjectId] ?? null;
}

/**
 * How a question is answered, and so how it is marked.
 *
 * `open-ended` is a written answer (a paragraph, a short essay, an explanation)
 * with no single right wording. It is marked by an AI marker against the
 * question's marking guide, which lives where other types keep their answer.
 */
export type QuestionType = "multiple-choice" | "multiple-select" | "short-answer" | "open-ended";

/** Every question type, in the order the admin form offers them. */
export const questionTypes: readonly QuestionType[] = ["multiple-choice", "multiple-select", "short-answer", "open-ended"];

/**
 * The types answered by picking from the question's options: one option for
 * `multiple-choice`, any number for `multiple-select` ("choose every right
 * answer", added 7 Nov 2026 for papers where both "as" and "because" fit).
 * Both keep their options, and their translated options, in the same order.
 */
export function hasOptions(type: string): type is "multiple-choice" | "multiple-select" {
  return type === "multiple-choice" || type === "multiple-select";
}

/**
 * A multiple-select answer as it is stored and sent: the text of each option
 * chosen, as a JSON list in the order the options are printed. Nothing chosen
 * is the empty string, the same as any unanswered question, so "answered" is
 * still just "not blank".
 */
export function encodeAnswerSet(options: readonly string[], chosen: readonly string[]): string {
  const picked = options.filter((option) => chosen.includes(option));
  return picked.length === 0 ? "" : JSON.stringify(picked);
}

/**
 * The options a multiple-select answer names. Anything that is not a JSON list
 * of strings is read as one option written out, so an answer typed by hand
 * ("as") still means something rather than nothing.
 */
export function decodeAnswerSet(value: string): string[] {
  const text = value.trim();
  if (text.length === 0) return [];
  if (text.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        return [...new Set(parsed as string[])];
      }
    } catch {
      // Not a list after all; read as written below.
    }
  }
  return [text];
}

/**
 * Whether a multiple-select answer is right: exactly the right options, no
 * more and no fewer. Like a paper, a half-right choice earns nothing, since
 * ticking every box would otherwise always score.
 */
export function answerSetsMatch(answer: string, correctAnswer: string): boolean {
  const given = decodeAnswerSet(answer);
  const correct = decodeAnswerSet(correctAnswer);
  if (given.length === 0 || given.length !== correct.length) return false;
  return correct.every((option) => given.includes(option));
}

/** An answer as a person reads it: a multiple-select one as its options, one after another. */
export function readableAnswer(type: string | undefined, value: string): string {
  return type === "multiple-select" ? decodeAnswerSet(value).join("; ") : value;
}

/** The longest written answer accepted, so a paste cannot run up the marking bill. */
export const writtenAnswerMaxLength = 4000;

export interface Topic {
  id: string;
  name: string;
}

export interface Subject {
  id: string;
  name: string;
  topics: Topic[];
}

/**
 * Preset sizing for each difficulty.
 *
 * The guiding rule is roughly one minute per question at hard, with more
 * breathing room on the easier tests. Tune these numbers here and both the
 * builder UI and the API pick the change up.
 */
export interface DifficultyPreset {
  questionCount: number;
  timeLimitMinutes: number;
  description: string;
}

export const difficultyPresets: Record<Difficulty, DifficultyPreset> = {
  easy: {
    questionCount: 10,
    timeLimitMinutes: 15,
    description: "10 questions in 15 minutes"
  },
  medium: {
    questionCount: 25,
    timeLimitMinutes: 30,
    description: "25 questions in 30 minutes"
  },
  hard: {
    questionCount: 50,
    timeLimitMinutes: 50,
    description: "50 questions in 50 minutes"
  }
};

/**
 * How much of a preset test each level of question is meant to fill.
 *
 * A preset used to draw only its own level, so a Hard test of a bank with two
 * hard questions was two questions long. Nihad's testers asked for Medium to
 * take easy questions too, and Hard all three (session of 25 Nov 2026), which
 * is also how a real paper is made up. The test's own level still comes first:
 * it has the largest share, and what one level cannot fill goes to the hardest
 * level that can (see takeMixed in the API's mockTestGenerator).
 */
export const difficultyMix: Record<Difficulty, Readonly<Partial<Record<Difficulty, number>>>> = {
  easy: { easy: 1 },
  medium: { medium: 0.6, easy: 0.4 },
  hard: { hard: 0.5, medium: 0.3, easy: 0.2 }
};

/** Every level of question, hardest first: the order a shortfall is filled in. */
export const difficultiesHardestFirst: readonly Difficulty[] = ["hard", "medium", "easy"];

/**
 * The levels of question a test draws from, hardest first. Every level is the
 * answer for a mixed custom test. A custom test of one level keeps to exactly
 * that level: choosing it there is how a student practises it on its own.
 */
export function levelsDrawn(mode: DifficultyMode, customDifficulty?: CustomDifficulty): readonly Difficulty[] {
  if (mode !== "custom") return difficultiesHardestFirst.filter((level) => difficultyMix[mode][level] !== undefined);
  if (customDifficulty === undefined || customDifficulty === "mixed") return difficultiesHardestFirst;
  return [customDifficulty];
}

/**
 * How a difficulty and a question type are written for people: the builder's
 * own words. Printing the ids and leaving the stylesheet to capitalise them
 * also capitalised every word around them, so "Probability and Statistics"
 * came out as "Probability And Statistics".
 */
export const difficultyNames: Record<DifficultyMode, string> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
  custom: "Custom"
};

export const questionTypeNames: Record<QuestionType, string> = {
  "multiple-choice": "Multiple choice",
  "multiple-select": "Multiple answers",
  "short-answer": "Short answer",
  "open-ended": "Written answer"
};

/**
 * What a single question may be worth.
 *
 * Shared rather than written out in each place that checks it. The admin form
 * and the API schema already agreed on a ceiling of 100; the spreadsheet
 * importer did not, which let one mis-typed cell make a question worth more
 * than the rest of the paper put together.
 */
export const markLimits = {
  min: 1,
  max: 100
} as const;

/**
 * The years a past paper can be from.
 *
 * Shared for the same reason as markLimits: the API schema allowed only these,
 * while the spreadsheet importer took any number at all, so one stray cell
 * could be saved as a nonsense year or, too large for the column, fail the
 * whole import.
 */
export const paperYearLimits = {
  min: 1900,
  max: 2100
} as const;

/**
 * How long a student key may be.
 *
 * Shared for the same reason again: the browser has to recognise a stored
 * guest key the API would refuse, and a copy of these numbers on each side
 * would drift until every request a guest makes failed.
 */
export const studentKeyLimits = {
  min: 8,
  max: 100
} as const;

/**
 * How long the API keeps taking a timed paper after its time limit.
 *
 * `graceSeconds` is the slack past the limit for a slow network or a clock
 * that is a little out. `onTimeRetryMinutes` is how long a paper taken in on
 * time is taken again, as the retry of a hand-in whose save failed: marking
 * written answers can outlast the grace by minutes. Shared because the browser
 * decides from the same figures whether a paper left part way can still be
 * handed in, and a copy on each side had to be kept in step by hand.
 */
export const handInLimits = {
  graceSeconds: 60,
  onTimeRetryMinutes: 15
} as const;

export const customLimits = {
  minQuestions: 5,
  maxQuestions: 50,
  minMinutes: 5,
  maxMinutes: 180
} as const;

/**
 * How much of the catalog one test may ask for.
 *
 * The subject and topic ids go into the query string of the read that draws
 * the paper, so with no limit a request could name ten thousand topics, or one
 * a megabyte long, and the read failed as a server error with Supabase while
 * the in-memory store simply found nothing. The longest starter id is under
 * twenty characters and a subject has a handful of topics, so these leave
 * plenty of room for topics added to the bank.
 */
export const testScopeLimits = {
  maxIdLength: 100,
  maxTopics: 60
} as const;

/**
 * What a profile may hold.
 *
 * Shared so the profile form and the API refuse the same names. The photo
 * limit is on the file as it is uploaded: the browser squares and shrinks a
 * photo to a few dozen kilobytes first, so only something that skipped that
 * step comes anywhere near it.
 */
export const profileLimits = {
  nameMin: 2,
  nameMax: 60,
  photoMaxBytes: 2 * 1024 * 1024
} as const;

/**
 * The youngest a student can be to have an account, in years.
 *
 * The rule for student sites is a parent's or guardian's consent under 16, and
 * Exampeak has no way to ask a parent, so it has no accounts for anyone
 * younger: they practise as guests, which needs no account and keeps nothing
 * with their name on it. This is the one place to change it. The sign-up form,
 * the year-of-birth step after a Google sign-in, the API, and the privacy and
 * terms pages all read it from here.
 */
export const MIN_ACCOUNT_AGE = 16;

/**
 * The latest year of birth that can have an account, in the year `today` is in.
 *
 * Only the year of birth is asked for, never the date, so the birthday is not
 * known. Someone born in the year this returns plus one may not have turned
 * MIN_ACCOUNT_AGE yet, so a year counts only once everyone born in it has
 * turned it: in 2026, 2009 or earlier.
 */
export function latestAccountBirthYear(today: Date = new Date()): number {
  return today.getUTCFullYear() - MIN_ACCOUNT_AGE - 1;
}

/** What is wrong with a year of birth: not a year anyone could be born in, or too late for an account. */
export type BirthYearProblem = "invalid" | "too-young";

/** The oldest anyone giving a year of birth is taken to be, so that a slip such as 1062 is caught. */
const OLDEST_AGE = 120;

/**
 * Why a year of birth cannot have an account, or null when it can.
 *
 * The form, the year-of-birth step and the API all ask this, so they agree.
 */
export function birthYearProblem(year: unknown, today: Date = new Date()): BirthYearProblem | null {
  if (typeof year !== "number" || !Number.isInteger(year)) return "invalid";

  const current = today.getUTCFullYear();
  if (year > current || year < current - OLDEST_AGE) return "invalid";

  return year > latestAccountBirthYear(today) ? "too-young" : null;
}

/** A year of birth as typed into a form: four digits and nothing else, or null. */
export function parseBirthYear(text: string): number | null {
  const trimmed = text.trim();
  return /^\d{4}$/.test(trimmed) ? Number(trimmed) : null;
}

/**
 * Characters that draw nothing: format characters (zero-width spaces and
 * joiners, direction marks, soft hyphens) and the Hangul fillers, which
 * Unicode counts as letters although they are blank. trim() keeps all of
 * them, so a name made only of these was saved and showed as nothing in the
 * header and on a friend's list.
 */
const INVISIBLE_IN_NAMES = /[\p{Cf}ᅟᅠㅤﾠ]/gu;

/**
 * A name as it is kept and shown: invisible characters taken out, any run of
 * spaces, tabs or line breaks made one space, and the ends trimmed. The form,
 * the API and the friends list all clean a name this way, so they agree.
 */
export function cleanName(value: string): string {
  return value.replace(INVISIBLE_IN_NAMES, "").replace(/\s+/g, " ").trim();
}

/** Whether a cleaned name has anything to read in it: at least one letter or digit. */
export function isReadableName(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value);
}

export * from "./usernames";
export * from "./sessionOwner";
export * from "./topics";

/**
 * A student's profile: how they appear in the app.
 *
 * It lives in the `profiles` table and only the API writes it. The name kept
 * on the Supabase account is not the one to read: signing in with Google
 * rewrites that name and photo from Google every time, which would quietly
 * undo any change the student made here.
 */
export interface StudentProfile {
  id: string;
  fullName: string;
  /**
   * What friends find this student by, always lowercase and always present:
   * the database makes one at sign-up. The rules are in usernames.ts.
   */
  username: string;
  email: string;
  /** Null when there is no photo, and the app shows initials instead. */
  avatarUrl: string | null;
  createdAt: string;
}

/**
 * What the student chose in the builder.
 *
 * A `timeLimitMinutes` of null means an untimed test, which is only reachable
 * from custom mode.
 */
export interface TestSettings {
  /** A subject, or a full mock's own id (see fullMockId). */
  subjectId: string;
  /** Empty for a full mock, which covers every topic of its three subjects. */
  topicIds: string[];
  difficultyMode: DifficultyMode;
  questionCount: number;
  timeLimitMinutes: number | null;
  /**
   * Custom mode only: which difficulty the questions are drawn from. Absent
   * means mixed. It is not kept on the attempt row (the questions each keep
   * their own difficulty), so a test read back from history does not have it.
   */
  customDifficulty?: CustomDifficulty;
}

/**
 * Resolves a difficulty mode into a concrete count and timer.
 *
 * `papers` is how many subjects the test covers: three for a full mock, one
 * otherwise. A pace (or a custom count and timer) is for each paper, as the
 * real exam times each subject on its own (Herdy, 5 Nov 2026), so a Medium full
 * mock is 3 x 25 questions in 3 x 30 minutes rather than 25 shared by three.
 */
export function resolveSettings(
  mode: DifficultyMode,
  custom?: { questionCount: number; timeLimitMinutes: number | null },
  papers = 1
): Pick<TestSettings, "questionCount" | "timeLimitMinutes"> {
  const perPaper =
    mode === "custom"
      ? {
          questionCount: custom?.questionCount ?? customLimits.minQuestions,
          timeLimitMinutes: custom?.timeLimitMinutes ?? null
        }
      : {
          questionCount: difficultyPresets[mode].questionCount,
          timeLimitMinutes: difficultyPresets[mode].timeLimitMinutes
        };

  return {
    questionCount: perPaper.questionCount * papers,
    // An untimed test stays untimed however many papers it has.
    timeLimitMinutes: perPaper.timeLimitMinutes === null ? null : perPaper.timeLimitMinutes * papers
  };
}

/**
 * The time limit for a test the bank could not fill: the same minutes per
 * question as was asked for, rounded up, so 14 questions of a 75-question,
 * 90-minute mock get 17 minutes rather than all 90. It never drops below the
 * shortest custom timer or rises above the original limit, and an untimed
 * test stays untimed.
 */
export function timeForServed(limitMinutes: number | null, served: number, requested: number): number | null {
  if (limitMinutes === null || requested <= 0 || served >= requested) return limitMinutes;
  const scaled = Math.ceil((limitMinutes * served) / requested);
  return Math.min(limitMinutes, Math.max(customLimits.minMinutes, scaled));
}

/**
 * Whether a test's clock can be paused: a timed custom test the student built
 * themselves (Nihad's tester, 25 Nov 2026). A preset stands in for the real
 * exam, whose clock does not stop, and a student-made test keeps the time its
 * maker gave it. An untimed test has no clock to pause. Shared, so the exam
 * page only offers what the API will do.
 */
export function canPause(
  settings: Pick<TestSettings, "difficultyMode" | "timeLimitMinutes">,
  studentTestId?: string | null
): boolean {
  return settings.difficultyMode === "custom" && settings.timeLimitMinutes !== null && !studentTestId;
}

/** Where a paper's clock stands after it is paused or started again. */
export interface PauseState {
  paused: boolean;
  /** Whole seconds of every finished pause so far, by the server's clock. */
  pausedSeconds: number;
}

/** The most papers one test can cover: a full mock's subjects. */
export const maxPapers = Math.max(...Object.values(sectorSubjects).map((subjects) => subjects.length));

/**
 * One language's version of a question's text.
 *
 * `options` is in the same order as the question's own options, which is what
 * lets the right one be found by position rather than by comparing text across
 * languages. Leave it out and the question's own options are used as they are.
 * `correctAnswer` is only for a short answer whose wording differs by language
 * ("26 cm" and "26 см"); a multiple choice answer is the option in the same
 * position as the original.
 */
export interface QuestionTranslation {
  prompt: string;
  options?: string[];
  explanation?: string;
  correctAnswer?: string;
}

/** Keyed by site language. A language with no entry is shown in the question's own text. */
export type QuestionTranslations = Partial<Record<SiteLanguage, QuestionTranslation>>;

/**
 * A question as stored in the bank, entered through the admin dashboard.
 *
 * `correctAnswer` always holds the answer text, never the letter. Imports that
 * supply a letter are resolved to the matching option on the way in, which
 * keeps marking and review rendering to a single simple comparison.
 *
 * The prompt, options, explanation and answer are the question as first
 * written, in whatever language that was; `translations` holds the others. The
 * text here is what is shown when there is no translation to use, and what the
 * rest of the app treats as the question itself.
 */
export interface BankQuestion {
  id: string;
  subjectId: string;
  topicId: string;
  difficulty: Difficulty;
  type: QuestionType;
  prompt: string;
  options: string[];
  correctAnswer: string;
  /**
   * What the question is worth, as printed on the paper.
   *
   * One unless the paper says otherwise, which is what makes a bank entered
   * before marks existed still score exactly as it did.
   */
  marks: number;
  explanation: string;
  imageUrl: string | null;
  paperYear: number | null;
  source: string | null;
  /** Only a ready question is ever put in front of a student. */
  status: QuestionStatus;
  /** The paper's own subtopic label, set when a paper is loaded from its sheet. */
  subtopic: string | null;
  /** Only used for subjects that follow the site language; see `followsSiteLanguage`. */
  translations: QuestionTranslations;
  /**
   * The reading passage the question is about, or null. Every question on one
   * passage is served together, one after another (see Passage).
   */
  passageId: string | null;
  /** Where the question comes among its passage's questions: 1 first. Null puts it after the numbered ones. */
  passageOrder: number | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * A reading text that several questions are about, kept once rather than
 * pasted into each question (Nihad, 7 Nov 2026).
 *
 * In a test the passage is shown beside its questions, and the questions on
 * it come one after another in their own order, so a student reads it once
 * rather than finding it again for each question.
 */
export interface Passage {
  id: string;
  subjectId: string;
  /** What the admin page lists it by, e.g. «Приезд бабушки». Shown above the text in a test. */
  title: string;
  /** The text itself. Line breaks are kept: a blank line starts a new paragraph. */
  body: string;
  paperYear: number | null;
  source: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the admin form sends for a passage. */
export type PassageDraft = Pick<Passage, "subjectId" | "title" | "body" | "paperYear" | "source">;

/** How long a passage's title and text may be. */
export const passageLimits = {
  titleMax: 200,
  bodyMax: 20000
} as const;

/** A passage as a student is given it, beside its questions. */
export interface ExamPassage {
  id: string;
  title: string;
  body: string;
}

/**
 * Where a question is on its way into tests.
 *
 * Papers are loaded in stages, questions first and options and diagrams later,
 * so the bank holds questions nobody can answer yet. `draft` is waiting for its
 * options or answer, `image-pending` for its diagram.
 */
export type QuestionStatus = "draft" | "image-pending" | "ready";

/**
 * The fields the admin dashboard actually submits.
 *
 * Status is not one of them: a question saved through the form has passed the
 * form's checks, so saving it is what makes it ready.
 */
export type QuestionDraft = Omit<BankQuestion, "id" | "createdAt" | "updatedAt" | "status" | "subtopic">;

/** A question as the student sees it: no answer, no explanation. */
export interface ExamQuestion {
  id: string;
  subjectId: string;
  topicId: string;
  difficulty: Difficulty;
  type: QuestionType;
  prompt: string;
  options: string[];
  /** Shown during the test, the way a paper prints "[3 marks]". */
  marks: number;
  imageUrl: string | null;
  /**
   * The text the question is about, shown beside it. Absent or null for a
   * question with no passage, and on a paper saved by an older version.
   */
  passage?: ExamPassage | null;
}

export interface MockTest {
  id: string;
  title: string;
  /**
   * Set when the paper is a sitting of a test a student made: its title is
   * then the one its maker gave it, not one built from its subject and topics.
   */
  studentTestId?: string;
  settings: TestSettings;
  questions: ExamQuestion[];
  createdAt: string;
}

export interface SubmittedAnswer {
  questionId: string;
  /**
   * Where the question sat in the paper.
   *
   * Sent alongside the id because deleting a question from the bank sets the
   * attempt's `question_id` to null, and an answer that could only be matched
   * by id would then be dropped and marked wrong. Position is the attempt's
   * own numbering, so nothing outside the attempt can move it.
   *
   * Optional so a submission from an older tab still marks the way it did.
   */
  position?: number;
  answer: string;
}

/** Per-question review, only ever sent back after the whole test is submitted. */
export interface QuestionReview {
  questionId: string;
  prompt: string;
  /**
   * The question's own subject, which on a full mock is not the paper's.
   * Optional so a review from an API that predates it still reads.
   */
  subjectId?: string;
  topicId: string;
  options: string[];
  imageUrl: string | null;
  studentAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  /** Marks awarded, between 0 and `marks`. */
  score: number;
  /** Marks the question was worth when it was served. */
  marks: number;
  explanation: string;
  /** Optional so a review from an API that predates it still reads. */
  type?: QuestionType;
  /** The marker's feedback on a written answer. Absent for other types. */
  feedback?: string | null;
  /**
   * Where the question sat in the paper, which is how a student reports it
   * (see QuestionReport). Optional so a review from an API that predates it
   * still reads; such a review cannot be reported.
   */
  position?: number;
  /**
   * False when a written answer could not be marked, so the question was left
   * out of the score rather than counted as wrong. Absent means counted.
   */
  counted?: boolean;
}

/**
 * How a topic went, in marks rather than questions answered.
 *
 * Counting questions would let the bars disagree with the score above them:
 * three one-mark questions right out of four looks like 75%, while the same
 * attempt missing a four-mark question is 3/7.
 */
export interface TopicPerformance {
  /**
   * The topic's subject. A full mock has English and Russian "grammar" side by
   * side, so a topic is told apart by its subject too. Optional so a figure
   * from an API that predates it, or saved in the browser, still reads.
   */
  subjectId?: string;
  topicId: string;
  score: number;
  marks: number;
}

/** How this attempt compares to the previous best. */
export interface AttemptComparison {
  /** Better than every earlier attempt, or the first one. A tie is not a new best. */
  isPersonalBest: boolean;
  /**
   * Exactly level with the best earlier attempt. Optional because a result
   * saved in the browser before this existed does not have it.
   */
  matchedBest?: boolean;
  previousBest: {
    score: number;
    totalMarks: number;
    totalQuestions: number;
    percentage: number;
    difficultyMode: DifficultyMode;
    takenAt: string;
    /** The best can be in another subject; optional for the same reason as matchedBest. */
    subjectId?: string;
  } | null;
}

export interface TestResult {
  attemptId: string;
  /** Whether the student can ask ChatGPT about a mistake. Absent from an API that predates it. */
  aiExplain?: boolean;
  /** Marks earned, not questions answered correctly. */
  score: number;
  /**
   * Marks available across the paper: the denominator for `percentage`.
   *
   * Zero when nothing on the paper could be marked (every answer a written one
   * the AI marker could not mark). The test is saved but has no score, its
   * percentage of 0 means nothing, and it is left out of bests, comparisons,
   * the climb and averages. Every question is worth at least one mark, so zero
   * means exactly that.
   */
  totalMarks: number;
  totalQuestions: number;
  percentage: number;
  correctAnswers: number;
  incorrectAnswers: number;
  timeTakenSeconds: number;
  topicBreakdown: TopicPerformance[];
  reviews: QuestionReview[];
  comparison: AttemptComparison;
}

/** A row on the history page. */
export interface AttemptSummary {
  id: string;
  subjectId: string;
  topicIds: string[];
  difficultyMode: DifficultyMode;
  /** Marks earned, not questions answered correctly. */
  score: number;
  /** Marks available. Zero for a test with no score: see TestResult. */
  totalMarks: number;
  totalQuestions: number;
  percentage: number;
  timeTakenSeconds: number;
  submittedAt: string;
  /**
   * How each topic on the paper went, which is what lets the builder show a
   * student their last score on every topic.
   *
   * Optional so a history row from an API that predates it still reads.
   */
  topicBreakdown?: TopicPerformance[];
  /** The student-made test this was a sitting of, while that test still exists. */
  studentTest?: { id: string; title: string } | null;
}

/**
 * Ranks an attempt for "best test so far".
 *
 * Raw percentage alone would let a 10/10 easy test beat 45/50 hard, so weight
 * by difficulty and by how long the test was.
 */
export const difficultyWeight: Record<DifficultyMode, number> = {
  easy: 1,
  custom: 1.1,
  medium: 1.25,
  hard: 1.5
};

export function attemptScoreValue(attempt: {
  percentage: number;
  totalQuestions: number;
  difficultyMode: DifficultyMode;
}): number {
  const lengthFactor = 1 + Math.min(attempt.totalQuestions, 50) / 100;
  return attempt.percentage * difficultyWeight[attempt.difficultyMode] * lengthFactor;
}

/**
 * The topic every question a student wrote for a test is filed under, on the
 * paper, in results and in history. It is kept on the attempt itself (in its
 * topic list), so it is still there after the test is deleted.
 */
export const OWN_QUESTION_TOPIC = "student-made";

/**
 * Whether a test counts towards a student's best, their average and the
 * comparison with friends.
 *
 * A test with a question the student wrote has an answer key its maker chose
 * and its sitter may well know: a one-question test of their own was a "New
 * personal best" over a bank test (BUG-052, 26 Nov 2026). Such a test is
 * still in the history and still has its result; it is only not measured
 * against the bank's tests. A result that does not say which topics it held
 * (one saved before this) is counted, as it always was.
 */
export function countsForProgress(attempt: { topicIds?: readonly string[] }): boolean {
  return !(attempt.topicIds ?? []).includes(OWN_QUESTION_TOPIC);
}

/**
 * What one student can see of another: a name, a username and a photo, and
 * nothing else.
 *
 * Deliberately no email. Adding a friend can start from an email address, but
 * nothing here ever hands one back out, so the friends list cannot be used to
 * collect the addresses of everybody who has an account. The username is the
 * part of an account that is meant to be shared.
 */
export interface FriendPerson {
  id: string;
  fullName: string;
  /** Lowercase, without the "@" the app prints before it. */
  username: string;
  /** Null when there is no photo, and the app shows initials instead. */
  avatarUrl: string | null;
}

/**
 * How a student has done on their mock tests, for comparing with a friend.
 *
 * Built from submitted tests with a score: the ones the history page lists,
 * less any where nothing could be marked (see TestResult's totalMarks). It is
 * a handful of headline figures on purpose: it is not a ranking, and says
 * nothing about which topics anyone is weak at.
 */
export interface FriendProgress {
  testsTaken: number;
  /** The best test by the history page's own measure, or null before the first. */
  best: { score: number; totalMarks: number; percentage: number } | null;
  /** The mean percentage over every test, to one decimal place. */
  averagePercentage: number | null;
  /** When the latest of those tests was handed in. */
  lastActiveAt: string | null;
}

export interface Friend extends FriendPerson {
  /** The friendship's own id, which is what removing it is asked by. */
  friendshipId: string;
  /** When the request was accepted. */
  since: string;
  progress: FriendProgress;
}

/** A pending request, from either side: the person is the one at the other end. */
export interface FriendRequest extends FriendPerson {
  requestId: string;
  sentAt: string;
}

/** Everything the friends page shows, in one read. */
export interface FriendsOverview {
  /** The signed-in student's own figures, so each friend can be set beside them. */
  me: FriendProgress;
  friends: Friend[];
  /** Asked of me, waiting for my answer. */
  incoming: FriendRequest[];
  /** Asked by me, waiting for theirs. */
  outgoing: FriendRequest[];
}

/**
 * What sending a request came to.
 *
 * "accepted" is when the other student had already asked: their request is
 * accepted instead of a second one being made, so the two end up friends.
 */
export interface SentFriendRequest {
  outcome: "requested" | "accepted";
  person: FriendPerson;
}

/**
 * Starter subjects and topics.
 *
 * Topics are still being confirmed against the real past papers, so the API
 * merges these with whatever topics actually exist in the question bank. New
 * topics then appear in the UI as soon as they are entered, with no code change.
 *
 * A topic missing from here still works, but its name is made from its id, and
 * "sets-logic" reads as "Sets Logic". So every topic the seeded bank uses is
 * named here (services/topics.test.ts in the API checks it against the seed).
 */
export const subjects: Subject[] = [
  {
    id: "math",
    name: "Mathematics",
    topics: [
      { id: "algebra", name: "Algebra" },
      { id: "geometry", name: "Geometry" },
      { id: "functions", name: "Functions and Graphs" },
      { id: "probability", name: "Probability and Statistics" },
      { id: "arithmetic", name: "Arithmetic" },
      { id: "number-theory", name: "Number Theory" },
      { id: "sets-logic", name: "Sets and Logic" },
      { id: "coordinate-geometry", name: "Coordinate Geometry" }
    ]
  },
  {
    id: "english",
    name: "English",
    topics: [
      { id: "grammar", name: "Grammar" },
      { id: "vocabulary", name: "Vocabulary" },
      { id: "reading", name: "Reading Comprehension" },
      { id: "writing", name: "Writing" }
    ]
  },
  {
    id: "russian",
    name: "Russian",
    topics: [
      { id: "grammar", name: "Grammar" },
      { id: "spelling", name: "Spelling" },
      { id: "punctuation", name: "Punctuation" },
      { id: "reading", name: "Reading Comprehension" },
      { id: "phonetics", name: "Phonetics" },
      { id: "vocabulary", name: "Vocabulary" },
      { id: "writing", name: "Writing" }
    ]
  },
  {
    // The Azerbaijani sector's language paper. The bank has none of its
    // questions yet: the topics are the language-paper topics Russian has,
    // until the real papers say otherwise.
    id: "azerbaijani",
    name: "Azerbaijani Language",
    topics: [
      { id: "grammar", name: "Grammar" },
      { id: "spelling", name: "Spelling" },
      { id: "punctuation", name: "Punctuation" },
      { id: "reading", name: "Reading Comprehension" },
      { id: "phonetics", name: "Phonetics" },
      { id: "vocabulary", name: "Vocabulary" },
      { id: "writing", name: "Writing" }
    ]
  }
];

const fullMockNames: Record<Sector, string> = {
  az: "Full mock (Azerbaijani sector)",
  ru: "Full mock (Russian sector)"
};

/**
 * The first letter of each word, with any punctuation that opens the word
 * ("(", a quote) and any accent written after the letter. A word starts the
 * text or follows a space, a hyphen or a slash.
 */
const WORD_START = /(^|[\s/-])([^\p{L}\p{N}\s/-]*)(\p{L}\p{M}*)/gu;

/**
 * A name made from an id, with a capital at the start of each word:
 * "vectors in space" is "Vectors In Space".
 *
 * Only a word's first letter changes; the rest is left as it is. The pattern
 * this replaced (\b\w) knew only the English alphabet, so any other letter
 * counted as a gap between words: "həndəsə" came out as "HəNdəSə", nothing in
 * "тригонометрия" was capitalised at all, and the "s" after an apostrophe was
 * taken for a new word, as in "Pupil'S Book". A word starting with a digit
 * ("3rd") is left alone, as it was. The capital is put back together with an
 * accent that follows it, so the "i" and loose dot that lowercasing the
 * Azerbaijani "İ" leaves in an id come back as "İ".
 */
export function titleCase(text: string): string {
  return text.replace(
    WORD_START,
    (_word, gap: string, opening: string, letter: string) => gap + opening + letter.toUpperCase().normalize("NFC")
  );
}

export function subjectName(subjectId: string): string {
  const sector = fullMockSector(subjectId);
  if (sector) return fullMockNames[sector];
  return subjects.find((subject) => subject.id === subjectId)?.name ?? subjectId;
}

export function topicName(subjectId: string, topicId: string): string {
  const subject = subjects.find((item) => item.id === subjectId);
  const topic = subject?.topics.find((item) => item.id === topicId);
  if (topic) return topic.name;
  // Topic came from the bank rather than the starter list; make the id
  // readable. The id is what was typed, lowercased (see topicIdFor), so this
  // is as close as it gets to the name as it was typed.
  return titleCase(topicId.replace(/[-_]/g, " "));
}

/**
 * The first option a multiple choice question has twice, or null.
 *
 * Marking compares the text of the option picked, so two options that read
 * the same are both marked correct, or both wrong. The admin form, the API
 * and the spreadsheet import all refuse such a question for this reason.
 * Compared as written, apart from the ends: "x" and "X" can be different
 * answers in a maths question.
 */
export function repeatedOption(options: readonly string[]): string | null {
  const seen = new Set<string>();

  for (const option of options) {
    const text = option.trim();
    if (text.length === 0) continue;
    if (seen.has(text)) return text;
    seen.add(text);
  }

  return null;
}

/**
 * A short answer as it is compared: the ends trimmed, any run of spacing made
 * one space, and lowercased.
 *
 * Plain lowercasing turns the Azerbaijani "İ" into an "i" with a loose dot
 * after it (U+0307), which an answer typed with an "i" never has, so that dot
 * is taken off again. With `"az"` the answer is lowercased the Azerbaijani
 * way instead, where "I" is the capital of "ı", not of "i". Compare answers
 * with answersMatch, which tries both.
 */
export function normalizeAnswer(value: string, casing: "plain" | "az" = "plain"): string {
  const spaced = value.trim().replace(/\s+/g, " ");
  if (casing === "az") return spaced.toLocaleLowerCase("az");
  return spaced.toLowerCase().replace(/i\u0307/g, "i");
}

/**
 * Whether a short answer is the right one. Marking is lenient about case and
 * spacing, and a number may be written in any equal form, with or without its
 * unit.
 *
 * Case is compared two ways, and either will do. The plain way is how English
 * and Russian answers have always been marked. It cannot do Azerbaijani, which
 * has two i's with a capital each: "İ" for "i", and "I" for "ı". So "iki" was
 * marked wrong against "İki", and "ALTI" against "altı". The Azerbaijani way
 * pairs them as an Azerbaijani reader does. Neither way makes "i" and "ı" one
 * letter, so "alti" is still wrong against "altı". A capital I still counts
 * as the capital of "i" as well, as it always has, since nothing here says
 * which language an answer is in: "ALTI" is right against "alti" too.
 *
 * When the text differs, a numeric answer is compared by value (see
 * numbersMatch): Nihad's testers typed "115" for "115°" and "2/10" for "1/5"
 * and were marked wrong (session of 11 Nov 2026).
 */
export function answersMatch(answer: string, correctAnswer: string): boolean {
  return (
    normalizeAnswer(answer) === normalizeAnswer(correctAnswer) ||
    normalizeAnswer(answer, "az") === normalizeAnswer(correctAnswer, "az") ||
    numbersMatch(answer, correctAnswer)
  );
}

/** An exact rational number, so 0.1 + 0.2 never misses 0.3 the way a float does. */
interface Rational {
  numerator: bigint;
  denominator: bigint;
}

/**
 * The units a Grade 9 paper uses, as English, Russian and Azerbaijani write
 * them, each mapped to one spelling so "26 cm", "26 см" and "26 sm" are the
 * same answer. Only these count as a unit: a letter after a number is
 * otherwise part of the answer, so "5x" is never taken for "5".
 */
const unitAliases: Record<string, string> = {
  "°": "°",
  deg: "°",
  "градус": "°",
  "градуса": "°",
  "градусов": "°",
  "dərəcə": "°",
  "%": "%",
  "‰": "‰",
  mm: "mm",
  "мм": "mm",
  cm: "cm",
  "см": "cm",
  sm: "cm",
  dm: "dm",
  "дм": "dm",
  m: "m",
  "м": "m",
  km: "km",
  "км": "km",
  g: "g",
  "г": "g",
  q: "g",
  kg: "kg",
  "кг": "kg",
  kq: "kg",
  l: "l",
  "л": "l",
  ml: "ml",
  "мл": "ml",
  s: "s",
  sec: "s",
  "с": "s",
  "сек": "s",
  san: "s",
  min: "min",
  "мин": "min",
  "dəq": "min",
  h: "h",
  "ч": "h",
  saat: "h",
  manat: "manat",
  azn: "manat",
  "₼": "manat"
};

/**
 * A number with an optional unit after it: "115°", "16 cm", "−1,5", "3/2",
 * "1 3/5", "2.5 м²". Anything else (an expression, a word answer, "2√3") is
 * not read as a number and is only compared as text.
 */
const numericAnswer =
  /^([+\-−–]?)(?:(\d+)\s+)?(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+(?:[.,]\d+)?))?\s*(°|%|‰|₼|\p{L}{1,8})?([²³])?\.?$/u;

/** "1.25" or "1,25" (the comma is the decimal mark in Azerbaijani and Russian) as an exact fraction. */
function decimalToRational(text: string): Rational {
  const [whole, fraction = ""] = text.split(/[.,]/);
  return {
    numerator: BigInt(whole + fraction),
    denominator: 10n ** BigInt(fraction.length)
  };
}

/** A short answer read as a number and its unit, or null when it is not one. */
export function parseNumericAnswer(value: string): { value: Rational; unit: string } | null {
  const match = numericAnswer.exec(value.trim().replace(/\s+/g, " "));
  if (!match) return null;
  const [, sign, wholePart, top, bottom, rawUnit = "", power = ""] = match;

  // A mixed number ("1 3/5") needs a fraction after the whole part; "1 3" is
  // two numbers, not one.
  if (wholePart !== undefined && bottom === undefined) return null;

  let number = decimalToRational(top);
  if (bottom !== undefined) {
    const divisor = decimalToRational(bottom);
    if (divisor.numerator === 0n) return null;
    number = {
      numerator: number.numerator * divisor.denominator,
      denominator: number.denominator * divisor.numerator
    };
  }
  if (wholePart !== undefined) {
    number = {
      numerator: BigInt(wholePart) * number.denominator + number.numerator,
      denominator: number.denominator
    };
  }
  if (sign === "-" || sign === "−" || sign === "–") number = { ...number, numerator: -number.numerator };

  // A square or cube needs a unit to belong to ("4²" is an expression).
  if (power && !rawUnit) return null;
  let unit = "";
  if (rawUnit) {
    const known = unitAliases[rawUnit.toLocaleLowerCase()];
    if (!known) return null;
    unit = known + power;
  }
  return { value: number, unit };
}

/**
 * Whether two answers are the same number, written in any form: "2/10" and
 * "1/5", "1.5", "1,5" and "3/2", "-4" and "−4" (the bank prints the minus
 * sign, which a phone keyboard does not have).
 *
 * The unit may be left out on either side ("115" for "115°", "16" for
 * "16 cm"), since students cannot type the signs easily and keys are now
 * written without them. Where both give a unit, it must be the same one, so
 * "16 m" is still wrong against "16 cm".
 *
 * Only exact equality counts: "0.33" is not "1/3". A rounded decimal is a
 * different answer, and accepting it would mark wrong working right.
 */
export function numbersMatch(answer: string, correctAnswer: string): boolean {
  const given = parseNumericAnswer(answer);
  const expected = parseNumericAnswer(correctAnswer);
  if (!given || !expected) return false;
  if (given.unit && expected.unit && given.unit !== expected.unit) return false;
  return (
    given.value.numerator * expected.value.denominator === expected.value.numerator * given.value.denominator
  );
}


// ---------------------------------------------------------------------------
// Student-made tests (18 Nov 2026)
// ---------------------------------------------------------------------------

/**
 * The answer types a student may write. A written answer (open-ended) is
 * left out: it is marked by a paid AI marker against a guide, which is the
 * admin's to write and pay for.
 */
export type StudentQuestionType = "multiple-choice" | "multiple-select" | "short-answer";

export const studentQuestionTypes: readonly StudentQuestionType[] = [
  "multiple-choice",
  "multiple-select",
  "short-answer"
];

/** A question the student wrote themselves, answer and all. */
export interface OwnQuestion {
  kind: "own";
  type: StudentQuestionType;
  prompt: string;
  /** Empty for a short answer. */
  options: string[];
  /**
   * The right option's text, the right options as encodeAnswerSet writes
   * them for a multiple-select question, or the short answer.
   */
  correctAnswer: string;
  explanation: string;
  imageUrl: string | null;
}

/**
 * A question picked from the bank, by id. Its text and answer are read from
 * the bank when the test is sat, so the student never sees the answer key by
 * putting a test together.
 */
export interface BankPick {
  kind: "bank";
  questionId: string;
}

export type StudentTestItem = OwnQuestion | BankPick;

/** Who may see and sit a test: the owner's friends, or everyone. */
export type TestVisibility = "friends" | "public";

/** A test as its owner edits it. */
export interface StudentTestDraft {
  title: string;
  subjectId: string;
  difficulty: Difficulty;
  visibility: TestVisibility;
  timeLimitMinutes: number | null;
  items: StudentTestItem[];
}

export interface StudentTest extends StudentTestDraft {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

/** A test as a list shows it: no questions, and who made it. */
export interface StudentTestSummary {
  id: string;
  title: string;
  subjectId: string;
  difficulty: Difficulty;
  visibility: TestVisibility;
  timeLimitMinutes: number | null;
  questionCount: number;
  createdAt: string;
  author: FriendPerson;
}

/**
 * Limits on a student-made test, read by the API's checks and the builder's
 * fields alike so the two never disagree.
 */
export const studentTestLimits = {
  maxTitle: 120,
  maxQuestions: 30,
  /** Tests one account may keep. */
  maxTests: 30,
  maxPrompt: 2000,
  minOptions: 2,
  maxOptions: 6,
  maxOption: 300,
  maxAnswer: 300,
  maxExplanation: 2000,
  maxMinutes: 180
} as const;

// ---------------------------------------------------------------------------
// ChatGPT: explaining a mistake, and writing questions (25 Nov 2026)
// ---------------------------------------------------------------------------

/** One thing the student asked about a mistake, and the reply. The first explanation has no question. */
export interface ExplainTurn {
  question: string;
  reply: string;
}

/**
 * Limits on asking about a mistake, read by the API and the results page. The
 * API keeps the exchange and counts the turns, and puts them all to the model
 * with every follow-up, so they are capped: each one is paid for.
 */
export const explainLimits = {
  maxQuestion: 300,
  /** Replies one question can have, the first explanation included. */
  maxTurns: 5,
  maxReply: 3000
} as const;

/** What the admin asks for when having questions written. */
export interface AiQuestionRequest {
  subjectId: string;
  topicId: string;
  difficulty: Difficulty;
  type: StudentQuestionType;
  count: number;
  /** Anything more to go by, or blank. */
  note: string;
}

/**
 * The source an AI-written question is saved with, which says for as long as
 * it is in the bank where it came from, and whether solving it a second time
 * without the key came to the same answer.
 */
export const aiQuestionSource = {
  confirmed: "AI-generated",
  unconfirmed: "AI-generated, answer not confirmed"
} as const;

export const aiQuestionLimits = { minCount: 1, maxCount: 10, maxNote: 500 } as const;

/** Why a question was reported. */
export type ReportReason = "wrong-answer" | "no-correct-answer" | "impossible" | "unclear" | "other";

export const reportReasons: readonly ReportReason[] = [
  "wrong-answer",
  "no-correct-answer",
  "impossible",
  "unclear",
  "other"
];

export const reportLimits = { maxDetails: 500 } as const;

export type ReportStatus = "open" | "resolved" | "dismissed";

/** A reported question, as the admin dashboard lists it. */
export interface QuestionReport {
  id: string;
  status: ReportStatus;
  reason: ReportReason;
  details: string;
  createdAt: string;
  closedAt: string | null;
  /** The question as it was served to the student who reported it. */
  subjectId: string;
  prompt: string;
  options: string[];
  correctAnswer: string;
  imageUrl: string | null;
  /** The bank question it came from, while that is still in the bank. */
  questionId: string | null;
  /** The student-made test it came from, while that test still exists. */
  studentTest: { id: string; title: string; visibility: TestVisibility } | null;
}
