import type { BankQuestion, Passage, QuestionDraft, QuestionTranslations } from "@grade9/shared";

/** How the reading of the passages stands: a failure must not look like an empty bank. */
export type PassagesState = "loading" | "failed" | "ready";

/** Puts a question just saved in the place of its older self. */
export function withSaved(questions: BankQuestion[], saved: BankQuestion): BankQuestion[] {
  return questions.map((question) => (question.id === saved.id ? saved : question));
}

/**
 * The questions the AI wrote, each as it is now: the newer of what the list
 * holds and what was last saved. One missing from the whole list has been
 * deleted; while the list is filtered it may only be filtered out.
 */
export function writtenAsNow(written: BankQuestion[], listed: BankQuestion[], filtered: boolean): BankQuestion[] {
  return written.flatMap((question) => {
    const current = listed.find((candidate) => candidate.id === question.id);
    if (current) return [current.updatedAt >= question.updatedAt ? current : question];
    return filtered ? [question] : [];
  });
}

/** The passage filter, or none when its passage is not one the box offers (deleted, or another subject's). */
export function usablePassageFilter(filter: string, offered: Passage[]): string {
  return filter === "none" || offered.some((passage) => passage.id === filter) ? filter : "";
}

/**
 * The languages whose own short answer was left as it was while the main one
 * was corrected: students in that language are marked by the old one.
 */
export function oldTranslatedAnswers(
  before: Pick<QuestionDraft, "type" | "correctAnswer" | "translations">,
  after: Pick<QuestionDraft, "type" | "correctAnswer" | "translations">
): Array<{ language: keyof QuestionTranslations; answer: string }> {
  if (before.type !== "short-answer" || after.type !== "short-answer" || before.correctAnswer.trim() === after.correctAnswer.trim()) return [];
  return (Object.keys(after.translations) as Array<keyof QuestionTranslations>).flatMap((language) => {
    const answer = after.translations[language]?.correctAnswer;
    return answer && answer === before.translations[language]?.correctAnswer?.trim() ? [{ language, answer }] : [];
  });
}
