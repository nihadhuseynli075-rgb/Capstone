import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  Difficulty,
  ExamQuestion,
  OwnQuestion,
  StudentQuestionType,
  StudentTestDraft,
  StudentTestItem,
  TestVisibility
} from "@grade9/shared";
import { encodeAnswerSet, repeatedOption, studentTestLimits, studentTestTextLength } from "@grade9/shared";
import { navigate, setLeaveGuard, useRouteParam } from "../app/router";
import { MathText } from "../components/MathText";
import { PromptText } from "../components/PromptText";
import { useAuth } from "../features/auth/AuthContext";
import { currentRoute, signInRoute } from "../features/auth/returnPath";
import { fill } from "../features/friends/fill";
import { PhotoError } from "../features/profile/preparePhoto";
import { useProfile } from "../features/profile/ProfileContext";
import { needsSignInAgain } from "../features/profile/profileText";
import { picksAgain, type Picks } from "../features/studentTests/bankPicks";
import { StudentTestErrorBanner } from "../features/studentTests/StudentTestLists";
import { findTestDraft, forgetTestDraft, keepTestDraft, type KeptTestDraft } from "../features/studentTests/testDraft";
import { useLanguage, type Language, type TranslationKey } from "../lib/i18n";
import { difficultyLabel, subjectLabel, topicLabel } from "../lib/testText";
import { questionLang } from "../lib/textLang";
import { fetchBankForPicking, fetchMyTests, saveStudentTest, uploadTestPicture, type BankPage } from "../services/studentTestsApi";
import { ApiError } from "../services/apiClient";
import { fetchCatalog, type CatalogSubject } from "../services/testsApi";
import { useNumberBox } from "./TestBuilderPage";
import "../styles/friends.css";

/**
 * Making a test (session of 18 Nov 2026): the student writes their own
 * questions, picks some from the bank, or both, and chooses who can take it.
 * Opened with ?id= it edits one of their tests instead.
 *
 * The student's own questions are edited with the right answer kept by the
 * option's place, not its text, so retyping an option never loses which one
 * is right; it becomes text again when the test is saved. Everything the API
 * checks is checked here first, in the site language.
 */

const limits = studentTestLimits;
const LETTERS = "ABCDEF";
const DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];

/** One of the student's own questions while it is being written. */
interface OwnDraft {
  type: StudentQuestionType;
  prompt: string;
  options: string[];
  /** The right options, by place. One for a single right option. */
  right: number[];
  shortAnswer: string;
  explanation: string;
  imageUrl: string | null;
}

type EditorItem = { key: string; kind: "own"; own: OwnDraft } | { key: string; kind: "bank"; questionId: string };

let nextKey = 0;
const newKey = () => `item-${(nextKey += 1)}`;

/** What the page holds of a test, as it is compared with the one that was opened, and kept over a sign-in. */
interface FormState {
  title: string;
  subjectId: string;
  difficulty: Difficulty;
  visibility: TestVisibility;
  timed: boolean;
  minutes: number;
  /** A question of the student's own, or the id of a bank question. */
  items: Array<OwnDraft | string>;
}

function blankOwn(): OwnDraft {
  return { type: "multiple-choice", prompt: "", options: ["", "", "", ""], right: [], shortAnswer: "", explanation: "", imageUrl: null };
}

/** A saved question opened for editing. */
function fromOwn(question: OwnQuestion): OwnDraft {
  const rightTexts =
    question.type === "multiple-select"
      ? (() => {
          try {
            const parsed: unknown = JSON.parse(question.correctAnswer);
            return Array.isArray(parsed) ? parsed.map(String) : [];
          } catch {
            return [];
          }
        })()
      : [question.correctAnswer];
  return {
    type: question.type,
    prompt: question.prompt,
    options: question.type === "short-answer" ? ["", "", "", ""] : [...question.options],
    right: question.options.flatMap((option, index) => (rightTexts.includes(option) ? [index] : [])),
    shortAnswer: question.type === "short-answer" ? question.correctAnswer : "",
    explanation: question.explanation,
    imageUrl: question.imageUrl
  };
}

/** Whether anything has been written in a question yet. */
function hasWork(draft: OwnDraft): boolean {
  return (
    [draft.prompt, draft.shortAnswer, draft.explanation, ...draft.options].some((text) => text.trim() !== "") ||
    draft.imageUrl !== null
  );
}

/** The question as it is saved. */
function toOwn(draft: OwnDraft): OwnQuestion {
  const options = draft.type === "short-answer" ? [] : draft.options.map((option) => option.trim()).filter(Boolean);
  // The right options by place, among the ones that are filled in.
  const filled = draft.options.map((option) => option.trim());
  const rightTexts = draft.right.map((index) => filled[index]).filter(Boolean);
  const correctAnswer =
    draft.type === "short-answer"
      ? draft.shortAnswer.trim()
      : draft.type === "multiple-choice"
        ? (rightTexts[0] ?? "")
        : encodeAnswerSet(options, rightTexts);
  return {
    kind: "own",
    type: draft.type,
    prompt: draft.prompt.trim(),
    options,
    correctAnswer,
    explanation: draft.explanation.trim(),
    imageUrl: draft.imageUrl
  };
}

/** What is wrong with the test. Worded when it is shown, so a change of language rewords it too. */
interface Problem {
  key: TranslationKey;
  /** The question it is about, by its number on the page. */
  number?: number;
}

/** What is wrong with one own question, or null. Mirrors ownQuestionProblem in the API. */
function ownProblem(draft: OwnDraft, number: number): Problem | null {
  const say = (key: TranslationKey): Problem => ({ key, number });
  if (!draft.prompt.trim()) return say("maker.check.prompt");
  if (draft.type === "short-answer") return draft.shortAnswer.trim() ? null : say("maker.check.answer");

  const filled = draft.options.map((option) => option.trim()).filter(Boolean);
  if (filled.length < limits.minOptions) return say("maker.check.options");
  if (repeatedOption(filled) !== null) return say("maker.check.repeated");
  const rightFilled = draft.right.filter((index) => draft.options[index]?.trim());
  if (rightFilled.length === 0) return say("maker.check.right");
  return null;
}

/** The page starts afresh for another account, so one student's test is never on the next one's screen. */
export function MakeTestPage() {
  const { user } = useAuth();
  // The account that was last signed in: signing out, or a sign-in that ended, is not another account.
  const [account, setAccount] = useState(user?.id ?? null);
  if (user && user.id !== account) setAccount(user.id);
  return <TestMaker key={account} account={account} />;
}

function TestMaker({ account }: { account: string | null }) {
  const { language, t } = useLanguage();
  const { user, configured } = useAuth();
  const { profile } = useProfile();
  const editingId = useRouteParam("id");

  const [catalog, setCatalog] = useState<CatalogSubject[] | null>(null);
  const [catalogError, setCatalogError] = useState<unknown>(null);
  const [catalogRetries, setCatalogRetries] = useState(0);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loaded, setLoaded] = useState(!editingId);

  const [title, setTitle] = useState("");
  const [subjectId, setSubjectId] = useState("math");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [visibility, setVisibility] = useState<TestVisibility>("friends");
  const [timed, setTimed] = useState(false);
  const minutesBox = useNumberBox(20, 1, limits.maxMinutes);
  const minutes = minutesBox.value;
  const [items, setItems] = useState<EditorItem[]>([]);
  const [picks, setPicks] = useState<Picks>({});
  // The site language the picks are in; null when that is not known.
  const picksIn = useRef<Language | null>(language);

  const [bankOpen, setBankOpen] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  // The questions whose picture is on its way, by key.
  const [uploading, setUploading] = useState<ReadonlySet<string>>(new Set());
  const [reloads, setReloads] = useState(0);

  // The id a new test is saved under, the same on every try (see saveStudentTest).
  const newId = useRef<string>(crypto.randomUUID());
  // The version that was opened, and how much text it held.
  const opened = useRef<KeptTestDraft["opened"]>({ textLength: 0 });
  // An admin took it off the public list: it can be for friends only until they allow it again.
  const [takenDown, setTakenDown] = useState(false);
  const [baseline, setBaseline] = useState<string | null>(null);

  // Left while it is saving, the page must not take the student anywhere when the answer comes.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  function show(form: FormState) {
    setTitle(form.title);
    setSubjectId(form.subjectId);
    setDifficulty(form.difficulty);
    setVisibility(form.visibility);
    setTimed(form.timed);
    minutesBox.set(form.minutes);
    setItems(
      form.items.map((item) =>
        typeof item === "string"
          ? { key: newKey(), kind: "bank", questionId: item }
          : { key: newKey(), kind: "own", own: item }
      )
    );
  }

  useEffect(() => {
    let active = true;
    setCatalogError(null);
    fetchCatalog()
      .then((subjects) => active && setCatalog(subjects))
      .catch((cause: unknown) => active && setCatalogError(cause));
    return () => {
      active = false;
    };
  }, [catalogRetries]);

  // Editing: the test as it was saved, and the bank questions it picks. First
  // of all, though, the test that was on this page when the sign-in ended.
  useEffect(() => {
    if (!user) return;

    const kept = findTestDraft(user.id, editingId);
    if (kept) {
      show(JSON.parse(kept.form) as FormState);
      setPicks(kept.picks);
      picksIn.current = null;
      setBaseline(kept.baseline);
      newId.current = kept.newId;
      opened.current = kept.opened;
      setTakenDown(kept.opened.takenDown === true);
      setSaveError(null);
      setLoaded(true);
      // A moment later: in development React runs an effect twice, and the second has to find it too.
      window.setTimeout(forgetTestDraft, 0);
      return;
    }

    if (!editingId) return;
    let active = true;
    setLoaded(false);
    setLoadError(null);
    setSaveError(null);
    setBaseline(null);
    fetchMyTests(language)
      .then((mine) => {
        if (!active) return;
        const test = mine.tests.find((candidate) => candidate.id === editingId);
        if (!test) {
          setLoadError(Object.assign(new Error("gone"), { gone: true }));
          setLoaded(true);
          return;
        }
        show({
          title: test.title,
          subjectId: test.subjectId,
          difficulty: test.difficulty,
          visibility: test.visibility,
          timed: test.timeLimitMinutes !== null,
          minutes: test.timeLimitMinutes ?? 20,
          items: test.items.map((item) => (item.kind === "own" ? fromOwn(item) : item.questionId))
        });
        opened.current = {
          updatedAt: test.updatedAt,
          textLength: studentTestTextLength(test),
          takenDown: Boolean(test.takenDownAt)
        };
        setTakenDown(Boolean(test.takenDownAt));
        setPicks(mine.picks);
        picksIn.current = language;
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setLoadError(cause);
        setLoaded(true);
      });
    return () => {
      active = false;
    };
    // Not on a change of language: loading again would undo what has been changed.
  }, [user?.id, editingId, reloads]);

  // The bank questions in the test follow the site language, as the bank beside
  // them does. Nothing else in the test changes, and when they cannot be loaded
  // they stay as they are.
  useEffect(() => {
    if (!user || !loaded || picksIn.current === language) return;
    let active = true;
    picksIn.current = null;
    picksAgain(picks, async (subject, topicId) => (await fetchBankForPicking(subject, { language, topicId })).questions)
      .then((again) => {
        if (!active) return;
        setPicks((current) => ({ ...current, ...again }));
        picksIn.current = language;
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user?.id, loaded, language]);

  const full = items.length >= limits.maxQuestions;
  const subjects = catalog ?? [];
  const pickedIds = useMemo(
    () => new Set(items.flatMap((item) => (item.kind === "bank" ? [item.questionId] : []))),
    [items]
  );

  // Unsaved work is asked about before it is left, as a paper in progress is:
  // a test of twenty questions typed on a phone was lost to one tap on the
  // back button. "Changed" is against the test as it was opened, so opening
  // one and leaving it untouched asks nothing.
  const form: FormState = {
    title,
    subjectId,
    difficulty,
    visibility,
    timed,
    minutes,
    items: items.map((item) => (item.kind === "own" ? item.own : item.questionId))
  };
  const snapshot = JSON.stringify(form);
  const leaving = useRef(false);
  useEffect(() => {
    if (loaded && baseline === null) setBaseline(snapshot);
  }, [loaded, baseline, snapshot]);
  const dirty = baseline !== null && snapshot !== baseline;

  // What was wrong is said about the test as it was saved: it goes once the test is changed.
  useEffect(() => setProblem(null), [snapshot]);

  // The sign-in ended (here, in another tab, or on the server) with work on the
  // page. The way to sign in leads off it, so the work is kept in this tab, for
  // this account only, and put back when the page is opened again.
  const signInEnded = !user || (saveError !== null && needsSignInAgain(saveError));
  useEffect(() => {
    // Not after Sign out pressed here, which has asked whether to drop it.
    if (!signInEnded || leaving.current || !dirty || account === null || baseline === null) return;
    keepTestDraft({ account, editingId, newId: newId.current, opened: opened.current, baseline, form: snapshot, picks });
  }, [signInEnded, dirty, account, editingId, baseline, snapshot, picks]);

  useEffect(() => {
    if (!dirty || signInEnded) return;
    const question = t("maker.leaveConfirm");
    const stopGuard = setLeaveGuard((to) => {
      if (leaving.current || to === "/make-test") return true;
      leaving.current = window.confirm(question);
      return leaving.current;
    });
    // Closing or reloading the tab is asked about by the browser, in its own words.
    const onUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      stopGuard();
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [dirty, signInEnded, t]);

  if (!user) {
    return (
      <div className="stack">
        <section>
          <h1>{t("maker.titleNew")}</h1>
        </section>
        <section className="panel friends-panel">
          <p className="panel-hint">
            {!configured ? t("settings.notConfigured") : dirty ? t("maker.draftKept") : t("maker.signedOut")}
          </p>
          {configured && (
            <div className="settings-actions">
              <a className="primary-button" href={`#${signInRoute("login", currentRoute())}`}>
                {t("nav.signIn")}
              </a>
            </div>
          )}
        </section>
      </div>
    );
  }

  function update(key: string, change: (own: OwnDraft) => OwnDraft) {
    setItems((current) =>
      current.map((item) => (item.key === key && item.kind === "own" ? { ...item, own: change(item.own) } : item))
    );
  }

  function move(index: number, step: -1 | 1) {
    setItems((current) => {
      const target = index + step;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function addPick(question: ExamQuestion) {
    if (full || pickedIds.has(question.id)) return;
    setPicks((current) => ({ ...current, [question.id]: question }));
    setItems((current) => [...current, { key: newKey(), kind: "bank", questionId: question.id }]);
  }

  function remove(item: EditorItem) {
    if (item.kind === "own" && hasWork(item.own)) {
      // A picture goes for those who have taken the test too; a new test nobody has.
      const picture = editingId && item.own.imageUrl ? ` ${t("maker.removeConfirmPicture")}` : "";
      if (!window.confirm(t("maker.removeConfirm") + picture)) return;
    }
    setItems((current) => current.filter((other) => other.key !== item.key));
  }

  /** `overNewer` saves over a version that was saved somewhere else meanwhile. */
  async function save(overNewer = false) {
    setProblem(null);
    setSaveError(null);

    if (!title.trim()) return setProblem({ key: "maker.check.title" });
    // A pick the bank no longer has is left out rather than saved.
    const kept = items.filter((item) => item.kind === "own" || picks[item.questionId] !== null);
    if (kept.length === 0) return setProblem({ key: "maker.check.none" });
    // By its number on the page, where the ones left out still stand.
    for (const [index, item] of items.entries()) {
      if (item.kind !== "own") continue;
      const found = ownProblem(item.own, index + 1);
      if (found) return setProblem(found);
    }

    const draft: StudentTestDraft = {
      title: title.trim(),
      subjectId,
      difficulty,
      visibility,
      timeLimitMinutes: timed ? minutes : null,
      items: kept.map((item): StudentTestItem =>
        item.kind === "own" ? toOwn(item.own) : { kind: "bank", questionId: item.questionId }
      )
    };

    if (studentTestTextLength(draft) > Math.max(limits.maxTotalText, opened.current.textLength)) {
      return setProblem({ key: "maker.check.tooLong" });
    }

    setSaving(true);
    try {
      await saveStudentTest(editingId, draft, {
        newId: newId.current,
        updatedAt: overNewer ? undefined : opened.current.updatedAt
      });
      forgetTestDraft();
      // The student went somewhere else meanwhile, and stays there.
      if (!onScreen.current) return;
      // Saved: nothing is left to lose on the way out.
      leaving.current = true;
      navigate("/friends?tab=mine");
    } catch (cause) {
      setSaveError(cause);
      setSaving(false);
      if (cause instanceof ApiError && cause.code === "taken-down") {
        opened.current.takenDown = true;
        setTakenDown(true);
        setVisibility("friends");
      }
    }
  }

  if (!loaded) {
    return (
      <p className="panel-hint" role="status">
        {t("mytests.loading")}
      </p>
    );
  }

  if (loadError !== null) {
    return (
      <div className="stack">
        <a className="link-button friend-page-back" href="#/friends?tab=mine">
          ← {t("maker.back")}
        </a>
        {(loadError as { gone?: boolean }).gone ? (
          <p className="error-banner" role="alert">
            {t("mytests.error.gone")}
          </p>
        ) : (
          <StudentTestErrorBanner cause={loadError} onRetry={() => setReloads((count) => count + 1)} />
        )}
      </div>
    );
  }

  const pictureOnItsWay = items.some((item) => uploading.has(item.key));

  return (
    <div className="stack make-test">
      <a className="link-button friend-page-back" href="#/friends?tab=mine">
        ← {t("maker.back")}
      </a>
      {/* Nothing can be written while it is being saved: it would not be in what is saved. */}
      <fieldset className="stack maker-form" disabled={saving}>
      <section>
        <h1>{editingId ? t("maker.titleEdit") : t("maker.titleNew")}</h1>
        <p className="lede">{t("maker.lede")}</p>
      </section>

      <section className="panel" aria-labelledby="maker-details-title">
        <h2 id="maker-details-title">{t("maker.detailsTitle")}</h2>
        <div className="maker-fields">
          <label className="maker-field maker-field-wide">
            <span>{t("maker.testTitle")}</span>
            <input
              type="text"
              value={title}
              maxLength={limits.maxTitle}
              onChange={(event) => setTitle(event.currentTarget.value)}
            />
          </label>
          <label className="maker-field">
            <span>{t("maker.subject")}</span>
            <select value={subjectId} onChange={(event) => setSubjectId(event.currentTarget.value)}>
              {(subjects.length ? subjects.map((subject) => subject.id) : ["math", "english", "russian", "azerbaijani"]).map(
                (id) => (
                  <option key={id} value={id}>
                    {subjectLabel(t, id)}
                  </option>
                )
              )}
            </select>
          </label>
          <label className="maker-field">
            <span>{t("maker.difficulty")}</span>
            <select value={difficulty} onChange={(event) => setDifficulty(event.currentTarget.value as Difficulty)}>
              {DIFFICULTIES.map((level) => (
                <option key={level} value={level}>
                  {difficultyLabel(t, level)}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="maker-field maker-time">
            <legend>{t("maker.timeLimit")}</legend>
            <label className="maker-inline">
              <input type="checkbox" checked={timed} onChange={(event) => setTimed(event.currentTarget.checked)} />
              <span>{t("maker.timed")}</span>
            </label>
            {timed && (
              <label className="maker-inline">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={minutesBox.text}
                  onChange={(event) => minutesBox.change(event.currentTarget.value)}
                  onBlur={() => minutesBox.settle()}
                  className="maker-minutes"
                />
                <span>{t("maker.minutes")}</span>
                <span className="field-hint">
                  {fill(t("builder.minutesRange"), { min: "1", max: String(limits.maxMinutes) })}
                </span>
              </label>
            )}
          </fieldset>
        </div>

        <fieldset className="maker-who">
          <legend>{t("maker.whoTitle")}</legend>
          {takenDown && <p className="warning-banner">{t("mytests.takenDown")}</p>}
          {(["friends", "public"] as TestVisibility[]).map((choice) => (
            <label key={choice} className={`maker-who-option${visibility === choice ? " selected" : ""}`}>
              <input
                type="radio"
                name="visibility"
                checked={visibility === choice}
                disabled={takenDown && choice === "public"}
                onChange={() => setVisibility(choice)}
              />
              <span>
                <strong>{choice === "friends" ? t("maker.friendsOnly") : t("maker.everyone")}</strong>
                <span className="field-hint">{choice === "friends" ? t("maker.friendsOnlyHint") : t("maker.everyoneHint")}</span>
                {choice === "public" && profile?.username && (
                  <span className="field-hint">
                    {fill(t("maker.everyoneShows"), { username: profile.username })}
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      </section>

      <section className="panel" aria-labelledby="maker-questions-title">
        <h2 id="maker-questions-title">{t("maker.questionsTitle")}</h2>
        {items.length === 0 && <p className="panel-hint">{t("maker.questionsEmpty")}</p>}

        <ol className="maker-items">
          {items.map((item, index) => (
            <li key={item.key} className="maker-item">
              <div className="maker-item-head">
                <strong>{fill(t("maker.questionN"), { n: String(index + 1) })}</strong>
                {item.kind === "bank" && <span className="maker-tag">{t("maker.fromBank")}</span>}
                <span className="maker-item-tools">
                  <button type="button" className="ghost-button" disabled={index === 0} onClick={() => move(index, -1)}>
                    ↑ <span className="visually-hidden">{t("maker.moveUp")}</span>
                  </button>
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={index === items.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    ↓ <span className="visually-hidden">{t("maker.moveDown")}</span>
                  </button>
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => remove(item)}
                  >
                    {t("maker.remove")}
                  </button>
                </span>
              </div>

              {item.kind === "bank" ? (
                <BankItemPreview question={picks[item.questionId]} />
              ) : (
                <OwnEditor
                  own={item.own}
                  subjectId={subjectId}
                  number={index + 1}
                  onChange={(change) => update(item.key, change)}
                  uploading={uploading.has(item.key)}
                  onUploading={(on) =>
                    setUploading((current) => {
                      const next = new Set(current);
                      if (on) next.add(item.key);
                      else next.delete(item.key);
                      return next;
                    })
                  }
                />
              )}
            </li>
          ))}
        </ol>

        {full && <p className="field-hint">{t("maker.limitReached")}</p>}
        <div className="maker-add">
          <button
            type="button"
            className="ghost-button"
            disabled={full}
            onClick={() => setItems((current) => [...current, { key: newKey(), kind: "own", own: blankOwn() }])}
          >
            + {t("maker.writeQuestion")}
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={full}
            aria-expanded={bankOpen}
            onClick={() => setBankOpen((open) => !open)}
          >
            + {t("maker.addFromBank")}
          </button>
        </div>

        {bankOpen && (
          <BankPicker
            subjectId={subjectId}
            catalog={subjects}
            catalogError={catalogError}
            onRetryCatalog={() => setCatalogRetries((count) => count + 1)}
            picked={pickedIds}
            full={full}
            onAdd={addPick}
            onClose={() => setBankOpen(false)}
          />
        )}
      </section>
      </fieldset>

      {problem && (
        <p className="error-banner" role="alert">
          {fill(t(problem.key), { n: String(problem.number ?? "") })}
        </p>
      )}
      {saveError !== null && <StudentTestErrorBanner cause={saveError} />}
      {saveError instanceof ApiError && (saveError.code === "changed" || saveError.code === "taken-down") && (
        <div className="maker-add">
          <button type="button" className="ghost-button" disabled={saving} onClick={() => void save(true)}>
            {t("maker.saveAnyway")}
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={saving}
            onClick={() => {
              if (window.confirm(t("maker.leaveConfirm"))) setReloads((count) => count + 1);
            }}
          >
            {t("maker.openNewer")}
          </button>
        </div>
      )}

      <div className="maker-save">
        <button
          type="button"
          className="primary-button"
          disabled={saving || pictureOnItsWay}
          onClick={() => void save()}
        >
          {saving ? t("maker.saving") : pictureOnItsWay ? t("maker.uploading") : t("maker.save")}
        </button>
      </div>
    </div>
  );
}

/** A bank question in the list: its text as it will be shown, or a note that it has left the bank. */
function BankItemPreview({ question }: { question: ExamQuestion | null | undefined }) {
  const { language, t } = useLanguage();
  if (question === null) return <p className="warning-banner">{t("maker.bankGone")}</p>;
  if (!question) return null;
  return (
    <div className="maker-preview">
      <p className="maker-preview-prompt">
        <PromptText prompt={question.prompt} part="lead" subjectId={question.subjectId} lang={questionLang(question.subjectId, question.prompt, language)} />
      </p>
      <PromptText prompt={question.prompt} part="statements" subjectId={question.subjectId} lang={questionLang(question.subjectId, question.prompt, language)} />
      {question.imageUrl && (
        <img className="maker-picture" src={question.imageUrl} alt={t("exam.diagram")} loading="lazy" />
      )}
      {question.options.length > 0 && (
        <ol className="maker-preview-options" type="A">
          {question.options.map((option, index) => (
            <li key={index} lang={questionLang(question.subjectId, option, language)}>
              <MathText text={option} subjectId={question.subjectId} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** One of the student's own questions, being written. */
function OwnEditor({
  own,
  subjectId,
  number,
  onChange,
  uploading,
  onUploading
}: {
  own: OwnDraft;
  subjectId: string;
  number: number;
  onChange: (change: (own: OwnDraft) => OwnDraft) => void;
  /** Kept by the page, which cannot save the test while a picture is on its way. */
  uploading: boolean;
  onUploading: (on: boolean) => void;
}) {
  const { language, t } = useLanguage();
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const choice = own.type !== "short-answer";

  async function upload(file: File) {
    onUploading(true);
    setUploadError(null);
    try {
      const imageUrl = await uploadTestPicture(file);
      onChange((current) => ({ ...current, imageUrl }));
    } catch (cause) {
      setUploadError(cause);
    } finally {
      onUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function setRight(index: number, on: boolean) {
    onChange((current) => ({
      ...current,
      right:
        current.type === "multiple-choice"
          ? [index]
          : on
            ? [...new Set([...current.right, index])].sort()
            : current.right.filter((other) => other !== index)
    }));
  }

  function removeOption(index: number) {
    onChange((current) => ({
      ...current,
      options: current.options.filter((_, other) => other !== index),
      // Places after the removed option move up by one.
      right: current.right.filter((other) => other !== index).map((other) => (other > index ? other - 1 : other))
    }));
  }

  return (
    <div className="maker-own">
      <label className="maker-field">
        <span>{t("maker.type")}</span>
        <select
          value={own.type}
          onChange={(event) => {
            const type = event.currentTarget.value as StudentQuestionType;
            // One right option keeps only the first of several.
            onChange((current) => ({ ...current, type, right: type === "multiple-choice" ? current.right.slice(0, 1) : current.right }));
          }}
        >
          <option value="multiple-choice">{t("maker.typeChoice")}</option>
          <option value="multiple-select">{t("maker.typeMulti")}</option>
          <option value="short-answer">{t("maker.typeShort")}</option>
        </select>
      </label>

      <label className="maker-field">
        <span>{t("maker.prompt")}</span>
        <textarea
          rows={3}
          value={own.prompt}
          maxLength={limits.maxPrompt}
          aria-describedby={`${id}-prompt-hint`}
          onChange={(event) => {
            const prompt = event.currentTarget.value;
            onChange((current) => ({ ...current, prompt }));
          }}
        />
        <span className="field-hint" id={`${id}-prompt-hint`}>
          {t("maker.promptHint")}
        </span>
      </label>
      {own.prompt.trim() && (
        <div className="maker-preview" aria-label={t("maker.preview")}>
          <span className="maker-preview-label">{t("maker.preview")}</span>
          <p className="maker-preview-prompt">
            <PromptText prompt={own.prompt} part="lead" subjectId={subjectId} lang={questionLang(subjectId, own.prompt, language)} />
          </p>
          <PromptText prompt={own.prompt} part="statements" subjectId={subjectId} lang={questionLang(subjectId, own.prompt, language)} />
        </div>
      )}

      {choice ? (
        <fieldset className="maker-options">
          <legend>
            {t("maker.options")}{" "}
            <span className="maker-tick-hint">
              {t(own.type === "multiple-choice" ? "maker.tickRight" : "maker.tickAllRight")}
            </span>
          </legend>
          {own.options.map((option, index) => {
            const letter = LETTERS[index];
            const isRight = own.right.includes(index);
            return (
              <div key={index} className={`maker-option${isRight ? " right" : ""}`}>
                <span className="option-letter" aria-hidden="true">
                  {letter}
                </span>
                <input
                  type="text"
                  value={option}
                  maxLength={limits.maxOption}
                  aria-label={fill(t("maker.optionN"), { letter })}
                  onChange={(event) => {
                    const text = event.currentTarget.value;
                    onChange((current) => ({
                      ...current,
                      options: current.options.map((other, place) => (place === index ? text : other))
                    }));
                  }}
                />
                <label className="maker-right">
                  <input
                    type={own.type === "multiple-choice" ? "radio" : "checkbox"}
                    name={`${id}-right`}
                    checked={isRight}
                    aria-label={fill(t("maker.rightOptionAria"), { letter })}
                    onChange={(event) => setRight(index, event.currentTarget.checked)}
                  />
                  <span className="maker-right-word" aria-hidden="true">
                    {t("maker.rightOption")}
                  </span>
                </label>
                {own.options.length > limits.minOptions && (
                  <button
                    type="button"
                    className="ghost-button maker-remove-option"
                    aria-label={fill(t("maker.removeOption"), { letter })}
                    onClick={() => removeOption(index)}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          {own.options.length < limits.maxOptions && (
            <button
              type="button"
              className="link-button"
              onClick={() => onChange((current) => ({ ...current, options: [...current.options, ""] }))}
            >
              + {t("maker.addOption")}
            </button>
          )}
        </fieldset>
      ) : (
        <label className="maker-field">
          <span>{t("maker.answer")}</span>
          <input
            type="text"
            value={own.shortAnswer}
            maxLength={limits.maxAnswer}
            aria-describedby={`${id}-answer-hint`}
            onChange={(event) => {
              const shortAnswer = event.currentTarget.value;
              onChange((current) => ({ ...current, shortAnswer }));
            }}
          />
          <span className="field-hint" id={`${id}-answer-hint`}>
            {t("maker.answerHint")}
          </span>
        </label>
      )}

      <label className="maker-field">
        <span>{t("maker.explanation")}</span>
        <textarea
          rows={2}
          value={own.explanation}
          maxLength={limits.maxExplanation}
          aria-describedby={`${id}-explanation-hint`}
          onChange={(event) => {
            const explanation = event.currentTarget.value;
            onChange((current) => ({ ...current, explanation }));
          }}
        />
        <span className="field-hint" id={`${id}-explanation-hint`}>
          {t("maker.explanationHint")}
        </span>
      </label>

      <div className="maker-field">
        <span>{t("maker.picture")}</span>
        {own.imageUrl && (
          <img className="maker-picture" src={own.imageUrl} alt={fill(t("maker.pictureAlt"), { n: String(number) })} />
        )}
        <div className="maker-picture-actions">
          {/* Hidden outright, and opened by the button beside it, as the profile
              photo's is (PhotoPanel). Kept on screen only by the visually-hidden
              class, it lost to the rule that gives every file input the full
              width, sat 61px to the right of the phone's edge, scrolled the
              page sideways, and was a Tab stop with no label (BUG-047). */}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            id={`${id}-picture`}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void upload(file);
            }}
          />
          <button type="button" className="ghost-button" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? t("maker.uploading") : own.imageUrl ? t("maker.changePicture") : t("maker.addPicture")}
          </button>
          {own.imageUrl && (
            <button
              type="button"
              className="link-button"
              onClick={() => onChange((current) => ({ ...current, imageUrl: null }))}
            >
              {t("maker.removePicture")}
            </button>
          )}
        </div>
        <span className="field-hint">{t("maker.pictureHint")}</span>
        {uploadError !== null &&
          // The two refusals of the picture itself, in the site language; the
          // rest (signed out, too many) as any failure here is worded.
          (uploadError instanceof PhotoError ||
          (uploadError instanceof ApiError && (uploadError.status === 400 || uploadError.status === 413)) ? (
            <p className="error-banner" role="alert">
              {(uploadError instanceof PhotoError ? uploadError.problem === "too-large" : uploadError.status === 413)
                ? t("maker.pictureTooBig")
                : t("maker.pictureNotImage")}
            </p>
          ) : (
            <StudentTestErrorBanner cause={uploadError} />
          ))}
      </div>
    </div>
  );
}

/** The bank, to pick questions from: by topic or words, shown without answers. */
function BankPicker({
  subjectId,
  catalog,
  catalogError,
  onRetryCatalog,
  picked,
  full,
  onAdd,
  onClose
}: {
  subjectId: string;
  catalog: CatalogSubject[];
  /** Why the topics could not be loaded, or null. */
  catalogError: unknown;
  onRetryCatalog: () => void;
  picked: ReadonlySet<string>;
  full: boolean;
  onAdd: (question: ExamQuestion) => void;
  onClose: () => void;
}) {
  const { language, t } = useLanguage();
  const [retries, setRetries] = useState(0);
  // A topic belongs to its subject: with another subject chosen it is "all" again.
  const [topic, setTopic] = useState({ subjectId, id: "" });
  const topicId = topic.subjectId === subjectId ? topic.id : "";
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState(search);
  const [load, setLoad] = useState<
    { status: "loading" } | ({ status: "ready" } & BankPage) | { status: "error"; cause: unknown }
  >({ status: "loading" });
  const topics = catalog.find((subject) => subject.id === subjectId)?.topics ?? [];

  // The search is sent a moment after typing stops, not on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => setAsked(search), 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    setLoad({ status: "loading" });
    fetchBankForPicking(subjectId, { language, topicId: topicId || undefined, search: asked })
      .then((page) => active && setLoad({ status: "ready", ...page }))
      .catch((cause: unknown) => active && setLoad({ status: "error", cause }));
    return () => {
      active = false;
    };
  }, [subjectId, topicId, asked, language, retries]);

  return (
    <div className="maker-bank" role="region" aria-labelledby="maker-bank-title">
      <div className="maker-bank-head">
        <h3 id="maker-bank-title">
          {t("maker.bankTitle")}: {subjectLabel(t, subjectId)}
        </h3>
        <button type="button" className="ghost-button" onClick={onClose}>
          {t("maker.close")}
        </button>
      </div>
      <p className="field-hint">{t("maker.bankHint")}</p>
      <div className="maker-fields">
        <label className="maker-field">
          <span>{t("maker.bankTopic")}</span>
          <select value={topicId} onChange={(event) => setTopic({ subjectId, id: event.currentTarget.value })}>
            <option value="">{t("maker.bankAllTopics")}</option>
            {topics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topicLabel(t, subjectId, topic.id, topic.name)}
              </option>
            ))}
          </select>
        </label>
        <label className="maker-field">
          <span>{t("maker.bankSearch")}</span>
          <input
            type="search"
            value={search}
            placeholder={t("maker.bankSearchPlaceholder")}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </label>
      </div>

      {load.status === "loading" && (
        <p className="panel-hint" role="status">
          {t("maker.bankLoading")}
        </p>
      )}
      {/* One message for both: with the server away the topics and the questions fail together. */}
      {(load.status === "error" || catalogError !== null) && (
        <StudentTestErrorBanner
          cause={load.status === "error" ? load.cause : catalogError}
          onRetry={() => {
            if (load.status === "error") setRetries((count) => count + 1);
            if (catalogError !== null) onRetryCatalog();
          }}
        />
      )}
      {load.status === "ready" &&
        (load.questions.length === 0 ? (
          <p className="panel-hint">{t("maker.bankEmpty")}</p>
        ) : (
          <ul className="maker-bank-list">
            {load.questions.map((question) => {
              const added = picked.has(question.id);
              return (
                <li key={question.id} className="maker-bank-item">
                  <div className="maker-bank-text">
                    <span className="maker-bank-meta">
                      {topicLabel(t, question.subjectId, question.topicId)} ·{" "}
                      <span className="level-tag" data-level={question.difficulty}>
                        {difficultyLabel(t, question.difficulty)}
                      </span>
                    </span>
                    <BankItemPreview question={question} />
                  </div>
                  <button
                    type="button"
                    className={added ? "ghost-button" : "primary-button"}
                    disabled={added || full}
                    onClick={() => onAdd(question)}
                  >
                    {added ? t("maker.added") : t("maker.add")}
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
      {load.status === "ready" && load.total > load.questions.length && (
        <p className="field-hint">
          {fill(t("maker.bankCut"), { shown: String(load.questions.length), total: String(load.total) })}
        </p>
      )}
    </div>
  );
}
