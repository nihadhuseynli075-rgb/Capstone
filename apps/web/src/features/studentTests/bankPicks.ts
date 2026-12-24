import type { ExamQuestion } from "@grade9/shared";

/** Picked bank questions by id; null for one the bank no longer has. */
export type Picks = Record<string, ExamQuestion | null>;

/**
 * The picked questions as `load` gives them now, for a test whose maker has
 * changed the site language. Asked for topic by topic, the way they were found.
 * One that does not come back is not in the result, and keeps the text it has.
 */
export async function picksAgain(
  picks: Picks,
  load: (subjectId: string, topicId: string) => Promise<ExamQuestion[]>
): Promise<Picks> {
  const held = Object.values(picks).filter((question) => question !== null);
  const topics = new Map(held.map((question) => [`${question.subjectId}|${question.topicId}`, question]));
  const lists = await Promise.all([...topics.values()].map((question) => load(question.subjectId, question.topicId)));
  return Object.fromEntries(lists.flat().flatMap((question) => (picks[question.id] ? [[question.id, question]] : [])));
}
