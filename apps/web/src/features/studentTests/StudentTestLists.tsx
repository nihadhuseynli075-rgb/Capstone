import { useEffect, useState } from "react";
import type { StudentTest, StudentTestSummary } from "@grade9/shared";
import { navigate } from "../../app/router";
import { ResumeTestBanner } from "../../components/ResumeTestBanner";
import { useLanguage } from "../../lib/i18n";
import { ApiError } from "../../services/apiClient";
import { deleteStudentTest, fetchCommunityTests, fetchMyTests, type CommunityTests } from "../../services/studentTestsApi";
import { SignInAgainButton } from "../auth/SignInAgainButton";
import { fill } from "../friends/fill";
import { needsSignInAgain } from "../profile/profileText";
import { StudentTestCard } from "./StudentTestCard";
import { studentTestErrorText } from "./studentTestText";
import { useSitTest } from "./useSitTest";

/** A list's load: the items, or why there are none to show. */
type Load<T> = { status: "loading" } | { status: "ready"; items: T } | { status: "error"; cause: unknown };

/** Failures that trying again cannot change. */
const isFinal = (cause: unknown) => cause instanceof ApiError && (cause.code === "gone" || cause.code === "not-friends");

/**
 * The failure under a list, with a way back in when the session has ended, and
 * "Try again" where `onRetry` is given: when it is a load that failed.
 */
function ErrorBanner({ cause, onRetry }: { cause: unknown; onRetry?: () => void }) {
  const { t } = useLanguage();
  const unavailable = cause instanceof ApiError && cause.status === 503;
  return (
    <p className={unavailable ? "warning-banner" : "error-banner"} role={unavailable ? "status" : "alert"}>
      {unavailable ? t("mytests.unavailable") : studentTestErrorText(cause, t)}{" "}
      {needsSignInAgain(cause) ? (
        <SignInAgainButton />
      ) : (
        onRetry &&
        !isFinal(cause) && (
          <button type="button" className="link-button" onClick={onRetry}>
            {t("profile.retry")}
          </button>
        )
      )}
    </p>
  );
}

/** The "Make a test" button, in the Friends page's heading on every tab. */
export function MakeTestButton() {
  const { t } = useLanguage();
  return (
    <a className="primary-button" href="#/make-test">
      {t("mytests.make")}
    </a>
  );
}

/**
 * The student's own tests: take one, change it, or delete it (asked on the
 * card, as removing a friend is).
 */
export function MyTestsPanel() {
  const { language, t } = useLanguage();
  const [retries, setRetries] = useState(0);
  const [load, setLoad] = useState<Load<Array<StudentTest & { questionCount: number }>>>({ status: "loading" });
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const sitting = useSitTest();

  // The language only words the bank questions, which this list does not show,
  // so changing it is no reason to load again.
  useEffect(() => {
    let active = true;
    setLoad({ status: "loading" });
    fetchMyTests(language)
      .then((mine) => {
        if (!active) return;
        // A pick that has left the bank is not on the paper, so it is not counted.
        const items = mine.tests.map((test) => ({
          ...test,
          questionCount: test.items.filter((item) => item.kind === "own" || mine.picks[item.questionId] !== null).length
        }));
        setLoad({ status: "ready", items });
      })
      .catch((cause: unknown) => active && setLoad({ status: "error", cause }));
    return () => {
      active = false;
    };
  }, [retries]);

  async function remove(id: string) {
    setBusy(true);
    setActionError(null);
    let gone = true;
    try {
      await deleteStudentTest(id);
    } catch (cause) {
      // Already gone is what was asked for; anything else is said, and the
      // test stays in the list, where it still is.
      gone = cause instanceof ApiError && cause.code === "gone";
      if (!gone) setActionError(cause);
    }
    if (gone) {
      setLoad((current) =>
        current.status === "ready" ? { status: "ready", items: current.items.filter((test) => test.id !== id) } : current
      );
    }
    setConfirming(null);
    setBusy(false);
  }

  return (
    <section className="panel friends-panel" aria-labelledby="my-tests-title">
      <div className="student-tests-head">
        <h2 id="my-tests-title">{t("mytests.mineTitle")}</h2>
      </div>

      {load.status === "loading" && (
        <p className="panel-hint" role="status">
          {t("mytests.loading")}
        </p>
      )}
      {load.status === "error" && <ErrorBanner cause={load.cause} onRetry={() => setRetries((count) => count + 1)} />}
      {actionError !== null && <ErrorBanner cause={actionError} />}
      <ResumeTestBanner />
      {sitting.error !== null && <ErrorBanner cause={sitting.error} />}

      {load.status === "ready" &&
        (load.items.length === 0 ? (
          <p className="panel-hint">{t("mytests.mineEmpty")}</p>
        ) : (
          <ul className="student-test-list">
            {load.items.map((test) => (
              <li key={test.id}>
                <StudentTestCard
                  test={test}
                  showVisibility
                  actions={
                    confirming === test.id ? (
                      <div className="friend-confirm" role="group" aria-label={test.title}>
                        <p>
                          {fill(t("mytests.deleteConfirm"), { title: test.title })}
                          {test.items.some((item) => item.kind === "own" && item.imageUrl) && ` ${t("mytests.deletePictures")}`}
                        </p>
                        <div className="friend-confirm-actions">
                          <button type="button" className="danger-button danger-solid" disabled={busy} onClick={() => void remove(test.id)}>
                            {t("mytests.deleteYes")}
                          </button>
                          <button type="button" className="ghost-button" autoFocus disabled={busy} onClick={() => setConfirming(null)}>
                            {t("mytests.deleteNo")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="primary-button"
                          aria-label={fill(t("mytests.sitAria"), { title: test.title })}
                          disabled={sitting.starting !== null}
                          onClick={() => void sitting.sit(test.id)}
                        >
                          {sitting.starting === test.id ? t("mytests.starting") : t("mytests.sit")}
                        </button>
                        <button
                          type="button"
                          className="ghost-button"
                          aria-label={fill(t("mytests.editAria"), { title: test.title })}
                          onClick={() => navigate(`/make-test?id=${encodeURIComponent(test.id)}`)}
                        >
                          {t("mytests.edit")}
                        </button>
                        <button
                          type="button"
                          className="danger-button"
                          aria-label={fill(t("mytests.deleteAria"), { title: test.title })}
                          onClick={() => setConfirming(test.id)}
                        >
                          {t("mytests.delete")}
                        </button>
                      </>
                    )
                  }
                />
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

/** Tests sat by anyone: the published ones from every student, and a friend's on their page. */
export function SittableTestList({
  tests,
  emptyText,
  showAuthor = true
}: {
  tests: StudentTestSummary[];
  emptyText: string;
  /** Off on a friend's own page, where every test is theirs. */
  showAuthor?: boolean;
}) {
  const { t } = useLanguage();
  const sitting = useSitTest();

  return (
    <>
      <ResumeTestBanner />
      {sitting.error !== null && <ErrorBanner cause={sitting.error} />}
      {tests.length === 0 ? (
        <p className="panel-hint">{emptyText}</p>
      ) : (
        <ul className="student-test-list">
          {tests.map((test) => (
            <li key={test.id}>
              <StudentTestCard
                test={showAuthor ? test : { ...test, author: undefined }}
                actions={
                  <button
                    type="button"
                    className="primary-button"
                    aria-label={fill(t("mytests.sitAria"), { title: test.title })}
                    disabled={sitting.starting !== null}
                    onClick={() => void sitting.sit(test.id)}
                  >
                    {sitting.starting === test.id ? t("mytests.starting") : t("mytests.sit")}
                  </button>
                }
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Tests published for everyone, newest first. */
export function CommunityPanel() {
  const { t } = useLanguage();
  const [load, setLoad] = useState<Load<CommunityTests>>({ status: "loading" });
  const [retries, setRetries] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);

  useEffect(() => {
    let active = true;
    setLoad({ status: "loading" });
    fetchCommunityTests()
      .then((page) => active && setLoad({ status: "ready", items: page }))
      .catch((cause: unknown) => active && setLoad({ status: "error", cause }));
    return () => {
      active = false;
    };
  }, [retries]);

  async function showMore(from: number) {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchCommunityTests(from);
      setLoad((current) => {
        if (current.status !== "ready") return current;
        // One published in the meantime moves the rest along by a place, so
        // the last test shown can come again.
        const shown = new Set(current.items.tests.map((test) => test.id));
        const tests = [...current.items.tests, ...page.tests.filter((test) => !shown.has(test.id))];
        return { status: "ready", items: { tests, next: page.next } };
      });
    } catch (cause) {
      setMoreError(cause);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section className="panel friends-panel" aria-labelledby="community-tests-title">
      <div className="student-tests-head">
        <h2 id="community-tests-title">{t("mytests.communityTitle")}</h2>
      </div>
      <p className="panel-hint">{t("mytests.communityHint")}</p>

      {load.status === "loading" && (
        <p className="panel-hint" role="status">
          {t("mytests.loading")}
        </p>
      )}
      {load.status === "error" && <ErrorBanner cause={load.cause} onRetry={() => setRetries((count) => count + 1)} />}
      {load.status === "ready" && (
        <>
          <SittableTestList tests={load.items.tests} emptyText={t("mytests.communityEmpty")} />
          {moreError !== null && <ErrorBanner cause={moreError} />}
          {typeof load.items.next === "number" && (
            <div className="student-tests-more">
              <button
                type="button"
                className="ghost-button"
                disabled={loadingMore}
                onClick={() => void showMore(load.items.next ?? 0)}
              >
                {loadingMore ? t("mytests.loading") : t("mytests.more")}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export { ErrorBanner as StudentTestErrorBanner };
