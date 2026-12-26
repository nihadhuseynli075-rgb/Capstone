# ExamPeak

Grade 9 mock test practice. Students build a test from real past-paper
questions, sit it start to finish, and get their score, their mistakes and the
reason behind every one of them at the end.

The name is the book and the mountain: **Exam** and **Peak**.

## Running it

```bash
npm install
npm run dev
```

That starts the API on <http://localhost:4000> and the web app on
<http://localhost:5173>.

The app runs with no configuration at all. Without Supabase credentials it keeps
questions and results in the API's memory, which is fine for trying things out
but is lost the moment the API restarts. The API says so at startup and the admin
dashboard shows a banner, so this is never a silent surprise.

## Connecting Supabase

1. Copy `.env.example` to `.env` at the repository root.
2. From the Supabase dashboard, **Project settings → API keys**, copy the
   project URL into `SUPABASE_URL` and the **publishable** key into
   `SUPABASE_PUBLISHABLE_KEY`. The browser uses these two for sign-in, under
   these same names (`apps/web/vite.config.ts` passes them on). The publishable
   key is safe to ship; row level security decides what it can reach, and the
   question bank has no policy for it at all.
3. Copy the **secret** key into `SUPABASE_SECRET_KEY`. Only the API reads it;
   it is what lets the API reach the question bank, profiles and accounts. An
   older `SUPABASE_SERVICE_ROLE_KEY` line still works.
4. Set `ADMIN_PASSWORD` to something other than the default. Leaving it blank
   in development means the built-in default; in production it means the admin
   dashboard stays shut, because that default is written in the repository for
   anyone to read.
5. In the Supabase dashboard open **SQL Editor → New query**. What goes in it
   depends on the project:
   - **A new project with nothing on it:** paste
     [`supabase/run-all.sql`](supabase/run-all.sql) and run it once. The script
     applies every migration from `0001` on, in order.
   - **A project that already has students on it (the live one): do not run
     `run-all.sql` again.** Running it repeats the username rewrite in `0013` on
     real accounts, and it runs `0019`, which starts the age check, whether or
     not the API that knows about it is deployed yet. Run only the numbered
     files in `supabase/migrations/` that the project has not had yet, one file
     for each run, in order.

   (Usernames are `0012`, which makes a
   username for every student who already has an account. `0013` leaves
   friendships to the API alone, so no student can write one directly, and
   replaces any username that was copied from an email address. `0014` keeps
   a test's answers out of the students' reach in the database until the test
   has been handed in, and closes the `leaderboard` view, which lists every
   student and which no page uses yet, to students. `0015` gives the
   `question-images` bucket the limits the API already holds a question
   picture to: 2 MB, and PNG, JPG or WebP only. `0016` stops anyone calling the
   three sign-up and username trigger functions directly. `0018` makes the
   `avatars` bucket private: the API shows each profile photo through a link
   that stops working after an hour. `0019` starts the age check: accounts
   made from the moment it runs give their year of birth, and accounts made
   before it are left as they are. Deploy the API before running either.
   `0020` adds tests that students make themselves and the reported
   questions the admin dashboard lists. `0021` lets a timed custom test be
   paused. `0022` stops anyone listing the pictures in the `question-images`
   bucket, keeps the number of questions of each student-made test ready for
   lists, and adds the function `complete_attempt`, which saves a handed-in
   test and all its answers in one step, so a database that stops in between
   cannot leave a result half saved. The API works without it too: it then
   saves in several steps, and looks for the function again every five
   minutes. `0023` lets an admin who takes a student-made test off the public
   list keep it off until they allow it again, and tell its maker; it may be
   run before or after the API is deployed. `0024` corrects thirteen questions
   of the April 2026 papers that speak of a text the site does not show, only
   where nobody has corrected them by hand; it may be run at any time too.) On
   a project that has `0001`-`0017` already, these seven on their
   own are enough, in this order and one file at a time:
   [`0019_age_checks.sql`](supabase/migrations/0019_age_checks.sql) first, on
   its own, once the API and the web app from the same commit are deployed;
   then
   [`0018_private_avatars.sql`](supabase/migrations/0018_private_avatars.sql),
   [`0020_student_tests_and_reports.sql`](supabase/migrations/0020_student_tests_and_reports.sql),
   [`0021_pause_custom_tests.sql`](supabase/migrations/0021_pause_custom_tests.sql),
   [`0022_private_picture_list_and_test_counts.sql`](supabase/migrations/0022_private_picture_list_and_test_counts.sql),
   [`0023_tests_taken_off_the_list.sql`](supabase/migrations/0023_tests_taken_off_the_list.sql)
   and
   [`0024_questions_without_a_text.sql`](supabase/migrations/0024_questions_without_a_text.sql).
6. Under **Authentication → Providers**, make sure Email is enabled. Google is
   optional and has its own steps, below.
7. Restart the API. `GET /health` should now report `"storageMode": "supabase"`.

The secret key bypasses row level security, so it stays on the server.
Nothing in `apps/web` ever reads it, which is why every database call goes
through the API.

## Signing in with Google

The **Continue with Google** button on the sign-in and sign-up pages works as
soon as Google is switched on in Supabase; there is no code or key to add to
this repository. Until then the button says Google is not switched on yet,
rather than sending anyone to an error page.

1. In the [Google Cloud console](https://console.cloud.google.com/), set up the
   OAuth consent screen (app name "Exampeak", a support email, audience
   External), then create an **OAuth client ID** of type **Web application**.
2. Under **Authorized redirect URIs**, add the callback URL that Supabase shows
   on its Google provider panel. It looks like
   `https://<project-ref>.supabase.co/auth/v1/callback`.
3. In Supabase, **Authentication → Sign In / Providers → Google**: switch it on
   and paste in the client ID and client secret from step 1.
4. In Supabase, **Authentication → URL Configuration**: set **Site URL** to where
   the site is served (`http://localhost:5173` while developing), and add the
   deployed address and `http://localhost:*/**` to **Redirect URLs**. The
   wildcard port matters: Vite quietly moves to 5174 when 5173 is busy, and a
   redirect address that is not on this list is ignored in favour of the Site
   URL, which sends the sign-in back to whatever is running there instead.
5. For the **Connect Google** button on the profile page, which adds Google to
   an account made with an email and password, also switch on **Allow manual
   linking** under **Authentication → Sign In / Providers**. Without it the
   profile page says connecting is not switched on; signing in with Google
   still works.
6. Leave **Confirm email** on, under **Authentication → Sign In / Providers →
   Email**. See the warning below.

Someone who signs in with Google using the same address as an existing email
account is signed into that account, not given a second one: Google addresses
are verified, so Supabase links the two by itself.

**That is also why email confirmation has to stay on.** Supabase only protects
this joining-up while the existing account is unconfirmed, by throwing away its
password first. With confirmation off, every sign-up counts as confirmed
straight away, so somebody could register a classmate's Gmail address with a
password of their own, wait for that classmate to press **Continue with
Google**, and still be holding a password to the account they land in.

Google returns a one-time code rather than the session itself, because the app
asks for the `pkce` flow (`apps/web/src/lib/supabaseClient.ts`). The code is
worth nothing without the matching secret this browser kept, and it is taken
out of the address as soon as it has been used, so no token is left in the
address bar or in the browser's history for the next person on a shared
computer. Failures still come back in the fragment, and the app's own routes
live in the fragment too, so Google always returns to the site's bare address
and the app sends the student on to their profile from there (see
`apps/web/src/features/auth/oauthRedirect.ts`).

## Profiles

Signed-in students have a profile at `/#/profile`, and signing in with Google
lands there. It shows their photo, name, username, email and when they joined,
and lets them:

- upload, replace or remove a profile photo (cropped to a square and shrunk in
  the browser before it is sent, which also strips the camera's location data);
- change their name;
- change their username (see below);
- change their email address (see below);
- set or change their password;
- connect or disconnect Google;
- delete their account, which also deletes their photo and every test they
  have taken, after typing their email address to confirm.

The name and photo live in the `profiles` table and only the API writes them.
The copy on the Supabase account is not used, because every Google sign-in
overwrites it with Google's name and photo. Changing the name, the photo and
deleting the account all need the API connected to Supabase with the service
role key; without it the profile page says so and leaves the rest working.
The email, the password and Google go straight to Supabase from the browser.

Every message on the page, errors included, is shown in the site language.

### Usernames

Every student has a username, shown as `@nihad`, which is how friends find
them without knowing an email address. It is made at sign-up from their name
(or, when that has no Latin letters in it, the start of their email), with a
number added if somebody has it: `nihad`, `nihad2`. They can change it on the
profile page, with a hint under the box that says whether the name is free as
they type.

- 3 to 20 characters from `a-z`, `0-9`, `_` and `.`, starting with a letter,
  stored lowercase. `Nihad` and `nihad` are the same name, and typing a leading
  `@` or accents (`Hüseyn`, `İlkin`) is forgiven.
- A short list of names nobody can take (`admin`, `exampeak`, `support`...),
  also with dots and underscores ignored, so `ad.min` is no way round it. The
  list is `reservedUsernames` in `packages/shared/src/usernames.ts`, repeated
  in `0012_usernames.sql`.
- The rules live in one place, `packages/shared/src/usernames.ts`, which the
  form and the API both use; the database repeats them as a check constraint.
- "Is it free?" is only a hint. The save is what decides, by catching the
  unique index's refusal, so two students saving the same name at once get one
  winner and one clear "That username is taken."

The API's `GET /api/profile/username-available?username=...` answers the form's
hint, and `findProfileByUsername` in `apps/api/src/repositories/profileRepository.ts`
is what the friends feature looks students up by. It returns the whole profile,
email included, so whatever shows the result to another student has to cut it
down first: to name, username and photo at most, and to the username alone for
somebody who has not accepted their request yet.

Run `supabase/migrations/0012_usernames.sql` (it is part of `run-all.sql`)
before this version of the API: the profile page reports the missing column,
and the file to run, until it has been.

### Changing the email address

Supabase does not swap an address the moment it is asked to. It emails a link
to the new one, and the address only changes once that link is opened. The
profile page says exactly that, keeps showing the old address as the one to
sign in with, and notices the change when the student comes back to the tab.
The profile's own copy of the email follows the account through the trigger in
`0007_profiles_and_google.sql`.

A few things in the Supabase dashboard decide how this behaves:

- **Redirect URLs** (Authentication → URL Configuration): the link comes back
  to the site's address, so it has to be listed there. The Google steps above
  already cover it.
- **Secure email change** (Authentication → Sign In / Providers → Email, on by
  default): Supabase also sends a link to the *old* address and wants both
  opened. Leave it on: it stops somebody on a borrowed, signed-in computer
  from quietly moving the account to their own address. The page tells the
  student a second link may arrive.
- **Sending email at all**: Supabase's built-in sender is for trying things
  out. It is heavily rate-limited and, unless a custom SMTP server is set up
  (Authentication → Emails → SMTP Settings), it only delivers to people in
  your Supabase organisation. Sign-up confirmation needs the same thing, so
  set it up before real students use either.
- **Minimum password length** (same Email panel): Supabase's default is 6,
  while the form asks for 8 with a letter and a number. The form is the only
  place that rule is enforced, so raise the setting to 8 to make Supabase agree.

An account that only ever signed in with Google is not offered the change: its
address is Google's, and an address with no password behind it would leave
Supabase counting an email way in that nobody can use, which in turn lets
Google be disconnected and locks the student out. Setting a password first
turns the panel on.

### A forgotten password

"Forgot password?" on the sign-in page leads to `#/reset-password`, which asks
for the email address and has Supabase send a reset link. The page says the
same thing whether or not the address has an account. The link signs the
student in and comes back to `#/reset-password` to choose the new password.
It has to be opened in the browser that asked for it, and the page says so.

It uses the same dashboard settings as changing the email: the **Redirect
URLs** above (`http://localhost:*/**` covers the reset page; list the deployed
address with `/**` too) and a real SMTP sender. A redirect address that is not
listed sends the link to the Site URL instead. The app still takes the student
to the reset page from there, because Supabase reports the sign-in as a
password recovery.

## Locked accounts

Once `0019_age_checks.sql` has run, a new account gives the year it was born
before it can do anything. One too young for an account is deleted at that
step, unless it already holds tests, friends or a photo. The API then keeps it
locked instead: it can still sign in, but the API uses nothing of it and it is
left out of friends lists. The API log says
`[api] Account <id> was refused at the year-of-birth step but holds tests, friends or photos, ...`.
That should not happen, but the privacy page promises a locked account stays
locked until someone has looked at it. Looking at them is Herdy's and Nihad's
job.

To list them, run this in the Supabase SQL editor:

```sql
select d.account_id, u.email, d.birth_year, d.decided_at
from age_decisions d
join auth.users u on u.id = d.account_id
where d.outcome = 'refused';
```

Every row is a locked account. A refused account that was deleted takes its
row with it. For each one, either:

- **Delete it.** Go to **Authentication → Users**, find the account and choose
  **Delete user**. Its profile, its tests, its friendships and its row above
  go with it. A profile photo stays in **Storage → avatars**, in the folder
  named after the account id; delete that folder too.
- **Keep it.** Leave it as it is. It stays locked, and nothing in it is shown
  to anyone.

## The two sides of the app

**Students** (`/`) pick a subject, topics, and either a difficulty or their own
length and timer, then sit the test. Nothing is revealed until they submit.

**Admins** (`/#/admin`) sign in with a shared password and manage the question
bank: add questions one at a time through a form, or paste a whole spreadsheet
export at once. See [docs/question-format.md](docs/question-format.md) for the
column format.

## Written answers, marked by AI

Open-ended questions (a picture story, "explain this in your own words") are
marked by ChatGPT, or by Gemini (gemini-3.8-flash) when only its key is set, acting as a strict Grade 9 teacher: it marks only against the
question's marking guide, which lives in the question's answer field, and gives
the student two to four sentences of feedback in the question's language. The
prompt and the call are in `apps/api/src/services/writtenMarking.ts`.

It needs `OPENAI_API_KEY` or `GEMINI_API_KEY` in `.env`. Without it, written questions are never
put in a test, so no one sits a question that cannot be marked. If the marker
cannot be reached when a paper is handed in, that answer is left out of the
score rather than counted wrong. A paper where nothing at all could be marked
is kept but shows as "not scored": it is left out of best results, the climb
chart, comparisons and friends' figures rather than counted as 0%.

Marking is paid per answer and needs no account, so it is limited: 30 written
answers an hour per student, 300 per address (see Hosting), and
`AI_DAILY_MARKING` a day (1000 unless set) for everyone together. The counts are
kept in memory, so they start again when the API restarts. Answers over
a limit are left unmarked, the same way as when the marker is down; the paper is
still accepted, and past the day's total the results page says so. Two other things use the same AI, described next.

## AI: explaining a mistake and writing questions

Two more things use the AI: ChatGPT when `OPENAI_API_KEY` is set (and
`OPENAI_MODEL` to name the model), otherwise Gemini (gemini-3.8-flash) when only
`GEMINI_API_KEY` is (`services/aiClient.ts`). Neither is offered without a key.
The admin dashboard's AI banner has a **Check it works** button that marks a
made-up answer with the live key, to see that the service accepts it.

- **Explain with AI.** Under a mistake on a test that has been handed in, a
  student can ask the AI to explain it and then ask follow-up questions, up to
  five replies for one question. It is sent the question, its answer key, the
  student's answer and what they type, never a name, email, account or guest
  key (OpenAI is also asked not to store it). What the student typed, and each
  reply before it is shown, is checked for harmful content first: by OpenAI's
  moderation, or with Gemini by asking the model and by its own safety filter. The API
  keeps the exchange and counts the replies itself (`services/explainExchanges.ts`),
  and limits how often it is asked: 30 an hour for a student, 150 an hour for an
  address, and `AI_DAILY_EXPLANATIONS` a day (300 unless set) for everyone. A
  student can also have only `AI_STUDENT_DAILY_EXPLANATIONS` different questions
  explained a day (1 unless set; follow-ups on those are free). These are counted
  in memory, so they start again when the API restarts. A student is told which
  it is when no explanation comes: the AI is off, its usage limit is reached, the
  day's own allowance is used, or something failed.
- **Write with AI**, a tab of the admin dashboard, has the AI write draft
  questions. They are saved as drafts, which no test serves until an admin opens
  and saves them.

## Testing

```bash
npm run typecheck
npm run build
```

Marking, spreadsheet import and the maths in AI explanations have unit tests of
their own, which need nothing running (the API's, then the web app's):

```bash
npm test
```

With the API running on its own, without a database (it stops before writing
anything when `/health` says `supabase`, because its made-up questions would stay
in the question bank), the end-to-end check walks the full flow — admin sign-in,
question CRUD, spreadsheet import, generating a test, marking it, history and
the personal-best comparison:

```bash
npm run smoke
```

The Supabase code paths - accounts, moving guest history, two submissions of
one paper at once, recovering from a write that fails halfway, profiles
(photos, renaming, usernames, changing the email and password, deleting an
account and everything in it) and friends (requests both ways, the edge
cases, comparing progress) - only run with
Supabase connected. This starts a local stand-in for Supabase's REST, auth and
storage APIs, points a fresh API at it, and checks them, with no project needed:

```bash
npm run smoke:supabase
```

The stand-in is not Supabase: row level security and the migration SQL are
only proven against a real project. It has no database functions either, so a
paper is handed in there as on a project without `0022`, in several steps. It
does play Google, though, so the whole Google sign-in can be tried in a browser
without a Google project; the comment at the top of [`scripts/supabase-standin.mjs`](scripts/supabase-standin.mjs)
says how.

## Layout

```text
apps/
  web/                React app: student flow and admin dashboard
    public/           Logo and favicon
    src/
      app/            Shell and the hash router
      components/     Question entry form
      features/       Accounts: sign-in (email and Google) and the profile page
      pages/          One file per screen
      services/       API clients
  api/                Express API
    src/
      routes/         HTTP endpoints
      services/       Generation, marking, spreadsheet import, profile photos
      repositories/   Supabase reads and writes, with in-memory fallback
      modules/admin/  Admin sign-in
packages/
  shared/             Types and rules both sides agree on
supabase/
  migrations/         Database schema
docs/                 Product notes, action list, spreadsheet format
scripts/              End-to-end smoke test
```

## Hosting

Starting a test (600 per address in ten minutes), AI marking of written answers
(300 answers per address in an hour, besides 30 per student), sending friend
requests (300 per address in an hour, besides 30 per account, since each one
looks somebody up) and admin sign-in are limited per address. Most hosts put one or more
proxies in front of the API, and then every request looks like it comes from a proxy
until `TRUST_PROXY` says how many there are. Leave it at `0` locally.

Do not guess the number:

1. Set `LOG_PROXY_CHAIN=1` in the API's settings on the host.
2. Open `/health?proxy=<word>` on the API's address once yourself, with a word of
   your own (letters and digits, at most 20) and without a VPN.
3. Read the line with your word in the host's log. The first address in it is your own.
4. Set `TRUST_PROXY` to exactly the number in that line.
5. Remove `LOG_PROXY_CHAIN` again.

Too low, and the API still counts a proxy instead of the visitor, so everybody shares
one allowance and anyone can lock the admin out. Too high, and a visitor can make up an
address of their own for every request, so no limit holds for them. At most five lines
are written per start.

Tests that were started and never handed in are deleted after 30 days, once a day.
`UNFINISHED_TEST_DAYS` changes that: `0` never deletes them, and `1` to `15` is refused
at the start, because browsers keep a late test for 14 days and hand it in then. The site
tells students "after 30 days" (`exam.resumeDeleted` in `apps/web/src/lib/i18n.tsx`, in
three languages), so change that sentence with the setting.

## Where things stand

Built and working:

- Question bank with an admin dashboard writing into it
- Spreadsheet import with per-row error reporting
- Difficulty presets and a custom mode, including an untimed option
- Exam-style test flow: everything revealed only at the end
- Automatic marking, explanations, per-topic breakdown
- Test history and a best-result comparison that accounts for difficulty
- Student accounts: registration and sign-in, with email or with Google
- A profile page: photo, name, password, connecting Google, and deleting the
  account with everything in it
- Guest history is moved onto the account the first time someone signs in, once
  they have said that the tests are theirs
- Friends: ask by email or username, accept or decline, and see each friend's
  test figures beside your own. Checklist for trying it by hand:
  [docs/testing-friends.md](docs/testing-friends.md)
- Site language in English, Russian and Azerbaijani
- Light and dark mode
- Explain with AI under a mistake, and draft questions written by ChatGPT in the
  admin dashboard (with `OPENAI_API_KEY`)

Not built yet:

- The community question board.

See [docs/todo.md](docs/todo.md) for what is next and who is doing it.
