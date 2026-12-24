import { isDeepStrictEqual } from "node:util";
import { Router, type Request } from "express";
import { z } from "zod";
import type { BankQuestion, MockTest, StudentTestItem, TestSettings } from "@grade9/shared";
import { siteLanguages, studentKeyLimits, studentTestLimits, studentTestTextLength } from "@grade9/shared";
import { env } from "../lib/env";
import { supabaseAdmin } from "../lib/supabaseAdmin";
import { accountOf, requireAccount } from "../modules/student/requireAccount";
import { canUseStudentKey, signedInAccount } from "../modules/student/studentAuth";
import { createAttempt } from "../repositories/attemptRepository";
import { friendIdsOf, peopleById } from "../repositories/friendRepository";
import { getQuestion, listQuestions } from "../repositories/questionRepository";
import {
  countOwnTests,
  createTest,
  deleteTest,
  getTest,
  listOwnTests,
  listPublicTests,
  listTestsBy,
  updateTest
} from "../repositories/studentTestRepository";
import { imageUploadSchema, storeQuestionImage } from "../services/questionImages";
import { createRateLimiter } from "../services/rateLimiter";
import { bankForPicking, bankIdsOf, buildPaper, canSeeTest, checkDraft, shownPicks } from "../services/studentTests";
import { bucketShelf, tidyPictures } from "../services/testPictures";

/**
 * Tests students make themselves (session of 18 Nov 2026): put together from
 * questions they write and questions they pick from the bank, shared with
 * their friends or published for everyone, and sat like any other test.
 *
 * Two routers. `studentTestsRouter` is the owner's and the friends' side and
 * needs a signed-in account, as the friends routes do. `studentTestSittingRouter`
 * starts a sitting: a published test can be sat by a guest too, so it takes a
 * student key, as generating a test does, and checks who may see the test
 * itself (see canSeeTest).
 */

const unavailable = {
  code: "student-tests-unavailable",
  message:
    "Tests made by students need real accounts, and the API is not connected to Supabase. Set SUPABASE_SECRET_KEY in .env and restart the API."
} as const;

/** Where the upload puts pictures (see questionImages), so a test can only show pictures from there. */
function bucketPrefix(): string | null {
  if (!supabaseAdmin || !env.supabaseUrl) return null;
  return `${env.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${env.questionImageBucket}/`;
}

function addressOf(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? "unknown";
}

/**
 * Deletes the pictures an account no longer needs after one of its tests
 * changed (see tidyPictures): those of `removed`, the questions the change took
 * out, and any that were added and never saved.
 *
 * The change itself has been made by now and is what the student asked for, so
 * a failure here is logged, not shown: the pictures are found again by the next
 * change, and by deleting the account. Nothing is deleted unless the account's
 * tests could be read, so a failed read deletes nothing.
 */
async function tidyAfterChange(accountId: string, removed: readonly StudentTestItem[]): Promise<void> {
  try {
    const shown = (await listOwnTests(accountId)).flatMap((test) => test.items);
    await tidyPictures({ shelf: bucketShelf(), accountId, bucketPrefix: bucketPrefix(), removed, shown });
  } catch (error) {
    console.error(`[student tests] Could not tidy the pictures of account ${accountId}:`, error);
  }
}

/** The bank questions a test picks, by id. One read each: a test holds at most a few dozen. */
async function picksOf(ids: string[]): Promise<Map<string, BankQuestion>> {
  const found = await Promise.all(ids.map((id) => getQuestion(id)));
  const bank = new Map<string, BankQuestion>();
  for (const question of found) if (question) bank.set(question.id, question);
  return bank;
}

// ---------------------------------------------------------------------------
// The owner's and friends' side
// ---------------------------------------------------------------------------

export const studentTestsRouter = Router();

studentTestsRouter.use(requireAccount(unavailable));

/** The language of the page asking, for bank questions that have a translation. Anything else is as if it were not said. */
const languageSchema = z.enum(siteLanguages).optional().catch(undefined);

/**
 * The student's own tests, questions and answers included, for editing, with
 * the bank questions they picked as a student sees them (no answers).
 */
studentTestsRouter.get("/mine", async (request, response, next) => {
  try {
    const tests = await listOwnTests(accountOf(response).id);
    const ids = [...new Set(tests.flatMap((test) => bankIdsOf(test.items)))];
    const picks = shownPicks(ids, await picksOf(ids), languageSchema.parse(request.query.language));
    response.json({ tests, picks });
  } catch (error) {
    next(error);
  }
});

/** Where a list of published tests goes on from: a row of the database, as the last answer's `next` said. */
const fromSchema = z.coerce.number().int().min(0).max(1_000_000).catch(0);

/** Tests published for everyone, newest first, a page at a time. */
studentTestsRouter.get("/community", async (request, response, next) => {
  try {
    response.json(await listPublicTests(accountOf(response).id, fromSchema.parse(request.query.from ?? 0)));
  } catch (error) {
    next(error);
  }
});

/**
 * A friend's page: who they are and the tests they made. Only for the
 * student themselves and their friends; anybody else is answered as not
 * found, so the route tells a stranger nothing about an account.
 */
studentTestsRouter.get("/people/:accountId", async (request, response, next) => {
  const me = accountOf(response).id;
  const them = request.params.accountId;

  try {
    const isMe = them === me;
    if (!isMe && !(await friendIdsOf(me)).has(them)) {
      return response.status(404).json({ code: "not-friends", message: "That student is not one of your friends." });
    }

    const person = (await peopleById([them])).get(them);
    if (!person) {
      return response.status(404).json({ code: "not-friends", message: "That student is not one of your friends." });
    }

    response.json({ person, isMe, tests: await listTestsBy(them, true) });
  } catch (error) {
    next(error);
  }
});

const bankQuerySchema = z.object({
  subject: z.string().min(1).max(64),
  topic: z.string().min(1).max(64).optional(),
  search: z.string().trim().max(100).optional(),
  language: languageSchema
});

/** Bank questions shown when picking. Fewer than all of them: a search narrows them down, and `total` says how many there are. */
const BANK_PAGE = 40;

/**
 * Bank questions a student can pick for a test: ready, not written answers
 * (the AI marker is the admin's to pay for), and not part of a reading
 * passage (one question of a passage is only half of it). Without answers or
 * explanations, as any test shows them: picking is not a way to read the key.
 */
studentTestsRouter.get("/bank", async (request, response, next) => {
  const parsed = bankQuerySchema.safeParse(request.query);
  if (!parsed.success) return response.status(400).json({ message: "Choose a subject." });

  try {
    const questions = await listQuestions({
      subjectId: parsed.data.subject,
      topicIds: parsed.data.topic ? [parsed.data.topic] : undefined,
      readyOnly: true,
      excludeTypes: ["open-ended"]
    });
    const found = bankForPicking(questions, { search: parsed.data.search, language: parsed.data.language });
    response.json({ questions: found.slice(0, BANK_PAGE), total: found.length });
  } catch (error) {
    next(error);
  }
});

/** The id the page gave a new test, so that sending it twice saves it once. Pages from before this send none. */
const newTestSchema = z.object({ id: z.guid().optional() });

studentTestsRouter.post("/", async (request, response, next) => {
  const me = accountOf(response).id;
  const checked = checkDraft(request.body, { bucketPrefix: bucketPrefix() });
  if ("problem" in checked) return response.status(400).json({ message: checked.problem });
  const named = newTestSchema.safeParse(request.body);
  if (!named.success) return response.status(400).json({ message: "That request is not valid." });
  const { id } = named.data;
  const { draft } = checked;

  /** The same new test, sent again because the answer to the first try was lost: what it says now is kept. */
  async function saveAgain(before: { ownerId: string; items: StudentTestItem[] } | null) {
    const test = id && before?.ownerId === me ? await updateTest(me, id, draft) : null;
    if (!test || !before) return response.status(404).json({ code: "gone", message: "That test is no longer there." });
    await tidyAfterChange(me, before.items);
    return response.json({ test });
  }

  try {
    // Looked for before the limit, which this test may have been the last to fit in.
    const before = id ? await getTest(id) : null;
    if (before) return await saveAgain(before);

    if ((await countOwnTests(me)) >= studentTestLimits.maxTests) {
      return response.status(409).json({
        code: "too-many-tests",
        message: `You can keep up to ${studentTestLimits.maxTests} tests. Delete one to make another.`
      });
    }
    const test = await createTest(me, draft, id);
    // Null when the first try got there in the meantime.
    if (!test) return await saveAgain(id ? await getTest(id) : null);
    // Nothing was taken out, but it is a moment to sweep up what was uploaded and never saved.
    await tidyAfterChange(me, []);
    response.status(201).json({ test });
  } catch (error) {
    next(error);
  }
});

/** Which version of the test the page changed: its updatedAt when it was opened. Not sent to save over any version. */
const versionSchema = z.object({ updatedAt: z.iso.datetime({ offset: true }).optional() });

studentTestsRouter.put("/:id", async (request, response, next) => {
  try {
    const me = accountOf(response).id;
    // What the test held before, to know which pictures the edit leaves behind.
    const found = await getTest(request.params.id);
    const before = found?.ownerId === me ? found : null;

    const checked = checkDraft(request.body, {
      bucketPrefix: bucketPrefix(),
      savedTextLength: before ? studentTestTextLength(before) : 0
    });
    if ("problem" in checked) return response.status(400).json({ message: checked.problem });
    const version = versionSchema.safeParse(request.body);
    if (!version.success) return response.status(400).json({ message: "That request is not valid." });

    const test = before ? await updateTest(me, before.id, checked.draft, version.data.updatedAt) : null;
    if (!test) {
      const now = version.data.updatedAt ? await getTest(request.params.id) : null;
      if (now?.ownerId === me) {
        // What is there is what was sent: this same save got through before,
        // and only its answer was lost. One that an admin took off the public
        // list was saved for friends, whatever was sent (see updateTest).
        const { id: _id, ownerId: _ownerId, createdAt: _createdAt, updatedAt: _updatedAt, takenDownAt, ...saved } = now;
        const sent = takenDownAt ? { ...checked.draft, visibility: "friends" } : checked.draft;
        if (isDeepStrictEqual(saved, sent)) return response.json({ test: now });
        // Opened before the admin took it off the list: said as what it is, not as a change in another tab.
        if (takenDownAt && version.data.updatedAt && Date.parse(version.data.updatedAt) < Date.parse(takenDownAt)) {
          return response.status(409).json({
            code: "taken-down",
            message:
              "An admin took this test off the public list because of a mistake. You can correct it and use it yourself."
          });
        }
        return response.status(409).json({
          code: "changed",
          message: "This test was changed in another tab or on another device since you opened it."
        });
      }
      return response.status(404).json({ code: "gone", message: "That test is no longer there." });
    }
    if (before) await tidyAfterChange(me, before.items);
    response.json({ test });
  } catch (error) {
    next(error);
  }
});

studentTestsRouter.delete("/:id", async (request, response, next) => {
  try {
    const me = accountOf(response).id;
    const before = await getTest(request.params.id);
    if (!(await deleteTest(me, request.params.id))) {
      return response.status(404).json({ code: "gone", message: "That test is no longer there." });
    }
    // Its pictures went with its questions (BUG-048).
    if (before?.ownerId === me) await tidyAfterChange(me, before.items);
    response.json({ done: true });
  } catch (error) {
    next(error);
  }
});

/**
 * Pictures one account may add to its tests in an hour. Each is up to 2 MB in
 * the bucket, so this keeps one account from filling it; a test of thirty
 * questions with a picture each still fits in an hour.
 */
const imageLimiter = createRateLimiter({ maxRequests: 40, windowMs: 60 * 60 * 1000 });

studentTestsRouter.post("/image", async (request, response, next) => {
  const parsed = imageUploadSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ message: parsed.error.issues[0]?.message ?? "That upload is not valid." });
  }

  const waitMs = imageLimiter.take(accountOf(response).id);
  if (waitMs > 0) {
    response.setHeader("Retry-After", String(Math.ceil(waitMs / 1000)));
    return response.status(429).json({
      code: "too-many-pictures",
      message: "You have added a lot of pictures in the last hour. Wait a while, then try again."
    });
  }

  try {
    // In a folder of the account's own, so it can be found and deleted (see testPictures).
    const stored = await storeQuestionImage(parsed.data, accountOf(response).id);
    if ("status" in stored) return response.status(stored.status).json({ message: stored.message });
    response.json({ imageUrl: stored.imageUrl });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Sitting a test
// ---------------------------------------------------------------------------

export const studentTestSittingRouter = Router();

const startSchema = z.object({
  studentKey: z.string().min(studentKeyLimits.min).max(studentKeyLimits.max),
  language: z.enum(siteLanguages).optional()
});

/** Sittings one address may start in ten minutes, as many as generating a test allows (see the tests routes). */
const startLimiter = createRateLimiter({ maxRequests: 600, windowMs: 10 * 60 * 1000 });

/**
 * Starts a sitting of a student-made test, answered exactly as generating a
 * test is, so the exam page, marking, results and history need nothing new.
 * A test the student may not see is answered as not found.
 */
studentTestSittingRouter.post("/:id/start", async (request, response, next) => {
  if (!supabaseAdmin) return response.status(503).json(unavailable);

  const waitMs = startLimiter.take(addressOf(request));
  if (waitMs > 0) {
    const seconds = Math.ceil(waitMs / 1000);
    response.setHeader("Retry-After", String(seconds));
    return response.status(429).json({
      code: "too-many-tests",
      retryAfterSeconds: seconds,
      message: "Too many tests were started from this connection. Wait a few minutes, then try again."
    });
  }

  const parsed = startSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "That request is not valid." });
  const { studentKey, language } = parsed.data;

  try {
    if (!(await canUseStudentKey(request, studentKey, { writing: true }))) {
      return response.status(401).json({ message: "Sign in again to continue." });
    }

    const notFound = { code: "gone", message: "That test is no longer there, or it is not shared with you." };
    const test = await getTest(request.params.id);
    if (!test) return response.status(404).json(notFound);

    // Only asked about when it matters: a friends-only test someone else made.
    const viewer = (await signedInAccount(request))?.id ?? null;
    const friends =
      test.visibility === "friends" && viewer !== null && viewer !== test.ownerId
        ? await friendIdsOf(viewer)
        : new Set<string>();
    if (!canSeeTest(test, viewer, friends)) return response.status(404).json(notFound);

    const paper = buildPaper(test, await picksOf(bankIdsOf(test.items)), language);
    if (paper.exam.length === 0) {
      return response.status(409).json({
        code: "no-questions",
        message: "None of this test's questions can be sat any more.",
        availableCount: 0
      });
    }

    const settings: TestSettings = {
      subjectId: test.subjectId,
      topicIds: [...new Set(paper.attempt.map((question) => question.topicId))],
      difficultyMode: "custom",
      questionCount: paper.exam.length,
      timeLimitMinutes: test.timeLimitMinutes
    };

    const attempt = await createAttempt({ studentKey, settings, questions: paper.attempt, studentTestId: test.id });

    const mock: MockTest = {
      id: attempt.id,
      title: test.title,
      studentTestId: test.id,
      settings,
      questions: paper.exam,
      createdAt: attempt.createdAt
    };

    // `short` when bank picks had left the bank since the test was made.
    response.json({ test: mock, short: paper.exam.length < test.items.length, requestedCount: test.items.length });
  } catch (error) {
    next(error);
  }
});
