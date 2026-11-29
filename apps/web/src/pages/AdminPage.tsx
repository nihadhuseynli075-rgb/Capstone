import { useCallback, useEffect, useRef, useState } from "react";
import type { BankQuestion, Passage, QuestionDraft, QuestionStatus } from "@grade9/shared";
import { markLimits } from "@grade9/shared";
import { AdminAiQuestions } from "../components/AdminAiQuestions";
import { AdminPassages } from "../components/AdminPassages";
import { AdminQuestionList } from "../components/AdminQuestionList";
import { AdminReports } from "../components/AdminReports";
import { ImportTemplate } from "../components/ImportTemplate";
import { QuestionForm, type QuestionCarryOver, type QuestionFormHandle } from "../components/QuestionForm";
import { adminText } from "../components/adminText";
import { fill } from "../features/friends/fill";
import { ApiError } from "../services/apiClient";
import { MarkingCheck } from "../features/admin/MarkingCheck";
import {
  adminLogin,
  adminLogout,
  createQuestion,
  deleteQuestion,
  fetchQuestions,
  getAdminToken,
  importQuestions,
  setAdminToken,
  updateQuestion,
  type ImportResponse
} from "../services/adminApi";
import { fetchPassages } from "../services/passagesApi";

const CSV_TEMPLATE =
  "subject,topic,difficulty,type,question,option_a,option_b,option_c,option_d,option_e,correct_answer,marks,explanation,paper_year,source";

type Tab = "add" | "list" | "passages" | "import" | "ai" | "reports";

/** The dashboard's tabs, in the order they are shown and stepped through. */
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "add", label: "Add question" },
  { id: "list", label: "All questions" },
  { id: "passages", label: "Passages" },
  { id: "import", label: "Bulk import" },
  { id: "ai", label: "Write with AI" },
  // Beside Bulk import, as agreed with Nihad on 18 Nov 2026.
  { id: "reports", label: "Reported questions" }
];

/**
 * The most a dropped sheet may be. A question sheet is a few hundred kilobytes
 * at the very most, so a file this size is the wrong file, and reading it into
 * the box would freeze the page for nothing.
 */
const MAX_SHEET_BYTES = 2 * 1024 * 1024;

/**
 * Why a question is not in tests yet. Saving a draft complete through the form
 * makes it ready; a question waiting for its picture needs the picture too.
 */
const statusLabel: Record<Exclude<QuestionStatus, "ready">, string> = {
  // Most drafts arrive complete and are waiting to be checked, not filled in,
  // so the label says what publishes one rather than what it might lack.
  draft: "Draft - not in tests yet. Open it with Edit, check it, and Save changes to put it in tests",
  "image-pending": "Image coming soon - not in tests until its picture is added"
};

/**
 * Why the sign-in form is back: the session ended (the API restarted, or its
 * twelve hours ran out), with or without a question waiting to be saved or a
 * picture waiting to be uploaded.
 */
type SignInReason = "session-ended" | "session-ended-with-draft" | "session-ended-with-picture" | null;

const signInReasonText: Record<Exclude<SignInReason, null>, string> = {
  "session-ended": adminText.sessionEnded,
  "session-ended-with-draft": adminText.sessionEndedDraft,
  "session-ended-with-picture": adminText.sessionEndedPicture
};

function LoginScreen({
  reason,
  onSignedIn
}: {
  reason: SignInReason;
  onSignedIn: (storageMode: string, isDefault: boolean) => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const result = await adminLogin(password);
      setAdminToken(result.token);
      onSignedIn(result.storageMode, result.usingDefaultPassword);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack narrow">
      <section>
        <h1>Admin dashboard</h1>
        <p className="lede">Sign in to add and manage the questions students are tested on.</p>
      </section>

      {/* Without this the form simply came back, and a question typed before
          the session ended looked as if it had been saved. */}
      {reason && (
        <p className="warning-banner" role="status">
          {signInReasonText[reason]}
        </p>
      )}

      <form className="panel" onSubmit={handleSubmit}>
        {/* There is only a password, but password managers file it under a
            username: without one they could not save or fill it reliably. */}
        <input
          type="text"
          name="username"
          value="admin"
          autoComplete="username"
          readOnly
          hidden
        />
        <label>
          Admin password
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
            autoComplete="current-password"
            // Tied to the refusal below, so returning to the field says why.
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "admin-login-error" : undefined}
          />
        </label>

        {/* An alert: a wrong password was only painted, and a screen reader
            heard nothing after pressing Enter. */}
        {error && (
          <p className="error-banner" role="alert" id="admin-login-error">
            {error}
          </p>
        )}

        <button type="submit" className="primary-button" disabled={busy || password.length === 0}>
          {busy ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </div>
  );
}

export function AdminPage() {
  const [token, setToken] = useState<string | null>(() => getAdminToken());
  const [tab, setTab] = useState<Tab>("add");

  const [questions, setQuestions] = useState<BankQuestion[]>([]);
  // Open reports, counted on the tab once the Reported questions tab has read them.
  const [openReports, setOpenReports] = useState<number | null>(null);
  // The whole bank, which the list's filters do not change.
  const [bank, setBank] = useState<{ total: number; written: number } | null>(null);
  const [storageMode, setStorageMode] = useState<string>("");
  const [writtenMarking, setWrittenMarking] = useState(true);
  const [markingProvider, setMarkingProvider] = useState<"openai" | "gemini" | null | undefined>(undefined);
  // The ChatGPT model that writes questions, or null when none is set up.
  const [aiModel, setAiModel] = useState<string | null>(null);
  // What it has written since the dashboard was opened. Kept here, so it is
  // still listed after one of them has been opened in the form.
  const [aiWritten, setAiWritten] = useState<BankQuestion[]>([]);
  const [usingDefaultPassword, setUsingDefaultPassword] = useState(false);

  const [subjectFilter, setSubjectFilter] = useState("");
  // The list narrowed to one passage's questions ("none" for those with none).
  const [passageFilter, setPassageFilter] = useState("");

  // The reading passages, for the form's choice, the list's groups and the
  // Passages tab, with how many questions each has.
  const [passages, setPassages] = useState<Passage[]>([]);
  const [passageCounts, setPassageCounts] = useState<Record<string, number>>({});
  // A passage the list asked to edit, opened on the Passages tab. Bumped to
  // open the tab's form afresh each time.
  const [passageToEdit, setPassageToEdit] = useState<{ passage: Passage; request: number } | null>(null);
  // What is typed, and what has actually been asked for. Kept apart so the
  // bank is not queried once per keystroke.
  const [search, setSearch] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const [editing, setEditing] = useState<BankQuestion | null>(null);
  // The question an edit was being saved to when it turned out to have been
  // deleted elsewhere, and the one whose edit the admin then chose to save as
  // a new question (see saveAsNew). Kept by id, so both lapse on their own
  // once the form moves on to another question.
  const [deletedWhileEditing, setDeletedWhileEditing] = useState<string | null>(null);
  const saveAsNewFor = useRef<string | null>(null);
  const editingDeleted = editing !== null && editing.id === deletedWhileEditing;

  // Set when the API stops recognising this tab's session part way through.
  // The dashboard then stays mounted, hidden behind the sign-in form, so what
  // is typed into the question form survives signing in again.
  const [sessionEnded, setSessionEnded] = useState(false);
  // A question whose save was refused because the session had ended. It is
  // sent again as soon as the admin has signed back in.
  const pendingSave = useRef<QuestionDraft | null>(null);
  // Set when a picture's upload was refused for the same reason. The form
  // keeps the picture and uploads it once the admin has signed back in.
  const pictureWaiting = useRef(false);
  const questionForm = useRef<QuestionFormHandle>(null);
  const [saving, setSaving] = useState(false);
  // Set the moment a save starts, ahead of the state above reaching the page,
  // so a second press of the button cannot start a second save.
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  // The form is emptied by giving it a new key, which remounts it. After a
  // question is added the next one starts clean, with what a paper shares kept.
  const [formKey, setFormKey] = useState(0);

  // Where the list was scrolled to when Edit was pressed, to go back to.
  const listScrollRef = useRef(0);
  // The tab Edit was pressed on, the one to go back to.
  const listTabRef = useRef<Tab>("list");
  const formPanelRef = useRef<HTMLElement>(null);
  const [carryOver, setCarryOver] = useState<QuestionCarryOver | null>(null);

  const [csv, setCsv] = useState("");
  const [importResult, setImportResult] = useState<ImportResponse | null>(null);
  const [importing, setImporting] = useState(false);
  // Rows not answerable yet (no options, no published key, passage missing)
  // come in as drafts rather than being skipped: Nihad's sheets are filled in
  // over weeks, and a draft can be finished in the form.
  const [keepDrafts, setKeepDrafts] = useState(true);
  // The drop zone: whether a file is being dragged over it, and how the last one went.
  const [dragging, setDragging] = useState(false);
  const [sheetNote, setSheetNote] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  /**
   * Moving to another tab clears the last banner; it no longer applies there.
   * The question form is only hidden (see its panel below), so a question part
   * typed or part edited is still there, as it was, on coming back. Leaving
   * the tab used to empty it, and an edit was dropped, without a word.
   */
  function switchTab(next: Tab) {
    setTab(next);
    setNotice(null);
    setError(null);
  }

  /**
   * Whether the question form may be thrown away: yes when nothing in it has
   * changed, otherwise only if the admin says so.
   */
  function mayDiscardForm(question: string): boolean {
    return !(questionForm.current?.hasChanges() ?? false) || window.confirm(question);
  }

  /** Left and Right step through the tabs (wrapping), Home and End jump to the ends. */
  function handleTabKey(event: React.KeyboardEvent<HTMLDivElement>) {
    const index = TABS.findIndex((item) => item.id === tab);
    const moves: Record<string, number> = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1
    };
    const nextIndex = moves[event.key];
    if (nextIndex === undefined) return;

    event.preventDefault();
    const next = TABS[nextIndex].id;
    switchTab(next);
    window.requestAnimationFrame(() => document.getElementById(`admin-tab-${next}`)?.focus());
  }

  /** The API restarted or the session expired: show login again, with the dashboard kept behind it. */
  const endSession = useCallback(() => {
    setAdminToken(null);
    setToken(null);
    setSessionEnded(true);
  }, []);

  /** Any 401 means the session has ended (see endSession); anything else is said in the banner. */
  const handleFailure = useCallback(
    (cause: unknown) => {
      if (cause instanceof ApiError && cause.status === 401) {
        endSession();
        return;
      }
      setError((cause as Error).message);
    },
    [endSession]
  );

  /** A picture refused for want of a session: the same as any other 401, with the picture kept by the form. */
  const handlePictureRefused = useCallback(() => {
    pictureWaiting.current = true;
    endSession();
  }, [endSession]);

  // Each reading of the list is numbered, and only the newest may change the
  // page. With a slow API the answer to an earlier search could land after the
  // answer to the one typed since, and put the old matches back under the new
  // text in the box.
  const listRequest = useRef(0);

  const refresh = useCallback(async () => {
    listRequest.current += 1;
    const thisRequest = listRequest.current;

    try {
      const data = await fetchQuestions({
        subject: subjectFilter || undefined,
        search: searchQuery || undefined
      });
      if (thisRequest !== listRequest.current) return;
      setQuestions(data.questions);
      setBank(data.bank ?? null);
      setStorageMode(data.storageMode);
      setWrittenMarking(data.writtenMarking ?? true);
      setMarkingProvider(data.markingProvider);
      setAiModel(data.ai?.model ?? null);
      // Re-read on every listing rather than only at sign-in: the token outlives
      // a page reload, so a warning that arrived once with the login reply was
      // gone the moment the page was refreshed.
      setUsingDefaultPassword(data.usingDefaultPassword);
      setError(null);
    } catch (cause) {
      // An earlier reading's failure is as out of date as its answer would
      // be: the newer one says whether the session has ended.
      if (thisRequest !== listRequest.current) return;
      handleFailure(cause);
    }
  }, [subjectFilter, searchQuery, handleFailure]);

  /*
   * The passages, read alongside the list. A database without migration 0017
   * has none, which the API reports as an empty list; any other failure is
   * left to the list's own reading to report.
   */
  const refreshPassages = useCallback(async () => {
    try {
      const data = await fetchPassages();
      setPassages(data.passages);
      setPassageCounts(data.questionCounts);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) handleFailure(cause);
    }
  }, [handleFailure]);

  // The newest refresh, for a save, delete or import that reads the list again
  // once it has finished. The one from the render it started in asks with the
  // filters of that moment, and as the newest reading it would put the list
  // back to a search that has since been typed over.
  const latestRefresh = useRef(async () => {
    await Promise.all([refresh(), refreshPassages()]);
  });
  latestRefresh.current = async () => {
    await Promise.all([refresh(), refreshPassages()]);
  };

  // Typing settles before the bank is asked. Without this every letter of a
  // search term was its own round trip, and the answers could land out of order.
  useEffect(() => {
    // Trimmed as the API trims it, so a box holding only spaces is no filter
    // rather than one announcing "Matching this filter".
    const timer = window.setTimeout(() => setSearchQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (token) void refresh();
  }, [token, refresh]);

  useEffect(() => {
    if (token) void refreshPassages();
  }, [token, refreshPassages]);

  // The form is long, so the person pressing its button is a long way down the
  // page and a message at the top went unseen. It sits under the form instead
  // (see below), and is brought into view in case the page has since shrunk.
  useEffect(() => {
    if (notice) noticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [notice]);

  // The same for the message that the question being edited has been deleted,
  // after each save that finds it so: one made with Save changes pressed again
  // otherwise changed nothing in view.
  const deletedEditRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (editingDeleted && !saving) deletedEditRef.current?.scrollIntoView({ block: "nearest" });
  }, [editingDeleted, saving]);

  // The toast on the list tab has done its job after a few seconds.
  useEffect(() => {
    if (!notice || tab === "add") return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice, tab]);

  /*
   * Deleting a question takes its row, and the Delete button that had focus,
   * off the page; importing clears the box and disables Import. Either way
   * focus fell to the body, so a keyboard user started again from the top
   * and a screen reader heard nothing. The message that says what happened
   * takes focus instead, but only when focus has nowhere else to be.
   */
  const listNoticeRef = useRef<HTMLParagraphElement>(null);
  const listErrorRef = useRef<HTMLParagraphElement>(null);
  const importResultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (!lost) return;
    const message = listErrorRef.current ?? importResultRef.current ?? listNoticeRef.current;
    message?.focus();
    // The list too: the deleted row, and its button, go only once the list
    // has been read again after the message is already up.
  }, [notice, error, importResult, questions]);

  /*
   * Editing a question from the list, and coming back to it.
   *
   * Edit used to leave the page where it was, deep in a long list, so the form
   * opened scrolled to its end with the question text far above; and Cancel or
   * Save left an empty "Add a question" form where the list had been. Now the
   * form opens at its top, and either way out goes back to the list, scrolled
   * to the row that was edited.
   *
   * The question already open in the form is gone back to as it was left.
   * Any other one takes the form's place, so changes still in it, to another
   * question or to a new one, are asked about first.
   */
  function startEditing(question: BankQuestion) {
    if (editing?.id !== question.id) {
      if (!mayDiscardForm(editing ? adminText.discardEditForAnother : adminText.discardNewForEdit)) return;
      setEditing(question);
    }
    listScrollRef.current = window.scrollY;
    listTabRef.current = tab === "ai" ? "ai" : "list";
    // What the list last said does not apply to the form.
    setNotice(null);
    setError(null);
    setTab("add");
    window.requestAnimationFrame(() => formPanelRef.current?.scrollIntoView({ block: "start" }));
  }

  /** Cancel on the edit form: back to the list, once any changes made have been let go. */
  function cancelEditing() {
    if (!mayDiscardForm(adminText.discardEdit)) return;
    backToList();
  }

  function backToList() {
    setEditing(null);
    setTab(listTabRef.current);
    const position = listScrollRef.current;
    // Two frames: the list is drawn in the first, and only then is it tall
    // enough to scroll back down.
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => window.scrollTo(0, position)));
  }

  /**
   * Signed in, for the first time or again: back to the dashboard, finishing
   * whatever was left waiting. The form does that itself: a picture refused
   * when the session ended is uploaded first, and a question waiting to be
   * saved is then saved from the form, picture and all, rather than as it was
   * before the picture arrived.
   */
  function handleSignedIn(mode: string, isDefault: boolean) {
    setStorageMode(mode);
    setUsingDefaultPassword(isDefault);
    setSessionEnded(false);
    setToken(getAdminToken());

    const draft = pendingSave.current;
    pendingSave.current = null;
    pictureWaiting.current = false;
    const form = questionForm.current;
    if (form) {
      form.resumeAfterSignIn(draft !== null);
    } else if (draft) {
      void handleSave(draft);
    }
  }

  // Before anything has been shown there is nothing to keep, so the sign-in
  // form is the whole page.
  if (!token && !sessionEnded) {
    return <LoginScreen reason={null} onSignedIn={handleSignedIn} />;
  }

  async function handleSave(draft: QuestionDraft) {
    if (savingRef.current) return;
    savingRef.current = true;

    setSaving(true);
    setError(null);
    setNotice(null);

    // An edit whose question has been deleted is added as a new question once
    // the admin has chosen that (see saveAsNew).
    const asNew = editing !== null && saveAsNewFor.current === editing.id;

    try {
      if (editing && !asNew) {
        await updateQuestion(editing.id, draft);
        setNotice("Question updated.");
        backToList();
      } else {
        await createQuestion(draft);
        setNotice("Question added to the bank. Subject, topic, difficulty, year and source are kept for the next one.");
        // The form kept the whole question, so a second press saved it again
        // and the next one began with this one's options and explanation.
        setCarryOver({
          subjectId: draft.subjectId,
          topicId: draft.topicId,
          difficulty: draft.difficulty,
          paperYear: draft.paperYear,
          source: draft.source
        });
        // An edit saved as a new question leaves edit mode, so the form is no
        // longer tied to the deleted one and opens empty, as after any add.
        setEditing(null);
        setFormKey((current) => current + 1);
      }
      await latestRefresh.current();
    } catch (cause) {
      // Deleted somewhere else (another tab, another admin) since it was
      // opened. "Question not found." left the changes nowhere to go: they
      // stay in the form, with the offer to save them as a new question
      // instead, and the list is read again without the deleted one.
      if (editing && !asNew && cause instanceof ApiError && cause.status === 404) {
        setDeletedWhileEditing(editing.id);
        await latestRefresh.current();
        return;
      }

      // Kept to be sent again once the admin has signed back in, rather than
      // lost with the session.
      if (cause instanceof ApiError && cause.status === 401) pendingSave.current = draft;
      handleFailure(cause);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  /**
   * The way out offered when the question being edited has been deleted: the
   * form, as it is now, is added as a new question. It goes through the form's
   * own save, so it is checked like any other. Every save of this form after
   * the choice is an add, the one made again after signing in included, while
   * Save changes pressed before it only finds the question gone again.
   */
  function saveAsNew() {
    if (!editing) return;
    saveAsNewFor.current = editing.id;
    formPanelRef.current?.querySelector("form")?.requestSubmit();
  }

  async function handleDelete(question: BankQuestion) {
    // Deleting the question open in the form takes the changes in it too.
    const losesEdit = editing?.id === question.id && (questionForm.current?.hasChanges() ?? false);
    const warning = losesEdit ? ` ${adminText.deleteLosesEdit}` : "";
    if (!window.confirm(`Delete this question?${warning}\n\n${question.prompt.slice(0, 120)}`)) return;

    try {
      await deleteQuestion(question.id);
      setNotice("Question deleted.");
      if (editing?.id === question.id) setEditing(null);
      await latestRefresh.current();
    } catch (cause) {
      // Already deleted somewhere else, another tab or another admin: it is
      // gone either way, which is what was asked for. Saying "Question not
      // found." and leaving the row in the list until a reload helped nobody.
      if (cause instanceof ApiError && cause.status === 404) {
        setNotice("That question had already been deleted. The list has been refreshed.");
        if (editing?.id === question.id) setEditing(null);
        await latestRefresh.current();
        return;
      }

      handleFailure(cause);
    }
  }

  async function handleImport() {
    setImporting(true);
    setError(null);
    setImportResult(null);
    // "Loaded the file, check it, then press Import" has been done once Import
    // is pressed; left up, it sat over the result and then over an empty box.
    setSheetNote(null);

    try {
      const result = await importQuestions(csv, { keepDrafts });
      setImportResult(result);
      // Emptied only when nothing is left to fix. After a partial import the
      // paste stays, so the rows named below can be corrected in place and the
      // whole sheet imported again: rows already in the bank are left out.
      if (result.importedCount > 0 && result.errors.length === 0) setCsv("");
      await latestRefresh.current();
    } catch (cause) {
      handleFailure(cause);
    } finally {
      setImporting(false);
    }
  }

  /**
   * Puts a dropped or chosen sheet into the box, where the paste would have
   * gone. It is not imported from here: the person sees what was loaded and
   * presses the same button, so a file and a paste go through one path.
   */
  async function loadSheet(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;

    const fileCount = files?.length ?? 0;
    setImportResult(null);

    // Judged by name: a CSV saved on Windows often has no type at all.
    if (!/\.(csv|tsv)$/i.test(file.name)) {
      setSheetNote({ kind: "error", text: adminText.importNotSheet });
      return;
    }

    if (file.size === 0) {
      setSheetNote({ kind: "error", text: adminText.importEmpty });
      return;
    }

    if (file.size > MAX_SHEET_BYTES) {
      setSheetNote({ kind: "error", text: adminText.importTooBig });
      return;
    }

    try {
      const bytes = await file.arrayBuffer();

      // Read strictly as UTF-8. Excel's plain "CSV" type writes the Windows
      // code page instead (1251 on Russian Windows, 1254 on Azerbaijani), and
      // read as UTF-8 every letter outside English became "�": the sheet then
      // imported without a word, into questions no student could answer.
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        setSheetNote({ kind: "error", text: adminText.importNotUtf8 });
        return;
      }

      if (text.trim().length === 0) {
        setSheetNote({ kind: "error", text: adminText.importEmpty });
        return;
      }

      setCsv(text);
      setSheetNote({
        kind: "success",
        text: `${adminText.importLoaded} ${file.name}. ${adminText.importLoadedHint}${fileCount > 1 ? ` ${adminText.importFirstOnly}` : ""}`
      });
    } catch {
      setSheetNote({ kind: "error", text: adminText.importUnreadable });
    }
  }

  // Each written question as it is now, once the list has been read again: a
  // draft that has since been saved says so, and a deleted one goes. While the
  // list is filtered, one not in it may only be filtered out.
  const writtenNow = aiWritten.flatMap((question) => {
    const current = questions.find((candidate) => candidate.id === question.id);
    if (current) return [current];
    return subjectFilter || searchQuery ? [question] : [];
  });

  const bankTotal = bank?.total ?? questions.length;
  const filtered = subjectFilter.length > 0 || searchQuery.length > 0;

  return (
    <>
      {!token && (
        <LoginScreen
          reason={
            pendingSave.current
              ? "session-ended-with-draft"
              : pictureWaiting.current
                ? "session-ended-with-picture"
                : "session-ended"
          }
          onSignedIn={handleSignedIn}
        />
      )}

      {/* Hidden rather than unmounted while signed out: see sessionEnded. */}
      <div className="stack" style={token ? undefined : { display: "none" }}>
        <section className="admin-head">
          <div>
            <h1>Admin dashboard</h1>
            <p className="lede">
              {tab === "list" && filtered
                ? fill(adminText.bankMatching, { total: String(bankTotal), count: String(questions.length) })
                : fill(adminText.bankCount, { total: String(bankTotal) })}
            </p>
          </div>
          <button
            type="button"
            className="ghost-button"
            onClick={async () => {
              // Signing out empties the dashboard, the question form with it.
              if (!mayDiscardForm(adminText.discardOnSignOut)) return;
              try {
                await adminLogout();
              } catch {
                // An API that is down or has restarted has no session left to
                // end. This tab forgets the token either way.
              }
              pendingSave.current = null;
              pictureWaiting.current = false;
              setSessionEnded(false);
              setAdminToken(null);
              setToken(null);
            }}
          >
            Sign out
          </button>
        </section>

        {storageMode === "memory" && (
          <p className="warning-banner">
            Supabase is not connected, so anything added here is kept in the API's memory and
            disappears when it restarts. Fill in SUPABASE_URL and SUPABASE_SECRET_KEY in
            <code> .env</code> to store questions for real.
          </p>
        )}

        {/* About the bank, not the list on screen, which may be filtered. */}
        {/*
          * Always shown once the listing has loaded, so an admin can check the
          * live key at any time. Without a key it still warns, as before.
          */}
        {storageMode && <MarkingCheck provider={writtenMarking ? markingProvider ?? "gemini" : null} />}

        {usingDefaultPassword && (
          <p className="warning-banner">
            The admin password is still the built-in default. Set <code>ADMIN_PASSWORD</code> in
            <code> .env</code> before this is reachable by anyone else.
          </p>
        )}

        {/*
          * Real tabs, not three buttons told apart only by a class: a screen
          * reader hears "tab, 2 of 3, selected". As the tabs pattern expects,
          * Tab reaches only the selected one and the arrow keys move between
          * them (see handleTabKey).
          */}
        <div className="tab-row" role="tablist" aria-label="Admin sections" onKeyDown={handleTabKey}>
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`admin-tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls={`admin-panel-${item.id}`}
              tabIndex={tab === item.id ? 0 : -1}
              className={`tab ${tab === item.id ? "selected" : ""}`}
              onClick={() => switchTab(item.id)}
            >
              {item.id === "add" && editing ? "Edit question" : item.label}
              {item.id === "reports" && openReports !== null && openReports > 0 && (
                <span className="tab-count" aria-label={`${openReports} open`}>
                  {openReports}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* On the form's tab both sit beside its button instead: see below. */}
        {/* Fixed to the viewport: after Save the list is scrolled to the edited
            row, thousands of pixels below a banner placed at the top. A status
            and an alert, so they are read out, and focusable by script: see
            the effect that hands them focus. */}
        {tab !== "add" && notice && (
          <p className="success-banner admin-toast" role="status" ref={listNoticeRef} tabIndex={-1}>
            {notice}
          </p>
        )}
        {tab !== "add" && error && (
          <p className="error-banner" role="alert" ref={listErrorRef} tabIndex={-1}>
            {error}
          </p>
        )}

        {/* Always there, and only hidden while another tab is shown, so the
            question in it waits there, as it was left (see switchTab). */}
        <section
          className="panel"
          ref={formPanelRef}
          role="tabpanel"
          id="admin-panel-add"
          aria-labelledby="admin-tab-add"
          style={tab === "add" ? undefined : { display: "none" }}
        >
          <h2>{editing ? "Edit question" : "Add a question"}</h2>
          {/* Saving does not change this on its own: a question waiting for
              its picture stays out of tests until one is uploaded below. Not
              shown for a question that has been deleted: it is nowhere now. */}
          {editing && !editingDeleted && editing.status !== "ready" && (
            <p className={`question-status question-status-${editing.status}`}>{statusLabel[editing.status]}</p>
          )}
          <QuestionForm
            // One form per question being edited, and a new one after each add.
            key={editing ? `edit-${editing.id}` : `new-${formKey}`}
            ref={questionForm}
            onSessionEnded={handlePictureRefused}
            // As the API takes them: only with no storage connected.
            inlinePictures={storageMode === "memory"}
            initial={editing}
            passages={passages}
            carryOver={carryOver}
            onSubmit={handleSave}
            onCancel={editing ? cancelEditing : undefined}
            submitting={saving}
            error={error}
            // The "added" notice is about the last question, not the one now
            // being typed or rejected.
            onEdited={() => setNotice(null)}
          />
          {/* Under the buttons, like the notice below, and with the way out
              beside it, since pressing Save changes again cannot help. Below
              rather than above them, so the buttons stay where they were. */}
          {editingDeleted && (
            <p className="error-banner" role="alert" ref={deletedEditRef}>
              {adminText.editDeleted}{" "}
              <button type="button" className="link-button" onClick={saveAsNew}>
                {adminText.saveAsNew}
              </button>
            </p>
          )}
          {tab === "add" && notice && (
            <p className="success-banner" role="status" ref={noticeRef}>
              {notice}
            </p>
          )}
        </section>

        {tab === "list" && (
          <section className="panel" role="tabpanel" id="admin-panel-list" aria-labelledby="admin-tab-list">
            <AdminQuestionList
              questions={questions}
              passages={passages}
              editingId={editing?.id ?? null}
              subjectFilter={subjectFilter}
              onSubjectFilter={(subjectId) => {
                setSubjectFilter(subjectId);
                // A passage belongs to one subject, so it no longer applies.
                setPassageFilter("");
              }}
              search={search}
              onSearch={setSearch}
              passageFilter={passageFilter}
              onPassageFilter={setPassageFilter}
              onEdit={startEditing}
              onDelete={(question) => void handleDelete(question)}
              onEditPassage={(passage) => {
                setPassageToEdit((current) => ({ passage, request: (current?.request ?? 0) + 1 }));
                switchTab("passages");
              }}
              emptyText={
                filtered
                  ? adminText.noMatch
                  : "No questions yet. Add one above, or drop a spreadsheet on Bulk import."
              }
            />
          </section>
        )}

        {tab === "passages" && (
          <section className="panel" role="tabpanel" id="admin-panel-passages" aria-labelledby="admin-tab-passages">
            <AdminPassages
              key={passageToEdit?.request ?? 0}
              initialEditing={passageToEdit?.passage ?? null}
              passages={passages}
              questionCounts={passageCounts}
              onChanged={() => latestRefresh.current()}
              onSessionEnded={endSession}
              onShowQuestions={(passage) => {
                setSubjectFilter(passage.subjectId);
                setPassageFilter(passage.id);
                switchTab("list");
              }}
            />
          </section>
        )}

        {/* Kept mounted like the form, so a request under way is still there. */}
        <section
          className="panel"
          role="tabpanel"
          id="admin-panel-ai"
          aria-labelledby="admin-tab-ai"
          style={tab === "ai" ? undefined : { display: "none" }}
        >
          <AdminAiQuestions
            model={aiModel}
            written={writtenNow}
            onWritten={(added) => {
              setAiWritten((current) => [...added, ...current]);
              void latestRefresh.current();
            }}
            onEdit={startEditing}
            onSessionEnded={endSession}
          />
        </section>

        {tab === "reports" && (
          <section className="panel" role="tabpanel" id="admin-panel-reports" aria-labelledby="admin-tab-reports">
            <AdminReports
              onSessionEnded={endSession}
              onOpenCount={setOpenReports}
              onEditQuestion={(questionId) => {
                const question = questions.find((candidate) => candidate.id === questionId);
                if (!question) return false;
                startEditing(question);
                return true;
              }}
            />
          </section>
        )}

        {tab === "import" && (
          <section className="panel" role="tabpanel" id="admin-panel-import" aria-labelledby="admin-tab-import">
            <h2>Bulk import from a spreadsheet</h2>

            <ImportTemplate />

            <p className="panel-hint">
              Export the sheet as CSV (Google Sheets: File, Download, Comma-separated values; Excel: Save
              As, CSV UTF-8) and drop it below. Keep the header row. It must include at least subject,
              topic, question and correct_answer.
            </p>

            <p className="panel-hint">
              correct_answer can be the letter (A, B, C, D, E) or the full answer text. Leave the option
              columns empty for short-answer questions. For a written answer marked by the AI marker,
              set type to <code>open-ended</code> and put the marking guide in correct_answer.
            </p>

            <p className="panel-hint">
              marks is what the paper says the question is worth, between {markLimits.min} and{" "}
              {markLimits.max}. Leave it blank and the question counts for one.
            </p>

            <p className="panel-hint">{adminText.importTranslationHint}</p>

            {/* A file dropped here fills the box below; nothing is imported until the button is pressed. */}
            <div
              className={`drop-zone${dragging ? " dragging" : ""}`}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={(event) => {
                // Moving over the zone's own children fires this too.
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                void loadSheet(event.dataTransfer.files);
              }}
            >
              <strong>{dragging ? adminText.importDropActive : adminText.importDropTitle}</strong>
              <label className="drop-zone-pick">
                {adminText.importDropOr} {adminText.importChoose}
                <input
                  type="file"
                  accept=".csv,.tsv,text/csv,text/tab-separated-values"
                  onChange={(event) => {
                    void loadSheet(event.target.files);
                    // So choosing the same file again, after editing it, loads it again.
                    event.target.value = "";
                  }}
                />
              </label>
            </div>

            {sheetNote && (
              // Read out like the other messages: a file that loaded, or one that could not be.
              <p
                className={sheetNote.kind === "success" ? "success-banner" : "error-banner"}
                role={sheetNote.kind === "success" ? "status" : "alert"}
              >
                {sheetNote.text}
              </p>
            )}

            <label>
              CSV rows
              <textarea
                rows={10}
                value={csv}
                onChange={(event) => {
                  setCsv(event.target.value);
                  // Typing or pasting over a loaded file means the note about that file no longer applies.
                  setSheetNote(null);
                }}
                placeholder={CSV_TEMPLATE}
                spellCheck={false}
              />
            </label>

            <button
              type="button"
              className="primary-button"
              onClick={() => void handleImport()}
              disabled={importing || csv.trim().length === 0}
            >
              {importing ? "Importing..." : "Import questions"}
            </button>

            <label className="toolbar-toggle">
              <input type="checkbox" checked={keepDrafts} onChange={(event) => setKeepDrafts(event.target.checked)} />
              Save unfinished rows as drafts (kept out of tests until finished)
            </label>

            {/* Read out as a status, and focusable by script so it can take the
                focus the disabled Import button lets go of. */}
            {importResult && (
              <div className="import-result" role="status" ref={importResultRef} tabIndex={-1}>
                <p
                  className={
                    importResult.importedCount + (importResult.updatedCount ?? 0) + (importResult.passagesCreated ?? 0) + (importResult.passagesUpdated ?? 0) > 0
                      ? "success-banner"
                      : "warning-banner"
                  }
                >
                  Imported {importResult.importedCount} question
                  {importResult.importedCount === 1 ? "" : "s"}
                  {(importResult.updatedCount ?? 0) > 0 ? `, updated ${importResult.updatedCount}` : ""}
                  {importResult.skippedCount > 0 ? `, skipped ${importResult.skippedCount}` : ""}
                  {(importResult.passagesCreated ?? 0) + (importResult.passagesUpdated ?? 0) > 0
                    ? `. Passages: ${importResult.passagesCreated ?? 0} added, ${importResult.passagesUpdated ?? 0} updated`
                    : ""}
                  .
                </p>

                {(importResult.draftRows?.length ?? 0) > 0 && (
                  <details className="import-drafts">
                    <summary>
                      {importResult.draftRows!.length} saved as drafts, out of tests until finished. Show why
                    </summary>
                    <ul className="import-errors">
                      {importResult.draftRows!.map((draft) => (
                        <li key={`${draft.row}-${draft.reason}`}>
                          <strong>Row {draft.row}:</strong> {draft.reason}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {(importResult.duplicateRows?.length ?? 0) > 0 && (
                  <p className="panel-hint">
                    {fill(
                      importResult.duplicateRows!.length === 1
                        ? adminText.importDuplicatesOne
                        : adminText.importDuplicatesMany,
                      { rows: importResult.duplicateRows!.join(", ") }
                    )}
                  </p>
                )}

                {importResult.errors.length > 0 && (
                  <p className="panel-hint">{adminText.importFixAndRetry}</p>
                )}

                {importResult.errors.length > 0 && (
                  <ul className="import-errors">
                    {importResult.errors.map((issue) => (
                      <li key={`${issue.row}-${issue.message}`}>
                        <strong>Row {issue.row}:</strong> {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
