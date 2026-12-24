import { useEffect, useMemo, useState } from "react";
import type { AttemptSummary } from "@grade9/shared";
import { attemptScoreValue, countsForProgress, customLimits } from "@grade9/shared";
import { fill } from "../features/friends/fill";
import { navigate, replaceRoute, useRouteParam } from "../app/router";
import { Ascent } from "../components/Ascent";
import { useAuth } from "../features/auth/AuthContext";
import { SignInAgainButton } from "../features/auth/SignInAgainButton";
import { SignInToSeeTests } from "../features/auth/SignInToSeeTests";
import { useClaimedHistoryVersion } from "../features/auth/useHistoryClaim";
import { needsSignInAgain } from "../features/profile/profileText";
import { formatDayTime, formatPercent, useLanguage } from "../lib/i18n";
import { difficultyLabel, subjectLabel, testErrorText } from "../lib/testText";
import { fetchHistory, isScored } from "../services/testsApi";

export function HistoryPage() {
  const [attempts, setAttempts] = useState<AttemptSummary[] | null>(null);
  // The failure rather than its sentence, so it is shown in the current language.
  const [error, setError] = useState<unknown>(null);
  // Presses of Try again. Each asks again through the effect below, so an
  // answer that comes back after the account has changed, or after the page
  // has gone, is dropped like the effect's own.
  const [retries, setRetries] = useState(0);
  const { ready, user } = useAuth();
  // Guest tests moved onto the account after history was read: read it again.
  const claimedVersion = useClaimedHistoryVersion();
  const { language, t } = useLanguage();
  // Which subject's climb is drawn and listed; null is every subject. In the
  // address (#/history?subject=math), so Back from a result finds the page as
  // it was left, and swapped there rather than added, so choosing a subject is
  // not a step of its own for Back.
  const requestedSubject = useRouteParam("subject");
  const setSubjectFilter = (id: string | null) =>
    replaceRoute(id === null ? "/history" : `/history?subject=${encodeURIComponent(id)}`);

  // Oldest first, the order the climb is drawn in. Sorted here rather than
  // trusted from the API, so a store that lists newest first draws the same.
  const chronological = useMemo(
    () =>
      attempts
        ? [...attempts].sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt))
        : [],
    [attempts]
  );

  // Waits for the stored session before asking, and asks again if the account
  // changes. Fetching on mount alone sent the guest key while Supabase was
  // still restoring the session, so opening this page directly while signed in
  // showed an empty history that only a refresh fixed.
  useEffect(() => {
    if (!ready) return;

    let active = true;
    setError(null);

    fetchHistory()
      .then((rows) => {
        if (active) setAttempts(rows);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause);
      });

    return () => {
      active = false;
    };
  }, [ready, user?.id, claimedVersion, retries]);

  if (error !== null) {
    return (
      <div className="stack">
        <h1>{t("main.history")}</h1>
        {/* An alert, so a failed load is said out loud and not only painted.
            A sign-in that has ended gets a way to sign in again, which comes
            back here, since asking again cannot help; anything else, such as
            no connection, gets another go. */}
        <p className="error-banner" role="alert">
          {testErrorText(error, t)}{" "}
          {needsSignInAgain(error) ? (
            <SignInAgainButton />
          ) : (
            <button type="button" className="link-button" onClick={() => setRetries((count) => count + 1)}>
              {t("profile.retry")}
            </button>
          )}
        </p>
      </div>
    );
  }

  if (!attempts) {
    return (
      <div className="stack">
        <h1>{t("main.history")}</h1>
        {/* A status, so a screen reader says the list is on its way. */}
        <p role="status">{t("history.loading")}</p>
      </div>
    );
  }

  if (attempts.length === 0) {
    return (
      <div className="stack">
        <h1>{t("main.history")}</h1>
        <p className="lede">{t("history.empty")}</p>
        <button type="button" className="primary-button" onClick={() => navigate("/build")}>
          {t("history.first")}
        </button>
        <SignInToSeeTests />
      </div>
    );
  }

  // Best is weighted for difficulty and length, so a short easy test does not
  // sit above a long hard one with the same percentage.
  const bestOf = (list: AttemptSummary[]) =>
    list.reduce<AttemptSummary | null>(
      (leader, attempt) => (leader === null || attemptScoreValue(attempt) > attemptScoreValue(leader) ? attempt : leader),
      null
    );

  // A test where nothing could be marked has no score (see isScored). It is
  // listed below as not scored, but it is not a best and has no height on the
  // climb: drawn as 0% it dragged the ridge down for a paper nobody marked.
  // Nor is a test with a question the student wrote, or a very short one: it is
  // listed, and on the climb, but not measured against the bank's tests (see
  // countsForProgress). One handed in late is only listed.
  const countsAsBest = (attempt: AttemptSummary) => isScored(attempt) && countsForProgress(attempt);
  const best = bestOf(attempts.filter(countsAsBest));

  // The subjects this student has actually sat, in the order first taken, so
  // the filter never offers a subject with nothing to show.
  const subjectIds = [...new Set(chronological.map((attempt) => attempt.subjectId))];
  // A subject this history has nothing in, from an old address say, is no filter.
  const subjectFilter = requestedSubject !== null && subjectIds.includes(requestedSubject) ? requestedSubject : null;
  const shown = subjectFilter
    ? attempts.filter((attempt) => attempt.subjectId === subjectFilter)
    : attempts;
  const climb = chronological.filter(
    (attempt) => isScored(attempt) && !attempt.late && (!subjectFilter || attempt.subjectId === subjectFilter)
  );
  // The flag goes on the best of what is drawn, chosen exactly as the "best
  // test so far" panel chooses: from the list in the API's order, the first of
  // equals winning. Reducing over the oldest-first climb instead put the flag
  // on a different test than the panel whenever two tests tied.
  const climbBest = bestOf(shown.filter(countsAsBest));

  return (
    <div className="stack">
      <section>
        <h1>{t("main.history")}</h1>
        <p className="lede">{t("history.lede")}</p>
      </section>

      {/* Only once a test has a score: none yet is said by the climb below. */}
      {best && (
        <section className="panel best-panel">
          <p className="eyebrow">{t("history.best")}</p>
          <p className="best-score">
            {best.score}/{best.totalMarks}
            <span className="best-percent">{formatPercent(best.percentage, language)}</span>
          </p>
          <p className="best-meta">
            {subjectLabel(t, best.subjectId)} -{" "}
            <span className="level-tag" data-level={best.difficultyMode}>
              {difficultyLabel(t, best.difficultyMode)}
            </span>{" "}
            -{" "}
            {formatDayTime(best.submittedAt, language)}
          </p>
        </section>
      )}

      <section className="panel climb-panel" aria-labelledby="climb-heading">
        <div className="climb-head">
          <h2 id="climb-heading">{t("history.climb")}</h2>

          {/* Only worth offering once there is more than one subject to tell apart. */}
          {subjectIds.length > 1 && (
            <div className="chip-row climb-filter" role="group" aria-label={t("history.climb")}>
              <button
                type="button"
                className={`chip ${subjectFilter === null ? "selected" : ""}`}
                aria-pressed={subjectFilter === null}
                onClick={() => setSubjectFilter(null)}
              >
                {t("history.allSubjects")}
              </button>

              {subjectIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`chip ${subjectFilter === id ? "selected" : ""}`}
                  aria-pressed={subjectFilter === id}
                  onClick={() => setSubjectFilter(id)}
                >
                  {subjectLabel(t, id)}
                </button>
              ))}
            </div>
          )}
        </div>

        <Ascent
          variant="full"
          points={climb.map((attempt) => ({
            id: attempt.id,
            percent: attempt.percentage,
            label: `${subjectLabel(t, attempt.subjectId)} · ${attempt.score}/${attempt.totalMarks} · ${formatDayTime(attempt.submittedAt, language)}`
          }))}
          bestId={climbBest?.id}
          // Drawn with no points only when every test here has no score.
          emptyLabel={t("history.noneScored")}
          onSelect={(id) => navigate(`/results/${id}`)}
        />

        {/* What the drawing shows, in words; the list below is every point on it. */}
        <p className="climb-note">{t("history.climbNote")}</p>
        {climb.some((attempt) => !countsForProgress(attempt)) && (
          <p className="climb-note">{fill(t("history.notCounted"), { n: String(customLimits.minQuestions) })}</p>
        )}
      </section>

      <section className="panel">
        <h2>{t("history.all")}</h2>
        <ul className="attempt-list">
          {shown.map((attempt) => (
            <li key={attempt.id}>
              <button
                type="button"
                className={`attempt-row ${attempt.id === best?.id ? "best" : ""}`}
                onClick={() => navigate(`/results/${attempt.id}`)}
              >
                <span className="attempt-subject">
                  {subjectLabel(t, attempt.subjectId)}
                  {/* A test a student made, by the title its maker gave it. */}
                  {attempt.studentTest && <span className="attempt-test-title">{attempt.studentTest.title}</span>}
                </span>
                {/* Difficulty and date travel together: on a phone the row is
                    two columns, and they are one line of small print under the
                    subject rather than two cells of a puzzle. */}
                <span className="attempt-meta">
                  <span className="attempt-mode level-tag" data-level={attempt.difficultyMode}>
                    {difficultyLabel(t, attempt.difficultyMode)}
                  </span>
                  <span className="attempt-date">{formatDayTime(attempt.submittedAt, language)}</span>
                  {attempt.late && <span className="attempt-date">{t("results.late")}</span>}
                </span>
                {isScored(attempt) ? (
                  <>
                    <span className="attempt-score">
                      {attempt.score}/{attempt.totalMarks}
                    </span>
                    <span className="attempt-percent">{formatPercent(attempt.percentage, language)}</span>
                  </>
                ) : (
                  // Said in words, where "0/0" and "0%" read as everything wrong.
                  <>
                    <span className="attempt-score" aria-hidden="true">
                      –
                    </span>
                    <span className="attempt-percent">{t("results.notScored")}</span>
                  </>
                )}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
