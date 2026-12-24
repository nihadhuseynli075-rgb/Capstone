import { useLanguage } from "../../lib/i18n";
import { useAuth } from "./AuthContext";
import { currentRoute, signInRoute } from "./returnPath";

/**
 * For a page of tests that a signed-out visitor finds empty or closed: they
 * may well have an account that the tests are on. Signing in comes back to the
 * same page. Nothing for a student who is signed in already.
 */
export function SignInToSeeTests() {
  const { t } = useLanguage();
  const { ready, user, configured } = useAuth();

  if (!ready || user || !configured) return null;

  return (
    <p className="panel-hint">
      {t("auth.signInToSeeTests")} <a href={`#${signInRoute("login", currentRoute())}`}>{t("nav.signIn")}</a>
    </p>
  );
}
