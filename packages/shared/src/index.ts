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
 * Until when a timed paper counts as handed in on time.
 *
 * `graceSeconds` is the slack past the limit for a slow network or a clock
 * that is a little out. `onTimeRetryMinutes` is how long a paper taken in on
 * time still is on time when it is sent again, as the retry of a hand-in whose
 * save failed: marking written answers can outlast the grace by minutes. A
 * paper that comes later than that is marked too, but as late (handedInLate).
 */
export const handInLimits = {
  graceSeconds: 60,
  onTimeRetryMinutes: 15
} as const;

/** Until this day a paper past its time was refused, so no stored one before it is late: an old row may hold an odd time. */
const LATE_TESTS_FROM = Date.parse("2026-12-24T00:00:00Z");

/**
 * Whether a handed-in paper came after its time was up (24 Dec 2026).
 *
 * There is no column for it: a paper on time is stored with at most its limit
 * as the time taken, and a late one with the time it really took, so a time
 * above the limit and the grace says so.
 */
export function handedInLate(paper: {
  timeLimitMinutes: number | null;
  timeTakenSeconds: number;
  submittedAt: string;
}): boolean {
  return (
    paper.timeLimitMinutes !== null &&
    paper.timeTakenSeconds > paper.timeLimitMinutes * 60 + handInLimits.graceSeconds &&
    Date.parse(paper.submittedAt) >= LATE_TESTS_FROM
  );
}

/**
 * The time taken and the late mark as a page is told them. A late paper shows
 * its limit: its answers were locked then, and the rest is how long the phone
 * was asleep or offline. `late` is left out when it is not, so a page from
 * before it sees nothing new.
 */
export function shownTime(paper: Parameters<typeof handedInLate>[0]): { timeTakenSeconds: number; late?: true } {
  return handedInLate(paper)
    ? { timeTakenSeconds: (paper.timeLimitMinutes ?? 0) * 60, late: true }
    : { timeTakenSeconds: paper.timeTakenSeconds };
}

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
  /** For a late test its time limit (see shownTime). */
  timeTakenSeconds: number;
  /** Set when the test came after its time was up: marked, but it counts nowhere (see countsForProgress). */
  late?: true;
  topicBreakdown: TopicPerformance[];
  reviews: QuestionReview[];
  /**
   * Set when the written answers were left unmarked because the day's total
   * for everyone was used up, so the page can say so. Only on the result of
   * handing in: it is not stored with the attempt.
   */
  markingDayLimit?: true;
  comparison: AttemptComparison;
  /** The reading texts the questions were about. Absent from an API that predates it. */
  passages?: ReviewPassage[];
}

/** A reading text beside a result, with the positions of the questions about it. */
export interface ReviewPassage extends ExamPassage {
  positions: number[];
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
  /** For a late test its time limit (see shownTime). */
  timeTakenSeconds: number;
  /** Set when the test came after its time was up (see TestResult). */
  late?: true;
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
 *
 * Nor does one with fewer questions than the builder allows (24 Dec 2026): a
 * single bank question answered right was the best test so far. One that does
 * not say how many it had is counted.
 *
 * Nor does a late one (see handedInLate): how long its answers really took is
 * not known.
 */
export function countsForProgress(attempt: {
  topicIds?: readonly string[];
  totalQuestions?: number;
  late?: boolean;
}): boolean {
  const questions = attempt.totalQuestions ?? 0;
  return (
    !attempt.late &&
    !(questions > 0 && questions < customLimits.minQuestions) &&
    !(attempt.topicIds ?? []).includes(OWN_QUESTION_TOPIC)
  );
}

/**
 * What one student can see of another: a name, a username and a photo at most,
 * and nothing else. Before they are friends it is mostly the username alone.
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

/**
 * A pending request, from either side: the person is the one at the other end.
 * Somebody I have asked is a username only, in the name's place too, until they
 * accept. Somebody who asks me comes with their name and photo.
 */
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
 * With "requested" the person is a username only, as in FriendRequest.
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
 * A short answer as it is compared: signs that mean the same written one way
 * (a printed minus and a hyphen, a curly apostrophe and a straight one, "½"
 * and "1/2", "²" and "^2"), with single spaces and nothing invisible in it.
 *
 * A ready-made fraction after a digit gets a space, so "2¾" is "2 3/4".
 */
function plainSigns(value: string): string {
  return value
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/[’‘ʼʻ`´]/g, "'")
    .replace(/[“”„«»]/g, '"')
    .replace(/⁄/g, "/")
    .replace(/(\d?)([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (_whole, digit: string, sign: string) =>
      digit ? `${digit} ${readyFractions[sign]}` : readyFractions[sign]
    )
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/\s+/g, " ")
    .trim()
    // "1 000" is 1000. Not "2 100/3", which is a whole number and a fraction.
    .replace(/(^|[^\d.,])([1-9]\d{0,2}(?: \d{3})+)(?![\d]| ?\/)/g, (_whole, before: string, digits: string) =>
      before + digits.replace(/ /g, "")
    );
}

const readyFractions: Record<string, string> = {
  "½": "1/2",
  "⅓": "1/3",
  "⅔": "2/3",
  "¼": "1/4",
  "¾": "3/4",
  "⅕": "1/5",
  "⅖": "2/5",
  "⅗": "3/5",
  "⅘": "4/5",
  "⅙": "1/6",
  "⅚": "5/6",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8"
};

/** Cyrillic letters that look exactly like a Latin one, as a Russian keyboard types x and y. */
const latinTwins: Record<string, string> = { а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x" };

/**
 * A short answer with everything taken out that cannot be seen on the results
 * page or does not change what it says: the spaces round a sign ("x > 3" and
 * "x>3"), ё for е, a lone Russian х for x.
 *
 * Two spaces are kept, because they do say something: after a comma between
 * two digits ("1, 5" is two numbers and "1,5" is one), and round a hyphen
 * between words, which a spelling question can be about.
 */
function tidyAnswer(value: string, casing: "plain" | "az"): string {
  return normalizeAnswer(plainSigns(value), casing)
    .replace(/ё/g, "е")
    .replace(/<=/g, "≤")
    .replace(/>=/g, "≥")
    .replace(/(^|[^\p{L}])([аеорсух])(?!\p{L})/gu, (_whole, before: string, letter: string) => before + latinTwins[letter])
    .replace(/ ?([+*/=<>≤≥;:(){}[\]^·×|]) ?/g, "$1")
    .replace(/ ?- ?/g, (sign, at: number, whole: string) =>
      /\p{L}{2}$/u.test(whole.slice(0, at)) && /^\p{L}{2}/u.test(whole.slice(at + sign.length)) ? sign : "-"
    )
    .replace(/ ?, ?/g, (comma, at: number, whole: string) =>
      comma !== "," && /\d$/.test(whole.slice(0, at)) && /^\d/.test(whole.slice(at + comma.length)) ? ", " : ","
    );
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
 * A tidied copy is compared as well (see tidyAnswer): "x>3" for "x > 3" was
 * marked wrong under two answers that looked the same (hunt of 23 Dec 2026).
 *
 * When the text differs, a numeric answer is compared by value (see
 * numbersMatch): Nihad's testers typed "115" for "115°" and "2/10" for "1/5"
 * and were marked wrong (session of 11 Nov 2026). `question` is the question's
 * text, which decides whether a word after the number is the one asked for.
 */
export function answersMatch(answer: string, correctAnswer: string, question?: string): boolean {
  return (
    normalizeAnswer(answer) === normalizeAnswer(correctAnswer) ||
    normalizeAnswer(answer, "az") === normalizeAnswer(correctAnswer, "az") ||
    tidyAnswer(answer, "plain") === tidyAnswer(correctAnswer, "plain") ||
    tidyAnswer(answer, "az") === tidyAnswer(correctAnswer, "az") ||
    numbersMatch(answer, correctAnswer, question)
  );
}

/** An exact rational number, so 0.1 + 0.2 never misses 0.3 the way a float does. */
interface Rational {
  numerator: bigint;
  denominator: bigint;
}

/**
 * The units a Grade 9 paper uses, as English, Russian and Azerbaijani shorten
 * them, each mapped to one spelling so "26 cm", "26 см" and "26 sm" are the
 * same answer. Only these and the words in unitWords count as a unit: a letter
 * after a number is otherwise part of the answer, so "5x" is never taken for
 * "5".
 */
const unitAliases: Record<string, string> = {
  "°": "°",
  deg: "°",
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
 * An Azerbaijani unit with the endings it takes in a question or an answer:
 * "saniyələrlə", "santimetrdir", "metrə", "dəqiqəyə", "faizini". The vowel of
 * an ending goes with the last one of the word.
 */
function az(word: string): string {
  const last = [...word].reverse().find((letter) => "aıoueəiöü".includes(letter)) ?? "a";
  const a = "aıou".includes(last) ? "a" : "ə";
  const i = "aı".includes(last) ? "ı" : "ou".includes(last) ? "u" : "öü".includes(last) ? "ü" : "i";
  const owned = `[ns]?${i}(?:n(?:${i}n?|${a}|d${a}|l${a})?)?(?:d${i}r)?`;
  return `${word}(?:l[əa]r)?(?:l[əa]|d[əa]|d[ıiuü]r|y?${a}|${owned})?`;
}

/** The same units written out, and a few that only have a word. */
const unitWords: Array<[unit: string, words: RegExp]> = [
  ["°", new RegExp(`^(?:degrees?|градус(?:а|ов|ы|ах)?|${az("dərəcə")})$`)],
  ["%", new RegExp(`^(?:percent|процент(?:а|ов|ы|ах)?|${az("faiz")})$`)],
  ["mm", new RegExp(`^(?:millimet(?:er|re)s?|миллиметр(?:а|ов|ы|ах)?|${az("millimetr")})$`)],
  ["cm", new RegExp(`^(?:centimet(?:er|re)s?|сантиметр(?:а|ов|ы|ах)?|${az("santimetr")})$`)],
  ["dm", new RegExp(`^(?:decimet(?:er|re)s?|дециметр(?:а|ов|ы|ах)?|${az("desimetr")})$`)],
  ["m", new RegExp(`^(?:met(?:er|re)s?|метр(?:а|ов|ы|ах)?|${az("metr")})$`)],
  ["km", new RegExp(`^(?:kilomet(?:er|re)s?|километр(?:а|ов|ы|ах)?|${az("kilometr")})$`)],
  ["g", new RegExp(`^(?:gram(?:me)?s?|грамм(?:а|ов|ы|ах)?|${az("qram")})$`)],
  ["kg", new RegExp(`^(?:kilogram(?:me)?s?|килограмм(?:а|ов|ы|ах)?|${az("kiloqram")})$`)],
  ["t", new RegExp(`^(?:tonnes?|tons?|тонн(?:а|ы|у|ах)?|${az("ton")})$`)],
  ["l", new RegExp(`^(?:lit(?:er|re)s?|литр(?:а|ов|ы|ах)?|${az("litr")})$`)],
  ["ml", new RegExp(`^(?:millilit(?:er|re)s?|миллилитр(?:а|ов|ы|ах)?|${az("millilitr")})$`)],
  ["s", new RegExp(`^(?:seconds?|secs|секунд(?:а|ы|у|ах)?|${az("saniyə")})$`)],
  ["min", new RegExp(`^(?:minutes?|mins|минут(?:а|ы|у|ах)?|${az("dəqiqə")})$`)],
  ["h", new RegExp(`^(?:hours?|hrs?|час(?:а|ов|ы|ах)?|${az("saat")})$`)],
  ["day", new RegExp(`^(?:days?|день|дня|дней|дни|днях|сутки|суток|сутках|${az("gün")})$`)],
  ["week", new RegExp(`^(?:weeks?|недел(?:я|и|ю|ь|ях)|${az("həftə")})$`)],
  ["month", new RegExp(`^(?:months?|месяц(?:а|ев|ы|ах)?|${az("ay")})$`)],
  ["year", new RegExp(`^(?:years?|год(?:а|ы|ах)?|лет|(?!ilə$)${az("il")})$`)],
  ["manat", new RegExp(`^(?:manats|манат(?:а|ов|ы|ах)?|${az("manat")})$`)],
  ["qəpik", new RegExp(`^(?:gepiks?|qapiks?|гяпик(?:а|ов|и|ах)?|${az("qəpik")}|${az("qəpiy")})$`)],
  ["dollar", new RegExp(`^(?:\\$|dollars|доллар(?:а|ов|ы|ах)?|${az("dollar")})$`)],
  ["euro", new RegExp(`^(?:€|euros?|евро|${az("avro")})$`)],
  ["ruble", new RegExp(`^(?:₽|rou?bles?|руб|рубл(?:ь|я|ей|и|ях)|${az("rubl")})$`)]
];

/** What each unit measures: "minutes" can be the wrong unit for an answer in seconds, "km" cannot. */
const unitKinds: Record<string, string> = {
  "°": "angle",
  "%": "share",
  "‰": "share",
  mm: "length",
  cm: "length",
  dm: "length",
  m: "length",
  km: "length",
  g: "mass",
  kg: "mass",
  t: "mass",
  l: "volume",
  ml: "volume",
  s: "time",
  min: "time",
  h: "time",
  day: "time",
  week: "time",
  month: "time",
  year: "time",
  manat: "money",
  "qəpik": "money",
  dollar: "money",
  euro: "money",
  ruble: "money"
};

/** A unit as read: "km/h" has a `per`, "cm^2" a `power`. `spelled` is one no short form was used for. */
interface Unit {
  name: string;
  power: string;
  per: string;
  spelled: boolean;
}

/** Lowercase, with the loose dot of a lowercased "İ" taken off (see normalizeAnswer), and "per cent" as the one word it also is. */
const lower = (text: string) =>
  text.toLowerCase().replace(/i\u0307/g, "i").replace(/(?<!\p{L})per cent(?!\p{L})/gu, "percent");

/** One word or sign as a unit: "cm", "сек", "seconds". */
function unitNamed(word: string): { name: string; spelled: boolean } | null {
  if (Object.prototype.hasOwnProperty.call(unitAliases, word)) return { name: unitAliases[word], spelled: false };
  const spelled = unitWords.find(([, words]) => words.test(word));
  return spelled ? { name: spelled[0], spelled: true } : null;
}

const squareWord = "square|sq\\.?|квадратн\\p{L}+|кв\\.?|kvadrat|kv\\.?";
const cubicWord = "cubic|cu\\.?|кубическ\\p{L}+|кубо(?=метр)|куб\\.?|kub\\.?";
/** "квадратных метров", and without the space "кв.см", "kvadratsantimetr", "кубометров". */
const poweredUnit = new RegExp(
  `^(?:(${squareWord})|(${cubicWord}))(?: |(?<=\\.)|(?<=^(?:kvadrat|kub|kv|кв|кубо?|sq)))(.+)$`,
  "u"
);
/** "santimetr kvadrat", "метров квадратных": the same the other way round. */
const powerBehind = /^(\p{L}+?)(?: ?(kvadrat|kub)| (квадратн\p{L}+|кубическ\p{L}+))$/u;
/** "km/h", "km per hour", "км в час". Only a singular time follows the Russian "в": "в часах" is "in hours". */
const rateUnit = /^(\p{L}+)(?: ?\/ ?| per | в (?=час$|минуту$|секунду$))(\p{L}+)$/u;

/** The start of a rate in a question: a distance, a mass or a volume. */
const rateOver = "\\p{L}*(?:met(?:er|re)s?|метр(?:а|ов|ы|ах)?|metr)|km|cm|m|км|см|sm|м|l|л|kg|кг|kq|g|г|q";

/** What stands after a number, read as a unit, or null when it is not one. */
function readUnit(text: string): Unit | null {
  const rate = rateUnit.exec(text.replace(/^(?:kmh|kph|kmph)$/, "km/h"));
  if (rate) {
    const over = unitNamed(rate[1]);
    const under = unitNamed(rate[2]);
    if (!over || !under || unitKinds[under.name] !== "time") return null;
    return { name: over.name, power: "", per: under.name, spelled: true };
  }

  const words = poweredUnit.exec(text.replace(powerBehind, "$2$3 $1"));
  const [, word, sign = ""] = /^(\p{L}+|[°%‰₼$€₽])(\^?[23])?$/u.exec(words ? words[3] : text) ?? [];
  if (word === undefined || (words && sign)) return null;
  const unit = unitNamed(word);
  if (!unit) return null;
  // "cm2" without a "^" is only read for a length: it is how a phone types cm².
  if (sign && !sign.startsWith("^") && unitKinds[unit.name] !== "length") return null;
  if (words && unitKinds[unit.name] !== "length") return null;
  const power = words ? (words[1] ? "^2" : "^3") : sign && `^${sign.slice(-1)}`;
  return { name: unit.name, power, per: "", spelled: unit.spelled || words !== null };
}

/**
 * A number with something after it: "115°", "16 cm", "−1,5", "3/2", "1 3/5",
 * "2.5 м²", "60 km/h". What follows is read by readUnit.
 */
const numericAnswer = /^([+-]?) ?(?:(\d+) )?(\d+(?:[.,]\d+)?)(?: ?\/ ?(\d+(?:[.,]\d+)?))? ?(.*?)\.?$/u;

/** "1.25" or "1,25" (the comma is the decimal mark in Azerbaijani and Russian) as an exact fraction. */
function decimalToRational(text: string): Rational {
  const [whole, fraction = ""] = text.split(/[.,]/);
  return {
    numerator: BigInt(whole + fraction),
    denominator: 10n ** BigInt(fraction.length)
  };
}

interface NumericAnswer {
  value: Rational;
  /** The "y" of "y = 13", or "". */
  letter: string;
  unit: Unit | null;
  /** What stands after the number and is no unit ("7 students", "6 red balls"), or "". */
  word: string;
}

/**
 * A short answer read as a number, or null when it is not one: an expression,
 * a word answer and "2√3" are only compared as text.
 */
function readNumber(value: string): NumericAnswer | null {
  let text = lower(plainSigns(value));
  const named = /^(\p{L}) ?= ?(.+)$/u.exec(text);
  if (named) text = named[2];
  // ".5" is "0.5".
  text = text.replace(/(?<!\d ?|[.,])([.,])(?=\d)/g, "0$1");
  // "$32" is "32 $".
  text = text.replace(/^([$€₽₼]) ?(\d[^$€₽₼]*)$/u, "$2 $1");
  text = text.replace(/(\d years?) old$/, "$1");

  const match = numericAnswer.exec(text);
  if (!match) return null;
  const [, sign, wholePart, top, bottom, after = ""] = match;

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
  if (sign === "-") number = { ...number, numerator: -number.numerator };

  // A square or cube needs a unit to belong to ("4²" is an expression).
  const unit = after ? readUnit(after) : null;
  if (after && !unit && !/^\p{L}{3,}(?: \p{L}{3,}){0,2}$/u.test(after)) return null;
  return {
    value: number,
    letter: named ? (latinTwins[named[1]] ?? named[1]) : "",
    unit,
    word: after && !unit ? after : ""
  };
}

/** A unit in one spelling: "cm^2", "km/h". */
const unitText = (unit: Unit) => `${unit.name}${unit.power}${unit.per && `/${unit.per}`}`;

/** A short answer read as a number and its unit, or null when it is not one. */
export function parseNumericAnswer(value: string): { value: Rational; unit: string } | null {
  const read = readNumber(value);
  if (!read || read.word || read.letter) return null;
  return { value: read.value, unit: read.unit ? unitText(read.unit) : "" };
}

/** Words that come between "how many" and the thing counted. */
const countFillers = new Set(["of", "the", "more", "different", "всего", "разных", "различных", "ədəd", "dənə", "müxtəlif"]);
/** Words that end the name of the thing counted: what follows is something else. */
const countStops = new Set([
  "than", "and", "or", "in", "on", "at", "for", "from", "to", "with", "if", "that", "who", "which",
  "чем", "и", "или", "в", "во", "на", "из", "у", "с", "к", "от", "для", "если", "что", "котор",
  "və", "ya", "ki", "üçün"
]);
/** Words that change the number itself: "3 thousand" is not 3. */
const magnitude = /^(?:hundred|thousand|million|billion|dozen|сот|сто$|тысяч|миллион|миллиард|десят|дюжин|половин|min$|yüz|milyon|milyard|yarım)/;

/** Words whose forms do not look alike: "5 людей" are "5 человек". */
const unlikeForms = [
  /^(?:persons?|people)$/,
  /^m[ae]n$/,
  /^wom[ae]n$/,
  /^(?:человек|люд(?:и|ей|ям|ях)$)/,
  /^(?:реб[её]н|дет(?:и|ей|ям|ях)$)/,
  /^(?:adam|nəfər|insan)/
];

/** Two forms of one word: "student" and "students", "ученика" and "учеников". */
function sameWord(one: string, other: string): boolean {
  if (unlikeForms.some((forms) => forms.test(one) && forms.test(other))) return true;
  const [short, long] = one.length <= other.length ? [one, other] : [other, one];
  if (long.length - short.length > 4) return false;
  let shared = 0;
  while (shared < short.length && short[shared] === long[shared]) shared += 1;
  // Russian endings replace the last letters; English and Azerbaijani ones are added.
  return /^[а-яё]+$/.test(short) ? shared >= Math.max(3, short.length - 2) : shared >= 3 && shared === short.length;
}

/** What the question asks the number of, up to three words each: ["red", "balls"] of "How many red balls are ...". */
function countedIn(question: string): string[][] {
  const text = lower(plainSigns(question));
  const found: string[][] = [];
  for (const asked of text.matchAll(/(?:^|[^\p{L}])(?:how many|number of|сколько|количество|число|neçə) ([^.,;:?!()]+)/gu)) {
    const counted: string[] = [];
    for (const next of asked[1].split(" ")) {
      if (countFillers.has(next)) continue;
      if (countStops.has(next) || counted.length === 3) break;
      counted.push(next);
    }
    if (counted.length > 0) found.push(counted);
  }
  // "Sinifdəki şagirdlərin sayı neçədir?": what is counted stands before "sayı".
  for (const [, counted] of text.matchAll(/(?<!\p{L})(\p{L}{3,}?)(?:l[aə]r)?[ıiuü]n say[ıi]/gu)) found.push([counted]);
  return found;
}

/** Whether the question asks how many of this there are: "students" after "How many students ...", "red balls" after "How many red balls ...". */
function isCounted(words: string, question: string): boolean {
  const given = words.split(" ");
  if (given.some((word) => magnitude.test(word))) return false;
  return countedIn(question).some((counted) => {
    // Each word in its turn, so "balls" is taken without its "red" and not the other way round.
    let from = 0;
    return given.every((word) => {
      const at = counted.findIndex((next, index) => index >= from && sameWord(next, word));
      from = at + 1;
      return at >= 0;
    });
  });
}

/** Whether the question asks for its answer in this: "30 newtons" after "What is its weight in newtons?", "в ньютонах", "nyutonla". */
function isAskedIn(words: string, question: string): boolean {
  // "How many apples are in baskets?" asks for no baskets.
  if (magnitude.test(words) || countedIn(question).length > 0) return false;
  const given = words.split(" ");
  const asking = lower(plainSigns(askingPart(question)));
  return [
    ...asking.matchAll(/(?<!\p{L})(?:in|в) (\p{L}+(?: \p{L}+){0,2})/gu),
    ...asking.matchAll(/(?<!\p{L})((?:(?:kvadrat|kub) )?\p{L}{3,})(?:l[aə]| ilə)(?!\p{L})/gu)
  ].some(([, named]) => {
    const wanted = named.split(" ");
    return given.every((word, index) => index < wanted.length && sameWord(wanted[index], word));
  });
}

/** The units a question names, and among them the ones it asks for ("Give the answer in seconds"). */
function unitsIn(question: string): { asked: Unit[]; named: Unit[] } {
  const asked: Unit[] = [];
  const named: Unit[] = [];
  const text = lower(plainSigns(question));
  const word = `(?:(?:${squareWord}|${cubicWord})(?: |(?<=\\.)))?(?:\\p{L}+|[°%‰₼])(?:\\^?[23](?!\\d))?`;
  // A rate only of two units, so "cost per hour" still leaves the hour to be read.
  const found = new RegExp(`(?:${rateOver})(?: ?/ ?| per | в (?=(?:час|минуту|секунду)(?!\\p{L})))\\p{L}+|${word}`, "gu");

  for (const match of text.matchAll(found)) {
    const unit = readUnit(match[0]);
    if (!unit) continue;
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    // "Convert 0.3 km to metres", "Переведите 3 часа в минуты", "3 saatı dəqiqəyə çevirin".
    const isConverted =
      /(?<!\p{L})(?:(?:convert|change|express|turn)\p{L}*(?:[^.?!]|\.(?=\d))* (?:in)?to|(?:перев(?:ед|ест|од)|выраз|преобраз)\p{L}*(?:[^.?!]|\.(?=\d))* в) $/u.test(before) ||
      /^-?\p{L}{0,3} (?:çevir|keçir)/u.test(after);
    const isAsked =
      isConverted ||
      /(?:^|[^\p{L}])(?:in|how many|how much|сколько|neçə) (?:full |whole |полных |целых |tam )?$/u.test(before) ||
      // "в секундах" and "в см" are "in seconds" and "in cm"; "в час" is "an hour".
      (/(?:^|[^\p{L}])в $/u.test(before) && (/ах$/.test(match[0]) || !unit.spelled || unit.per !== "")) ||
      /^ ilə(?!\p{L})/u.test(after) ||
      /(?:lə|la)$/.test(match[0]);
    // A lone letter is a unit after a number ("5 m") and a variable elsewhere.
    if (/^\p{L}[23]?$/u.test(match[0]) && !isAsked && !/\d ?$/.test(before)) continue;
    // "bazar günü" is a Sunday and "yanvar ayı" is January: no length of time.
    if (/^(?:gün|ay|il)[üıi]/u.test(match[0]) && !isAsked) continue;
    if (isAsked) asked.push(unit);
    named.push(unit);
    if (unit.per) {
      named.push({ ...unit, per: "" }, { name: unit.per, power: "", per: "", spelled: unit.spelled });
    }
  }
  return { asked, named };
}

const unitKind = (unit: Unit) => `${unitKinds[unit.name]}${unit.per && `/${unitKinds[unit.per]}`}`;

/** The words that say what is asked for, by the kind of unit it is measured in. */
const quantityWords: Array<[kind: string, words: RegExp]> = [
  // Temperatures are in degrees too.
  ["angle", /(?<!\p{L})(?:angle|уг(?:ол|л)|buca[qğ]|temperatur|температур|потепле|похолод)|[∠αβγφ]/u],
  [
    "length",
    /(?<!\p{L})(?:length|width|height|sides?(?!\p{L})|perimeter|distance|radius|diameter|diagonal|area|volume|how (?:far|tall|high|long|wide|deep)|длин|ширин|высот|сторон|периметр|расстояни|радиус|диаметр|диагонал|площад|объ[её]м|uzunlu|hündürlü|tərəf|perimetr|məsafə|diametr|diaqonal|sahə|həcm)/u
  ],
  ["volume", /(?<!\p{L})(?:volume|capacity|объ[её]м|вместим|həcm|tutum)/u],
  ["mass", /(?<!\p{L})(?:mass|weigh|how heavy|масс|вес(?:ит|а|у|ом)?(?!\p{L})|kütlə|çəki)/u],
  ["time", /(?<!\p{L})(?:time(?!s)|when|how (?:long|old)|age(?!\p{L})|врем|когда|как долго|возраст|vaxt|zaman|müddət|yaş)/u],
  ["money", /(?<!\p{L})(?:price|cost|pay|paid|money|profit|salary|earn|цен[аеуы]|сто(?:ит|ят|имост)|заплат|денег|прибыл|зарплат|pul(?!\p{L})|ödə|maaş)/u],
  ["share", /(?<!\p{L})(?:(?:what|which) percent|percentage|какой процент|процентов|neçə faiz)/u],
  ["rate", /(?<!\p{L})(?:speed|velocity|rate(?!\p{L})|how fast|скорост|sürət)/u]
];

const quantitiesIn = (text: string) => quantityWords.flatMap(([kind, words]) => (words.test(text) ? [kind] : []));

/** The sentences of a question that ask for something, or all of it when none can be told apart. */
function askingPart(question: string): string {
  const asking = lower(plainSigns(question))
    .split(/(?<=[.?!]) /)
    .filter((sentence) =>
      /\?|(?<!\p{L})(?:find|determine|calculate|give(?!n)|what|how|найд|найти|определ|вычисл|сколько|чему|ответ|tap|hesabla|müəyyən|neçə|cavab)/u.test(sentence)
    );
  return asking.length > 0 ? asking.join(" ") : question;
}

/**
 * What stands between "find" and what is to be found: "Find the *total surface*
 * area", but not "the side of a square with area ...". Of two, the first is the
 * one: "площадь прямоугольника со сторонами 5 см и 4 см" asks for no side.
 */
const foundAfter =
  "(?<!\\p{L})(?:find|calculate|determine|what is|what's|найдите|найти|вычислите|определите|чему равн[аоы]?|чему равен|как(?:ова?|ую|ая|ой)) " +
  "(?:(?!(?:of|with|if|when|whose|from|и|с|у|по|при|если|area|volume|площадь|объ[её]м) )[\\p{L}']+ ){0,3}?";
const areaAsked = new RegExp(`${foundAfter}(?:area|площадь(?!ю| котор))(?!\\p{L})|sahə\\p{L}* (?:tap|hesabla|müəyyən|neçə|nə)`, "u");
const volumeAsked = new RegExp(`${foundAfter}(?:volume|объ[её]м)(?!\\p{L}| котор)|həcm\\p{L}* (?:tap|hesabla|müəyyən|neçə|nə)`, "u");
const lengthAsked = new RegExp(
  `${foundAfter}(?:length|width|height|sides?|perimeter|distance|radius|diameter|diagonal|edge|длин|ширин|высот|сторон|периметр|расстояни|радиус|диаметр|диагонал|ребр)|` +
    "how (?:far|tall|high|long|wide|deep)|" +
    "(?:uzunlu|hündürlü|tərəf|perimetr|məsafə|radius|diametr|diaqonal)\\p{L}* (?:tap|hesabla|müəyyən|neçə|nə)",
  "u"
);

/**
 * Whether a length was given where the question names the square or cubic unit
 * of its answer: "250 cm" for an area in cm². A question can name cm² for
 * something else ("The area is 64 cm². Find the side."), so the unit counts
 * only when it is asked for, or belongs to the area or volume that is.
 */
function missesPower(unit: Unit, asking: string, asked: Unit[], named: Unit[]): boolean {
  if (unit.per || unitKinds[unit.name] !== "length" || lengthAsked.test(asking)) return false;
  const area = areaAsked.test(asking);
  const volume = volumeAsked.test(asking);
  const powers = (units: Unit[]) => units.filter((other) => other.name === unit.name && !other.per).map((other) => other.power);
  let wanted = powers(asked);
  if (wanted.length === 0) wanted = powers(named).filter((power) => (power === "^2" && area) || (power === "^3" && volume));
  return wanted.length > 0 && !wanted.includes("") && !wanted.includes(unit.power);
}

/**
 * Whether "20%" can be the answer to a question whose key is a plain 20: only
 * where per cent is asked for, since 0.5% is not a probability of 0.5. An
 * amount given in per cent ("a discount of 20%") does not ask for one, and
 * then the rest of the question decides (see unitFits).
 */
function percentFits(question: string): boolean | null {
  const text = lower(plainSigns(question));
  if (!/%|percent|процент|faiz/.test(text)) return false;
  if (/(?<!\d[ \\-]{0,2})(?:%|percent|процент|faiz)/.test(text)) return true;
  // "How did the price change?" after two changes in per cent.
  if (/chang|измен|dəyiş/.test(askingPart(question))) return true;
  return /(?:find|calculate|what is|how much is|найдите|найти|вычислите|сколько будет|чему равн[оы]) \d+(?:[.,]\d+)? ?(?:%|percent|процент\p{L}*)(?!\p{L}| ?[+-])|\d ?(?:%|faiz)\S* (?:tap|hesabla)/u.test(text)
    ? false
    : null;
}

/**
 * Whether a unit the student wrote fits the question, when the key has none
 * to compare it with: "252 seconds" is right where the answer is asked for in
 * seconds, and "252 minutes" and "252 metres" are not.
 *
 * A unit the question asks for settles it. Otherwise a short form ("16 m") is
 * taken as it always has been, but for a length in place of the square unit
 * the question names (see missesPower) and a "%" nobody asked for. A written
 * out one, or a speed, has to be of the kind the question asks for ("45 degrees" for
 * an angle), or names when it does not say, and the question must give no other
 * unit of that kind.
 */
function unitFits(unit: Unit, question: string): boolean {
  const { asked, named } = unitsIn(question);
  // "24 cm" for an area is taken as it always has been, "24 centimetres" is a length.
  const sameUnit = (other: Unit) =>
    other.name === unit.name &&
    other.per === unit.per &&
    (!other.power || (!unit.power && !unit.spelled) || other.power === unit.power);
  const kind = unitKind(unit);
  const asking = askingPart(question);
  if (missesPower(unit, asking, asked, named)) return false;

  const wanted = asked.filter((other) => unitKind(other) === kind);
  if (wanted.length > 0) return wanted.some(sameUnit);
  if (unit.name === "%") {
    const fits = percentFits(question);
    if (fits !== null) return fits;
  } else if (!unit.spelled) return true;

  // Another unit is asked for, or the number of something.
  if (unitsIn(asking).asked.length > 0) return false;
  const countsThings = countedIn(question).some(
    (counted) => quantitiesIn(counted.join(" ")).length === 0 && !counted.some((word) => readUnit(word) !== null)
  );
  // "Temperatur neçə dəyişdi?" asks how much, with the word for how many.
  if (countsThings && !(unit.name === "°" && /temperatur|температур/u.test(asking))) return false;
  const quantities = quantitiesIn(asking);
  const isAskedKind = quantities.includes(unit.per ? "rate" : kind);
  if (quantities.length > 0 && !isAskedKind) return false;

  const given = named.filter((other) => unitKind(other) === kind);
  if (given.length > 0) return given.every((other) => other.name === unit.name && other.per === unit.per);
  if (unit.per) {
    // A speed nobody wrote in the question has to come from its own distance and time.
    return [unit.name, unit.per].every((part) => {
      const parts = named.filter((other) => !other.per && unitKinds[other.name] === unitKinds[part]);
      return parts.length > 0 && parts.every((other) => other.name === part);
    });
  }
  // "Find x in the drawing" can be an angle as well as anything else.
  if (unit.name === "°" && quantities.length === 0 && named.length === 0) return true;
  // "0.5 percent" is not 0.5, unless percent is what the question is about.
  return isAskedKind;
}

/** The one letter a question asks for ("Find y", "Find its y-coordinate"), or "". */
function letterAsked(question: string): string {
  const text = lower(plainSigns(question)).replace(/-coordinate/g, "");
  if (/(?:найдите|найти) (?:её |ее |его )?ординату|ordinatını tap/.test(text)) return "y";
  if (/(?:найдите|найти) (?:её |ее |его )?абсциссу|absisini tap/.test(text)) return "x";
  const found =
    /(?:^|[^\p{L}])(?:find|value of|найдите|найти|значение|чему равен|чему равно) (?:its |the )?(?:value of )?(?:значение )?(\p{L})(?![\p{L}\d^(]| ?[+*/=-] ?[\p{L}\d(])/u.exec(
      text
    );
  if (!found) return "";
  const letter = latinTwins[found[1]] ?? found[1];
  // "Find a number" asks for no letter, and neither does a Russian one-letter word.
  const isArticle = letter === "a" && /^ (?!if|when|where|если|при)\p{L}{2}/u.test(text.slice(found.index + found[0].length));
  return /^[a-z]$/.test(letter) && !isArticle ? letter : "";
}

/** Whether "y = " in front of a number names what the question is about. */
function letterFits(letter: string, question: string): boolean {
  const asked = letterAsked(question);
  if (asked) return asked === letter;
  const text = lower(plainSigns(question));
  return [...text.matchAll(/\p{L}+/gu)].some((match) => (latinTwins[match[0]] ?? match[0]) === letter);
}

/** "a + b = 16" without its "a + b =", when that is just what the question asks the value of. */
function withoutAskedSum(answer: string, question: string): string {
  const [, sum, value] = /^([^=]*\p{L}[^=]*[+*/-][^=]*)=([^=]+)$/u.exec(lower(plainSigns(answer))) ?? [];
  if (sum === undefined) return answer;
  const squeeze = (text: string) => text.replace(/ /g, "");
  const text = squeeze(lower(plainSigns(question)));
  const asked = ["valueof", "find", "calculate", "значение", "значениесуммы", "найдите", "чемуравно"].some((before) => {
    const at = text.indexOf(before + squeeze(sum));
    return at >= 0 && /^(?:$|[.,;?!]|(?:if|when|если|при)(?!\p{L}?[+*/^-]))/u.test(text.slice(at + before.length + squeeze(sum).length));
  });
  return asked ? value.trim() : answer;
}

/** "в 3 раза" without its "в", when the question asks "Во сколько раз": the word it puts in front of "how many" may stand in front of the number. */
function withoutAskedLead(answer: string, question: string): string {
  const [, lead, rest] = /^(in|by|after|во?|на|за|через) ([+-]?\d.*)$/u.exec(lower(plainSigns(answer))) ?? [];
  if (lead === undefined) return answer;
  const asked = new RegExp(`(?<!\\p{L})${lead === "в" ? "во?" : lead} ?(?:how many|how much|сколько)(?!\\p{L})`, "u");
  return asked.test(lower(plainSigns(question))) ? rest : answer;
}

/**
 * The words of a bare sum: "What is 2m + 3m?". Any other word tells a story
 * ("Ali runs 5m + 7m"), where the letter can be the unit.
 */
const sumWords =
  /^(?:what|is|are|the|an|of|and|or|from|to|by|in|as|it|if|let|find|work|out|calculate|evaluate|compute|write|give|add|subtract|multiply|divide|sum|difference|product|value|result|answer|equals?|your|following|this|terms?|single|сколько|будет|чему|равн\p{L}*|это|найд\p{L}*|найти|вычисл\p{L}*|посчита\p{L}*|реши\p{L}*|пример\p{L}*|сложи\p{L}*|вычт\p{L}*|умнож\p{L}*|сумм\p{L}*|разност\p{L}*|произведени\p{L}*|значени\p{L}*|результат\p{L}*|ответ\p{L}*|запиши\p{L}*|напиши\p{L}*|если|то|neçə\p{L}*|nə\p{L}*|hesabla\p{L}*|tap\p{L}*|cəm\p{L}*|fərq\p{L}*|hasil\p{L}*|topla\p{L}*|çıx\p{L}*|vur\p{L}*|bərabər\p{L}*|edir|edər|olar|cavab\p{L}*|yaz\p{L}*|və|əgər|misal\p{L}*)$/u;

/**
 * Whether the letter straight behind the number of a right answer ("5m",
 * "6m²", "7с") is an algebra letter of the question and not a unit, so that
 * the number alone is only part of the answer.
 *
 * Whatever shows that the unit is meant comes first, since a right answer must
 * not be marked wrong: the unit in words or asked for, "16 m" with a space, a
 * speed in it, another unit of the same kind. Then what is only said of
 * algebra ("simplify", "solve for m"). After that a sum ("2m + 3m"), "m =" or a
 * "m²" of its own is algebra, as long as the question says nothing else (see
 * sumWords). When nothing tells, the number counts.
 */
function isAlgebraLetter(unit: Unit, correctAnswer: string, question: string): boolean {
  const [, letter] = /\d(\p{L})(?:\^?[23])?\.?$/u.exec(lower(plainSigns(correctAnswer))) ?? [];
  if (letter === undefined) return false;

  // The same letter on another keyboard: "м" for "m".
  const twins = [letter, latinTwins[letter] ?? letter, ...Object.keys(unitAliases).filter((name) => name.length === 1 && unitAliases[name] === unit.name)];
  const l = `(?:${twins.join("|")})(?!\\p{L})`;
  const text = lower(plainSigns(question));
  const has = (pattern: string) => new RegExp(pattern, "u").test(text);

  const { asked, named } = unitsIn(question);
  const saysUnit =
    asked.some((other) => other.name === unit.name) ||
    named.some((other) =>
      other.name === unit.name ? other.spelled || other.per !== "" : other.per === unit.name || unitKind(other) === unitKind(unit)
    ) ||
    has(`\\d ${l}`) ||
    // "Find the area (m²).", "Площадь, м²".
    has(`(?:(?<![\\p{L}\\d])\\(|, )${l}(?:\\^[23])?(?:\\)|[.?]?$)`);
  if (saysUnit) return false;

  const term = `\\d${l}(?:\\^[23])?`;
  if (has(`(?:solve for|terms of|value of|variable|через|относительно|переменн\\p{L}*) ${l}`)) return true;
  if (
    has(term) &&
    has("simplif|expand(?!s|ed|ing)|factori[sz]e|like terms|expression|polynomial|упрост|разлож|раскро\\p{L}* скобк|подобн|выражени|многочлен|sadələş|ifadə|çoxhədli")
  ) {
    return true;
  }

  if (!(text.match(/\p{L}{2,}/gu) ?? []).every((word) => sumWords.test(word))) return false;
  return (
    has(`${term} ?[+=]|\\+ ?${term}|${term} ?- ?[\\d(]|\\d\\)? ?- ?${term}`) ||
    has(`(?<![\\p{L}\\d]|\\d )${l}(?:\\^[23])? ?[+=]|\\+ ?${l}`) ||
    has(`(?<![\\p{L}\\d]|\\d |(?:per|each|every|one|a|за|на|каждый|hər|bir) ?|/ ?)${l}\\^[23]`)
  );
}

/**
 * Whether two answers are the same number, written in any form: "2/10" and
 * "1/5", "1.5", "1,5" and "3/2", "-4" and "−4" (the bank prints the minus
 * sign, which a phone keyboard does not have).
 *
 * The unit may be left out on either side ("115" for "115°", "16" for
 * "16 cm"), since students cannot type the signs easily and keys are now
 * written without them. Where both give a unit, it must be the same one, so
 * "16 m" is still wrong against "16 cm". Where only the student gives one, it
 * must fit the question (see unitFits), and any other word must be what the
 * question counts: "7 students" for "How many students ...?" (see isCounted), or
 * asks for its answer in: "30 newtons" (see isAskedIn).
 *
 * A letter that is a unit can be an algebra letter instead: "5" is not "5m"
 * after "Simplify 2m + 3m" (see isAlgebraLetter).
 *
 * "y = 13" is 13 when the question is about y. The other way round is not
 * taken: a key of "x = 4" can be the equation of a line, and 4 is not one.
 *
 * Only exact equality counts: "0.33" is not "1/3". A rounded decimal is a
 * different answer, and accepting it would mark wrong working right.
 */
export function numbersMatch(answer: string, correctAnswer: string, question?: string): boolean {
  const given = readNumber(
    question === undefined ? answer : withoutAskedLead(withoutAskedSum(answer, question), question)
  );
  const expected = readNumber(correctAnswer);
  if (!given || !expected || expected.word) return false;
  if (given.value.numerator * expected.value.denominator !== expected.value.numerator * given.value.denominator) {
    return false;
  }

  if (expected.letter) {
    if (given.letter !== expected.letter) return false;
  } else if (given.letter && question !== undefined && !letterFits(given.letter, question)) {
    return false;
  }

  if (given.word) {
    return !expected.unit && question !== undefined && (isCounted(given.word, question) || isAskedIn(given.word, question));
  }
  if (!given.unit) return !expected.unit || question === undefined || !isAlgebraLetter(expected.unit, correctAnswer, question);
  if (expected.unit) return unitText(given.unit) === unitText(expected.unit);
  return question === undefined || unitFits(given.unit, question);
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
  /**
   * When an admin took it off the public list, or null. It stays with friends
   * until the admin allows it again. Absent from an API that predates it.
   */
  takenDownAt?: string | null;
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
  /**
   * Who made it. A reader who is not their friend is not given the name or the
   * photo: `fullName` is then the "@" and the username, and `avatarUrl` null.
   */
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
  /**
   * All the text of one test together (see studentTestTextLength). Each field
   * has its own limit, and thirty questions filled to all of them came to four
   * times this, which every reader of the test had to carry.
   */
  maxTotalText: 60_000,
  maxMinutes: 180
} as const;

/** How many characters a test's title and the questions its owner wrote come to, for `maxTotalText`. */
export function studentTestTextLength(test: Pick<StudentTestDraft, "title" | "items">): number {
  return test.items.reduce(
    (sum, item) =>
      item.kind === "own"
        ? sum +
          item.prompt.length +
          item.correctAnswer.length +
          item.explanation.length +
          item.options.reduce((length, option) => length + option.length, 0)
        : sum,
    test.title.length
  );
}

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
  /** The reading text the question is about, while both are in the bank. Absent from an API that predates it. */
  passage?: { title: string; body: string } | null;
  /** The student-made test it came from, while that test still exists. */
  studentTest: { id: string; title: string; visibility: TestVisibility; takenDownAt?: string | null } | null;
}
