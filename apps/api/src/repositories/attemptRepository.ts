import { randomInt, randomUUID } from "node:crypto";
import { shownTime, type AttemptSummary, type DifficultyMode, type TestSettings, type TopicPerformance } from "@grade9/shared";
import { env } from "../lib/env";
import { isUuid } from "../lib/ids";
import { supabaseAdmin } from "../lib/supabaseAdmin";
import { isLeftUnfinished, type UnfinishedTest } from "../services/unfinishedTests";
import { accountIdFor } from "./profileRepository";
import { readAllPages } from "./questionRepository";

/** Answer rows written at once when a submission is saved. */
const ANSWER_WRITES_AT_ONCE = 8;

/** The waits before each further try of a write the database did not answer. */
const SAVE_RETRY_DELAYS_MS = [500, 1500, 3000];

/**
 * Whether a failed write may go through a moment later: the database could
 * not be reached (no code at all), was starting, stopping or full (classes 08,
 * 53 and 57), or PostgREST had lost it (PGRST000 to PGRST003). Anything else
 * is an answer, and asking again would only get the same one. It would also
 * keep a paper that cannot be saved standing as handed in, which is when its
 * student may read the answers.
 */
export function mayPassSoon(error: { code?: string }): boolean {
  return !error.code || /^(?:08|53|57|PGRST00[0-3]$)/.test(error.code);
}

/**
 * Makes a write again while the database cannot be reached. One dropped
 * connection in the middle of a hand-in left the result half saved for good:
 * a full score over answers shown as left blank (hunt of 23 Dec 2026, P37).
 */
export async function untilAnswered<T extends { error: { code?: string } | null }>(
  write: () => PromiseLike<T>,
  delaysMs: readonly number[] = SAVE_RETRY_DELAYS_MS
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const result = await write();
    if (!result.error || attempt >= delaysMs.length || !mayPassSoon(result.error)) return result;
    await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
  }
}

/**
 * A question exactly as it was served to the student for one attempt.
 *
 * The answer and explanation are copied here rather than only referenced, so
 * editing or deleting a question later never rewrites somebody's past result.
 */
export interface AttemptQuestion {
  questionId: string | null;
  position: number;
  subjectId: string;
  topicId: string;
  difficulty: string;
  type: string;
  prompt: string;
  options: string[];
  correctAnswer: string;
  /** What the question was worth when it was served, not what it is worth now. */
  marks: number;
  explanation: string;
  imageUrl: string | null;
  studentAnswer: string | null;
  isCorrect: boolean | null;
  /**
   * Marks awarded. Null until the attempt is submitted, and after it for a
   * written answer the marker could not reach, which is left out of the total.
   */
  score: number | null;
  /** The marker's feedback on a written answer. Null for every other type. */
  feedback: string | null;
}

export interface StoredAttempt {
  id: string;
  studentKey: string;
  settings: TestSettings;
  questions: AttemptQuestion[];
  score: number | null;
  totalMarks: number | null;
  totalQuestions: number | null;
  percentage: number | null;
  timeTakenSeconds: number | null;
  createdAt: string;
  submittedAt: string | null;
  /** The student-made test this attempt sat, or null for one drawn from the bank. */
  studentTestId: string | null;
  /** When the clock was paused, or null while it runs (0021). */
  pausedAt: string | null;
  /** Seconds of every finished pause, which the time limit does not count. */
  pausedSeconds: number;
}

const memoryAttempts = new Map<string, StoredAttempt>();

/**
 * The account an attempt belongs to, if it belongs to one at all.
 *
 * `studentKey` is an auth user id once somebody has signed in, and a key their
 * browser made up before that. Only the first of those is a real account, and
 * the foreign key on `student_id` would reject the second, so it has to be
 * looked up rather than assumed.
 *
 * Guests are the common case early on and cost one lookup that finds nothing;
 * this runs once when a test is generated, not on every request.
 */
function findAccountId(studentKey: string): Promise<string | null> {
  // Not being able to link an attempt is not a reason to refuse to start the
  // test. `student_key` still identifies the student either way.
  return accountIdFor(studentKey).catch(() => null);
}

export async function createAttempt(input: {
  studentKey: string;
  settings: TestSettings;
  questions: AttemptQuestion[];
  /** Set when the attempt sits a student-made test (see studentTestRepository). */
  studentTestId?: string | null;
}): Promise<StoredAttempt> {
  // The custom difficulty is not a column (see TestSettings), so the memory
  // store does not keep it either: an attempt reads back the same from both.
  const { customDifficulty: _notStored, ...settings } = input.settings;

  const attempt: StoredAttempt = {
    id: randomUUID(),
    studentKey: input.studentKey,
    settings,
    questions: input.questions,
    score: null,
    totalMarks: input.questions.reduce((sum, question) => sum + question.marks, 0),
    totalQuestions: input.questions.length,
    percentage: null,
    timeTakenSeconds: null,
    createdAt: new Date().toISOString(),
    submittedAt: null,
    studentTestId: input.studentTestId ?? null,
    pausedAt: null,
    pausedSeconds: 0
  };

  if (!supabaseAdmin) {
    memoryAttempts.set(attempt.id, attempt);
    return attempt;
  }

  const { data, error } = await supabaseAdmin
    .from("test_attempts")
    .insert({
      student_key: input.studentKey,
      // Set when the student is signed in, so the attempt is genuinely tied to
      // the account: it cascades if the account is deleted, and the row level
      // security policy written against this column can match.
      student_id: await findAccountId(input.studentKey),
      subject_id: input.settings.subjectId,
      topic_ids: input.settings.topicIds,
      difficulty_mode: input.settings.difficultyMode,
      question_count: input.settings.questionCount,
      time_limit_minutes: input.settings.timeLimitMinutes,
      total_questions: input.questions.length,
      total_marks: attempt.totalMarks,
      // Only written for a student-made test, so a database that has not run
      // 0020 yet still starts every test drawn from the bank.
      ...(attempt.studentTestId ? { student_test_id: attempt.studentTestId } : {})
    })
    .select("id, created_at")
    .single();

  if (error) throw new Error(`Failed to start attempt: ${error.message}`);

  attempt.id = data.id as string;
  attempt.createdAt = data.created_at as string;

  const { error: questionsError } = await supabaseAdmin.from("attempt_questions").insert(
    input.questions.map((question) => ({
      attempt_id: attempt.id,
      question_id: question.questionId,
      position: question.position,
      subject_id: question.subjectId,
      topic_id: question.topicId,
      difficulty: question.difficulty,
      type: question.type,
      prompt: question.prompt,
      options: question.options,
      correct_answer: question.correctAnswer,
      marks: question.marks,
      explanation: question.explanation,
      image_url: question.imageUrl
    }))
  );

  if (questionsError) {
    // The parent and its snapshots are two HTTP writes through PostgREST rather
    // than one transaction. Remove the parent if the second write fails so an
    // empty, unfinishable attempt is never left in history.
    const { error: cleanupError } = await supabaseAdmin
      .from("test_attempts")
      .delete()
      .eq("id", attempt.id);

    const cleanupDetail = cleanupError ? ` Cleanup also failed: ${cleanupError.message}` : "";
    throw new Error(`Failed to save attempt questions: ${questionsError.message}.${cleanupDetail}`);
  }

  return attempt;
}

export async function getAttempt(id: string): Promise<StoredAttempt | null> {
  if (!supabaseAdmin) {
    return memoryAttempts.get(id) ?? null;
  }

  // A mangled results link is a test that does not exist, not a server error.
  if (!isUuid(id)) return null;

  const { data, error } = await supabaseAdmin
    .from("test_attempts")
    .select("*, attempt_questions(*)")
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(`Failed to load attempt: ${error.message}`);
  if (!data) return null;

  const rows = (data.attempt_questions ?? []) as Array<Record<string, unknown>>;

  return {
    id: data.id as string,
    studentKey: data.student_key as string,
    settings: {
      subjectId: data.subject_id as string,
      topicIds: (data.topic_ids ?? []) as string[],
      difficultyMode: data.difficulty_mode as DifficultyMode,
      questionCount: data.question_count as number,
      timeLimitMinutes: (data.time_limit_minutes ?? null) as number | null
    },
    questions: rows
      .map((row) => ({
        questionId: (row.question_id ?? null) as string | null,
        position: row.position as number,
        subjectId: row.subject_id as string,
        topicId: row.topic_id as string,
        difficulty: row.difficulty as string,
        type: row.type as string,
        prompt: row.prompt as string,
        options: Array.isArray(row.options) ? (row.options as string[]) : [],
        correctAnswer: row.correct_answer as string,
        marks: (row.marks ?? 1) as number,
        explanation: (row.explanation ?? "") as string,
        imageUrl: (row.image_url ?? null) as string | null,
        studentAnswer: (row.student_answer ?? null) as string | null,
        isCorrect: (row.is_correct ?? null) as boolean | null,
        score: (row.score ?? null) as number | null,
        feedback: (row.feedback ?? null) as string | null
      }))
      .sort((a, b) => a.position - b.position),
    score: (data.score ?? null) as number | null,
    totalMarks: (data.total_marks ?? null) as number | null,
    totalQuestions: (data.total_questions ?? null) as number | null,
    percentage: data.percentage === null || data.percentage === undefined ? null : Number(data.percentage),
    timeTakenSeconds: (data.time_taken_seconds ?? null) as number | null,
    createdAt: data.created_at as string,
    submittedAt: (data.submitted_at ?? null) as string | null,
    studentTestId: (data.student_test_id ?? null) as string | null,
    // Absent from a database that has not run 0021, where nothing can be paused.
    pausedAt: (data.paused_at ?? null) as string | null,
    pausedSeconds: (data.paused_seconds ?? 0) as number
  };
}

/** Thrown when the database has no columns to keep a pause in (0021 not run). */
export class PauseUnavailableError extends Error {}

/** A failed pause or restart, told apart from a database without the columns for one. */
function pauseWriteError(error: { code?: string; message: string }): Error {
  return error.code === "PGRST204" || error.code === "42703"
    ? new PauseUnavailableError("Run migration 0021 to let tests be paused.")
    : new Error(`Failed to pause the test: ${error.message}`);
}

/**
 * Stops an open paper's clock. Returns false when there was nothing to do: it
 * is paused already, or has been handed in. The filters make the write a
 * compare-and-set, so of two presses only one sets the moment it was paused.
 */
export async function pauseAttempt(id: string, at: Date): Promise<boolean> {
  if (!supabaseAdmin) {
    const attempt = memoryAttempts.get(id);
    if (!attempt || attempt.submittedAt !== null || attempt.pausedAt !== null) return false;
    attempt.pausedAt = at.toISOString();
    return true;
  }

  const { data, error } = await supabaseAdmin
    .from("test_attempts")
    .update({ paused_at: at.toISOString() })
    .eq("id", id)
    .is("submitted_at", null)
    .is("paused_at", null)
    .select("id");

  if (error) throw pauseWriteError(error);
  return (data ?? []).length > 0;
}

/**
 * Starts a paused paper's clock again, with the pause added to the rest.
 * Only while it is still the pause that was read: of two presses, the second
 * must not count the same pause twice.
 */
export async function resumeAttempt(id: string, pausedAt: string, pausedSeconds: number): Promise<boolean> {
  if (!supabaseAdmin) {
    const attempt = memoryAttempts.get(id);
    if (!attempt || attempt.submittedAt !== null || attempt.pausedAt !== pausedAt) return false;
    attempt.pausedAt = null;
    attempt.pausedSeconds = pausedSeconds;
    return true;
  }

  const { data, error } = await supabaseAdmin
    .from("test_attempts")
    .update({ paused_at: null, paused_seconds: pausedSeconds })
    .eq("id", id)
    .is("submitted_at", null)
    .eq("paused_at", pausedAt)
    .select("id");

  if (error) throw pauseWriteError(error);
  return (data ?? []).length > 0;
}

/** How long a database without the function complete_attempt (0022 not run) is not asked for it again. */
const FUNCTION_MISSING_MS = 5 * 60 * 1000;
let askForFunctionAt = 0;

/**
 * Records a marked submission, unless the attempt has been submitted already.
 *
 * Returns false when another submission of the same paper got there first: a
 * second tab, or a retry racing the original. Both would otherwise be marked
 * and saved, and the student could be shown one score while another was kept.
 *
 * The database saves the result and its answers in one step (complete_attempt,
 * 0022), so a paper is handed in whole or still open. A database that has not
 * had 0022 yet is written to in steps, as before.
 */
export async function completeAttempt(input: {
  attemptId: string;
  score: number;
  totalMarks: number;
  totalQuestions: number;
  percentage: number;
  /** At most the limit for a paper on time. Above it, this says that the paper is late (see handedInLate). */
  timeTakenSeconds: number;
  answers: Array<{
    position: number;
    studentAnswer: string;
    isCorrect: boolean | null;
    score: number | null;
    feedback: string | null;
  }>;
}): Promise<boolean> {
  const submittedAt = new Date().toISOString();

  if (!supabaseAdmin) {
    const attempt = memoryAttempts.get(input.attemptId);
    if (!attempt || attempt.submittedAt !== null) return false;

    attempt.score = input.score;
    attempt.totalMarks = input.totalMarks;
    attempt.totalQuestions = input.totalQuestions;
    attempt.percentage = input.percentage;
    attempt.timeTakenSeconds = input.timeTakenSeconds;
    attempt.submittedAt = submittedAt;

    for (const answer of input.answers) {
      const question = attempt.questions.find((item) => item.position === answer.position);
      if (question) {
        question.studentAnswer = answer.studentAnswer;
        question.isCorrect = answer.isCorrect;
        question.score = answer.score;
        question.feedback = answer.feedback;
      }
    }
    return true;
  }

  if (Date.now() >= askForFunctionAt) {
    // The function knows a hand-in made again after a lost reply by its time.
    // Postgres keeps microseconds, so three more digits tell it from another
    // one in the same millisecond.
    const handedInAt = submittedAt.replace("Z", `${String(randomInt(1000)).padStart(3, "0")}Z`);
    const oneStep = supabaseAdmin;
    const { data: saved, error: saveError } = await untilAnswered(() =>
      oneStep.rpc("complete_attempt", {
        p_attempt_id: input.attemptId,
        p_submitted_at: handedInAt,
        p_score: input.score,
        p_total_marks: input.totalMarks,
        p_total_questions: input.totalQuestions,
        p_percentage: input.percentage,
        p_time_taken_seconds: input.timeTakenSeconds,
        p_answers: input.answers.map((answer) => ({
          position: answer.position,
          student_answer: answer.studentAnswer,
          is_correct: answer.isCorrect,
          score: answer.score,
          feedback: answer.feedback
        }))
      })
    );
    if (!saveError) return saved === true;
    // Nothing to reopen: it is saved whole or not at all.
    if (saveError.code !== "PGRST202" && saveError.code !== "42883") {
      throw new Error(`Failed to save result: ${saveError.message}`);
    }
    askForFunctionAt = Date.now() + FUNCTION_MISSING_MS;
  }

  // Without the function: take the attempt first, and only while it is still
  // open. The filter on submitted_at makes the update a compare-and-set: of two
  // submissions racing each other exactly one matches the row, and the other
  // finds out before it has written a single answer over the first one's.
  const client = supabaseAdmin;
  const reopen = () =>
    untilAnswered(() =>
      client
        .from("test_attempts")
        .update({ score: null, percentage: null, time_taken_seconds: null, submitted_at: null })
        .eq("id", input.attemptId)
        .eq("submitted_at", submittedAt)
    );

  const { data: taken, error } = await supabaseAdmin
    .from("test_attempts")
    .update({
      score: input.score,
      total_marks: input.totalMarks,
      total_questions: input.totalQuestions,
      percentage: input.percentage,
      time_taken_seconds: input.timeTakenSeconds,
      submitted_at: submittedAt
    })
    .eq("id", input.attemptId)
    .is("submitted_at", null)
    .select("id");

  if (error) {
    // With no answer from the database the write may still have been made, and
    // the paper would then stand handed in with nothing in it.
    if (mayPassSoon(error)) await reopen();
    throw new Error(`Failed to save result: ${error.message}`);
  }
  if ((taken ?? []).length === 0) return false;

  // The answers are separate writes through PostgREST, not one transaction, so
  // they go a few at a time rather than one after another: a 50-question paper
  // was 50 round trips in a row. If one fails, reopen the attempt, so the
  // student's retry can save everything again rather than being refused as
  // already submitted with answers missing. Until they are all written the
  // attempt reads as submitted with blank answers, so the routes tell anyone
  // asking meanwhile that it is still being marked (see isMidSave, and
  // submissionsInFlight in routes/tests.ts) rather than show it.
  for (let start = 0; start < input.answers.length; start += ANSWER_WRITES_AT_ONCE) {
    const writes = await Promise.all(
      input.answers.slice(start, start + ANSWER_WRITES_AT_ONCE).map((answer) =>
        untilAnswered(() =>
          client
            .from("attempt_questions")
            .update({
              student_answer: answer.studentAnswer,
              is_correct: answer.isCorrect,
              score: answer.score,
              feedback: answer.feedback
            })
            .eq("attempt_id", input.attemptId)
            .eq("position", answer.position)
        )
      )
    );

    const failed = writes.find((write) => write.error)?.error;
    if (!failed) continue;

    const { error: reopenError } = await reopen();
    const reopenDetail = reopenError ? ` Reopening the test also failed: ${reopenError.message}` : "";
    throw new Error(`Failed to save answer: ${failed.message}.${reopenDetail}`);
  }

  return true;
}

/** How long a submitted attempt with an answer still unwritten counts as mid-save (see isMidSave). */
const MID_SAVE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Whether an attempt stands submitted while its hand-in is still writing the
 * answers: the state completeAttempt, on a database without complete_attempt
 * (0022), leaves it in between taking the attempt and writing the last answer,
 * and in which that hand-in can still fail and reopen it.
 *
 * completeAttempt writes an answer for every question, a blank one as "" and a
 * written one the marker could not reach with its text (and no score), so an
 * answer still null on a submitted attempt is one not yet written, whatever
 * the question's type or how it was marked.
 *
 * Only for a recent submission. One left half written by a save whose reopen
 * also failed would otherwise count as being saved for ever, and attempts
 * saved long ago, by code that may have written their answers differently,
 * are taken as they are.
 *
 * The routes also keep the hand-ins in flight in memory (submissionsInFlight
 * in routes/tests.ts). This catches the ones that record misses: a hand-in in
 * another API process, and one that began and ended while another request was
 * reading the attempt, so that the read holds its half.
 */
export function isMidSave(
  attempt: { submittedAt: string | null; questions: Array<{ studentAnswer: string | null }> },
  now = Date.now()
): boolean {
  if (attempt.submittedAt === null) return false;

  // A time that does not read as one is taken as long ago.
  const age = now - Date.parse(attempt.submittedAt);
  if (!(age <= MID_SAVE_WINDOW_MS)) return false;

  return attempt.questions.some((question) => question.studentAnswer === null);
}

/** Marks earned and available per topic, from an attempt's marked questions. */
function breakdownOf(
  questions: Array<{
    subjectId: string;
    topicId: string;
    marks: number;
    score: number | null;
    isCorrect: boolean | null;
  }>
): TopicPerformance[] {
  const topics = new Map<string, TopicPerformance>();

  for (const question of questions) {
    // A written answer the marker could not reach: left out of the paper's
    // total, so out of its topic's too.
    if (question.score === null && question.isCorrect === null) continue;

    // By subject too, as in marking: a full mock has two "grammar"s.
    const key = `${question.subjectId}|${question.topicId}`;
    const topic = topics.get(key) ?? { subjectId: question.subjectId, topicId: question.topicId, score: 0, marks: 0 };
    topic.marks += question.marks;
    // Older rows predate per-question scores, as on the results screen: a
    // correct answer was worth the question's marks.
    topic.score += question.score ?? (question.isCorrect ? question.marks : 0);
    topics.set(key, topic);
  }

  return [...topics.values()];
}

/**
 * Submitted attempts for one student, newest first.
 *
 * `topicBreakdown: false` leaves out the per-topic figures, and with them the
 * read of every question of every past paper. Marking a submission only needs
 * the headline figures to find the previous best, and it runs inside the time
 * limit's grace period, so it should not grow with the student's history.
 */
export async function listAttempts(
  studentKey: string,
  { topicBreakdown = true }: { topicBreakdown?: boolean } = {}
): Promise<Array<AttemptSummary & { studentTestId: string | null }>> {
  if (!supabaseAdmin) {
    return [...memoryAttempts.values()]
      .filter((attempt) => attempt.studentKey === studentKey && attempt.submittedAt !== null)
      .sort((a, b) => (b.submittedAt ?? "").localeCompare(a.submittedAt ?? ""))
      .map((attempt) => ({
        id: attempt.id,
        subjectId: attempt.settings.subjectId,
        topicIds: attempt.settings.topicIds,
        difficultyMode: attempt.settings.difficultyMode,
        score: attempt.score ?? 0,
        totalMarks: attempt.totalMarks ?? attempt.totalQuestions ?? 0,
        totalQuestions: attempt.totalQuestions ?? 0,
        percentage: attempt.percentage ?? 0,
        ...shownTime({
          timeLimitMinutes: attempt.settings.timeLimitMinutes,
          timeTakenSeconds: attempt.timeTakenSeconds ?? 0,
          submittedAt: attempt.submittedAt ?? attempt.createdAt
        }),
        submittedAt: attempt.submittedAt ?? attempt.createdAt,
        topicBreakdown: topicBreakdown ? breakdownOf(attempt.questions) : undefined,
        studentTestId: attempt.studentTestId
      }));
  }

  // Only the columns the breakdown needs from each question, not the prompts,
  // options and explanations of every paper the student has sat.
  const columns: string = topicBreakdown
    ? "*, attempt_questions(subject_id, topic_id, marks, score, is_correct)"
    : "*";

  const client = supabaseAdmin;

  // Every attempt, a page at a time: a single read stops at 1,000 rows, which
  // would drop a keen student's oldest results from history and from the
  // personal best a new result is compared with. The id settles ties between
  // attempts submitted in the same instant, so none lands on two pages.
  const rows = await readAllPages(
    (from, to) =>
      client
        .from("test_attempts")
        .select(columns, { count: "exact" })
        .eq("student_key", studentKey)
        .not("submitted_at", "is", null)
        .order("submitted_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to),
    "load history"
  );

  // The column list is chosen at run time, so the client cannot type the rows.
  return (rows as Array<Record<string, unknown>>).map((row) => ({
    id: row.id as string,
    subjectId: row.subject_id as string,
    topicIds: (row.topic_ids ?? []) as string[],
    difficultyMode: row.difficulty_mode as DifficultyMode,
    score: (row.score ?? 0) as number,
    // Attempts recorded before marks existed were all one-mark questions, so
    // the question count is exactly the marks that were available.
    totalMarks: (row.total_marks ?? row.total_questions ?? 0) as number,
    totalQuestions: (row.total_questions ?? 0) as number,
    percentage: Number(row.percentage ?? 0),
    ...shownTime({
      timeLimitMinutes: (row.time_limit_minutes ?? null) as number | null,
      timeTakenSeconds: (row.time_taken_seconds ?? 0) as number,
      submittedAt: (row.submitted_at ?? row.created_at) as string
    }),
    submittedAt: (row.submitted_at ?? row.created_at) as string,
    studentTestId: (row.student_test_id ?? null) as string | null,
    topicBreakdown: topicBreakdown
      ? breakdownOf(
          ((row.attempt_questions ?? []) as Array<Record<string, unknown>>).map((question) => ({
            subjectId: question.subject_id as string,
            topicId: question.topic_id as string,
            marks: (question.marks ?? 1) as number,
            score: (question.score ?? null) as number | null,
            isCorrect: (question.is_correct ?? null) as boolean | null
          }))
        )
      : undefined
  }));
}

/** The ids of every test under this key, however many there are. */
export async function attemptIdsFor(studentKey: string): Promise<string[]> {
  if (!supabaseAdmin) {
    return [...memoryAttempts].filter(([, attempt]) => attempt.studentKey === studentKey).map(([id]) => id);
  }

  // A page at a time: Supabase answers with a thousand rows at most.
  const PAGE = 1000;
  const ids: string[] = [];
  for (;;) {
    const { data, error } = await supabaseAdmin
      .from("test_attempts")
      .select("id")
      .eq("student_key", studentKey)
      .order("id")
      .range(ids.length, ids.length + PAGE - 1);

    if (error) throw new Error(`Failed to list test history: ${error.message}`);
    ids.push(...(data ?? []).map((row) => row.id as string));
    if ((data ?? []).length < PAGE) return ids;
  }
}

/**
 * Deletes every attempt recorded under a key, with its questions.
 *
 * Deleting an account already cascades to the attempts linked to it through
 * `student_id`. This catches the rest: any recorded under the account's id
 * while that link could not be made (see findAccountId), which would otherwise
 * outlive the account they belonged to.
 */
export async function deleteAttemptsFor(studentKey: string): Promise<number> {
  if (!supabaseAdmin) {
    let deleted = 0;
    for (const [id, attempt] of memoryAttempts) {
      if (attempt.studentKey === studentKey) {
        memoryAttempts.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  const { data, error } = await supabaseAdmin
    .from("test_attempts")
    .delete()
    .eq("student_key", studentKey)
    .select("id");

  if (error) throw new Error(`Failed to delete test history: ${error.message}`);

  return (data ?? []).length;
}

/** Unfinished attempts looked at, and at most deleted, in one request each. */
const CLEAN_UP_AT_ONCE = 50;

/**
 * Deletes the attempts that were started and never handed in, `days` after
 * they were left (see isLeftUnfinished), with their questions. Each one's
 * student is told that by the page. `keep` names those that a hand-in is being
 * marked for right now. Returns how many went.
 *
 * What was read can be out of date by the time of the delete, so that asks for
 * the same again: still not handed in, and still not paused, or paused as long
 * ago. A second server doing this at the same time finds nothing left to do.
 */
export async function deleteUnfinishedAttempts(
  days: number,
  { now = Date.now(), keep = new Set<string>(), restMs = 250 }: { now?: number; keep?: ReadonlySet<string>; restMs?: number } = {}
): Promise<number> {
  if (days <= 0) return 0;

  if (!supabaseAdmin) {
    let deleted = 0;
    for (const [id, attempt] of memoryAttempts) {
      const test = {
        created_at: attempt.createdAt,
        submitted_at: attempt.submittedAt,
        time_limit_minutes: attempt.settings.timeLimitMinutes,
        paused_at: attempt.pausedAt,
        paused_seconds: attempt.pausedSeconds
      };
      if (keep.has(id) || !isLeftUnfinished(test, days, now)) continue;
      memoryAttempts.delete(id);
      deleted += 1;
    }
    return deleted;
  }

  const before = new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
  let deleted = 0;
  let lastId = "";
  for (;;) {
    // Every column, since a database without 0021 has none for a pause.
    let read = supabaseAdmin
      .from("test_attempts")
      .select("*")
      .is("submitted_at", null)
      .lt("created_at", before)
      .order("id")
      .limit(CLEAN_UP_AT_ONCE);
    if (lastId) read = read.gt("id", lastId);
    const { data, error } = await read;
    if (error) throw new Error(`Failed to read unfinished tests: ${error.message}`);

    const rows = (data ?? []) as Array<UnfinishedTest & { id: string }>;
    const left = rows.filter((row) => !keep.has(row.id) && isLeftUnfinished(row, days, now));

    for (const paused of [false, true]) {
      const ids = left.filter((row) => (typeof row.paused_at === "string") === paused).map((row) => row.id);
      if (ids.length === 0) continue;
      let remove = supabaseAdmin.from("test_attempts").delete().in("id", ids).is("submitted_at", null);
      if (paused) remove = remove.lt("paused_at", before);
      else if ("paused_at" in left[0]) remove = remove.is("paused_at", null);
      const { data: gone, error: deleteError } = await remove.select("id");
      if (deleteError) throw new Error(`Failed to delete unfinished tests: ${deleteError.message}`);
      deleted += (gone ?? []).length;
    }

    if (rows.length < CLEAN_UP_AT_ONCE) return deleted;
    lastId = rows[rows.length - 1].id;
    await new Promise((resolve) => setTimeout(resolve, restMs));
  }
}

/**
 * Whether a test that was not found is really gone, so that the browser may
 * drop its copy. Not when the API runs without its database, or with a key
 * that row level security shows nothing to: every test then looks gone, and
 * the question bank, which only the secret key can read, looks empty.
 */
export async function notFoundMeansGone(): Promise<boolean> {
  if (!supabaseAdmin) return !env.isProduction;
  const { data, error } = await supabaseAdmin.from("questions").select("id").limit(1);
  return !error && (data ?? []).length > 0;
}

/**
 * Reassigns a guest's attempts to a signed-in student.
 *
 * Called once when someone who had been practising as a guest creates an
 * account, so their existing history follows them rather than disappearing.
 * Unfinished attempts move too, so a paper started as a guest can still be
 * handed in once the student has signed in. Only attempts still owned by the
 * guest key move, so replaying the call is harmless.
 *
 * `onlyOpen` moves only those of these attempts that are not handed in yet:
 * the student is still to say whether the handed-in ones are theirs.
 */
export async function claimAttempts(guestKey: string, studentKey: string, onlyOpen?: string[]): Promise<number> {
  if (guestKey === studentKey) return 0;

  if (!supabaseAdmin) {
    let claimed = 0;
    for (const attempt of memoryAttempts.values()) {
      if (attempt.studentKey === guestKey && (!onlyOpen || (attempt.submittedAt === null && onlyOpen.includes(attempt.id)))) {
        attempt.studentKey = studentKey;
        claimed += 1;
      }
    }
    return claimed;
  }

  const accountId = await findAccountId(studentKey);

  // Never onto an account that is gone: the tests would be stranded under an
  // id nobody owns. The route has already asked the auth server that the
  // signed-in account exists (isLiveStudent). An account with no profile row
  // (one made before the profile trigger) is asked about again here. For one
  // that has a profile, the link set below refers to the profile: if the
  // account is deleted before this update, the database refuses the move and
  // the tests stay the guest's. Deleted just after it, the tests are the
  // account's by then, and are deleted with it like the rest of its tests
  // (the link cascades).
  if (accountId === null) {
    const { error: lookupError } = await supabaseAdmin.auth.admin.getUserById(studentKey);
    if (lookupError) throw new Error(`Failed to move history across: no account ${studentKey} (${lookupError.message})`);
  }

  let move = supabaseAdmin
    .from("test_attempts")
    .update({
      student_key: studentKey,
      // These attempts were sat as a guest, so they were recorded with no
      // account against them. Moving them across has to set the link too, or
      // the history would follow the student while the rows still claimed to
      // belong to nobody.
      student_id: accountId
    })
    .eq("student_key", guestKey);
  if (onlyOpen) move = move.is("submitted_at", null).in("id", onlyOpen.filter(isUuid));
  const { data, error } = await move.select("id");

  if (error) throw new Error(`Failed to move history across: ${error.message}`);

  return (data ?? []).length;
}

/** How many tests have been handed in under a guest key, for asking whose they are before they are moved. */
export async function countHandedIn(guestKey: string): Promise<number> {
  if (!supabaseAdmin) {
    return [...memoryAttempts.values()].filter((attempt) => attempt.studentKey === guestKey && attempt.submittedAt !== null)
      .length;
  }

  const { count, error } = await supabaseAdmin
    .from("test_attempts")
    .select("id", { count: "exact", head: true })
    .eq("student_key", guestKey)
    .not("submitted_at", "is", null);
  if (error || count === null) throw new Error(`Failed to count the guest's tests: ${error?.message ?? "no count"}`);
  return count;
}
