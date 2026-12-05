import { env } from "../lib/env";
import { createGeminiClient, GEMINI_MODEL } from "./gemini";
import { openAiFromEnv, type OpenAiClient } from "./openai";

/**
 * The AI service every feature uses: explaining mistakes, writing questions
 * and marking written answers. ChatGPT when OPENAI_API_KEY is set, otherwise
 * Gemini when GEMINI_API_KEY is (29 Nov 2026: Nihad chose Gemini for its
 * price), otherwise none and those features are off.
 */
export type AiProvider = "openai" | "gemini";

export function aiProvider(): AiProvider | null {
  if (env.openaiApiKey) return "openai";
  if (env.geminiApiKey) return "gemini";
  return null;
}

/** The model the chosen service is asked for, for the admin dashboard. */
export function aiModel(): string | null {
  const provider = aiProvider();
  return provider === "openai" ? env.openaiModel : provider === "gemini" ? (env.geminiModel ?? GEMINI_MODEL) : null;
}

let geminiClient: OpenAiClient | null = null;

/** The client for the key in .env, or null when no AI service is set up. */
export function aiClientFromEnv(): OpenAiClient | null {
  const openai = openAiFromEnv();
  if (openai) return openai;
  if (!env.geminiApiKey) return null;
  geminiClient ??= createGeminiClient({
    apiKey: env.geminiApiKey,
    baseUrl: env.geminiBaseUrl,
    model: env.geminiModel ?? GEMINI_MODEL
  });
  return geminiClient;
}
