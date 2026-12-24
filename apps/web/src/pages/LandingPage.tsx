import { navigate } from "../app/router";
import { Ascent } from "../components/Ascent";
import { IconCheck } from "../components/icons";
import { LanguageSelect, ThemeToggle } from "../components/SiteControls";
import { SubjectShortcuts } from "../components/SubjectShortcuts";
import { TimeUpNotice } from "../components/TimeUpNotice";
import { useAuth } from "../features/auth/AuthContext";
import { Wordmark } from "../lib/brand";
import { useLanguage } from "../lib/i18n";
import "../styles/landing.css";

/**
 * The signed-out home page (Figma "Landing").
 *
 * Copy on the left, the climb on a navy panel on the right (the three features
 * folded into its steps), the subjects as stops on one trail, then a closing
 * call to start. No scores or counts appear here: a
 * visitor has not taken a test, and invented results would be a claim.
 */
export function LandingPage() {
  const { t } = useLanguage();
  const { configured, ready } = useAuth();

  return (
    <div className="landing-page">
      <header className="landing-header">
        {/* The same home link as the app header's, named outright because on a
            phone only the mark shows. */}
        <a href="#/" className="brand-link" aria-label="Exampeak">
          <Wordmark size={34} />
        </a>

        <div className="landing-actions">
          {/* The first screen a visitor sees, so the language and the theme
              are chosen here rather than behind a page they cannot read yet. */}
          <div className="landing-controls">
            <LanguageSelect />
            <ThemeToggle />
          </div>

          {/* Without Supabase both of these lead to a form that cannot be sent,
              so they are only offered when accounts are switched on. The practice
              test below works either way. */}
          {configured && (
            <nav className="landing-nav">
              <button type="button" className="ghost-button landing-login" onClick={() => navigate("/login")}>
                {t("landing.logIn")}
              </button>

              <button type="button" className="primary-button landing-signup" onClick={() => navigate("/register")}>
                {t("landing.signUp")}
              </button>
            </nav>
          )}
        </div>
      </header>

      <main>
        {ready && <TimeUpNotice userId={null} path="/" />}

        <section className="landing-hero">
          <div className="landing-left">
            <p className="landing-label">{t("landing.label")}</p>

            <h1>
              {t("landing.titleLead")} <span>{t("landing.titlePeak")}</span>
            </h1>

            <div className="landing-intro">
              <p>{t("landing.intro")}</p>
              <p>{t("landing.introMore")}</p>
            </div>

            <div className="landing-start">
              <button type="button" className="primary-button landing-cta" onClick={() => navigate("/build")}>
                {t("main.startPractice")}
              </button>

              <span className="landing-cta-note">
                <IconCheck />
                {t("main.noAccountNeeded")}
              </span>
            </div>
          </div>

          {/* The name drawn out: a test is a climb, and the three stages of one
              are the camps on the way to the summit. */}
          <div className="landing-right">
            {/* What the feature cards used to say now sits under the step it
                describes. */}
            <Ascent
              variant="path"
              steps={[
                { title: t("landing.stepBuild"), note: t("landing.mockTestsBody") },
                { title: t("landing.stepSit"), note: t("landing.stepSitBody") },
                { title: t("landing.stepReview"), note: t("landing.trackProgressBody") }
              ]}
            />
          </div>
        </section>

        <SubjectShortcuts className="landing-subjects" variant="trail" />

        <section className="landing-bottom">
          <p>{t("landing.closing")}</p>

          <button type="button" className="primary-button landing-cta" onClick={() => navigate("/build")}>
            {t("main.startPractice")}
          </button>
        </section>

        {/* The landing page has no footer, so these stand in for the app's. */}
        <nav className="landing-legal">
          <span>Exampeak</span>
          <a href="#/privacy">{t("legal.privacy")}</a>
          <a href="#/terms">{t("legal.terms")}</a>
        </nav>
      </main>
    </div>
  );
}
