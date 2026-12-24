import { useEffect, useState } from "react";
import { useLanguage } from "../lib/i18n";
import { isRemovedByAuthor, isStudentPicture } from "../lib/removedPicture";

/**
 * A question's picture. One that could not be loaded (the connection was down
 * as the question opened) stayed broken until the student left the question
 * and came back: it is tried again when the connection returns, or at a press.
 * One that a student took out of their test is gone for good, and is said to be.
 */
export function QuestionImage({ src, alt, lazy = false }: { src: string; alt?: string; lazy?: boolean }) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);
  const [removed, setRemoved] = useState<"asking" | "no" | "yes">("no");
  // A new key makes a new img, which is what asks for the picture again.
  const [tries, setTries] = useState(0);

  function again() {
    setFailed(false);
    setTries((count) => count + 1);
  }

  useEffect(() => {
    if (!failed || !isStudentPicture(src)) return;
    let active = true;
    void isRemovedByAuthor(src).then((gone) => active && setRemoved(gone ? "yes" : "no"));
    return () => {
      active = false;
    };
  }, [failed, src]);

  useEffect(() => {
    if (!failed) return;
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [failed]);

  if (failed && removed === "yes") return <p className="panel-hint">{t("exam.imageRemoved")}</p>;
  if (failed && removed === "asking") return null;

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
    <img
      key={tries}
      className="question-image"
      src={src}
      alt={alt ?? t("exam.diagram")}
      loading={lazy ? "lazy" : undefined}
      onError={() => {
        setFailed(true);
        setRemoved(isStudentPicture(src) ? "asking" : "no");
      }}
    />
  );
}
