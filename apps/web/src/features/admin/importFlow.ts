import type { ImportResponse, importQuestions } from "../../services/adminApi";

/** A sheet whose changes are listed on the page, waiting for the admin to go ahead. */
export interface PendingImport {
  csv: string;
  keepDrafts: boolean;
  preview: ImportResponse;
}

const hasChanges = (result: ImportResponse) => result.preview === true && (result.changes?.length ?? 0) > 0;

/**
 * Sends a sheet: first asking what it would do, and saving straight away only
 * when it changes nothing that is in the bank. `confirmed` is the list the
 * admin has agreed to. The bank can have changed since that was made, and then
 * a new list comes back in its place.
 */
export async function sendSheet(
  send: typeof importQuestions,
  sheet: { csv: string; keepDrafts: boolean },
  confirmed: PendingImport | null
): Promise<{ pending: PendingImport } | { result: ImportResponse; csv: string }> {
  const { csv, keepDrafts } = confirmed ?? sheet;
  const preview = confirmed?.preview ?? (await send(csv, { keepDrafts, preview: true }));
  // An API from before the preview has saved it already.
  if (!preview.preview) return { result: preview, csv };
  if (confirmed === null && hasChanges(preview)) return { pending: { csv, keepDrafts, preview } };

  const result = await send(csv, { keepDrafts, seen: preview.planned });
  // Not saved: the bank has changed since the list was made.
  return result.preview === true ? { pending: { csv, keepDrafts, preview: result } } : { result, csv };
}

/** The box after an import: emptied of the sheet that was imported, while another one put in meanwhile stays. */
export const boxAfter = (box: string, imported: string) => (box === imported ? "" : box);
