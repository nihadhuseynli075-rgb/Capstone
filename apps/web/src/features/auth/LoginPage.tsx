import { useEffect, useState } from "react";
import { replaceRoute, useRouteParam } from "../../app/router";
import { useLanguage } from "../../lib/i18n";
import { emailProblemText, errorText, type Message } from "../profile/profileText";
import { useAuth } from "./AuthContext";
import { AuthDivider, AuthLayout, Field, PasswordField, focusFirstError } from "./AuthLayout";
import { GoogleButton } from "./GoogleButton";
import { signInRedirectErrorText } from "./authText";
import { emailProblem } from "./authValidation";
import type { AuthRedirectResult } from "./oauthRedirect";
import { rememberTypedEmail, safeReturnPath, signInRoute } from "./returnPath";

export function LoginPage() {
  const { t } = useLanguage();
  const { signIn, user, configured, redirectResult, clearRedirectResult } = useAuth();

  // The page that sent the student here, to go back to once signed in.
  const returnTo = safeReturnPath(useRouteParam("next"));

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: Message; password?: Message }>({});
  const [formError, setFormError] = useState<Message | null>(null);
  // Good news from an email link that could not sign in here (see finishAuthRedirect).
  const [notice, setNotice] = useState<AuthRedirectResult["notice"]>();
  const [submitting, setSubmitting] = useState(false);

  // Already signed in, or signed in from another tab: nothing to do here. The
  // form's own step in the history is swapped for the page that asked for the
  // sign-in (home if none did) rather than added to, or Back would land here
  // again and be sent straight forward.
  useEffect(() => {
    if (user) replaceRoute(returnTo);
  }, [user, returnTo]);

  // A trip to Google, or an email link, that did not sign in comes back here
  // with the reason. Anything that failed while still signed in is shown on
  // the profile instead, so whatever reaches this page belongs on it.
  useEffect(() => {
    if (redirectResult?.error) {
      setFormError({ text: (t) => signInRedirectErrorText(redirectResult, t) });
      clearRedirectResult();
    } else if (redirectResult?.notice && !user) {
      setNotice(redirectResult.notice);
      clearRedirectResult();
    }
  }, [redirectResult, clearRedirectResult, user]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();

    const problem = emailProblem(email);
    const emailError: Message | undefined = problem ? { text: (t) => emailProblemText(problem, t) } : undefined;
    // Sign-in deliberately does not check the password format. The rules may
    // have changed since the account was made, and the server is the authority.
    const passwordError: Message | undefined = password.length === 0 ? { text: (t) => t("auth.enterPassword") } : undefined;

    setFieldErrors({ email: emailError, password: passwordError });
    if (emailError || passwordError) {
      focusFirstError(emailError && "login-email", passwordError && "login-password");
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setNotice(undefined);

    try {
      await signIn({ email: email.trim(), password });
      replaceRoute(returnTo);
    } catch (cause) {
      setFormError({ text: (t) => errorText(cause, t) });
      setSubmitting(false);
    }
  }

  // The first effect sends a signed-in student on, but only once this has been
  // drawn: the form showed "Welcome back" for a moment on the way. Nothing is
  // drawn instead.
  if (user) return null;

  return (
    <AuthLayout
      title={t("auth.loginTitle")}
      subtitle={t("auth.loginSubtitle")}
      footer={
        <>
          <span>{t("auth.newHere")}</span>{" "}
          <a href={`#${signInRoute("register", returnTo)}`}>{t("auth.createAccountLink")}</a>
        </>
      }
    >
      {!configured && (
        <p className="warning-banner" role="status">
          {t("profile.errNotConfigured")} <a href="#/build">{t("auth.guestTest")}</a>
        </p>
      )}

      {notice && (
        <p className="success-banner" role="status">
          {t(notice === "email-confirmed" ? "auth.emailConfirmed" : "auth.otherLinkNext")}
        </p>
      )}

      {formError && (
        <p className="error-banner" role="alert">
          {formError.text(t)}
        </p>
      )}

      <GoogleButton disabled={submitting || !configured} onError={setFormError} returnTo={returnTo} />

      <AuthDivider label={t("auth.orEmailSignIn")} />

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <Field
          id="login-email"
          label={t("profile.email")}
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          value={email}
          error={fieldErrors.email?.text(t)}
          disabled={submitting || !configured}
          onChange={(event) => setEmail(event.target.value)}
        />

        <PasswordField
          id="login-password"
          label={t("profile.password")}
          autoComplete="current-password"
          placeholder={t("auth.passwordPlaceholder")}
          value={password}
          error={fieldErrors.password?.text(t)}
          disabled={submitting || !configured}
          onChange={(event) => setPassword(event.target.value)}
        />

        {/* Without this a student with an email account who forgot the
            password was locked out of it for good. */}
        {configured && (
          <a
            href={`#${signInRoute("reset-password", returnTo)}`}
            className="auth-forgot"
            onClick={() => rememberTypedEmail(email)}
          >
            {t("auth.forgotPassword")}
          </a>
        )}

        <button type="submit" className="primary-button auth-submit" disabled={submitting || !configured}>
          {submitting ? t("auth.signingIn") : t("nav.signIn")}
        </button>
      </form>
    </AuthLayout>
  );
}
