import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.SUPABASE_URL;
const supabaseKey = import.meta.env.SUPABASE_PUBLISHABLE_KEY;

/**
 * Browser Supabase client, used for authentication only.
 *
 * The publishable key is safe to ship: row level security decides what it can reach,
 * and the question bank has no anon policy at all. Everything to do with
 * questions, marking and results still goes through the API, which holds the
 * secret key. This client exists so sign-in does not have to be
 * reinvented.
 *
 * Null when credentials are absent, which is what keeps the app runnable before
 * the Supabase project is connected. Callers check `isSupabaseConfigured`
 * rather than assuming a client exists.
 */
export const supabase =
  supabaseUrl && supabaseKey
    ? createClient(supabaseUrl, supabaseKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          /**
           * Sign-ins come back as a one-time code, not as the tokens themselves.
           *
           * The default, "implicit", returns from Google to
           * "#access_token=...&refresh_token=...", and the library clears that
           * by setting the hash, which leaves the old address in the browser's
           * history. On a shared school computer the next person could read a
           * refresh token out of it and sign in as whoever used it last.
           *
           * With pkce the address carries "?code=" instead, worth nothing
           * without the verifier kept in this browser, and used once. The
           * library swaps it for the session and takes the code out of the
           * address with replaceState, so nothing is left behind.
           */
          flowType: "pkce"
        }
      })
    : null;

export const isSupabaseConfigured = supabase !== null;

/** Where supabase-js keeps the sign-in, or null without a client. */
function signInKey(): string | null {
  const key = supabase ? (supabase.auth as unknown as { storageKey?: unknown }).storageKey : null;
  return typeof key === "string" ? key : null;
}

/**
 * Whether this browser still holds a sign-in. supabase-js reports "no session"
 * both to someone signed out and when an old sign-in could not be renewed
 * because the service was out of reach; only in the second case is it still
 * stored.
 */
export function hasStoredSignIn(): boolean {
  const key = signInKey();
  try {
    return key !== null && window.localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

/**
 * Removes the stored sign-in from this browser, for a sign-out that
 * supabase-js could not finish: it keeps the sign-in when it cannot renew it
 * first. Other tabs are told, as they are of any sign-out.
 */
export function forgetStoredSignIn(): void {
  const key = signInKey();
  if (key === null) return;

  try {
    window.localStorage.removeItem(key);
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: "SIGNED_OUT", session: null });
    channel.close();
  } catch {
    // No store, or no way to tell the other tabs: they find out on their next request.
  }
}
