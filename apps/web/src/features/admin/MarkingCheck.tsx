import { useState } from "react";
import { runMarkingCheck, type MarkingCheckResult } from "../../services/adminApi";

const PROVIDER_NAMES = { openai: "ChatGPT", gemini: "Gemini" } as const;

/**
 * The dashboard's AI marking banner. The question listing only says whether a
 * key is set; the button here has the API mark a made-up answer with that key,
 * so an admin can see on the live site that Gemini (or ChatGPT) accepts it,
 * without sitting a test.
 */
export function MarkingCheck({ provider }: { provider: "openai" | "gemini" | null }) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<MarkingCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    setChecking(true);
    setError(null);
    try {
      setResult(await runMarkingCheck());
    } catch (caught) {
      setResult(null);
      setError(caught instanceof Error ? caught.message : "The check could not be run.");
    } finally {
      setChecking(false);
    }
  }

  // The banner's colour follows what is known: a failed check or a missing
  // key is a warning, a passed check is good news, and an unchecked key is
  // plain information until the button is pressed.
  const failed = Boolean(error) || (result !== null && !result.ok);
  const tone = failed || !provider ? "warning-banner" : result?.ok ? "success-banner" : "notice-block";
  const name = provider ? PROVIDER_NAMES[provider] : null;

  return (
    <div className={`${tone} marking-check`} role="status" aria-live="polite">
      <div className="marking-check-row">
        <p>
          <strong>AI:</strong>{" "}
          {name
            ? `${name} marks written answers, explains mistakes and writes questions.`
            : "no key is set, so written questions are kept out of tests and Explain with AI is off. Add GEMINI_API_KEY to the API's settings and restart it."}
        </p>
        <button type="button" className="ghost-button" onClick={check} disabled={checking}>
          {checking ? "Checking..." : result || error ? "Check again" : "Check it works"}
        </button>
      </div>

      {error && <p>The check could not be run: {error}</p>}

      {result?.ok && (
        <p>
          Working. {name} marked a sample answer {result.score}/2 in {(result.ms / 1000).toFixed(1)} s
          {result.model ? ` (${result.model})` : ""}: "{result.feedback}"
        </p>
      )}

      {result && !result.ok && (
        <p>
          Not working: {result.reason}
          {result.provider ? " The API's logs say more about the error." : ""}
        </p>
      )}
    </div>
  );
}
