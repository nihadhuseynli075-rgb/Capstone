import { Router, type Request } from "express";
import { z } from "zod";
import type {
  ExplainTurn,
  MockTest,
  PauseState,
  QuestionType,
  ReportReason,
  ReviewPassage,
  Sector,
  TestResult,
  TestSettings
} from "@grade9/shared";
import {
  canPause,
  customDifficulties,
  customLimits,
  fullMockId,
  fullMockSector,
  reportLimits,
  reportReasons,
  sectors,
  difficultyPresets,
  explainLimits,
  handInLimits,
  maxPapers,
  resolveSettings,
  shownTime,
  subjectsCovered,
  timeForServed,
  siteLanguages,
  studentKeyLimits,
  testScopeLimits,
  writtenAnswerMaxLength
} from "@grade9/shared";
import {
  claimAttempts,
  countHandedIn,
  completeAttempt,
  createAttempt,
  getAttempt,
  isMidSave,
  listAttempts,
  notFoundMeansGone,
  pauseAttempt,
  PauseUnavailableError,
  resumeAttempt,
  type AttemptQuestion
} from "../repositories/attemptRepository";
import { pausedSecondsAfter, secondsRun } from "../services/attemptClock";
import { compareToPrevious, markAttempt, resolveAnswers, writtenAnswersToMark } from "../services/marking";
import { generateMockTest, recordedDifficultyMode, toAttemptQuestion, toExamQuestion } from "../services/mockTestGenerator";
import { aiEnabled, env } from "../lib/env";
import { passagesOfQuestions } from "../repositories/passageRepository";
import { explainChecked } from "../services/aiExplain";
import { createExplainExchanges } from "../services/explainExchanges";
import { aiClientFromEnv } from "../services/aiClient";
import { createExplainAllowance } from "../services/explainAllowance";
import { OpenAiError } from "../services/openai";
import { createRateLimiter } from "../services/rateLimiter";
import { loadQuestionImage, markWrittenAnswers, type MarkingPassage } from "../services/writtenMarking";
import {
  canClaimFrom,
  canUseStudentKey,
  isAuthenticatedStudent,
  isLiveStudent,
  signedInAccount
} from "../modules/student/studentAuth";
import { createReport, reportedPositions } from "../repositories/reportRepository";
import { testsById } from "../repositories/studentTestRepository";

export const testsRouter = Router();

/**
 * The student identifier.
 *
 * Supabase Auth is not wired up yet, so the browser generates and stores a key
 * locally and sends it with each request. Swapping this for a real user id later
 * is a change in one place.
 */
const studentKeySchema = z.string().min(studentKeyLimits.min).max(studentKeyLimits.max);

/**
 * The refusal for a paper already handed in and saved, however it happened:
 * submitted earlier, or by another request whose save finished a moment ago.
 * It is final. The browser branches on `code`, and goes to the results.
 */
const alreadySubmitted = {
  code: "already-submitted",
  message: "That test has already been submitted."
} as const;

/**
 * The answer while another hand-in of the same paper is still being marked
 * and saved (see submissionsInFlight and isMidSave). Unlike the one above it
 * is not final: that hand-in can still fail, and failing reopens the paper.
 * Answered with "already submitted", the browser threw its copy of the paper
 * away and went to a result that was then never saved, and every answer was
 * lost. Told this, it keeps the paper and asks again in a moment. Opening the
 * result meanwhile is answered the same way, rather than with the
 * half-written attempt stored so far (see the attempts route).
 */
const submissionInProgress = {
  code: "submission-in-progress",
  message: "This test is still being marked. Wait a moment."
} as const;

/**
 * The answer about a test that is not there. The code is only on it when the
 * test is surely gone (deleted unfinished after 30 days, say): the browser
 * then drops its own copy, and nothing else that answers 404 may make it.
 */
async function testNotFound(): Promise<{ code?: "test-gone"; message: string }> {
  return { ...((await notFoundMeansGone()) ? { code: "test-gone" as const } : {}), message: "That test could not be found." };
}

const generateSchema = z
  .object({
    studentKey: studentKeySchema,
    // Bounded because both end up in the query string of the read that draws
    // the paper (see testScopeLimits).
    // One subject, or a sector for a full mock of its three subjects: one or
    // the other, never both (checked below).
    subjectId: z.string().min(1).max(testScopeLimits.maxIdLength).optional(),
    sector: z.enum(sectors as [Sector, ...Sector[]]).optional(),
    // A full mock covers every topic of its subjects, so it sends none.
    topicIds: z
      .array(z.string().min(1).max(testScopeLimits.maxIdLength))
      .max(testScopeLimits.maxTopics, `Choose at most ${testScopeLimits.maxTopics} topics.`)
      .default([]),
    difficultyMode: z.enum(["easy", "medium", "hard", "custom"]),
    // Custom mode only: which difficulty to draw from. Absent is mixed.
    customDifficulty: z.enum(customDifficulties).optional(),
    // The language the student has the site in. It is fixed for the paper: the
    // questions are copied onto the attempt in it, so changing the site language
    // halfway through does not change a question under their hands. Optional so
    // a tab from before this existed still gets a test, in the questions' own
    // text.
    language: z.enum(siteLanguages).optional(),
    questionCount: z
      .number()
      .int()
      .min(customLimits.minQuestions)
      .max(customLimits.maxQuestions)
      .optional(),
    timeLimitMinutes: z
      .number()
      .int()
      .min(customLimits.minMinutes)
      .max(customLimits.maxMinutes)
      .nullable()
      .optional()
  })
  .superRefine((value, context) => {
    if ((value.subjectId === undefined) === (value.sector === undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["subjectId"],
        message: "Choose a subject, or a sector for a full mock."
      });
    }

    // A mock's own id is what the attempt is stored under, not something to
    // ask for: the sector is how a full mock is asked for.
    if (value.subjectId !== undefined && fullMockSector(value.subjectId) !== null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["subjectId"],
        message: "Ask for a full mock by its sector."
      });
    }

    if (value.subjectId !== undefined && value.topicIds.length === 0) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["topicIds"], message: "Choose at least one topic." });
    }

    if (value.sector !== undefined && value.topicIds.length > 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["topicIds"],
        message: "A full mock covers every topic, so it takes none."
      });
    }

    if (value.customDifficulty !== undefined && value.difficultyMode !== "custom") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customDifficulty"],
        message: "Only a custom test takes a difficulty of its own."
      });
    }

    // Difficulty presets carry their own count and timer; custom must supply one.
    if (value.difficultyMode === "custom" && value.questionCount === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["questionCount"],
        message: "Custom tests need a question count."
      });
    }
  });

/**
 * Tests one address may generate in ten minutes.
 *
 * Generating needs no account and writes the attempt plus a row for every
 * question served, so this keeps a script from filling the database. A school
 * computer room shares one address: 30 students starting a test each minute
 * would be 300, so the limit sits at twice that. Behind a host's proxy the
 * address is only the student's own once TRUST_PROXY is set (see env.ts).
 */
const generateLimiter = createRateLimiter({ maxRequests: 600, windowMs: 10 * 60 * 1000 });

/** The address a request came from, as every per-address limit here counts it. */
function addressOf(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? "unknown";
}

testsRouter.post("/generate", async (request, response, next) => {
  const waitMs = generateLimiter.take(addressOf(request));

  if (waitMs > 0) {
    const seconds = Math.ceil(waitMs / 1000);
    response.setHeader("Retry-After", String(seconds));
    return response.status(429).json({
      code: "too-many-tests",
      retryAfterSeconds: seconds,
      message: "Too many tests were started from this connection. Wait a few minutes, then try again."
    });
  }

  const parsed = generateSchema.safeParse(request.body);

  if (!parsed.success) {
    return response.status(400).json({
      message: "Those test settings are not valid.",
      issues: parsed.error.flatten()
    });
  }

  const { studentKey, difficultyMode } = parsed.data;
  // Checked above: exactly one of the two is there.
  const subjectId = parsed.data.sector ? fullMockId(parsed.data.sector) : (parsed.data.subjectId as string);

  // A topic named twice is still one topic. The list is kept on the attempt
  // and the paper's heading counts it, so a repeat would read as "5 topics"
  // for a test drawn from two.
  const topicIds = [...new Set(parsed.data.topicIds)];

  // The pace, or the custom count and timer, is for each paper: a full mock's
  // three subjects each get the whole of it (see resolveSettings).
  const resolved = resolveSettings(
    difficultyMode,
    {
      questionCount: parsed.data.questionCount ?? customLimits.minQuestions,
      timeLimitMinutes: parsed.data.timeLimitMinutes ?? null
    },
    subjectsCovered(subjectId).length
  );

  const settings: TestSettings = {
    subjectId,
    topicIds,
    difficultyMode,
    ...resolved,
    ...(difficultyMode === "custom" && parsed.data.customDifficulty
      ? { customDifficulty: parsed.data.customDifficulty }
      : {})
  };

  try {
    if (!(await canUseStudentKey(request, studentKey, { writing: true }))) {
      return response.status(401).json({ message: "Sign in again to continue." });
    }

    const generated = await generateMockTest(settings, parsed.data.language);

    if (generated.questions.length === 0) {
      return response.status(409).json({
        // A subject whose questions are still being collected lands here, so
        // the browser can say so rather than treat it as a failure.
        code: "no-questions",
        message:
          "There are no questions in the bank for that subject, topic and difficulty yet. Add some in the admin dashboard first.",
        availableCount: 0
      });
    }

    // Record the size actually served, so a short test still marks out of the
    // right total, and give it the time its questions are worth: a mock that
    // found 14 of 75 questions should not leave 90 minutes on the clock. And
    // the level it really was: a preset the bank could not give a single
    // question of its own level for is recorded as custom, since a "Hard" test
    // of medium and easy questions otherwise outranked everything in "best
    // test so far" (BUG-051).
    const served: TestSettings = {
      ...settings,
      difficultyMode: recordedDifficultyMode(settings.difficultyMode, generated.questions),
      questionCount: generated.questions.length,
      timeLimitMinutes: timeForServed(settings.timeLimitMinutes, generated.questions.length, settings.questionCount)
    };

    const attempt = await createAttempt({
      studentKey,
      settings: served,
      questions: generated.questions.map(toAttemptQuestion)
    });

    const test: MockTest = {
      id: attempt.id,
      title: generated.title,
      settings: served,
      questions: generated.questions.map((question) => toExamQuestion(question, generated.passages)),
      createdAt: attempt.createdAt
    };

    response.json({
      test,
      // Tell the student up front when the bank could not fill the request,
      // rather than letting a 10-question test silently arrive as 3.
      short: generated.short,
      requestedCount: generated.requestedCount
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Slack allowed on top of the time limit before a submission is late.
 *
 * Covers a slow network, a clock that is slightly out, and the second or two
 * between the countdown hitting zero and the request arriving. Anything beyond
 * this is a paper whose phone was asleep or offline when the time ran out,
 * unless it is one already taken in on time being sent again (see
 * admittedOnTime). It is marked, but as late, and counts nowhere.
 */
const SUBMIT_GRACE_SECONDS = handInLimits.graceSeconds;

/**
 * The largest time taken the browser may send.
 *
 * Only a cap on what the browser says, never a reason to refuse. An untimed
 * test can honestly be open for longer, and refusing one that was cost the
 * student every answer: the retry sent the same figure and failed the same
 * way. The time recorded is bounded by the server's own measure anyway (see
 * the submit route), so a longer sitting still shows its real length.
 */
const MAX_CLAIMED_SECONDS = 60 * 60 * 6;

/**
 * Timed papers taken in on time whose hand-in has not been saved yet, by when
 * they were taken in.
 *
 * The time limit is checked when a hand-in arrives, but marking written
 * answers can take about three minutes, far beyond the minute's grace. If the
 * save then fails, the paper is reopened and the browser sends it again, by
 * now past the limit, and it would be marked as late although it was handed in
 * on time. So a paper taken in on time still is for a while afterwards, as the
 * retry it is. The entry
 * goes once the paper is saved, and old ones are swept when another is added.
 * Kept in memory, like the limits above, so a restart forgets it.
 */
const ON_TIME_RETRY_WINDOW_MS = handInLimits.onTimeRetryMinutes * 60 * 1000;
const admittedOnTime = new Map<string, number>();

function admitOnTime(attemptId: string, at: number): void {
  for (const [id, admittedAt] of admittedOnTime) {
    if (at - admittedAt >= ON_TIME_RETRY_WINDOW_MS) admittedOnTime.delete(id);
  }
  admittedOnTime.set(attemptId, at);
}

/**
 * Papers whose submission is being marked right now, in this process.
 *
 * Written answers go to a paid AI marker before the result is saved, and the
 * save is what decides which of two submissions wins. Without this, several
 * submissions of the same paper sent together (a double click, two tabs, a
 * retry after a reload, a script) would each pay to mark every written answer,
 * only for one result to be kept. A second submission while one is in flight
 * is told the paper is still being marked, not that it was handed in: the one
 * in flight can still fail, and then the paper is open again. The entry is
 * removed whatever happens, so a submission that fails can be retried. One API
 * process holds all of them; a deployment with several would need the claim in
 * the database.
 */
export const submissionsInFlight = new Set<string>();

/**
 * Written answers the AI marker may be asked to mark in an hour: for one
 * student, and for one address.
 *
 * Handing a paper in needs no account, and every written answer with
 * something in it is a paid call to the AI, so with no limit anyone could
 * run up the bill, or use up the key's quota for every other student, by
 * handing papers in over and over. Thirty answers is several written papers
 * an hour, more than anyone practising sits. A school computer room shares
 * one address, as it does for generating, so an address gets ten times that.
 *
 * A guest key can be made up at will and an address changed, so neither stops
 * someone set on it. The day's total for everyone together (AI_DAILY_MARKING)
 * does, for as long as the API keeps running: like the others it is kept in
 * memory, so a restart starts it again. It counts answers sent, and one can be
 * a few paid calls when a reply has to be asked for again. No place is given
 * back when marking fails, unlike an explanation's: an earlier reply to the
 * same answer may already have been charged, and that cannot be told here.
 *
 * Past any of them the paper is still marked and saved, never refused: its
 * written answers come back unmarked and are left out of the score, as when
 * the marker is down, and a paper of nothing else has no score at all. Past
 * the day's total the result says so (markingDayLimit).
 */
const MARKING_WINDOW_MS = 60 * 60 * 1000;
const markingPerStudent = createRateLimiter({ maxRequests: 30, windowMs: MARKING_WINDOW_MS });
const markingPerAddress = createRateLimiter({ maxRequests: 300, windowMs: MARKING_WINDOW_MS });
const markingPerDay = createRateLimiter({ maxRequests: env.aiDailyMarking, windowMs: 24 * 60 * 60 * 1000 });

/**
 * Takes `count` answers' marking from every allowance, the student's first.
 * Returns the one that refused, or null when the marker may be called.
 *
 * The student's goes first so that a student over their own allowance is
 * refused before eating into the address's, which a whole room may share, and
 * the day's, which everyone shares, goes last. If a later one then refuses,
 * the earlier ones have been used for nothing, which only happens when the
 * later one is at its limit anyway.
 */
function takeMarking(studentKey: string, address: string, count: number): "student" | "address" | "day" | null {
  if (markingPerStudent.take(studentKey, count) > 0) return "student";
  if (markingPerAddress.take(address, count) > 0) return "address";
  if (markingPerDay.take("everyone", count) > 0) return "day";
  return null;
}

/**
 * The most questions any test can have: the largest custom test, or the
 * largest a difficulty preset sets, whichever is more, for each paper of a
 * full mock. A hand-in carries one answer per question, so it never needs more
 * answers than this.
 */
const MAX_PAPER_QUESTIONS =
  Math.max(customLimits.maxQuestions, ...Object.values(difficultyPresets).map((preset) => preset.questionCount)) *
  maxPapers;

const submitSchema = z.object({
  studentKey: studentKeySchema,
  timeTakenSeconds: z
    .number()
    .int()
    .min(0)
    .transform((seconds) => Math.min(seconds, MAX_CLAIMED_SECONDS)),
  // Capped at the largest paper. Only the paper's own questions are looked up
  // in it (see resolveAnswers), but uncapped, one hand-in could carry over a
  // hundred thousand answers in the 5 MB a body may be, every one of them
  // checked and held in memory while the paper was marked.
  answers: z.array(
    z.object({
      questionId: z.string().min(1),
      // Where the question sat in the paper. Optional so a tab that loaded
      // before this existed still submits and still marks the same way.
      position: z.number().int().min(0).optional(),
      // Written answers go to a paid marker, so a paste of a whole book is
      // refused rather than sent. Far beyond anything a Grade 9 task asks for.
      //
      // NUL characters (U+0000) are taken out: nothing a student types needs
      // one, and Postgres text cannot hold it. An answer with one made every
      // save of the paper fail (22P05) after the attempt had been marked
      // submitted, and each failure reopened it. So the paper could never be
      // handed in, and could be made to stand submitted on purpose, which is
      // when row level security lets the student read the paper's answers
      // (migration 0014): the answer key, then a resubmit. Half an emoji (one
      // surrogate without its other half) is refused by Postgres in the same
      // way, so it goes too. Other control characters are stored fine and are
      // left alone.
      answer: z
        .string()
        .max(writtenAnswerMaxLength)
        .transform((answer) => answer.replace(/[\u0000\p{Surrogate}]/gu, ""))
    })
  ).max(MAX_PAPER_QUESTIONS)
});

/**
 * The reading text of each question that has one, by position. The attempt
 * keeps no copy of it, so it comes from the bank. `missing` stands for one
 * that could not be had: for the marker, a written answer about it is then
 * left unmarked (see markWrittenAnswer). When the bank cannot be read at all,
 * nothing says which questions have a text, so every written one is missing it.
 */
async function passagesByPosition(questions: AttemptQuestion[]): Promise<Map<number, MarkingPassage>> {
  try {
    const found = await passagesOfQuestions(questions.flatMap((question) => (question.questionId ? [question.questionId] : [])));
    return new Map(
      questions.flatMap((question): Array<[number, MarkingPassage]> => {
        const passage = question.questionId ? found.get(question.questionId) : undefined;
        return passage ? [[question.position, passage]] : [];
      })
    );
  } catch (error) {
    console.error("[passages] A paper's reading texts could not be read:", error);
    return new Map(
      questions
        .filter((question) => question.type === "open-ended" && question.questionId)
        .map((question) => [question.position, "missing"])
    );
  }
}

/** The texts as a result carries them: each once, with the questions about it. */
function reviewPassages(passages: Map<number, MarkingPassage>): ReviewPassage[] {
  const shown = new Map<string, ReviewPassage>();
  for (const [position, passage] of passages) {
    if (passage === "missing") continue;
    const entry = shown.get(passage.id) ?? { ...passage, positions: [] };
    entry.positions.push(position);
    shown.set(passage.id, entry);
  }
  return [...shown.values()];
}

testsRouter.post("/:attemptId/submit", async (request, response, next) => {
  const parsed = submitSchema.safeParse(request.body);

  if (!parsed.success) {
    return response.status(400).json({
      message: "That submission is not valid.",
      issues: parsed.error.flatten()
    });
  }

  try {
    if (!(await canUseStudentKey(request, parsed.data.studentKey, { writing: true }))) {
      return response.status(401).json({ message: "Sign in again to continue." });
    }

    // Noted before the read as well as after it: a hand-in of this paper that
    // was in flight while it was read may since have finished, or failed and
    // reopened the paper, so what the read says about it cannot be trusted.
    const inFlightWhenRead = submissionsInFlight.has(request.params.attemptId);
    const attempt = await getAttempt(request.params.attemptId);

    if (!attempt) {
      return response.status(404).json(await testNotFound());
    }

    // The code lets the browser tell this apart from a refusal that is final:
    // a paper sat as a guest stays the guest key's until the account takes it
    // over, and the browser then hands it in as the guest (see submitTest).
    if (attempt.studentKey !== parsed.data.studentKey) {
      return response.status(403).json({ code: "not-yours", message: "That test belongs to a different student." });
    }

    // Asked before "already submitted?", because a hand-in in flight marks the
    // paper submitted before it writes the answers, and can still fail after
    // that and reopen it. Until it is done, nothing is final. One this process
    // cannot see (in another process, or begun and ended within the read
    // above) shows in the attempt itself, as answers not yet written.
    if (inFlightWhenRead || submissionsInFlight.has(attempt.id) || isMidSave(attempt)) {
      return response.status(409).json(submissionInProgress);
    }

    // Both refusals below are final: no amount of retrying changes them. The
    // code says which, so the browser can send someone to the results that
    // already exist rather than leaving them on a paper they cannot put down.
    if (attempt.submittedAt) {
      return response.status(409).json(alreadySubmitted);
    }

    // The countdown in the browser is a convenience, not a control: a student
    // can pause it, change the clock or simply come back tomorrow. The server
    // holds the only figure that matters, measured from when the test was
    // generated, less any time it was paused through the pause route below.
    const elapsedSeconds = secondsRun(attempt, Date.now());

    const limitMinutes = attempt.settings.timeLimitMinutes;

    // A paper taken in on time a little while ago and not saved since: this
    // is that hand-in again, after its save failed (see admittedOnTime).
    const admittedAt = admittedOnTime.get(attempt.id);
    const retryOfOnTime = admittedAt !== undefined && Date.now() - admittedAt < ON_TIME_RETRY_WINDOW_MS;

    // Late: the phone was asleep, offline or on another page when the time ran
    // out. It used to be refused, and every answer was lost. The page sends the
    // answers as they were saved at 0:00, when it locks them. That cannot be
    // proved here, but a late test counts nowhere (see countsForProgress), so
    // there is nothing to gain by answering on.
    const late = limitMinutes !== null && elapsedSeconds > limitMinutes * 60 + SUBMIT_GRACE_SECONDS && !retryOfOnTime;

    // Never record less time than actually passed, whatever the browser claims,
    // and never much more either: the browser cannot have been open longer
    // than since the paper was generated. The grace covers a database clock a
    // little behind this one. A timed paper is never recorded as taking longer
    // than its limit, so a five-minute test cannot claim six hours. A late one
    // is, with the time measured here: that is what says it is late, whenever
    // it is read again (see handedInLate).
    const believedSeconds = Math.min(
      Math.max(parsed.data.timeTakenSeconds, elapsedSeconds),
      elapsedSeconds + SUBMIT_GRACE_SECONDS
    );
    const limitSeconds = limitMinutes === null ? Infinity : limitMinutes * 60;
    const timeTakenSeconds = late ? elapsedSeconds : Math.min(believedSeconds, limitSeconds);

    // Nothing has been awaited since the in-flight check above, so no other
    // request can have claimed the paper in between.
    submissionsInFlight.add(attempt.id);

    // Taken in on time: remembered from the first hand-in, so a run of failed
    // saves cannot stretch the window past that one.
    if (limitMinutes !== null && !late && !retryOfOnTime) admitOnTime(attempt.id, Date.now());

    try {
      const answers = resolveAnswers(attempt.questions, parsed.data.answers);

      // Each written answer with something in it is a paid call to the AI
      // marker. Past the hour's allowance, or everyone's for the day, the
      // marker is not called at all (a null client): those answers come back
      // unmarked, as when it is down.
      const toMark = writtenAnswersToMark(attempt.questions, answers);
      const refusedBy = toMark === 0 ? null : takeMarking(parsed.data.studentKey, addressOf(request), toMark);

      if (refusedBy) {
        console.warn(
          `[marking] ${refusedBy === "day" ? `The day's total of ${env.aiDailyMarking}` : `Hourly limit per ${refusedBy}`} reached: ${toMark} written answer(s) on attempt ${attempt.id} left unmarked.`
        );
      }

      // Written answers go to the AI marker first, all at once. One it cannot
      // reach comes back unmarked and is left out of the score, never failed.
      const passages = await passagesByPosition(attempt.questions);
      const written = await markWrittenAnswers(attempt.questions, answers, refusedBy ? null : undefined, passages);

      const marked = markAttempt(attempt.questions, parsed.data.answers, written);

      // Read history before saving, so this attempt is not compared against itself.
      // Headline figures only: the comparison never looks at topics.
      const history = await listAttempts(parsed.data.studentKey, { topicBreakdown: false });

      const recorded = await completeAttempt({
        attemptId: attempt.id,
        score: marked.score,
        totalMarks: marked.totalMarks,
        totalQuestions: marked.totalQuestions,
        percentage: marked.percentage,
        timeTakenSeconds,
        answers: marked.answers
      });

      // Another submission of this paper took it between the read above and
      // now: a second tab, or a retry racing the original. Its result is the
      // one kept, but it may still be writing its answers, and could yet fail
      // and reopen the paper, so this one is told the paper is still being
      // marked rather than handed in. Asking again settles it either way.
      if (!recorded) {
        return response.status(409).json(submissionInProgress);
      }

      // Saved, so no retry of this hand-in is to come. One that lost the race
      // above keeps its place: the paper may yet be reopened.
      admittedOnTime.delete(attempt.id);

      const result: TestResult = {
        attemptId: attempt.id,
        aiExplain: aiEnabled,
        score: marked.score,
        totalMarks: marked.totalMarks,
        totalQuestions: marked.totalQuestions,
        percentage: marked.percentage,
        correctAnswers: marked.correctAnswers,
        incorrectAnswers: marked.incorrectAnswers,
        ...(late ? { timeTakenSeconds: limitSeconds, late } : { timeTakenSeconds }),
        topicBreakdown: marked.topicBreakdown,
        reviews: marked.reviews,
        ...(refusedBy === "day" ? { markingDayLimit: true as const } : {}),
        comparison: compareToPrevious(
          {
            percentage: marked.percentage,
            totalMarks: marked.totalMarks,
            totalQuestions: marked.totalQuestions,
            difficultyMode: attempt.settings.difficultyMode,
            topicIds: attempt.settings.topicIds,
            late
          },
          history
        ),
        passages: reviewPassages(passages)
      };

      response.json(result);
    } finally {
      submissionsInFlight.delete(attempt.id);
    }
  } catch (error) {
    next(error);
  }
});

/**
 * Pauses and restarts one student may make in ten minutes. Each is one small
 * write, and nobody practising needs one every ten seconds.
 */
const pauseLimiter = createRateLimiter({ maxRequests: 60, windowMs: 10 * 60 * 1000 });

const pauseSchema = z.object({ studentKey: studentKeySchema });

/**
 * Pauses a timed custom test, or starts its clock again.
 *
 * Both answer with where the clock now stands, whether or not this request
 * changed it, so a press whose answer was lost can simply be made again: the
 * browser takes the figures it is given rather than keeping its own count.
 */
for (const action of ["pause", "resume"] as const) {
  testsRouter.post(`/:attemptId/${action}`, async (request, response, next) => {
    const parsed = pauseSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ message: "That request is not valid." });
    const { studentKey } = parsed.data;

    try {
      if (!(await canUseStudentKey(request, studentKey, { writing: true }))) {
        return response.status(401).json({ message: "Sign in again to continue." });
      }

      const attempt = await getAttempt(String(request.params.attemptId));
      if (!attempt) return response.status(404).json(await testNotFound());
      if (attempt.studentKey !== studentKey) {
        return response.status(403).json({ code: "not-yours", message: "That test belongs to a different student." });
      }
      if (submissionsInFlight.has(attempt.id) || isMidSave(attempt)) {
        return response.status(409).json(submissionInProgress);
      }
      if (attempt.submittedAt) return response.status(409).json(alreadySubmitted);
      if (!canPause(attempt.settings, attempt.studentTestId)) {
        return response.status(409).json({ code: "not-pausable", message: "Only a timed custom test can be paused." });
      }
      // Counted once the paper is known to be the student's own, so nobody
      // else can use their allowance up.
      if (pauseLimiter.take(studentKey) > 0) {
        return response.status(429).json({
          code: "too-many-pauses",
          message: "You have paused many times in the last few minutes. Wait a moment, then try again."
        });
      }

      const now = Date.now();

      if (action === "pause" && attempt.pausedAt === null) {
        // A clock that has run out cannot be stopped: pausing in the grace
        // period would hold a finished paper open for as long as anyone liked.
        if (secondsRun(attempt, now) >= (attempt.settings.timeLimitMinutes ?? 0) * 60) {
          return response.status(409).json({ code: "time-expired", message: "The time limit for this test has run out." });
        }
        await pauseAttempt(attempt.id, new Date(now));
      }
      if (action === "resume" && attempt.pausedAt !== null) {
        await resumeAttempt(attempt.id, attempt.pausedAt, pausedSecondsAfter(attempt, now));
      }

      // Read again rather than assumed: another request may have won.
      const after = (await getAttempt(attempt.id)) ?? attempt;
      if (after.submittedAt) return response.status(409).json(alreadySubmitted);
      const state: PauseState = { paused: after.pausedAt !== null, pausedSeconds: after.pausedSeconds };
      response.json(state);
    } catch (error) {
      if (error instanceof PauseUnavailableError) {
        console.warn(`[tests] ${error.message}`);
        return response.status(503).json({ code: "pause-unavailable", message: "Tests cannot be paused just now." });
      }
      next(error);
    }
  });
}

/**
 * Moves a guest's attempts onto a signed-in account.
 *
 * Someone can practise before making an account, so their tests are stored
 * against a key their browser generated. This pulls those across the first time
 * they sign in, rather than letting the history look wiped.
 *
 * Anyone holding a guest key can claim it, which is the same trust level the
 * rest of the student endpoints already run on: the key is the credential. An
 * account's id is not a guest key, so it can never be claimed from.
 *
 * On a shared computer they can be somebody else's, so the page asks first
 * when any were handed in: "/claim/count" says how many, behind the same
 * checks, and moves nothing. `onlyOpen` names the tests still open in the
 * browser, which go on as the account's without being asked about.
 */
testsRouter.post(["/claim", "/claim/count"], async (request, response, next) => {
  const parsed = z
    .object({
      studentKey: studentKeySchema,
      guestKey: studentKeySchema,
      onlyOpen: z.array(z.string().max(64)).max(200).optional()
    })
    .safeParse(request.body);

  if (!parsed.success) {
    return response.status(400).json({ message: "That request is not valid." });
  }

  try {
    // Moving history is a write onto the account, so the auth server is asked
    // whether the account still exists, as for deleting one: a token can stay
    // valid for up to an hour after its account is deleted, and a claim made
    // with it would strand the guest's tests under an id nobody owns.
    if (
      !(await isLiveStudent(request, parsed.data.studentKey)) ||
      !(await isAuthenticatedStudent(request, parsed.data.studentKey))
    ) {
      return response.status(401).json({ message: "Sign in again to move guest history." });
    }

    if (!(await canClaimFrom(parsed.data.guestKey, parsed.data.studentKey))) {
      return response.status(403).json({
        message: "That history belongs to an account, so it cannot be moved."
      });
    }

    if (request.path.endsWith("/count")) {
      return response.json({ handedIn: await countHandedIn(parsed.data.guestKey) });
    }

    const claimed = await claimAttempts(parsed.data.guestKey, parsed.data.studentKey, parsed.data.onlyOpen);
    response.json({ claimed });
  } catch (error) {
    next(error);
  }
});

testsRouter.get("/history", async (request, response, next) => {
  const studentKey = typeof request.query.studentKey === "string" ? request.query.studentKey : "";

  if (studentKey.length < studentKeyLimits.min) {
    return response.status(400).json({ message: "A student key is required." });
  }

  try {
    if (!(await canUseStudentKey(request, studentKey))) {
      return response.status(401).json({ message: "Sign in again to view this history." });
    }

    // A paper whose hand-in is still being saved is not a result yet: it is
    // marked submitted before its answers are written, and the save can still
    // fail and reopen it (see submissionsInFlight). It is listed once saved.
    // Those in flight when the read began count too, as for a single result.
    const inFlightWhenRead = new Set(submissionsInFlight);
    const attempts = (await listAttempts(studentKey)).filter(
      (attempt) => !inFlightWhenRead.has(attempt.id) && !submissionsInFlight.has(attempt.id)
    );
    const titles = await studentTestTitles(attempts.map((attempt) => attempt.studentTestId));
    response.json({
      attempts: attempts.map(({ studentTestId, ...attempt }) => ({
        ...attempt,
        studentTest: studentTestId && titles.has(studentTestId) ? { id: studentTestId, title: titles.get(studentTestId) } : null
      }))
    });
  } catch (error) {
    next(error);
  }
});

/** Re-opens the review screen for a past attempt. */
testsRouter.get("/attempts/:attemptId", async (request, response, next) => {
  const studentKey = typeof request.query.studentKey === "string" ? request.query.studentKey : "";

  try {
    if (!(await canUseStudentKey(request, studentKey))) {
      return response.status(401).json({ message: "Sign in again to view this result." });
    }

    // Before and after the read, as in the submit route: a read made while a
    // hand-in was in flight may hold what it had half written.
    const inFlightWhenRead = submissionsInFlight.has(request.params.attemptId);
    const attempt = await getAttempt(request.params.attemptId);

    if (!attempt) {
      return response.status(404).json(await testNotFound());
    }

    if (attempt.studentKey !== studentKey) {
      return response.status(403).json({ code: "not-yours", message: "That test belongs to a different student." });
    }

    // The hand-in marks the paper submitted, with its score, before it writes
    // the answers, so until it is done the stored attempt is half a result:
    // every answer not yet written read as blank and not counted. It can also
    // still fail and reopen the paper. The results page asks again shortly.
    // The attempt itself shows a hand-in this process cannot see (isMidSave).
    if (inFlightWhenRead || submissionsInFlight.has(attempt.id) || isMidSave(attempt)) {
      return response.status(409).json(submissionInProgress);
    }

    if (!attempt.submittedAt) {
      return response.status(409).json({ message: "That test has not been submitted yet." });
    }

    response.json({
      attemptId: attempt.id,
      aiExplain: aiEnabled,
      settings: attempt.settings,
      score: attempt.score ?? 0,
      totalMarks:
        attempt.totalMarks ??
        attempt.questions.reduce((sum, question) => sum + question.marks, 0),
      totalQuestions: attempt.totalQuestions ?? attempt.questions.length,
      percentage: attempt.percentage ?? 0,
      ...shownTime({
        timeLimitMinutes: attempt.settings.timeLimitMinutes,
        timeTakenSeconds: attempt.timeTakenSeconds ?? 0,
        submittedAt: attempt.submittedAt
      }),
      submittedAt: attempt.submittedAt,
      reviews: attempt.questions.map((question) => ({
        questionId: question.questionId ?? `position-${question.position}`,
        prompt: question.prompt,
        subjectId: question.subjectId,
        topicId: question.topicId,
        options: question.options,
        imageUrl: question.imageUrl,
        studentAnswer: question.studentAnswer ?? "",
        correctAnswer: question.correctAnswer,
        isCorrect: question.isCorrect ?? false,
        // Older rows predate per-question scores; a correct answer was worth
        // the question's marks, which were one each.
        score: question.score ?? (question.isCorrect ? question.marks : 0),
        marks: question.marks,
        explanation: question.explanation,
        type: question.type as QuestionType,
        feedback: question.feedback,
        // Only a written answer the marker could not reach has neither.
        counted: !(question.score === null && question.isCorrect === null),
        position: question.position
      })),
      passages: reviewPassages(await passagesByPosition(attempt.questions)),
      // The title its maker gave a student-made test, while the test is there.
      studentTest: await (async () => {
        if (!attempt.studentTestId) return null;
        const title = (await studentTestTitles([attempt.studentTestId])).get(attempt.studentTestId);
        return title ? { id: attempt.studentTestId, title } : null;
      })(),
      // Questions of this paper the student has reported already, so the
      // results page shows them as reported rather than offering it again.
      // A database without migration 0020 has no reports to read: the result
      // still opens, with none marked.
      reportedPositions: await reportedPositions(attempt.id).catch((error: unknown) => {
        console.error("[reports] Could not read this attempt's reports:", error);
        return [] as number[];
      })
    });
  } catch (error) {
    next(error);
  }
});

const reportSchema = z.object({
  studentKey: studentKeySchema,
  position: z.number().int().min(0),
  reason: z.enum(reportReasons as [ReportReason, ...ReportReason[]]),
  details: z
    .string()
    .trim()
    .max(reportLimits.maxDetails, `Keep it to ${reportLimits.maxDetails} characters.`)
    .default("")
});

/**
 * Reports one address may send in an hour, and one student. Anyone can sit a
 * test, so anyone can report; these keep a script from filling the admin's
 * list, while a student who finds several wrong questions in one paper is
 * never stopped.
 */
const reportsPerAddress = createRateLimiter({ maxRequests: 120, windowMs: 60 * 60 * 1000 });
const reportsPerStudent = createRateLimiter({ maxRequests: 30, windowMs: 60 * 60 * 1000 });

/**
 * Reports a question of a handed-in paper as wrong, impossible or unclear
 * (session of 18 Nov 2026). Student-made tests are published without being
 * checked first, so this is how a wrong one comes to the admin's notice; it
 * works for bank questions too.
 *
 * Only the student who sat the paper, and only once it is handed in: by then
 * they have seen the answer key, and a report from an open paper would be a
 * way to have the answer read back. A copy of the question as served is kept
 * with the report (see reportRepository).
 */
testsRouter.post("/:attemptId/report", async (request, response, next) => {
  const parsed = reportSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ message: parsed.error.issues[0]?.message ?? "That report is not valid." });
  }
  const { studentKey, position, reason, details } = parsed.data;

  try {
    if (!(await canUseStudentKey(request, studentKey, { writing: true }))) {
      return response.status(401).json({ message: "Sign in again to continue." });
    }

    const attempt = await getAttempt(request.params.attemptId);
    if (!attempt) return response.status(404).json({ message: "That test could not be found." });
    if (attempt.studentKey !== studentKey) {
      return response.status(403).json({ code: "not-yours", message: "That test belongs to a different student." });
    }
    if (!attempt.submittedAt) {
      return response.status(409).json({ code: "not-submitted", message: "Hand the test in before reporting a question." });
    }

    const question = attempt.questions.find((item) => item.position === position);
    if (!question) return response.status(404).json({ message: "That question is not on this test." });

    // Counted only once the test is known to be the student's own: taken any
    // earlier, requests carrying somebody else's id used up that student's
    // reports, or their whole school's, without being let in.
    if (reportsPerStudent.take(studentKey) > 0 || reportsPerAddress.take(addressOf(request)) > 0) {
      return response.status(429).json({
        code: "too-many-reports",
        message: "You have sent a lot of reports in the last hour. Wait a while, then try again."
      });
    }

    const account = await signedInAccount(request);
    const saved = await createReport({
      reporterKey: studentKey,
      reporterId: account?.id === studentKey ? account.id : null,
      attemptId: attempt.id,
      position,
      questionId: question.questionId,
      studentTestId: attempt.studentTestId,
      subjectId: question.subjectId,
      prompt: question.prompt,
      options: question.options,
      correctAnswer: question.correctAnswer,
      imageUrl: question.imageUrl,
      reason,
      details
    });

    if (saved === "already-reported") {
      return response.status(409).json({ code: "already-reported", message: "You have already reported this question." });
    }
    response.status(201).json({ reported: true });
  } catch (error) {
    next(error);
  }
});

const explainSchema = z.object({
  studentKey: studentKeySchema,
  position: z.number().int().min(0),
  language: z.enum(siteLanguages).default("en"),
  // Blank asks for the explanation itself; anything else is a follow-up.
  question: z.string().trim().max(explainLimits.maxQuestion).default("")
  // There is no `earlier` any more. The browser used to send the exchange so
  // far back with each follow-up, and a reply made up there reached the model
  // as its own words without being checked, while the limit of replies was
  // only the browser's own count (BUG-045). The API keeps the exchange now
  // (see explainExchanges). A page from before that still sends the field; it
  // is dropped here, as every field this schema does not name is.
});

/**
 * Explanations one student, one address and everyone together may ask for.
 *
 * Each is a paid call, and a guest key can be made up at will, so a limit per
 * student alone would limit nothing. The address's covers a computer room, and
 * the day's total (AI_DAILY_EXPLANATIONS) is the most students can ever spend.
 */
const explainPerStudent = createRateLimiter({ maxRequests: 30, windowMs: 60 * 60 * 1000 });
const explainPerAddress = createRateLimiter({ maxRequests: 150, windowMs: 60 * 60 * 1000 });
const explainPerDay = createRateLimiter({ maxRequests: env.aiDailyExplanations, windowMs: 24 * 60 * 60 * 1000 });

/** The replies given so far for each question of each paper, and how many a question may have (see explainExchanges). */
const explainExchanges = createExplainExchanges();

/** How many different questions each student may have explained in a day (see explainAllowance). */
const explainAllowance = createExplainAllowance({ perDay: env.aiStudentDailyExplanations });

/**
 * Why an explanation could not be had, told apart for the student (meeting
 * with Nihad, 29 Nov 2026): the AI is switched off or its key is refused, the
 * AI's usage limit is reached, or something failed on the way. Each code has
 * its own sentence on the results page, and the logs carry the detail.
 */
const aiUnavailable = { code: "ai-unavailable", message: "The AI explanation is not available just now." };
const aiLimit = { code: "ai-limit", message: "The AI has reached its usage limit for now. Try again later." };
const aiFailed = { code: "ai-error", message: "Something went wrong while the AI was writing. Try again in a moment." };

/** The answer for a failed call to the AI service, by what went wrong. */
function aiFailure(error: OpenAiError): { code: string; message: string } {
  if (error.kind !== "http") return aiFailed;
  if (error.status === 429 || /insufficient_quota|RESOURCE_EXHAUSTED|quota/i.test(error.message)) return aiLimit;
  // A refused key, and a model the service does not have (404: retired, or
  // misspelt in GEMINI_MODEL), are set-up problems, not a passing failure.
  if (error.status === 401 || error.status === 403 || error.status === 404 || (error.status === 400 && /API key/i.test(error.message))) {
    return aiUnavailable;
  }
  return aiFailed;
}

/**
 * Whether a failed call cost nothing: the service answered with an error, or
 * was never reached. One that timed out may have been written and charged.
 */
function isFree(error: unknown): boolean {
  if (!(error instanceof OpenAiError)) return false;
  return error.kind === "http" || (error.kind === "unreachable" && !/time|abort/i.test(error.message));
}

/**
 * What went wrong, in a few words for whoever reads the response in the
 * browser's network panel ("incomplete", "http 503"): the host's logs are not
 * always to hand (5 Dec 2026). Only the kind and status, never the service's
 * own message, which can quote the prompt.
 */
function aiReason(error: OpenAiError): string {
  return `${error.kind}${error.status ? ` ${error.status}` : ""}`;
}

/**
 * Explains a question of a handed-in paper, or answers a follow-up about it
 * (session of 25 Nov 2026). Only the student who sat the paper, and only once
 * it is handed in, as for a report: by then they have seen the answer key.
 */
testsRouter.post("/:attemptId/explain", async (request, response, next) => {
  const parsed = explainSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "That question could not be sent." });
  const { studentKey, position, language, question: ask } = parsed.data;

  const openai = aiClientFromEnv();
  if (!openai) return response.status(503).json(aiUnavailable);

  try {
    if (!(await canUseStudentKey(request, studentKey, { writing: true }))) {
      return response.status(401).json({ message: "Sign in again to continue." });
    }

    const attempt = await getAttempt(request.params.attemptId);
    if (!attempt) return response.status(404).json({ message: "That test could not be found." });
    if (attempt.studentKey !== studentKey) {
      return response.status(403).json({ code: "not-yours", message: "That test belongs to a different student." });
    }
    // A hand-in marks the paper submitted before it is done, and can still
    // fail and reopen it, so until then the key is not for explaining.
    if (submissionsInFlight.has(attempt.id) || isMidSave(attempt)) {
      return response.status(409).json(submissionInProgress);
    }
    if (!attempt.submittedAt) {
      return response.status(409).json({ code: "not-submitted", message: "Hand the test in before asking about a question." });
    }

    const question = attempt.questions.find((item) => item.position === position);
    if (!question) return response.status(404).json({ message: "That question is not on this test." });

    // The narrowest limit first, and the narrowest of all is the question's
    // own: the API counts its replies and holds the exchange itself, so
    // nothing the browser sends can raise the count or change what the model
    // is told it said (BUG-045). A refusal here costs the student none of the
    // allowances below.
    const claim = explainExchanges.claim(`${attempt.id}:${position}`);
    if ("refused" in claim) {
      return claim.refused === "full"
        ? response.status(409).json({ code: "explain-full", message: "That question has had as many replies as it can." })
        : response.status(429).json({
            code: "explain-busy",
            message: "A reply to this question is already being written. Wait for it, then ask again."
          });
    }

    // The turn is held until it ends, with the reply to keep or with none.
    let kept: ExplainTurn | null = null;
    // A question new to this student today takes one of their daily places,
    // and keeps it only if it is explained (see explainAllowance).
    const allowanceKey = `${attempt.id}:${position}`;
    if (!explainAllowance.claim(studentKey, allowanceKey)) {
      claim.slot.end(null);
      const perDay = env.aiStudentDailyExplanations;
      return response.status(429).json({
        code: "explain-daily-limit",
        message: `You can have ${perDay} question${perDay === 1 ? "" : "s"} explained by the AI each day. Try again tomorrow.`
      });
    }
    try {
      // Then the student's own allowance, so a student over it does not eat
      // into what a whole room, or everyone, shares.
      if (explainPerStudent.take(studentKey) > 0 || explainPerAddress.take(addressOf(request)) > 0) {
        return response.status(429).json({
          code: "too-many-explanations",
          message: "You have asked for a lot of explanations in the last hour. Wait a while, then try again."
        });
      }
      if (explainPerDay.take("everyone") > 0) {
        console.warn(`[ai] The day's ${env.aiDailyExplanations} explanations are used up.`);
        return response.status(503).json(aiLimit);
      }

      // The reading text is not copied onto the attempt, so it comes from the
      // bank. One that has gone leaves the explanation to say it cannot see it.
      const found = (await passagesByPosition([question])).get(position);
      const passage = found && found !== "missing" ? found : null;

      const explained = await explainChecked(
        question,
        { ask, earlier: claim.slot.turns, language, passage, loadImage: loadQuestionImage },
        openai
      );
      if ("declined" in explained) {
        return response.status(422).json({ code: "ai-declined", message: "That could not be answered here." });
      }
      kept = { question: ask, reply: explained.reply };
      // How much of the exchange the AI was given: fewer replies than the page
      // shows after a restart, and the page then says so.
      response.json({ reply: explained.reply, earlier: claim.slot.turns.length });
    } catch (error) {
      // Nothing was paid for, so nothing is counted: an hour of the service
      // being down used up the student's allowance and the day's. The
      // address's place stays taken, which still limits a script.
      if (isFree(error)) {
        explainPerStudent.giveBack(studentKey);
        explainPerDay.giveBack("everyone");
      }
      throw error;
    } finally {
      claim.slot.end(kept);
      explainAllowance.settle(studentKey, allowanceKey, kept !== null);
    }
  } catch (error) {
    if (error instanceof OpenAiError) {
      if (error.kind === "refused") {
        return response.status(422).json({ code: "ai-declined", message: "That could not be answered here." });
      }
      console.error(`[ai] No explanation (${error.kind}${error.status ? ` ${error.status}` : ""}):`, error.message);
      const failure = aiFailure(error);
      return response.status(failure === aiLimit ? 429 : 503).json({ ...failure, reason: aiReason(error) });
    }
    next(error);
  }
});

/**
 * The titles of the student-made tests these attempts sat, by test id, for
 * the history list and a reopened result. A test deleted since is simply
 * missing, and its sittings are shown by subject as before. Only Supabase has
 * student-made tests; a failed read (a database without migration 0020)
 * leaves every title out rather than failing the history.
 */
async function studentTestTitles(ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  if (wanted.length === 0) return new Map();
  try {
    const tests = await testsById(wanted);
    return new Map([...tests.values()].map((test) => [test.id, test.title]));
  } catch (error) {
    console.error("[student tests] Could not read test titles:", error);
    return new Map();
  }
}
