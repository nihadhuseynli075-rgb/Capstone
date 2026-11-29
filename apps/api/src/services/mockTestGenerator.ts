import type {
  BankQuestion,
  Difficulty,
  DifficultyMode,
  ExamPassage,
  ExamQuestion,
  SiteLanguage,
  TestSettings
} from "@grade9/shared";
import {
  difficultiesHardestFirst,
  difficultyMix,
  fullMockSector,
  levelsDrawn,
  subjectName,
  subjectsCovered,
  topicName
} from "@grade9/shared";
import { writtenMarkingEnabled } from "../lib/env";
import type { AttemptQuestion } from "../repositories/attemptRepository";
import { examPassages } from "../repositories/passageRepository";
import { listQuestions } from "../repositories/questionRepository";
import { localizeQuestion } from "./questionTranslations";

export interface GeneratedTest {
  title: string;
  questions: BankQuestion[];
  requestedCount: number;
  /** True when the bank did not hold enough questions to fill the request. */
  short: boolean;
  /** The reading passages the questions point at, by id, to be shown beside them. */
  passages: Map<string, ExamPassage>;
}

/** Fisher-Yates, so every question has an equal chance of being picked. */
function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

/**
 * A subject's questions as the units a paper is drawn in, in random order:
 * each passage's questions together, in the passage's own order (numbered
 * ones first, then the rest by id), and every other question on its own.
 *
 * Nihad asked for this on 7 Nov 2026: drawn one by one, five questions on one
 * text came scattered through the paper, between maths questions, and the
 * student had to go back and find the text again each time.
 */
export function drawingUnits(questions: BankQuestion[]): BankQuestion[][] {
  const byPassage = new Map<string, BankQuestion[]>();
  const units: BankQuestion[][] = [];

  for (const question of questions) {
    if (!question.passageId) {
      units.push([question]);
      continue;
    }
    const group = byPassage.get(question.passageId);
    if (group) {
      group.push(question);
    } else {
      const fresh = [question];
      byPassage.set(question.passageId, fresh);
      units.push(fresh);
    }
  }

  const order = (question: BankQuestion) => question.passageOrder ?? Number.MAX_SAFE_INTEGER;
  for (const group of byPassage.values()) {
    group.sort((a, b) => order(a) - order(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  return shuffle(units);
}

/**
 * The first `count` questions of a subject's units, a whole unit at a time
 * where it fits. A passage with more questions than are left gives its first
 * ones, so the paper is still exactly the size asked for.
 */
export function takeFromUnits(units: BankQuestion[][], count: number): BankQuestion[] {
  const picked: BankQuestion[] = [];
  for (const unit of units) {
    if (picked.length >= count) break;
    picked.push(...unit.slice(0, count - picked.length));
  }
  return picked;
}

/**
 * The level a unit counts as: its hardest question's. A passage is kept
 * together, so one with easy and hard questions on it has to count as one.
 */
function unitLevel(unit: BankQuestion[]): Difficulty {
  return difficultiesHardestFirst.find((level) => unit.some((question) => question.difficulty === level)) ?? "easy";
}

/**
 * How many of `count` questions each level is meant to fill, going by
 * difficultyMix. What rounding down leaves over goes to the test's own level.
 */
export function mixTargets(mode: Difficulty, count: number): Record<Difficulty, number> {
  const targets: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  for (const level of difficultiesHardestFirst) {
    // The small addition is for shares like 0.3 that a computer cannot hold
    // exactly: 10 x 0.3 must be 3, never 2.
    targets[level] = Math.floor(count * (difficultyMix[mode][level] ?? 0) + 1e-9);
  }
  targets[mode] += count - targets.easy - targets.medium - targets.hard;
  return targets;
}

/**
 * The questions of a preset test: each level's share (see difficultyMix) from
 * that level's units, then whatever is still missing from the hardest level
 * with any left. So a Hard test takes every hard question it can use before
 * it fills up with easier ones, and is only short when all three levels
 * together cannot fill it.
 *
 * A passage cut short by one level's share is finished off before another
 * unit is started, so its questions still come together and in order. The
 * units are shuffled at the end: in the order they were picked, a paper would
 * run from its hardest question to its easiest.
 */
export function takeMixed(units: BankQuestion[][], count: number, mode: Difficulty): BankQuestion[] {
  const taken = new Map<BankQuestion[], number>();
  let left = count;

  /** Takes up to `most` questions from these units, a partly taken unit first. */
  const takeFrom = (from: BankQuestion[][], most: number) => {
    let room = Math.min(most, left);
    const partlyTakenFirst = [...from].sort((a, b) => Number(taken.has(b)) - Number(taken.has(a)));
    for (const unit of partlyTakenFirst) {
      if (room === 0) break;
      const already = taken.get(unit) ?? 0;
      const more = Math.min(room, unit.length - already);
      if (more === 0) continue;
      taken.set(unit, already + more);
      room -= more;
      left -= more;
    }
  };

  const byLevel = (level: Difficulty) => units.filter((unit) => unitLevel(unit) === level);
  const targets = mixTargets(mode, count);
  for (const level of difficultiesHardestFirst) takeFrom(byLevel(level), targets[level]);
  for (const level of difficultiesHardestFirst) takeFrom(byLevel(level), left);

  return shuffle([...taken]).flatMap(([unit, number]) => unit.slice(0, number));
}

/**
 * The level a test is recorded as, which is what its weight in "best test so
 * far" and a friend's figures goes by (see attemptScoreValue).
 *
 * A preset fills up with easier questions when the bank has too few of its own
 * level (see takeMixed), and with none at all it is only a mix of easier
 * ones: a "Hard" test of medium and easy questions was recorded as Hard and
 * counted 1.5 times, over a Medium one (BUG-051, 26 Nov 2026). So a preset
 * with not one question of its own level is recorded as custom, the level of a
 * mixed paper, and a custom test is custom whatever it holds. One with a
 * question of its own level keeps it, as before.
 */
export function recordedDifficultyMode(
  mode: DifficultyMode,
  served: ReadonlyArray<{ difficulty: Difficulty }>
): DifficultyMode {
  if (mode === "custom") return mode;
  return served.some((question) => question.difficulty === mode) ? mode : "custom";
}

/**
 * How many questions each subject gives a paper of `count`, given how many
 * each can supply: as even a share as the bank allows. The share one subject
 * cannot fill goes to the others, so a full mock is short only when the bank
 * as a whole is. Any question left over after an even split goes to the
 * subjects first in the list (Maths, then English), as a paper prints them.
 */
export function shareQuestions(count: number, available: number[]): number[] {
  const shares = available.map(() => 0);
  let left = Math.min(
    count,
    available.reduce((total, n) => total + n, 0)
  );

  while (left > 0) {
    const open = available.map((n, index) => index).filter((index) => shares[index] < available[index]);
    const each = Math.max(1, Math.floor(left / open.length));

    for (const index of open) {
      if (left === 0) break;
      const take = Math.min(each, available[index] - shares[index], left);
      shares[index] += take;
      left -= take;
    }
  }

  return shares;
}

/**
 * Draws a test out of the question bank.
 *
 * A named difficulty draws mostly its own level and fills up with easier ones:
 * Medium takes easy questions too, and Hard all three (see takeMixed). Custom
 * mode draws from every difficulty, unless the student chose one for it
 * (`customDifficulty`), when it keeps to that one.
 *
 * A full mock (see fullMockId) draws from each of its three subjects in turn,
 * every topic of each, an even share apiece (see shareQuestions). Its
 * questions come subject by subject, Maths first, the way the exam is printed,
 * and in random order within each.
 *
 * `language` is the student's site language when they asked for the test. The
 * questions come back already in it, where their subject follows the site
 * language and a translation exists, so everything built from them (what the
 * student sees, and the copy marking works from) agrees with each other.
 */
export async function generateMockTest(
  settings: TestSettings,
  language?: SiteLanguage
): Promise<GeneratedTest> {
  const mode = settings.difficultyMode;
  const difficulties = levelsDrawn(mode, settings.customDifficulty);

  const sector = fullMockSector(settings.subjectId);
  const subjectIds = subjectsCovered(settings.subjectId);

  const pools = await Promise.all(
    subjectIds.map(async (subjectId) =>
      drawingUnits(
        await listQuestions({
          subjectId,
          // A full mock covers every topic; only a single subject is narrowed.
          topicIds: !sector && settings.topicIds.length > 0 ? settings.topicIds : undefined,
          difficulties,
          // A draft has no options or answer yet, and an image-pending one is missing
          // the diagram it is about.
          readyOnly: true,
          // A written answer needs the AI marker. Without one, never serve a
          // question nobody can mark.
          excludeTypes: writtenMarkingEnabled ? [] : ["open-ended"]
        })
      )
    )
  );

  const shares = shareQuestions(
    settings.questionCount,
    pools.map((units) => units.reduce((total, unit) => total + unit.length, 0))
  );

  const picked = pools
    .flatMap((units, index) =>
      mode === "custom" ? takeFromUnits(units, shares[index]) : takeMixed(units, shares[index], mode)
    )
    .map((question) => localizeQuestion(question, language));

  const passages = await examPassages(picked.flatMap((question) => (question.passageId ? [question.passageId] : [])));

  const topicLabel =
    settings.topicIds.length === 1
      ? topicName(settings.subjectId, settings.topicIds[0])
      : `${settings.topicIds.length} topics`;

  return {
    title: sector ? subjectName(settings.subjectId) : `${subjectName(settings.subjectId)} - ${topicLabel} mock test`,
    questions: picked,
    requestedCount: settings.questionCount,
    short: picked.length < settings.questionCount,
    passages
  };
}

/**
 * The copy of a served question kept on the attempt.
 *
 * Marking and the results page both read this, never the bank, so what was
 * served, what is marked against and what is reviewed cannot drift apart. That
 * includes the language: a question served in Russian is marked against its
 * Russian options even if its translation is edited a minute later.
 */
export function toAttemptQuestion(question: BankQuestion, position: number): AttemptQuestion {
  return {
    questionId: question.id,
    position,
    subjectId: question.subjectId,
    topicId: question.topicId,
    difficulty: question.difficulty,
    type: question.type,
    prompt: question.prompt,
    options: question.options,
    correctAnswer: question.correctAnswer,
    marks: question.marks,
    explanation: question.explanation,
    imageUrl: question.imageUrl,
    studentAnswer: null,
    isCorrect: null,
    score: null,
    feedback: null
  };
}

/**
 * Strips answers and explanations before a question is sent to the browser,
 * and puts its passage beside it. A passage that could not be found (deleted
 * a moment ago) leaves the question without one rather than failing the test.
 */
export function toExamQuestion(question: BankQuestion, passages?: Map<string, ExamPassage>): ExamQuestion {
  return {
    passage: (question.passageId && passages?.get(question.passageId)) || null,
    id: question.id,
    subjectId: question.subjectId,
    topicId: question.topicId,
    difficulty: question.difficulty,
    type: question.type,
    prompt: question.prompt,
    options: question.options,
    marks: question.marks,
    imageUrl: question.imageUrl
  };
}
