import { useState } from "react";
import { hasSavedPaper } from "../../lib/examSession";
import { useLanguage } from "../../lib/i18n";
import { useAuth } from "./AuthContext";

/**
 * In place of a page while the sign-in kept in this browser could not be
 * checked. Drawn as signed out, the site threw away the test the student was
 * in the middle of. It goes away by itself once the service answers.
 */
export function SignInUnchecked() {
  const { t } = useLanguage();
  const { signOut } = useAuth();
  const [leaving, setLeaving] = useState(false);

  return (
    <div className="landing-loading">
      <div className="stack">
        <p role="alert">{t("auth.unchecked")}</p>
        <p>
          <button type="button" className="primary-button" onClick={() => window.location.reload()}>
            {t("profile.retry")}
          </button>{" "}
          {/* The way on without the account, for a service that stays away. */}
          <button
            type="button"
            className="ghost-button"
            disabled={leaving}
            onClick={() => {
              if (hasSavedPaper() && !window.confirm(t("exam.signOutConfirm"))) return;
              setLeaving(true);
              void signOut();
            }}
          >
            {t("nav.signOut")}
          </button>
        </p>
      </div>
    </div>
  );
}
