import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { forgetExplained, openPaperIds, settleSessionRecords } from "../../lib/examSession";
import { useLanguage } from "../../lib/i18n";
import {
  isGuestKeyClaimed,
  markGuestKeyClaimed,
  markNotTheirs,
  peekGuestKey,
  saidNotTheirs
} from "../../lib/studentKey";
import {
  beginClaim,
  claimGuestHistory,
  claimOpenTests,
  claimedHistoryVersion,
  isPassingClaimFailure,
  subscribeToClaimedHistory
} from "../../services/testsApi";
import { useAuth } from "./AuthContext";

/** The tests handed in here without an account, waiting for the student to say whose they are. */
export interface GuestTestsQuestion {
  count: number;
  answer: (theirs: boolean) => void;
}

/**
 * Moves tests taken before signing in onto the account.
 *
 * Someone can try the app as a guest, like it, and make an account. Their
 * attempts are stored against the browser's guest key, so without this they
 * would appear to lose everything at the moment they signed up.
 *
 * On a shared computer those tests can be somebody else's, so when any were
 * handed in the student is asked once (GuestTestsBanner), and only a Yes moves
 * them. With a No they stay under the guest key, and the No is kept for this
 * account and key: another account that signs in here is asked for itself. A
 * test still open in this browser is not asked about: whoever goes on with it
 * is signed in now, so it moves at once, as it does when there is nothing to ask.
 *
 * Each guest key is claimed once and then recorded as claimed. That record is
 * kept per key rather than per account: the next time the browser needs a
 * guest key it gets a fresh one (see guestKey in lib/studentKey), so tests
 * from a later spell as a guest are under a key of their own and move at the
 * next sign-in, instead of being skipped because the account had claimed this
 * browser once before.
 *
 * It is deliberately quiet: if the claim fails, or how many tests there are
 * cannot be read, the tests are still there under the guest key. A failure
 * that may pass on its own (no connection, a server error) is tried again a
 * few more times while the same account stays signed in, since the tab has
 * already treated a paper sat as a guest as the account's; anything else is
 * left for the next sign-in.
 */
export function useHistoryClaim(): GuestTestsQuestion | null {
  const { user, ageStatus } = useAuth();
  const running = useRef(false);
  // Only once the account is known to have passed the age check (made before
  // it began, or its year recorded). A new account refused at the year step
  // is deleted, and the guest's tests must still be the guest's when it is.
  const userId = user && ageStatus === "ok" ? user.id : null;

  const [asked, setAsked] = useState<{ userId: string; guestKey: string; count: number } | null>(null);
  /** Moves the tests once the student has said that they are theirs. */
  const moveAll = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!userId) return;

    let stopped = false;
    let retryTimer: number | undefined;

    const attempt = (retriesUsed: number, theirs: boolean) => {
      if (stopped || running.current) return;

      // No key means no test was ever taken here as a guest.
      const guestKey = peekGuestKey();
      if (!guestKey || guestKey === userId || isGuestKeyClaimed(guestKey)) return;

      const claimAll = async () => {
        if (!theirs) {
          if (saidNotTheirs(guestKey, userId)) {
            await claimOpenTests(guestKey, openPaperIds());
            return false;
          }
          const { handedIn } = await beginClaim(guestKey, openPaperIds());
          if (handedIn > 0) setAsked({ userId, guestKey, count: handedIn });
          return handedIn === 0;
        }
        await claimGuestHistory(guestKey);
        return true;
      };

      running.current = true;

      claimAll()
        .then((movedAll) => {
          if (!movedAll) return;
          // What the tab still keeps under the guest key goes to the account
          // first, while the key still counts as this tab's: a paper the
          // account was not ready to take is handed in as the guest (see
          // submitTest), even after the account has passed, while this claim
          // is slow or being retried. Its result is kept under the guest key,
          // and once the key is marked claimed a record stamped with it is
          // nobody's, so the result was dropped and /results sent the student
          // to their history instead.
          settleSessionRecords();
          markGuestKeyClaimed(guestKey);
        })
        .catch((cause: unknown) => {
          // Each request has already been sent again briefly. A longer outage gets
          // a few more goes, further apart, as long as nobody else has signed in.
          if (stopped || !isPassingClaimFailure(cause) || retriesUsed >= LATER_RETRY_DELAYS_MS.length) return;
          retryTimer = window.setTimeout(() => attempt(retriesUsed + 1, theirs), LATER_RETRY_DELAYS_MS[retriesUsed]);
        })
        .finally(() => {
          running.current = false;
        });
    };

    moveAll.current = () => attempt(0, true);
    attempt(0, false);

    // Answered in another tab: it is not asked here as well.
    const onStorage = () =>
      setAsked((current) =>
        current && (isGuestKeyClaimed(current.guestKey) || saidNotTheirs(current.guestKey, current.userId)) ? null : current
      );
    window.addEventListener("storage", onStorage);

    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      window.removeEventListener("storage", onStorage);
    };
  }, [userId]);

  if (!asked || asked.userId !== userId) return null;
  return {
    count: asked.count,
    answer: (theirs) => {
      setAsked(null);
      if (theirs) return moveAll.current();
      markNotTheirs(asked.guestKey, asked.userId);
      // What somebody else asked the AI here is not shown to this student.
      forgetExplained();
    }
  };
}

/** Asks whose the tests are that were handed in here without an account (see useHistoryClaim). */
export function GuestTestsBanner({ question }: { question: GuestTestsQuestion }) {
  const { t, tn } = useLanguage();

  function answer(theirs: boolean) {
    question.answer(theirs);
    // The buttons go with the question, so the keyboard goes on from the page's heading.
    const heading = document.querySelector<HTMLElement>("main h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({ preventScroll: true });
  }

  return (
    <section className="resume-banner guest-tests-banner" aria-label={tn("claim.question", question.count)}>
      <p role="status">{tn("claim.question", question.count)}</p>
      <div className="guest-tests-actions">
        <button type="button" className="primary-button" onClick={() => answer(true)}>
          {tn("claim.yes", question.count)}
        </button>
        <button type="button" className="ghost-button" onClick={() => answer(false)}>
          {t("claim.no")}
        </button>
      </div>
    </section>
  );
}

/**
 * A number that goes up each time a claim moves guest tests onto the account.
 *
 * Pages that read history or an attempt put it in their effect's dependencies,
 * so a claim that lands after they asked (a slow one, or a retry) makes them
 * ask again instead of leaving the guest's tests missing from the screen.
 */
export function useClaimedHistoryVersion(): number {
  return useSyncExternalStore(subscribeToClaimedHistory, claimedHistoryVersion);
}

/** Further claims after the quick retries have failed: a little over three minutes in all. */
const LATER_RETRY_DELAYS_MS = [10_000, 30_000, 60_000, 120_000];
