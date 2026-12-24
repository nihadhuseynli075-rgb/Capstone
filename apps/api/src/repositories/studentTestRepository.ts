import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Difficulty,
  FriendPerson,
  StudentTest,
  StudentTestDraft,
  StudentTestItem,
  StudentTestSummary,
  TestVisibility
} from "@grade9/shared";
import { isUuid } from "../lib/ids";
import { PublicError } from "../lib/publicError";
import { supabaseAdmin } from "../lib/supabaseAdmin";
import { bankIdsOf } from "../services/studentTests";
import { asStranger, friendIdsOf, peopleById } from "./friendRepository";

/**
 * Tests students made themselves, kept in `student_tests` (migration 0020).
 *
 * There is no in-memory version, as there is none for friends: a test belongs
 * to an account, and without Supabase there are none. The routes refuse
 * before reaching here.
 *
 * Who may see which test is the route's to decide (see canSeeTest); every
 * write here is matched on the owner as well as the id, so a request naming
 * somebody else's test changes nothing.
 */

function client(): SupabaseClient {
  if (!supabaseAdmin) throw new Error("Student tests need the API connected to Supabase.");
  return supabaseAdmin;
}

/** Postgres's and PostgREST's words for a table or a column that a migration not yet run would add. */
const isMissing = (error: { code?: string }) => ["42P01", "PGRST205", "42703", "PGRST204"].includes(error.code ?? "");

/** A failure worded for whoever has to fix it, naming the migration when the table is missing. */
function testsError(action: string, error: { code?: string; message: string }): Error {
  const hint = isMissing(error)
    ? " Part of the database is missing: run migration 0020 (supabase/migrations/0020_student_tests_and_reports.sql) in the Supabase SQL editor."
    : "";
  return new PublicError(`Failed to ${action}.${hint}`, error.message);
}

const COLUMNS = "id, owner_id, title, subject_id, difficulty, visibility, time_limit_minutes, items, created_at, updated_at";

/**
 * What a list shows of a test, without its questions: fifty tests used to be
 * read whole, which can be megabytes, to show fifty titles. How many questions
 * each has comes from two small columns the database keeps in step itself
 * (migration 0022).
 */
const LIST_COLUMNS =
  "id, owner_id, title, subject_id, difficulty, visibility, time_limit_minutes, created_at, question_count, bank_question_ids";

type Row = Record<string, unknown>;
type Answer = { data: unknown; error: { code?: string; message: string } | null };

/** How long a database without the column taken_down_at (0023 not run) is not asked for it again. */
const MARK_MISSING_MS = 5 * 60 * 1000;
let askForMarkAt = 0;

/**
 * Asks with the mark an admin's removal leaves (taken_down_at, migration
 * 0023), and again without it on a database that has not had 0023 yet, where
 * no test is marked. Postgres refuses the whole statement over a column it
 * does not know, so a write that is made again was not made before.
 */
async function withMark<T extends Answer>(ask: (marked: boolean) => PromiseLike<T>): Promise<T> {
  if (Date.now() >= askForMarkAt) {
    const answer = await ask(true);
    if (!answer.error || !isMissing(answer.error)) return answer;
    askForMarkAt = Date.now() + MARK_MISSING_MS;
  }
  return ask(false);
}

/** The columns of a whole test, with the mark where the database has it. */
const columnsOf = (marked: boolean): string => (marked ? `${COLUMNS}, taken_down_at` : COLUMNS);

/**
 * Rows for a list. A database that has not had migration 0022 yet does not
 * know the two columns, and is asked for the questions instead, as before.
 */
export async function readListRows(read: (columns: string) => PromiseLike<Answer>): Promise<Answer & { data: Row[] }> {
  let answer = await read(LIST_COLUMNS);
  if (answer.error && isMissing(answer.error)) answer = await read(COLUMNS);
  return { data: (answer.data ?? []) as Row[], error: answer.error };
}

/** The questions of a listed test: how many its owner wrote, and the ids of its bank picks. */
export function questionsOf(row: Row): { written: number; bankIds: string[] } {
  if (Array.isArray(row.items)) {
    const bankIds = bankIdsOf(row.items as StudentTestItem[]);
    return { written: row.items.length - bankIds.length, bankIds };
  }
  const bankIds = Array.isArray(row.bank_question_ids) ? row.bank_question_ids.map(String) : [];
  return { written: Number(row.question_count ?? 0) - bankIds.length, bankIds };
}

/** Ids looked up in one request: they travel in its address, which has a longest length. */
const IDS_AT_ONCE = 100;

/** Which of these bank questions can still go on a paper (see isPickable). */
async function stillInBank(ids: string[]): Promise<Set<string>> {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += IDS_AT_ONCE) batches.push(ids.slice(start, start + IDS_AT_ONCE));

  const found = await Promise.all(
    batches.map(async (batch) => {
      const { data, error } = await client()
        .from("questions")
        .select("id")
        .in("id", batch)
        .eq("status", "ready")
        .neq("type", "open-ended");
      if (error) throw testsError("count the questions of the tests", error);
      return (data ?? []).map((row) => row.id as string);
    })
  );
  return new Set(found.flat());
}

function toTest(row: Record<string, unknown>): StudentTest {
  return {
    id: row.id as string,
    ownerId: row.owner_id as string,
    title: row.title as string,
    subjectId: row.subject_id as string,
    difficulty: row.difficulty as Difficulty,
    visibility: row.visibility as TestVisibility,
    timeLimitMinutes: (row.time_limit_minutes ?? null) as number | null,
    items: Array.isArray(row.items) ? (row.items as StudentTestItem[]) : [],
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    takenDownAt: (row.taken_down_at ?? null) as string | null
  };
}

function toRow(draft: StudentTestDraft) {
  return {
    title: draft.title,
    subject_id: draft.subjectId,
    difficulty: draft.difficulty,
    visibility: draft.visibility,
    time_limit_minutes: draft.timeLimitMinutes,
    items: draft.items
  };
}

/**
 * Tests as a list shows them, with their authors; a test whose author cannot
 * be shown is left out. A bank question that has left the bank since is not
 * counted, as it is not on the paper either.
 *
 * `knows` says whether the reader is a friend of that author, or the author:
 * anybody else is given the username only (see asStranger).
 */
async function summarise(rows: Row[], knows: (authorId: string) => boolean): Promise<StudentTestSummary[]> {
  const listed = rows.map((row) => ({ row, ...questionsOf(row) }));
  const [people, inBank] = await Promise.all([
    peopleById([...new Set(rows.map((row) => row.owner_id as string))]),
    stillInBank([...new Set(listed.flatMap((test) => test.bankIds))])
  ]);
  return listed.flatMap(({ row, written, bankIds }) => {
    const person = people.get(row.owner_id as string);
    if (!person) return [];
    const author = knows(person.id) ? person : asStranger(person);
    const { ownerId: _ownerId, items: _items, updatedAt: _updatedAt, takenDownAt: _takenDownAt, ...shown } = toTest(row);
    return [{ ...shown, questionCount: written + bankIds.filter((id) => inBank.has(id)).length, author }];
  });
}

export async function getTest(id: string): Promise<StudentTest | null> {
  // A mangled link is a test that does not exist, not a database error.
  if (!isUuid(id)) return null;
  const { data, error } = await withMark((marked) =>
    client().from("student_tests").select(columnsOf(marked)).eq("id", id).maybeSingle()
  );
  if (error) throw testsError("load that test", error);
  return data ? toTest(data as unknown as Row) : null;
}

/** The owner's own tests, newest first, questions and all, for editing. */
export async function listOwnTests(ownerId: string): Promise<StudentTest[]> {
  const { data, error } = await withMark((marked) =>
    client()
      .from("student_tests")
      .select(columnsOf(marked))
      .eq("owner_id", ownerId)
      .order("created_at", { ascending: false })
  );
  if (error) throw testsError("load your tests", error);
  return ((data ?? []) as unknown as Row[]).map(toTest);
}

/** One person's tests as `viewer` may see them: all of them for a friend, public ones otherwise. */
export async function listTestsBy(ownerId: string, everything: boolean): Promise<StudentTestSummary[]> {
  if (!isUuid(ownerId)) return [];
  const { data, error } = await readListRows((columns) => {
    let query = client().from("student_tests").select(columns).eq("owner_id", ownerId);
    if (!everything) query = query.eq("visibility", "public");
    return query.order("created_at", { ascending: false });
  });
  if (error) throw testsError("load their tests", error);
  return summarise(data, () => everything);
}

/**
 * The tests published for everyone, as the student `viewer` may see them,
 * newest first, `limit` at a time. `next` is
 * the row to go on from, or null at the end. It counts the rows of the
 * database, not the tests shown: one whose author cannot be shown is left out
 * after they are read.
 */
export async function listPublicTests(
  viewer: string,
  from = 0,
  limit = 50
): Promise<{ tests: StudentTestSummary[]; next: number | null }> {
  // One more than is shown, which says whether there are more.
  const { data, error } = await readListRows((columns) =>
    client()
      .from("student_tests")
      .select(columns)
      .eq("visibility", "public")
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + limit)
  );
  if (error) throw testsError("load the published tests", error);
  const friends = await friendIdsOf(viewer);
  const tests = await summarise(data.slice(0, limit), (author) => author === viewer || friends.has(author));
  return { tests, next: data.length > limit ? from + limit : null };
}

export async function countOwnTests(ownerId: string): Promise<number> {
  const { count, error } = await client()
    .from("student_tests")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId);
  if (error) throw testsError("count your tests", error);
  return count ?? 0;
}

/** Saves a new test, under the `id` the page gave it if it did. Null when there is a test with that id already. */
export async function createTest(ownerId: string, draft: StudentTestDraft, id?: string): Promise<StudentTest | null> {
  const { data, error } = await client()
    .from("student_tests")
    .insert({ ...(id ? { id } : {}), owner_id: ownerId, ...toRow(draft) })
    .select(COLUMNS)
    .single();
  if (id && error?.code === "23505") return null;
  if (error) throw testsError("save the test", error);
  return toTest(data);
}

/**
 * Null when the owner has no test with that id (never theirs, or deleted), or
 * when it is no longer the version of `lastSaved` (its updatedAt), if given:
 * asked in the same statement that writes, so nothing can come in between.
 *
 * A test an admin took off the public list is never made public here: what was
 * written is saved, for friends. That is asked in the statement too.
 */
export async function updateTest(
  ownerId: string,
  id: string,
  draft: StudentTestDraft,
  lastSaved?: string
): Promise<StudentTest | null> {
  if (!isUuid(id)) return null;
  const save = async (as: StudentTestDraft, takenDown: boolean): Promise<StudentTest | null> => {
    const { data, error } = await withMark((marked) => {
      let query = client().from("student_tests").update(toRow(as)).eq("id", id).eq("owner_id", ownerId);
      if (lastSaved) query = query.eq("updated_at", lastSaved);
      if (marked && takenDown) query = query.not("taken_down_at", "is", null);
      if (marked && as.visibility === "public") query = query.is("taken_down_at", null);
      return query.select(columnsOf(marked)).maybeSingle();
    });
    if (error) throw testsError("save the test", error);
    return data ? toTest(data as unknown as Row) : null;
  };

  const saved = await save(draft, false);
  if (saved || draft.visibility === "friends") return saved;
  return save({ ...draft, visibility: "friends" }, true);
}

export async function deleteTest(ownerId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const { data, error } = await client()
    .from("student_tests")
    .delete()
    .eq("id", id)
    .eq("owner_id", ownerId)
    .select("id");
  if (error) throw testsError("delete the test", error);
  return (data ?? []).length > 0;
}

/**
 * The admin taking a published test back to friends only, after a report, and
 * marking it so that it is not published again as it was. Null when it is gone.
 */
export async function takeDownTest(id: string): Promise<StudentTest | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await withMark((marked) =>
    client()
      .from("student_tests")
      .update({ visibility: "friends", ...(marked ? { taken_down_at: new Date().toISOString() } : {}) })
      .eq("id", id)
      .select(columnsOf(marked))
      .maybeSingle()
  );
  if (error) throw testsError("change who can see the test", error);
  return data ? toTest(data as unknown as Row) : null;
}

/** The admin letting its maker publish the test again. It stays with friends until they do. Null when it is gone. */
export async function allowPublicAgain(id: string): Promise<StudentTest | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await withMark((marked) => {
    const tests = client().from("student_tests");
    // Without the column no test is marked, and there is nothing to clear.
    return marked
      ? tests.update({ taken_down_at: null }).eq("id", id).select(columnsOf(true)).maybeSingle()
      : tests.select(columnsOf(false)).eq("id", id).maybeSingle();
  });
  if (error) throw testsError("change who can see the test", error);
  return data ? toTest(data as unknown as Row) : null;
}

/** What the reports list shows of a student-made test. */
type ReportedTest = Pick<StudentTest, "id" | "title" | "visibility" | "takenDownAt">;

/** Titles and visibility of these tests, for the reports list. */
export async function testsById(ids: string[]): Promise<Map<string, ReportedTest>> {
  const found = new Map<string, ReportedTest>();
  const valid = ids.filter(isUuid);
  if (valid.length === 0 || !supabaseAdmin) return found;
  const { data, error } = await withMark((marked) =>
    client()
      .from("student_tests")
      .select(marked ? "id, title, visibility, taken_down_at" : "id, title, visibility")
      .in("id", valid)
  );
  if (error) throw testsError("load the reported tests", error);
  for (const row of (data ?? []) as unknown as Row[]) {
    const { id, title, visibility, takenDownAt } = toTest(row);
    found.set(id, { id, title, visibility, takenDownAt });
  }
  return found;
}
