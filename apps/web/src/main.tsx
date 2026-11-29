import React from "react";
import ReactDOM from "react-dom/client";
// The shared stylesheets load before App, so the page styles App brings in
// (landing.css) come after them and win the ties they are meant to win.
// Onest for headings and the wordmark: a geometric sans like the logo's, made
// for Cyrillic and Latin together, with Azerbaijani's ə and Ə. Served from the
// app itself, so no font request goes to a third party.
import "@fontsource-variable/onest";
// Inter for body text, as the redesign specifies; bundled for the same reason.
import "@fontsource-variable/inter";
// KaTeX's own sheet is not here: it comes with the maths typesetter itself
// (components/MathText.tsx), and so only with the pages that show maths. On
// every page it held back the first paint of the home page on a slow phone.
import "./styles/global.css";
import "./styles/components.css";
import "./styles/education-ui.css";
// The redesign layer goes last of the shared sheets (see its header comment).
import "./styles/redesign.css";
// The admin question list and Passages tab (7 Nov 2026), built on the redesign tokens.
import "./styles/admin.css";
import { App } from "./app/App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LanguageProvider } from "./lib/i18n";

// The boundary goes outside the language provider so that a failure there,
// too, ends on a page that says so rather than a blank one.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
