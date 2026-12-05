# Handoff — 30 Nov 2026: npm audit fix (uncommitted)

The commit gate blocks agent commits here, so `package-lock.json` is left for
you to commit. The same change is in `_internal/overhaul-2026-11-30-npm-audit.patch`.

`npm audit fix` (no `--force`): body-parser 1.20.8 -> 1.20.9 (high, DoS on the
live API), qs 6.16.0 -> 6.16.2, shell-quote 1.9.0 -> 1.12.0, concurrently
9.2.4 -> 9.2.5. Vulnerabilities 7 -> 3. Still open (breaking upgrades): zod
below 4.6.6 (high; fix is zod 4) and esbuild via vite (dev server only).

Verified after the update: npm ci, typecheck, 505 unit tests, build,
smoke:supabase 744 PASS.

Suggested commit:

    git add package-lock.json
    git commit -m "fix: update dependencies flagged by npm audit"

---

# Handoff — 18 Nov 2026 follow-ups (uncommitted)

The commit gate blocks agent commits here, so these 16 files are left for you
to commit. The same changes are in `_internal/overhaul-2026-11-18.patch`.

## Commit 1 (feature)

Files: apps/api/src/repositories/attemptRepository.ts, apps/api/src/routes/tests.ts,
apps/web/src/lib/examSession.ts, apps/web/src/lib/i18n.tsx, apps/web/src/pages/ExamPage.tsx,
apps/web/src/pages/HistoryPage.tsx, apps/web/src/pages/MakeTestPage.tsx,
apps/web/src/pages/ResultsPage.tsx, apps/web/src/services/testsApi.ts,
apps/web/src/styles/redesign.css, docs/todo.md, packages/shared/src/index.ts,
scripts/smoke-supabase.mjs

```
feat: name student-made tests in history and results, guard unsaved test edits

- History rows and reopened results show a student-made test's own title
  under its subject (looked up by test_attempts.student_test_id; a deleted
  test falls back to the subject). The fresh result's heading uses it too.
- The test maker asks before leaving with unsaved changes (the router's
  leave guard and the browser's own prompt on close or reload).
- Picture uploads that are refused (not a picture, over 2 MB) are worded in
  the site language instead of the API's English.
- docs/todo.md: the two 11 Nov items checked in the browser are ticked.

Verified: typecheck, 401 unit tests, build, smoke 206/206, smoke:supabase
503/503 (two new history-title checks), and in the browser on the stand-in
stack: upload a real and a fake picture, leave guard, save, sit, history.
```

## Commit 2 (cleanup)

Files: apps/api/src/routes/admin.ts, apps/web/src/pages/FriendPage.tsx,
apps/api/src/services/studentTests.test.ts

```
cleanup(student-tests): heading on every friend page state, odd-input test, unused import

- FriendPage has an h1 when signed out, on a bad link and while loading or
  failing, not only once the friend has loaded.
- studentTests.test.ts: emoji, accents and Cyrillic pass checkDraft; the
  title, prompt and option-count limits are refused in words.
- routes/admin.ts: randomUUID was left unused when the picture upload moved
  to services/questionImages.ts.

Verified: typecheck, 401 unit tests, build, both smoke suites, production
preview route sweep (15 routes, no console errors).
```

## Deploy steps, in order

1. Push (your standalone "push", through the push gate).
2. Deploy the API.
3. Run `supabase/migrations/0020_student_tests_and_reports.sql` (or
   `run-all.sql`) in the Supabase SQL editor.
4. Deploy the web app.
5. On the live site: make a test, share it with a friend account, sit it,
   report a question, and check Reported questions in the admin dashboard.

Evidence: `~/Crimson/qa-evidence/Nihad-2026-11-18/cleanup/` (18 screenshots).

## 5 Dec 2026: Explain with AI timed out (uncommitted)

Live check after 33c3cfd: a guest test's Explain answered 503 `ai-error`,
`reason: "unreachable"` after 67.7 s, i.e. Gemini thinking past the 60 s
limit. Fix (patch: `_internal/fixes-2026-12-05-explain-timeout.patch`):
- `JsonRequest.thinking: "low"`, sent to Gemini as `thinkingLevel`, dropped
  for good if a model refuses it (400 mentioning thinking).
- Explain asks for low thinking with a 120 s limit; moderation asks for low.

Suggested commit: `fix: stop Explain with AI timing out on Gemini`.
Verified: typecheck, build, 516 unit tests, smoke:supabase 743 PASS.
After deploy, re-run the guest check (sit, hand in, Explain) and expect 200.

## 5 Dec 2026: Gemini output cap (uncommitted)

After 33208fe went live, the guest check still failed: 503 `ai-error`,
`reason: "unreachable"` after 120.6 s (the new limit), with low thinking.
Likeliest cause: a runaway JSON reply with no output limit. Fix (patch:
`_internal/fixes-2026-12-05-gemini-output-cap.patch`): Gemini now gets
`maxOutputTokens` = the caller's limit + 2,048 (low thinking) or 24,576
(default thinking), so a loop stops as MAX_TOKENS and is asked once more.
Not tested against real Gemini (no key here). If Explain still times out
after this deploy, the cause is the key or the model, not the reply.

Suggested commit: `fix: cap Gemini replies so a runaway answer cannot hang Explain`.
Verified: typecheck, build, 517 unit tests, smoke:supabase 743 PASS.
