const API_BASE_URL = import.meta.env.API_BASE_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  readonly status: number;
  readonly issues: unknown;
  /**
   * What kind of failure this is, where the status alone is not enough.
   *
   * Three different 409s come back from submitting a test - already marked,
   * still being marked, and (from an older API) out of time - and each wants something different
   * from the browser. The message is written for a person to read, so it is
   * the wrong thing to branch on.
   */
  readonly code: string | null;

  constructor(message: string, status: number, issues?: unknown, code?: string | null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.issues = issues;
    this.code = code ?? null;
  }
}

/**
 * Who is told when the API answers "age-required": the auth provider, which
 * shows the year-of-birth step. Each is given the id of the account whose
 * request was refused (tokenSubject), or null when that cannot be read.
 */
const ageRequiredListeners = new Set<(userId: string | null) => void>();

/** Calls `listener` whenever the API answers "age-required"; returns the unsubscribe. */
export function onAgeRequired(listener: (userId: string | null) => void): () => void {
  ageRequiredListeners.add(listener);
  return () => {
    ageRequiredListeners.delete(listener);
  };
}

/**
 * The account an access token was issued to (its `sub`), or null when it is
 * not a token that can be read. Only used to say whose request was refused:
 * the API checks every token itself. Only `sub`, a uuid, is read, so decoding
 * the payload as plain bytes is enough.
 */
function tokenSubject(token: string | undefined): string | null {
  const payload = token?.split(".")[1];
  if (!payload) return null;

  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    const subject = typeof claims === "object" && claims !== null ? (claims as { sub?: unknown }).sub : null;
    return typeof subject === "string" ? subject : null;
  } catch {
    return null;
  }
}

/**
 * How long a request may go without an answer. A server that takes a request
 * and never answers left the page on "Marking..." or "Loading..." for good.
 * Waking the server up can take a minute, so the ordinary limit is longer
 * than that; whatever waits for the AI (marking, explaining, writing
 * questions) may take several.
 */
const REQUEST_TIMEOUT_MS = 90_000;
export const AI_REQUEST_TIMEOUT_MS = 5 * 60_000;

/**
 * Single place the browser talks to the API.
 *
 * Server error messages are written to be shown to a person, so they are read
 * off the response body and surfaced as-is rather than replaced with a generic
 * "something went wrong".
 */
export async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string; timeoutMs?: number } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  // Student requests get their account's token from testsApi, admin requests
  // their session token from adminApi. Nothing else needs one.
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  let response: Response;
  let text: string;

  // Over the body too: it can stop half way as well.
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);

  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: waiting.signal
    });
    text = await response.text();
  } catch {
    // The hint about starting the API is for a developer, so it goes to the
    // console. Students saw it on the page, in English beside a translated
    // "Try again". Pages word this failure by its status (see errorText).
    console.error(`[api] Could not reach the API at ${API_BASE_URL}. Is it running? Start it with "npm run dev".`);
    throw new ApiError("Could not reach the server. Check your internet connection and try again.", 0);
  } finally {
    clearTimeout(timer);
  }

  // Anything sitting in front of the API - a proxy, a tunnel, a host's own
  // error page - can answer with HTML. Parsing that throws a SyntaxError which
  // escapes the ApiError wrapper entirely, so the student is shown
  // "Unexpected token '<'" instead of something they can act on.
  let payload: Record<string, unknown> = {};

  if (text.length > 0) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ApiError(
        response.ok
          ? "The API replied with something this app could not read."
          : `Request failed (${response.status}).`,
        response.status
      );
    }
  }

  if (!response.ok) {
    // Any request can be the one that finds a new account still has to give
    // its year (the API's "age-required"), including after asking where it
    // stands has failed for a while. The auth provider listens, and shows the
    // year-of-birth step to that account.
    if (response.status === 403 && payload.code === "age-required") {
      const refusedFor = tokenSubject(options.token);
      for (const listener of ageRequiredListeners) listener(refusedFor);
    }

    throw new ApiError(
      typeof payload.message === "string" ? payload.message : `Request failed (${response.status}).`,
      response.status,
      payload.issues,
      typeof payload.code === "string" ? payload.code : null
    );
  }

  return payload as T;
}

export { API_BASE_URL };
