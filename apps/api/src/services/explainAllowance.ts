/**
 * How many different questions one student may have explained by the AI in a
 * day (AI_STUDENT_DAILY_EXPLANATIONS; meeting with Nihad, 29 Nov 2026).
 *
 * It counts questions, not replies: once a question has been explained, the
 * follow-ups on it are free here, and explainExchanges caps them instead. A
 * question is only counted once its explanation has been given, so a failure
 * or a refusal costs the student nothing. While one is being written it holds
 * a place, so two asked at once cannot both slip under the limit.
 *
 * Kept in memory like the other limits, so a restart forgets it. A student's
 * day starts with their first explanation and lasts 24 hours.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

interface StudentDay {
  since: number;
  /** Questions explained in this day. */
  done: Set<string>;
  /** Questions whose first explanation is being written now. */
  pending: Set<string>;
}

export interface ExplainAllowance {
  /**
   * Whether this student may ask about this question now. True holds a place
   * when the question is new to them today; end it with `settle`.
   */
  claim(student: string, question: string): boolean;
  /** Ends a claim: the question counts only if it was explained (`kept`). */
  settle(student: string, question: string, kept: boolean): void;
}

export function createExplainAllowance({ perDay, now = Date.now }: { perDay: number; now?: () => number }): ExplainAllowance {
  const days = new Map<string, StudentDay>();
  let lastSweep = 0;

  function dayOf(student: string): StudentDay {
    const time = now();
    // Drops days that have run out, at most once an hour, so the map stays small.
    if (time - lastSweep > 60 * 60 * 1000) {
      lastSweep = time;
      for (const [key, day] of days) {
        if (time - day.since >= DAY_MS && day.pending.size === 0) days.delete(key);
      }
    }
    let day = days.get(student);
    if (!day || (time - day.since >= DAY_MS && day.pending.size === 0)) {
      day = { since: time, done: new Set(), pending: new Set() };
      days.set(student, day);
    }
    return day;
  }

  return {
    claim(student, question) {
      const day = dayOf(student);
      if (day.done.has(question) || day.pending.has(question)) return true;
      if (day.done.size + day.pending.size >= perDay) return false;
      day.pending.add(question);
      return true;
    },

    settle(student, question, kept) {
      const day = days.get(student);
      if (!day || !day.pending.delete(question)) return;
      if (kept) day.done.add(question);
    }
  };
}
