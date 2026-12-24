import { useId, useMemo, useRef, useState } from "react";
import { explainLimits } from "@grade9/shared";
import { hasWord, isAzerbaijani, MathText } from "../../components/MathText";
import { replyParagraphs, withoutMarkdown, type ReplyPiece } from "../../components/replyMath";
import { askingNow, loadExplained, saveExplained, type ShownTurn } from "../../lib/examSession";
import { useLanguage, type TranslationKey } from "../../lib/i18n";
import { testErrorText } from "../../lib/testText";
import { ApiError } from "../../services/apiClient";
import { explainQuestion } from "../../services/testsApi";
import { fill } from "../friends/fill";

/** A failure to explain, in the site language. The API's own codes are worded here. */
function explainErrorText(cause: unknown, t: (key: TranslationKey) => string): string {
  if (cause instanceof ApiError) {
    if (cause.code === "ai-declined") return t("ai.declined");
    // Asked before the page was left and reopened: that reply is still on its way.
    if (cause.code === "explain-busy") return t("ai.busy");
    if (cause.code === "too-many-explanations") return t("ai.tooMany");
    // The API counts the replies a question gets. Asked again after the page
    // was left and reopened, a question that has had its five says so.
    if (cause.code === "explain-full") return t("ai.full");
    if (cause.code === "ai-unavailable") return t("ai.unavailable");
    // Told apart so a student (and whoever they show it to) can see whether
    // the AI's own allowance ran out or something failed (29 Nov 2026).
    if (cause.code === "ai-limit") return t("ai.limit");
    if (cause.code === "ai-error") return t("ai.error");
    if (cause.code === "explain-daily-limit") return t("ai.dailyLimit");
    if (cause.code === "submission-in-progress") return t("test.errStillMarking");
  }
  return testErrorText(cause, t, "test.errNotSubmitted");
}

/**
 * One paragraph of a reply. Formulas the model marked as LaTeX are typeset by
 * KaTeX as written (components/replyMath.ts); the prose around them, with any
 * maths in the bank's plain notation (3/4, x²), is set out by MathText as the
 * question is.
 *
 * `inAzerbaijani` is about the whole reply, since one line, or the words between
 * two formulas, may have no letter that shows it. "10-a" is then "to 10" in a
 * line with words ("Onu 10-a vurun"), and still 10 minus a in "b = 10-a".
 */
function ReplyLine({ pieces, subjectId, inAzerbaijani }: { pieces: ReplyPiece[]; subjectId?: string; inAzerbaijani: boolean }) {
  const words = pieces.map((piece) => (piece.kind === "text" ? piece.text : "")).join("");
  const azerbaijani = inAzerbaijani && hasWord(words);
  // A line with no formula is shown exactly as before the formulas were read.
  if (pieces.every((piece) => piece.kind === "text")) {
    return <MathText text={words} subjectId={subjectId} azerbaijani={azerbaijani} />;
  }
  return (
    <>
      {pieces.map((piece, index) => {
        if (piece.kind === "math") {
          return (
            <span
              key={index}
              className={piece.display ? "math-display" : "math-inline"}
              dangerouslySetInnerHTML={{ __html: piece.html }}
            />
          );
        }
        // Only a space between two formulas: kept, and widened, so "$x = 2$ $y = 3$"
        // never reads as the one formula x = 2y = 3.
        const between = pieces[index - 1]?.kind === "math" && pieces[index + 1]?.kind === "math";
        if (between && piece.text.trim() === "") {
          return (
            <span key={index} className="math-gap">
              {piece.text}
            </span>
          );
        }
        // Not told that it is maths: the one-letter rule is for an option ("x"),
        // not for a word between two formulas ("$x$ a $y$"). A language subject
        // is passed on, so 1/2 or 24/7 stays as typed there.
        const afterFormula = pieces[index - 1]?.kind === "math";
        return (
          <MathText
            key={index}
            text={piece.text}
            subjectId={subjectId === "math" ? undefined : subjectId}
            afterFormula={afterFormula}
            azerbaijani={azerbaijani}
          />
        );
      })}
    </>
  );
}

/** A reply as paragraphs, with the maths in it typeset. */
function Reply({ text, subjectId }: { text: string; subjectId?: string }) {
  const paragraphs = useMemo(
    () => replyParagraphs(text).map(withoutMarkdown).filter((pieces) => pieces.length > 0),
    [text]
  );
  const inAzerbaijani = isAzerbaijani(text);
  return (
    <div className="ask-ai-reply">
      {paragraphs.map((pieces, index) => (
        <p key={index}>
          <ReplyLine pieces={pieces} subjectId={subjectId} inAzerbaijani={inAzerbaijani} />
        </p>
      ))}
    </div>
  );
}

/** The drawing of a reply by itself, for the tests: it needs no request. */
export { Reply as AskAiReply };

/**
 * The AI's comment on a written answer. In maths it is drawn as an explanation
 * is, since the marker may write $x^2$ although it is asked not to. In a
 * language test it stays as written: "3/5" there is a mark, not a fraction.
 */
export function WrittenFeedback({ text, subjectId }: { text: string; subjectId?: string }) {
  return subjectId === "math" ? <Reply text={text} subjectId={subjectId} /> : <>{text}</>;
}

/**
 * "Explain with AI" under a mistake (session of 25 Nov 2026): the AI (Gemini or ChatGPT) says
 * what was wrong and why the right answer is right, and the student can ask
 * about what they still do not follow.
 *
 * What is shown of the exchange is kept in this tab, for this student only,
 * so a reload or a way back to the result shows it again (loadExplained). The
 * API keeps its own copy of the replies, which is what the next reply follows
 * on from, and counts them: nothing is sent back to it. When it has fewer
 * than the page shows (it was restarted), the page says so above the reply.
 */
export function AskAi({
  attemptId,
  position,
  number,
  subjectId
}: {
  attemptId: string;
  position: number;
  /** The question's number as the page shows it ("Q4"). */
  number: number;
  subjectId?: string;
}) {
  const { language, t } = useLanguage();
  const id = useId();
  const [turns, setTurns] = useState<ShownTurn[]>(() => loadExplained(attemptId, position));
  const [ask, setAsk] = useState("");
  const [waiting, setWaiting] = useState(false);
  // Set as the request goes, ahead of the state, so a second press in the
  // same moment does not pay for a second reply.
  const waitingRef = useRef(false);
  const [error, setError] = useState<unknown>(null);
  // Only one request at a time, so this is the exchange as it is on the page.
  const shown = useRef(turns);

  async function send(question: string) {
    if (waitingRef.current) return;
    waitingRef.current = true;
    setWaiting(true);
    setError(null);
    const askedBy = askingNow();
    try {
      const { reply, earlier } = await explainQuestion(attemptId, { position, language, question });
      // An API that predates it does not say, and then nothing is said here.
      const forgotten = typeof earlier === "number" && earlier < shown.current.length;
      const turn: ShownTurn = { question, reply: reply.slice(0, explainLimits.maxReply), ...(forgotten ? { forgotten } : {}) };
      shown.current = [...shown.current, turn];
      setTurns(shown.current);
      saveExplained(askedBy, attemptId, position, turn);
      // Only the words that were sent: the next question may have been typed
      // while this one was being answered.
      setAsk((current) => (current.trim() === question ? "" : current));
    } catch (cause) {
      setError(cause);
    } finally {
      waitingRef.current = false;
      setWaiting(false);
    }
  }

  const started = turns.length > 0;
  const full = turns.length >= explainLimits.maxTurns;

  return (
    <div className="ask-ai">
      {!started && (
        <button
          type="button"
          className="ghost-button ask-ai-open"
          aria-label={fill(t("ai.explainAria"), { n: String(number) })}
          aria-disabled={waiting || undefined}
          onClick={() => void send("")}
        >
          {t(waiting ? "ai.thinking" : "ai.explain")}
        </button>
      )}

      {/* Polite, so each reply is read out when it arrives. */}
      <div aria-live="polite">
        {turns.map((turn, index) => (
          <div key={index} className="ask-ai-turn">
            {turn.question && (
              <p className="ask-ai-question">
                <strong>{t("ai.you")} </strong>
                {turn.question}
              </p>
            )}
            {turn.forgotten && <p className="ask-ai-note">{t("ai.forgotten")}</p>}
            <Reply text={turn.reply} subjectId={subjectId} />
          </div>
        ))}
        {started && <p className="ask-ai-note">{t("ai.note")}</p>}
        {started && full && <p className="ask-ai-note">{t("ai.full")}</p>}
      </div>

      {error !== null && (
        <p className="error-banner" role="alert">
          {explainErrorText(error, t)}
        </p>
      )}

      {started && !full && (
        <form
          className="ask-ai-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (ask.trim()) void send(ask.trim());
          }}
        >
          <label htmlFor={`${id}-ask`}>{t("ai.askLabel")}</label>
          <div className="ask-ai-row">
            <input
              id={`${id}-ask`}
              type="text"
              value={ask}
              maxLength={explainLimits.maxQuestion}
              placeholder={t("ai.askPlaceholder")}
              autoComplete="off"
              onChange={(event) => setAsk(event.currentTarget.value)}
            />
            <button type="submit" className="ghost-button" disabled={!ask.trim()} aria-disabled={waiting || undefined}>
              {t(waiting ? "ai.thinking" : "ai.send")}
            </button>
          </div>
          <p className="ask-ai-note">{t("ai.privacy")}</p>
        </form>
      )}
    </div>
  );
}
