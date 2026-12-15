import { Router } from "express";
import { z } from "zod";
import type { PassageDraft, QuestionDraft, QuestionReport, StudentQuestionType } from "@grade9/shared";
import {
  aiQuestionLimits,
  decodeAnswerSet,
  markLimits,
  paperYearLimits,
  passageLimits,
  questionTypes,
  repeatedOption,
  siteLanguages,
  studentQuestionTypes,
  subjects,
  testScopeLimits
} from "@grade9/shared";
import { bearerToken } from "../lib/bearerToken";
import { aiEnabled, env, storageMode, writtenMarkingEnabled } from "../lib/env";
import { supabaseAdmin } from "../lib/supabaseAdmin";
import { login, logout, requireAdmin } from "../modules/admin/adminAuth";
import {
  bankSummary,
  createQuestions,
  deleteQuestion,
  listQuestions,
  saveImportedQuestions,
  updateQuestion
} from "../repositories/questionRepository";
import {
  createPassage,
  deletePassage,
  getPassage,
  listPassages,
  passagesByRef,
  savePassagesByRef,
  updatePassage
} from "../repositories/passageRepository";
import { writeQuestions } from "../services/aiQuestions";
import { checkWrittenMarking } from "../services/writtenMarking";
import { createLoginLimiter } from "../services/loginLimiter";
import { aiClientFromEnv, aiModel, aiProvider } from "../services/aiClient";
import { OpenAiError } from "../services/openai";
import { createRateLimiter } from "../services/rateLimiter";
import { checkPictureLink, originOf, quotedLink, type PictureLinkProblem, type PictureLinkRules } from "../services/pictureLinks";
import { imageUploadSchema, storeQuestionImage } from "../services/questionImages";
import { getReport, listReports, setReportStatus, type StoredReport } from "../repositories/reportRepository";
import { setVisibility, testsById } from "../repositories/studentTestRepository";
import {
  importPassagesFromCsv,
  importQuestionsFromCsv,
  looksLikePassageSheet,
  planImport
} from "../services/questionImport";
import { translationProblems } from "../services/questionTranslations";

export const adminRouter = Router();

/**
 * The picture links this API takes (see pictureLinks.ts): any https:// link,
 * any link into its own Supabase project's storage, and a picture kept in the
 * question only while there is no storage, which is when the upload below
 * gives those back.
 */
const pictureLinks: PictureLinkRules = {
  supabaseOrigin: originOf(env.supabaseUrl),
  allowInlinePictures: storageMode === "memory"
};

function pictureLinkMessage(problem: PictureLinkProblem, link: string): string {
  return problem === "inline-with-storage"
    ? "This picture is kept inside the question (a data: link), which only works while no Supabase storage is connected. Upload the picture in the admin form instead."
    : `The picture link "${quotedLink(link)}" is not a full link starting with https://, so students would see a broken picture. Upload the picture in the admin form instead.`;
}

/**
 * The most options a question, or one language's version of it, may have.
 * The form has five slots, the import five columns and the AI writes five, so
 * no real question comes near it. A list without a cap has every item checked,
 * one issue each: 5 MB of empty options ran the API out of memory on zod 4
 * (15 Dec 2026). With the cap, zod stops at it.
 */
const MAX_OPTIONS = 20;

/**
 * One language's version of a question. Whether it fits the question it sits on
 * (same number of options, a subject that follows the site language) depends on
 * the rest of the question, so that is checked below with the question in hand.
 *
 * Strict, so a misspelt field is refused instead of being saved and never read.
 */
const translationSchema = z
  .object({
    prompt: z.string().trim().min(1, "A translation needs the question text"),
    options: z
      .array(z.string().trim().min(1, "A translated option cannot be empty"))
      .max(MAX_OPTIONS, `A translation can have at most ${MAX_OPTIONS} options`)
      .optional(),
    explanation: z.string().optional(),
    correctAnswer: z.string().trim().min(1).optional()
  })
  .strict();

const subjectIds = subjects.map((subject) => subject.id);
const unknownSubject = `The subject must be one of: ${subjectIds.join(", ")}.`;

const questionSchema = z
  .object({
    // The subjects are a fixed list, and the student's builder makes a chip for
    // every subject the bank holds a question for. Any other value, even a
    // typo, put a new subject in front of students that no filter in the admin
    // dashboard could then find.
    subjectId: z
      .string({ error: unknownSubject })
      .refine((id) => subjectIds.includes(id), { message: unknownSubject }),
    // Trimmed like the answer below, and as the form and the import trim
    // them. Untrimmed, a topic of spaces became a blank topic chip in the
    // student builder, and a question or option of spaces was served blank.
    // No longer than generating a test accepts (testScopeLimits): a longer
    // topic saved here could never be drawn into a paper.
    topicId: z
      .string()
      .trim()
      .min(1, "A topic is required")
      .max(testScopeLimits.maxIdLength, `A topic can be at most ${testScopeLimits.maxIdLength} characters`),
    difficulty: z.enum(["easy", "medium", "hard"]),
    type: z.enum(questionTypes as [QuestionDraft["type"], ...QuestionDraft["type"][]]),
    prompt: z.string().trim().min(1, "Question text is required"),
    options: z
      .array(z.string().trim().min(1, "An option cannot be empty"))
      .max(MAX_OPTIONS, `A question can have at most ${MAX_OPTIONS} options`)
      .default([]),
    // For an open-ended question this is the marking guide the AI marker
    // works from.
    correctAnswer: z.string().trim().min(1, "A correct answer (or, for a written question, a marking guide) is required"),
    // Defaults to one so a sheet or a form without a marks column still works.
    marks: z
      .number()
      .int()
      .min(markLimits.min, "A question must be worth at least one mark")
      .max(markLimits.max)
      .default(markLimits.min),
    explanation: z.string().default(""),
    // Shown to students as it is and, for a written question, fetched for the
    // AI marker, so only a link to a picture is taken, and it is saved written
    // out in full, as it is read (see pictureLinks.ts). Blank is no picture.
    imageUrl: z
      .string()
      .trim()
      .nullable()
      .default(null)
      .transform((link, context) => {
        if (!link) return null;
        const checked = checkPictureLink(link, pictureLinks);
        if ("problem" in checked) {
          context.addIssue({ code: z.ZodIssueCode.custom, message: pictureLinkMessage(checked.problem, link) });
          return z.NEVER;
        }
        return checked.link;
      }),
    paperYear: z
      .number()
      .int()
      .min(paperYearLimits.min)
      .max(paperYearLimits.max)
      .nullable()
      .default(null),
    source: z.string().nullable().default(null),
    // Keyed by site language. Defaults to none so a form or sheet that knows
    // nothing about translations still works.
    translations: z.partialRecord(z.enum(siteLanguages), translationSchema).default({}),
    // The reading passage the question is about (0017). Whether it exists is
    // checked by the route, which can read the bank.
    passageId: z.guid("That passage is not one in the bank.").nullable().default(null),
    passageOrder: z.number().int().min(1).max(1000).nullable().default(null)
  })
  .superRefine((value, context) => {
    if (value.type === "multiple-select") {
      if (value.options.length < 2) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options"],
          message: "Questions with more than one right answer need at least two options."
        });
        return;
      }
      const repeated = repeatedOption(value.options);
      if (repeated !== null) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options"],
          message: `Two options are the same ("${repeated}"). Each option has to be different.`
        });
        return;
      }
      const chosen = decodeAnswerSet(value.correctAnswer);
      if (chosen.length === 0 || !chosen.every((option) => value.options.includes(option))) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["correctAnswer"],
          message: "Every right answer must be one of the options."
        });
        return;
      }
    }

    if (value.type === "multiple-choice") {
      if (value.options.length < 2) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options"],
          message: "Multiple choice questions need at least two options."
        });
        return;
      }
      // Marking compares the text picked, so both copies would be marked the
      // same way: two right answers, or two wrong ones.
      const repeated = repeatedOption(value.options);
      if (repeated !== null) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options"],
          message: `Two options are the same ("${repeated}"). Each option has to be different.`
        });
        return;
      }
      if (!value.options.includes(value.correctAnswer)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["correctAnswer"],
          message: "The correct answer must be one of the options."
        });
        return;
      }
    }

    // Last, because they are measured against the options and answer above.
    for (const problem of translationProblems(value)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: problem.path, message: problem.message });
    }
  });

/**
 * The refusal for a question that does not pass the schema.
 *
 * The browser shows the message and not the issues, so a problem the form
 * cannot show beside the field (the translations, a subject that is not one
 * of ours, which the form's list never offers, a repeated option, or a picture
 * link that is not one) is put in the message itself.
 */
function invalidQuestion(error: z.ZodError) {
  const visibleIssue = error.issues.find(
    (issue) =>
      issue.path[0] === "translations" ||
      issue.path[0] === "passageId" ||
      issue.path[0] === "correctAnswer" ||
      issue.path[0] === "subjectId" ||
      issue.path[0] === "options" ||
      issue.path[0] === "imageUrl"
  );

  return {
    message: visibleIssue
      ? `That question is not valid yet. ${visibleIssue.message}`
      : "That question is not valid yet.",
    issues: error.flatten()
  };
}

/**
 * Ten wrong passwords in fifteen minutes shut the address out for fifteen.
 *
 * Counted per address the request came from. Behind a proxy that is the
 * proxy's, so everyone shares one count, which is still the right side to err
 * on for a dashboard guarded by one shared password.
 */
const loginLimiter = createLoginLimiter({
  maxFailures: 10,
  windowMs: 15 * 60 * 1000,
  lockoutMs: 15 * 60 * 1000
});

adminRouter.post("/login", (request, response) => {
  const parsed = z.object({ password: z.string() }).safeParse(request.body);

  if (!parsed.success) {
    return response.status(400).json({ message: "Password is required." });
  }

  const address = request.ip ?? request.socket.remoteAddress ?? "unknown";

  // Checked before the password, so a right one is refused too while the
  // address is shut out: otherwise the pause would only slow guessing, not stop it.
  const waitMs = loginLimiter.waitFor(address);
  if (waitMs > 0) {
    const seconds = Math.ceil(waitMs / 1000);
    const minutes = Math.ceil(seconds / 60);
    response.setHeader("Retry-After", String(seconds));
    return response.status(429).json({
      code: "too-many-attempts",
      retryAfterSeconds: seconds,
      message: `Too many wrong passwords. Wait ${minutes} minute${minutes === 1 ? "" : "s"}, then try again.`
    });
  }

  const token = login(parsed.data.password);
  if (!token) {
    loginLimiter.recordFailure(address);
    return response.status(401).json({ message: "That password is not correct." });
  }

  loginLimiter.recordSuccess(address);

  return response.json({
    token,
    storageMode,
    usingDefaultPassword: env.adminPasswordIsDefault
  });
});

adminRouter.post("/logout", requireAdmin, (request, response) => {
  logout(bearerToken(request) ?? "");
  response.json({ ok: true });
});

adminRouter.get("/questions", requireAdmin, async (request, response, next) => {
  try {
    const [questions, bank] = await Promise.all([
      listQuestions({
        subjectId: typeof request.query.subject === "string" ? request.query.subject : undefined,
        difficulty:
          request.query.difficulty === "easy" ||
          request.query.difficulty === "medium" ||
          request.query.difficulty === "hard"
            ? request.query.difficulty
            : undefined,
        // Spaces at either end are not part of what is looked for: pasted
        // text often carries one, and " radius" then found nothing at all.
        search: typeof request.query.search === "string" ? request.query.search.trim() || undefined : undefined
      }),
      bankSummary()
    ]);

    // Sent on every listing, not only on the login reply. The admin token
    // outlives a page reload, so a dashboard that only learned this at sign-in
    // dropped the warning for exactly the person who never signs in again.
    response.json({
      questions,
      // The whole bank, which the filters above do not touch.
      bank,
      storageMode,
      usingDefaultPassword: env.adminPasswordIsDefault,
      // Without the AI marker, written questions are kept out of tests.
      writtenMarking: writtenMarkingEnabled,
      // Which service marks them, for the dashboard's AI marking panel.
      markingProvider: aiProvider(),
      // Whether the Write with AI tab can be used, and with which model.
      ai: aiEnabled ? { model: aiModel() ?? "" } : null
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Live checks an hour. Each is one paid request to the marker, and the
 * dashboard's password is shared, so a held-down button cannot spend credit.
 */
const markingCheckLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60 * 60 * 1000 });

/**
 * Marks a made-up answer with the API's own key, so an admin can see on the
 * live site that written marking really works: that the key is set, and that
 * Gemini or ChatGPT accepts it. The listing above only says a key is set.
 */
adminRouter.post("/marking-check", requireAdmin, async (_request, response, next) => {
  if (!aiProvider()) {
    return response.json({
      provider: null,
      model: null,
      ok: false,
      score: null,
      feedback: null,
      reason: "No AI marking key is set. Add GEMINI_API_KEY (or OPENAI_API_KEY) to the API's settings and restart it.",
      ms: 0
    });
  }

  const waitMs = markingCheckLimiter.take("admin");
  if (waitMs > 0) {
    response.setHeader("Retry-After", String(Math.ceil(waitMs / 1000)));
    return response.status(429).json({ message: "That check has been run a lot in the last hour. Try again later." });
  }

  try {
    response.json(await checkWrittenMarking());
  } catch (error) {
    next(error);
  }
});

/**
 * What is wrong with the passage a question points at, or null: it has to be
 * in the bank, and for the question's own subject, since the passage is
 * shown beside the question in that subject's paper.
 */
async function passageProblem(draft: Pick<QuestionDraft, "passageId" | "subjectId">): Promise<string | null> {
  if (draft.passageId === null) return null;
  const passage = await getPassage(draft.passageId);
  if (!passage) return "That question is not valid yet. Its passage has been deleted. Choose another, or none.";
  if (passage.subjectId !== draft.subjectId) {
    return "That question is not valid yet. Its passage belongs to another subject. Choose one for this subject, or none.";
  }
  return null;
}

adminRouter.post("/questions", requireAdmin, async (request, response, next) => {
  const parsed = questionSchema.safeParse(request.body);

  if (!parsed.success) {
    return response.status(400).json(invalidQuestion(parsed.error));
  }

  try {
    const problem = await passageProblem(parsed.data);
    if (problem) return response.status(400).json({ message: problem });

    const [question] = await createQuestions([parsed.data as QuestionDraft]);
    response.status(201).json({ question });
  } catch (error) {
    next(error);
  }
});

const aiQuestionSchema = z.object({
  subjectId: z
    .string({ error: unknownSubject })
    .refine((id) => subjectIds.includes(id), { message: unknownSubject }),
  topicId: z
    .string()
    .trim()
    .min(1, "A topic is required.")
    .max(testScopeLimits.maxIdLength, `A topic can be at most ${testScopeLimits.maxIdLength} characters.`),
  difficulty: z.enum(["easy", "medium", "hard"]),
  type: z.enum(studentQuestionTypes as [StudentQuestionType, ...StudentQuestionType[]]),
  count: z.number().int().min(aiQuestionLimits.minCount).max(aiQuestionLimits.maxCount),
  note: z.string().trim().max(aiQuestionLimits.maxNote).default("")
});

/**
 * Batches an hour. Each is two paid requests, and the dashboard's password is
 * shared, so this keeps a slip (or a stolen password) from spending the credit.
 */
const aiQuestionLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60 * 60 * 1000 });

/**
 * Has ChatGPT write questions, kept as drafts (session of 25 Nov 2026). A
 * draft is in no test until an admin opens it, checks it and saves it.
 */
adminRouter.post("/questions/generate", requireAdmin, async (request, response, next) => {
  const openai = aiClientFromEnv();
  if (!openai) {
    return response.status(503).json({ message: "AI is not set up. Add GEMINI_API_KEY to the API's settings and restart it." });
  }

  const parsed = aiQuestionSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ message: parsed.error.issues[0]?.message ?? "Those choices are not valid." });
  }

  const waitMs = aiQuestionLimiter.take("admin");
  if (waitMs > 0) {
    const minutes = Math.ceil(waitMs / 60_000);
    response.setHeader("Retry-After", String(Math.ceil(waitMs / 1000)));
    return response.status(429).json({
      message: `A lot of questions have been written in the last hour. Wait ${minutes} minute${minutes === 1 ? "" : "s"}, then try again.`
    });
  }

  try {
    const { subjectId, topicId } = parsed.data;
    // Drafts too: one written a moment ago must not be written again.
    const bank = await listQuestions({ subjectId, topicIds: [topicId] });
    const { questions, dropped } = await writeQuestions(
      parsed.data,
      bank,
      (draft) => questionSchema.safeParse(draft).success,
      openai
    );

    const { created } = await saveImportedQuestions(
      questions.map(({ draft }) => ({ draft, status: "draft" as const, subtopic: null, externalRef: null }))
    );
    response.status(201).json({ questions: created, dropped });
  } catch (error) {
    if (error instanceof OpenAiError) {
      console.error(`[ai] No questions written (${error.kind}${error.status ? ` ${error.status}` : ""}):`, error.message);
      // Worded for whichever service is set up, since either can answer.
      const gemini = aiProvider() === "gemini";
      const service = gemini ? "Gemini" : "OpenAI";
      const keyName = gemini ? "GEMINI_API_KEY" : "OPENAI_API_KEY";
      const message =
        error.status === 401 || error.status === 403 || (error.status === 400 && /API key/i.test(error.message))
          ? `${service} refused the API key. Check ${keyName}.`
          : error.status === 404
            ? `${service} does not have the model "${aiModel()}".${gemini ? "" : " Check OPENAI_MODEL."}`
            : error.status === 429 || /insufficient_quota|RESOURCE_EXHAUSTED/.test(error.message)
              ? `The ${service} usage limit has been reached. Wait, or add billing to the account, then try again.`
              : error.kind === "refused"
                ? "The AI declined to write that. Change the note and try again."
                : "The AI did not answer properly. Try again, or ask for fewer questions.";
      return response.status(502).json({ message });
    }
    next(error);
  }
});

adminRouter.put("/questions/:id", requireAdmin, async (request, response, next) => {
  const parsed = questionSchema.safeParse(request.body);

  if (!parsed.success) {
    return response.status(400).json(invalidQuestion(parsed.error));
  }

  try {
    const problem = await passageProblem(parsed.data);
    if (problem) return response.status(400).json({ message: problem });

    const question = await updateQuestion(request.params.id, parsed.data as QuestionDraft);
    if (!question) {
      return response.status(404).json({ message: "Question not found." });
    }
    response.json({ question });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/questions/:id", requireAdmin, async (request, response, next) => {
  try {
    const deleted = await deleteQuestion(request.params.id);
    if (!deleted) {
      return response.status(404).json({ message: "Question not found." });
    }
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Passages (0017)
// ---------------------------------------------------------------------------

const passageSchema = z.object({
  subjectId: z
    .string({ error: unknownSubject })
    .refine((id) => subjectIds.includes(id), { message: unknownSubject }),
  title: z
    .string()
    .trim()
    .min(1, "Give the passage a title.")
    .max(passageLimits.titleMax, `A title can be at most ${passageLimits.titleMax} characters.`),
  // Only the ends are trimmed: the line breaks inside are the paragraphs.
  body: z
    .string()
    .trim()
    .min(1, "Type or paste the text.")
    .max(passageLimits.bodyMax, `A passage can be at most ${passageLimits.bodyMax} characters.`),
  paperYear: z.number().int().min(paperYearLimits.min).max(paperYearLimits.max).nullable().default(null),
  source: z
    .string()
    .trim()
    .nullable()
    .default(null)
    .transform((value) => value || null)
});

function invalidPassage(error: z.ZodError) {
  return { message: `That passage is not valid yet. ${error.issues[0]?.message ?? ""}`.trim(), issues: error.flatten() };
}

adminRouter.get("/passages", requireAdmin, async (request, response, next) => {
  try {
    const subjectId = typeof request.query.subject === "string" && request.query.subject ? request.query.subject : undefined;
    const [passages, questions] = await Promise.all([listPassages({ subjectId }), listQuestions({ subjectId })]);

    // How many questions each one has, so the list says which are in use.
    const questionCounts: Record<string, number> = {};
    for (const question of questions) {
      if (question.passageId) questionCounts[question.passageId] = (questionCounts[question.passageId] ?? 0) + 1;
    }

    response.json({ passages, questionCounts });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/passages", requireAdmin, async (request, response, next) => {
  const parsed = passageSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json(invalidPassage(parsed.error));

  try {
    const passage = await createPassage(parsed.data as PassageDraft);
    response.status(201).json({ passage });
  } catch (error) {
    next(error);
  }
});

adminRouter.put("/passages/:id", requireAdmin, async (request, response, next) => {
  const parsed = passageSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json(invalidPassage(parsed.error));

  try {
    const existing = await getPassage(request.params.id);
    if (!existing) return response.status(404).json({ message: "Passage not found." });

    // Its questions are shown beside it in their own subject's paper.
    if (existing.subjectId !== parsed.data.subjectId) {
      const linked = (await listQuestions({ subjectId: existing.subjectId })).some(
        (question) => question.passageId === existing.id
      );
      if (linked) {
        return response.status(400).json({
          message: "That passage is not valid yet. Questions are linked to it, so its subject cannot change. Take them off it first."
        });
      }
    }

    const passage = await updatePassage(request.params.id, parsed.data as PassageDraft);
    if (!passage) return response.status(404).json({ message: "Passage not found." });
    response.json({ passage });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/passages/:id", requireAdmin, async (request, response, next) => {
  try {
    const deleted = await deletePassage(request.params.id);
    if (!deleted) return response.status(404).json({ message: "Passage not found." });
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/**
 * Saves the passages of a Reading texts sheet and builds the import response.
 *
 * A passage the bank already holds under the same sheet id is updated, so the
 * sheet can be fixed and sent again. When the sheet names no subject, the
 * subject of the passage already in the bank is kept rather than guessed again.
 */
async function importPassageSheet(csv: string) {
  const sheet = importPassagesFromCsv(csv);
  const existing = await passagesByRef(sheet.passages.map((item) => item.externalRef));
  const saved = await savePassagesByRef(
    sheet.passages.map((item) => ({
      externalRef: item.externalRef,
      draft: {
        ...item.draft,
        subjectId: item.subjectGiven ? item.draft.subjectId : (existing.get(item.externalRef)?.subjectId ?? item.draft.subjectId)
      }
    }))
  );

  return {
    importedCount: 0,
    updatedCount: 0,
    skippedCount: sheet.headerProblem ? 0 : sheet.errors.length,
    errors: sheet.errors,
    duplicateRows: [] as number[],
    draftRows: [] as Array<{ row: number; reason: string }>,
    passagesCreated: saved.created,
    passagesUpdated: saved.updated,
    questions: []
  };
}

/**
 * Bulk import from a spreadsheet export.
 *
 * Rows that fail validation are reported back with their spreadsheet row number
 * and skipped; the valid rows still import. Partial success beats rejecting a
 * fifty-row paste over one bad cell.
 *
 * Rows already in the bank are left out and listed, so the whole sheet can be
 * pasted again once the bad rows are fixed without the good ones going in twice.
 * A row that carries its paper's date, variant and question number is not left
 * out but updated, which is how a sheet is corrected and sent again.
 *
 * With `keepDrafts` a row that is not answerable yet (no options, a key the
 * paper does not publish, a passage not in the bank) is saved as a draft, kept
 * out of tests, and listed in `draftRows` with the reason, instead of being
 * skipped. The Reading texts sheet can be dropped on this same endpoint: it is
 * recognised by its header and imported as passages.
 */
adminRouter.post("/questions/import", requireAdmin, async (request, response, next) => {
  const parsed = z.object({ csv: z.string().min(1), keepDrafts: z.boolean().optional() }).safeParse(request.body);

  if (!parsed.success) {
    return response.status(400).json({ message: "Paste some CSV rows first." });
  }

  try {
    if (looksLikePassageSheet(parsed.data.csv)) {
      return response.json(await importPassageSheet(parsed.data.csv));
    }

    const keepDrafts = parsed.data.keepDrafts === true;
    const imported = importQuestionsFromCsv(parsed.data.csv, { pictureLinks, keepDrafts });

    // The passages the rows carry the text of go in first, so the questions
    // that point at them can be linked; the rest are looked up in the bank.
    const saved = await savePassagesByRef(imported.passages.map(({ externalRef, draft }) => ({ externalRef, draft })));
    const known = new Map(saved.byRef);
    const wanted = imported.rows.flatMap((row) => (row.passageRef !== null && !known.has(row.passageRef) ? [row.passageRef] : []));
    for (const [ref, passage] of await passagesByRef(wanted)) known.set(ref, passage);

    const plan =
      imported.drafts.length > 0
        ? planImport(imported, { bank: await listQuestions(), passages: known, keepDrafts })
        : { items: [], duplicateRows: [] as number[], errors: [] };
    const result = await saveImportedQuestions(
      plan.items.map(({ draft, status, subtopic, externalRef }) => ({ draft, status, subtopic, externalRef }))
    );
    const errors = [...imported.errors, ...plan.errors].sort((a, b) => a.row - b.row);

    response.json({
      importedCount: result.created.length,
      updatedCount: result.updated.length,
      // A sheet whose header is the problem has no row to skip: "skipped 1"
      // beside "there are no question rows" contradicted itself.
      skippedCount: imported.headerProblem ? 0 : errors.length,
      errors,
      duplicateRows: plan.duplicateRows,
      draftRows: plan.items.flatMap((item) => (item.reason === null ? [] : [{ row: item.row, reason: item.reason }])),
      passagesCreated: saved.created,
      passagesUpdated: saved.updated,
      questions: [...result.created, ...result.updated]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Bulk import of reading passages from a Reading texts sheet (ID, title, text),
 * keyed by the sheet's id so sending it again updates the passages. Questions
 * link to them by the same id, from the questions import.
 */
adminRouter.post("/passages/import", requireAdmin, async (request, response, next) => {
  const parsed = z.object({ csv: z.string().min(1) }).safeParse(request.body);

  if (!parsed.success) {
    return response.status(400).json({ message: "Paste some CSV rows first." });
  }

  try {
    if (!looksLikePassageSheet(parsed.data.csv)) {
      return response.status(400).json({
        message: "That does not look like a Reading texts sheet. It needs an id column (ID текста or passage_id) and a text column, and no question column."
      });
    }
    response.json(await importPassageSheet(parsed.data.csv));
  } catch (error) {
    next(error);
  }
});

/**
 * Question diagram upload.
 *
 * With Supabase configured the file lands in the storage bucket and the public
 * URL is stored on the question. Without it, the image is echoed back as a data
 * URL so the flow is still testable locally. The checks are shared with the
 * pictures students put in their own tests (see questionImages).
 */
adminRouter.post("/questions/image", requireAdmin, async (request, response, next) => {
  const parsed = imageUploadSchema.safeParse(request.body);

  if (!parsed.success) {
    // The first problem, in words: "That upload is not valid." told the person
    // nothing, when the schema already says "Only image files are supported."
    return response.status(400).json({
      message: parsed.error.issues[0]?.message ?? "That upload is not valid.",
      issues: parsed.error.flatten()
    });
  }

  try {
    const stored = await storeQuestionImage(parsed.data);
    if ("status" in stored) return response.status(stored.status).json({ message: stored.message });
    response.json({ imageUrl: stored.imageUrl, storageMode });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Reported questions (session of 18 Nov 2026)
// ---------------------------------------------------------------------------

const reportStatusSchema = z.enum(["open", "resolved", "dismissed"]);

/** Reports as the dashboard shows them, with the title of the student-made test each came from. */
async function forDashboard(reports: StoredReport[]): Promise<QuestionReport[]> {
  const tests = await testsById([...new Set(reports.flatMap((report) => (report.studentTestId ? [report.studentTestId] : [])))]);
  return reports.map((report) => {
    const test = report.studentTestId ? tests.get(report.studentTestId) : undefined;
    return {
      id: report.id,
      status: report.status,
      reason: report.reason,
      details: report.details,
      createdAt: report.createdAt,
      closedAt: report.closedAt,
      subjectId: report.subjectId,
      prompt: report.prompt,
      options: report.options,
      correctAnswer: report.correctAnswer,
      imageUrl: report.imageUrl,
      questionId: report.questionId,
      studentTest: test ? { id: test.id, title: test.title, visibility: test.visibility } : null
    };
  });
}

/** The reported questions, open ones by default, newest first. */
adminRouter.get("/reports", requireAdmin, async (request, response, next) => {
  const status = request.query.status === "all" ? "all" : reportStatusSchema.catch("open").parse(request.query.status);
  try {
    response.json({ reports: await forDashboard(await listReports(status)) });
  } catch (error) {
    next(error);
  }
});

/** Closes a report as fixed or as nothing wrong, or opens it again. */
adminRouter.patch("/reports/:id", requireAdmin, async (request, response, next) => {
  const parsed = z.object({ status: reportStatusSchema }).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ message: "Choose open, resolved or dismissed." });

  try {
    const report = await setReportStatus(request.params.id, parsed.data.status);
    if (!report) return response.status(404).json({ code: "gone", message: "That report is no longer there." });
    const [shown] = await forDashboard([report]);
    response.json({ report: shown });
  } catch (error) {
    next(error);
  }
});

/**
 * Takes a reported student-made test off the published list: it goes back to
 * its maker's friends only, and the maker can fix it and publish it again.
 */
adminRouter.post("/reports/:id/unpublish", requireAdmin, async (request, response, next) => {
  if (!supabaseAdmin) {
    return response.status(503).json({ message: "Tests made by students need the API connected to Supabase." });
  }

  try {
    const report = await getReport(request.params.id);
    if (!report) return response.status(404).json({ code: "gone", message: "That report is no longer there." });
    if (!report.studentTestId) {
      return response.status(400).json({ message: "That question is from the bank, not from a test a student made." });
    }

    const test = await setVisibility(report.studentTestId, "friends");
    if (!test) return response.status(404).json({ code: "gone", message: "That test has been deleted by its maker." });
    response.json({ studentTest: { id: test.id, title: test.title, visibility: test.visibility } });
  } catch (error) {
    next(error);
  }
});
