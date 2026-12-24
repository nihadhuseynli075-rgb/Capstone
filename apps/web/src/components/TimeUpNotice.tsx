import { useCallback, useEffect, useRef, useState } from "react";
import { deadlineOf, papersToHandIn, subscribeToPapers, type ActiveTest } from "../lib/examSession";
import { fill } from "../features/friends/fill";
import { handInTimeUpPapers, isOffline, type LateHandIn } from "../lib/lateHandIn";
import { useLanguage } from "../lib/i18n";
import { paperTitle, testErrorText } from "../lib/testText";
import { announceNewHistory, submitTest } from "../services/testsApi";

/** How often a paper that could not be sent is tried again, and one that is running out is looked for. */
const LOOK_AGAIN_MS = 30_000;

/**
 * Hands in the papers whose time ran out while the student was not on the exam
 * page, from whatever page they are on, and says what became of them.
 *
 * A timed paper left until its time was over used to be refused and thrown
 * away with its answers, also when only the connection had been gone for a
 * minute (A01 of the 23 Dec 2026 hunt). It is sent again by itself when the
 * connection is back, when the page is looked at again, and every half minute.
 * `userId` is the student signed in, null for a guest, and `path` the page on
 * screen.
 */
export function TimeUpNotice({ userId, path }: { userId: string | null; path: string }) {
  const { t, tn } = useLanguage();
  // Where a new test is started, so no link to it is needed there.
  const inBuilder = path === "/build";
  const [notices, setNotices] = useState<Array<{ test: ActiveTest["test"]; outcome: LateHandIn }>>([]);
  // Refused for a reason that waiting does not change, such as an ended
  // sign-in: tried again only when the student comes back to the page or asks.
  const refused = useRef(new Set<string>());
  const wantedBy = useRef<object | null>(null);

  const look = useCallback(async (): Promise<void> => {
    const run = wantedBy.current;
    if (run === null) return;
    const wanted = () => wantedBy.current === run;

    await handInTimeUpPapers({
      send: submitTest,
      skip: refused.current,
      wanted,
      report: ({ test }, outcome) => {
        if (typeof outcome === "object" && !isOffline(outcome)) refused.current.add(test.id);
        setNotices((current) => [...current.filter((notice) => notice.test.id !== test.id), { test, outcome }]);
        // The history on the page, if there is one, is read again.
        if (outcome === "sent") announceNewHistory();
      }
    });
    if (!wanted()) return;

    // Sent from another tab meanwhile: that is where it is said.
    const left = new Set(papersToHandIn().map((paper) => paper.test.id));
    setNotices((current) =>
      current.every(({ test, outcome }) => typeof outcome !== "object" || left.has(test.id))
        ? current
        : current.filter(({ test, outcome }) => typeof outcome !== "object" || left.has(test.id))
    );
  }, []);

  const lookAgain = useCallback(() => {
    refused.current.clear();
    void look();
  }, [look]);

  useEffect(() => {
    wantedBy.current = {};
    refused.current.clear();
    setNotices([]);

    let timer = 0;
    const lookAndWait = () => {
      window.clearTimeout(timer);
      void look();
      // At the moment the next paper runs out, if that is soon.
      const now = Date.now();
      const soon = papersToHandIn(now + LOOK_AGAIN_MS).map((paper) => (deadlineOf(paper) ?? now) - now);
      timer = window.setTimeout(lookAndWait, Math.min(LOOK_AGAIN_MS, ...soon.filter((wait) => wait > 0)));
    };
    const onShown = () => {
      if (!document.hidden) lookAgain();
    };

    lookAndWait();
    const stop = subscribeToPapers(lookAndWait);
    window.addEventListener("online", lookAgain);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      wantedBy.current = null;
      window.clearTimeout(timer);
      stop();
      window.removeEventListener("online", lookAgain);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [userId, look, lookAgain]);

  // Said, and seen: the student has opened the result.
  useEffect(() => {
    setNotices((current) => current.filter(({ test }) => path !== `/results/${test.id}`));
  }, [path]);

  // Always here, so that what turns up in it is read out.
  return (
    <div role="status" className="time-up-notices">
      {notices.map(({ test, outcome }) => (
        <section className="resume-banner" key={test.id} aria-label={noticeTitle(test, outcome)}>
          <div>
            <strong>{noticeTitle(test, outcome)}</strong>
            <p>{noticeText(paperTitle(test, t, tn), outcome)}</p>
          </div>

          {outcome === "sent" ? (
            <a href={`#/results/${test.id}`}>{t("exam.seeResult")}</a>
          ) : outcome === "refused" || outcome === "gone" ? (
            !inBuilder && <a href="#/build">{t("exam.newTest")}</a>
          ) : (
            <button type="button" className="primary-button" onClick={lookAgain}>
              {t("exam.retry")}
            </button>
          )}
        </section>
      ))}
    </div>
  );

  function noticeTitle(test: ActiveTest["test"], outcome: LateHandIn): string {
    return outcome === "gone" ? paperTitle(test, t, tn) : t("exam.expiredTitle");
  }

  function noticeText(title: string, outcome: LateHandIn): string {
    if (outcome === "gone") return t("exam.gone");
    if (outcome === "sent") return fill(t("exam.expiredSent"), { title });
    if (outcome === "refused") {
      return fill(t("exam.expiredBody"), { title }) + (inBuilder ? ` ${t("exam.expiredStartBelow")}` : "");
    }
    return isOffline(outcome) ? t("exam.timeUpSafe") : fill(t("exam.timeUpFailed"), { reason: testErrorText(outcome.cause, t) });
  }
}
