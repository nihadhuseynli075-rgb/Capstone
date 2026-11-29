import { useRef, useState } from "react";
import type { BankQuestion, Difficulty, StudentQuestionType } from "@grade9/shared";
import {
  aiQuestionLimits,
  aiQuestionSource,
  difficultyNames,
  questionTypeNames,
  readableAnswer,
  studentQuestionTypes,
  subjects,
  topicIdFor
} from "@grade9/shared";
import { writeQuestionsWithAi } from "../services/adminApi";
import { ApiError } from "../services/apiClient";
import { MathText } from "./MathText";

const levels: Difficulty[] = ["easy", "medium", "hard"];

/**
 * Write with AI (session of 25 Nov 2026): the AI (Gemini or ChatGPT) writes questions on a topic,
 * and they are saved as drafts. Nothing here puts one in a test. Each is
 * opened in the question form, checked, and saved there, as any draft is.
 *
 * The dashboard is in English, as the rest of it is.
 */
export function AdminAiQuestions({
  model,
  written,
  onWritten,
  onEdit,
  onSessionEnded
}: {
  /** The AI model set up (Gemini or ChatGPT), or null when none is. */
  model: string | null;
  /** What has been written since the dashboard was opened, as each one is now. */
  written: BankQuestion[];
  onWritten: (questions: BankQuestion[]) => void;
  onEdit: (question: BankQuestion) => void;
  onSessionEnded: () => void;
}) {
  const [subjectId, setSubjectId] = useState<string>("math");
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty>("hard");
  const [type, setType] = useState<StudentQuestionType>("multiple-choice");
  const [count, setCount] = useState(5);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const knownTopics = subjects.find((subject) => subject.id === subjectId)?.topics ?? [];

  async function write() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { questions, dropped } = await writeQuestionsWithAi({
        subjectId,
        topicId: topicIdFor(topic, knownTopics),
        difficulty,
        type,
        count,
        note: note.trim()
      });
      onWritten(questions);
      const saved = `${questions.length} question${questions.length === 1 ? "" : "s"} saved as drafts.`;
      setNotice(dropped > 0 ? `${saved} ${dropped} left out: not valid, or already in the bank.` : saved);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionEnded();
      else setError(cause instanceof Error ? cause.message : "Something went wrong.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (model === null) {
    return (
      <div className="admin-ai">
        <h2>Write with AI</h2>
        <p className="warning-banner" role="status">
          AI is not set up yet. Create an API key in Google AI Studio, put it in the API&apos;s GEMINI_API_KEY setting
          and restart the API.
        </p>
      </div>
    );
  }

  return (
    <div className="admin-ai">
      <h2>Write with AI</h2>
      <p className="panel-hint">
        The AI ({model}) writes questions in the style of the ones already in the bank. They are saved as drafts, which
        are in no test. Open each one, work it out yourself, fix what needs fixing and save it: saving is what puts it
        in tests.
      </p>

      <form
        className="admin-ai-form"
        onSubmit={(event) => {
          event.preventDefault();
          void write();
        }}
      >
        <label>
          Subject
          <select
            value={subjectId}
            onChange={(event) => {
              setSubjectId(event.target.value);
              // A topic belongs to its subject.
              setTopic("");
            }}
          >
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Topic
          <input
            type="text"
            list="ai-known-topics"
            value={topic}
            required
            placeholder="e.g. algebra"
            autoComplete="off"
            onChange={(event) => setTopic(event.target.value)}
          />
          <datalist id="ai-known-topics">
            {knownTopics.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </datalist>
        </label>
        <label>
          Difficulty
          <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as Difficulty)}>
            {levels.map((level) => (
              <option key={level} value={level}>
                {difficultyNames[level]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select value={type} onChange={(event) => setType(event.target.value as StudentQuestionType)}>
            {studentQuestionTypes.map((item) => (
              <option key={item} value={item}>
                {questionTypeNames[item]}
              </option>
            ))}
          </select>
        </label>
        <label>
          How many
          <select value={count} onChange={(event) => setCount(Number(event.target.value))}>
            {Array.from({ length: aiQuestionLimits.maxCount }, (_, index) => index + aiQuestionLimits.minCount).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="admin-ai-note">
          Anything else (optional)
          <textarea
            rows={2}
            value={note}
            maxLength={aiQuestionLimits.maxNote}
            placeholder="e.g. word problems about percentages"
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <button type="submit" className="primary-button" aria-disabled={busy || undefined} disabled={!topic.trim()}>
          {busy ? "Writing and checking..." : "Write questions"}
        </button>
      </form>

      {busy && (
        <p className="panel-hint" role="status">
          This can take a minute or two. Each question is solved a second time without its answer, to check the key.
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

      {written.length > 0 && (
        <ul className="admin-report-list">
          {written.map((question) => (
            <li key={question.id} className="admin-report">
              <div className="admin-report-head">
                <span className="admin-chip">{question.status === "ready" ? "Saved, in tests" : "Draft"}</span>
                <span className="admin-report-where">
                  {question.topicId} · {difficultyNames[question.difficulty]} · {questionTypeNames[question.type]}
                </span>
              </div>
              <p className="admin-report-prompt">
                <MathText text={question.prompt} subjectId={question.subjectId} />
              </p>
              {question.options.length > 0 && (
                <ol className="admin-report-options" type="A">
                  {question.options.map((option, index) => (
                    <li key={index}>
                      <MathText text={option} subjectId={question.subjectId} />
                    </li>
                  ))}
                </ol>
              )}
              <p>
                <strong>Answer: </strong>
                <MathText text={readableAnswer(question.type, question.correctAnswer)} subjectId={question.subjectId} />
              </p>
              {question.explanation && (
                <p>
                  <strong>Why: </strong>
                  <MathText text={question.explanation} subjectId={question.subjectId} />
                </p>
              )}
              {question.status !== "ready" && question.source === aiQuestionSource.unconfirmed && (
                <p className="warning-banner">
                  Solving it again without the answer did not come to the same result. Check this one with extra care.
                </p>
              )}
              <div className="admin-report-actions">
                <button type="button" className="primary-button" onClick={() => onEdit(question)}>
                  {question.status === "ready" ? "Edit" : "Check and save"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
