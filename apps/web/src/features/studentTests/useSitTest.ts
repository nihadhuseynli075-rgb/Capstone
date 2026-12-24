import { useEffect, useRef, useState } from "react";
import { navigate } from "../../app/router";
import { isStillOpen, loadActiveTest, saveStartedTest } from "../../lib/examSession";
import { useLanguage } from "../../lib/i18n";
import { peekIdentity } from "../../lib/studentKey";
import { paperTitle } from "../../lib/testText";
import { startStudentTest } from "../../services/testsApi";

/**
 * Starting a sitting of a student-made test from any list of them: asks the
 * API for the paper, puts it where the exam page reads a test it is given, and
 * goes there, as the test builder does with a test drawn from the bank.
 *
 * `starting` is the test being started, so its button can say so and every
 * other one waits; `error` is the last failure, for the list to show.
 */
export function useSitTest() {
  const { language, t, tn } = useLanguage();
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  // Whether the list is still on screen when the test arrives: one that takes
  // long must not open over the page the student has gone to since.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  /** Asks before a test the student is in the middle of is replaced, in the words of its box (ResumeTestBanner). */
  function mayReplace(): boolean {
    const paper = loadActiveTest();
    if (!paper || !isStillOpen(paper, Date.now())) return true;

    const total = paper.test.questions.length;
    const answered = paper.test.questions.filter((item) => (paper.answers[item.id] ?? "").trim().length > 0).length;
    const body = tn("exam.resumeBody", total, { title: paperTitle(paper.test, t, tn), answered });
    return window.confirm(`${t("exam.resumeTitle")}\n\n${body}`);
  }

  async function sit(testId: string): Promise<void> {
    if (!mayReplace()) return;
    const { userId } = peekIdentity();
    setStarting(testId);
    setError(null);
    try {
      const response = await startStudentTest(testId, language);
      const active = {
        test: response.test,
        startedAt: Date.now(),
        short: response.short,
        requestedCount: response.requestedCount,
        answers: {},
        currentIndex: 0
      };
      if (saveStartedTest(active, { here: here.current, userId })) navigate("/exam");
    } catch (cause) {
      setError(cause);
      setStarting(null);
    }
  }

  return { sit, starting, error };
}
