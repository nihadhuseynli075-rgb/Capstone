import type { AiQuestionRequest, BankQuestion, QuestionDraft, QuestionReport, ReportStatus } from "@grade9/shared";
import { safeSessionStorage } from "../lib/safeStorage";
import { AI_REQUEST_TIMEOUT_MS, apiRequest } from "./apiClient";

const TOKEN_KEY = "examPeak.adminToken";

export function getAdminToken(): string | null {
  return safeSessionStorage.getItem(TOKEN_KEY);
}

export function setAdminToken(token: string | null): void {
  if (token) {
    safeSessionStorage.setItem(TOKEN_KEY, token);
  } else {
    safeSessionStorage.removeItem(TOKEN_KEY);
  }
}

export interface LoginResponse {
  token: string;
  storageMode: "supabase" | "memory";
  usingDefaultPassword: boolean;
}

export function adminLogin(password: string): Promise<LoginResponse> {
  return apiRequest<LoginResponse>("/api/admin/login", { method: "POST", body: { password } });
}

/**
 * Ends the session on the API, not only in this tab.
 *
 * Forgetting the token here was all signing out did, and the API went on
 * honouring it for the rest of its twelve hours: anyone who had copied it
 * (from a shared computer's storage, say) could still use the dashboard.
 */
export async function adminLogout(): Promise<void> {
  const token = getAdminToken();
  if (!token) return;
  await apiRequest("/api/admin/logout", { method: "POST", token });
}

export async function fetchQuestions(filters: {
  subject?: string;
  difficulty?: string;
  search?: string;
}): Promise<{
  questions: BankQuestion[];
  /** The whole bank, whatever the filters. Optional so an older API still reads. */
  bank?: { total: number; written: number };
  storageMode: "supabase" | "memory";
  usingDefaultPassword: boolean;
  /** Whether the AI marker is set up. Optional so an older API still reads. */
  writtenMarking?: boolean;
  /** Which service marks written answers. Absent from an older API. */
  markingProvider?: "openai" | "gemini" | null;
  /** The ChatGPT model set up for writing questions, or null without one. Absent from an older API. */
  ai?: { model: string } | null;
}> {
  const params = new URLSearchParams();
  if (filters.subject) params.set("subject", filters.subject);
  if (filters.difficulty) params.set("difficulty", filters.difficulty);
  if (filters.search) params.set("search", filters.search);

  const query = params.toString();

  return apiRequest(`/api/admin/questions${query ? `?${query}` : ""}`, {
    token: getAdminToken() ?? undefined
  });
}

/** Has ChatGPT write questions, which are saved as drafts. `dropped` is how many did not hold together. */
export function writeQuestionsWithAi(
  request: AiQuestionRequest
): Promise<{ questions: BankQuestion[]; dropped: number }> {
  return apiRequest("/api/admin/questions/generate", {
    method: "POST",
    timeoutMs: AI_REQUEST_TIMEOUT_MS,
    body: request,
    token: getAdminToken() ?? undefined
  });
}

/** `id` is made when the form opens and sent with every try, so a lost answer cannot add the question twice. */
export function createQuestion(draft: QuestionDraft, id?: string): Promise<{ question: BankQuestion }> {
  return apiRequest("/api/admin/questions", {
    method: "POST",
    body: { ...draft, id },
    token: getAdminToken() ?? undefined
  });
}

/**
 * `updatedAt` is the version the edit began from: the API answers 409 when
 * somebody has saved it since. `noPicture` says that a question waiting for
 * its picture needs none, so it can go into tests.
 */
export function updateQuestion(
  id: string,
  draft: QuestionDraft,
  { updatedAt, noPicture = false }: { updatedAt: string; noPicture?: boolean }
): Promise<{ question: BankQuestion }> {
  return apiRequest(`/api/admin/questions/${id}`, {
    method: "PUT",
    body: { ...draft, updatedAt, ...(noPicture ? { noPicture } : {}) },
    token: getAdminToken() ?? undefined
  });
}

export function deleteQuestion(id: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/admin/questions/${id}`, {
    method: "DELETE",
    token: getAdminToken() ?? undefined
  });
}

export interface ImportResponse {
  /** Questions added to the bank (drafts included). */
  importedCount: number;
  /** Questions already in the bank under the same sheet key, updated rather than added again. */
  updatedCount?: number;
  /** Questions already in the bank that the sheet says nothing new about. */
  unchangedCount?: number;
  skippedCount: number;
  errors: Array<{ row: number; message: string }>;
  /** Rows left out because the question is already in the bank (or earlier in the paste). */
  duplicateRows?: number[];
  /** Rows saved as drafts, kept out of tests, with what is still missing. Only with keepDrafts. */
  draftRows?: Array<{ row: number; reason: string }>;
  /** Rows that still are the template's examples, left out. */
  exampleRows?: number[];
  /** Remarks on rows that were read as they should be: no usable key, a saved answer that was kept. */
  notes?: Array<{ row: number; message: string }>;
  /** True when nothing was saved and this only says what would be. */
  preview?: boolean;
  /** Stands for exactly what would be, or was, saved: sent back as `seen` when going ahead. */
  planned?: string;
  /** Every value in the bank the sheet replaces, by question or passage. */
  changes?: Array<{ row: number; what: string; fields: Array<{ field: string; from: string; to: string }> }>;
  /** Reading passages created or updated, from the questions' passage columns or a Reading texts sheet. */
  passagesCreated?: number;
  passagesUpdated?: number;
  questions: BankQuestion[];
}

/**
 * `keepDrafts` saves a row that is not answerable yet (no options, a key the
 * paper does not publish, a passage not in the bank) as a draft instead of
 * skipping it. A Reading texts sheet sent here is imported as passages.
 * `preview` saves nothing and answers with what the import would do. With `seen`
 * (the `planned` of that answer) the answer is a preview again when the bank has
 * changed since, and nothing is saved.
 */
export function importQuestions(csv: string, options: { keepDrafts?: boolean; preview?: boolean; seen?: string } = {}): Promise<ImportResponse> {
  return apiRequest("/api/admin/questions/import", {
    method: "POST",
    body: { csv, ...options },
    token: getAdminToken() ?? undefined
  });
}

/** Sends a Reading texts sheet (ID, title, text) to be saved as passages. */
export function importPassages(csv: string): Promise<ImportResponse> {
  return apiRequest("/api/admin/passages/import", {
    method: "POST",
    body: { csv },
    token: getAdminToken() ?? undefined
  });
}

/** Reads a picked file as base64 for the upload endpoint. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      // Strip the "data:image/png;base64," prefix; the API wants raw base64.
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}

export async function uploadQuestionImage(file: File): Promise<string> {
  const dataBase64 = await fileToBase64(file);

  const data = await apiRequest<{ imageUrl: string }>("/api/admin/questions/image", {
    method: "POST",
    body: { fileName: file.name, contentType: file.type, dataBase64 },
    token: getAdminToken() ?? undefined
  });

  return data.imageUrl;
}

// ---------------------------------------------------------------------------
// Reported questions (session of 18 Nov 2026)
// ---------------------------------------------------------------------------

export function fetchReports(status: ReportStatus | "all"): Promise<{ reports: QuestionReport[] }> {
  return apiRequest(`/api/admin/reports?status=${status}`, { token: getAdminToken() ?? undefined });
}

export function setReportStatus(id: string, status: ReportStatus): Promise<{ report: QuestionReport }> {
  return apiRequest(`/api/admin/reports/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: { status },
    token: getAdminToken() ?? undefined
  });
}

/**
 * Changes the student-made test a report came from: "unpublish" takes it back
 * to its maker's friends only and marks it, "allow-public" clears the mark.
 */
export function changeReportedTest(
  id: string,
  change: "unpublish" | "allow-public"
): Promise<{ studentTest: NonNullable<QuestionReport["studentTest"]> }> {
  return apiRequest(`/api/admin/reports/${encodeURIComponent(id)}/${change}`, {
    method: "POST",
    token: getAdminToken() ?? undefined
  });
}

/** The answer to a live AI marking check (POST /api/admin/marking-check). */
export interface MarkingCheckResult {
  provider: "openai" | "gemini" | null;
  model: string | null;
  ok: boolean;
  score: number | null;
  feedback: string | null;
  reason: string | null;
  ms: number;
}

/** Has the API mark a made-up answer with its own key, to prove written marking works. */
export function runMarkingCheck(): Promise<MarkingCheckResult> {
  return apiRequest("/api/admin/marking-check", {
    method: "POST",
    token: getAdminToken() ?? undefined,
    timeoutMs: AI_REQUEST_TIMEOUT_MS
  });
}
