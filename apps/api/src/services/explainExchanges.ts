import { explainLimits, type ExplainTurn } from "@grade9/shared";

/**
 * What the API remembers of each student's exchange about one question
 * (Explain with AI), so that nothing the browser says can change it.
 *
 * The exchange used to live in the browser alone, and went back with every
 * follow-up. Whatever came back was then taken as the model's own earlier
 * words: a reply made up there skipped the harmful-content check, and the
 * limit of replies per question was only a count the browser kept, so a
 * request that said "nothing asked yet" was a fresh five (BUG-045, 26 Nov
 * 2026). Now the API keeps the replies it gave, puts exactly those to the
 * model, and counts them itself.
 *
 * A reply is kept only once it has been checked and given, so a turn that
 * ends in a refusal or a failure is not one of the five. One turn at a time
 * for each question: two at once would both read the same count.
 *
 * Kept in memory, like the limits beside it, so a restart forgets it. An
 * exchange is a few kilobytes, and what is kept is bounded in two ways: one
 * left alone for a day is dropped, and there is room for `maxKept` at most.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** One turn of an exchange, held open until it ends. */
export interface ExplainSlot {
  /** The exchange so far as the API kept it. A copy: changing it changes nothing that is kept. */
  readonly turns: ExplainTurn[];
  /**
   * Ends the turn, keeping the reply it produced or, with null, nothing. Only
   * the first call does anything, so a turn cannot be ended on somebody
   * else's behalf by ending it again.
   */
  end(reply: ExplainTurn | null): void;
}

/** A turn to go ahead with, or why there is not one: five replies already, or another turn in progress. */
export type ExplainClaim = { slot: ExplainSlot } | { refused: "full" | "busy" };

export interface ExplainExchanges {
  claim(key: string): ExplainClaim;
}

export interface ExplainExchangeOptions {
  now?: () => number;
  /** How long an exchange nobody has touched is kept. */
  keepMs?: number;
  /** The most exchanges held at once. */
  maxKept?: number;
  /** Replies one question can have. */
  maxTurns?: number;
}

interface Kept {
  turns: ExplainTurn[];
  busy: boolean;
  touchedAt: number;
}

export function createExplainExchanges({
  now = Date.now,
  keepMs = DAY_MS,
  maxKept = 1000,
  maxTurns = explainLimits.maxTurns
}: ExplainExchangeOptions = {}): ExplainExchanges {
  // In the order the exchanges were last touched, oldest first: an exchange
  // is taken out and put back at the end each time a turn of it ends.
  const kept = new Map<string, Kept>();

  /** Forgets what nobody has touched for `keepMs`, so the map cannot grow without end. A turn in progress stays. */
  function forgetStale(at: number): void {
    for (const [key, entry] of kept) {
      if (!entry.busy && at - entry.touchedAt >= keepMs) kept.delete(key);
    }
  }

  /** Makes room for one more by letting go of the one left alone longest, never one in progress. */
  function makeRoom(): void {
    while (kept.size >= maxKept) {
      const oldest = [...kept].find(([, entry]) => !entry.busy)?.[0];
      if (oldest === undefined) return;
      kept.delete(oldest);
    }
  }

  return {
    claim(key) {
      forgetStale(now());

      const existing = kept.get(key);
      if (existing?.busy) return { refused: "busy" };
      if (existing && existing.turns.length >= maxTurns) return { refused: "full" };

      let entry = existing;
      if (!entry) {
        makeRoom();
        entry = { turns: [], busy: false, touchedAt: now() };
        kept.set(key, entry);
      }
      entry.busy = true;

      const claimed = entry;
      let ended = false;

      return {
        slot: {
          turns: claimed.turns.map((turn) => ({ ...turn })),
          end(reply) {
            if (ended) return;
            ended = true;

            claimed.busy = false;
            if (reply) claimed.turns.push({ question: reply.question, reply: reply.reply });
            claimed.touchedAt = now();

            // Put back at the end, as the one touched last; one that holds
            // nothing is not worth keeping.
            kept.delete(key);
            if (claimed.turns.length > 0) kept.set(key, claimed);
          }
        }
      };
    }
  };
}
