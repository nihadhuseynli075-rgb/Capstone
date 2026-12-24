import type { ExamQuestion } from "@grade9/shared";
import { safeSessionStorage } from "../../lib/safeStorage";

/**
 * The test being written, kept while its writer signs in again.
 *
 * Without a sign-in Make a test shows only the way to sign in, and going there
 * threw the test away. It is kept in this tab only, stamped with the account
 * it belongs to: anybody else signing in here is never shown it, and it is
 * thrown away when they open the page.
 */

const KEY = "examPeak.testDraft";

export interface KeptTestDraft {
  account: string;
  /** The saved test that was being changed, or null for a new one. */
  editingId: string | null;
  /** The id a new test is saved under. */
  newId: string;
  opened: { updatedAt?: string; textLength: number; takenDown?: boolean };
  /** The form as it was opened, and as it was left: JSON, as the page compares them. */
  baseline: string;
  form: string;
  /** The bank questions it picks, to show them again. */
  picks: Record<string, ExamQuestion | null>;
}

export function keepTestDraft(draft: KeptTestDraft): void {
  safeSessionStorage.setItem(KEY, JSON.stringify(draft));
}

export function forgetTestDraft(): void {
  safeSessionStorage.removeItem(KEY);
}

/** The test this account left on this page, or null. The page forgets it once it is on screen again. */
export function findTestDraft(account: string, editingId: string | null): KeptTestDraft | null {
  const raw = safeSessionStorage.getItem(KEY);
  if (raw === null) return null;

  try {
    const kept = JSON.parse(raw) as KeptTestDraft;
    if (kept.account !== account) {
      forgetTestDraft();
      return null;
    }
    // Another test of the same account waits for when that one is opened.
    return kept.editingId === editingId ? kept : null;
  } catch {
    forgetTestDraft();
    return null;
  }
}
