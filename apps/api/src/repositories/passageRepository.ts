import { randomUUID } from "node:crypto";
import type { ExamPassage, Passage, PassageDraft } from "@grade9/shared";
import { isUuid } from "../lib/ids";
import { supabaseAdmin } from "../lib/supabaseAdmin";
import type { PlannedPassage } from "../services/importPlan";
import { forgetPassage, getQuestion, readAllPages } from "./questionRepository";

/**
 * Reading passages (migration 0017): a text kept once, which any number of
 * questions point at. Like the questions, Supabase when it is configured and
 * memory when it is not.
 */

interface PassageRow {
  id: string;
  subject_id: string;
  title: string;
  body: string;
  paper_year: number | null;
  source: string | null;
  external_ref?: string | null;
  created_at: string;
  updated_at: string;
}

function toPassage(row: PassageRow): Passage {
  return {
    id: row.id,
    subjectId: row.subject_id,
    title: row.title,
    body: row.body,
    paperYear: row.paper_year,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toRow(draft: PassageDraft) {
  return {
    subject_id: draft.subjectId,
    title: draft.title,
    body: draft.body,
    paper_year: draft.paperYear,
    source: draft.source
  };
}

const memoryPassages = new Map<string, Passage>();
/** The memory store's external_ref column: ref to passage id. */
const memoryRefs = new Map<string, string>();

/**
 * Postgres's word for a table that is not there. A database that has not had
 * 0017 yet has no passages table, and reads there then mean "no passages"
 * rather than a failure, so tests can still be drawn before the migration.
 */
function isMissingTable(error: { code?: string; message: string }): boolean {
  return error.code === "42P01" || error.code === "PGRST205" || /relation .*passages.* does not exist|could not find the table/i.test(error.message);
}

/** Passages by title, A to Z, optionally for one subject. */
export async function listPassages(filter: { subjectId?: string } = {}): Promise<Passage[]> {
  if (!supabaseAdmin) {
    return [...memoryPassages.values()]
      .filter((passage) => !filter.subjectId || passage.subjectId === filter.subjectId)
      .sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1));
  }

  const client = supabaseAdmin;

  try {
    const rows = await readAllPages((from, to) => {
      let query = client.from("passages").select("*", { count: "exact" }).order("title").order("id");
      if (filter.subjectId) query = query.eq("subject_id", filter.subjectId);
      return query.range(from, to);
    }, "list passages");
    return (rows as PassageRow[]).map(toPassage);
  } catch (error) {
    if (isMissingTable(error as Error)) return [];
    throw error;
  }
}

export async function getPassage(id: string): Promise<Passage | null> {
  if (!supabaseAdmin) return memoryPassages.get(id) ?? null;
  if (!isUuid(id)) return null;

  const { data, error } = await supabaseAdmin.from("passages").select("*").eq("id", id).maybeSingle();
  if (error) {
    if (isMissingTable(error)) return null;
    throw new Error(`Failed to load passage: ${error.message}`);
  }
  return data ? toPassage(data as PassageRow) : null;
}

/** The passages with these ids, as a student is given them, keyed by id. Unknown ids are left out. */
export async function examPassages(ids: readonly string[]): Promise<Map<string, ExamPassage>> {
  const wanted = [...new Set(ids)].filter((id) => supabaseAdmin === null || isUuid(id));
  const found = new Map<string, ExamPassage>();
  if (wanted.length === 0) return found;

  let passages: Passage[];

  if (!supabaseAdmin) {
    passages = wanted.flatMap((id) => {
      const passage = memoryPassages.get(id);
      return passage ? [passage] : [];
    });
  } else {
    const { data, error } = await supabaseAdmin.from("passages").select("*").in("id", wanted);
    if (error) {
      if (isMissingTable(error)) return found;
      throw new Error(`Failed to load passages: ${error.message}`);
    }
    passages = (data as PassageRow[]).map(toPassage);
  }

  for (const passage of passages) found.set(passage.id, { id: passage.id, title: passage.title, body: passage.body });
  return found;
}

/**
 * The reading text of each of these bank questions, by question id. A
 * question with no text, or gone from the bank, is left out, and one whose
 * text could not be found is "missing", so a caller that cannot do without it
 * can tell the two apart.
 */
export async function passagesOfQuestions(questionIds: readonly string[]): Promise<Map<string, ExamPassage | "missing">> {
  const wanted = [...new Set(questionIds)].filter((id) => supabaseAdmin === null || isUuid(id));
  const passageIds = new Map<string, string>();

  if (!supabaseAdmin) {
    for (const id of wanted) {
      const passageId = (await getQuestion(id))?.passageId;
      if (passageId) passageIds.set(id, passageId);
    }
  } else {
    // A hundred ids at a time, so the list never makes the address too long.
    for (let start = 0; start < wanted.length; start += 100) {
      const { data, error } = await supabaseAdmin
        .from("questions")
        .select("id, passage_id")
        .in("id", wanted.slice(start, start + 100))
        .not("passage_id", "is", null);
      if (error) {
        // A database without 0017 has no such column, and so no texts.
        if (error.code === "42703" || error.code === "PGRST204") return new Map();
        throw new Error(`Failed to load the questions' texts: ${error.message}`);
      }
      for (const row of data ?? []) passageIds.set(row.id as string, row.passage_id as string);
    }
  }

  const passages = await examPassages([...passageIds.values()]);
  return new Map([...passageIds].map(([id, passageId]) => [id, passages.get(passageId) ?? "missing"]));
}

/** Adds a passage. With an id made by the form, pressing Add again updates it (see createQuestionOnce). */
export async function createPassage(draft: PassageDraft, id?: string): Promise<Passage> {
  if (!supabaseAdmin) {
    const again = id ? await updatePassage(id, draft) : null;
    if (again && again !== "changed") return again;
    const now = new Date().toISOString();
    const passage: Passage = { ...draft, id: id ?? randomUUID(), createdAt: now, updatedAt: now };
    memoryPassages.set(passage.id, passage);
    return passage;
  }

  const row = id ? { ...toRow(draft), id } : toRow(draft);
  const { data, error } = await supabaseAdmin.from("passages").insert(row).select("*").single();
  if (error) {
    const again = id && error.code === "23505" ? await updatePassage(id, draft) : null;
    if (again && again !== "changed") return again;
    if (isMissingTable(error)) throw new Error(MISSING_MIGRATION);
    throw new Error(`Failed to save passage: ${error.message}`);
  }
  return toPassage(data as PassageRow);
}

/** Whether a passage already reads as this save would leave it (see alreadySaved in questionRepository). */
function alreadySaved(passage: Passage, draft: PassageDraft): boolean {
  return (Object.keys(draft) as Array<keyof PassageDraft>).every((key) => passage[key] === draft[key]);
}

/** Saves an edit, or answers "changed" when somebody has saved the passage since `openedAt` (see updateQuestion). */
export async function updatePassage(
  id: string,
  draft: PassageDraft,
  openedAt?: string
): Promise<Passage | null | "changed"> {
  if (!supabaseAdmin) {
    const existing = memoryPassages.get(id);
    if (!existing) return null;
    if (openedAt !== undefined && openedAt !== existing.updatedAt) {
      return alreadySaved(existing, draft) ? existing : "changed";
    }
    const updated: Passage = { ...existing, ...draft, updatedAt: new Date().toISOString() };
    memoryPassages.set(id, updated);
    return updated;
  }

  if (!isUuid(id)) return null;

  const update = supabaseAdmin.from("passages").update(toRow(draft)).eq("id", id);
  const { data, error } = await (openedAt === undefined ? update : update.eq("updated_at", openedAt))
    .select("*")
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) throw new Error(MISSING_MIGRATION);
    throw new Error(`Failed to update passage: ${error.message}`);
  }
  if (data) return toPassage(data as PassageRow);
  if (openedAt === undefined) return null;

  const now = await getPassage(id);
  if (!now) return null;
  return alreadySaved(now, draft) ? now : "changed";
}

/** Deletes a passage. Its questions stay in the bank, with no passage (the foreign key sets it null). */
export async function deletePassage(id: string): Promise<boolean> {
  if (!supabaseAdmin) {
    // The memory store has no foreign key to do this.
    forgetPassage(id);
    return memoryPassages.delete(id);
  }

  if (!isUuid(id)) return false;

  const { data, error } = await supabaseAdmin.from("passages").delete().eq("id", id).select("id");
  if (error) {
    if (isMissingTable(error)) return false;
    throw new Error(`Failed to delete passage: ${error.message}`);
  }
  return (data ?? []).length > 0;
}

const MISSING_MIGRATION =
  "Passages need the database update in supabase/migrations/0017_passages_and_multiple_answers.sql. Run it in the Supabase SQL editor, then try again.";

/**
 * Saves passages from a spreadsheet as planPassages worked them out: one
 * already in the bank is updated when something about it changes, the rest are
 * added under their id in the sheet ("05-P1"). Returns every one of them by
 * that id, for the import to link its questions to.
 */
export async function savePassagesByRef(
  items: ReadonlyArray<Pick<PlannedPassage, "externalRef" | "draft" | "existing" | "changes">>
): Promise<{ byRef: Map<string, Passage>; created: number; updated: number }> {
  const byRef = new Map<string, Passage>();
  let created = 0;
  let updated = 0;

  for (const { externalRef, draft, existing, changes } of items) {
    if (existing && changes.length === 0) {
      byRef.set(externalRef, existing);
      continue;
    }
    const saved = existing ? await updatePassage(existing.id, draft) : null;
    if (saved && saved !== "changed") {
      updated += 1;
      byRef.set(externalRef, saved);
      continue;
    }

    if (!supabaseAdmin) {
      const passage = await createPassage(draft);
      memoryRefs.set(externalRef, passage.id);
      byRef.set(externalRef, passage);
    } else {
      const { data, error } = await supabaseAdmin
        .from("passages")
        .insert({ ...toRow(draft), external_ref: externalRef })
        .select("*")
        .single();
      if (error) {
        if (isMissingTable(error)) throw new Error(MISSING_MIGRATION);
        throw Object.assign(new Error(`Failed to save passage: ${error.message}`), { code: error.code });
      }
      byRef.set(externalRef, toPassage(data as PassageRow));
    }
    created += 1;
  }

  return { byRef, created, updated };
}

/** Gives a passage another id of the sheet's, when the one it has was made another way (see earlierPassageRefs). */
export async function giveSheetId(id: string, ref: string): Promise<void> {
  if (!supabaseAdmin) {
    for (const [old, passageId] of memoryRefs) if (passageId === id) memoryRefs.delete(old);
    memoryRefs.set(ref, id);
    return;
  }
  const { error } = await supabaseAdmin.from("passages").update({ external_ref: ref }).eq("id", id);
  if (error) throw new Error(`Failed to update passage: ${error.message}`);
}

/** The passages already in the bank under these sheet ids, by ref. */
export async function passagesByRef(refs: readonly string[]): Promise<Map<string, Passage>> {
  const wanted = [...new Set(refs)].filter((ref) => ref.length > 0);
  const found = new Map<string, Passage>();
  if (wanted.length === 0) return found;

  if (!supabaseAdmin) {
    for (const ref of wanted) {
      const id = memoryRefs.get(ref);
      const passage = id ? memoryPassages.get(id) : undefined;
      if (passage) found.set(ref, passage);
    }
    return found;
  }

  const { data, error } = await supabaseAdmin.from("passages").select("*").in("external_ref", wanted);
  if (error) {
    if (isMissingTable(error)) throw new Error(MISSING_MIGRATION);
    throw new Error(`Failed to load passages: ${error.message}`);
  }
  for (const row of (data ?? []) as PassageRow[]) {
    if (row.external_ref) found.set(row.external_ref, toPassage(row));
  }
  return found;
}
