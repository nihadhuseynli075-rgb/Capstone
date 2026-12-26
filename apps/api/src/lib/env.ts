import { fileURLToPath } from "node:url";
import path from "node:path";
import dotenv from "dotenv";
import { unfinishedTestDays } from "../services/unfinishedTests";

// The API runs with its own folder as the working directory, but .env lives at
// the repository root next to .env.example. Point dotenv there explicitly, then
// allow an apps/api/.env to override it for anything machine-specific.
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../../.env") });
dotenv.config();

function optional(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

/** A whole number above zero, or undefined for anything else. */
function positiveInteger(value: string | undefined): number | undefined {
  return value !== undefined && /^[1-9]\d{0,6}$/.test(value) ? Number(value) : undefined;
}

const isProduction = process.env.NODE_ENV === "production";

/**
 * The admin password when none is set.
 *
 * It is written here and in `.env.example`, so it is a convenience for getting
 * started rather than a secret, and the dashboard refuses it in production.
 */
const DEV_ADMIN_PASSWORD = "capstone123";

export const env = {
  port: Number(process.env.API_PORT ?? 4000),
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:5173",
  isProduction,
  /**
   * Whether any localhost port may call the API, rather than WEB_ORIGIN alone.
   *
   * Vite falls back to 5174 and upwards when 5173 is taken, which otherwise
   * leaves the browser blocked by CORS with no obvious cause. Off in
   * production, where the real origin is the only one that should work.
   */
  allowAnyLocalhostOrigin: !isProduction,
  supabaseUrl: optional("SUPABASE_URL"),
  /**
   * The project's secret key (Supabase -> Project settings -> API keys), which
   * lets the API past row level security. Never the publishable key: that one
   * is public, so the question bank refuses it on purpose. Older projects call
   * it the service role key, and that name still works.
   */
  supabaseServiceRoleKey: optional("SUPABASE_SECRET_KEY") ?? optional("SUPABASE_SERVICE_ROLE_KEY"),
  /**
   * Shared password for the admin dashboard.
   *
   * This is a small internal tool for the two of us entering questions, so a
   * single shared password is enough for now. It falls back to a dev default so
   * the app runs out of the box, and the server says so loudly at startup.
   *
   * Read through `optional`, which treats blank as unset. `.env.example` says
   * to leave `ADMIN_PASSWORD=` empty in development, and dotenv reads that as
   * an empty string: taken literally it became the password itself, so an
   * empty box opened the dashboard for anyone who found it.
   */
  adminPassword: optional("ADMIN_PASSWORD") ?? DEV_ADMIN_PASSWORD,
  adminPasswordIsDefault: optional("ADMIN_PASSWORD") === undefined,
  questionImageBucket: process.env.SUPABASE_IMAGE_BUCKET ?? "question-images",
  /** Profile photos, one folder per account. Created by migration 0007. */
  avatarBucket: process.env.SUPABASE_AVATAR_BUCKET ?? "avatars",
  /**
   * Key for the AI marker that marks written (open-ended) answers.
   *
   * Without it written questions are simply never put in a test, so nobody
   * sits a question that cannot be marked.
   */
  geminiApiKey: optional("GEMINI_API_KEY"),
  /** Where the Gemini API lives. Only changed by the smoke test, to point at a stand-in. */
  geminiBaseUrl: optional("GEMINI_BASE_URL") ?? "https://generativelanguage.googleapis.com",
  /**
   * Which Gemini model, when not the default in services/gemini.ts. Set on
   * the host, it swaps a model Google has retired or is overloading without a
   * new release.
   */
  geminiModel: optional("GEMINI_MODEL"),
  /**
   * Key for ChatGPT (OpenAI), which explains mistakes, writes draft questions
   * and, when set, marks written answers in place of Gemini.
   *
   * Without it those two are simply not offered.
   */
  openaiApiKey: optional("OPENAI_API_KEY"),
  /**
   * Which OpenAI model. The default was the cheapest current one that reads
   * pictures and gives structured output when this was written (25 Nov 2026).
   */
  openaiModel: optional("OPENAI_MODEL") ?? "gpt-6-luna",
  /** Where the OpenAI API lives. Only changed by the smoke test, to point at a stand-in. */
  openaiBaseUrl: optional("OPENAI_BASE_URL") ?? "https://api.openai.com",
  /**
   * The most explanations asked for in a day, by everyone together: the
   * ceiling on what students can spend. Only a whole number above zero counts.
   */
  aiDailyExplanations: positiveInteger(optional("AI_DAILY_EXPLANATIONS")) ?? 300,
  /**
   * The most written answers sent to the AI marker in a day, for everyone
   * together, counted in memory from when the API started. A thousand is more
   * than thirty students at their full hourly allowance, so a normal day does
   * not meet it.
   * Only a whole number above zero counts.
   */
  aiDailyMarking: positiveInteger(optional("AI_DAILY_MARKING")) ?? 1000,
  /**
   * Questions one student may have explained in a day (meeting with Nihad,
   * 29 Nov 2026: kept to one for now so the free AI allowance lasts). The
   * follow-ups on a question already explained do not count again; they are
   * capped per question by explainLimits.maxTurns.
   */
  aiStudentDailyExplanations: positiveInteger(optional("AI_STUDENT_DAILY_EXPLANATIONS")) ?? 1,
  /**
   * How many proxies sit in front of the API, for Express's "trust proxy".
   *
   * The test generator's limit and the admin login limiter count requests per
   * address. Behind a host's proxy every request arrives from the proxy, so
   * without this every student would share one allowance. It stays 0 unless
   * set, because trusting a proxy that is not there lets anyone choose their
   * own address by sending X-Forwarded-For. The right number is read from the
   * log rather than guessed (see logProxyChain).
   */
  trustProxyHops: Math.max(0, Math.trunc(Number(optional("TRUST_PROXY") ?? 0)) || 0),
  /** Whether /health?proxy=<word> writes the proxies' addresses to the log (see services/proxyChain). Only while TRUST_PROXY is being found out. */
  logProxyChain: optional("LOG_PROXY_CHAIN") === "1",
  /** Days after which a test that was started and never handed in is deleted. 0 is never. */
  unfinishedTestDays: unfinishedTestDays(optional("UNFINISHED_TEST_DAYS"))
};

export const writtenMarkingEnabled = Boolean(env.openaiApiKey || env.geminiApiKey);

/**
 * Whether an AI service is set up for explaining mistakes and writing
 * questions: ChatGPT, or Gemini without it (see services/aiClient).
 */
export const aiEnabled = Boolean(env.openaiApiKey || env.geminiApiKey);

export const supabaseConfigured = Boolean(env.supabaseUrl && env.supabaseServiceRoleKey);

/** Which storage the API is actually using, so nothing has to guess. */
export type StorageMode = "supabase" | "memory";

export const storageMode: StorageMode = supabaseConfigured ? "supabase" : "memory";
