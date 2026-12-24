import { useEffect, useState } from "react";
import { navigate } from "../app/router";
import { fill } from "../features/friends/fill";
import {
  clearActiveTest,
  closesAt,
  deadlineOf,
  dropPastPaper,
  loadActiveTest,
  paperToOffer,
  subscribeToPapers,
  type ActiveTest
} from "../lib/examSession";
import { findHandIn } from "../lib/handedIn";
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
 * A timed paper left until its time ran out is not offered. The API refuses
 * it, so resuming it only ever led to being told the time was up. The banner
 * says so at once instead, points to a new test, and forgets the paper. On the
 * builder (`inBuilder`) the new test is started right below, so it says that
 * rather than offering a button to the page it is on. A paper handed in on
 * time and left while it was being marked is still offered: if that hand-in
 * fails, resuming sends it again, and the API takes it. Whether it is marked
 * by now is asked first. Its hand-in may also never have reached the API, so
 * once its time is up the box says that rather than "in progress".
 */
export function ResumeTestBanner({ inBuilder = false }: { inBuilder?: boolean }) {
  const { t, tn } = useLanguage();

  const [paper, setPaper] = useState<ActiveTest | null>(() => loadActiveTest());
  const [now, setNow] = useState(() => Date.now());
  const closing = paper === null ? null : closesAt(paper);
  const expired = closing !== null && now >= closing;

  // A banner left on screen while the time runs out stops offering the paper then.
  const timeUp = paper === null || paper.pausedAt !== undefined ? null : deadlineOf(paper);
  useEffect(() => {
    if (closing === null || expired) return;
    const next = timeUp !== null && now < timeUp ? timeUp : closing;
    const timer = window.setTimeout(() => setNow(Date.now()), next - Date.now());
    return () => window.clearTimeout(timer);
  }, [closing, timeUp, expired, now]);

  // Nothing can be done with the paper now, so it is not kept to be met again
  // on the next visit, unless another tab goes on with it.
  useEffect(() => {
    if (expired && paper) setPaper(dropPastPaper(paper));
  }, [expired, paper]);

  // Another paper can come while this is on screen: a test whose start took
  // long, or one left behind by a tab that has closed.
  const waiting = paper === null;
  useEffect(() => {
    const look = () => setPaper(paperToOffer);
    const stop = subscribeToPapers(look);
    const timer = waiting ? window.setInterval(look, LOOK_AGAIN_MS) : undefined;
    return () => {
      stop();
      window.clearInterval(timer);
    };
  }, [waiting]);

  // A paper already sent in, from before this page was opened: what became of
  // it. Nothing is offered until that is known.
  const sentId = paper?.handedInAt === undefined ? null : paper.test.id;
  const [asked, setAsked] = useState<{ testId: string; state: "marking" | "open" } | null>(null);
  useEffect(() => {
    if (sentId === null) return;
    let wanted = true;
    void findHandIn(() => fetchAttempt(sentId), {
      wanted: () => wanted,
      onMarking: () => setAsked({ testId: sentId, state: "marking" })
    }).then((found) => {
      if (found === "open") setAsked({ testId: sentId, state: "open" });
      if (found !== "marked") return;
      // The result is in the history; there is nothing left to resume.
      clearActiveTest(sentId);
      setPaper(null);
    });
    return () => {
      wanted = false;
    };
  }, [sentId]);

  if (!paper) return null;
  const sent = sentId === null ? null : asked?.testId === sentId ? asked.state : "asking";
  if (sent === "asking") return null;

  // The paper's name in the site language, as the exam page shows it.
  const title = paperTitle(paper.test, t, tn);

  if (expired) {
    return (
      <section className="resume-banner" aria-label={t("exam.expiredTitle")}>
        <div>
          <strong>{t("exam.expiredTitle")}</strong>
          <p>
            {fill(t("exam.expiredBody"), { title })}
            {inBuilder && ` ${t("exam.expiredStartBelow")}`}
          </p>
        </div>

        {!inBuilder && (
          <button type="button" className="primary-button" onClick={() => navigate("/build")}>
            {t("exam.newTest")}
          </button>
        )}
      </section>
    );
  }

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

  if (sent !== null && timeUp !== null && now >= timeUp) {
    return (
      <section className="resume-banner" aria-label={t("exam.unsentTitle")}>
        <div>
          <strong>{t("exam.unsentTitle")}</strong>
          <p>{fill(t("exam.unsentBody"), { title })}</p>
        </div>

        <button type="button" className="primary-button" onClick={() => navigate("/exam")}>
          {t("exam.retry")}
        </button>
      </section>
    );
  }

  const total = paper.test.questions.length;
  const answered = paper.test.questions.filter(
    (question) => (paper.answers[question.id] ?? "").trim().length > 0
  ).length;

  return (
    <section className="resume-banner" aria-label={t("exam.resumeTitle")}>
      <div>
        <strong>{t("exam.resumeTitle")}</strong>
        {/* Counted by the paper's length, since the noun after "of" agrees with
            it in Russian: "из 21 вопроса", "из 25 вопросов". */}
        <p>{tn("exam.resumeBody", total, { title, answered })}</p>
      </div>

      <button type="button" className="primary-button" onClick={() => navigate("/exam")}>
        {t("exam.resume")}
      </button>
    </section>
  );
}
