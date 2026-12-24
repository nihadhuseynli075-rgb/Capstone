import { useEffect, useState } from "react";
import { useLanguage } from "../lib/i18n";

/**
 * A question's picture. One that could not be loaded (the connection was down
 * as the question opened) stayed broken until the student left the question
 * and came back: it is tried again when the connection returns, or at a press.
 */
export function QuestionImage({ src }: { src: string }) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);
  // A new key makes a new img, which is what asks for the picture again.
  const [tries, setTries] = useState(0);

  function again() {
    setFailed(false);
    setTries((count) => count + 1);
  }

  useEffect(() => {
    if (!failed) return;
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [failed]);

  if (failed) {
    return (
      <p>
        <button type="button" className="ghost-button" onClick={again}>
          {t("exam.imageRetry")}
        </button>
      </p>
    );
  }

  return (
    <img key={tries} className="question-image" src={src} alt={t("exam.diagram")} onError={() => setFailed(true)} />
  );
}
