import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanName, isReadableName, normalizeUsername, profileLimits, type StudentProfile } from "@grade9/shared";
import { isUuid } from "../lib/ids";
import { PublicError } from "../lib/publicError";
import { supabaseAdmin } from "../lib/supabaseAdmin";
import type { SignedInAccount } from "../modules/student/studentAuth";
import { isUsernameConflict, USERNAME_TAKEN_MESSAGE } from "../services/usernames";

/**
 * The account a student key belongs to, or null when it is a guest's key.
 *
 * Account ids are uuids, so any other key can only be a guest's. It is also
 * one the lookup cannot be asked about: the id column is a uuid, and Postgres
 * rejects a malformed value there outright instead of finding nothing. Without
 * Supabase there are no accounts at all.
 *
 * Throws when the lookup itself fails; each caller decides whether that should
 * stop the request.
 */
export async function accountIdFor(studentKey: string): Promise<string | null> {
  if (!supabaseAdmin || !isUuid(studentKey)) return null;

  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .eq("id", studentKey)
    .maybeSingle();

  if (error) throw new Error(`Failed to verify student account: ${error.message}`);

  return data ? (data.id as string) : null;
}

// ---------------------------------------------------------------------------
// The profile page
// ---------------------------------------------------------------------------
// Profiles only exist with Supabase: without it there are no accounts, so
// there is no in-memory version of anything below. The profile routes refuse
// before reaching here when Supabase is not configured.

const PROFILE_COLUMNS = "id, full_name, username, email, avatar_url, created_at";

function client(): SupabaseClient {
  if (!supabaseAdmin) throw new Error("Profiles need the API connected to Supabase.");
  return supabaseAdmin;
}

/**
 * A profile query's failure, worded for whoever has to fix it.
 *
 * The one to expect is a migration not having been run yet, which makes
 * Postgres refuse a column: `avatar_url` is 0007's and `username` is 0012's.
 * Naming the file that fixes it is worth more than the raw message on its own.
 */
function profileError(action: string, error: { code?: string; message: string }): Error {
  const missingColumn = error.code === "42703" || error.code === "PGRST204";
  const migration = /username/i.test(error.message)
    ? "0012_usernames.sql"
    : "0007_profiles_and_google.sql";
  const hint = missingColumn ? ` Run supabase/migrations/${migration} in the Supabase SQL editor.` : "";
  // As for friends: the hint is for the reader, the raw message for the log.
  return new PublicError(`Failed to ${action}.${hint}`, error.message);
}

function toProfile(row: Record<string, unknown>): StudentProfile {
  const email = typeof row.email === "string" ? row.email : "";
  // A name stored before names were cleaned, or written by hand, can still be
  // made of characters that draw nothing; it is treated as no name at all.
  const name = typeof row.full_name === "string" ? cleanName(row.full_name) : "";

  return {
    id: row.id as string,
    fullName: isReadableName(name) ? name : email.split("@")[0],
    username: typeof row.username === "string" ? row.username : "",
    email,
    avatarUrl: typeof row.avatar_url === "string" && row.avatar_url.length > 0 ? row.avatar_url : null,
    createdAt: row.created_at as string
  };
}

function metadataText(account: SignedInAccount, key: string): string {
  const value = account.metadata[key];
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A name from sign-up, held to the same shape as one typed on the profile page.
 *
 * The metadata is whatever the sign-up request carried, and a request does not
 * have to come from this app: without this, a name of any length, with any
 * layout in it, would reach the profile and later the leaderboard.
 */
function boundedName(value: string): string {
  return cleanName(value).slice(0, profileLimits.nameMax);
}

/**
 * The Google photo an account signed up with, if that is really what it is.
 *
 * `avatar_url` sits in user metadata, which the account holder can write to
 * directly through Supabase, so it is not by itself evidence of anything. A
 * photo is only taken from it when Supabase says the account is Google's and
 * the address is one of Google's own: anything else would let somebody point
 * their picture at an address of their choosing, which every browser that
 * later shows them would then go and fetch.
 */
function googlePhotoUrl(account: SignedInAccount): string | null {
  if (account.provider !== "google") return null;

  const candidate = metadataText(account, "avatar_url") || metadataText(account, "picture");
  if (candidate.length === 0) return null;

  try {
    const address = new URL(candidate);
    const googleHosted =
      address.hostname === "googleusercontent.com" || address.hostname.endsWith(".googleusercontent.com");

    return address.protocol === "https:" && googleHosted ? candidate : null;
  } catch {
    return null;
  }
}

export async function findProfile(id: string): Promise<StudentProfile | null> {
  const { data, error } = await client()
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error) throw profileError("load your profile", error);
  return data ? toProfile(data) : null;
}

/**
 * The profile that has a username, or null when nobody does.
 *
 * What the friends feature looks students up by. The name is brought to its
 * stored form first, so "@Nihad" finds "nihad"; a name that could not be
 * anybody's (too long, a space in it) simply finds nothing.
 *
 * This is the whole profile, email included. Anything that shows the result to
 * another student has to cut it down first: to name, username and photo at
 * most, and to the username alone before that student has accepted a request.
 */
export async function findProfileByUsername(username: string): Promise<StudentProfile | null> {
  const stored = normalizeUsername(username);
  if (stored.length === 0) return null;

  const { data, error } = await client()
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("username", stored)
    .maybeSingle();

  if (error) throw profileError("look up that username", error);
  return data ? toProfile(data) : null;
}

/**
 * Who has a username, as an account id, or null when it is free.
 *
 * For the form's "is this free?" hint. Only a hint: the write that follows is
 * what decides, since the answer can be out of date by then.
 */
export async function usernameOwnerId(username: string): Promise<string | null> {
  const { data, error } = await client()
    .from("profiles")
    .select("id")
    .eq("username", normalizeUsername(username))
    .maybeSingle();

  if (error) throw profileError("check that username", error);
  return data ? (data.id as string) : null;
}

/**
 * The account's profile, made now if it has none.
 *
 * The sign-up trigger makes one for every account, so this only does anything
 * for an account that signed up before the trigger was in the project. Its
 * name and photo are worked out the way the trigger in 0007 would have, and
 * the database gives it a username (see profiles_fill_username in 0012).
 *
 * Null when the account itself no longer exists: deleted while a token for it
 * was still live.
 */
export async function ensureProfile(account: SignedInAccount): Promise<StudentProfile | null> {
  const existing = await findProfile(account.id);
  if (existing) return existing;

  // The username the database picks can be taken by somebody else between it
  // choosing and the row being saved. The next try picks again.
  for (let attempt = 1; ; attempt += 1) {
    const { data, error } = await client()
      .from("profiles")
      .insert({
        id: account.id,
        // The first of these with something readable in it: a sign-up name
        // made only of invisible characters falls through to the next.
        full_name: boundedName(
          [metadataText(account, "full_name"), metadataText(account, "name")].find((name) =>
            isReadableName(cleanName(name))
          ) ?? account.email.split("@")[0]
        ),
        email: account.email || null,
        avatar_url: googlePhotoUrl(account)
      })
      .select(PROFILE_COLUMNS)
      .single();

    if (!error) return toProfile(data);

    if (isUsernameConflict(error) && attempt < 3) continue;

    // Two requests found no profile at once, and the other one made it.
    if (error.code === "23505") return findProfile(account.id);

    // The profile's id points at the account, so a deleted account cannot have one.
    if (error.code === "23503") return null;

    throw profileError("create your profile", error);
  }
}

/** The username someone asked for belongs to another student already. */
export class UsernameTakenError extends Error {
  constructor() {
    super(USERNAME_TAKEN_MESSAGE);
    this.name = "UsernameTakenError";
  }
}

async function updateProfile(
  id: string,
  changes: Record<string, unknown>,
  action: string
): Promise<StudentProfile | null> {
  const { data, error } = await client()
    .from("profiles")
    .update(changes)
    .eq("id", id)
    .select(PROFILE_COLUMNS)
    .maybeSingle();

  // The unique index is what decides who got a name first. Asking whether it
  // was free a moment ago proves nothing once two students are typing the same
  // one, so the answer comes from the write that failed.
  if (error && isUsernameConflict(error)) throw new UsernameTakenError();

  if (error) throw profileError(action, error);
  return data ? toProfile(data) : null;
}

/**
 * Saves a new name and/or username in one write, so a refused username does not
 * leave the name changed behind it.
 *
 * The username must already be checked and normalised (see checkUsername).
 * Throws UsernameTakenError when somebody else has it.
 */
export function updateProfileDetails(
  id: string,
  changes: { fullName?: string; username?: string }
): Promise<StudentProfile | null> {
  const columns: Record<string, string> = {};
  if (changes.fullName !== undefined) columns.full_name = changes.fullName;
  if (changes.username !== undefined) columns.username = changes.username;

  return updateProfile(id, columns, "save your details");
}

/** Points the profile at a photo, or at none with null. */
export function setProfilePhoto(id: string, avatarUrl: string | null): Promise<StudentProfile | null> {
  return updateProfile(id, { avatar_url: avatarUrl }, "save your photo");
}

/**
 * Copies a new name onto the Supabase account as well.
 *
 * The profile is the record, but the account's copy is what the browser has
 * to hand before the profile loads, and what the Supabase dashboard lists.
 * Failing here leaves only that copy behind, so it is logged rather than
 * allowed to fail a rename that has already been saved.
 */
export async function mirrorNameToAccount(id: string, fullName: string): Promise<void> {
  const { error } = await client().auth.admin.updateUserById(id, {
    user_metadata: { full_name: fullName }
  });

  if (error) console.error(`[api] Could not copy the new name onto account ${id}: ${error.message}`);
}

/**
 * Deletes the account itself.
 *
 * Postgres takes everything hanging off it along with it: the profile, and
 * through the profile every attempt linked to it, daily quiz attempts and
 * friendships.
 *
 * An account that is already gone counts as deleted, so a second press of the
 * button, arriving after the first has finished, is not reported as a failure.
 */
export async function deleteAccount(id: string): Promise<void> {
  const { error } = await client().auth.admin.deleteUser(id);
  if (error && error.status !== 404) throw new Error(`Failed to delete the account: ${error.message}`);
}
