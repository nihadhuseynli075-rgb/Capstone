import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";

import { LanguageSelect, ThemeToggle } from "../components/SiteControls";
import { TimeUpNotice } from "../components/TimeUpNotice";
import {
  IconEmail,
  IconFriends,
  IconHistory,
  IconHome,
  IconMenu,
  IconProfile,
  IconSignIn,
  IconSignOut,
  IconTest
} from "../components/icons";
import { Wordmark } from "../lib/brand";
import { hasOpenPaper } from "../lib/examSession";
import { applyTheme, useTheme } from "../lib/theme";
import { contactAddress } from "../lib/legalText";
import { LanguageScope, useLanguage, usePinnedLanguage, type TranslationKey } from "../lib/i18n";

import { AgeCheckPage, TooYoungNotice } from "../features/auth/AgeCheck";
import { AuthProvider, useAuth } from "../features/auth/AuthContext";
import { LoginPage } from "../features/auth/LoginPage";
import { RegisterPage } from "../features/auth/RegisterPage";
import { ResetPasswordPage } from "../features/auth/ResetPasswordPage";
import { SignInUnchecked } from "../features/auth/SignInUnchecked";
import { currentRoute, signInRoute } from "../features/auth/returnPath";
import { GuestTestsBanner, useHistoryClaim } from "../features/auth/useHistoryClaim";

import { Avatar } from "../features/profile/Avatar";
import { ProfileProvider, useProfile } from "../features/profile/ProfileContext";

import { FriendPage } from "../pages/FriendPage";
import { FriendsPage } from "../pages/FriendsPage";
import { HistoryPage } from "../pages/HistoryPage";
import { LandingPage } from "../pages/LandingPage";
import { LegalPage } from "../pages/LegalPage";
import { MainPage } from "../pages/MainPage";
import { NotFoundPage } from "../pages/NotFoundPage";
import { ProfilePage } from "../pages/ProfilePage";
import { TestBuilderPage } from "../pages/TestBuilderPage";

import { mayLeave, navigate, navigateAsked, navigateAway, replaceRoute, useRoute } from "./router";
import { useRouteFocus } from "./useRouteFocus";

/*
 * The admin dashboard, with its question form, is the largest page and no
 * student ever opens it, so it is its own file, fetched the first time
 * #/admin is visited rather than with every page of the app.
 */
const AdminPage = lazy(() => import("../pages/AdminPage").then((module) => ({ default: module.AdminPage })));

/*
 * The pages that show maths are their own files too, for the maths typesetter
 * they bring with them: KaTeX is the largest library in the app, and as part of
 * every page it was fetched, and its stylesheet waited for, before the home
 * page could draw (V4-05: 4.7 s to first paint and 9.7 s to the largest
 * element on a slow 3G phone). Now a page that has no formula to set does not
 * ask for it, and these three bring it when they are first opened. Each is
 * drawn only once its file, the typesetter and its stylesheet are all there,
 * so a formula is never seen untypeset first.
 */
const ExamPage = lazy(() => import("../pages/ExamPage").then((module) => ({ default: module.ExamPage })));
const MakeTestPage = lazy(() => import("../pages/MakeTestPage").then((module) => ({ default: module.MakeTestPage })));
const ResultsPage = lazy(() => import("../pages/ResultsPage").then((module) => ({ default: module.ResultsPage })));



function AccountMenu({ onChosen }: { onChosen: () => void }) {
  const { t } = useLanguage();

  const {
    user,
    signOut
  } = useAuth();

  /*
   * The profile's name and photo, once loaded.
   * Until then, the name on the account.
   */
  const { profile } = useProfile();

  const [open, setOpen] =
    useState(false);

  const menuRef =
    useRef<HTMLDivElement>(null);

  const triggerRef =
    useRef<HTMLButtonElement>(null);


  useEffect(() => {
    if (!open) return;

    function handlePointer(event: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(
          event.target as Node
        )
      ) {
        setOpen(false);
      }
    }

    /*
     * Escape closes the list and puts focus back on the button that opened
     * it; left where it was, focus fell to the page itself and a keyboard
     * user had to start again from the top. Listened for while capturing, so
     * it is heard before the phone menu's own Escape, and marked as handled
     * so that menu stays open: one press closes one thing.
     */
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener(
      "mousedown",
      handlePointer
    );

    document.addEventListener(
      "keydown",
      handleKey,
      true
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        handlePointer
      );

      document.removeEventListener(
        "keydown",
        handleKey,
        true
      );
    };
  }, [open]);


  if (!user) {
    return (
      <button
        type="button"
        className="ghost-button nav-sign-in"
        onClick={() => navigate(signInRoute("login", currentRoute()))}
      >
        <span className="nav-icon"><IconSignIn /></span>
        {t("nav.signIn")}
      </button>
    );
  }


  const name =
    profile?.fullName ?? user.fullName;


  /*
   * A disclosure rather than an ARIA menu: a button that shows a short list of
   * ordinary buttons, reached with Tab like everything else on the page. A
   * role="menu" promises arrow-key movement, and this list never had it.
   *
   * Tabbing out of the list closes it. Left open, it sat over the page while
   * focus moved on underneath it. Only a move to somewhere else counts: a
   * click on the name or email in the list moves focus to nowhere, and the
   * list should stay.
   */
  return (
    <div
      className="account-menu"
      ref={menuRef}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (open && next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <button
        type="button"
        className="account-trigger"
        ref={triggerRef}
        onClick={() =>
          setOpen(
            (current) => !current
          )
        }
        aria-expanded={open}
        aria-controls="account-dropdown"
      >
        <Avatar
          name={name}
          photoUrl={profile?.avatarUrl}
        />

        <span className="account-name">
          {name}
        </span>
      </button>


      {open && (
        <div
          className="account-dropdown"
          id="account-dropdown"
        >
          <div className="account-dropdown-head">
            <strong>
              {name}
            </strong>

            <span>
              {user.email}
            </span>
          </div>

          <button
            type="button"
            className="account-item"
            onClick={() => {
              setOpen(false);
              onChosen();
              navigate("/profile");
            }}
          >
            <IconProfile />
            {t("nav.profileSettings")}
          </button>

          {/* Here rather than in the bar: the bar is already full at tablet width. */}
          <button
            type="button"
            className="account-item"
            onClick={() => {
              setOpen(false);
              onChosen();
              navigate("/friends");
            }}
          >
            <IconFriends />
            {t("main.friends")}
          </button>

          <button
            type="button"
            className="account-item danger"
            onClick={async () => {
              setOpen(false);
              onChosen();

              // Signing out deletes the test in progress and whatever the
              // page has not saved, so it asks first, like every other way out.
              if (hasOpenPaper()) {
                if (!window.confirm(t("exam.signOutConfirm"))) return;
                if (currentRoute() !== "/exam" && !mayLeave("/")) return;
              } else if (!mayLeave("/")) {
                return;
              }

              await signOut();

              navigateAsked("/");
            }}
          >
            <IconSignOut />
            {t("nav.signOut")}
          </button>
        </div>
      )}
    </div>
  );
}


/*
 * Every address the app has a page for. Anything else gets "Page not found"
 * rather than the landing page or the dashboard, which used to hide a
 * mistyped link behind a page that looked like it had worked.
 */
function isKnownRoute(path: string): boolean {
  return (
    [
      "/",
      "/login",
      "/register",
      "/build",
      "/exam",
      "/history",
      "/friends",
      // A friend's page, and making a test (18 Nov 2026).
      "/friend",
      "/make-test",
      "/profile",
      "/settings",
      "/admin",
      "/results",
      // Open to everyone, signed in or not: the sign-up form links here.
      "/privacy",
      "/terms",
      "/reset-password"
    ].includes(path) ||
    /^\/results\/[^/]+$/.test(path)
  );
}


/** The page's name for the tab title, from its route. */
function titleKeyFor(path: string, signedIn: boolean): TranslationKey {
  if (!isKnownRoute(path)) return "title.notFound";
  if (path === "/") return signedIn ? "title.dashboard" : "title.home";
  if (path.startsWith("/results")) return "title.results";

  const titles: Record<string, TranslationKey> = {
    "/login": "title.signIn",
    "/register": "title.register",
    "/build": "title.build",
    "/exam": "title.exam",
    "/history": "title.history",
    "/friends": "title.friends",
    "/friend": "title.friendPage",
    "/make-test": "title.makeTest",
    "/profile": "title.profile",
    // Only for the moment before it is sent on to "/profile".
    "/settings": "title.profile",
    "/admin": "title.admin",
    "/privacy": "title.privacy",
    "/terms": "title.terms",
    "/reset-password": "title.resetPassword"
  };

  return titles[path] ?? "title.home";
}


/**
 * Sends the address on to `path` as soon as it renders, replacing the current
 * history entry so Back does not bounce through the old address again.
 */
function RedirectTo({ path }: { path: string }) {
  useEffect(() => {
    replaceRoute(path);
  }, [path]);

  return null;
}


function Shell() {
  const path = useRoute();

  /*
   * The admin dashboard is in English whatever the site language (see
   * adminText), and so is everything drawn around it: the header, the
   * account menu, the footer and the tab title. They used to follow the site
   * language, so a Russian site put "Главная" and "Конфиденциальность" around
   * English headings. The language picker is left out there, since choosing
   * a language would change nothing on that page.
   */
  const adminPage = path === "/admin";
  const pageLanguage = usePinnedLanguage(adminPage ? "en" : null);
  const { t } = pageLanguage;

  const {
    ready,
    user,
    signInUnchecked,
    passwordRecovery,
    ageStatus
  } = useAuth();

  const [theme] = useTheme();

  const [
    navOpen,
    setNavOpen
  ] = useState(false);

  // Where a student was when the year-of-birth step found them too young and
  // their account was deleted. They are told so there, until they go anywhere else.
  const [refusedAt, setRefusedAt] = useState<string | null>(null);

  const headerRef =
    useRef<HTMLElement>(null);

  const navToggleRef =
    useRef<HTMLButtonElement>(null);


  // Whose the tests are that were taken here without an account, when that is to be asked.
  const guestTests = useHistoryClaim();

  // Every page, including the sign-in pages drawn outside the shell, hands
  // focus to its heading when it is reached by a route change.
  useRouteFocus(path);


  // A password reset link has just signed this tab in. It should land on the
  // reset page already, but a project that does not allow that address sends
  // it to the home page instead, so it is sent on from wherever it landed.
  // Only when it turns true: a student who then leaves the page is let go.
  useEffect(() => {
    if (passwordRecovery && window.location.hash.split("?")[0] !== "#/reset-password") {
      replaceRoute("/reset-password");
    }
  }, [passwordRecovery]);


  useEffect(() => {
    applyTheme(theme);
  }, [theme]);


  /*
   * index.html draws the landing page's first screen before this app has
   * loaded, so a slow connection shows Home at once instead of a blank page.
   * It goes the moment the app has a page of its own to show, before the
   * browser paints, so the two never show together and nothing blinks in
   * between. Until then it stands in for the loading message (see below).
   */
  useLayoutEffect(() => {
    if (ready) document.getElementById("first-screen")?.remove();
  }, [ready]);


  /*
   * Each page names itself in the tab, the browser history and a screen
   * reader's announcement of the page. With one title for the whole site,
   * every tab and every step back read "Exampeak - Grade 9 mock tests".
   */
  useEffect(() => {
    document.title = `${t(titleKeyFor(path, user !== null))} - Exampeak`;
    // The description a search result or a pasted link shows follows the site language too.
    document.querySelector('meta[name="description"]')?.setAttribute("content", t("title.description"));
  }, [path, user, t]);


  useEffect(() => {
    setNavOpen(false);
    // Going anywhere else ends the too-young message (see refusedAt).
    setRefusedAt(null);
  }, [path]);


  useEffect(() => {
    if (!navOpen) return;

    /*
     * Escape folds the menu and gives focus back to the button that opened
     * it, as long as focus was in the header to begin with; otherwise it would
     * drop to the page and a keyboard user would start again from the top.
     * An Escape the account list has already used (see AccountMenu) is left
     * alone, so the menu around it stays open.
     */
    function handleKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;

      const focused = document.activeElement;
      const focusWasHere =
        focused === document.body ||
        (headerRef.current?.contains(focused) ?? false);

      setNavOpen(false);
      if (focusWasHere) navToggleRef.current?.focus();
    }

    function handlePointer(event: MouseEvent) {
      if (
        headerRef.current &&
        !headerRef.current.contains(
          event.target as Node
        )
      ) {
        setNavOpen(false);
      }
    }

    document.addEventListener(
      "keydown",
      handleKey
    );

    document.addEventListener(
      "mousedown",
      handlePointer
    );

    return () => {
      document.removeEventListener(
        "keydown",
        handleKey
      );

      document.removeEventListener(
        "mousedown",
        handlePointer
      );
    };
  }, [navOpen]);


  if (!ready) {
    // The first screen index.html drew is already showing Home.
    if (document.getElementById("first-screen")) return null;

    return (
      // A status, so a screen reader hears why the page is still blank.
      <div className="landing-loading" role="status">
        {t("app.loading")}
      </div>
    );
  }


  // The admin dashboard has a sign-in of its own, and the two legal pages need none.
  if (signInUnchecked && path !== "/privacy" && path !== "/terms" && !adminPage) return <SignInUnchecked />;


  if (!user && refusedAt === path) {
    return <TooYoungNotice onContinue={() => setRefusedAt(null)} />;
  }


  // A new account that has not given its year of birth: that comes first,
  // before anything of the account is used, on whatever page it lands
  // (MIN_ACCOUNT_AGE in packages/shared). The page it is on shows once the
  // year is recorded. Accounts made before the check began never see it.
  // Privacy and terms stay open, since the step points to them, and so does
  // the admin dashboard, which has a sign-in of its own.
  if (user && ageStatus === "pending" && path !== "/privacy" && path !== "/terms" && !adminPage) {
    return <AgeCheckPage onRefused={() => setRefusedAt(path)} />;
  }


  if (path === "/login") {
    return <LoginPage />;
  }


  if (path === "/register") {
    return <RegisterPage />;
  }


  if (path === "/reset-password") {
    return <ResetPasswordPage />;
  }


  // Home is the landing page for a visitor and the dashboard for a student.
  // Every other page, and "Page not found", is the same for both.
  if (!user && path === "/") {
    return <LandingPage />;
  }


  const isExam =
    path === "/exam";

  // The phone's menu folds as something in it is chosen, the page already on
  // screen included, which changes no address (see the effect above). Focus
  // goes back to its button rather than being lost with the menu; a page that
  // is newly opened then takes it for its heading.
  function closeNav() {
    if (!navOpen) return;
    setNavOpen(false);
    navToggleRef.current?.focus();
  }

  const navItems: Array<{ path: string; label: TranslationKey; active: boolean; icon: () => JSX.Element }> = [
    { path: "/", label: user ? "nav.dashboard" : "nav.home", active: path === "/", icon: IconHome },
    { path: "/build", label: "nav.newTest", active: path === "/build", icon: IconTest },
    {
      path: "/history",
      label: "nav.history",
      icon: IconHistory,
      active: isKnownRoute(path) && (path === "/history" || path.startsWith("/results"))
    }
  ];


  function renderPage() {
    if (!isKnownRoute(path)) {
      return <NotFoundPage />;
    }

    if (path === "/build") {
      return <TestBuilderPage />;
    }

    if (path === "/exam") {
      return <ExamPage />;
    }

    // Drawn afresh for each account, so that one student's tests never show
    // under the next one's name while theirs are on the way.
    if (path === "/history") {
      return <HistoryPage key={user?.id ?? "guest"} />;
    }

    if (path === "/friends") {
      return <FriendsPage />;
    }

    if (path === "/friend") {
      return <FriendPage />;
    }

    if (path === "/make-test") {
      return <MakeTestPage />;
    }

    if (path === "/profile") {
      return <ProfilePage />;
    }

    // Settings and the profile are one page now. Old links and bookmarks to
    // "/settings" are sent on to it, without leaving a step in the history.
    if (path === "/settings") {
      return <RedirectTo path="/profile" />;
    }

    if (path.startsWith("/results")) {
      const attemptId =
        path.split("/")[2];

      return (
        <ResultsPage
          attemptId={attemptId}
        />
      );
    }

    if (path === "/admin") {
      return (
        <Suspense fallback={<p className="panel-hint" role="status">Loading the admin dashboard...</p>}>
          <AdminPage />
        </Suspense>
      );
    }

    if (path === "/privacy" || path === "/terms") {
      return <LegalPage kind={path === "/privacy" ? "privacy" : "terms"} />;
    }

    return <MainPage key={user?.id ?? "guest"} />;
  }


  // The page says which language it is in, for screen readers and browser
  // translation, where the document still names the site's.
  const shell = (
    <div className="app-shell" lang={adminPage ? "en" : undefined}>
      <header
        className="app-header"
        ref={headerRef}
      >
        {/* Named outright: below 760px the written name is hidden and the
            mark beside it is decoration, which would leave the link unnamed. */}
        <a
          href="#/"
          className="brand-link"
          aria-label="Exampeak"
          onClick={(event) => {
            closeNav();
            // During a test the exam page's guard asks first (see
            // setLeaveGuard), before the address changes, so "stay" leaves
            // the history untouched.
            if (isExam) {
              event.preventDefault();
              navigateAway("/");
            }
          }}
        >
          <Wordmark />
        </a>


        {/*
          * The markup runs in the order the bar is read, so Tab moves the way
          * the eye does. On a phone that is the theme button, then the menu
          * button, then the menu it opens below them; on a wider screen it is
          * the links, then the theme button at the far end. One button cannot
          * come both before and after the links, so there are two, each where
          * it is drawn, and the stylesheet shows only the one for the width
          * (education-ui.css). Moving a single button about with the
          * stylesheet instead, as the phone layout used to, sent focus from
          * the menu back up to the top of the screen. The theme button stays
          * during an exam too: it changes nothing about the paper.
          */}
        <ThemeToggle className="theme-toggle-phone" />


        {!isExam && (
          <button
            type="button"
            className="ghost-button icon-button nav-toggle"
            ref={navToggleRef}
            aria-expanded={navOpen}
            aria-controls="app-nav"
            aria-label={t("nav.menu")}
            title={t("nav.menu")}
            onClick={() =>
              setNavOpen(
                (current) => !current
              )
            }
          >
            <IconMenu open={navOpen} />
          </button>
        )}


        {!isExam && (
          <nav
            id="app-nav"
            className={
              `app-nav ${
                navOpen
                  ? "open"
                  : ""
              }`
            }
          >
            {/*
             * The wordmark goes home too, but nobody reads a logo as a
             * button: from Settings or Profile there was no visible way back.
             * Signed in, home is the dashboard; signed out, the landing page.
             */}
            {navItems.map((item) => (
              <button
                key={item.path}
                type="button"
                className="ghost-button"
                aria-current={item.active ? "page" : undefined}
                onClick={() => {
                  closeNav();
                  navigate(item.path);
                }}
              >
                {/* Shown on a phone only, where the links are a list of rows. */}
                <span className="nav-icon"><item.icon /></span>
                {t(item.label)}
              </button>
            ))}

            <AccountMenu onChosen={closeNav} />
          </nav>
        )}


        <ThemeToggle className="theme-toggle-wide" />
      </header>


      <main className="app-main">
        {/* Never over an open test: it waits until the exam page is left. */}
        {guestTests && !isExam && !adminPage && <GuestTestsBanner question={guestTests} />}
        {/* Nor this: the exam page hands its own paper in. */}
        {ready && !isExam && !adminPage && <TimeUpNotice userId={user?.id ?? null} path={path} />}
        {/* Said in the site's language while a page that shows maths is being
            fetched, the first time it is opened (see ExamPage above). */}
        <Suspense fallback={<p className="panel-hint" role="status">{t("app.loading")}</p>}>
          {renderPage()}
        </Suspense>
      </main>


      {!isExam && (
        <footer className="app-footer">
          <span>
            {t("footer.tagline")}
          </span>

          <div className="footer-links">
            {/* For everyone, signed in or not: the language is the one setting
                a guest needs before they can read anything else. */}
            {!adminPage && <LanguageSelect />}

            <a href="#/privacy">{t("legal.privacy")}</a>
            <a href="#/terms">{t("legal.terms")}</a>
            {/* The address people can write to (legalText.ts); none shows until Nihad gives one. */}
            {contactAddress && (
              <a href={`mailto:${contactAddress}`} className="footer-contact">
                {contactAddress}
              </a>
            )}
            {/* No link to #/admin here: admins open that address themselves,
                and every admin API call needs the admin password's session
                (requireAdmin in the API), so a visitor gains nothing from it. */}
          </div>
        </footer>
      )}
    </div>
  );

  return <LanguageScope value={pageLanguage}>{shell}</LanguageScope>;
}


export function App() {
  return (
    <AuthProvider>
      <ProfileProvider>
        <Shell />
      </ProfileProvider>
    </AuthProvider>
  );
}