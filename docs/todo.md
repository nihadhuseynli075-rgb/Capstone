# Action list

## Session on 25 November 2026

Next session: **Sunday 29 November, 10:30am** (time zone not said on the call).

### Decided

- **Testing is done**: three friends tested. One found nothing to change; the
  other two asked for the two changes below.
- **Medium takes easy questions too, and Hard all three levels**, so a level
  with few questions still makes a whole test.
- **A pause button on custom tests**, to practise against the clock and still
  finish every question.
- **AI is ChatGPT** (Claude is dearer; Cursor is for writing code). It writes
  new questions, because the bank is small, and explains mistakes.

### Herdy

- [x] Medium and Hard mix in easier questions (25 Nov).
- [x] Pause on timed custom tests (`0021`, API, web in all three languages).
- [x] ChatGPT: Explain with AI on the results page, Write with AI in the admin
      dashboard (saved as drafts), and marking written answers when its key is
      set. Off until `OPENAI_API_KEY` is set.
- [x] **Run `supabase/migrations/0021_pause_custom_tests.sql`** (this
      file only, never `run-all.sql` again) on the live project, after deploying the API. Until then
      pausing says it is not available; everything else works. (Live, checked
      5 Dec 2026.)
- [ ] **Gemini is for adults only.** Its terms (effective 23 Mar 2026) say the
      API may not be used in a service "directed towards or is likely to be
      accessed by individuals under the age of 18", with no exception for
      education. ExamPeak is for 14 to 15-year-olds, so decide with Nihad
      whether AI stays on for students (OpenAI with under-18 safeguards
      instead, admin-only Write with AI, or off).
- [ ] Check with OpenAI's under-18 API guidance before turning the key on for
      students: it expects extra safeguards for minors and, for anyone under 13
      or the age of digital consent, zero data retention.
- [ ] Read the new privacy paragraph (English, Russian, Azerbaijani).

### Nihad

- [ ] **Choose the ChatGPT model** and tell Herdy. `OPENAI_MODEL` sets it;
      blank is `gpt-6-luna`.
- [ ] **Create the OpenAI account and API key**, and add about $10 of credit.
- [ ] **Other AI features**, or other improvements, to propose.
- [ ] **Ask Albina**: marketing session or not, and whether to wrap up or start
      another project (about 8.5 hours left in the capstone).

## Session on 18 November 2026

Next session: **Wednesday 25 November, 4:00pm Nihad's time (Baku)**.

### Decided

- **Students make their own tests** from the Friends page: write questions
  (with pictures) and pick from the bank, then share with friends or publish
  for everyone.
- **Published tests are not checked first.** Anyone who sits one can report a
  wrong question; reports go to a new Reported questions tab beside Bulk
  import, where the admin fixes it or takes the test off the published list.
- **A friend's page** shows their name, username, photo and the tests they made.
- **The admin link stays in the footer**, beside Privacy and Terms, but quiet.
  Changed 17 Dec 2026 (bug hunt): the footer no longer links to `#/admin`, as
  every visitor saw it. Admins open `exampeak.onrender.com/#/admin` directly
  (bookmark it); the page and its API still need the admin password.
- Not now: test "battles" between friends, tying tests to the leaderboard,
  and student questions in mock exams (ideas from the call, not agreed).

### Herdy

- [x] Maths typeset as equations (KaTeX): stacked fractions, roots over the
      whole expression, italic variables; options and explanations too (18 Nov).
- [x] Short answers: units optional, equal numbers accepted (2/10 for 1/5).
- [x] Admin link back in the footer, small and faint.
- [x] Make a test, My tests, Everyone's tests, a friend's page, sitting a
      friend's test (`0020`, API, web in all three languages).
- [x] Report a problem on every reviewed question; admin Reported questions tab.
- [x] **Run `supabase/migrations/0020_student_tests_and_reports.sql`** (this
      file only, never `run-all.sql` again) on the live project, after deploying the API. (Live,
      checked 5 Dec 2026.)

### Nihad

- [ ] **Test with friends and your teacher, Friday to Tuesday**: make a test,
      share it, sit a friend's, report a question, and the new maths display.
      Note which features they use and which they do not, so we know what to
      develop further.

## Session on 11 November 2026

### Decided

- **Templates in Nihad's own two layouts**, downloadable from Bulk import:
  the Azerbaijani one-table sheet (Option A to E columns) for Azerbaijani
  Language, and the 12 and 26 April workbook (one Answer Options cell) for
  English, Maths and Russian, with passage, Variant and Sector columns added.
  Other sheets are turned into a layout by hand or with an AI tool outside the
  site, and dropped back on Bulk import.
- **A passage with several questions**: the same Passage Title on each of its
  questions, the text on the first of them, and the question numbers set the
  order.
- **The Sector column is not needed** in the Azerbaijani-sector sheet: the two
  sectors are kept in separate sheets.
- **Short answers are typed without units or signs** (`115`, not `115°`;
  `16`, not `16 cm`), because students cannot type the symbols easily.

### Herdy

- [x] Bulk import: per-subject template downloads in the two layouts, a
      passage example with several questions, and a copyable instruction for
      converting an own sheet with AI (11 Nov).
- [x] Bulk import reads both workbooks as exported: Image notes, the type in
      Subtopic, passages by title, `Answer Options (Raw)`, "C — note" keys,
      "12 April 2026" dates. The AZ one-table sheet imports all 198 rows
      (161 ready, 37 drafts, 6 passages with 10 questions each).
- [x] Question form: question on the left, options and answer on the right,
      stacked on phones (checked 18 Nov).
- [x] Maths formatting: fractions shown as one expression over the other, and
      a square root sign that runs over the whole expression under it. Friends
      found long divisions and nested roots hard to read, worst on a phone.
- [x] Marking short answers: accept the answer with or without its unit or
      sign (`115` and `115°`, `16` and `16 cm`).
- [x] Marking short answers: accept equivalent numbers (`2/10` for `1/5`,
      `1.5` for `3/2`).
- [x] Admin link back in the footer, small and faint after Privacy and Terms
      (18 Nov).
- [x] Ask Nihad for the passage idea that the call ended on ("For example, we
      choose English..."): an IELTS/SAT layout, passage on the left and the
      question on the right, which the exam page already does (18 Nov).

### Nihad

- [ ] **Azerbaijani question sheet**: fill in the difficulty column (blank on
      all 90 Azerbaijani rows) and import it as it is.
- [ ] **Pictures in the one-table sheet**: its Maths and English rows all say
      "Illustrations from the original XLSM (if present)", which no longer
      says which ones have a picture. Write `picture` in Image on the 11 that
      do (12 Apr Maths 72, 77-79, 81 and English 26; 26 Apr Maths 57, 73,
      77, 79 and English 26), or they import as ready without it.
- [ ] **Sector of the Maths and English rows** in the one-table sheet says AZ,
      but they come from the Russian-sector papers (variants A and D). Check
      which is right before importing them into the live bank.
- [ ] **Extra Maths and English questions** from the same sheet: import them
      the same way.
- [ ] **Draft English questions waiting on their passage**: re-import them
      with `passage_id`, `passage_title` and `passage_text` filled in so they
      leave draft.

## Session on 7 November 2026

Next session: **Wednesday 11 November, 5:00pm Nihad's time (Baku)**. Nihad
checks the changes below and the admin redesign then.

### Decided

- **Reading passages are kept once and linked to their questions.** A test
  shows the passage beside its questions, which come one after another in
  their passage's order, never scattered through the paper.
- **A new answer type: multiple answers** (tick every right option, right only
  when exactly those are ticked), for questions where both "as" and "because"
  fit.
- **Russian Language and Azerbaijani Language are labelled with their sector**
  ("Russian sector only" / "Azerbaijani sector only"): a Russian-sector student
  can sit Azerbaijani, but as a second language, which is another paper.
- **Maths gets an Azerbaijani translation** alongside English and Russian.
- **Nihad's workbook goes in through Bulk import as it is**: the Questions
  sheet exported as CSV, with the passage text repeated on each of its rows
  for now. Mock-exam questions from unofficial sources are Nihad's call.

### Herdy

- [x] Passages: a Passages tab in the admin dashboard, a passage choice on the
      question form, the passage beside its questions in a test (7 Nov).
- [x] Multiple-answer questions in the form, the exam, marking and results.
- [x] Numbered statements ("1) ... 2) ...") set out as a list under the
      question, so they no longer read as the options.
- [x] Sector labels on the language subjects (dashboard and builder).
- [x] Admin list: a question listed twice, where deleting one took both. The
      list now shows each question once, and flags real copies.
- [x] Azerbaijani translation fields in the question form, `_az` columns in
      the import.
- [x] Dashboard background: more detail on wide screens (contours, peaks).
- [x] Bulk import reads Nihad's workbook columns as they are, links passages,
      saves unfinished rows as drafts, and updates rather than duplicates on a
      second import.
- [x] Admin "All questions" redesigned: filters by subject, status, type and
      passage; questions grouped under their passage; cards with the right
      options marked. Figma updated.

### Nihad

- [ ] **Run `supabase/migrations/0017_passages_and_multiple_answers.sql`** in
      the Supabase SQL editor (on the live project this file only, never `run-all.sql`) before
      using passages or multiple answers. Everything else works without it.
- [ ] **Finish the workbook**: difficulties, translations, and these rows of the
      Questions sheet (header is row 1):
      - rows 45, 58, 160, 173: Excel turned the keys 1,4 / 1,5 / 2,4 / 1,4
        into 1.4 / 1.5 / 2.4 / 1.4. Type them as text.
      - rows 26, 85, 87, 95, 98, 99, 105, 122, 125, 132, 136: fill the A-E
        columns (the options are not a lettered list in "Answer Options").
      - the 22 rows with "Не опубликован в кратком ключе": a key or marking
        guide when DİM publishes it.
- [ ] **Import it**: File, Download, CSV of the Questions sheet, drop it on
      Bulk import with "Save unfinished rows as drafts" ticked. Importing it
      again later updates the same questions.
- [ ] **Test on Wednesday**: a reading test, a multiple-answer question, the
      admin list and the passages tab.

## Session on 4 November 2026

Next session: **Saturday 7 November, 5:00-5:30pm Nihad's time (Baku)**.

### Decided

- **All four subjects show on the dashboard** (Maths, English, Russian
  Language, Azerbaijani Language). The sector (Russian or Azerbaijani) is only
  chosen when building a full mock test of a sector's three subjects.
- **Azerbaijani questions go in a separate sheet for now**, not the main one.
- **Herdy designs the dashboard; Nihad redesigns the other pages** (profile,
  history, test builder), so we don't edit the same files. Nihad notes each
  change in the timeline document (with images) first, then codes it.
- Render's `WEB_ORIGIN` pointed at the wrong origin; fixed during the call.

### Nihad

- [ ] **Fill in the user-testing form** with the feedback you have now, then
      find two more testers.
- [ ] **Put every tester request in a document** and tell Herdy.
- [ ] **Update the timeline template**: mark what's done, add new items.
- [ ] **Redesign plan for the other pages** in the timeline document: the
      profile page (right half empty), history, and any page that wastes space.
- [ ] **Azerbaijani Language questions** in their own sheet, ready to import.

### Herdy

- [x] Dashboard redesign: more colour and detail than the flat dark background
      (the Figma redesign, rebuilt on 4 Nov).
- [x] Phone: one tap selects all the text on the landing page (the browser's
      tap shading, turned off in `global.css`).
- [x] Azerbaijani Language as a fourth subject; full three-subject mock with a
      Russian/Azerbaijani choice; a difficulty choice for custom tests.
- [x] A "Finish test" button reachable from any question, not just the last.
- [x] Settings and Profile merged into one page.
- [x] A colour per level (Easy green, Medium amber, Hard violet, Custom blue)
      on the pace cards, history, the exam's question line and the admin list
      (5 Nov).
- [ ] **Nihad: test these on your phone** (5-6 Nov), especially that a tap no
      longer shades the text.
- [x] A full mock's pace is for each paper: Medium is 3 x 25 questions in
      3 x 30 minutes (5 Nov).
- [x] A test the bank could not fill gets the time its questions are worth,
      not the full limit (5 Nov).
- [ ] **Run `supabase/migrations/0016_definer_function_privileges.sql`** in the
      Supabase SQL editor (this file only, never `run-all.sql` again). It only
      stops the sign-up and username trigger functions being called directly.

## Session on 30 September 2026

Next session: **Saturday 3 October, 4:30pm Nihad's time (Baku)**, 30 minutes.

### Decided

- **Which language a question is in depends on its subject.** English
  questions stay in English, because learning English is the point. Russian
  Language questions are in Russian. Maths follows the language the student
  picked for the site.
- **Written answers are marked by the AI** against each question's marking
  guide, not by keywords. Nihad will say if a paper ever marks on keywords.
- **Phone header:** the logo without the name, a light/dark button in the bar,
  and the hamburger menu dropping from the top. No bottom tab bar.
- **Questions from students** (submitted, checked by an admin, then used in
  other students' tests) are agreed as a later feature, once the problems are
  thought through: who may submit, and how to stop questions that are far too
  hard.

### Nihad

- [ ] **Run `supabase/run-all.sql`** in the Supabase SQL editor (now 0001-0015),
      then **`supabase/seeds/all-questions.sql`**. For a new project only: on the
      live one never run `run-all.sql` again, only the numbered files it has not
      had yet (see the README).
      Don't run the old `maths-questions.sql` again: it would undo the new load.
- [ ] **Check the questions** using
      [supabase/seeds/REVIEW.md](../supabase/seeds/REVIEW.md). It lists every
      draft and what it is waiting for:
      - the reading passages (Komodo, Bigfoot, «Приезд бабушки», Swarovski, and
        the two 26 April texts)
      - options for the multi-select questions, Q12 and Q25
      - answer-key problems in 12 April Russian Q31 and Q33
      - 26 April maths Q81: 5/24 or 5/23
      - the machine translations of the Russian Language questions and of the
        26 April maths
- [ ] **Test friends with two accounts**, following
      [testing-friends.md](testing-friends.md).
- [ ] **Keep going on the design**, starting from the new phone dashboard. The
      tile colours and icons are in `apps/web/src/styles/dashboard.css`.
- [ ] **Use the app as a student, end to end**: sign up, build a test, sit it,
      read the results. Note which pages could be merged, reordered or dropped
      to save clicks.

### Herdy

- [x] Every question from both April papers in one SQL file
      (`supabase/seeds/all-questions.sql`, generated by
      `scripts/seed-from-sheet.py`). Questions with pictures are left out for now.
- [x] Maths in the student's language: translations in the question bank, the
      admin form and the bulk import (migration 0010).
- [x] Drag and drop a `.csv` or `.tsv` onto the admin page's bulk import.
- [x] Friends: add by email or username, requests, comparing progress.
- [x] Profile page checked field by field, plus editable usernames (migration
      0012).
- [x] Phone header and an icon-tile dashboard, as a first version for Nihad to
      build on.
- [x] Written answers marked by the AI (migration 0009). This needs
      `GEMINI_API_KEY` in `.env`; without it, written questions are never served.
- [ ] **Pictures for questions.** 11 questions across the two papers are held
      back for their diagrams. Upload them through the admin form or a seed
      that uses Storage. Use Storage rather than data URLs, because the AI
      marker needs a real URL.
- [ ] Put `SUPABASE_SECRET_KEY` in `.env`. Until it is there, the API runs
      in memory, and profiles and friends answer "unavailable".
- [ ] For changing an email address (README, "Changing the email address"):
      keep **Secure email change** on, set up a custom SMTP server so mail
      reaches students and not only the project's own team, and raise the
      minimum password length to 8.

## Earlier: session on 18 August 2026

The target for the session after it was to walk through the admin dashboard
together and put a couple of real questions into it.

### Nihad

- [x] **Two logo files.** Delivered on 9 September: the icon on its own, the
      icon with "Exampeak" beside it, and the icon with the name underneath.
      All three are in the app.
- [ ] **The logo as vector files, if they exist.** The artwork arrived as
      images, so the versions in the app are traced from them by hand. They are
      close but not exact - the channels on the right face and the curl at the
      summit are eyeballed. If the designer has the original `.svg` or `.ai`,
      dropping it in is a straight swap of
      `apps/web/public/logo-mark.svg` and `logo-wordmark.svg`, plus the paths in
      `apps/web/src/lib/brand.tsx`, which is where the app draws it inline.
- [ ] **The wordmark's typeface.** The name is set in the app's own font rather
      than whatever the artwork uses. Worth naming it so the two match.
- [ ] **Past-paper questions in a spreadsheet.** The more the better, but even
      five is enough to test with. Mostly text-only questions; one question with
      a picture is plenty for now to check that path works. Column format is in
      [question-format.md](question-format.md) - matching it means the whole
      sheet can be imported in one paste instead of retyped.
- [ ] **Decide the extra columns.** Paper year is in there already. Add school,
      country or anything else worth recording, or say it is not needed.
- [ ] **Confirm the real topic names** for Maths, English and Russian off the
      actual papers. The app does not need a code change for these - any topic
      typed into the admin form appears in the student's topic list right away.
- [ ] **Design references.** Screenshots of exam or study apps whose look you
      want, collected in the Google Doc.

### Herdy

- [x] Admin dashboard: password sign-in, add / edit / delete questions, form
      laid out like a survey form.
- [x] Bulk import so a Google Sheets export can be pasted in rather than typed
      one question at a time.
- [x] Question bank in the database, with the admin dashboard writing into it
      rather than anyone editing Supabase by hand.
- [x] Difficulty presets versus custom, as agreed: easy/medium/hard each set the
      question count and timer, custom lets the student pick both, plus a no-timer
      option.
- [x] Exam-style flow: sit the whole test, then see score, mistakes, explanations
      and statistics at the end. No feedback between questions.
- [x] Test history with a best-result comparison.
- [ ] Connect the real Supabase project. The URL and anon key came through on
      Crimson chat; the API also needs the service role key. Until that is in
      `.env`, everything runs in memory and is lost on restart.
- [ ] Run `supabase/migrations/0001_initial_schema.sql` in the Supabase SQL
      editor.
- [ ] Run `supabase/migrations/0007_profiles_and_google.sql` too (on a new
      project the whole of `supabase/run-all.sql`, once). The profile page needs it for photos, and it
      stops Google sign-ins from overwriting a name a student has changed.
- [ ] Switch on Google sign-in: an OAuth client in Google Cloud, pasted into
      Supabase, plus the redirect URLs and "Allow manual linking". Steps are in
      the README under "Signing in with Google". The button already explains
      itself until this is done.
- [ ] Walk Nihad through the code flow in the next session.

## Agreed for later

- **Friends**: built (add by email or username, accept or decline, compare
  progress). Waiting on Nihad to try it by hand with two accounts, using
  [testing-friends.md](testing-friends.md).
- **Community questions**: users posting their own questions, possibly unlocked
  as a reward for scoring full marks. Agreed as an extension once the core app is
  tested.
- **Student accounts**: registration and login through Supabase Auth. Right now
  the browser generates a local key so history works without sign-in.
- **exampeak.app**: available at about $8/year. Agreed to buy once the project is
  80-90% done.
- **Settings**: light/dark mode is built and in the header. Changing name and
  password comes with real accounts.

## Open questions

- Do the difficulty presets feel right? Easy is 10 questions in 15 minutes,
  medium 25 in 30, hard 50 in 50. All three are one line each in
  `packages/shared/src/index.ts` if they need changing.
- Short answers are marked ignoring capitals and extra spaces, but nothing more
  clever than that. Worth deciding whether near-misses and spelling should count,
  especially for Russian and English.
