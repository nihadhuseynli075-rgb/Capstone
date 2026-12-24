import { env } from "../lib/env";
import { parseModelJson } from "./aiJson";

/**
 * The one place the API talks to OpenAI (ChatGPT), chosen with Nihad on
 * 25 Nov 2026. Explaining a mistake, writing new questions and, when its key
 * is set, marking written answers all go through here.
 *
 * Every request asks for structured output, so a reply either fits the schema
 * it was asked for or is refused here, and asks OpenAI not to keep it
 * (`store: false`). Nothing that says who the student is is ever sent: no
 * name, email, account id or guest key.
 */

/** Why a request came to nothing, told apart so the routes can say the right thing. */
export class OpenAiError extends Error {
  constructor(
    readonly kind: "http" | "unreachable" | "refused" | "incomplete" | "unreadable",
    message: string,
    /** The HTTP status, for `http`. */
    readonly status: number | null = null
  ) {
    super(message);
  }
}

export type OpenAiPart = { type: "input_text"; text: string } | { type: "input_image"; image_url: string };

export interface JsonRequest {
  /** Fixed instructions. Nothing a student or a question says goes in here, only in `parts`. */
  instructions: string;
  parts: OpenAiPart[];
  /** A name for the schema, letters and underscores. */
  name: string;
  /** JSON Schema in OpenAI's strict form: every property required, none additional. */
  schema: Record<string, unknown>;
  maxOutputTokens: number;
  timeoutMs?: number;
  /**
   * How hard the model thinks, where the service lets it be told: "low" for
   * a task that needs speed more than depth (an explanation of a question
   * whose answer is given, a moderation check). Absent is the model's own
   * default. Gemini reads it; ChatGPT ignores it.
   */
  thinking?: "low";
}

export interface JsonReply {
  value: unknown;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface OpenAiClient {
  askForJson(request: JsonRequest): Promise<JsonReply>;
  /** Whether OpenAI's moderation (free, and built for this) flags the text as harmful. */
  isFlagged(text: string): Promise<boolean>;
}

interface ResponsesReply {
  status?: string;
  model?: string;
  incomplete_details?: { reason?: string } | null;
  output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string; refusal?: string }> }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

const DEFAULT_TIMEOUT_MS = 60_000;
const RETRIES = 1;

export interface OpenAiSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  /** Between tries. Only a test sets it. */
  retryDelayMs?: number;
}

export function createOpenAiClient({ apiKey, baseUrl, model, retryDelayMs = 800 }: OpenAiSettings): OpenAiClient {
  const root = baseUrl.replace(/\/$/, "");

  /** One POST, tried again once for a 429, a server error or a dropped connection. */
  async function post(path: string, body: unknown, timeoutMs: number): Promise<unknown> {
    for (let attempt = 0; ; attempt += 1) {
      let failure: OpenAiError;
      try {
        const response = await fetch(`${root}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (response.ok) return await response.json();

        const text = (await response.text()).slice(0, 500);
        failure = new OpenAiError("http", text, response.status);
        // An account with no credit left answers 429 as well, and asking
        // again cannot help that.
        const retryable =
          (response.status === 429 && !text.includes("insufficient_quota")) || response.status >= 500;
        if (!retryable || attempt >= RETRIES) throw failure;
      } catch (error) {
        if (error instanceof OpenAiError) throw error;
        failure = new OpenAiError("unreachable", error instanceof Error ? error.message : String(error));
        // A timeout has already cost the student the whole wait once.
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        if (timedOut || attempt >= RETRIES) throw failure;
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * 2 ** attempt));
    }
  }

  return {
    async askForJson(request) {
      const reply = (await post(
        "/v1/responses",
        {
          model,
          instructions: request.instructions,
          input: [{ role: "user", content: request.parts }],
          text: { format: { type: "json_schema", name: request.name, schema: request.schema, strict: true } },
          max_output_tokens: request.maxOutputTokens,
          store: false
        },
        request.timeoutMs ?? DEFAULT_TIMEOUT_MS
      )) as ResponsesReply;

      const content = (reply.output ?? []).flatMap((item) => (item.type === "message" ? (item.content ?? []) : []));
      if (content.some((part) => part.type === "refusal") || reply.incomplete_details?.reason === "content_filter") {
        throw new OpenAiError("refused", "The model declined.");
      }
      if (reply.status !== "completed") {
        throw new OpenAiError("incomplete", `The reply ended as ${reply.status ?? "unknown"} (${reply.incomplete_details?.reason ?? "no reason"}).`);
      }

      const text = content
        .filter((part) => part.type === "output_text" && typeof part.text === "string")
        .map((part) => part.text)
        .join("");
      // Mended as Gemini's is: "\frac" written with one backslash parses as a
      // form feed and "rac" (see aiJson.ts).
      const value = parseModelJson(text);
      if (value === undefined) throw new OpenAiError("unreadable", "The reply was not the JSON asked for.");
      return {
        value,
        model: reply.model ?? model,
        inputTokens: reply.usage?.input_tokens ?? 0,
        outputTokens: reply.usage?.output_tokens ?? 0
      };
    },

    async isFlagged(text) {
      const reply = (await post(
        "/v1/moderations",
        { model: "omni-moderation-latest", input: text },
        DEFAULT_TIMEOUT_MS
      )) as { results?: Array<{ flagged?: boolean }> };
      const flagged = reply.results?.[0]?.flagged;
      if (typeof flagged !== "boolean") throw new OpenAiError("unreadable", "The moderation reply could not be read.");
      return flagged;
    }
  };
}

let defaultClient: OpenAiClient | null = null;

/** The client for the key in .env, or null when there is none and ChatGPT is off. */
export function openAiFromEnv(): OpenAiClient | null {
  if (!env.openaiApiKey) return null;
  defaultClient ??= createOpenAiClient({
    apiKey: env.openaiApiKey,
    baseUrl: env.openaiBaseUrl,
    model: env.openaiModel
  });
  return defaultClient;
}

/** An object schema in the strict form OpenAI asks for: every property required, and no others. */
export function strictObject(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

/**
 * Text for between a prompt's own tags. A question or an answer that contains
 * the closing tag would otherwise end its block early, and what follows it
 * would read as ours.
 */
export function fenced(tag: string, text: string): string {
  const safe = text.replace(new RegExp(`<\\s*(/?)\\s*${tag}\\b[^>]*>`, "gi"), "‹$1" + tag + "›");
  return `<${tag}>\n${safe}\n</${tag}>`;
}
