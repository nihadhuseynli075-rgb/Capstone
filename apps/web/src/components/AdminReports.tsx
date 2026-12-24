import { useCallback, useEffect, useRef, useState } from "react";
import type { QuestionReport, ReportReason, ReportStatus } from "@grade9/shared";
import { readableAnswer, subjectName } from "@grade9/shared";
import { ApiError } from "../services/apiClient";
import { changeReportedTest, fetchReports, setReportStatus } from "../services/adminApi";
import { MathText } from "./MathText";
import { PassageText } from "./PromptText";
import { QuestionImage } from "./QuestionImage";
import { adminText } from "./adminText";

/**
 * Reported questions (session of 18 Nov 2026): questions students reported as
 * wrong, impossible or unclear after handing a test in. Each shows the
 * question as the student saw it, with its answer key, why it was reported,
 * and where it came from: the bank, with a way to edit it, or a test a student
 * made, which can be taken off the published list.
 *
 * The dashboard is in English, as the rest of it is.
 */

const REASONS: Record<ReportReason, string> = {
  "wrong-answer": "The answer key is wrong",
  "no-correct-answer": "No option is right",
  impossible: "It cannot be solved",
  unclear: "Unclear or a typo",
  other: "Something else"
};

const FILTERS: Array<{ id: ReportStatus | "all"; label: string }> = [
  { id: "open", label: "Open" },
  { id: "resolved", label: "Fixed" },
  { id: "dismissed", label: "Nothing wrong" },
  { id: "all", label: "All" }
];

export function AdminReports({
  active,
  signedIn,
  onSessionEnded,
  onEditQuestion,
  onOpenCount
}: {
  /** Whether its tab is the one shown. It is read once before that, for the tab's count. */
  active: boolean;
  /** False while the sign-in form is up. The reports are read again after it. */
  signedIn: boolean;
  onSessionEnded: () => void;
  /** Opens a bank question in the form. False when it is no longer in the bank. */
  onEditQuestion: (questionId: string) => Promise<boolean>;
  /** Tells the page how many are open, for the tab's count. */
  onOpenCount: (count: number) => void;
}) {
  const [filter, setFilter] = useState<ReportStatus | "all">("open");
  const [reports, setReports] = useState<QuestionReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const fail = useCallback(
    (cause: unknown) => {
      if (cause instanceof ApiError && cause.status === 401) return onSessionEnded();
      setError(cause instanceof Error ? cause.message : "Something went wrong.");
    },
    [onSessionEnded]
  );

  // A press refused because the session had ended. Kept apart from the error,
  // which reading the reports again after the sign-in takes away.
  const [notDone, setNotDone] = useState(false);

  /** For a press, as opposed to a reading: it is not made again by itself, so the page says so. */
  function failPress(cause: unknown) {
    if (cause instanceof ApiError && cause.status === 401) setNotDone(true);
    fail(cause);
  }

  // Each reading is numbered and only the newest is shown: on a slow line the
  // answer for the filter chosen before could land last, under the new one.
  const request = useRef(0);
  const loadedOnce = useRef(false);

  const load = useCallback(async () => {
    request.current += 1;
    const thisRequest = request.current;
    setError(null);
    try {
      const { reports: found } = await fetchReports(filter);
      if (thisRequest !== request.current) return;
      loadedOnce.current = true;
      setReports(found);
      if (filter === "open") onOpenCount(found.length);
    } catch (cause) {
      if (thisRequest === request.current) fail(cause);
    }
  }, [filter, fail, onOpenCount]);

  useEffect(() => {
    if (signedIn && (active || !loadedOnce.current)) void load();
  }, [load, signedIn, active]);

  // What the last press said does not apply when the tab is opened again.
  useEffect(() => {
    if (active) return;
    setNotice(null);
    setNotDone(false);
  }, [active]);

  // After a press, with the filter chosen by then rather than the one the
  // button was pressed under. The tab's count is of the open ones, so under
  // any other filter it is asked for on its own.
  const reload = useRef(load);
  reload.current = async () => {
    if (filter !== "open") {
      fetchReports("open").then(
        ({ reports: open }) => onOpenCount(open.length),
        () => undefined
      );
    }
    await load();
  };

  function startPress(report: QuestionReport) {
    setBusy(report.id);
    setNotice(null);
    setNotDone(false);
  }

  async function edit(report: QuestionReport) {
    startPress(report);
    setError(null);
    try {
      if (!(await onEditQuestion(report.questionId as string))) setError(adminText.reportQuestionGone);
    } catch (cause) {
      failPress(cause);
    } finally {
      setBusy(null);
    }
  }

  async function close(report: QuestionReport, status: ReportStatus) {
    startPress(report);
    try {
      await setReportStatus(report.id, status);
      setNotice(status === "open" ? "Opened again." : status === "resolved" ? "Marked as fixed." : "Marked as nothing wrong.");
      await reload.current();
    } catch (cause) {
      failPress(cause);
    } finally {
      setBusy(null);
    }
  }

  async function changeTest(report: QuestionReport, change: "unpublish" | "allow-public") {
    startPress(report);
    try {
      const { studentTest } = await changeReportedTest(report.id, change);
      setNotice(
        change === "unpublish"
          ? `"${studentTest.title}" is back to its maker's friends only.`
          : `The maker of "${studentTest.title}" can publish it again.`
      );
      await reload.current();
    } catch (cause) {
      failPress(cause);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="admin-reports">
      <h2>Reported questions</h2>
      <p className="panel-hint">
        Students report a question from their results after handing a test in. Tests made by students are published
        without a check, so this is where a wrong one shows up. Fix the question, or take a student&apos;s test off the
        published list, then mark the report as fixed.
      </p>

      <div className="chip-row" role="group" aria-label="Show reports">
        {FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            className={`chip${filter === option.id ? " selected" : ""}`}
            aria-pressed={filter === option.id}
            onClick={() => {
              if (option.id === filter) return;
              setReports(null);
              setNotDone(false);
              setFilter(option.id);
            }}
          >
            {option.label}
          </button>
        ))}
      </div>

      {notDone && (
        <p className="error-banner" role="alert">
          {adminText.notDone}
        </p>
      )}
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success-banner" role="status">
          {notice}
        </p>
      )}
      {reports === null && !error && (
        <p className="panel-hint" role="status">
          Loading reports...
        </p>
      )}
      {reports && reports.length === 0 && (
        <p className="panel-hint">{filter === "open" ? "No open reports. Nothing to check." : "None here."}</p>
      )}

      {reports && reports.length > 0 && (
        <ul className="admin-report-list">
          {reports.map((report) => (
            <li key={report.id} className={`admin-report status-${report.status}`}>
              <div className="admin-report-head">
                <span className="admin-chip">{REASONS[report.reason]}</span>
                <span className="admin-report-where">
                  {subjectName(report.subjectId)} ·{" "}
                  {report.studentTest
                    ? `student test "${report.studentTest.title}" (${report.studentTest.visibility === "public" ? "published" : "friends only"})`
                    : report.questionId
                      ? "question bank"
                      : "no longer in the bank or a test"}
                </span>
                <time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString("en-GB")}</time>
              </div>

              {report.passage && (
                <details className="review-passage">
                  <summary>Reading text: {report.passage.title}</summary>
                  <div className="review-passage-body">
                    <PassageText body={report.passage.body} />
                  </div>
                </details>
              )}
              <p className="admin-report-prompt">
                <MathText text={report.prompt} subjectId={report.subjectId} />
              </p>
              {report.imageUrl && <QuestionImage src={report.imageUrl} alt="The question's picture" lazy />}
              {report.options.length > 0 && (
                <ol className="admin-report-options" type="A">
                  {report.options.map((option, index) => (
                    <li key={index}>
                      <MathText text={option} subjectId={report.subjectId} />
                    </li>
                  ))}
                </ol>
              )}
              <p>
                <strong>Answer key: </strong>
                <MathText
                  text={readableAnswer(report.options.length ? "multiple-select" : "short-answer", report.correctAnswer)}
                  subjectId={report.subjectId}
                />
              </p>
              {report.details && (
                <p className="admin-report-details">
                  <strong>Student says: </strong>
                  {report.details}
                </p>
              )}

              <div className="admin-report-actions">
                {report.questionId && (
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={busy !== null}
                    onClick={() => void edit(report)}
                  >
                    Edit the question
                  </button>
                )}
                {report.studentTest?.visibility === "public" && (
                  <button
                    type="button"
                    className="danger-button"
                    disabled={busy !== null}
                    onClick={() => void changeTest(report, "unpublish")}
                  >
                    Take the test off the published list
                  </button>
                )}
                {report.studentTest?.takenDownAt && (
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={busy !== null}
                    onClick={() => void changeTest(report, "allow-public")}
                  >
                    Allow it on the public list again
                  </button>
                )}
                {report.status === "open" ? (
                  <>
                    <button
                      type="button"
                      className="primary-button"
                      disabled={busy !== null}
                      onClick={() => void close(report, "resolved")}
                    >
                      Mark as fixed
                    </button>
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={busy !== null}
                      onClick={() => void close(report, "dismissed")}
                    >
                      Nothing wrong
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={busy !== null}
                    onClick={() => void close(report, "open")}
                  >
                    Open again
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
