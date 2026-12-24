import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { replaceRoute, useRouteParam } from "../../app/router";
import { useLanguage } from "../../lib/i18n";
import { emailProblemText, errorText, passwordProblemText, type Message } from "../profile/profileText";
import { useAuth } from "./AuthContext";
import { AuthLayout, Field, PasswordField, focusFirstError } from "./AuthLayout";
import { emailProblem, passwordProblem } from "./authValidation";
import { rememberTypedEmail, rememberedTypedEmail, safeReturnPath, signInRoute } from "./returnPath";

/**
 * A forgotten password, both halves.
 *
 * Signed out, the page asks for the email address and has Supabase send a
 * link. It says the same thing whether or not the address has an account,
 * because a page that said otherwise would tell anyone who typed an address
 * in whether that student uses ExamPeak.
 *
 * The link signs the student in (the PASSWORD_RECOVERY event, see
 * AuthContext) and brings them back here, now signed in, to choose the new
 * password. A student who was already signed in and comes here gets the same
 * form, which is the same change the profile page makes.
 *
 * Only the browser that asked for the link can use it. Opened in another one
 * (the email read on a phone), it cannot sign in there, and the page says why
 * above the form, which sends a link that will work there. So it does for a
 * link that has expired or was used before.
 */
export function ResetPasswordPage() {
  const { t } = useLanguage();
  const {
    user,
    configured,
    requestPasswordReset,
    updatePassword,
    clearPasswordRecovery,
    redirectResult,
    clearRedirectResult
  } = useAuth();

  // The page that sent the student to sign in, carried on from there.
  const returnTo = safeReturnPath(useRouteParam("next"));

  // Kept here once read, so the note stays while the student fills the form in.
  const [linkProblem, setLinkProblem] = useState<LinkProblem | null>(null);

  useEffect(() => {
    const code = redirectResult?.errorCode;
    if (code === "other-browser" || code === "otp_expired") {
      setLinkProblem(code);
      clearRedirectResult();
    }
  }, [redirectResult, clearRedirectResult]);

  return user ? (
    <NewPasswordForm
      returnTo={returnTo}
      onSave={async (password) => {
        await updatePassword(password);
        clearPasswordRecovery();
      }}
    />
  ) : (
    <RequestLinkForm
      configured={configured}
      onRequest={(email) => requestPasswordReset(email, returnTo)}
      linkProblem={linkProblem}
      returnTo={returnTo}
      t={t}
    />
  );
}

/** Why the reset link that opened the page did nothing: it only works in another browser, or is used up. */
type LinkProblem = "other-browser" | "otp_expired";

function RequestLinkForm({
  configured,
  onRequest,
  linkProblem,
  returnTo,
  t
}: {
  configured: boolean;
  onRequest: (email: string) => Promise<void>;
  linkProblem: LinkProblem | null;
  returnTo: string;
  t: ReturnType<typeof useLanguage>["t"];
}) {
  // The address just typed on the page that led here, which is then forgotten.
  const [email, setEmail] = useState(rememberedTypedEmail);
  useEffect(() => rememberTypedEmail(""), []);

  const [fieldError, setFieldError] = useState<Message | null>(null);
  const [formError, setFormError] = useState<Message | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    const problem = emailProblem(email);
    setFieldError(problem ? { text: (t) => emailProblemText(problem, t) } : null);
    if (problem) {
      focusFirstError("reset-email");
      return;
    }

    setSending(true);
    setFormError(null);

    try {
      await onRequest(email.trim());
      setSent(true);
    } catch (cause) {
      // Only failures that say nothing about the address get here: the
      // server down, the network gone, too many tries.
      setFormError({ text: (t) => errorText(cause, t) });
    } finally {
      setSending(false);
    }
  }

  return (
    <AuthLayout
      title={t("auth.resetTitle")}
      subtitle={t("auth.resetSubtitle")}
      footer={
        <>
          <span>{t("auth.rememberedIt")}</span>{" "}
          <a href={`#${signInRoute("login", returnTo)}`}>{t("nav.signIn")}</a>
        </>
      }
    >
      {!configured && (
        <p className="warning-banner" role="status">
          {t("profile.errNotConfigured")}
        </p>
      )}

      {/* Until a new link is sent, whose own banner says to open it in this browser. */}
      {linkProblem && !sent && (
        <p className="error-banner" role="alert">
          {t(linkProblem === "other-browser" ? "auth.resetOtherBrowser" : "auth.resetLinkExpired")}
        </p>
      )}

      {sent && (
        <p className="success-banner" role="status">
          {t("auth.resetSent")}
        </p>
      )}

      {formError && (
        <p className="error-banner" role="alert">
          {formError.text(t)}
        </p>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <Field
          id="reset-email"
          label={t("profile.email")}
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          value={email}
          error={fieldError?.text(t)}
          disabled={sending || !configured}
          onChange={(event) => {
            setEmail(event.target.value);
            setFieldError(null);
          }}
        />

        <button type="submit" className="primary-button auth-submit" disabled={sending || !configured}>
          {sending ? t("auth.resetSending") : t("auth.resetSend")}
        </button>
      </form>
    </AuthLayout>
  );
}

function NewPasswordForm({
  onSave,
  returnTo
}: {
  onSave: (password: string) => Promise<void>;
  returnTo: string;
}) {
  const { t } = useLanguage();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: Message; confirm?: Message }>({});
  const [formError, setFormError] = useState<Message | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    const problem = passwordProblem(password);
    const passwordError: Message | undefined = problem ? { text: (t) => passwordProblemText(problem, t) } : undefined;
    const confirmError: Message | undefined =
      password !== confirm ? { text: (t) => t("profile.passwordMismatch") } : undefined;

    setErrors({ password: passwordError, confirm: confirmError });
    setFormError(null);
    if (passwordError || confirmError) {
      focusFirstError(passwordError && "reset-password", confirmError && "reset-password-confirm");
      return;
    }

    setSaving(true);

    try {
      await onSave(password);
      setSaved(true);
    } catch (cause) {
      setFormError({ text: (t) => errorText(cause, t) });
    } finally {
      setSaving(false);
    }
  }

  if (saved) {
    return (
      <AuthLayout title={t("auth.newPasswordTitle")} subtitle={t("auth.newPasswordSaved")} footer={null}>
        <button type="button" className="primary-button auth-submit" onClick={() => replaceRoute(returnTo)}>
          {t(returnTo === "/" ? "auth.goToDashboard" : "age.continue")}
        </button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t("auth.newPasswordTitle")} subtitle={t("auth.newPasswordSubtitle")} footer={null}>
      {formError && (
        <p className="error-banner" role="alert">
          {formError.text(t)}
        </p>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <PasswordField
          id="reset-password"
          label={t("profile.newPassword")}
          autoComplete="new-password"
          hint={t("profile.passwordHint")}
          value={password}
          error={errors.password?.text(t)}
          disabled={saving}
          onChange={(event) => setPassword(event.target.value)}
        />

        <PasswordField
          id="reset-password-confirm"
          label={t("profile.confirmPassword")}
          autoComplete="new-password"
          value={confirm}
          error={errors.confirm?.text(t)}
          disabled={saving}
          onChange={(event) => setConfirm(event.target.value)}
        />

        <button type="submit" className="primary-button auth-submit" disabled={saving || password.length === 0}>
          {saving ? t("common.saving") : t("profile.savePassword")}
        </button>
      </form>
    </AuthLayout>
  );
}
