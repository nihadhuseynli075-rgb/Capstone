import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { latestAccountBirthYear, parseBirthYear } from "@grade9/shared";
import { replaceRoute, useRouteParam } from "../../app/router";
import { fill, useLanguage } from "../../lib/i18n";
import { emailProblemText, errorText, nameProblemText, passwordProblemText, type Message } from "../profile/profileText";
import { TooYoungNotice } from "./AgeCheck";
import { useAuth } from "./AuthContext";
import { AuthDivider, AuthLayout, Field, NewTabLink, PasswordField, focusFirstError } from "./AuthLayout";
import { GoogleButton } from "./GoogleButton";
import { strengthText } from "./authText";
import { birthYearStep, emailProblem, nameProblem, passwordProblem, passwordStrength } from "./authValidation";
import { rememberTypedEmail, safeReturnPath, signInRoute } from "./returnPath";

/** A sentence from the dictionary with links put in its {placeholders}, wherever each language has them. */
function fillLinks(template: string, links: Record<string, ReactNode>): ReactNode[] {
  return template.split(/(\{\w+\})/).map((part, index) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return <Fragment key={index}>{name && links[name] !== undefined ? links[name] : part}</Fragment>;
  });
}

export function RegisterPage() {
  const { t } = useLanguage();
  const { signUp, user, configured } = useAuth();

  // The page that sent the student to sign in, carried over from there.
  const returnTo = safeReturnPath(useRouteParam("next"));

  const [fullName, setFullName] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{
    fullName?: Message;
    birthYear?: Message;
    email?: Message;
    password?: Message;
  }>({});
  const [formError, setFormError] = useState<Message | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmationSent, setConfirmationSent] = useState(false);
  // A year too late for an account (MIN_ACCOUNT_AGE in packages/shared).
  // Nothing has been sent, and the form is replaced by the way to practise
  // without an account.
  const [tooYoung, setTooYoung] = useState(false);
  // The year typed is shown back once before anything goes on, whatever year it
  // is, so that one wrong digit does not cost an account. The year last said to
  // be right is not asked about again.
  const [askingYear, setAskingYear] = useState<number | null>(null);
  const rightYear = useRef<number | null>(null);

  // Signed in: the form's step in the history becomes the page that asked for
  // the sign-in, so Back goes to wherever the student was before it (see LoginPage).
  useEffect(() => {
    if (user) replaceRoute(returnTo);
  }, [user, returnTo]);

  // The question takes the form's place, so focus goes to it, and on a Yes to
  // the heading of what follows. A No puts it in the year's box (below).
  const asked = useRef(false);
  useEffect(() => {
    if (askingYear === null && !asked.current) return;
    asked.current = askingYear !== null;
    if (askingYear === null && rightYear.current === null) return;
    const heading = document.querySelector<HTMLElement>("h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.classList.add("route-focus");
    heading?.focus({ preventScroll: true });
  }, [askingYear]);

  const strength = passwordStrength(password);

  async function handleSubmit(event?: React.FormEvent) {
    event?.preventDefault();

    const year = parseBirthYear(birthYear);
    const yearStep = birthYearStep(birthYear, rightYear.current);

    // The same problem names the profile page words, so the two pages agree
    // about what is wrong and say it in the same language.
    const nameIssue = nameProblem(fullName);
    const emailIssue = emailProblem(email);
    const passwordIssue = passwordProblem(password);

    const errors: typeof fieldErrors = {
      fullName: nameIssue ? { text: (t) => nameProblemText(nameIssue, t) } : undefined,
      birthYear: yearStep === "invalid" ? { text: (t) => t("auth.errBirthYear") } : undefined,
      email: emailIssue ? { text: (t) => emailProblemText(emailIssue, t) } : undefined,
      password: passwordIssue ? { text: (t) => passwordProblemText(passwordIssue, t) } : undefined
    };

    setFieldErrors(errors);
    if (errors.fullName || errors.birthYear || errors.email || errors.password || year === null) {
      focusFirstError(
        errors.fullName && "register-name",
        errors.birthYear && "register-birth-year",
        errors.email && "register-email",
        errors.password && "register-password"
      );
      return;
    }

    if (yearStep === "ask") {
      setFormError(null);
      setAskingYear(year);
      return;
    }

    // Too young for an account: nothing is sent, and what was typed is let go
    // rather than kept on the page.
    if (yearStep === "too-young") {
      setFullName("");
      setEmail("");
      setPassword("");
      setTooYoung(true);
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      const { needsEmailConfirmation } = await signUp({
        fullName,
        email: email.trim(),
        password,
        birthYear: year,
        returnTo
      });

      if (needsEmailConfirmation) {
        setConfirmationSent(true);
        setSubmitting(false);
        return;
      }

      replaceRoute(returnTo);
    } catch (cause) {
      setFormError({ text: (t) => errorText(cause, t) });
      setSubmitting(false);
    }
  }

  // The effect above sends a signed-in student on, but only once this has been
  // drawn: the form showed "Create your account" for a moment on the way.
  // Nothing is drawn instead (see LoginPage).
  if (user) return null;

  if (tooYoung) return <TooYoungNotice />;

  if (askingYear !== null) {
    return (
      <AuthLayout title={fill(t("auth.checkYear"), { year: askingYear })} subtitle="" footer={null}>
        <div className="auth-form">
          <button
            type="button"
            className="primary-button auth-submit"
            onClick={() => {
              rightYear.current = askingYear;
              setAskingYear(null);
              void handleSubmit();
            }}
          >
            {t("auth.checkYearYes")}
          </button>
          <button
            type="button"
            className="ghost-button auth-submit"
            onClick={() => {
              rightYear.current = null;
              setAskingYear(null);
              focusFirstError("register-birth-year");
            }}
          >
            {t("auth.checkYearNo")}
          </button>
        </div>
      </AuthLayout>
    );
  }

  // Confirmation is on for this project, so signing up ends here rather than on
  // the main page. Saying nothing would look like the sign-up simply failed.
  // Supabase answers the same for an address that already has an account, and
  // sends it nothing, so that nobody can test which addresses have one. The
  // page cannot tell either: it says what is true of both, with the way on for
  // somebody who has an account.
  if (confirmationSent) {
    return (
      <AuthLayout
        title={t("auth.checkEmailTitle")}
        subtitle={fill(t("auth.checkEmailBody"), { email: email.trim() })}
        footer={null}
      >
        <p className="success-banner" role="status">
          {t("auth.checkEmailNote")}
        </p>
        <p className="panel-hint">{t("auth.checkEmailHaveAccount")}</p>
        <div className="settings-actions">
          <a className="primary-button" href={`#${signInRoute("login", returnTo)}`}>
            {t("nav.signIn")}
          </a>
          <a
            className="ghost-button"
            href={`#${signInRoute("reset-password", returnTo)}`}
            onClick={() => rememberTypedEmail(email)}
          >
            {t("auth.setNewPassword")}
          </a>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t("auth.registerTitle")}
      subtitle={t("auth.registerSubtitle")}
      footer={
        <>
          <span>{t("auth.haveAccount")}</span>{" "}
          <a href={`#${signInRoute("login", returnTo)}`}>{t("nav.signIn")}</a>
        </>
      }
    >
      {!configured && (
        <p className="warning-banner" role="status">
          {t("profile.errNotConfigured")} <a href="#/build">{t("auth.guestTest")}</a>
        </p>
      )}

      {formError && (
        <p className="error-banner" role="alert">
          {formError.text(t)}
        </p>
      )}

      <GoogleButton disabled={submitting || !configured} onError={setFormError} returnTo={returnTo} />

      <AuthDivider label={t("auth.orEmailSignUp")} />

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <Field
          id="register-name"
          label={t("profile.name")}
          type="text"
          autoComplete="name"
          placeholder={t("auth.namePlaceholder")}
          value={fullName}
          error={fieldErrors.fullName?.text(t)}
          disabled={submitting || !configured}
          onChange={(event) => setFullName(event.target.value)}
        />

        <Field
          id="register-birth-year"
          label={t("auth.birthYear")}
          type="text"
          inputMode="numeric"
          autoComplete="bday-year"
          maxLength={4}
          hint={fill(t("auth.birthYearHint"), { year: latestAccountBirthYear() })}
          value={birthYear}
          error={fieldErrors.birthYear?.text(t)}
          disabled={submitting || !configured}
          onChange={(event) => setBirthYear(event.target.value)}
        />

        <Field
          id="register-email"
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
          id="register-password"
          label={t("profile.password")}
          autoComplete="new-password"
          placeholder={t("auth.newPasswordPlaceholder")}
          hint={t("profile.passwordHint")}
          value={password}
          error={fieldErrors.password?.text(t)}
          disabled={submitting || !configured}
          onChange={(event) => setPassword(event.target.value)}
        />

        {password.length > 0 && (
          <div className="strength" aria-live="polite">
            <div className="strength-track">
              <div
                className={`strength-fill ${strength.level}`}
                style={{ width: `${strength.percent}%` }}
              />
            </div>
            <span className="strength-label">{strengthText(strength.level, t)}</span>
          </div>
        )}

        <button type="submit" className="primary-button auth-submit" disabled={submitting || !configured}>
          {submitting ? t("auth.creatingAccount") : t("auth.createAccount")}
        </button>

        {/* Said where the account is made, not only in the footer: the
            accounts are Grade 9 students'. The links open in a new tab, so
            reading the terms does not cost the student what they typed. */}
        <p className="auth-legal-notice">
          {fillLinks(t("legal.signUpNotice"), {
            terms: <NewTabLink href="#/terms">{t("legal.termsInline")}</NewTabLink>,
            privacy: <NewTabLink href="#/privacy">{t("legal.privacyInline")}</NewTabLink>
          })}
        </p>
      </form>
    </AuthLayout>
  );
}
