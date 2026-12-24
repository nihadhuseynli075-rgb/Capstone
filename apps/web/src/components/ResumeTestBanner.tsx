import { useEffect, useState } from "react";
import { navigate } from "../app/router";
import { clearActiveTest, deadlineOf, paperToResume, subscribeToPapers, type ActiveTest } from "../lib/examSession";
import { findHandIn, mustAskFirst } from "../lib/handedIn";
import { useLanguage } from "../lib/i18n";
import { paperTitle } from "../lib/testText";
import { fetchAttempt } from "../services/testsApi";

/** How often a page with no test to offer looks again: a tab that crashed says nothing when it goes. */
const LOOK_AGAIN_MS = 30_000;

/**
 * The way back to a test left part way through.
 *
 * Leaving a test keeps the paper and the answers in the tab, but nothing led
 * back to them: the only way in was typing #/exam, and starting a new test
 * replaced the old one without a word. The dashboard, the builder and the lists
 * of student-made tests show this whenever a paper is waiting, and say what starting another one does to it.
 *
 * A timed paper whose time is over is not offered: it is handed in by itself,
 * and TimeUpNotice, on every page, says so. A paper handed in and left while it
 * was being marked is still offered, since that hand-in can fail. Whether it
 * is marked by now is asked first, and of an old paper whether the API still
 * has it: one that is gone is said to be, once, and dropped.
 */
export function ResumeTestBanner() {
  const { t, tn } = useLanguage();

  const [paper, setPaper] = useState<ActiveTest | null>(paperToResume);

  // Always read again: a pause, a resume or a hand-in in another tab changes
  // the paper, another one can come while this is on screen (a test whose
  // start took long, or one left behind by a tab that has closed), and the
  // time of this one can run out.
  const timeUp = paper === null || paper.pausedAt !== undefined ? null : deadlineOf(paper);
  const waiting = paper === null;
  useEffect(() => {
    const look = () => setPaper(paperToResume());
    const stop = subscribeToPapers(look);
    const timer = waiting ? window.setInterval(look, LOOK_AGAIN_MS) : undefined;
    const atEnd = timeUp === null ? undefined : window.setTimeout(look, timeUp - Date.now());
    return () => {
      stop();
      window.clearInterval(timer);
      window.clearTimeout(atEnd);
    };
  }, [waiting, timeUp]);

  // A paper already sent in, from before this page was opened: what became of
  // it. Nothing is offered until that is known.
  const sentId = paper?.handedInAt === undefined ? null : paper.test.id;
  const askId = paper !== null && mustAskFirst(paper) ? paper.test.id : null;
  const [gone, setGone] = useState<ActiveTest["test"] | null>(null);
  const [asked, setAsked] = useState<{ testId: string; state: "marking" | "open" } | null>(null);
  useEffect(() => {
    if (askId === null) return;
    let wanted = true;
    void findHandIn(() => fetchAttempt(askId), {
      wanted: () => wanted,
      onMarking: () => setAsked({ testId: askId, state: "marking" })
    }).then((found) => {
      if (found === "open") setAsked({ testId: askId, state: "open" });
      if (found !== "marked" && found !== "gone") return;
      if (found === "gone" && paper !== null) setGone(paper.test);
      // The result is in the history, or the test is gone; there is nothing left to resume.
      clearActiveTest(askId);
      setPaper(null);
    });
    return () => {
      wanted = false;
    };
  }, [askId]);

  const goneNotice = gone && (
    <section className="resume-banner" aria-label={paperTitle(gone, t, tn)}>
      <div role="status">
        <strong>{paperTitle(gone, t, tn)}</strong>
        <p>{t("exam.gone")}</p>
      </div>
    </section>
  );

  if (!paper) return goneNotice;
  const sent = sentId === null ? null : asked?.testId === sentId ? asked.state : "asking";
  if (sent === "asking") return goneNotice;

  // The paper's name in the site language, as the exam page shows it.
  const title = paperTitle(paper.test, t, tn);

  if (sent === "marking") {
    return (
      <section className="resume-banner" aria-label={title}>
        <div role="status">
          <strong>{title}</strong>
          <p>{t("results.stillSaving")}</p>
        </div>
      </section>
    );
  }

  const total = paper.test.questions.length;
  const answered = paper.test.questions.filter(
    (question) => (paper.answers[question.id] ?? "").trim().length > 0
  ).length;

  return (
    <>
      {goneNotice}
      <section className="resume-banner" aria-label={t("exam.resumeTitle")}>
        <div>
          <strong>{t("exam.resumeTitle")}</strong>
          {/* Counted by the paper's length, since the noun after "of" agrees with
              it in Russian: "из 21 вопроса", "из 25 вопросов". */}
          <p>{tn("exam.resumeBody", total, { title, answered })}</p>
          <p className="field-hint">{t("exam.resumeDeleted")}</p>
        </div>

        <button type="button" className="primary-button" onClick={() => navigate("/exam")}>
          {t("exam.resume")}
        </button>
      </section>
    </>
  );
}
