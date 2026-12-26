import { Fragment, useEffect, useMemo, useState, type CSSProperties } from "react";
import type { AttemptComparison, QuestionReview, ReviewPassage, TopicPerformance } from "@grade9/shared";
import { countsForProgress, fullMockSector, readableAnswer, subjectsCovered } from "@grade9/shared";
import { navigate, replaceRoute } from "../app/router";
import { useAuth } from "../features/auth/AuthContext";
import { SignInAgainButton } from "../features/auth/SignInAgainButton";
import { SignInToSeeTests } from "../features/auth/SignInToSeeTests";
import { fill } from "../features/friends/fill";
import { needsSignInAgain } from "../features/profile/profileText";
import { loadLastResult } from "../lib/examSession";
import { formatPercent, useLanguage, type TranslationKey } from "../lib/i18n";
import { difficultyLabel, subjectLabel, testErrorText, topicLabel } from "../lib/testText";
import { lettersLang, questionLang, subjectLang } from "../lib/textLang";
import { ApiError } from "../services/apiClient";
import {
  claimedHistoryVersion,
  fetchAttempt,
  isNotYours,
  isScored,
  subscribeToClaimedHistory,
  wasPastMarkingDayLimit
} from "../services/testsApi";
import { MathText } from "../components/MathText";
import { PassageText, PromptText } from "../components/PromptText";
import { QuestionImage } from "../components/QuestionImage";
import { AskAi, WrittenFeedback } from "../features/studentTests/AskAi";
import { ReportQuestion } from "../features/studentTests/ReportQuestion";

/**
 * How soon a result that is still being saved is asked for again.
 *
 * Its hand-in has marked the paper submitted but not yet written every
 * answer, or is still with the marker, and the API will not show half of it
 * (or, if that hand-in fails, a result that was never saved). Saving takes a
 * moment once marking is done; marking written answers can take minutes, and
 * the page simply keeps asking until there is an answer either way.
 */
const STILL_SAVING_RETRY_MS = 2000;

interface ResultView {
  attemptId: string;
  /** Whether a mistake can be explained by ChatGPT: only where the API has it set up. */
  aiExplain: boolean;
  /** Written answers were left unmarked because everyone's total for the day was used up. */
  markingDayLimit: boolean;
  subjectId: string | null;
  score: number;
  totalMarks: number;
  totalQuestions: number;
  percentage: number;
  timeTakenSeconds: number;
  /** Handed in after its time was up, so it does not count (see handedInLate). */
  late: boolean;
  topicBreakdown: TopicPerformance[];
  reviews: QuestionReview[];
  comparison: AttemptComparison | null;
  /** The reading texts, each with the positions of its questions. */
  passages: ReviewPassage[];
  /** Questions the student has reported already, by position. */
  reportedPositions: number[];
  /** A student-made test's own title, said in the heading instead of the subject. */
  testTitle: string | null;
}

/** Past attempts come back without a breakdown, so rebuild it from the reviews. */
function breakdownFromReviews(reviews: QuestionReview[]): TopicPerformance[] {
  const topics = new Map<string, TopicPerformance>();

  for (const review of reviews) {
    // A written answer the marker could not reach is left out of the paper's
    // total when it is marked, so it is left out of its topic here too.
    // Counting its marks made a reopened 12/12 paper show its topic as 12/16,
    // where the result straight after submitting said 12/12.
    if (review.counted === false) continue;

    // By subject as well: a full mock has English and Russian "grammar".
    const key = `${review.subjectId ?? ""}|${review.topicId}`;
    const entry = topics.get(key) ?? { subjectId: review.subjectId, topicId: review.topicId, score: 0, marks: 0 };
    entry.marks += review.marks;
    entry.score += review.score;
    topics.set(key, entry);
  }

  return [...topics.values()];
}

/** The texts as they can be shown: a result kept in the tab, or from an older API, may have none. */
function readPassages(value: unknown): ReviewPassage[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is ReviewPassage =>
      typeof item?.title === "string" && typeof item?.body === "string" && Array.isArray(item?.positions)
  );
}

function formatDuration(seconds: number, t: (key: TranslationKey) => string): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return fill(t("results.durationSeconds"), { s: String(rest) });
  return fill(t("results.durationMinutes"), { m: String(minutes), s: String(rest).padStart(2, "0") });
}

/**
 * Written answers can earn some of their marks, and one the marker could not
 * reach is neither right nor wrong, so the badge says which.
 */
function verdictOf(review: QuestionReview): {
  label: TranslationKey;
  tone: "correct" | "partial" | "wrong" | "unmarked";
} {
  if (review.counted === false) return { label: "results.notMarked", tone: "unmarked" };
  if (review.isCorrect) {
    return { label: review.type === "open-ended" ? "results.fullMarks" : "results.correct", tone: "correct" };
  }
  if (review.type === "open-ended" && review.score > 0) return { label: "results.partly", tone: "partial" };
  return { label: "results.wrong", tone: "wrong" };
}

/** Anything short of full marks is worth another look, except an answer nobody marked. */
function isMistake(review: QuestionReview): boolean {
  return !review.isCorrect && review.counted !== false;
}

/**
 * The earlier best's score and what kind of test it was: "3/10" and
 * "Mathematics, Easy". The subject is named because the best can be in a
 * different one from this test: a 3/10 under an English result was the maths
 * test before it, and said nothing of the kind.
 */
function bestDetails(
  best: NonNullable<AttemptComparison["previousBest"]>,
  t: (key: TranslationKey) => string
): { score: string; difficulty: string } {
  const what = [best.subjectId ? subjectLabel(t, best.subjectId) : null, difficultyLabel(t, best.difficultyMode)]
    .filter(Boolean)
    .join(", ");

  return { score: `${best.score}/${best.totalMarks}`, difficulty: what };
}

/** The line under the score, in the site language. */
function comparisonLine(comparison: AttemptComparison, t: (key: TranslationKey) => string): string {
  const best = comparison.previousBest;
  if (!best) return t("results.firstTest");

  const { score, difficulty } = bestDetails(best, t);

  if (comparison.isPersonalBest) return fill(t("results.newBest"), { score: `${score} (${difficulty})` });
  // A tie is not a new best: the same 5/5 twice used to be announced as one.
  if (comparison.matchedBest) return fill(t("results.matchedBest"), { score, difficulty });
  return fill(t("results.bestSoFar"), { score, difficulty });
}

export function ResultsPage({ attemptId }: { attemptId?: string }) {
  const [view, setView] = useState<ResultView | null>(null);
  // The failure rather than its sentence, so it is shown in the current language.
  const [error, setError] = useState<unknown>(null);
  const [retries, setRetries] = useState(0);
  // Set while the API says the result is still being saved (see STILL_SAVING_RETRY_MS).
  const [stillSaving, setStillSaving] = useState(false);
  const [showOnlyMistakes, setShowOnlyMistakes] = useState(false);
  const { ready, user } = useAuth();
  const { language, t, tn } = useLanguage();

  useEffect(() => {
    // Reopening a past attempt is checked against the student key, so asking
    // before the session has loaded sends the guest key and comes back as
    // "that test belongs to a different student".
    if (attemptId && !ready) return;

    // A new attempt, or a different account, starts clean: an error left from
    // the last request stayed on screen over a result that had since loaded,
    // and the previous attempt's result sat under the new one's address.
    let active = true;
    setError(null);
    setStillSaving(false);

    if (attemptId) {
      setView(null);
      let retry: number | undefined;
      // Refused as a different student's while signed in, which a test sat as
      // a guest is until the claim moves it onto the account (useHistoryClaim,
      // only once the account has passed the age check). The page was left on
      // that error for good; it now asks again when a claim lands.
      let waitingForClaim = false;

      const load = () => {
        const claimsBefore = claimedHistoryVersion();
        waitingForClaim = false;

        fetchAttempt(attemptId)
          .then((attempt) => {
            if (!active) return;
            setStillSaving(false);
            setView({
              attemptId: attempt.attemptId,
              aiExplain: attempt.aiExplain ?? false,
              markingDayLimit: wasPastMarkingDayLimit(attempt.attemptId),
              subjectId: attempt.settings.subjectId,
              score: attempt.score,
              totalMarks: attempt.totalMarks,
              totalQuestions: attempt.totalQuestions,
              percentage: attempt.percentage,
              timeTakenSeconds: attempt.timeTakenSeconds,
              late: attempt.late === true,
              topicBreakdown: breakdownFromReviews(attempt.reviews),
              reviews: attempt.reviews,
              comparison: null,
              passages: readPassages(attempt.passages),
              reportedPositions: attempt.reportedPositions ?? [],
              testTitle: attempt.studentTest?.title ?? null
            });
          })
          .catch((cause: unknown) => {
            if (!active) return;
            // On its way, not missing: say so and ask again, rather than show
            // an error for a result that is about to exist.
            if (cause instanceof ApiError && cause.code === "submission-in-progress") {
              setStillSaving(true);
              retry = window.setTimeout(load, STILL_SAVING_RETRY_MS);
              return;
            }
            if (isNotYours(cause)) {
              // A claim that landed while this was on its way may have moved it.
              if (claimedHistoryVersion() !== claimsBefore) {
                load();
                return;
              }
              waitingForClaim = true;
            }
            setStillSaving(false);
            setError(cause);
          });
      };

      load();

      const stopWaiting = subscribeToClaimedHistory(() => {
        if (!active || !waitingForClaim) return;
        setError(null);
        load();
      });

      return () => {
        active = false;
        window.clearTimeout(retry);
        stopWaiting();
      };
    }

    // No result in this tab: the address is swapped for the history, not
    // added to it, so Back does not keep returning here to be sent on again.
    const stored = loadLastResult();
    if (!stored) {
      replaceRoute("/history");
      return;
    }

    setView({
      attemptId: stored.attemptId,
      aiExplain: stored.aiExplain === true,
      markingDayLimit: stored.markingDayLimit === true,
      subjectId: stored.subjectId ?? null,
      score: stored.score,
      totalMarks: stored.totalMarks,
      totalQuestions: stored.totalQuestions,
      percentage: stored.percentage,
      timeTakenSeconds: stored.timeTakenSeconds,
      late: stored.late === true,
      topicBreakdown: stored.topicBreakdown,
      reviews: stored.reviews,
      comparison: stored.comparison,
      passages: readPassages(stored.passages),
      // Just handed in: nothing reported yet. One reported since, from this
      // page, says so in its own place until the page is opened again.
      reportedPositions: [],
      testTitle: typeof stored.studentTestTitle === "string" ? stored.studentTestTitle : null
    });
  }, [attemptId, ready, user?.id, retries]);

  // Keep the original question number attached, so filtering to mistakes still
  // says "Q4" rather than renumbering what is left. The rest are hidden, not
  // taken off the page: a report being written on one of them was lost.
  const reviews = useMemo(() => {
    if (!view) return [];
    return view.reviews.map((review, index) => ({
      review,
      number: index + 1,
      hidden: showOnlyMistakes && !isMistake(review),
      passage: view.passages.find((item) => item.positions.includes(review.position ?? -1)) ?? null
    }));
  }, [view, showOnlyMistakes]);

  if (error !== null) {
    return (
      <div className="stack">
        <h1>{t("results.title")}</h1>
        {/* An alert, so a failed load is said out loud and not only painted.
            A sign-in that has ended said "sign in again" with nothing to
            press, so it comes with the way to do it, as on the friends page. */}
        <p className="error-banner" role="alert">
          {testErrorText(error, t, "test.errNotSubmitted")}{" "}
          {needsSignInAgain(error) ? (
            <SignInAgainButton />
          ) : (
            error instanceof ApiError &&
            (error.status === 0 || error.status >= 500) && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setError(null);
                  setRetries((count) => count + 1);
                }}
              >
                {t("profile.retry")}
              </button>
            )
          )}
        </p>
        <SignInToSeeTests />
        <button type="button" className="ghost-button" onClick={() => navigate("/history")}>
          {t("results.backToHistory")}
        </button>
      </div>
    );
  }

  // A heading and a status line while the result is fetched: a bare
  // paragraph was never read out, and left the page with no h1 to land on.
  if (!view) {
    return (
      <div className="stack">
        <h1>{t("results.title")}</h1>
        <p role="status">{t(stillSaving ? "results.stillSaving" : "results.loading")}</p>
      </div>
    );
  }

  const mistakeCount = view.reviews.filter(isMistake).length;
  // Nothing on the paper could be marked, so there is no score to show: "0/0"
  // and "0%" read as a test got entirely wrong. Said in words instead, with
  // no comparison and no topics, which have nothing in them either.
  const scored = isScored(view);

  // A full mock's topics come from three subjects, so each bar names its
  // subject too ("English · Grammar"), and they are kept in the paper's own
  // order of subjects, Maths first.
  const mockSubjects = view.subjectId ? subjectsCovered(view.subjectId) : [];
  const isMock = view.subjectId !== null && fullMockSector(view.subjectId) !== null;
  const breakdownInOrder = isMock
    ? [...view.topicBreakdown].sort(
        (a, b) => mockSubjects.indexOf(a.subjectId ?? "") - mockSubjects.indexOf(b.subjectId ?? "")
      )
    : view.topicBreakdown;

  function topicTitle(topic: TopicPerformance): string {
    const topicSubject = topic.subjectId ?? view?.subjectId ?? "";
    const name = topicLabel(t, topicSubject, topic.topicId);
    return isMock && topic.subjectId ? `${subjectLabel(t, topic.subjectId)} · ${name}` : name;
  }

  return (
    <div className="stack">
      {/* --score drives the ring around the figure (redesign.css): the share
          of the marks, 0 to 100, drawn as a conic arc. */}
      <section
        className="score-hero"
        style={{ "--score": scored ? Math.max(0, Math.min(100, view.percentage)) : 0 } as CSSProperties}
      >
        <div className="score-figure">
          {scored ? (
            <>
              <span className="score-value">
                {view.score}
                <span className="score-total">/{view.totalMarks}</span>
              </span>
              {/* Agrees with the total it follows: "3/21 балла", "3/25 баллов". */}
              <span className="score-unit">{tn("results.marksUnit", view.totalMarks)}</span>
              {/* Written the way the site language writes a percentage: "14,3 %"
                  in Russian, not the English "14.3%". */}
              <span className="score-percent">{formatPercent(view.percentage, language)}</span>
            </>
          ) : (
            <>
              <span className="score-value" aria-hidden="true">
                –
              </span>
              <span className="score-unit">{t("results.notScored")}</span>
            </>
          )}
        </div>

        <div className="score-meta">
          <h1>
            {view.testTitle
              ? fill(t("results.completeSubject"), { subject: view.testTitle })
              : view.subjectId
              ? fill(t("results.completeSubject"), { subject: subjectLabel(t, view.subjectId) })
              : t("results.complete")}
          </h1>
          <p>
            {scored
              ? fill(t("results.summary"), {
                  questions: tn("count.questions", view.totalQuestions),
                  time: formatDuration(view.timeTakenSeconds, t),
                  mistakes: tn("count.mistakes", mistakeCount)
                })
              : t(view.markingDayLimit ? "results.notScoredDayNote" : "results.notScoredNote")}
          </p>
          {!scored && <p>{t("results.notScoredKept")}</p>}
          {view.late && (
            <p>
              <strong>{t("results.late")}.</strong> {t("results.lateNote")}
            </p>
          )}

          {/* Not for a test with a question the student wrote, a very short
              one or a late one: it is not measured against the bank's tests,
              so there is no best to say it beat or matched (see
              countsForProgress). */}
          {scored &&
            view.comparison &&
            countsForProgress({
              topicIds: view.topicBreakdown.map((topic) => topic.topicId),
              totalQuestions: view.totalQuestions,
              late: view.late
            }) && (
            <p
              className={`comparison ${
                view.comparison.isPersonalBest || view.comparison.matchedBest ? "best" : ""
              }`}
            >
              {comparisonLine(view.comparison, t)}
            </p>
          )}
        </div>
      </section>

      {scored && (
        <section className="panel">
          <h2>{t("results.byTopic")}</h2>
          <ul className="topic-bars">
            {breakdownInOrder.map((topic) => {
              const percent =
                topic.marks === 0 ? 0 : Math.round((topic.score / topic.marks) * 100);

              return (
                <li key={`${topic.subjectId ?? ""}|${topic.topicId}`}>
                  <div className="topic-bar-header">
                    <span>{topicTitle(topic)}</span>
                    <span>
                      {topic.score}/{topic.marks}
                    </span>
                  </div>
                  <div className="topic-bar-track">
                    <div
                      className={`topic-bar-fill ${percent < 50 ? "weak" : percent < 80 ? "ok" : "strong"}`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="panel">
        <div className="review-header">
          <h2>{t("results.everyQuestion")}</h2>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={showOnlyMistakes}
              onChange={(event) => setShowOnlyMistakes(event.target.checked)}
            />
            {t("results.onlyMistakes")}
          </label>
        </div>

        {/* Said before anything is sent, not after. */}
        {view.aiExplain && mistakeCount > 0 && <p className="ask-ai-note">{t("ai.hint")}</p>}

        <ol className="review-list">
          {reviews.map(({ review, number, hidden, passage }, index) => (
            <Fragment key={review.questionId}>
            {passage && reviews.findIndex((item) => item.passage === passage) === index && (
              <PassageAbove passage={passage} about={reviews.filter((item) => item.passage === passage)} />
            )}
            <li hidden={hidden} className={`review ${verdictOf(review).tone}`}>
              <div className="review-top">
                <span className="review-index">{fill(t("results.questionNumber"), { n: String(number) })}</span>
                <span className="review-marks">
                  {review.counted === false
                    ? t("results.notCounted")
                    : tn("results.marksOf", review.marks, { score: review.score })}
                </span>
                <span className={`review-badge ${verdictOf(review).tone}`}>{t(verdictOf(review).label)}</span>
              </div>

              {/* The question, the answers and the explanation are the paper's
                  own text, kept from when it was served, and are not translated. */}
              <p className="review-prompt">
                <PromptText prompt={review.prompt} part="lead" subjectId={review.subjectId} lang={questionLang(review.subjectId, review.prompt, language)} />
              </p>
              <PromptText prompt={review.prompt} part="statements" subjectId={review.subjectId} lang={questionLang(review.subjectId, review.prompt, language)} />

              {review.imageUrl && (
                <QuestionImage src={review.imageUrl} />
              )}

              <div className="review-answers">
                <p>
                  <span className="review-label">{t("exam.yourAnswer")}</span>
                  <span
                    // A written answer is rarely all wrong, so it is not painted red:
                    // the marks and the feedback say how it went.
                    className={
                      review.type === "open-ended"
                        ? `written-answer-text${review.isCorrect ? " answer-correct" : ""}`
                        : review.isCorrect
                          ? "answer-correct"
                          : "answer-wrong"
                    }
                    lang={review.studentAnswer.trim().length > 0 ? questionLang(review.subjectId, review.studentAnswer, language) : undefined}
                  >
                    {/* A question with several right answers keeps its choices
                        as a list; it is read out one option after another. */}
                    {review.studentAnswer.trim().length > 0
                      ? <AnswerText type={review.type} subjectId={review.subjectId} text={readableAnswer(review.type, review.studentAnswer)} />
                      : t("results.leftBlank")}
                  </span>
                </p>
                {!review.isCorrect && (
                  <p>
                    <span className="review-label">
                      {review.type === "open-ended" ? t("results.markerLookedFor") : t("results.correctAnswer")}
                    </span>
                    <span
                      className={review.type === "open-ended" ? "written-answer-text" : "answer-correct"}
                      lang={questionLang(review.subjectId, review.correctAnswer, language)}
                    >
                      <AnswerText type={review.type} subjectId={review.subjectId} text={readableAnswer(review.type, review.correctAnswer)} />
                    </span>
                  </p>
                )}
              </div>

              {review.feedback && (
                <div className="review-feedback">
                  <strong>{t("results.feedback")} </strong>
                  <WrittenFeedback text={review.feedback} subjectId={review.subjectId} />
                  <span className="review-feedback-note">{t("results.feedbackNote")}</span>
                </div>
              )}

              {review.counted === false && (
                <p className="review-feedback unmarked">{t(view.markingDayLimit ? "results.unmarkedDayNote" : "results.unmarkedNote")}</p>
              )}

              {review.explanation.trim().length > 0 && (
                <p className="review-explanation">
                  <strong>{t("results.why")} </strong>
                  <span lang={lettersLang(review.explanation, language)}>
                    <MathText text={review.explanation} subjectId={review.subjectId} />
                  </span>
                </p>
              )}

              {view.aiExplain && isMistake(review) && typeof review.position === "number" && (
                <AskAi
                  attemptId={view.attemptId}
                  position={review.position}
                  number={number}
                  subjectId={review.subjectId}
                />
              )}

              {/* A review from an API older than reporting has no position, and cannot be reported. */}
              {typeof review.position === "number" && (
                <ReportQuestion
                  attemptId={view.attemptId}
                  position={review.position}
                  number={number}
                  alreadyReported={view.reportedPositions.includes(review.position)}
                />
              )}
            </li>
            </Fragment>
          ))}
        </ol>

        {reviews.every((item) => item.hidden) && <p className="empty-note">{t("results.noMistakes")}</p>}
      </section>

      <div className="exam-actions">
        <button type="button" className="ghost-button" onClick={() => navigate("/history")}>
          {t("main.history")}
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => navigate(view.subjectId ? `/build?subject=${encodeURIComponent(view.subjectId)}` : "/build")}
        >
          {t("results.another")}
        </button>
      </div>
    </div>
  );
}

/**
 * A reading text above the first question about it, folded: a mistake could
 * not be checked without the text, which was nowhere on the page. Hidden with
 * its questions when none of them is a mistake and only mistakes are shown.
 */
function PassageAbove({
  passage,
  about
}: {
  passage: ReviewPassage;
  about: Array<{ review: QuestionReview; number: number; hidden: boolean }>;
}) {
  const { t } = useLanguage();
  const first = about[0].number;
  const last = about[about.length - 1].number;
  const lang = subjectLang(about[0].review.subjectId);
  return (
    <li className="review-passage" hidden={about.every((item) => item.hidden)}>
      <details>
        <summary>
          {first === last
            ? fill(t("exam.passageOne"), { n: String(first) })
            : fill(t("exam.passageRange"), { first: String(first), last: String(last) })}
          : <span lang={lang}>{passage.title}</span>
        </summary>
        <div className="review-passage-body" lang={lang}>
          <PassageText body={passage.body} />
        </div>
      </details>
    </li>
  );
}

/**
 * An answer under a reviewed question. A chosen option or a short answer may
 * be maths and is set out as the question was; a written answer is the
 * student's own prose and is shown exactly as typed.
 */
function AnswerText({ type, subjectId, text }: { type: string | undefined; subjectId?: string; text: string }) {
  return type === "open-ended" ? <>{text}</> : <MathText text={text} subjectId={subjectId} />;
}
