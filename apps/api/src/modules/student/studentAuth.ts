import type { Request } from "express";
import { isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { bearerToken } from "../../lib/bearerToken";
import { isUuid } from "../../lib/ids";
import { PublicError } from "../../lib/publicError";
import { supabaseAdmin } from "../../lib/supabaseAdmin";
import { accountIdFor } from "../../repositories/profileRepository";
import { AgeRequiredError, ageFromAppMetadata, ageStatusOf, type RecordedAge } from "./accountAge";

/** A signed-in student, as their access token describes them. */
export interface SignedInAccount {
  id: string;
  /** Empty only for an account made without one, which this app never does. */
  email: string;
  /**
   * How the account was first made: "email" or "google". Supabase sets this
   * itself, so unlike `metadata` it can be trusted.
   */
  provider: string | null;
  /** Every way into the account Supabase lists in its app_metadata: "email", "google", or both. */
  providers: string[];
  /**
   * The account's own name and photo, as its token carries them.
   *
   * Written by the sign-up request, and by every Google sign-in after it, and
   * changeable by the account holder at any time through Supabase. So it is
   * input: checked before it is used, never trusted as a fact.
   */
  metadata: Record<string, unknown>;
  /**
   * The year of birth the account has given, from its app_metadata, which
   * only the API writes (see accountAge). Null until it has given one, and in
   * a token issued before it did.
   */
  age: RecordedAge | null;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The provider list Supabase keeps in app_metadata, which only it and the secret key write. */
function providersOf(appMetadata: unknown): string[] {
  const providers = (appMetadata as Record<string, unknown> | null | undefined)?.providers;
  return Array.isArray(providers) ? providers.filter((item): item is string => typeof item === "string") : [];
}

/**
 * Whether a token can be read at all: three parts of base64url, the first two
 * of them JSON objects in UTF-8, as every token Supabase issues is. It says
 * nothing about whether the token is genuine; getClaims decides that.
 */
export function isReadableToken(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part))) return false;

  try {
    return parts.slice(0, 2).every((part) => {
      const decoded: unknown = JSON.parse(utf8.decode(Buffer.from(part, "base64url")));
      return typeof decoded === "object" && decoded !== null && !Array.isArray(decoded);
    });
  } catch {
    return false;
  }
}

/**
 * The account a token says it was issued to (its `sub`), unchecked, or null
 * when it cannot be read. Only for refusing: it says nothing about whether
 * the token is genuine.
 */
function tokenSubject(token: string): string | null {
  try {
    const claims: unknown = JSON.parse(utf8.decode(Buffer.from(token.split(".")[1] ?? "", "base64url")));
    const subject = typeof claims === "object" && claims !== null ? (claims as Record<string, unknown>).sub : null;
    return typeof subject === "string" && subject.length > 0 ? subject : null;
  } catch {
    return null;
  }
}

/** The algorithm a token's header names, for the log: the sender wrote it, so it is quoted and kept short. */
function headerAlgorithm(token: string): string {
  try {
    const header: unknown = JSON.parse(utf8.decode(Buffer.from(token.split(".")[0] ?? "", "base64url")));
    const alg = typeof header === "object" && header !== null ? (header as Record<string, unknown>).alg : undefined;
    return typeof alg === "string" ? JSON.stringify(alg.slice(0, 20)) : "none";
  } catch {
    return "none";
  }
}

/**
 * The account a request's access token belongs to, if it is a live one.
 *
 * getClaims checks the signature here, against the project's published keys,
 * when the project signs tokens with asymmetric keys, and only asks the auth
 * server when it still uses a shared secret. getUser asked the auth server on
 * every request, before any of the request's own work began.
 */
export async function signedInAccount(request: Request): Promise<SignedInAccount | null> {
  if (!supabaseAdmin) return null;

  const token = bearerToken(request);
  if (!token) return null;

  return accountFromToken(supabaseAdmin.auth, token);
}

/**
 * The account `token` belongs to, as `auth` checks it. Apart from
 * signedInAccount so the checks can be run against a stand-in auth server.
 */
export async function accountFromToken(auth: SupabaseClient["auth"], token: string): Promise<SignedInAccount | null> {
  let checked: Awaited<ReturnType<SupabaseClient["auth"]["getClaims"]>>;

  try {
    checked = await auth.getClaims(token);
  } catch (thrown) {
    // getClaims returns what is wrong with a token as `error`, below, but
    // throws over one it cannot check at all: parts that are not UTF-8 JSON
    // ("abc.def.ghi"), or a header naming an algorithm the project's key is
    // not for (EdDSA or PS256, or RS256 against an elliptic-curve key). The
    // header is whatever the sender wrote, so neither is a token anyone
    // issued, and both mean signed out, as an expired token does. Answered as
    // a 500, each one left a stack trace in the log, and the second kind can
    // be made by anyone from the project's published key id.
    //
    // A failed request to the auth server is passed on, should a later
    // version throw one; today it comes back as `error`, below. A genuine
    // token this version of the library cannot check, one signed with an
    // algorithm newer than it say, would also read as signed out and ask every
    // student to sign in again. So a token that does decode is noted in the
    // log with the algorithm it names, where that would show at once.
    if (isAuthRetryableFetchError(thrown)) throw thrown;
    if (isReadableToken(token)) {
      const reason = (thrown instanceof Error ? thrown.message : String(thrown)).replace(/\s+/g, " ").slice(0, 120);
      console.warn(`[auth] A sign-in token naming algorithm ${headerAlgorithm(token)} could not be checked, so it was treated as signed out: ${reason}`);
    }
    return null;
  }

  const { data, error } = checked;

  if (error) {
    // A bad, expired or signed-out token simply means not signed in. The auth
    // server being down or unreachable is not that: answering "sign in again"
    // would send a student who is signed in round in a loop, so it is reported
    // as the failure it is.
    if (isAuthRetryableFetchError(error)) {
      throw new PublicError("Could not check your sign-in just now. Try again in a moment.", error.message);
    }
    return null;
  }

  const claims = data?.claims;
  if (!claims || typeof claims.sub !== "string" || claims.sub.length === 0) return null;

  return {
    id: claims.sub,
    email: typeof claims.email === "string" ? claims.email : "",
    provider: typeof claims.app_metadata?.provider === "string" ? claims.app_metadata.provider : null,
    providers: providersOf(claims.app_metadata),
    metadata: claims.user_metadata ?? {},
    age: ageFromAppMetadata(claims.app_metadata)
  };
}

/**
 * The account behind the request's token, as the auth server sees it right
 * now. Null when the session has ended.
 *
 * `signedInAccount` checks the token's signature, which a project signing with
 * asymmetric keys does without asking anyone: a token from a session that has
 * since been signed out still passes, until it expires about an hour later.
 * This asks the auth server, which knows. It costs a round trip, so it is for
 * the few things that cannot be undone rather than for every request.
 *
 * Asking the server also gives the account's current email. The one inside a
 * token is only as new as the token, so after a student changes their address
 * it keeps naming the old one for up to an hour.
 */
export async function liveAccount(request: Request): Promise<SignedInAccount | null> {
  if (!supabaseAdmin) return null;

  const token = bearerToken(request);
  if (!token) return null;

  const { data, error } = await supabaseAdmin.auth.getUser(token);

  if (error) {
    // As above: unreachable is not the same as signed out.
    if (isAuthRetryableFetchError(error)) {
      throw new PublicError("Could not check your sign-in just now. Try again in a moment.", error.message);
    }
    return null;
  }

  const user = data.user;
  if (!user) return null;

  return {
    id: user.id,
    email: user.email ?? "",
    provider: typeof user.app_metadata?.provider === "string" ? user.app_metadata.provider : null,
    providers: providersOf(user.app_metadata),
    metadata: user.user_metadata ?? {},
    age: ageFromAppMetadata(user.app_metadata)
  };
}

/**
 * Whether a refused request's token is a genuine one whose account has been
 * deleted, as the auth server says: it checks the signature first, and only
 * then finds nobody behind it. Asked for the wording of a refusal alone, so a
 * server that cannot answer is simply "not known".
 */
export async function isTokenOfDeletedAccount(request: Request): Promise<boolean> {
  const token = bearerToken(request);
  if (!supabaseAdmin || !token || !isReadableToken(token)) return false;

  const { error } = await supabaseAdmin.auth.getUser(token);
  return error?.code === "user_not_found";
}

/**
 * Keys already shown to be nobody's account, so the auth server is asked
 * about each at most once per process. A random guest key never turns into an
 * account id later, so a verdict here cannot go stale. Capped so a stream of
 * made-up keys cannot grow it without end.
 */
const knownGuestKeys = new Set<string>();
const KNOWN_GUEST_KEYS_MAX = 10_000;

/**
 * Whether an account exists with this id, asked of the auth server itself.
 *
 * Throws when the auth server cannot answer, as accountIdFor does when the
 * profiles lookup fails: guessing "guest" would hand out an account's tests.
 */
async function isAuthUser(studentKey: string): Promise<boolean> {
  if (!supabaseAdmin || !isUuid(studentKey)) return false;

  const { data, error } = await supabaseAdmin.auth.admin.getUserById(studentKey);
  if (error) {
    if (error.status === 404) return false;
    throw new Error(`Failed to verify student account: ${error.message}`);
  }
  return Boolean(data.user);
}

/**
 * Whether a key is a guest's: one no account owns.
 *
 * A profile row is the quick answer, but not a complete one: an account that
 * signed up before the profile trigger existed has none until it opens its
 * profile page (see ensureProfile). Its id then passed as a guest key, so
 * anyone who knew it could read that account's history with no token and claim
 * it onto their own account. A uuid with no profile is checked against the
 * auth server before it is treated as a guest's.
 */
async function isGuestKey(studentKey: string): Promise<boolean> {
  if (knownGuestKeys.has(studentKey)) return true;
  if ((await accountIdFor(studentKey)) !== null) return false;
  if (await isAuthUser(studentKey)) return false;

  if (knownGuestKeys.size >= KNOWN_GUEST_KEYS_MAX) knownGuestKeys.clear();
  knownGuestKeys.add(studentKey);
  return true;
}

/**
 * Guests use their random browser key as a credential. Account ids are not
 * credentials, so once a key belongs to a profile it must be backed by that
 * account's Supabase access token.
 *
 * A key sent with its own account's sign-in, when that sign-in is no longer
 * good, is refused as well (see signedInAs). After an account is deleted, its
 * own id has no profile and the auth server no longer knows it, so the tab
 * still open on it passed that id as a guest key below, and tests generated or
 * handed in with it were kept under an id nobody owns. Any other key sent with
 * a token that is no sign-in is still taken for a guest's, as before.
 *
 * `writing` is for the routes that put tests under the key: generating a test
 * and handing one in. There an account's own sign-in is also checked against
 * the account still being there (accountStillThere). Where tokens are checked
 * by their signature alone, a deleted account's token can still read as
 * exempt or confirmed until it expires (see "missing" in accountAge).
 */
export async function canUseStudentKey(
  request: Request,
  studentKey: string,
  options: { writing?: boolean } = {}
): Promise<boolean> {
  const standing = await signedInAs(request, studentKey, options.writing === true);
  if (standing === "stale") return false;
  return standing === "yes" || isGuestKey(studentKey);
}

/**
 * Whether the account with this id still exists, as cheaply as that can be
 * told. Its profile row goes with it (the row refers to the account, and the
 * link cascades), so a profile answers without asking anyone. Only an id with
 * none, as for an account made before the profile trigger, is asked of the
 * auth server, and so is any id when the profiles lookup fails: generating a
 * test has always gone ahead without that lookup (the paper is then kept
 * under the account's id without the link), and should not start failing on
 * it here.
 */
async function accountStillThere(id: string): Promise<boolean> {
  try {
    if ((await accountIdFor(id)) !== null) return true;
  } catch {
    // The quick answer could not be had; the auth server's is the full one.
  }
  return isAuthUser(id);
}

/**
 * Claiming guest history always targets a real signed-in account.
 *
 * A new account that has not given its year of birth yet uses none of its
 * own tests: its first step is that year (see accountAge). The request is
 * then refused with AgeRequiredError, which the API answers as such, so the
 * browser asks for the year instead of asking the student to sign in again.
 * Accounts made before the check began are not affected.
 */
export async function isAuthenticatedStudent(request: Request, studentKey: string): Promise<boolean> {
  return (await signedInAs(request, studentKey)) === "yes";
}

/**
 * Whether the request is signed in as the account `studentKey` names:
 *
 * - "yes": it is, and the account may be used. Always, without Supabase.
 * - "stale": it came with that account's own sign-in, which is no longer
 *   good. Either the token is refused while it names that account (expired,
 *   signed out, or for an account deleted since, where tokens are checked
 *   through the auth server), or it still checks out but the auth server
 *   says the account no longer exists (where tokens are checked against
 *   published keys; see "missing" in accountAge for when that is known).
 * - "no": it is not signed in as that account: no token, another account's,
 *   or one that names nobody.
 *
 * With `confirmAccount`, "yes" also needs the account to be still there
 * (accountStillThere), and one that is not is "stale" (see canUseStudentKey).
 *
 * Throws AgeRequiredError for a new account still to give its year.
 */
async function signedInAs(
  request: Request,
  studentKey: string,
  confirmAccount = false
): Promise<"yes" | "stale" | "no"> {
  if (!supabaseAdmin) return "yes";

  const account = await signedInAccount(request);
  if (!account) {
    // Whom a refused token names is read without trusting it: it can only
    // ever refuse the key, never let anyone use one.
    const token = bearerToken(request);
    return token && tokenSubject(token) === studentKey ? "stale" : "no";
  }
  if (account.id !== studentKey) return "no";

  const status = await ageStatusOf(account);
  if (status === "missing") return "stale";
  if (status === "pending") throw new AgeRequiredError();
  if (confirmAccount && !(await accountStillThere(studentKey))) return "stale";
  return "yes";
}

/**
 * Whether the request comes from the account `studentKey` names as the auth
 * server sees it right now (see liveAccount): signed in, and still there.
 * For writes onto an account that a token which has outlived its account must
 * not make. Without Supabase there are no accounts, and so nothing to check.
 */
export async function isLiveStudent(request: Request, studentKey: string): Promise<boolean> {
  if (!supabaseAdmin) return true;
  return (await liveAccount(request))?.id === studentKey;
}

/**
 * Whether history may be moved off `guestKey` onto `studentKey`.
 *
 * Quoting a guest key is what proves those tests are the caller's, and that
 * only holds while it really is a guest key. An account's id is no secret, so
 * without this anyone signed in could name another student's account as the
 * "guest" and take their whole history.
 */
export async function canClaimFrom(guestKey: string, studentKey: string): Promise<boolean> {
  if (guestKey === studentKey) return true;
  return isGuestKey(guestKey);
}
