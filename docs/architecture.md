# Architecture

## The two flows

Questions travel one way, from an admin into the bank, then out to students.
That direction is the thing to hold onto; everything else follows from it.

### Getting questions in

```text
Past paper (PDF)
  -> typed or extracted into a spreadsheet
  -> pasted into the admin dashboard, or entered one at a time in the form
  -> API validates it
  -> questions table in Supabase
```

Nothing writes to the database by hand. Everything goes through the admin
dashboard so the rows come out consistent: same subjects, same difficulty
values, correct answers that actually match one of the options. The importer
rejects rows that fail those checks and reports the spreadsheet row number, so a
bad cell is easy to find and does not block the other forty rows.

### Getting questions out

```text
Student picks subject and topics, or a sector for a full mock, and difficulty
  (or custom length, timer and question difficulty)
  -> API draws matching questions from the bank at random
  -> answers and explanations are stripped, then the test is sent
  -> the attempt and its questions are recorded straight away
  -> student answers everything, then submits
  -> API marks it, saves the result and its answers in one database step
     (`complete_attempt`, migration 0022), returns score + mistakes + explanations
  -> history and the personal-best comparison read from past attempts
```

## Why it is split this way

**The API holds the answers.** The student's browser is never sent
`correctAnswer` or `explanation` while a test is in progress; they only arrive in
the response to a submit. Marking on the server is what makes that possible. The
Supabase service role key lives on the server for the same reason, and the
question bank has no row level security policy for anonymous readers at all, so
the only route to a question is through an endpoint that strips the answer.

**Attempts snapshot their questions.** `attempt_questions` copies the prompt,
options, answer and explanation rather than only pointing at the bank. Editing a
typo in a question next month must not silently rewrite what somebody saw and
was marked on last month.

**Storage is swappable.** The repositories in `apps/api/src/repositories` talk to
Supabase when it is configured and to an in-memory store when it is not, behind
the same functions. That keeps the app runnable before credentials exist, and it
keeps every database call in two files instead of scattered through the routes.
The mode is reported by `/health` and shown in the admin dashboard, because
storage that silently forgets things would be worse than storage that refuses.

**Topics are data, not code.** The real topic names are still being read off the
past papers. Rather than hard-code a list, `/api/catalog` merges the starter
topics with every topic that actually appears in the bank. Entering a question
under a new topic makes it selectable by students immediately.

**The profile is the API's to write.** A student's name and photo live in the
`profiles` table, and only the API changes them. Supabase keeps a name and a
photo on the account too, but every Google sign-in overwrites those with
Google's, so a name changed there would quietly change back. The browser still
talks to Supabase directly for signing in, passwords and connecting Google,
which are Supabase's to decide; it never writes a profile row. Photos are
uploaded through the API as well, which checks that the bytes really are a
JPG, PNG or WebP before anything reaches the public bucket.

**A username is decided by the database, not by looking first.** The form
asks the API whether a name is free as the student types, but that is only a
hint: two students can both be told yes. The unique index on
`profiles.username` is what picks the winner, and the API turns its refusal
into "That username is taken." The rules (3-20 characters of `a-z 0-9 _ .`,
starting with a letter, stored lowercase, a short reserved list) are written
once in `packages/shared/src/usernames.ts` for the form and the API, and again
as a check constraint in migration 0012. The email, unlike the name, belongs to
Supabase Auth: the browser asks for a change, Supabase mails a link, and the
profile's copy follows through the trigger once the address has really changed.

**Deleting an account takes everything with it, in a safe order.** Photos
first, then test history, then the account itself, which cascades through the
profile to everything linked to it. Each step can be repeated, and the account
goes last, so if a step fails part-way the student can still sign in and try
again rather than leaving files or tests behind that no account can reach.

## Boundaries

- `apps/web` is the interface, both student and admin. It holds no secrets and
  makes no database calls.
- `apps/api` owns marking, persistence and anything that must not be trusted to
  the browser.
- `packages/shared` holds what both sides must agree on: the difficulty presets,
  the question shape, the answer-normalising rule, and the formula that ranks a
  best attempt. Defining these once is what stops the two sides drifting.
- `supabase/migrations` is the schema.

## Decisions worth remembering

**Difficulty or custom, never both.** Easy, medium and hard each carry a question
count and a timer. Custom means the student sets the count and the timer
themselves, and can turn the timer off. Offering difficulty *and* separate count
and timer controls would have been three ways to say the same thing.

**A preset mixes in easier questions.** Medium takes easy questions and Hard all
three levels, the test's own level first (`difficultyMix`, `takeMixed`). Drawing
only its own level, a Hard test of a bank with two hard questions was two
questions long (Nihad's testers, 25 Nov 2026). A level the chosen subject and
topics have no question of cannot be chosen in the builder. A test asked for at
such a level all the same is recorded as custom (`recordedDifficultyMode`).

**Custom tests can keep to one difficulty.** Custom mode also has a
"question difficulty" choice: Mixed (every difficulty, as before) or Easy,
Medium or Hard. It only narrows which questions are drawn; the count and the
timer stay the student's. It is not stored on the attempt row, since every
attempt question keeps its own difficulty.

**A full mock is one paper across a sector's three subjects.** Students in the
Azerbaijani sector sit Maths, English and Azerbaijani Language; those in the
Russian sector sit Maths, English and Russian Language. The sector is chosen
only when building a full mock (`sector` on `POST /api/tests/generate`). The
pace is for each paper, as the exam times each subject on its own: a Medium
full mock asks for 3 x 25 questions in 3 x 30 minutes, and a custom count and
timer are multiplied the same way (`resolveSettings` in the shared package). The
generator gives each subject an even share of the paper, hands one subject's
shortfall to the others, and serves them subject by subject, Maths first. The
attempt row has one subject column, so a mock is stored under its own id,
`mock-az` or `mock-ru` (`fullMockId` in the shared package): history, the best
attempt and the subject filter then treat it as its own kind of test, while
each attempt question keeps its real subject. Topic results are kept by
subject and topic, because English and Russian both have a "grammar".

**Everything at the end, not per question.** This is an exam, so nothing is
revealed until the whole paper is submitted. A per-question quiz mode would be a
different mode, not a tweak to this one.

**Best attempt is weighted.** A 10/10 easy test should not outrank 45/50 hard, so
attempts are ranked by percentage weighted for difficulty and test length rather
than raw percentage. The formula is `attemptScoreValue` in the shared package.
Some tests are in the history but not in the best score, the average or what
friends see: one with a question a student wrote, one with fewer than 5
questions, and one handed in late (`countsForProgress`).

**A late test is marked, and marked as late.** A timed test that reaches the API
after its time and a minute's grace is saved like any other, with "Handed in
late" on it and the limit as its time (`handedInLate`, `shownTime`). The
browser keeps the answers for 14 days after the time ran out and hands them in
by itself, from any page, once there is a connection. The API cannot check that
the answers were not changed after the time ran out, which is why such a test
does not count. Tests handed in before 24 December 2026 are never late.

**A test that is never handed in is deleted after 30 days.** Counted from its
start, the end of its time or the moment it was paused, whichever is last
(`isLeftUnfinished`), once a day by the API. A test that was handed in, its
result, and the tests students write are never touched. `UNFINISHED_TEST_DAYS`
changes the number (see the README). The answer about a test that is surely
gone carries the code `test-gone`, and only that makes a browser drop its own
copy: a server that is down, or runs without its database, never does.

**Short-answer marking is deliberately dumb.** It ignores capitals and extra
spaces, and nothing else. Anything cleverer starts marking wrong answers correct,
which is worse than being strict.

## Build order from here

1. Load the real past-paper questions through the admin dashboard.
2. Supabase Auth for students, replacing the local browser key. The migration
   path is already in the schema: attempts carry both `student_key` and a
   nullable `student_id`.
3. Friends and progress comparison.
4. The community question board.
5. AI-generated questions, if the bank alone turns out not to be enough.
