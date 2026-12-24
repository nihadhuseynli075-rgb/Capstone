import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { SentFriendRequest } from "@grade9/shared";
import { useLanguage, type TranslationKey } from "../../lib/i18n";
import { Field, focusFirstError } from "../auth/AuthLayout";
import { fill } from "./fill";

/**
 * Asking somebody to be friends, by the email address or the username they
 * signed up with. Which of the two it is, the API works out.
 */
export function AddFriendPanel({
  onSend,
  explain,
  resetSignal,
  bannerText = null
}: {
  onSend: (emailOrUsername: string) => Promise<SentFriendRequest>;
  explain: (cause: unknown) => string;
  /** Changes whenever something else is done on the page, or the lists change in another browser (see FriendsPage). */
  resetSignal: number;
  /** What the page already says in a banner, so the field does not say it again. */
  bannerText?: string | null;
}) {
  const { t } = useLanguage();
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  // What went wrong and what was sent, worded as they are drawn, so both follow
  // a change of the site language.
  const [failure, setFailure] = useState<{ key: TranslationKey } | { cause: unknown } | null>(null);
  const [sent, setSent] = useState<{ key: TranslationKey; name: string } | null>(null);
  const error = failure === null ? null : "key" in failure ? t(failure.key) : explain(failure.cause);

  // Once a request has been answered or a friend removed, here or in another
  // browser, "Request sent to Aysel", "You and Aysel are now friends" or the
  // field's "You are already friends." is old news, and could say the
  // opposite of what the page now shows.
  useEffect(() => {
    setSent(null);
    setFailure(null);
  }, [resetSignal]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    setSent(null);

    if (typed.trim().length === 0) {
      setFailure({ key: "friends.error.invalidLookup" });
      focusFirstError("friend-lookup");
      return;
    }

    setFailure(null);
    setSending(true);

    try {
      const result = await onSend(typed);
      setSent({
        key: result.outcome === "accepted" ? "friends.nowFriends" : "friends.sent",
        name: result.person.fullName
      });
      setTyped("");
    } catch (cause) {
      setFailure({ cause });
      focusFirstError("friend-lookup");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel friends-panel">
      <h2>{t("friends.addTitle")}</h2>

      {sent && (
        <p className="success-banner" role="status">
          {fill(t(sent.key), { name: sent.name })}
        </p>
      )}

      <form className="friends-add-form" onSubmit={handleSubmit} noValidate>
        <Field
          id="friend-lookup"
          label={t("friends.addLabel")}
          type="text"
          // An email and a username are both lowercase, and a phone keyboard
          // that capitalises the first letter or "corrects" a username gets in
          // the way of both.
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="send"
          maxLength={254}
          placeholder={t("friends.addPlaceholder")}
          hint={t("friends.addHint")}
          value={typed}
          error={error !== null && error === bannerText ? null : error}
          disabled={sending}
          onChange={(event) => {
            setTyped(event.target.value);
            setFailure(null);
          }}
        />

        <button type="submit" className="primary-button friends-add-submit" disabled={sending}>
          {sending ? t("friends.sending") : t("friends.send")}
        </button>
      </form>
    </section>
  );
}
