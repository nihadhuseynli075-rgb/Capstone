import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { cleanName, normalizeUsername, usernameProblem } from "@grade9/shared";
import { useLanguage, type TranslationKey } from "../../lib/i18n";
import { ApiError } from "../../services/apiClient";
import { Field, focusFirstError } from "../auth/AuthLayout";
import { nameProblem } from "../auth/authValidation";
import { errorText, nameProblemText, usernameProblemText, type Message } from "./profileText";
import { useProfile } from "./ProfileContext";
import { UsernameField, useUsernameState } from "./UsernameField";

/**
 * The name and the username, saved together.
 *
 * Only what was changed is sent, and the API writes both in one go: a username
 * somebody else has leaves the name unchanged too, rather than half saving.
 */
export function DetailsPanel({
  currentName,
  currentUsername,
  editable
}: {
  currentName: string;
  currentUsername: string;
  editable: boolean;
}) {
  const { t } = useLanguage();
  const { updateDetails, noteSignInEnded } = useProfile();

  const [name, setName] = useState(currentName);
  const [username, setUsername] = useState(currentUsername);
  const [nameError, setNameError] = useState<Message | null>(null);
  // A refusal of the username that the hint under the box could not know about:
  // the save came back taken, or the box was empty when Save was pressed.
  const [usernameError, setUsernameError] = useState<Message | null>(null);
  const [formError, setFormError] = useState<Message | null>(null);
  const [saved, setSaved] = useState<TranslationKey | null>(null);
  const [saving, setSaving] = useState(false);

  // Either can change in another tab, or arrive after the page opens. After a
  // save, the username box also settles on the form it was stored in.
  useEffect(() => {
    setName(currentName);
  }, [currentName]);

  useEffect(() => {
    setUsername(currentUsername);
  }, [currentUsername]);

  const nameChanged = cleanName(name) !== currentName;
  const usernameChanged = normalizeUsername(username) !== currentUsername;
  const state = useUsernameState(username, currentUsername);

  // A name the hint already says cannot be used is not worth a trip to find out again.
  const blocked = usernameChanged && (state.kind === "problem" || state.kind === "taken");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(null);
    setFormError(null);

    const nameIssue = nameChanged ? nameProblem(name) : null;
    const usernameIssue = usernameChanged ? usernameProblem(username) : null;

    setNameError(nameIssue ? { text: (t) => nameProblemText(nameIssue, t) } : null);
    setUsernameError(usernameIssue ? { text: (t) => usernameProblemText(usernameIssue, t) } : null);
    if (nameIssue || usernameIssue) {
      focusFirstError(nameIssue && "profile-name", usernameIssue && "profile-username");
      return;
    }

    const changes: { fullName?: string; username?: string } = {};
    if (nameChanged) changes.fullName = name;
    if (usernameChanged) changes.username = username;

    setSaving(true);
    try {
      await updateDetails(changes);
      setSaved(
        nameChanged && usernameChanged ? "profile.detailsSaved" : nameChanged ? "profile.nameSaved" : "profile.usernameSaved"
      );
    } catch (cause) {
      // A sign-in that has ended is said at the top of the page (see noteSignInEnded).
      if (noteSignInEnded(cause)) return;

      const message: Message = { text: (t) => errorText(cause, t) };

      if (cause instanceof ApiError && cause.code?.startsWith("username-")) {
        setUsernameError(message);
        focusFirstError("profile-username");
      } else if (cause instanceof ApiError && cause.code === "name-invalid") {
        setNameError(message);
        focusFirstError("profile-name");
      } else {
        setFormError(message);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel settings-panel">
      <h2>{t("profile.details")}</h2>

      <form className="settings-form" onSubmit={handleSubmit} noValidate>
        {saved && (
          <p className="success-banner" role="status">
            {t(saved)}
          </p>
        )}
        {formError && (
          <p className="error-banner" role="alert">
            {formError.text(t)}
          </p>
        )}

        <Field
          id="profile-name"
          label={t("profile.name")}
          type="text"
          autoComplete="name"
          value={name}
          error={nameError?.text(t)}
          disabled={saving || !editable}
          onChange={(event) => {
            setName(event.target.value);
            setNameError(null);
            setSaved(null);
          }}
        />

        <UsernameField
          value={username}
          state={state}
          serverError={usernameError?.text(t) ?? null}
          disabled={saving || !editable}
          onChange={(value) => {
            setUsername(value);
            setUsernameError(null);
            setSaved(null);
          }}
        />

        <div className="settings-actions">
          <button
            type="submit"
            className="primary-button"
            disabled={saving || !editable || (!nameChanged && !usernameChanged) || blocked}
          >
            {saving ? t("common.saving") : t("profile.saveDetails")}
          </button>
        </div>
      </form>
    </section>
  );
}
