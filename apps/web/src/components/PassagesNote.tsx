import { adminText } from "./adminText";
import type { PassagesState } from "../features/admin/questionLists";

/** Says that the reading texts are still coming, or could not be read, with a way to try again. */
export function PassagesNote({ state, onRetry }: { state: PassagesState; onRetry: () => void }) {
  if (state === "ready") return null;
  if (state === "loading") {
    return (
      <p className="panel-hint" role="status">
        {adminText.passagesLoading}
      </p>
    );
  }
  return (
    <p className="error-banner" role="alert">
      {adminText.passagesFailed}{" "}
      <button type="button" className="link-button" onClick={onRetry}>
        {adminText.tryAgain}
      </button>
    </p>
  );
}
