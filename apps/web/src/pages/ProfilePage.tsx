import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useAuth } from "../features/auth/AuthContext";
import { PasswordField, focusFirstError } from "../features/auth/AuthLayout";
import { passwordProblem } from "../features/auth/authValidation";
import { signInRoute } from "../features/auth/returnPath";
import { DeleteAccountPanel } from "../features/profile/DeleteAccountPanel";
import { DetailsPanel } from "../features/profile/DetailsPanel";
import { EmailPanel } from "../features/profile/EmailPanel";
import { PhotoPanel } from "../features/profile/PhotoPanel";
import { useProfile } from "../features/profile/ProfileContext";
import { AppearancePanel, LanguagePanel } from "../features/profile/PreferencePanels";
import { SignInMethodsPanel } from "../features/profile/SignInMethodsPanel";
import { SignInAgainButton } from "../features/auth/SignInAgainButton";
import { errorText, passwordProblemText, redirectErrorText, type Message } from "../features/profile/profileText";
import { formatDay, useLanguage } from "../lib/i18n";
import "../styles/profile.css";

/**
 * Profile and settings: everything about the student's account, and how the
 * site looks, in one place. It used to be two pages, a profile and a settings
 * page that only held the theme and the language; testers kept looking for
 * one on the other. "/settings" still lands here (see App).
 *
 * Two columns on a wide screen, one on a phone (styles/profile.css):
 * - the side column: the photo card, then Appearance and Language;
 * - the main column: the account panels below.
 *
 * A guest gets the same page with Appearance and Language working, since
 * those are kept in this browser, and one Account panel asking them to sign in.
 *
 * Read: the photo, name, username, email and when the account was made.
 * Update: the name, the username, the photo, the email, the password, and
 * whether Google is connected.
 * Delete: the photo, or the whole account. Connecting Google lands back here,
 * so the student sees straight away the name and photo Google gave them, and
 * where to change them.
 *
 * The name, the username, the photo and deleting the account go through the API. The email,
 * the password and Google connect straight to Supabase, so those still work
 * while the API is running without it.
 */
export function ProfilePage() {
  const { t, language } = useLanguage();
  const { user, configured, updatePassword, redirectResult, clearRedirectResult } = useAuth();
  const { profile, status, error, reload, signInEnded, signInEndedPresses, accountDeleted, clearAccountDeleted } = useProfile();

  // Kept here rather than read from the session, which is gone the moment
  // the account is: this page stays up to say it worked.
  const [deleted, setDeleted] = useState(false);
  const justDeleted = accountDeleted && !user;

  useEffect(() => {
    if (!justDeleted) return;
    setDeleted(true);
    clearAccountDeleted();
  }, [justDeleted, clearAccountDeleted]);

  // A press that finds the sign-in ended takes the student to the one message
  // saying so, at the top: the button pressed can be a long way down the page,
  // and its panel says nothing itself. Presses from before this page was
  // opened are not its to answer.
  const endedBanner = useRef<HTMLParagraphElement>(null);
  const answeredPresses = useRef(signInEndedPresses);

  useEffect(() => {
    if (signInEndedPresses === answeredPresses.current) return;
    answeredPresses.current = signInEndedPresses;
    endedBanner.current?.focus();
  }, [signInEndedPresses]);

  // Something that came back from a redirect failed while this student was
  // still signed in. Connecting Google says so on its own panel, so this is
  // everything else: an expired email link, most likely.
  const [redirectError, setRedirectError] = useState<Message | null>(null);

  useEffect(() => {
    if (redirectResult?.error && redirectResult.intent !== "link") {
      setRedirectError({ text: (t) => redirectErrorText(redirectResult, t) });
      clearRedirectResult();
    }
  }, [redirectResult, clearRedirectResult]);

  if ((deleted || justDeleted) && !user) {
    return (
      <div className="stack narrow">
        <section className="panel">
          <h1>{t("profile.deletedTitle")}</h1>
          <p className="panel-hint">{t("profile.deletedBody")}</p>
          <div className="settings-actions">
            <a className="primary-button" href="#/">
              {t("profile.backHome")}
            </a>
          </div>
        </section>
      </div>
    );
  }

  if (!user) {
    return (
      <ProfileLayout>
        <section className="panel settings-panel">
          <h2>{t("settings.account")}</h2>
          <p className="panel-hint">{configured ? t("settings.signedOut") : t("settings.notConfigured")}</p>
          {configured && (
            <div className="settings-actions">
              <a className="primary-button" href={`#${signInRoute("login", "/profile")}`}>
                {t("nav.signIn")}
              </a>
            </div>
          )}
        </section>
      </ProfileLayout>
    );
  }

  const name = profile?.fullName ?? user.fullName;
  const email = profile?.email || user.email;
  // Nothing is changed until the latest profile has arrived, so an edit can
  // never be overwritten by an older copy still on its way.
  const editable = status === "ready";

  const memberSince = profile ? formatDay(profile.createdAt, language) : null;
  // Signed up with Google and never set a password: Google is the only way in.
  const googleOnly = !user.providers.includes("email");

  const photoCard = (
    <PhotoPanel
      name={name}
      username={profile?.username ?? null}
      email={email}
      memberSince={memberSince}
      editable={editable}
    />
  );

  return (
    <ProfileLayout side={photoCard}>
      {status === "loading" && !profile && (
        <p className="panel-hint" role="status">
          {t("profile.loading")}
        </p>
      )}

      {redirectError && (
        <p className="error-banner" role="alert">
          {redirectError.text(t)}
        </p>
      )}

      {status === "unavailable" && (
        <p className="warning-banner" role="status">
          {t("profile.unavailable")}
        </p>
      )}

      {/* Worded by what went wrong, in the site language. A sign-in that has
          ended gets a way to sign in again, since trying again cannot help.
          It is said here, once, whichever panel found out: each used to say
          it alone, with no way to do it, and every other panel would only
          have been refused the same way. Focusable by script only (see
          endedBanner), so it is read out whole when a press lands here. */}
      {signInEnded ? (
        <p className="error-banner" role="alert" tabIndex={-1} ref={endedBanner}>
          {t("profile.errSignInAgain")} <SignInAgainButton />
        </p>
      ) : (
        status === "error" && (
          <p className="error-banner" role="alert">
            {errorText(error, t)}{" "}
            <button type="button" className="link-button" onClick={reload}>
              {t("profile.retry")}
            </button>
          </p>
        )
      )}

      <DetailsPanel currentName={name} currentUsername={profile?.username ?? ""} editable={editable} />
      <EmailPanel email={email} googleOnly={googleOnly} />
      <SignInMethodsPanel />
      <PasswordPanel googleOnly={googleOnly} onSave={updatePassword} />
      <DeleteAccountPanel email={email} editable={editable} />
    </ProfileLayout>
  );
}

/**
 * The page's frame, the same for a guest and a student: the title, then the
 * two columns. `side` goes above Appearance and Language in the side column
 * (the photo card, when signed in); `children` fill the main column.
 *
 * On a phone the side column comes first, so the photo card, and for a guest
 * the theme and language they came for, are at the top.
 */
function ProfileLayout({ side, children }: { side?: ReactNode; children: ReactNode }) {
  const { t } = useLanguage();

  return (
    <div className="stack">
      <section>
        <h1>{t("profile.title")}</h1>
        <p className="lede">{t("profile.subtitle")}</p>
      </section>

      <div className="profile-layout">
        <div className="profile-side">
          {side}
          <AppearancePanel />
          <LanguagePanel />
        </div>
        <div className="profile-main">{children}</div>
      </div>
    </div>
  );
}

function PasswordPanel({
  googleOnly,
  onSave
}: {
  googleOnly: boolean;
  onSave: (password: string) => Promise<void>;
}) {
  const { t } = useLanguage();
  const { noteSignInEnded } = useProfile();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: Message; confirm?: Message }>({});
  const [formError, setFormError] = useState<Message | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    const problem = passwordProblem(password);
    const passwordError: Message | undefined = problem ? { text: (t) => passwordProblemText(problem, t) } : undefined;
    const confirmError: Message | undefined =
      password !== confirm ? { text: (t) => t("profile.passwordMismatch") } : undefined;

    setErrors({ password: passwordError, confirm: confirmError });
    setFormError(null);
    setSaved(false);
    if (passwordError || confirmError) {
      focusFirstError(passwordError && "profile-password", confirmError && "profile-password-confirm");
      return;
    }

    setSaving(true);
    try {
      await onSave(password);
      setSaved(true);
      setPassword("");
      setConfirm("");
    } catch (cause) {
      // A sign-in that has ended is said at the top of the page (see noteSignInEnded).
      if (!noteSignInEnded(cause)) setFormError({ text: (t) => errorText(cause, t) });
    } finally {
      setSaving(false);
    }
  }

  const toggleLabels = {
    show: t("profile.showPassword"),
    hide: t("profile.hidePassword"),
    showAria: t("profile.showPasswordAria"),
    hideAria: t("profile.hidePasswordAria")
  };

  return (
    <section className="panel settings-panel">
      <h2>{t("profile.password")}</h2>

      {/* Someone who only ever signed in with Google may not know there is a password to set. */}
      {googleOnly && <p className="panel-hint">{t("profile.passwordGoogleOnly")}</p>}

      <form className="settings-form" onSubmit={handleSubmit} noValidate>
        {saved && (
          <p className="success-banner" role="status">
            {t("profile.passwordSaved")}
          </p>
        )}
        {formError && (
          <p className="error-banner" role="alert">
            {formError.text(t)}
          </p>
        )}

        <PasswordField
          id="profile-password"
          label={t("profile.newPassword")}
          autoComplete="new-password"
          value={password}
          error={errors.password?.text(t)}
          hint={t("profile.passwordHint")}
          toggleLabels={toggleLabels}
          disabled={saving}
          onChange={(event) => setPassword(event.target.value)}
        />

        <PasswordField
          id="profile-password-confirm"
          label={t("profile.confirmPassword")}
          autoComplete="new-password"
          value={confirm}
          error={errors.confirm?.text(t)}
          toggleLabels={toggleLabels}
          disabled={saving}
          onChange={(event) => setConfirm(event.target.value)}
        />

        <div className="settings-actions">
          <button type="submit" className="primary-button" disabled={saving || password.length === 0}>
            {saving ? t("common.saving") : t("profile.savePassword")}
          </button>
        </div>
      </form>
    </section>
  );
}
