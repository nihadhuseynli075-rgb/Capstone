import type { StudentTestItem } from "@grade9/shared";
import { env } from "../lib/env";
import { supabaseAdmin } from "../lib/supabaseAdmin";

/**
 * The pictures students put in the tests they make (BUG-048, 26 Nov 2026).
 *
 * They used to be stored with no owner and never deleted: not when the
 * question or the test was deleted, not when the account was, and not when a
 * picture was added and never saved. They stayed in a public bucket for good.
 *
 * Now each account's pictures sit in a folder named after its id, as profile
 * photos do (see profilePhotos), so a picture can be told to be this
 * account's, and what the account owns can be found and deleted with it. A
 * test can show any link under the bucket, though, including a picture the
 * admin put in the bank or another student's: only a file straight inside the
 * deleting account's own folder is ever deleted here, whatever a test says.
 *
 * Pictures from before the folders sit at the top of the bucket, mixed with
 * the bank's, and cannot be told apart. They are left alone, and are for a
 * one-off clean-up by whoever runs the project.
 */

/** How long a picture nothing shows is kept before it is taken for one that was never saved. */
export const STRAY_AFTER_MS = 24 * 60 * 60 * 1000;

/** The bucket, as far as this file needs it, so a test can hold one in memory. */
export interface PictureShelf {
  /** The files straight inside a folder, with when each was added (null when it is not known). */
  list(folder: string): Promise<Array<{ name: string; addedAt: string | null }>>;
  /** Deletes files by their path in the bucket. One that is already gone is not a failure. */
  remove(paths: string[]): Promise<void>;
}

const LIST_PAGE = 100;

/** A bound on listing a folder, far beyond what one account could upload, so it can never spin. */
const MAX_PAGES = 50;

/** Paths asked to be deleted in one request. */
const REMOVE_AT_ONCE = 100;

/** The real bucket. Throws when the API is not connected to Supabase. */
export function bucketShelf(): PictureShelf {
  function bucket() {
    if (!supabaseAdmin) throw new Error("Pictures need the API connected to Supabase.");
    return supabaseAdmin.storage.from(env.questionImageBucket);
  }

  return {
    async list(folder) {
      const files: Array<{ name: string; addedAt: string | null }> = [];

      for (let page = 0; page < MAX_PAGES; page += 1) {
        const { data, error } = await bucket().list(folder, { limit: LIST_PAGE, offset: page * LIST_PAGE });

        if (error) {
          // No bucket means no picture was ever stored, and an account must stay
          // deletable whatever state the storage settings are in.
          if (/bucket not found/i.test(error.message)) return [];
          throw new Error(`Could not list the pictures: ${error.message}`);
        }

        // Storage lists a folder inside the folder with no id. Pictures are
        // never put in one, and a folder is not something deleted by name.
        for (const item of data ?? []) {
          if (item.id !== null) files.push({ name: item.name, addedAt: item.created_at ?? null });
        }

        if ((data ?? []).length < LIST_PAGE) break;
      }

      return files;
    },

    async remove(paths) {
      for (let start = 0; start < paths.length; start += REMOVE_AT_ONCE) {
        const { error } = await bucket().remove(paths.slice(start, start + REMOVE_AT_ONCE));
        if (error) throw new Error(`Could not delete the pictures: ${error.message}`);
      }
    }
  };
}

/**
 * The path in the bucket of a picture this account uploaded, or null for any
 * other link: no bucket, another address, another account's folder, a file at
 * the top of the bucket (the bank's, or from before the folders) or one that
 * climbs out of the folder.
 */
export function ownPicturePath(link: string | null, accountId: string, bucketPrefix: string | null): string | null {
  if (!link || bucketPrefix === null || !link.startsWith(bucketPrefix)) return null;

  const [folder, file, ...rest] = link.slice(bucketPrefix.length).split("?")[0].split("/");
  if (folder !== accountId || !file || rest.length > 0) return null;

  let name: string;
  try {
    name = decodeURIComponent(file);
  } catch {
    return null;
  }
  if (name.includes("/") || name.includes("..")) return null;

  return `${accountId}/${name}`;
}

/** The paths of this account's own pictures that these questions show. */
export function ownPicturesIn(items: readonly StudentTestItem[], accountId: string, bucketPrefix: string | null): Set<string> {
  const paths = new Set<string>();
  for (const item of items) {
    if (item.kind !== "own") continue;
    const path = ownPicturePath(item.imageUrl, accountId, bucketPrefix);
    if (path !== null) paths.add(path);
  }
  return paths;
}

/**
 * Deletes the pictures an account no longer has a use for, once its tests
 * have changed. Returns the paths it deleted.
 *
 * - `removed` is what the change took out of the tests: the questions of a
 *   test that was deleted, or the ones an edit dropped or replaced. Their
 *   pictures go at once, unless a test of the account still shows them.
 * - `shown` is every question of every test the account has now, so what is
 *   still in use is never deleted. Read after the change, and only when that
 *   read worked: nothing is deleted on a guess.
 * - A picture in the account's folder that no test shows and is more than a
 *   day old was added and never saved (or taken out of a question that was
 *   then saved): it goes too. A younger one stays, since the question it is
 *   for may still be open in an editor, and so does one of unknown age.
 *
 * Only this account's own files are ever deleted (see ownPicturePath).
 */
export async function tidyPictures(args: {
  shelf: PictureShelf;
  accountId: string;
  bucketPrefix: string | null;
  removed: readonly StudentTestItem[];
  shown: readonly StudentTestItem[];
  now?: () => number;
}): Promise<string[]> {
  const { shelf, accountId, bucketPrefix, removed, shown, now = Date.now } = args;

  const doomed = ownPicturesIn(removed, accountId, bucketPrefix);

  for (const file of await shelf.list(accountId)) {
    const added = file.addedAt === null ? Number.NaN : Date.parse(file.addedAt);
    if (Number.isFinite(added) && now() - added >= STRAY_AFTER_MS) doomed.add(`${accountId}/${file.name}`);
  }

  for (const path of ownPicturesIn(shown, accountId, bucketPrefix)) doomed.delete(path);

  const paths = [...doomed];
  if (paths.length > 0) await shelf.remove(paths);
  return paths;
}

/**
 * Deletes every picture in an account's folder, for an account being deleted:
 * sweeping the folder is the point, so it catches a picture whose test was
 * never saved as well as the ones in use.
 */
export async function removeAllPictures(shelf: PictureShelf, accountId: string): Promise<void> {
  const files = await shelf.list(accountId);
  if (files.length > 0) await shelf.remove(files.map((file) => `${accountId}/${file.name}`));
}
