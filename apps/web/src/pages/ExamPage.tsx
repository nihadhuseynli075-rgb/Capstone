import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canPause, decodeAnswerSet, encodeAnswerSet, writtenAnswerMaxLength } from "@grade9/shared";
import { MathText } from "../components/MathText";
import { PassageText, PromptText } from "../components/PromptText";
import { QuestionImage } from "../components/QuestionImage";
import { navigate, replaceRoute, setLeaveGuard } from "../app/router";
import { useAuth } from "../features/auth/AuthContext";
import { SignInToFinishButton } from "../features/auth/SignInToFinishButton";
import { fill } from "../features/friends/fill";
import {
  answersToSend,
  clearActiveTest,
  deadlineOf,
  forgetResultsDue,
  hasNoRoomFor,
  holdPaper,
  isTimeUp,
  loadActiveTest,
  loadLastResult,
  markHandedIn,
  markResultsDue,
  outlastsTab,
  saveActiveTest,
  saveLastResult,
  savePause,
  saveProgress,
  secondsLeftOn,
  secondsTaken,
  takeActiveTest,
  takeResultsDue,
  type ActiveTest
} from "../lib/examSession";
import {
  STILL_MARKING_MAX_WAIT_MS,
  STILL_MARKING_RETRY_MS,
  findHandIn,
  isGone,
  isStillMarking,
  mustAskFirst,
  pauseSurelyStands
} from "../lib/handedIn";
import { useLanguage } from "../lib/i18n";
import { peekIdentity } from "../lib/studentKey";
import { difficultyLabel, formatCount, paperTitle, testErrorText, topicLabel } from "../lib/testText";
import { questionLang, subjectLang } from "../lib/textLang";
import { ApiError } from "../services/apiClient";
import { fetchAttempt, isAccountNotReady, isNotYours, setTestPaused, submitTest, type HandedIn } from "../services/testsApi";

/** How often a paper whose time is over, and that did not get through, is sent again by itself. */
const SEND_AGAIN_MS = 30_000;

/**
 * Refusals that no amount of resending changes: out of time (only from an API
 * that still refuses late tests), or a paper that is not this student's (a 403)
 * or no longer exists (isGone; any other 404 can be a server that is broken).
 * Offering "try again" for these only strands the student on a paper they
 * cannot put down.
 *
 * Not a 403 that only says the account is not ready yet (isAccountNotReady):
 * a new account still to give its year, or a paper sat as a guest that the
 * account has not taken over yet. submitTest has already tried it as the
 * guest; whatever is left is put right by finishing signing in, and the paper
 * and the answers must still be there when it is. A "not-yours" that comes
 * back with no guest key left has already been tried once more as the
 * account, in case the claim moved the paper meanwhile, so it is final.
 */
function isFinalRefusal(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return false;
  if (isAccountNotReady(cause)) return false;
  return cause.code === "time-expired" || cause.status === 403 || isGone(cause);
}

function statusOf(cause: unknown): number | null {
  return cause instanceof ApiError ? cause.status : null;
}

/** Words as a teacher would count them: runs of letters or digits, in any script. */
function wordCount(text: string): number {
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
}

/**
 * How long a written answer gets before its length is shown against the limit.
 * Most answers are a few hundred characters, and a count of those out of
 * 4,000 would only be in the way.
 */
const LENGTH_SHOWN_FROM = 0.8 * writtenAnswerMaxLength;

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function ExamPage() {
  const { language, t, tn } = useLanguage();
  const { user } = useAuth();
  const [active, setActive] = useState<ActiveTest | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [currentIndex, setCurrentIndex] = useState(0);

  // Whether the student has opened or closed a reading passage's text on a
  // narrow screen, by question. Absent means as it starts: open on the first
  // question about the text, closed on the rest (see passageOpen below).
  const [passageToggled, setPassageToggled] = useState<Record<string, boolean>>({});

  // The question whose written answer a paste or typing last took over the
  // length limit, so the note saying it was cut shows under that one.
  const [cutQuestion, setCutQuestion] = useState<string | null>(null);
  // Set just before the box cuts what is going in, so the change the cut makes
  // keeps the note; and while an input method is composing, since what it
  // will put in is not known until it has finished.
  const cutPendingRef = useRef(false);
  const composingRef = useRef(false);

  const [now, setNow] = useState(() => Date.now());
  // The failure, and whether the timer sent it, rather than a sentence: the
  // sentence is put together when shown, in whatever language the site is in.
  const [error, setError] = useState<{ cause: unknown; timeUp: boolean; noRoom?: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Set while the paper waits for another hand-in of it to finish marking
  // (see isStillMarking), so the student is told why nothing has happened yet.
  const [stillMarking, setStillMarking] = useState(false);

  // Set when the server will never accept this paper, however many times it is
  // offered. Retrying is then the one thing not to suggest.
  const [dead, setDead] = useState(false);

  // Auto-submit and a manual click can race; this makes sure only one wins.
  const submittedRef = useRef(false);

  /*
   * The account the paper is the student's under, and whether its sign-in has
   * ended since (signed out in another tab, or ended by the server). The
   * saved copy is dropped then, on purpose, for shared computers, and the
   * server takes the paper from nobody else: the page says so at once, keeps
   * the answers on screen, and offers to sign in again.
   */
  const userId = user?.id ?? null;
  const paperUserRef = useRef(userId);
  const signInEnded = userId === null && paperUserRef.current !== null;
  const signInEndedRef = useRef(false);
  const lostSignInRef = useRef(false);
  const signInEndedBoxRef = useRef<HTMLDivElement>(null);

  // Whether this page is still open. A paper waiting to be sent again is not
  // sent again once the student has gone elsewhere, minutes later and from a
  // page they left: it stays saved, for the builder to offer to resume.
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Set once the paper is over - marked, found already marked, or refused for
  // good - and its saved copy cleared. Saving after that would put a finished paper
  // back, to be reopened on the next visit to this page.
  const closedRef = useRef(false);

  /*
   * The "finish now?" step. It used to be a window.confirm on the last
   * question only, so a student who had done what they could had to page to
   * the end to hand in (all three testers, Nov 2026). Now Finish test sits in
   * the header on every question, and asks here: how many are still blank,
   * with a way straight back to the first of them, or hand in anyway.
   */
  const finishDialogRef = useRef<HTMLDialogElement>(null);
  const [finishOpen, setFinishOpen] = useState(false);

  const paletteRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const stillMarkingRef = useRef<HTMLParagraphElement>(null);

  /*
   * The question's own heading, and whether the student has just asked for a
   * different question. Next, Previous and the palette used to swap the
   * question under a focus that stayed on the button, so a screen reader said
   * nothing at all and the student had to go back up to find out what was
   * now being asked. Only a move the student makes counts: resuming a paper
   * after a refresh restores the question without taking focus.
   */
  const promptRef = useRef<HTMLHeadingElement>(null);
  const movedRef = useRef(false);

  useEffect(() => {
    if (!movedRef.current) return;
    movedRef.current = false;
    promptRef.current?.focus({ preventScroll: true });
    promptRef.current?.scrollIntoView({ block: "nearest" });
    // A question too long for the screen is only brought to its end by that,
    // with its first line still under the pinned bar.
    const pinned = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    if (promptRef.current && promptRef.current.getBoundingClientRect().top < pinned - 1) {
      promptRef.current.scrollIntoView({ block: "start" });
    }
  }, [currentIndex]);

  // The pictures of the next two questions, so that they are there when the
  // student is, and do not push the answers down as they arrive.
  useEffect(() => {
    for (const next of active?.test.questions.slice(currentIndex + 1, currentIndex + 3) ?? []) {
      if (next.imageUrl) new Image().src = next.imageUrl;
    }
  }, [active?.test, currentIndex]);

  // The countdown fires once when it reaches zero and then leaves it alone.
  // Without this the timer retries the same failing request on every tick, so a
  // test the server will not accept turns into a request a second, for as long
  // as the page is left open. After it come the button, and a try every half
  // minute (see waitsToSend).
  const autoSubmitRef = useRef(false);

  useEffect(() => {
    // A paper left by a closed tab is taken up only when there is no result
    // of this tab's own to go on to.
    const own = loadActiveTest({ ownOnly: true });
    const due = own ? null : takeResultsDue();
    const stored = own ?? (due === null ? takeActiveTest() : null);
    // Nothing to sit, so this address is swapped for the builder rather than
    // left in the history: Back from the results of a finished test lands
    // here, and adding a step each time made it a trap that never went further.
    // A paper handed in while this page was not on screen goes on to its
    // results instead (see markResultsDue below): the year-of-birth step takes
    // the place of every page, and the hand-in itself can be what brings it up.
    if (!stored) {
      if (due === null) {
        replaceRoute("/build");
      } else {
        replaceRoute(loadLastResult()?.attemptId === due ? "/results" : `/results/${due}`);
      }
      return;
    }
    setActive(stored);
    setAnswers(stored.answers);
    setCurrentIndex(stored.currentIndex);

    // Sent in before this page was opened (a reload while it was being
    // marked): what became of it, before the student goes on with a paper
    // that is already handed in. An old one may be gone (see mustAskFirst).
    if (!mustAskFirst(stored)) return;
    let wanted = true;
    void findHandIn(() => fetchAttempt(stored.test.id), {
      wanted: () => wanted && !submittedRef.current,
      onMarking: () => setStillMarking(true)
    }).then((found) => {
      if (found === "marked") showSavedResult(stored.test.id);
      else if (found !== null) setStillMarking(false);
      if (found === "gone") refuseForGood(stored.test.id, new ApiError("That test could not be found.", 404, undefined, "test-gone"));
    });
    return () => {
      wanted = false;
    };
  }, []);

  // Says that the paper is open here, so that no other tab offers it.
  const testId = active?.test.id;
  useEffect(() => (testId === undefined ? undefined : holdPaper(testId)), [testId]);

  /** Closes a paper that the server will never take, before it is handed in, and says why. */
  function refuseForGood(attemptId: string, cause: unknown) {
    submittedRef.current = true;
    closedRef.current = true;
    clearActiveTest(attemptId);
    setActive((current) => (current ? { ...current, pausedAt: undefined } : current));
    setDead(true);
    setError({ cause, timeUp: false });
  }

  /** On to the saved result of a paper that turns out to be marked already. */
  function showSavedResult(attemptId: string) {
    closedRef.current = true;
    clearActiveTest(attemptId);
    if (mountedRef.current) {
      forgetResultsDue();
      replaceRoute(`/results/${attemptId}`);
    } else {
      markResultsDue(attemptId);
    }
  }

  // Keep the saved progress in step with the answers and the question on
  // screen, so a refresh resumes exactly where the student was.
  useEffect(() => {
    if (!active || closedRef.current) return;

    try {
      saveProgress(active.test.id, answers, currentIndex);
    } catch {
      // A full or unavailable store only costs resuming after a refresh. The
      // paper is still here in memory and still submits.
    }
  }, [active, answers, currentIndex]);

  const deadline = useMemo(() => (active ? deadlineOf(active) : null), [active]);
  const paused = active?.pausedAt !== undefined;
  const secondsLeft = active ? secondsLeftOn(active, now) : null;

  /*
   * Pausing a timed custom test (Nihad's tester, 25 Nov 2026). The server is
   * asked first and the clock here only follows its answer: the time limit is
   * the server's, so a clock stopped on screen alone would run out unseen.
   * The figures come back with it, so a press whose answer was lost can be
   * made again without the two drifting apart.
   */
  const [pausing, setPausing] = useState(false);
  const [pauseError, setPauseError] = useState<"exam.pauseFailed" | "exam.resumeFailed" | "exam.resumeUnknown" | null>(
    null
  );
  const pauseErrorRef = useRef<HTMLParagraphElement>(null);
  const resumeRef = useRef<HTMLButtonElement>(null);
  const resumedRef = useRef(false);

  async function changePause(pause: boolean) {
    if (!active || pausing || submittedRef.current) return;
    setPausing(true);
    setPauseError(null);
    try {
      const state = await setTestPaused(active.test.id, pause);
      // Handed in meanwhile (the time ran out as it was pressed): nothing to stop.
      if (submittedRef.current) return;
      const at = Date.now();
      const clock = { pausedAt: state.paused ? at : undefined, pausedMs: state.pausedSeconds * 1000 };
      try {
        savePause(active.test.id, clock);
      } catch {
        // As for progress: it only costs a refresh knowing about the pause.
      }
      // The clock restarts from this moment, not from the last tick before it.
      setNow(at);
      resumedRef.current = !state.paused;
      setActive((current) => (current ? { ...current, ...clock } : current));
    } catch (cause) {
      if (submittedRef.current) return;
      const code = cause instanceof ApiError ? cause.code : null;

      // Handed in from another tab meanwhile: on to its result, as Finish does.
      if (code === "already-submitted") {
        submittedRef.current = true;
        showSavedResult(active.test.id);
        return;
      }

      // A paper that is gone, or not this student's. Not one whose time has
      // run out: Pause is refused in the last moments of a paper that can
      // still be handed in.
      if (isFinalRefusal(cause) && code !== "time-expired" && !signInEndedRef.current) {
        refuseForGood(active.test.id, cause);
        return;
      }

      setPauseError(pause ? "exam.pauseFailed" : pauseSurelyStands(cause) ? "exam.resumeFailed" : "exam.resumeUnknown");
    } finally {
      setPausing(false);
    }
  }

  // The bar with Pause is always on screen; the message, above the paper, is not.
  useEffect(() => {
    if (pauseError) pauseErrorRef.current?.scrollIntoView({ block: "nearest" });
  }, [pauseError]);

  // The button that was pressed goes away with the page it was on, so focus
  // goes to what the student needs next: Resume, and then the question.
  useEffect(() => {
    if (paused) resumeRef.current?.focus();
    else if (resumedRef.current) {
      resumedRef.current = false;
      promptRef.current?.focus({ preventScroll: true });
    }
  }, [paused]);

  const handleSubmit = useCallback(
    async (reason: "manual" | "time-up" | "again") => {
      if (!active || submittedRef.current) return;

      // Sent now it would only be refused as somebody else's.
      if (signInEndedRef.current) {
        signInEndedBoxRef.current?.scrollIntoView({ block: "center" });
        return;
      }

      submittedRef.current = true;
      setSubmitting(true);
      // Sent again by itself, the message stays until something changes, or it
      // would be read out every time.
      if (reason !== "again") setError(null);

      // Noted on the saved paper before it goes, so that a page opened later
      // asks what became of it first.
      markHandedIn(active.test.id, Date.now());

      const payload = answersToSend({ test: active.test, answers });
      const timeTakenSeconds = secondsTaken(active);
      const giveUpAt = Date.now() + STILL_MARKING_MAX_WAIT_MS;

      // Sends the paper, and sends it again while another hand-in of it is
      // still being marked. Only a result, or an answer that settles it one
      // way or the other, comes out of here.
      const send = async (): Promise<HandedIn> => {
        for (;;) {
          try {
            return await submitTest(active.test.id, payload, timeTakenSeconds);
          } catch (cause) {
            if (!isStillMarking(cause) || Date.now() >= giveUpAt || !mountedRef.current) throw cause;
            setStillMarking(true);
            await new Promise((resolve) => window.setTimeout(resolve, STILL_MARKING_RETRY_MS));
            if (!mountedRef.current) throw cause;
          }
        }
      };

      try {
        const { result, studentKey } = await send();
        setStillMarking(false);

        // The fresh result is shown from storage, comparison and all. If it
        // will not fit, the saved copy on the server is the way to it instead:
        // the submission has succeeded, and must not look as if it failed.
        // It is kept under the key the paper went in under (see saveLastResult).
        let stored = true;
        try {
          saveLastResult(
            {
              ...result,
              subjectId: active.test.settings.subjectId,
              ...(active.test.studentTestId ? { studentTestTitle: active.test.title } : {})
            },
            studentKey
          );
        } catch {
          stored = false;
        }

        closedRef.current = true;
        // This paper only, and on to its results only from its own page. A
        // student who left while it was being marked may have started another
        // test since, which clearing whatever was saved wiped, and been taken
        // out of it to these results.
        clearActiveTest(active.test.id);
        // The finished paper's step becomes the results, so Back from them
        // goes to the builder and not to a paper that no longer exists. With
        // the page gone, the address is left alone: changing it under another
        // page brought up the leave prompt of a paper open there, took focus
        // off the year-of-birth step and put away the too-young message. The
        // paper is noted instead, for the exam page to go on to its results
        // the next time it opens with nothing to sit.
        if (mountedRef.current) {
          forgetResultsDue();
          replaceRoute(stored ? "/results" : `/results/${active.test.id}`);
        } else {
          markResultsDue(active.test.id, studentKey);
        }
      } catch (cause) {
        setStillMarking(false);
        const code = cause instanceof ApiError ? cause.code : null;

        // Already marked and saved: the score exists, and the results screen is
        // where the student was trying to get to in the first place. Only this
        // answer puts the paper down; "still being marked" never does, since
        // that hand-in can still fail (see isStillMarking).
        if (code === "already-submitted") {
          showSavedResult(active.test.id);
          return;
        }

        // The sign-in ended as the paper was going, so it went as nobody's.
        // The box about that says what to do.
        if (peekIdentity().userId === null && paperUserRef.current !== null && isNotYours(cause)) {
          submittedRef.current = false;
          setSubmitting(false);
          return;
        }

        // A paper the server will never take from this student, or out of time
        // for an API that still refuses those: nothing was saved and nothing
        // can be. Say so once and offer the way out, rather than a retry button
        // that cannot work and a paper that cannot be left without an "are you
        // sure".
        if (isFinalRefusal(cause)) {
          closedRef.current = true;
          clearActiveTest(active.test.id);
          setSubmitting(false);
          setDead(true);
          setError({ cause, timeUp: false });
          return;
        }

        // Anything else is a blip, including a paper still being marked
        // elsewhere after the wait in send(). Let them try again rather than
        // losing the paper to a dropped connection.
        submittedRef.current = false;
        setSubmitting(false);
        const failed = { cause, timeUp: isTimeUp(active, Date.now()), noRoom: hasNoRoomFor(active.test.id) };
        setError((shown) =>
          reason === "again" && shown !== null && statusOf(shown.cause) === statusOf(cause) && shown.noRoom === failed.noRoom
            ? shown
            : failed
        );
      }
    },
    [active, answers]
  );

  // The sign-in ending, and the same account coming back (signed in again in
  // another tab): the paper is saved again, and sent if its time is up.
  useEffect(() => {
    signInEndedRef.current = signInEnded;
    if (signInEnded) {
      lostSignInRef.current = true;
      setFinishOpen(false);
      // At the top of the paper, which the student may have scrolled past.
      signInEndedBoxRef.current?.scrollIntoView({ block: "center" });
      return;
    }
    if (userId === null) return;

    const cameBack = lostSignInRef.current && paperUserRef.current === userId;
    if (paperUserRef.current === null) paperUserRef.current = userId;
    lostSignInRef.current = false;
    if (!cameBack || !active || closedRef.current) return;

    try {
      saveActiveTest({ ...active, answers, currentIndex });
    } catch {
      // As for progress: it only costs resuming after a refresh.
    }
    setError(null);
    autoSubmitRef.current = false;
    // Only when the account changes; the paper is read as it stands then.
  }, [userId, signInEnded]);

  // Drive the countdown off wall-clock time, so a backgrounded tab that stops
  // firing intervals still shows the right remaining time when it wakes up.
  useEffect(() => {
    if (deadline === null || paused) return;

    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [deadline, paused]);

  // A hidden tab has its timers throttled to about once a minute, and can have
  // them suspended altogether. The deadline can therefore pass without the
  // interval noticing, and the paper arrives late enough not to count (see
  // handedInLate). Re-reading the clock the instant the tab is looked at again
  // sends it as soon as it possibly can be.
  useEffect(() => {
    if (deadline === null) return;

    function syncClock() {
      if (!document.hidden) setNow(Date.now());
    }

    document.addEventListener("visibilitychange", syncClock);
    window.addEventListener("focus", syncClock);
    return () => {
      document.removeEventListener("visibilitychange", syncClock);
      window.removeEventListener("focus", syncClock);
    };
  }, [deadline]);

  useEffect(() => {
    if (secondsLeft === null || secondsLeft > 0 || paused) return;
    if (autoSubmitRef.current || submittedRef.current) return;

    autoSubmitRef.current = true;
    void handleSubmit("time-up");
  }, [secondsLeft, paused, handleSubmit]);

  // Its time is over and it did not get through: sent again by itself when the
  // connection is back, when the page is looked at again, and now and then.
  // The answers can no longer change, and the API takes a late test.
  const waitsToSend = error !== null && error.timeUp && !dead && !signInEnded;
  useEffect(() => {
    if (!waitsToSend) return;
    const again = () => void handleSubmit("again");
    const onShown = () => {
      if (!document.hidden) again();
    };

    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", onShown);
    const timer = window.setInterval(again, SEND_AGAIN_MS);
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", onShown);
      window.clearInterval(timer);
    };
  }, [waitsToSend, handleSubmit]);

  // On a phone the question palette is a single scrolling strip rather than
  // fifty dots wrapped over seven rows, so moving through the paper has to drag
  // the current question back into view. Left alone, question 30 is reached by
  // a Next button that appears to do nothing.
  useEffect(() => {
    const strip = paletteRef.current;
    if (!strip) return;

    // Wide enough to show every dot at once: nothing to scroll, and asking for
    // it would only shove the page around.
    if (strip.scrollWidth <= strip.clientWidth) return;

    const dot = strip.querySelector<HTMLElement>(".palette-dot.current");
    if (!dot) return;

    // The strip is scrolled, rather than the dot asked to bring itself into
    // view: scrollIntoView walks every scrollable ancestor, so it would also
    // shift the page vertically to suit a bar that is already pinned in place.
    const stripBox = strip.getBoundingClientRect();
    const dotBox = dot.getBoundingClientRect();
    const centred =
      strip.scrollLeft + (dotBox.left - stripBox.left) - (strip.clientWidth - dotBox.width) / 2;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    strip.scrollTo({
      left: Math.max(0, Math.min(centred, strip.scrollWidth - strip.clientWidth)),
      behavior: still ? "auto" : "smooth"
    });
    // Paused, the strip is not on the page, and it comes back at its start.
  }, [currentIndex, paused]);

  // Its time is over and it is saved in this browser: any page sends it from
  // here on (TimeUpNotice), so leaving loses nothing and is not asked about.
  const safeToLeave = waitsToSend && testId !== undefined && outlastsTab(testId);

  // A reload or a closed tab: the browser asks, in its own words. Leaving for
  // another page of the app never unloads it, so that is the guard's below.
  useEffect(() => {
    if (safeToLeave) return;
    function warn(event: BeforeUnloadEvent) {
      if (!submittedRef.current) event.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [safeToLeave]);

  // Leaving by Back, by the logo or by typing another address asks first while
  // the paper is open. The paper is kept whatever the answer, and the dashboard
  // and the builder offer to resume it, so the question says that rather than
  // claiming the answers are lost. A timed paper also says its clock goes on:
  // the time is the server's, counted from when the test was made. A guest
  // has no dashboard (the home page is the landing page), so their question
  // names only the builder.
  // Paused, the clock is not running, so the question does not say that it is.
  const timed = active !== null && active.test.settings.timeLimitMinutes !== null && !paused;
  const leaveText =
    active === null || safeToLeave
      ? null
      : signInEnded
      ? t("exam.leaveConfirmEnded")
      : user
        ? t(timed ? "exam.leaveConfirmTimed" : "exam.leaveConfirm")
        : t(timed ? "exam.leaveConfirmGuestTimed" : "exam.leaveConfirmGuest");

  useEffect(() => {
    if (leaveText === null) return;
    return setLeaveGuard((to) => to === "/exam" || closedRef.current || window.confirm(leaveText));
  }, [leaveText]);

  // On a phone the error sits under the question, behind the sticky
  // Previous/Finish bar, so a failed submit looked like a button that did
  // nothing. Centred, it clears the bar.
  useEffect(() => {
    if (!error) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    errorRef.current?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  }, [error]);

  // The same for the line saying the paper is waiting on another hand-in, which
  // appears where the error would.
  useEffect(() => {
    if (!stillMarking) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stillMarkingRef.current?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  }, [stillMarking]);

  // The dialog is opened modally, so focus stays inside it and Escape closes
  // it. It also closes on its own once the paper is going or refused for
  // good - the timer can hand the paper in while it is open.
  useEffect(() => {
    const dialog = finishDialogRef.current;
    if (!dialog) return;
    const show = finishOpen && !submitting && !dead;
    if (show && !dialog.open) dialog.showModal();
    if (!show && dialog.open) dialog.close();
  }, [finishOpen, submitting, dead]);

  if (!active) {
    // A status, like every other loading line, so it is read out.
    return <p role="status">{t("exam.loading")}</p>;
  }

  const questions = active.test.questions;
  const question = questions[currentIndex];
  const answeredCount = questions.filter((item) => (answers[item.id] ?? "").trim().length > 0).length;
  const isLast = currentIndex === questions.length - 1;
  const written = answers[question.id] ?? "";
  const cut = cutQuestion === question.id;

  function goToQuestion(index: number) {
    const next = Math.max(0, Math.min(index, questions.length - 1));
    if (next === currentIndex) return;
    movedRef.current = true;
    setCurrentIndex(next);
  }

  // Closed while the paper is on its way too, and once the time is up: what
  // was changed then looked counted, but the paper had already been read.
  // Open again when a send fails before the end.
  const timeUp = secondsLeft !== null && secondsLeft <= 0;
  const locked = dead || submitting || stillMarking || pausing || timeUp;

  // Said once by a screen reader, as five minutes and one minute are left.
  const minutesLeft =
    secondsLeft === null || paused || dead
      ? undefined
      : [5, 1].find((minutes) => secondsLeft <= minutes * 60 && secondsLeft > minutes * 60 - 10);

  // A paper the server has refused is closed: its answers can no longer
  // change, and Finish is gone (see below). It stayed editable, so a student
  // could keep answering and press Finish, be asked "Submit anyway?", and then
  // see nothing happen at all.
  function setAnswer(value: string) {
    if (locked) return;
    setAnswers((current) => ({ ...current, [question.id]: value }));
  }

  /** Ticks or unticks one option of a question with more than one right answer. */
  function toggleOption(option: string) {
    if (locked) return;
    setAnswers((current) => {
      const chosen = decodeAnswerSet(current[question.id] ?? "");
      const next = chosen.includes(option) ? chosen.filter((item) => item !== option) : [...chosen, option];
      return { ...current, [question.id]: encodeAnswerSet(question.options, next) };
    });
  }

  /*
   * Text about to go into the written-answer box that will not all fit.
   *
   * The box keeps to the most the API accepts by itself (maxLength): the
   * browser cuts the end off what is added, never half an emoji, and leaves
   * the student's undo and an input method's composing alone. Cutting in a
   * script instead lost both. But the browser cuts a long paste short without
   * a word, and the box only looks full, so text that will not fit is spotted
   * here, just before the browser cuts it, and the note is shown.
   */
  function noteIfCut(box: HTMLTextAreaElement, added: string) {
    // The box keeps a line break as one character, whatever the clipboard had.
    const length = added.replace(/\r\n?/g, "\n").length;
    const room = writtenAnswerMaxLength - (box.value.length - Math.abs(box.selectionEnd - box.selectionStart));
    if (length <= room) return;

    setCutQuestion(question.id);
    // The cut changes the box straight after this, and that change must not
    // take the note away again. A box with no room left does not change.
    cutPendingRef.current = true;
    window.setTimeout(() => {
      cutPendingRef.current = false;
    }, 0);
  }

  function setWrittenAnswer(value: string) {
    if (cutPendingRef.current) {
      cutPendingRef.current = false;
    } else {
      // The note stays with its answer until that answer is changed.
      setCutQuestion((current) => (current === question.id ? null : current));
    }
    setAnswer(value);
  }

  const unanswered = questions.length - answeredCount;
  const firstUnanswered = questions.findIndex((item) => (answers[item.id] ?? "").trim().length === 0);

  // Every Finish - the header's on any question and the last question's own -
  // asks first, then goes through the one hand-in path, handleSubmit.
  function askToFinish() {
    if (dead || submitting) return;
    setFinishOpen(true);
  }

  function submitFromDialog() {
    setFinishOpen(false);
    void handleSubmit("manual");
  }

  function goToFirstUnanswered() {
    // Closed here and now, not by the effect after the render: closing hands
    // focus back to the button that opened it, and it must do that before the
    // move puts focus on the question, not after.
    finishDialogRef.current?.close();
    setFinishOpen(false);
    if (firstUnanswered >= 0) goToQuestion(firstUnanswered);
  }

  // The questions on this one's passage, which the generator serves together:
  // "Questions 3-7 are about this text".
  const passage = question.passage ?? null;
  const passageRun = (() => {
    if (!passage) return null;
    let first = currentIndex;
    let last = currentIndex;
    while (first > 0 && questions[first - 1].passage?.id === passage.id) first -= 1;
    while (last < questions.length - 1 && questions[last + 1].passage?.id === passage.id) last += 1;
    return { first: first + 1, last: last + 1 };
  })();

  /*
   * On a phone the text sits above the question and filled the first screen,
   * so the student scrolled past it on every question about it. It is open on
   * the first of them and closed on the rest, with a button to open it again.
   * On a wide screen it is always shown beside the question, and the button
   * is hidden (see redesign.css).
   */
  const passageOpen = passageToggled[question.id] ?? (passageRun !== null && passageRun.first === currentIndex + 1);
  const chosenOptions = question.type === "multiple-select" ? decodeAnswerSet(answers[question.id] ?? "") : [];

  // The banner's sentence. A send the timer made that failed says so first,
  // since otherwise the student only sees the reason and not what it stopped.
  const errorText =
    error === null
      ? null
      : isGone(error.cause)
      ? t("exam.gone")
      : error.timeUp
        ? statusOf(error.cause) === 0 && !error.noRoom
          ? t("exam.timeUpSafe")
          : fill(t("exam.timeUpFailed"), { reason: testErrorText(error.cause, t) })
        : testErrorText(error.cause, t);

  return (
    <div className="exam-layout">
      <div className="exam-bar">
        <div className="exam-heading">
          <h1 className="exam-title">{paperTitle(active.test, t, tn)}</h1>
          <p className="exam-progress">
            {fill(t("exam.progress"), {
              current: String(currentIndex + 1),
              total: String(questions.length),
              answered: String(answeredCount)
            })}
          </p>
        </div>

        {/* Reachable from every question, not only the last. Gone with the
            paper's other buttons once the server has refused it for good. */}
        {!dead && !paused && (
          <button
            type="button"
            className="ghost-button exam-finish-early"
            onClick={askToFinish}
            disabled={submitting}
            aria-haspopup="dialog"
          >
            {submitting ? t("exam.marking") : t("exam.finishEarly")}
          </button>
        )}

        {!dead && !paused && canPause(active.test.settings, active.test.studentTestId) && (
          <button
            type="button"
            className="ghost-button exam-pause"
            onClick={() => void changePause(true)}
            // Busy rather than disabled, which would drop the keyboard's focus.
            aria-disabled={pausing || submitting || undefined}
          >
            {t(pausing ? "exam.pausing" : "exam.pause")}
          </button>
        )}

        <div className={`exam-timer ${secondsLeft !== null && secondsLeft <= 60 ? "urgent" : ""}`}>
          {secondsLeft === null ? (
            <span className="timer-untimed">{t("exam.untimed")}</span>
          ) : (
            <>
              <span className="timer-value">{formatClock(secondsLeft)}</span>
              <span className="timer-label">{t(paused ? "exam.paused" : "exam.remaining")}</span>
            </>
          )}
        </div>
      </div>

      {pauseError && (
        <p className="error-banner" role="alert" ref={pauseErrorRef}>
          {t(pauseError)}
        </p>
      )}

      {signInEnded && !dead && (
        <div className="error-banner exam-error" role="alert" ref={signInEndedBoxRef}>
          <span>{t("exam.signInEnded")}</span>
          <SignInToFinishButton
            paper={{ ...active, answers, currentIndex }}
            onLeave={() => {
              closedRef.current = true;
            }}
          />
        </div>
      )}

      <p className="visually-hidden" role="status">
        {minutesLeft !== undefined && tn("exam.minutesLeft", minutesLeft)}
      </p>

      {/* While the clock stands still the paper is put away: the time left is
          for answering, so it cannot be answered without using any. */}
      {paused ? (
        <section className="question-card exam-paused">
          <h2>{t("exam.pausedTitle")}</h2>
          <p>{t("exam.pausedBody")}</p>
          <p className="field-hint">{t("exam.resumeDeleted")}</p>
          <button
            type="button"
            className="primary-button"
            ref={resumeRef}
            onClick={() => void changePause(false)}
            aria-disabled={pausing || undefined}
          >
            {t(pausing ? "exam.unpausing" : "exam.unpause")}
          </button>
        </section>
      ) : (
      <>
      {active.short && (
        <p className="warning-banner">
          {active.test.studentTestId
            ? tn("exam.shortStudent", active.requestedCount - questions.length, {
                questions: tn("count.questions", questions.length)
              })
            : fill(t("exam.short"), {
                questions: tn("count.questions", questions.length),
                requested: String(active.requestedCount)
              })}
        </p>
      )}

      <div className="question-palette" ref={paletteRef} role="navigation" aria-label={t("exam.palette")}>
        {/* The map's visible title, beside the questions on a wide screen. The
            region is already named by aria-label, so this is hidden from
            screen readers rather than read twice. */}
        <p className="palette-title" aria-hidden="true">
          <span>{t("exam.palette")}</span>
          <span className="palette-count">{answeredCount} / {questions.length}</span>
        </p>
        {questions.map((item, index) => (
          <button
            key={item.id}
            type="button"
            className={`palette-dot ${index === currentIndex ? "current" : ""} ${
              (answers[item.id] ?? "").trim().length > 0 ? "answered" : ""
            }`}
            onClick={() => goToQuestion(index)}
            aria-current={index === currentIndex ? "step" : undefined}
            aria-label={fill(
              t((answers[item.id] ?? "").trim().length > 0 ? "exam.dotAnswered" : "exam.dotUnanswered"),
              { n: String(index + 1) }
            )}
          >
            {index + 1}
          </button>
        ))}
      </div>

      {/* A question on a reading text has the text beside it on a wide
          screen, and above it on a narrow one (Nihad, 7 Nov 2026). */}
      <div className={passage ? "passage-layout" : "question-only"}>
      {passage && passageRun && (
        <aside className="passage-panel" aria-labelledby="passage-title">
          <p className="passage-kicker">
            {passageRun.first === passageRun.last
              ? fill(t("exam.passageOne"), { n: String(passageRun.first) })
              : fill(t("exam.passageRange"), { first: String(passageRun.first), last: String(passageRun.last) })}
          </p>
          <h2 className="passage-title" id="passage-title" lang={subjectLang(question.subjectId)}>
            {passage.title}
          </h2>
          {/* Its own scroll, so a long text never pushes the question away. */}
          <button
            type="button"
            className="ghost-button passage-toggle"
            aria-expanded={passageOpen}
            aria-controls="passage-body"
            onClick={() => setPassageToggled((current) => ({ ...current, [question.id]: !passageOpen }))}
          >
            {passageOpen ? t("exam.hideText") : t("exam.showText")}
          </button>
          <div
            className={`passage-body${passageOpen ? "" : " is-collapsed"}`}
            id="passage-body"
            // Its own for each text, or the next one opens where this was scrolled to.
            key={passage.id}
            tabIndex={0}
            aria-label={passage.title}
            lang={subjectLang(question.subjectId)}
          >
            <PassageText body={passage.body} />
          </div>
        </aside>
      )}

      <section className="question-card">
        <p className="question-meta">
          {topicLabel(t, question.subjectId, question.topicId)} -{" "}
          <span className="level-tag" data-level={question.difficulty}>
            {difficultyLabel(t, question.difficulty)}
          </span>
          {" - "}
          <span className="question-marks">{tn("count.marks", question.marks)}</span>
        </p>

        {/* The question itself is never translated here. The API has already
            put maths into the site language where a translation exists, and an
            English or Russian question stays in the language it is testing. */}
        {/* Focusable by script only (see promptRef), and read with the
            question's number first, so moving to it says where the student is. */}
        <h2 className="question-prompt route-focus" ref={promptRef} tabIndex={-1}>
          <span className="visually-hidden">
            {fill(t("exam.questionNumber"), { n: String(currentIndex + 1), total: String(questions.length) })}
          </span>
          <PromptText prompt={question.prompt} part="lead" subjectId={question.subjectId} lang={questionLang(question.subjectId, question.prompt, language)} />
        </h2>

        {/* Numbered statements ("1) ... 2) ...") that the options refer to by
            number, set out as a list under the question. On one line with the
            question they read as if they were the options. */}
        <PromptText prompt={question.prompt} part="statements" subjectId={question.subjectId} lang={questionLang(question.subjectId, question.prompt, language)} />

        {question.imageUrl && (
          <div className="question-image-box">
            <QuestionImage key={question.id} src={question.imageUrl} />
          </div>
        )}

        {question.type === "multiple-select" ? (
          <fieldset className="option-list option-list-multi">
            <legend className="option-hint">{t("exam.selectAll")}</legend>
            {question.options.map((option, index) => (
              <label
                key={`${question.id}-${index}`}
                className={`option ${chosenOptions.includes(option) ? "selected" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={chosenOptions.includes(option)}
                  disabled={locked}
                  onChange={() => toggleOption(option)}
                />
                <span className="option-letter option-box" aria-hidden="true">
                  {chosenOptions.includes(option) ? "✓" : String.fromCharCode(65 + index)}
                </span>
                <span className="option-text" lang={questionLang(question.subjectId, option, language)}>
                  <span className="visually-hidden">{String.fromCharCode(65 + index)}. </span>
                  <MathText text={option} subjectId={question.subjectId} />
                </span>
              </label>
            ))}
          </fieldset>
        ) : question.type === "multiple-choice" ? (
          <fieldset className="option-list option-list-multi">
            <legend className="visually-hidden">{t("exam.options")}</legend>
            {question.options.map((option, index) => (
              <label
                // Keyed by position, not text: two options that read the same
                // are a duplicate React key, and the list stops re-rendering
                // reliably when the student moves between questions.
                key={`${question.id}-${index}`}
                className={`option ${answers[question.id] === option ? "selected" : ""}`}
              >
                <input
                  type="radio"
                  name={`question-${question.id}`}
                  checked={answers[question.id] === option}
                  disabled={locked}
                  onChange={() => setAnswer(option)}
                />
                <span className="option-letter">{String.fromCharCode(65 + index)}</span>
                <span className="option-text" lang={questionLang(question.subjectId, option, language)}>
                  <MathText text={option} subjectId={question.subjectId} />
                </span>
              </label>
            ))}
          </fieldset>
        ) : question.type === "open-ended" ? (
          <div className="form-field">
            <label className="short-answer written-answer">
              {t("exam.yourAnswer")}
              <textarea
                value={written}
                disabled={locked}
                maxLength={writtenAnswerMaxLength}
                onChange={(event) => setWrittenAnswer(event.currentTarget.value)}
                onPaste={(event) => noteIfCut(event.currentTarget, event.clipboardData.getData("text"))}
                onDrop={(event) => noteIfCut(event.currentTarget, event.dataTransfer.getData("text"))}
                onBeforeInput={(event) => {
                  if (!composingRef.current) noteIfCut(event.currentTarget, event.data ?? "");
                }}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  // After what the composition puts in, which comes with this event.
                  window.setTimeout(() => {
                    composingRef.current = false;
                  }, 0);
                }}
                placeholder={t("exam.writtenPlaceholder")}
                rows={8}
                aria-describedby={cut ? "written-answer-cut" : undefined}
              />
              {/* Tasks set a minimum ("at least 35 words"), so show the count.
                  The length joins it near the limit, before anything is cut. */}
              <span className="written-answer-count">
                {tn("count.words", wordCount(written))}
                {written.length >= LENGTH_SHOWN_FROM &&
                  ` · ${tn("exam.charCount", writtenAnswerMaxLength, {
                    used: formatCount(written.length, language),
                    max: formatCount(writtenAnswerMaxLength, language)
                  })}`}
              </span>
            </label>

            {/* Outside the label, which would otherwise read it out as part of
                the box's name. A status, so it is read out when it appears. */}
            {cut && (
              <p className="warning-banner" id="written-answer-cut" role="status">
                {tn("exam.answerCut", writtenAnswerMaxLength, { max: formatCount(writtenAnswerMaxLength, language) })}
              </p>
            )}
          </div>
        ) : (
          <label className="short-answer">
            {t("exam.yourAnswer")}
            <input
              type="text"
              value={answers[question.id] ?? ""}
              disabled={locked}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder={t("exam.shortPlaceholder")}
              autoComplete="off"
              // A phone would "correct" an answer to another word, or curl its apostrophe.
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              // The API refuses any answer longer than this, short ones too,
              // and refuses the whole paper with it: one long paste here made
              // every send fail with no hint of which answer was at fault.
              maxLength={writtenAnswerMaxLength}
            />
            {question.subjectId === "math" && <span className="field-hint">{t("exam.numberIsEnough")}</span>}
          </label>
        )}
      </section>
      </div>

      {/* A status rather than an alert: nothing has gone wrong, and the paper
          is sent again on its own. */}
      {timeUp && submitting && !stillMarking && (
        <p className="warning-banner" role="status">
          {t("exam.timeUpSending")}
        </p>
      )}

      {stillMarking && (
        <p className="warning-banner" role="status" ref={stillMarkingRef}>
          {t("exam.stillMarking")}
        </p>
      )}

      {errorText && (
        <div className="error-banner exam-error" role="alert" ref={errorRef}>
          <span>
            {errorText}
            {error?.noRoom && ` ${t("exam.noRoom")}`}
          </span>
          {dead ? (
            // This paper is finished with, one way or another. Offering to send
            // it again would be offering something that cannot happen.
            <>
              <button type="button" className="ghost-button" onClick={() => navigate("/history")}>
                {t("main.history")}
              </button>
              <button type="button" className="ghost-button" onClick={() => navigate("/build")}>
                {t("exam.newTest")}
              </button>
            </>
          ) : (
            <>
              {/* A session the server no longer accepts: sending again cannot
                  work until the student signs in again, and this keeps the
                  paper through that. */}
              {!signInEnded && error?.cause instanceof ApiError && error.cause.status === 401 && (
                <SignInToFinishButton
                  paper={{ ...active, answers, currentIndex }}
                  onLeave={() => {
                    closedRef.current = true;
                  }}
                />
              )}
              {/* The only way back from a failed send. Without it a student whose
                 time ran out on question three is stranded: the timer has had its
                 one attempt and the finish button only appears on the last page. */}
              <button
                type="button"
                className="ghost-button"
                onClick={() => void handleSubmit("manual")}
                disabled={submitting}
              >
                {submitting ? t("exam.sending") : t("exam.retry")}
              </button>
            </>
          )}
        </div>
      )}

      {/* Once the paper is refused for good, the only way on is the pair of
          buttons in the message above, so the paper's own buttons go. */}
      {!dead && (
        <div className="exam-actions">
          <button
            type="button"
            className="ghost-button"
            onClick={() => goToQuestion(currentIndex - 1)}
            disabled={currentIndex === 0}
          >
            {t("exam.previous")}
          </button>

          {isLast ? (
            <button
              type="button"
              className="primary-button"
              onClick={askToFinish}
              disabled={submitting}
              aria-haspopup="dialog"
            >
              {submitting ? t("exam.marking") : t("exam.finish")}
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              onClick={() => goToQuestion(currentIndex + 1)}
            >
              {t("exam.next")}
            </button>
          )}
        </div>
      )}

      </>
      )}

      {/* Escape (the dialog's cancel) and the backdrop both mean "keep going". */}
      <dialog
        ref={finishDialogRef}
        className="exam-finish-dialog"
        aria-labelledby="exam-finish-title"
        aria-describedby="exam-finish-text"
        onClose={() => setFinishOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setFinishOpen(false);
        }}
      >
        <div className="exam-finish-body">
          <h2 id="exam-finish-title">{t("exam.finishTitle")}</h2>
          <p id="exam-finish-text">
            {unanswered > 0
              ? tn("exam.confirmUnanswered", unanswered)
              : tn("exam.allAnswered", questions.length)}
          </p>
          <div className="exam-finish-actions">
            {firstUnanswered >= 0 ? (
              <>
                <button type="button" className="primary-button" onClick={goToFirstUnanswered}>
                  {fill(t("exam.goToUnanswered"), { n: String(firstUnanswered + 1) })}
                </button>
                <button type="button" className="ghost-button" onClick={submitFromDialog}>
                  {t("exam.submitAnyway")}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="primary-button" onClick={submitFromDialog}>
                  {t("exam.submitNow")}
                </button>
                <button type="button" className="ghost-button" onClick={() => setFinishOpen(false)}>
                  {t("exam.keepGoing")}
                </button>
              </>
            )}
          </div>
        </div>
      </dialog>
    </div>
  );
}
