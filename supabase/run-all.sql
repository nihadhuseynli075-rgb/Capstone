-- Exampeak: the whole schema, in one run.
--
-- For a new project with nothing on it, paste this into the Supabase SQL editor
-- (Dashboard -> SQL Editor -> New query) and run it once. It is migrations 0001
-- to 0024 concatenated in order, with nothing else added, so it stays the same
-- thing the numbered files say.
--
-- Not for a project that already has students on it: see the next section.
--
-- ---------------------------------------------------------------------------
-- Running it again, and on a project that has students on it
-- ---------------------------------------------------------------------------
-- Every migration here is written to be run twice without complaining:
-- tables are `create table if not exists`, functions and views are `create or
-- replace`, every policy is dropped before it is created, constraints are
-- added inside a guard that checks pg_constraint first, and the backfills only
-- touch rows that are still null. (0012 hands every profile a username one
-- at a time, oldest account first, and only to those that have none.)
--
-- That makes running the lot harmless on a project still being set up, but it
-- is not a no-op on one with students on it: 0013's username rewrite runs
-- again on their accounts, and running 0019, here or on its own, is what
-- starts the age check for new accounts (see its header), which has to wait
-- until the API that knows about it is deployed. So do not run this file on
-- such a project. If 0001-0017 are in, run 0019_age_checks.sql first, on its
-- own, and then 0018_private_avatars.sql, 0020_student_tests_and_reports.sql,
-- 0021_pause_custom_tests.sql, 0022_private_picture_list_and_test_counts.sql,
-- 0023_tests_taken_off_the_list.sql and 0024_questions_without_a_text.sql, one
-- file for each run.
--
-- The whole thing is one transaction. If any statement fails, nothing is
-- applied and the database is left exactly as it was, rather than half
-- migrated with no record of where it stopped.
--
-- One thing this file cannot do for you: the commented-out drop block at the
-- top of 0001 stays commented out. Read it before you uncomment it -- it is
-- there for clearing out a project that has nothing real in it yet, and it
-- deletes every question and every result.

begin;

-- ---------------------------------------------------------------------------
-- 0001_initial_schema.sql
-- ---------------------------------------------------------------------------

-- ExamPeak initial schema.
--
-- Run this once in the Supabase SQL editor (Dashboard -> SQL Editor -> New query).
--
-- If you already ran the earlier starter schema against this project, uncomment
-- this block first to clear it out. It drops data, so only use it on a project
-- that has nothing real in it yet.
--
-- drop table if exists student_answers cascade;
-- drop table if exists test_questions cascade;
-- drop table if exists attempt_questions cascade;
-- drop table if exists test_attempts cascade;
-- drop table if exists questions cascade;
-- drop table if exists profiles cascade;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
-- Student accounts. Not used yet: sign-in is still a local placeholder until we
-- wire up Supabase Auth, but the table is here so attempts can point at it.

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  grade_level int not null default 9,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Question bank
-- ---------------------------------------------------------------------------
-- The library the admin dashboard writes into, and the pool that generated
-- mock tests are drawn from.
--
-- correct_answer stores the answer text rather than the letter. The importer
-- resolves "A"/"B"/"C"/"D" from a spreadsheet into the matching option text on
-- the way in, so marking is a single comparison everywhere downstream.

create table if not exists questions (
  id uuid primary key default gen_random_uuid(),
  subject_id text not null,
  topic_id text not null,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  type text not null check (type in ('multiple-choice', 'short-answer')),
  prompt text not null,
  options jsonb not null default '[]'::jsonb,
  correct_answer text not null,
  explanation text not null default '',
  image_url text,
  paper_year int,
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The generator filters on subject + topic + difficulty on every test creation.
create index if not exists questions_lookup_idx
  on questions (subject_id, topic_id, difficulty);

create index if not exists questions_subject_idx on questions (subject_id);

create or replace function set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists questions_set_updated_at on questions;
create trigger questions_set_updated_at
  before update on questions
  for each row
  execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Attempts
-- ---------------------------------------------------------------------------
-- One row per test a student sits.
--
-- student_id is the eventual Supabase Auth link. student_key is the temporary
-- browser-generated id used before auth exists, so history works today and can
-- be migrated across later.

create table if not exists test_attempts (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references profiles(id) on delete cascade,
  student_key text not null,
  subject_id text not null,
  topic_ids text[] not null default '{}',
  difficulty_mode text not null check (difficulty_mode in ('easy', 'medium', 'hard', 'custom')),
  question_count int not null,
  time_limit_minutes int,
  score int,
  total_questions int,
  percentage numeric,
  time_taken_seconds int,
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);

create index if not exists attempts_student_idx
  on test_attempts (student_key, submitted_at desc);

-- ---------------------------------------------------------------------------
-- Attempt questions
-- ---------------------------------------------------------------------------
-- The questions as they were served for one attempt, plus the answer given.
--
-- Prompt, options, answer and explanation are deliberately copied rather than
-- only referenced. If an admin later edits or deletes a question, past results
-- and their review screens stay exactly as the student saw them.

create table if not exists attempt_questions (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references test_attempts(id) on delete cascade,
  question_id uuid references questions(id) on delete set null,
  position int not null,
  subject_id text not null,
  topic_id text not null,
  difficulty text not null,
  type text not null,
  prompt text not null,
  options jsonb not null default '[]'::jsonb,
  correct_answer text not null,
  explanation text not null default '',
  image_url text,
  student_answer text,
  is_correct boolean,
  created_at timestamptz not null default now()
);

create index if not exists attempt_questions_attempt_idx
  on attempt_questions (attempt_id, position);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
-- The API talks to Postgres with the service role key, which bypasses RLS, so
-- these policies govern anything connecting with the public anon key instead.
--
-- Deliberately: the question bank has no anon policy at all. Students must not
-- be able to read the answer column straight out of the database, so the only
-- route to questions is through the API, which strips answers before sending.

alter table profiles enable row level security;
alter table questions enable row level security;
alter table test_attempts enable row level security;
alter table attempt_questions enable row level security;

drop policy if exists "own profile readable" on profiles;
create policy "own profile readable" on profiles
  for select using (auth.uid() = id);

drop policy if exists "own profile writable" on profiles;
create policy "own profile writable" on profiles
  for update using (auth.uid() = id);

drop policy if exists "own attempts readable" on test_attempts;
create policy "own attempts readable" on test_attempts
  for select using (auth.uid() = student_id);

drop policy if exists "own attempt questions readable" on attempt_questions;
create policy "own attempt questions readable" on attempt_questions
  for select using (
    exists (
      select 1 from test_attempts
      where test_attempts.id = attempt_questions.attempt_id
        and test_attempts.student_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- Storage for question images
-- ---------------------------------------------------------------------------
-- Maths questions carry diagrams. The admin dashboard uploads them here and
-- stores the resulting public URL on the question row.

insert into storage.buckets (id, name, public)
values ('question-images', 'question-images', true)
on conflict (id) do nothing;

drop policy if exists "question images publicly readable" on storage.objects;
create policy "question images publicly readable" on storage.objects
  for select using (bucket_id = 'question-images');


-- ---------------------------------------------------------------------------
-- 0002_auth_profiles.sql
-- ---------------------------------------------------------------------------

-- Exampeak: student accounts.
--
-- Run this in the Supabase SQL editor after 0001_initial_schema.sql.
--
-- 0001 already created the `profiles` table and pointed `test_attempts` at it.
-- This migration makes it actually fill up: a row appears in `profiles` the
-- moment somebody signs up, rather than the app having to remember to create
-- one and getting it wrong when a sign-up half fails.

-- ---------------------------------------------------------------------------
-- Fill profiles on sign-up
-- ---------------------------------------------------------------------------
-- The display name is submitted as user metadata by the register form, so it
-- arrives on the auth row and is copied here. Security definer is required:
-- the trigger runs as the signing-up user, who has no rights on `profiles`.

create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    new.email
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function handle_new_user();

-- ---------------------------------------------------------------------------
-- Keep the profile in step with the account
-- ---------------------------------------------------------------------------
-- Changing your name in settings writes to auth user metadata, so mirror it
-- back here. Without this, `profiles.full_name` would be whatever the name was
-- on the day the account was made, which is exactly the sort of quiet drift the
-- friends list would later surface.

create or replace function handle_user_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles
  set
    full_name = coalesce(new.raw_user_meta_data ->> 'full_name', full_name),
    email = new.email
  where id = new.id;

  return new;
end;
$$;

drop trigger if exists on_auth_user_updated on auth.users;
create trigger on_auth_user_updated
  after update on auth.users
  for each row
  execute function handle_user_update();

-- ---------------------------------------------------------------------------
-- Backfill
-- ---------------------------------------------------------------------------
-- Anyone who signed up between 0001 and this migration has no profile row.

insert into public.profiles (id, full_name, email)
select
  users.id,
  coalesce(users.raw_user_meta_data ->> 'full_name', split_part(users.email, '@', 1)),
  users.email
from auth.users
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Attempts and the account
-- ---------------------------------------------------------------------------
-- Attempts carry both `student_key` (the browser-generated guest id) and a
-- nullable `student_id`. Once a student signs in, `student_key` holds their
-- auth user id, so this index is what makes history lookups by account fast.
--
-- The guest key stays the primary lookup on purpose: it is the one identifier
-- that exists whether or not somebody has signed in, so the API does not need
-- two code paths for reading history.

create index if not exists attempts_student_key_idx
  on test_attempts (student_key);

-- Let a signed-in student read their own attempts directly, for anything that
-- later wants to query without going through the API. The API itself uses the
-- service role key and bypasses this.
drop policy if exists "own attempts readable by key" on test_attempts;
create policy "own attempts readable by key" on test_attempts
  for select using (auth.uid()::text = student_key);

drop policy if exists "own attempt questions readable by key" on attempt_questions;
create policy "own attempt questions readable by key" on attempt_questions
  for select using (
    exists (
      select 1 from test_attempts
      where test_attempts.id = attempt_questions.attempt_id
        and test_attempts.student_key = auth.uid()::text
    )
  );


-- ---------------------------------------------------------------------------
-- 0003_attempt_links.sql
-- ---------------------------------------------------------------------------

-- Exampeak: link attempts to accounts properly, and index the question link.
--
-- Run this in the Supabase SQL editor after 0002_auth_profiles.sql.
--
-- Two things 0001 set up but never finished.

-- ---------------------------------------------------------------------------
-- 1. test_attempts.student_id was always null
-- ---------------------------------------------------------------------------
-- 0001 created the column, pointed it at profiles, and wrote an RLS policy
-- against it. The API only ever inserted `student_key`, so `student_id` stayed
-- null on every row and this policy from 0001 could never match a single one:
--
--   create policy "own attempts readable" on test_attempts
--     for select using (auth.uid() = student_id);
--
-- Nothing broke, because the API connects with the service role key and skips
-- RLS entirely. But anything reading with the anon key would have quietly got
-- no rows back, and an account deletion would have left its attempts behind
-- rather than cascading.
--
-- The API now sets `student_id` whenever the student is signed in. This fills
-- it in for everything recorded before that change.
--
-- `student_key` holds an auth user id once somebody signs in and a browser
-- generated guest id before that, so the match is on the text of the key rather
-- than a cast: guest keys are not account ids, and some older keys are not even
-- uuids.

update test_attempts
set student_id = account.id
from (select id, id::text as key from profiles) as account
where test_attempts.student_id is null
  and test_attempts.student_key = account.key;

-- Used by the "own attempts readable" policy above, and by any later query that
-- goes account-first rather than key-first.
create index if not exists attempts_student_id_idx
  on test_attempts (student_id);

-- ---------------------------------------------------------------------------
-- 2. The question link had no index
-- ---------------------------------------------------------------------------
-- attempt_questions.question_id is a foreign key with `on delete set null`, so
-- deleting one question from the bank makes Postgres find every attempt row
-- pointing at it. Without an index that is a full scan of the table, and
-- attempt_questions grows by one row per question per test sat - it becomes the
-- largest table in the schema quickly.
--
-- Deleting a question from the admin dashboard is the operation this keeps fast.

create index if not exists attempt_questions_question_idx
  on attempt_questions (question_id);


-- ---------------------------------------------------------------------------
-- 0004_question_marks.sql
-- ---------------------------------------------------------------------------

-- Exampeak: marks per question.
--
-- Run this in the Supabase SQL editor after 0003_attempt_links.sql.
--
-- Until now every question was worth the same, so a score was simply a count of
-- correct answers and a percentage was that count over the number of questions.
-- Real past papers do not work that way: a question ends "[3 marks]", and a
-- three-mark question earned should count for three times one worth a single
-- mark.
--
-- ---------------------------------------------------------------------------
-- Why this migration changes nothing on its own
-- ---------------------------------------------------------------------------
-- `marks` defaults to 1. Every question already in the bank therefore becomes a
-- one-mark question, which is exactly what the app has been assuming all along.
-- That makes the backfills below exact rather than approximate:
--
--   * an old attempt's `score` was a count of correct answers, and with every
--     question worth one mark that count already is the marks earned;
--   * an old attempt's `total_questions` was the denominator, and with every
--     question worth one mark that already is the total marks available.
--
-- So no existing percentage moves, and no result is retrospectively rewritten.
-- The columns only start to matter once a question is entered worth more than
-- one mark.

-- ---------------------------------------------------------------------------
-- 1. What a question is worth
-- ---------------------------------------------------------------------------

alter table questions
  add column if not exists marks int not null default 1;

-- A question worth nothing cannot be marked, and a negative one would let a
-- student lose marks by answering correctly. Guarded rather than declared
-- inline so this migration can be run twice without failing.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'questions_marks_positive'
  ) then
    alter table questions
      add constraint questions_marks_positive check (marks > 0);
  end if;
end $$;

comment on column questions.marks is
  'What this question is worth, as printed on the paper. Defaults to 1.';

-- ---------------------------------------------------------------------------
-- 2. Marks as they stood when the question was served
-- ---------------------------------------------------------------------------
-- Copied onto the attempt for the same reason the prompt and the answer are:
-- an admin re-marking a question from 1 to 3 next term must not silently change
-- what somebody scored last term. `marks` keeps the name it has on `questions`,
-- matching every other column copied across.

alter table attempt_questions
  add column if not exists marks int not null default 1;

-- Marks awarded for this answer. Nullable in the same way `is_correct` is: an
-- attempt that has been started but not submitted has neither.
alter table attempt_questions
  add column if not exists score int;

-- `is_correct` stays. It is still what the marker actually decides and what the
-- review screen puts a Correct or Wrong badge on; `score` is what that decision
-- is worth. Today one follows from the other, and the day a question can be
-- half right -- a two-part answer, one part correct -- only `score` can say so.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'attempt_questions_score_within_marks'
  ) then
    alter table attempt_questions
      add constraint attempt_questions_score_within_marks
      check (score is null or (score >= 0 and score <= marks));
  end if;
end $$;

-- Every answer already marked: full marks if it was right, nothing if it was
-- not. With `marks` defaulting to 1 this reproduces the old scoring exactly.
update attempt_questions
set score = case when is_correct then marks else 0 end
where score is null
  and is_correct is not null;

comment on column attempt_questions.marks is
  'The marks this question was worth when it was served, copied from questions.';
comment on column attempt_questions.score is
  'Marks awarded, between 0 and marks. Null until the attempt is submitted.';

-- ---------------------------------------------------------------------------
-- 3. The denominator for an attempt
-- ---------------------------------------------------------------------------
-- `score` on an attempt becomes marks earned rather than questions right, and
-- `percentage` becomes score over total_marks. `total_questions` stays: it is
-- still what the history page means by "18/20", and it is no longer the same
-- number as the marks once questions are worth more than one.

alter table test_attempts
  add column if not exists total_marks int;

update test_attempts
set total_marks = total_questions
where total_marks is null;

comment on column test_attempts.total_marks is
  'Marks available across the whole attempt. The denominator for percentage.';

-- ---------------------------------------------------------------------------
-- What still has to change in the app
-- ---------------------------------------------------------------------------
-- This migration is deliberately inert on its own: nothing reads `marks` yet,
-- so every question stays worth 1 and every percentage is unchanged. Making it
-- count means, in one pass:
--
--   * `marks` on BankQuestion and QuestionDraft in packages/shared;
--   * the admin question form, and the zod schema in routes/admin.ts;
--   * a `marks` column in the spreadsheet importer's header aliases, and in
--     docs/question-format.md, so Nihad's sheet can carry it;
--   * markAttempt in services/marking.ts summing marks rather than counting
--     answers, and dividing by the marks available rather than the question
--     count;
--   * the topic breakdown, which currently counts questions per topic and
--     would want marks per topic to stay consistent with the headline score.


-- ---------------------------------------------------------------------------
-- 0005_daily_quiz_and_friends.sql
-- ---------------------------------------------------------------------------

-- Exampeak: daily quiz, friends and the leaderboard.
--
-- Run this in the Supabase SQL editor after 0004_question_marks.sql.
--
-- This is the schema behind the features agreed in the 19 Sep review: a short
-- quiz offered once a day, a streak that makes the next one harder, a friends
-- list, and a single leaderboard covering both quizzes and mock exams.
--
-- ---------------------------------------------------------------------------
-- Three decisions worth stating before the tables
-- ---------------------------------------------------------------------------
--
-- 1. Quiz questions live in their own bank, not in `questions`.
--
--    A quiz question is derived from a past-paper question but is not a copy of
--    it: same topic, re-levelled, and deliberately worded differently so a
--    student does not meet the identical question in the quiz and then again in
--    a mock exam. `source_question_id` records where it came from, which is
--    what makes "a quiz question on this topic at this level" answerable
--    without dragging the exam bank's difficulty scale into it.
--
--    It also keeps the mock exam generator honest. If quiz questions sat in
--    `questions`, every generated exam would start pulling simplified quiz
--    material into papers meant to mirror the real thing.
--
-- 2. One leaderboard, not two.
--
--    Splitting it per quiz and per exam was considered and dropped: a student
--    does not much care which half of the app their progress came from, and two
--    boards mostly produce two rankings nobody can compare. Friends versus
--    global is a filter over the one board rather than a second board, which is
--    why there is no `scope` column anywhere below.
--
-- 3. The leaderboard is a view, not a table.
--
--    Stored ranks are the classic thing to get wrong: every attempt has to
--    remember to update them, and the day one path forgets, the board is
--    quietly wrong with nothing to notice it. Computed on read it cannot drift.
--    If it ever gets slow it becomes a materialised view refreshed on submit,
--    and nothing that reads it has to change.

-- ---------------------------------------------------------------------------
-- 1. The quiz question bank
-- ---------------------------------------------------------------------------
-- Multiple choice only. That was a deliberate limit: a daily quiz has to be
-- finishable in a couple of minutes on a phone, and short-answer marking is
-- neither quick to do nor quick to trust. The check constraint is there so the
-- limit is enforced rather than merely intended -- widening it later is one
-- migration, whereas discovering half the bank is unmarkable is not.
--
-- `level` is 1 to 5 rather than easy/medium/hard, because the streak has to
-- step through it in order. Three named bands give the progression almost
-- nowhere to go after the first week.

create table if not exists quiz_questions (
  id uuid primary key default gen_random_uuid(),
  source_question_id uuid references questions(id) on delete set null,
  subject_id text not null,
  topic_id text not null,
  level int not null check (level between 1 and 5),
  type text not null default 'multiple-choice' check (type = 'multiple-choice'),
  prompt text not null,
  options jsonb not null default '[]'::jsonb,
  correct_answer text not null,
  explanation text not null default '',
  image_url text,
  marks int not null default 1 check (marks > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Building a quiz asks for questions by subject, topic and level every time.
create index if not exists quiz_questions_lookup_idx
  on quiz_questions (subject_id, topic_id, level);

-- `on delete set null` above means deleting one exam question makes Postgres
-- look for every quiz question derived from it. Same reasoning as the index
-- 0003 added to attempt_questions.
create index if not exists quiz_questions_source_idx
  on quiz_questions (source_question_id);

drop trigger if exists quiz_questions_set_updated_at on quiz_questions;
create trigger quiz_questions_set_updated_at
  before update on quiz_questions
  for each row
  execute function set_updated_at();

comment on table quiz_questions is
  'Daily quiz question bank. Derived from `questions` but re-levelled, never copied verbatim.';
comment on column quiz_questions.source_question_id is
  'The past-paper question this was written from. Null once that question is deleted.';
comment on column quiz_questions.level is
  'Difficulty step 1-5. The streak decides which level a student is served.';

-- ---------------------------------------------------------------------------
-- 2. The quiz for a given day
-- ---------------------------------------------------------------------------
-- A quiz is identified by its date and its level, not by its date alone. Two
-- students opening the app on the same morning are on different streaks and so
-- must be given different quizzes; one shared daily quiz and a per-student
-- difficulty cannot both be true.
--
-- Same date and same level always means the same set of questions, which is
-- what makes two students' scores comparable on the same rung.

create table if not exists daily_quizzes (
  id uuid primary key default gen_random_uuid(),
  quiz_name text not null default '',
  quiz_date date not null default current_date,
  level int not null check (level between 1 and 5),
  question_count int not null default 12 check (question_count between 5 and 30),
  created_at timestamptz not null default now(),
  unique (quiz_date, level)
);

comment on table daily_quizzes is
  'One quiz per date per level, generated on demand the first time somebody at that level asks for it.';

-- The questions as served, in order.
--
-- `on delete restrict` on the question link is the opposite choice to the exam
-- side, and deliberate: attempt_questions copies its prompt and answer so it
-- survives a deletion, whereas this table only points. Refusing the delete is
-- better than a quiz with a hole in it.

create table if not exists daily_quiz_questions (
  id uuid primary key default gen_random_uuid(),
  daily_quiz_id uuid not null references daily_quizzes(id) on delete cascade,
  quiz_question_id uuid not null references quiz_questions(id) on delete restrict,
  position int not null,
  created_at timestamptz not null default now(),
  unique (daily_quiz_id, position),
  unique (daily_quiz_id, quiz_question_id)
);

create index if not exists daily_quiz_questions_question_idx
  on daily_quiz_questions (quiz_question_id);

-- ---------------------------------------------------------------------------
-- 3. Sitting the quiz
-- ---------------------------------------------------------------------------
-- Unlike a mock exam, this needs an account. A streak that only exists in one
-- browser is not a streak, and an anonymous row cannot appear on a leaderboard.
-- So `student_id` is not null here, where `test_attempts.student_id` is
-- nullable and carries a guest key alongside it.
--
-- `quiz_date` is copied from the quiz rather than read back through the join,
-- purely so one-per-day can be a unique constraint. Enforced in the database
-- because the alternative is enforcing it in the API and finding out it raced
-- the day a student double-taps Start.

create table if not exists daily_quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  daily_quiz_id uuid not null references daily_quizzes(id) on delete cascade,
  student_id uuid not null references profiles(id) on delete cascade,
  quiz_date date not null,
  score int,
  total_questions int,
  total_marks int,
  percentage numeric,
  time_taken_seconds int,
  streak_after int,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (student_id, quiz_date)
);

-- Both the streak calculation and "have I done today's yet?" read this way.
create index if not exists daily_quiz_attempts_student_idx
  on daily_quiz_attempts (student_id, quiz_date desc);

create index if not exists daily_quiz_attempts_quiz_idx
  on daily_quiz_attempts (daily_quiz_id);

comment on column daily_quiz_attempts.streak_after is
  'The streak this attempt produced, kept for the results screen. The leaderboard recomputes it rather than trusting it.';
comment on column daily_quiz_attempts.completed_at is
  'Null while the quiz is still open. A started-but-abandoned quiz counts for nothing and breaks the streak.';

-- ---------------------------------------------------------------------------
-- 4. What the streak is worth
-- ---------------------------------------------------------------------------
-- Five days in a row earns the next level. It is a function rather than a
-- number scattered through the API so the rule can be tuned in one place once
-- there is any evidence about whether it climbs too fast.

create or replace function daily_quiz_level_for_streak(streak int)
returns int
language sql
immutable
as $$
  select least(5, 1 + (greatest(coalesce(streak, 0), 0) / 5));
$$;

comment on function daily_quiz_level_for_streak(int) is
  'Level a student on this streak should be served: level 1 to start, one rung per five days in a row, capped at 5.';

-- ---------------------------------------------------------------------------
-- 5. Friends
-- ---------------------------------------------------------------------------
-- A request from one student to another, so the row is directional even though
-- an accepted friendship is not. Reading somebody's friends therefore means
-- looking at both columns, which `friends_of` below does once so that nothing
-- else has to remember to.
--
-- The two constraints are the ones that matter: nobody is their own friend, and
-- the same pair cannot be stored twice in the same direction.

create table if not exists friendships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  friend_id uuid not null references profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'blocked')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (user_id, friend_id),
  check (user_id <> friend_id)
);

-- Incoming requests, and the reverse direction of an accepted friendship.
create index if not exists friendships_friend_idx
  on friendships (friend_id, status);

create index if not exists friendships_user_idx
  on friendships (user_id, status);

comment on table friendships is
  'Directional friend requests. An accepted row means friends both ways; read it through `friends_of`.';

-- Both sides of every accepted friendship, as a flat pair. The friends filter
-- on the leaderboard is a join against this.
create or replace view friends_of as
  select user_id as student_id, friend_id as friend_id
  from friendships
  where status = 'accepted'
  union
  select friend_id as student_id, user_id as friend_id
  from friendships
  where status = 'accepted';

-- ---------------------------------------------------------------------------
-- 6. The leaderboard
-- ---------------------------------------------------------------------------
-- Marks earned on submitted mock exams plus marks earned on completed daily
-- quizzes. Both sides are in marks rather than questions answered, which is why
-- 0004 had to land first: before it, a one-mark quiz question and a six-mark
-- exam question counted the same.
--
-- Current and best streak are gaps-and-islands over the days a student has
-- completed a quiz. Consecutive dates share `quiz_date - row_number()`, so each
-- unbroken run collapses into one group. A run counts as current only if it
-- reaches yesterday or today: anything older has already been broken, and
-- today's quiz not being done yet must not end the streak at lunchtime.
--
-- Only `user_id` and `full_name` are exposed. The view runs with its owner's
-- rights, so everything selected here is visible to every signed-in student --
-- email stays out for that reason.

create or replace view leaderboard as
  with exam_totals as (
    select
      student_id,
      coalesce(sum(score), 0) as exam_score,
      count(*) as exams_completed
    from test_attempts
    where student_id is not null
      and submitted_at is not null
    group by student_id
  ),
  quiz_days as (
    select distinct student_id, quiz_date
    from daily_quiz_attempts
    where completed_at is not null
  ),
  quiz_islands as (
    select
      student_id,
      quiz_date,
      quiz_date - (row_number() over (partition by student_id order by quiz_date))::int as run_key
    from quiz_days
  ),
  quiz_runs as (
    select
      student_id,
      count(*) as run_length,
      max(quiz_date) as run_ended
    from quiz_islands
    group by student_id, run_key
  ),
  quiz_streaks as (
    select
      student_id,
      coalesce(max(run_length) filter (where run_ended >= current_date - 1), 0) as current_streak,
      coalesce(max(run_length), 0) as best_streak
    from quiz_runs
    group by student_id
  ),
  quiz_totals as (
    select
      student_id,
      coalesce(sum(score), 0) as quiz_score,
      count(*) as quizzes_completed
    from daily_quiz_attempts
    where completed_at is not null
    group by student_id
  )
  select
    profiles.id as user_id,
    profiles.full_name,
    coalesce(quiz_totals.quiz_score, 0) + coalesce(exam_totals.exam_score, 0) as total_score,
    coalesce(quiz_totals.quiz_score, 0) as quiz_score,
    coalesce(exam_totals.exam_score, 0) as exam_score,
    coalesce(quiz_totals.quizzes_completed, 0) as quizzes_completed,
    coalesce(exam_totals.exams_completed, 0) as exams_completed,
    coalesce(quiz_streaks.current_streak, 0) as current_streak,
    coalesce(quiz_streaks.best_streak, 0) as best_streak,
    rank() over (
      order by coalesce(quiz_totals.quiz_score, 0) + coalesce(exam_totals.exam_score, 0) desc
    ) as rank
  from profiles
  left join quiz_totals on quiz_totals.student_id = profiles.id
  left join quiz_streaks on quiz_streaks.student_id = profiles.id
  left join exam_totals on exam_totals.student_id = profiles.id;

comment on view leaderboard is
  'Global ranking over exam marks and quiz marks combined. Join against `friends_of` for the friends view.';

-- ---------------------------------------------------------------------------
-- 7. Row level security
-- ---------------------------------------------------------------------------
-- Same shape as 0001: the API uses the service role key and bypasses all of
-- this, so these policies govern anything connecting with the anon key.
--
-- `quiz_questions` gets no select policy at all, for exactly the reason
-- `questions` has none. `correct_answer` is on the row, so a student who can
-- read the table can read the answers. Serving a quiz goes through the API,
-- which strips them.

alter table quiz_questions enable row level security;
alter table daily_quizzes enable row level security;
alter table daily_quiz_questions enable row level security;
alter table daily_quiz_attempts enable row level security;
alter table friendships enable row level security;

-- Which quiz exists for a date and a level gives nothing away.
drop policy if exists "daily quizzes readable" on daily_quizzes;
create policy "daily quizzes readable" on daily_quizzes
  for select to authenticated using (true);

drop policy if exists "own quiz attempts readable" on daily_quiz_attempts;
create policy "own quiz attempts readable" on daily_quiz_attempts
  for select using (auth.uid() = student_id);

-- Either side can see the request: the sender needs to know it is still
-- pending, and the recipient needs to see it at all.
drop policy if exists "own friendships readable" on friendships;
create policy "own friendships readable" on friendships
  for select using (auth.uid() = user_id or auth.uid() = friend_id);

-- You may send a request as yourself and as nobody else.
drop policy if exists "own friendships insertable" on friendships;
create policy "own friendships insertable" on friendships
  for insert with check (auth.uid() = user_id);

-- Accepting or blocking is the recipient's decision.
drop policy if exists "incoming friendships answerable" on friendships;
create policy "incoming friendships answerable" on friendships
  for update using (auth.uid() = friend_id);

-- Withdrawing a request, or unfriending, from either side.
drop policy if exists "own friendships deletable" on friendships;
create policy "own friendships deletable" on friendships
  for delete using (auth.uid() = user_id or auth.uid() = friend_id);

-- A leaderboard nobody else appears on is not a leaderboard, so this one view
-- is readable by any signed-in student. It carries name, scores and streaks and
-- nothing else.
grant select on leaderboard to authenticated;
grant select on friends_of to authenticated;

-- ---------------------------------------------------------------------------
-- What still has to change in the app
-- ---------------------------------------------------------------------------
-- Nothing reads any of this yet. FriendsPage on master is a static stub and
-- there is no quiz UI at all, so this migration is inert until:
--
--   * `packages/shared` gains QuizQuestion, DailyQuiz, DailyQuizAttempt,
--     Friendship and LeaderboardRow, next to BankQuestion and the attempt types;
--   * a quiz repository, alongside attemptRepository and questionRepository,
--     that finds-or-creates the quiz for (current_date,
--     daily_quiz_level_for_streak(streak)) and fills it from `quiz_questions` --
--     generated on demand rather than on a schedule, so there is no overnight
--     cron job to go wrong;
--   * `routes/quiz.ts` for start and submit, reusing markAttempt from
--     services/marking.ts: a quiz is marked exactly like an exam now that both
--     sides count marks;
--   * `routes/friends.ts` for request, accept and remove, plus a lookup by
--     email that returns an id and a name and nothing else;
--   * FriendsPage wired to those endpoints, and a leaderboard page reading
--     `leaderboard` with a global/friends toggle -- the toggle being a join
--     against `friends_of`, not a second query against a second table;
--   * the admin dashboard given a way to add quiz questions, most likely a
--     "write a quiz version" action on an existing question, so that
--     `source_question_id` gets filled in as a matter of course rather than
--     left null by whoever is in a hurry.


-- ---------------------------------------------------------------------------
-- 0006_view_privileges.sql
-- ---------------------------------------------------------------------------

-- Exampeak: keep the leaderboard and the friends list away from anonymous readers.
--
-- Run this in the Supabase SQL editor after 0005_daily_quiz_and_friends.sql.
--
-- 0005 created two views and granted them to `authenticated`. Two things it
-- did not account for:
--
-- 1. Supabase grants every new table and view in `public` to `anon` as well,
--    through default privileges. Row level security is what normally makes
--    that harmless, but a view runs with its owner's rights and skips row level
--    security, so the grant is all there is. Anyone holding the anon key -
--    which ships inside the web app - could read every student's name, id and
--    scores from `leaderboard`, and every friendship from `friends_of`, without
--    signing in.
--
-- 2. `friends_of` runs with its owner's rights too, so even a signed-in
--    student could read every other student's friendships through it. The
--    policies 0005 put on `friendships` never applied to it.
--
-- The leaderboard is meant to show every student to every signed-in student,
-- so it keeps running as its owner and only loses the anonymous grant.
-- `friends_of` switches to running as whoever reads it, so the friendships
-- policies decide what each student sees: their own friendships, which is all
-- the friends filter on the leaderboard needs.
--
-- `security_invoker` needs Postgres 15 or later, which Supabase projects have
-- run since 2023. Every statement here is safe to run twice.

revoke all on leaderboard from anon;
revoke all on friends_of from anon;

alter view friends_of set (security_invoker = true);


-- ---------------------------------------------------------------------------
-- 0007_profiles_and_google.sql
-- ---------------------------------------------------------------------------

-- Exampeak: profile photos, Google sign-in, and the profile as the API's to write.
--
-- Run this in the Supabase SQL editor after 0006_view_privileges.sql.
--
-- ---------------------------------------------------------------------------
-- Why the profile stops copying the account's name
-- ---------------------------------------------------------------------------
-- 0002 kept `profiles.full_name` in step with the name stored on the Supabase
-- account, and the settings page changed a name by changing it there. That
-- held while every account was an email and a password.
--
-- Google sign-in breaks it. Every time somebody signs in with Google, Supabase
-- writes Google's name and photo over the account's `full_name` and
-- `avatar_url`. With 0002's trigger mirroring that, a student who renamed
-- themselves on the profile page would see the old name come back the next
-- time they signed in, and a photo they uploaded would be swapped back too.
--
-- So from here the profile row is the record, and only the API writes it. The
-- name is checked there, and a photo is always one the API uploaded itself.
-- The trigger that runs on account changes now keeps only the email in step,
-- since that is the one thing the account owns.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. The photo
-- ---------------------------------------------------------------------------

alter table profiles
  add column if not exists avatar_url text;

comment on column profiles.avatar_url is
  'Public URL of the profile photo: one the API uploaded to the avatars bucket, or the Google photo the account was made with. Null shows initials.';

-- ---------------------------------------------------------------------------
-- 2. A new account, from either kind of sign-up
-- ---------------------------------------------------------------------------
-- As in 0002, plus Google. Google sends the name as `full_name` and again as
-- `name`, so both are tried before falling back to the start of the email.
--
-- The photo is only ever taken from a Google sign-up, and only when it is an
-- address of Google's own. `provider` in the app metadata is set by Supabase
-- itself, whereas the user metadata is whatever the sign-up request carried,
-- and a sign-up does not have to come from our app: without both checks,
-- anyone could name any address on the internet as their photo, and every
-- browser that later showed them would go and fetch from there.
--
-- The name is squeezed onto one line and cut to 60 characters, the same limit
-- the profile page holds a typed name to. Otherwise a sign-up sent straight to
-- Supabase could put a name of any length, with any layout in it, on the
-- leaderboard.

create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  google_photo text;
begin
  if new.raw_app_meta_data ->> 'provider' = 'google' then
    google_photo := nullif(
      coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture'),
      ''
    );

    if google_photo !~* '^https://([a-z0-9-]+\.)*googleusercontent\.com/' then
      google_photo := null;
    end if;
  end if;

  insert into public.profiles (id, full_name, email, avatar_url)
  values (
    new.id,
    left(
      regexp_replace(
        coalesce(
          nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
          nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
          split_part(new.email, '@', 1)
        ),
        '\s+', ' ', 'g'
      ),
      60
    ),
    new.email,
    google_photo
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Account changes: the email only
-- ---------------------------------------------------------------------------
-- The name and photo are left alone, for the reason at the top. Checking that
-- the email really changed also stops every sign-in, which updates the
-- account's last-sign-in time, from rewriting the profile row for nothing.

create or replace function handle_user_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles
    set email = new.email
    where id = new.id;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Nobody writes a profile but the API
-- ---------------------------------------------------------------------------
-- 0001 let a signed-in student update their own row with the anon key. Nothing
-- in the app does that, and leaving it open would let anyone step around the
-- API's checks: a name of any length on the leaderboard, or any URL at all as
-- a photo. Reading your own row stays allowed.

drop policy if exists "own profile writable" on profiles;

-- ---------------------------------------------------------------------------
-- 5. Where photos are kept
-- ---------------------------------------------------------------------------
-- Public, so a photo is an ordinary image URL that any page can show, and
-- limited to small images of the three types the API accepts. Each student's
-- photos sit in a folder named after their account id, which is what lets the
-- API clear them all out when the account is deleted.
--
-- There are deliberately no storage policies. The API uploads and deletes with
-- the service role key, which bypasses them, and a public bucket serves its
-- files by URL without consulting them. With none, the anon key can neither
-- list the bucket nor write to it.
--
-- Rerunning this puts the bucket's settings back to these.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;


-- ---------------------------------------------------------------------------
-- 0008_question_status.sql
-- ---------------------------------------------------------------------------

-- Exampeak: questions that are in the bank but not ready to be asked.
--
-- Run this in the Supabase SQL editor after 0007_profiles_and_google.sql.
--
-- ---------------------------------------------------------------------------
-- Why a question can be unfinished
-- ---------------------------------------------------------------------------
-- The past papers arrive in stages. The question text, topic and difficulty
-- are typed up first; the answer options and the diagrams come later. Until
-- now a question was either in the bank, and so in every test drawn from it,
-- or not in the bank at all. Loading a paper early meant students meeting
-- multiple choice questions with no choices, and diagrams that were not there.
--
-- So a question now has a status, and only a `ready` one is ever put in front
-- of a student:
--
--   draft          typed up, still waiting for its options or its answer
--   image-pending  waiting for its diagram, shown to admins as "image coming soon"
--   ready          complete, and drawn into tests
--
-- Every existing question is `ready`, which is exactly how the app has treated
-- it so far, so nothing a student sees today changes.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. The status
-- ---------------------------------------------------------------------------

alter table questions
  add column if not exists status text not null default 'ready';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'questions_status_check'
  ) then
    alter table questions
      add constraint questions_status_check
      check (status in ('draft', 'image-pending', 'ready'));
  end if;
end $$;

-- A ready question has to be one that can be marked: an answer, and for
-- multiple choice at least two options with the answer among them. The API
-- already refuses anything less; this makes it true of rows written straight
-- from the SQL editor too, which is how papers are loaded.
--
-- `not valid` means rows already in the bank are not re-checked, only rows
-- written from now on. Every one of them came through the API's checks, but
-- one that somehow did not should not stop this whole migration.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'questions_ready_is_complete'
  ) then
    alter table questions
      add constraint questions_ready_is_complete
      check (
        status <> 'ready'
        or (
          btrim(correct_answer) <> ''
          and (
            type <> 'multiple-choice'
            or (jsonb_array_length(options) >= 2 and options ? correct_answer)
          )
        )
      ) not valid;
  end if;
end $$;

comment on column questions.status is
  'draft: waiting for options or answer. image-pending: waiting for its diagram. ready: drawn into tests. Only ready questions reach students.';

-- ---------------------------------------------------------------------------
-- 2. Where a question came from, precisely enough to update it
-- ---------------------------------------------------------------------------
-- A paper is loaded more than once: the questions first, the options and
-- answers later, the diagrams after that. Each load has to find the rows the
-- last one made rather than add a second copy, and prompt text is no key, since
-- it is one of the things a later load may correct.
--
-- `external_ref` names the paper and the question number, for example
-- 'dim-2026-04-12-variant-a:q57'. Questions added in the admin dashboard leave
-- it null; unique still allows any number of nulls.

alter table questions
  add column if not exists external_ref text;

create unique index if not exists questions_external_ref_key
  on questions (external_ref);

comment on column questions.external_ref is
  'Paper and question number, e.g. dim-2026-04-12-variant-a:q57. What a reloaded paper matches on. Null for questions added by hand.';

-- ---------------------------------------------------------------------------
-- 3. The subtopic
-- ---------------------------------------------------------------------------
-- Kept as the paper's own label ("Percentages", "Similar triangles"). Not used
-- to build tests yet, but it is on every row of the question sheet, and a
-- per-subtopic breakdown later needs it recorded now.

alter table questions
  add column if not exists subtopic text;

comment on column questions.subtopic is
  'The paper''s own subtopic label, e.g. "Percentages". Informational for now.';


-- ---------------------------------------------------------------------------
-- 0009_written_answers.sql
-- ---------------------------------------------------------------------------

-- Exampeak: written answers, marked by an AI marker.
--
-- Run this in the Supabase SQL editor after 0008_question_status.sql.
--
-- ---------------------------------------------------------------------------
-- What changes
-- ---------------------------------------------------------------------------
-- The past papers have questions no exact-match marking can handle: "write a
-- story from these pictures", "explain this expression in your own words".
-- These are `open-ended` questions. The student writes an answer, and an AI
-- marker acting as a Grade 9 teacher marks it against the question's marking
-- guide and says why.
--
-- The marking guide is kept in `correct_answer`, where the other types keep
-- their answer, so everything that copies a question onto an attempt already
-- carries it across. For an open-ended question 0008's rule "a ready question
-- has an answer" therefore reads "a ready question has a marking guide".
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. The third question type
-- ---------------------------------------------------------------------------
-- 0001 declared the check inline, so Postgres named it questions_type_check.

alter table questions
  drop constraint if exists questions_type_check;

alter table questions
  add constraint questions_type_check
  check (type in ('multiple-choice', 'short-answer', 'open-ended'));

comment on column questions.correct_answer is
  'The answer text (never the option letter). For open-ended questions, the marking guide: what an answer needs for each mark.';

-- ---------------------------------------------------------------------------
-- 2. What the marker said
-- ---------------------------------------------------------------------------
-- Kept with the answer, so reopening a past result shows the same feedback
-- the student saw, without paying to mark the answer again.
--
-- A written answer the marker could not reach is left with a null score and
-- a null is_correct. Its marks are left out of the paper's total, so a marking
-- outage costs the student nothing rather than counting as a wrong answer.

alter table attempt_questions
  add column if not exists feedback text;

comment on column attempt_questions.feedback is
  'The marker''s feedback on an open-ended answer. Null for other types, and for an answer that could not be marked.';


-- ---------------------------------------------------------------------------
-- 0010_question_translations.sql
-- ---------------------------------------------------------------------------

-- Exampeak: questions that can be asked in the student's language.
--
-- Run this in the Supabase SQL editor after 0009_written_answers.sql.
--
-- ---------------------------------------------------------------------------
-- What changes
-- ---------------------------------------------------------------------------
-- The site is offered in English, Russian and Azerbaijani, and the maths paper
-- is the same paper whichever of them a student reads the site in. So a maths
-- question can now carry its text in more than one language, and a student is
-- given it in the language they chose for the site.
--
-- Only maths does this. English questions are always in English and Russian
-- questions always in Russian, because reading that language is the thing being
-- tested. Which subjects follow the site language is decided in the API
-- (translatableSubjects in packages/shared), not here, so this column is safe to
-- fill in on any question without ever changing what an English or Russian
-- question says.
--
-- The question's own columns (prompt, options, correct_answer, explanation)
-- stay the source of truth. They are the question as first written, in whatever
-- language that was, and they are what a student sees when there is no
-- translation in their language. Azerbaijani has none yet, so those students
-- get the question's own text.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. The translations
-- ---------------------------------------------------------------------------
-- One JSON object, keyed by language code:
--
--   {
--     "ru": {
--       "prompt":        "Найдите радиус окружности, длина которой равна 32π см.",
--       "options":       ["8 см", "16 см", "32 см", "64 см"],
--       "explanation":   "Длина окружности равна 2πr, поэтому r = 16.",
--       "correctAnswer": "16 см"
--     }
--   }
--
-- Only `prompt` is required. `options` is in the same order as the question's
-- own options: the correct option is found by its position, so nothing ever
-- compares text across languages, and a translation may word an option however
-- it likes. Leave `options` out and the question's own options are used as they
-- are. `correctAnswer` is for a short-answer question only, where the answer
-- itself reads differently in the other language ("26 cm" and "26 см"); a
-- multiple choice answer is just the option in the same position.
--
-- A question with no translations holds an empty object, not null, so the API
-- never has to ask whether there is anything to look inside.

alter table questions
  add column if not exists translations jsonb not null default '{}'::jsonb;

-- Only that the column holds an object. What is inside is checked by the API
-- when a question is saved and again when one is served, which skips a
-- translation that does not fit rather than failing the test.
alter table questions
  drop constraint if exists questions_translations_is_object;

alter table questions
  add constraint questions_translations_is_object
  check (jsonb_typeof(translations) = 'object');

comment on column questions.translations is
  'Other-language versions of the question, keyed by language code: {"ru": {"prompt", "options"?, "explanation"?, "correctAnswer"?}}. options is in the same order as options. Only subjects that follow the site language use it (maths). The columns on the question stay the source of truth and are shown when there is no translation in the student''s language.';


-- ---------------------------------------------------------------------------
-- 0012_usernames.sql
-- ---------------------------------------------------------------------------

-- Exampeak: usernames, so friends can find each other without knowing an email.
--
-- Run this in the Supabase SQL editor after 0007_profiles_and_google.sql. It
-- does not depend on 0008-0011, so the numbering gaps do not matter.
--
-- ---------------------------------------------------------------------------
-- What changes
-- ---------------------------------------------------------------------------
-- Every profile gets a `username`: what a student is looked up by on the
-- friends page, written "@nihad" in the app. The rules, in one place:
--
--   * 3 to 20 characters, from a-z, 0-9, "_" and ".", starting with a letter;
--   * stored lowercase, so the unique index on it is case-insensitive too:
--     "Nihad" and "nihad" are the same name, and only one student can have it;
--   * never empty: a profile that is inserted without one is given one by a
--     trigger, and this migration gives one to every existing profile, so the
--     column can be NOT NULL.
--
-- The API checks the same format before it writes, and keeps a list of names
-- nobody can pick (admin, exampeak, support...). The database repeats the
-- format as a check constraint, because the API is not the only thing that can
-- reach this table, and a unique index, because "is it free?" followed by
-- "save it" is a race that two students can both win. The API catches the
-- unique violation instead of trusting its own pre-check.
--
-- A student who changes their name does not change their username. It is how
-- friends find them, and it should not move because a display name did.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. The column
-- ---------------------------------------------------------------------------
-- Nullable for the moment: existing rows have none until section 4.

alter table profiles
  add column if not exists username text;

comment on column profiles.username is
  'What friends find this student by. Lowercase, 3-20 characters from a-z 0-9 _ . and starting with a letter; unique. Made at sign-up, changeable on the profile page.';

-- ---------------------------------------------------------------------------
-- 2. Making a username out of a name
-- ---------------------------------------------------------------------------
-- Used by the trigger below and the backfill, never by the app directly.
--
-- It tries the display name first, then the part of the email before the "@".
-- Whichever leaves at least three usable characters wins: capital letters go
-- lowercase, the Azerbaijani and Turkish letters lose their marks (so
-- "Hüseynli" becomes "huseynli"), anything else that is not allowed becomes
-- "_", and the result is made to start with a letter and not end in "_" or ".".
-- A name written only in Cyrillic therefore falls through to the email, and an
-- email that gives nothing either becomes "student".
--
-- Then the first free spelling: "nihad", "nihad2", "nihad3"... The name is cut
-- short to make room for the number, so it never passes 20 characters. Names
-- on the reserved list (the same list as packages/shared/src/usernames.ts, with
-- dots and underscores ignored) are never handed out, so somebody whose email
-- is admin@school.az does not turn up in friend search as "admin".
--
-- The email's start is only used when the name gives nothing, but it is
-- visible to friends when it is. Worth knowing, not worth hiding the feature.

create or replace function generate_username(source_name text, source_email text)
returns text
language plpgsql
set search_path = public
as $$
declare
  reserved constant text[] := array[
    'abuse', 'admin', 'administrator', 'anonymous', 'api', 'contact', 'deleted',
    'dim', 'exampeak', 'friends', 'help', 'helpdesk', 'info', 'login',
    'moderator', 'mod', 'noreply', 'null', 'official', 'owner', 'postmaster',
    'profile', 'register', 'root', 'security', 'settings', 'signin', 'signup',
    'staff', 'support', 'sysadmin', 'system', 'team', 'undefined', 'unknown',
    'webmaster', 'www'
  ];
  sources text[] := array[source_name, split_part(source_email, '@', 1)];
  source text;
  base text := null;
  candidate text;
  suffix int := 1;
begin
  foreach source in array sources loop
    candidate := lower(
      translate(coalesce(source, ''), 'əƏıİöÖüÜçÇşŞğĞ', 'eEiIoOuUcCsSgG')
    );
    candidate := regexp_replace(candidate, '[^a-z0-9_.]+', '_', 'g');
    candidate := regexp_replace(candidate, '^[^a-z]+', '');
    candidate := regexp_replace(candidate, '_{2,}', '_', 'g');
    candidate := regexp_replace(candidate, '[_.]+$', '');

    if length(candidate) >= 3 then
      base := candidate;
      exit;
    end if;
  end loop;

  base := left(coalesce(base, 'student'), 20);
  candidate := base;

  loop
    exit when regexp_replace(candidate, '[._]', '', 'g') <> all (reserved)
      and not exists (select 1 from public.profiles where username = candidate);

    suffix := suffix + 1;
    candidate := left(base, 20 - length(suffix::text)) || suffix::text;
  end loop;

  return candidate;
end;
$$;

-- It reads the whole table, which the anon key must not be able to ask it to.
revoke all on function generate_username(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Every new profile gets one
-- ---------------------------------------------------------------------------
-- A profile inserted without a username is given one here, whoever inserts it:
-- the sign-up trigger below, the API making a profile for an account that
-- predates all this, or a rerun of 0002's backfill (which would otherwise stop
-- on the NOT NULL rule below, because that rule is checked before a conflicting
-- row is thrown away). Doing it in one place means nothing that inserts a
-- profile has to know about usernames.
--
-- Security definer, for two reasons: the generator above is closed to everyone
-- else, and it has to see every student's username, not only the ones the
-- inserting role is allowed to read.

create or replace function profiles_fill_username()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.username := generate_username(new.full_name, new.email);
  return new;
end;
$$;

drop trigger if exists profiles_fill_username on profiles;
create trigger profiles_fill_username
  before insert on profiles
  for each row
  when (new.username is null)
  execute function profiles_fill_username();

-- ---------------------------------------------------------------------------
-- 4. Every profile that has none yet
-- ---------------------------------------------------------------------------
-- One at a time, oldest account first, so that the first "Nihad" keeps the
-- plain "nihad" and the next one becomes "nihad2". A single UPDATE would work
-- out every name before any of them was saved, and hand the same name to both.

do $$
declare
  pending record;
begin
  for pending in
    select id, full_name, email
    from public.profiles
    where username is null
    order by created_at, id
  loop
    update public.profiles
    set username = generate_username(pending.full_name, pending.email)
    where id = pending.id;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. A new account, from either kind of sign-up
-- ---------------------------------------------------------------------------
-- As 0007 leaves it, with one addition. If two sign-ups work out the same
-- username at the same moment, the second one's insert fails on the unique
-- index. It tries again, which now sees the first, rather than failing the
-- sign-up over a spelling. The username itself is filled in by section 3.

create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  google_photo text;
  attempt int := 0;
begin
  if new.raw_app_meta_data ->> 'provider' = 'google' then
    google_photo := nullif(
      coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture'),
      ''
    );

    if google_photo !~* '^https://([a-z0-9-]+\.)*googleusercontent\.com/' then
      google_photo := null;
    end if;
  end if;

  loop
    attempt := attempt + 1;

    begin
      insert into public.profiles (id, full_name, email, avatar_url)
      values (
        new.id,
        left(
          regexp_replace(
            coalesce(
              nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
              nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
              split_part(new.email, '@', 1)
            ),
            '\s+', ' ', 'g'
          ),
          60
        ),
        new.email,
        google_photo
      )
      on conflict (id) do nothing;

      exit;
    exception when unique_violation then
      if attempt >= 5 then
        raise;
      end if;
    end;
  end loop;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. The rules, enforced
-- ---------------------------------------------------------------------------
-- The check is the format above as a regular expression, and lowercase comes
-- with it, since only lowercase letters are allowed. Dropped and added back so
-- running this again checks the rows once more.

alter table profiles
  drop constraint if exists profiles_username_format;

alter table profiles
  add constraint profiles_username_format
  check (username ~ '^[a-z][a-z0-9_.]{2,19}$');

create unique index if not exists profiles_username_key
  on profiles (username);

-- Every row has one now, and the trigger gives every new row one.
alter table profiles
  alter column username set not null;

-- ---------------------------------------------------------------------------
-- 0013_friends_privacy.sql
-- ---------------------------------------------------------------------------

-- Exampeak: friends and usernames give nothing away.
--
-- Run this in the Supabase SQL editor after 0012_usernames.sql. It needs 0005
-- (the friendships table) and 0012 (usernames) to be in already.
--
-- Two fixes from the friends bug hunt, in one file:
--
--   Part 1. Only the API writes friendships. No signed-in student can make
--           themselves anyone's friend, or block anyone, straight through
--           PostgREST.
--   Part 2. A username is never made out of the email address, and the ones
--           the old generator copied from an address are replaced.
--
-- Every statement here is safe to run twice.

-- ===========================================================================
-- Part 1. Only the API writes friendships
-- ===========================================================================
--
-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- 0005 let a signed-in student write to `friendships` directly with the anon
-- key, guarded by three policies. None of them looked at the status, and the
-- update policy had no WITH CHECK, so Postgres held the new row only to
-- "friend_id is me". Anyone signed in could therefore, straight through
-- PostgREST and without the API:
--
--   * insert a row from themselves to any account with status 'accepted',
--     and be that student's friend without being asked;
--   * take a request somebody else had sent them and rewrite its user_id to
--     any account, again as 'accepted';
--   * insert a 'blocked' row, so the other student could never ask them.
--
-- A friend sees another student's test figures, so the first two handed
-- anyone's progress to whoever wanted it. Account ids are not secret (the
-- leaderboard view lists them), so knowing who to aim at was no obstacle.
--
-- Nothing in the browser writes this table: every request, answer and removal
-- goes through the API's /api/friends routes, which use the service role key
-- and decide each case themselves. So the write policies are simply dropped.
-- With RLS on and no policy for a command, Postgres refuses that command for
-- the anon and authenticated roles. Reading your own rows stays allowed.
--
drop policy if exists "own friendships insertable" on friendships;
drop policy if exists "incoming friendships answerable" on friendships;
drop policy if exists "own friendships deletable" on friendships;

-- Belt and braces: even a policy added back by hand later finds no privilege
-- to write with. The service role, which the API uses, keeps its own.
revoke insert, update, delete on friendships from anon, authenticated;

-- ===========================================================================
-- Part 2. A username is never made out of the email address
-- ===========================================================================
--
-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- 0012's generator took the student's name, and when that gave fewer than
-- three usable letters it took the start of the email address instead. A
-- name in Cyrillic or Arabic gives none at all, so "Айсель" signing up as
-- aysel.private2009@mail.ru became "@aysel.private2009", and so did a short
-- name like "Al". The username is printed beside the name for everyone they
-- send a request to and every friend, so that was most of the address handed
-- to people the privacy page promises never see it.
--
-- What changes:
--
--   1. Russian Cyrillic is written out in Latin letters first ("Иван Петров"
--      becomes "ivan_petrov"), since the site is used in Russian and those
--      names were the common way to fall through.
--   2. Nothing is taken from the email. A name that still gives fewer than
--      three letters becomes "student", "student2" and so on, which the
--      student can change on the profile page.
--   3. Every username the old fallback copied from an email address is
--      replaced, one at a time, oldest account first, the way 0012 handed
--      them out. A name counts as copied when the student's name could not
--      have produced a username under 0012's rules and the username is the
--      start of their email, with or without 0012's number on the end. A
--      student who later chose exactly that name by hand is renamed too: the
--      same text is just as much of their address either way.
--
-- The generator now takes the name alone. The old two-argument version is
-- dropped, and the trigger that fills a new profile in is pointed at the new
-- one. (Rerunning 0012 on its own would bring the old one back; run-all.sql
-- runs this straight after it, which puts it right again.)
--
-- ---------------------------------------------------------------------------
-- 1. Russian letters in Latin ones
-- ---------------------------------------------------------------------------
-- Capitals are mapped by hand rather than left to lower(), which only knows
-- them when the database's character type is not "C".

create or replace function transliterate_username_source(source text)
returns text
language sql
immutable
as $$
  select translate(
    replace(replace(replace(replace(replace(replace(replace(replace(replace(
      translate(
        coalesce(source, ''),
        'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ',
        'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'
      ),
      'щ', 'shch'), 'ш', 'sh'), 'ч', 'ch'), 'ц', 'ts'), 'х', 'kh'),
      'ж', 'zh'), 'ё', 'yo'), 'ю', 'yu'), 'я', 'ya'),
    -- The hard and soft signs have no letter of their own and are dropped:
    -- the "to" list is two shorter than the "from" list.
    'абвгдезийклмнопрстуфыэъь',
    'abvgdeziyklmnoprstufye'
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. The generator, from the name alone
-- ---------------------------------------------------------------------------

create or replace function generate_username(source_name text)
returns text
language plpgsql
set search_path = public
as $$
declare
  reserved constant text[] := array[
    'abuse', 'admin', 'administrator', 'anonymous', 'api', 'contact', 'deleted',
    'dim', 'exampeak', 'friends', 'help', 'helpdesk', 'info', 'login',
    'moderator', 'mod', 'noreply', 'null', 'official', 'owner', 'postmaster',
    'profile', 'register', 'root', 'security', 'settings', 'signin', 'signup',
    'staff', 'support', 'sysadmin', 'system', 'team', 'undefined', 'unknown',
    'webmaster', 'www'
  ];
  base text;
  candidate text;
  suffix int := 1;
begin
  base := lower(
    translate(
      transliterate_username_source(source_name),
      'əƏıİöÖüÜçÇşŞğĞ',
      'eEiIoOuUcCsSgG'
    )
  );
  base := regexp_replace(base, '[^a-z0-9_.]+', '_', 'g');
  base := regexp_replace(base, '^[^a-z]+', '');
  base := regexp_replace(base, '_{2,}', '_', 'g');
  base := regexp_replace(base, '[_.]+$', '');

  if length(base) < 3 then
    base := 'student';
  end if;

  base := left(base, 20);
  candidate := base;

  loop
    exit when regexp_replace(candidate, '[._]', '', 'g') <> all (reserved)
      and not exists (select 1 from public.profiles where username = candidate);

    suffix := suffix + 1;
    candidate := left(base, 20 - length(suffix::text)) || suffix::text;
  end loop;

  return candidate;
end;
$$;

-- Like 0012's, it reads the whole table, which the API roles must not be able
-- to ask it to.
revoke all on function generate_username(text) from public, anon, authenticated;

create or replace function profiles_fill_username()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.username := generate_username(new.full_name);
  return new;
end;
$$;

drop function if exists generate_username(text, text);

-- ---------------------------------------------------------------------------
-- 3. Usernames the old fallback copied from an email address
-- ---------------------------------------------------------------------------
-- The two helpers repeat 0012's rules exactly, so "could the name have made
-- a username?" and "is this the start of the email?" are asked the way the
-- old generator answered them. They live in pg_temp and go with the session.

create or replace function pg_temp.username_base_0012(source text)
returns text
language sql
immutable
as $$
  select regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          lower(translate(coalesce(source, ''), 'əƏıİöÖüÜçÇşŞğĞ', 'eEiIoOuUcCsSgG')),
          '[^a-z0-9_.]+', '_', 'g'
        ),
        '^[^a-z]+', ''
      ),
      '_{2,}', '_', 'g'
    ),
    '[_.]+$', ''
  );
$$;

-- Whether `username` is what 0012 would have made of this email: its start,
-- cut to 20 characters, or that with a number of 2 or more in place of the end.
create or replace function pg_temp.username_from_email(username text, email text)
returns boolean
language plpgsql
immutable
as $$
declare
  base text := left(pg_temp.username_base_0012(split_part(coalesce(email, ''), '@', 1)), 20);
  digits int;
begin
  if length(base) < 3 then
    return false;
  end if;

  if username = base then
    return true;
  end if;

  -- The number may run into digits the address already ends with, so every
  -- length of trailing digits is tried as the number.
  for digits in 1 .. coalesce(length(substring(username from '[0-9]+$')), 0) loop
    if right(username, digits)::bigint >= 2
      and username = left(base, 20 - digits) || right(username, digits) then
      return true;
    end if;
  end loop;

  return false;
end;
$$;

do $$
declare
  pending record;
begin
  for pending in
    select id, full_name
    from public.profiles
    where length(pg_temp.username_base_0012(full_name)) < 3
      and pg_temp.username_from_email(username, email)
      -- Already one of the new fallbacks. Without this, an address that
      -- starts "student" would swap between "student" and "student2" on
      -- every run.
      and username !~ '^student[0-9]*$'
    order by created_at, id
  loop
    update public.profiles
    set username = generate_username(pending.full_name)
    where id = pending.id;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 0014_answers_and_leaderboard_privacy.sql
-- ---------------------------------------------------------------------------

-- Exampeak: answers stay hidden until hand-in, and the leaderboard is closed.
--
-- Run this in the Supabase SQL editor after 0013_friends_privacy.sql. It needs
-- 0001 and 0002 (the attempt tables and their policies) and 0005 (the
-- leaderboard view) to be in already.
--
-- Two fixes from the bug hunt of 14 October 2026, in one file:
--
--   Part 1. The answers on a test cannot be read from the database until the
--           student has handed it in.
--   Part 2. No signed-in student can read the leaderboard view, which lists
--           every student's name and scores.
--
-- Neither changes anything the API does. It uses the secret key, which
-- bypasses row level security, and it keeps its own rights on the view.
--
-- Every statement here is safe to run twice.

-- ===========================================================================
-- Part 1. Answers stay hidden until the test is handed in
-- ===========================================================================
--
-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- When a test starts, the API copies every question onto the attempt with its
-- answer (for a written question, the marking guide, which 0009 keeps in the
-- same column), so that editing the bank later cannot change a paper already
-- handed out. The API takes the answers out before the paper reaches the
-- browser.
--
-- But 0001's "own attempt questions readable" and 0002's "own attempt
-- questions readable by key" let a signed-in student read their own papers'
-- rows straight through PostgREST, and neither asked whether the paper had
-- been handed in. With the publishable key from the page and their own access
-- token, a student could read the answers to the test they were sitting:
--
--   GET /rest/v1/attempt_questions?attempt_id=eq.<the open test>&select=position,correct_answer
--
-- Both policies are made again with one more condition: the test has been
-- handed in. Going back over a test afterwards reads exactly what it did.

drop policy if exists "own attempt questions readable" on attempt_questions;
create policy "own attempt questions readable" on attempt_questions
  for select using (
    exists (
      select 1 from test_attempts
      where test_attempts.id = attempt_questions.attempt_id
        and test_attempts.student_id = auth.uid()
        and test_attempts.submitted_at is not null
    )
  );

drop policy if exists "own attempt questions readable by key" on attempt_questions;
create policy "own attempt questions readable by key" on attempt_questions
  for select using (
    exists (
      select 1 from test_attempts
      where test_attempts.id = attempt_questions.attempt_id
        and test_attempts.student_key = auth.uid()::text
        and test_attempts.submitted_at is not null
    )
  );

-- ===========================================================================
-- Part 2. The leaderboard is closed until a page uses it
-- ===========================================================================
--
-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- 0005 granted `leaderboard` to every signed-in account, and 0006 kept that
-- grant on purpose, taking only the anonymous one away: the leaderboard was
-- "meant to show every student to every signed-in student". The view runs
-- with its owner's rights, so no row level security applies to it, and it
-- lists every profile: full name, marks, streaks and rank. Any account could
-- read all of it through PostgREST:
--
--   GET /rest/v1/leaderboard?select=user_id,full_name,exam_score,rank
--
-- No page in the app reads the view yet, and the privacy page tells students,
-- who are 14 and 15, that only the friends they accept see their figures. So
-- the grant is taken back, and this replaces 0006's decision to keep it.
-- (Rerunning 0005 on its own would grant it again; run-all.sql runs this
-- after it, which takes it away again.)
--
-- When a leaderboard page is built, do not simply grant this back. Switch the
-- view to `security_invoker`, as 0006 did for `friends_of`, so that the
-- policies on the tables it reads decide what each student sees; give those
-- tables policies that let a student read their own figures and their
-- accepted friends', and nobody else's; and make the privacy page say who
-- sees what on the leaderboard before it ships.

revoke all on leaderboard from authenticated;

-- ---------------------------------------------------------------------------
-- 0015_question_images_limits.sql
-- ---------------------------------------------------------------------------

-- Exampeak: size and type limits on the question pictures bucket.
--
-- Run this in the Supabase SQL editor after
-- 0014_answers_and_leaderboard_privacy.sql. It changes only the
-- `question-images` bucket that 0001 made.
--
-- From the bug hunt of 14 October 2026. Nothing the API does changes.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- The admin dashboard uploads question diagrams to this bucket, and 0001 made
-- it with no limits of its own. The API checks every picture before storing
-- it: 2 MB at most, and only a real PNG, JPG or WebP, read from the file's
-- own first bytes rather than its name (see the image route in
-- apps/api/src/routes/admin.ts). Those checks were the only ones there were.
-- An upload that got past them, or one made with the secret key from
-- anywhere else, could be any size and any type, and the bucket is public,
-- so whatever lands in it is served to whoever asks for it.
--
-- So the bucket gets the same limits the API holds a picture to, as 0007 gave
-- `avatars`: 2 MB (2097152 bytes), and only the three types the API stores a
-- picture as. It stays public, as 0001 made it, so a question's picture is an
-- ordinary image address. Pictures already in the bucket are left alone: the
-- limits apply to what is uploaded from now on.
--
-- A bucket of another name, chosen with SUPABASE_IMAGE_BUCKET, is not
-- touched here. Give it the same limits under Storage -> the bucket -> Edit
-- bucket.
--
-- Rerunning this puts the bucket's settings back to these.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('question-images', 'question-images', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- 0016_definer_function_privileges.sql
-- ---------------------------------------------------------------------------

-- Exampeak: the trigger functions that run with raised rights are not callable
-- by anyone.
--
-- Run this in the Supabase SQL editor after 0015_question_images_limits.sql.
-- It changes only who may call three existing functions. No table, row or
-- trigger changes, and nothing the API does changes.
--
-- From the repo lint of 5 November 2026.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- handle_new_user() and handle_user_update() (0002, replaced in 0007 and 0012)
-- copy a new or changed account into `profiles`, and profiles_fill_username()
-- (0012, replaced in 0013) gives a profile its username. All three are
-- `security definer`, so they run with their owner's rights rather than the
-- caller's, which is what lets the sign-up trigger write a profile.
--
-- Postgres grants EXECUTE on every new function to PUBLIC, so the signed-out
-- `anon` role and every signed-in student could in principle call them. A
-- trigger function cannot be called on its own through PostgREST, so this is
-- not an open door today, but nothing should rely on that: the two username
-- generators were already closed off in 0012 and 0013 for the same reason.
--
-- A trigger fires whether or not the role that set it off may EXECUTE the
-- function: Postgres checks that right when the trigger is created, not each
-- time it runs. Sign-up, profile updates and usernames carry on as before.

-- ---------------------------------------------------------------------------
-- The change
-- ---------------------------------------------------------------------------
-- All three exist once 0013 is in, which this follows.

revoke all on function handle_new_user() from public, anon, authenticated;
revoke all on function handle_user_update() from public, anon, authenticated;
revoke all on function profiles_fill_username() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 0017_passages_and_multiple_answers.sql
-- ---------------------------------------------------------------------------

-- Exampeak: reading passages, and questions with more than one right answer.
--
-- Run this in the Supabase SQL editor after
-- 0016_definer_function_privileges.sql (or run all of run-all.sql, which now
-- ends with it). Nothing already in the bank changes: every question keeps
-- its type and answer, and has no passage until one is given it.
--
-- From the session with Nihad on 7 November 2026.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Passages
-- ---------------------------------------------------------------------------
-- The Russian, English and Azerbaijani papers ask several questions about one
-- text (the Komodo dragon, «Приезд бабушки», ...). The text is kept once, here,
-- and each of its questions points at it. A test shows the text beside its
-- questions and serves them one after another, in `passage_order`, so a
-- student reads it once rather than going back to find it for each question.

create table if not exists passages (
  id uuid primary key default gen_random_uuid(),
  subject_id text not null,
  title text not null check (btrim(title) <> '' and char_length(title) <= 200),
  body text not null check (btrim(body) <> '' and char_length(body) <= 20000),
  paper_year int,
  source text,
  -- The passage's own id in the sheet it came from ("05-P1"), so importing
  -- the sheet again updates the same passage rather than adding a copy.
  external_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table passages add column if not exists external_ref text;

create unique index if not exists passages_external_ref_key on passages (external_ref);

create index if not exists passages_subject_idx on passages (subject_id);

drop trigger if exists passages_set_updated_at on passages;
create trigger passages_set_updated_at
  before update on passages
  for each row
  execute function set_updated_at();

-- Like the question bank, only the API reads it (with the secret key, which
-- passes RLS). No policy for the public key at all.
alter table passages enable row level security;

comment on table passages is
  'Reading texts that several questions are about. Shown beside their questions in a test.';

-- Deleting a passage leaves its questions in the bank, with no passage.
alter table questions
  add column if not exists passage_id uuid references passages(id) on delete set null;

alter table questions
  add column if not exists passage_order int;

create index if not exists questions_passage_idx on questions (passage_id);

comment on column questions.passage_id is
  'The passage the question is about, or null. Questions on one passage are served together.';
comment on column questions.passage_order is
  'Where the question comes among its passage''s questions, 1 first. Null comes after the numbered ones.';

-- ---------------------------------------------------------------------------
-- 2. Questions with more than one right answer
-- ---------------------------------------------------------------------------
-- `multiple-select`: the student ticks every option that is right, and the
-- question is right only when exactly those are ticked. correct_answer holds
-- the right options' text as a JSON list, e.g. ["as", "because"].
--
-- questions_ready_is_complete (0008) only looks inside a `multiple-choice`
-- answer, so it already lets these through; the API checks that every
-- answer in the list is one of the options.

alter table questions
  drop constraint if exists questions_type_check;

alter table questions
  add constraint questions_type_check
  check (type in ('multiple-choice', 'multiple-select', 'short-answer', 'open-ended'));

-- ---------------------------------------------------------------------------
-- 0018_private_avatars.sql
-- ---------------------------------------------------------------------------

-- Exampeak: profile photos in a private bucket.
--
-- Run this in the Supabase SQL editor after
-- 0017_passages_and_multiple_answers.sql. It changes only the `avatars`
-- bucket that 0007 made.
--
-- From the bug hunt of 16 November 2026 (V4-08).
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- 0007 made `avatars` a public bucket, so a student's photo could be opened
-- by anyone who had its address, for ever: an address copied out of the page,
-- left in a browser's history, or passed on. Most students are 14 or 15.
--
-- From now on the API hands out each photo as a link signed for an hour
-- (signedPhotoUrls in apps/api/src/services/profilePhotos.ts), and a private
-- bucket opens nothing without one. Signed links work on a public bucket too,
-- so the API does this both before and after this file is run: deploy the API
-- first, then run this.
--
-- The photos already in the bucket stay where they are, and the profiles keep
-- their addresses, which the API reads to know which file to sign. Only the
-- bare addresses stop opening. The size and type limits are 0007's, kept.
--
-- There are still no storage policies, as 0007 explains: the API reads and
-- writes with the secret key, which passes them, and with none the public key
-- can neither list the bucket, nor read from it, nor write to it.
--
-- Rerunning 0007 on its own makes the bucket public again (its insert sets
-- `public` back to true); run-all.sql runs this after it, which leaves it
-- private. A bucket of another name, chosen with SUPABASE_AVATAR_BUCKET, is
-- not touched here: switch off "Public bucket" under Storage -> the bucket ->
-- Edit bucket.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- 0019_age_checks.sql
-- ---------------------------------------------------------------------------

-- Exampeak: the age check for new accounts.
--
-- Run this in the Supabase SQL editor only once the API and the web app from
-- the same commit as this file are both deployed, and never while an older
-- API may still be serving. It does not need 0018_private_avatars.sql first.
-- Running it is what switches the check on: accounts made from that moment
-- are asked their year of birth; every account made before it is left
-- exactly as it is.
--
-- From the bug hunt of 16 November 2026 (V4-01, round 2).
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- Accounts are for students of MIN_ACCOUNT_AGE (16) and over
-- (packages/shared). New email sign-ups give their year on the form. A new
-- Google account gives it on its first sign-in, and until then the API uses
-- nothing of it (apps/api/src/modules/student/accountAge.ts).
--
-- Accounts that already exist are not asked, locked or deleted: the decision
-- for them is still to be made. The API tells them apart by when Supabase
-- made the account (auth.users.created_at) against `age_checks.checks_from`,
-- the moment this file first ran. Before it has run there is no such moment,
-- and the API asks nobody.
--
-- `age_decisions` holds the one answer each new account gives. Its primary
-- key is what makes that answer final: of two answers sent at once, the first
-- row in wins, and the other request reads it and follows it, so an account
-- can never be both kept and deleted. The year is also copied into the
-- account's app_metadata, which every access token carries. A refused
-- account is deleted, and its row goes with it (on delete cascade), so
-- nothing is kept about a student too young to have an account. One that
-- already holds tests, friends or a photo is not deleted but locked, and
-- keeps its 'refused' row until someone has looked at it: any 'refused'
-- row left in this table is such an account.
--
-- Neither table has a policy: only the API reads and writes them, with the
-- secret key. The public key, and a signed-in student's own token, can do
-- neither.

create table if not exists age_checks (
  -- One row only.
  id boolean primary key default true check (id),
  checks_from timestamptz not null default now()
);

-- The first run sets the moment; running this again keeps it.
insert into age_checks (id) values (true) on conflict (id) do nothing;

create table if not exists age_decisions (
  account_id uuid primary key references auth.users (id) on delete cascade,
  birth_year int not null,
  outcome text not null check (outcome in ('confirmed', 'refused')),
  decided_at timestamptz not null default now()
);

alter table age_checks enable row level security;
alter table age_decisions enable row level security;

revoke all on age_checks from anon, authenticated;
revoke all on age_decisions from anon, authenticated;

comment on table age_checks is
  'When the age check for new accounts began. Accounts made before it are not asked their year of birth.';
comment on table age_decisions is
  'Each new account''s answer to the year-of-birth step: the first one in is final. API only.';

-- ---------------------------------------------------------------------------
-- 0020_student_tests_and_reports.sql
-- ---------------------------------------------------------------------------

-- Exampeak: tests students make themselves, and reports of questions that are
-- wrong.
--
-- Run this in the Supabase SQL editor on its own, after 0019_age_checks.sql. On
-- a project that already has students on it, do not run all of run-all.sql
-- instead (see the README). Nothing already in the database changes: two
-- tables are added, and test_attempts gains one column that is empty on every
-- attempt so far.
--
-- From the session with Nihad on 18 November 2026.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Student-made tests
-- ---------------------------------------------------------------------------
-- A signed-in student puts a test together from questions they write and
-- questions they pick from the bank, and shares it with their friends or
-- publishes it for everyone. Published tests are not checked first: anyone
-- who sits one can report a question that is wrong (section 2), and the admin
-- can take a test back to friends only.
--
-- The questions are one JSON list on the row, so a test is saved in one write
-- and can never be left half saved (PostgREST has no transactions). Each item
-- is either a question the student wrote, with its answer, or the id of a bank
-- question, which is looked up when the test is sat: the student picked it
-- without being shown its answer, and the bank's own edits reach it. The API
-- checks the shape of every item; the database checks it is a list.

create table if not exists student_tests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles (id) on delete cascade,
  title text not null check (btrim(title) <> '' and char_length(title) <= 120),
  subject_id text not null,
  difficulty text not null default 'medium' check (difficulty in ('easy', 'medium', 'hard')),
  -- 'friends': the owner's friends can see and sit it. 'public': everyone can.
  visibility text not null default 'friends' check (visibility in ('friends', 'public')),
  time_limit_minutes int check (time_limit_minutes is null or time_limit_minutes between 1 and 180),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists student_tests_owner_idx on student_tests (owner_id, created_at desc);
create index if not exists student_tests_public_idx on student_tests (created_at desc) where visibility = 'public';

drop trigger if exists student_tests_set_updated_at on student_tests;
create trigger student_tests_set_updated_at
  before update on student_tests
  for each row
  execute function set_updated_at();

-- Only the API reads and writes it, with the secret key, which passes RLS. It
-- decides who may see a test (the owner, their friends, or everyone).
alter table student_tests enable row level security;
revoke all on student_tests from anon, authenticated;

comment on table student_tests is
  'Tests a student made: their own questions and picks from the bank, shared with friends or published. API only.';

-- The student-made test an attempt was a sitting of, if it was one. Kept so a
-- report from that attempt can name the test. Deleting the test leaves the
-- attempt in its sitter's history, as a test that is no longer there.
alter table test_attempts
  add column if not exists student_test_id uuid references student_tests (id) on delete set null;

create index if not exists test_attempts_student_test_idx on test_attempts (student_test_id);

comment on column test_attempts.student_test_id is
  'The student-made test this attempt sat, or null for a test drawn from the bank.';

-- ---------------------------------------------------------------------------
-- 2. Reported questions
-- ---------------------------------------------------------------------------
-- After handing a test in, a student can report one of its questions: the
-- answer key is wrong, no option is right, it cannot be solved, or it is not
-- clear. The admin dashboard lists them under Reported questions.
--
-- A report keeps a copy of the question as it was served (from the attempt),
-- so the admin sees what the student saw even after the question is edited
-- or deleted. It points at the bank question or the student-made test it came
-- from, when there is one, so the admin can fix it at the source.

create table if not exists question_reports (
  id uuid primary key default gen_random_uuid(),
  -- Who reported it: a student key, as on test_attempts, and the account
  -- behind it when there is one.
  reporter_key text not null,
  reporter_id uuid references profiles (id) on delete set null,
  attempt_id uuid references test_attempts (id) on delete set null,
  position int not null check (position >= 0),
  question_id uuid references questions (id) on delete set null,
  student_test_id uuid references student_tests (id) on delete set null,
  subject_id text not null,
  prompt text not null,
  options jsonb not null default '[]'::jsonb,
  correct_answer text not null default '',
  image_url text,
  reason text not null check (reason in ('wrong-answer', 'no-correct-answer', 'impossible', 'unclear', 'other')),
  details text not null default '' check (char_length(details) <= 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

-- One report per question of an attempt: reporting it again is answered as
-- already reported rather than adding a copy.
create unique index if not exists question_reports_attempt_position_key
  on question_reports (attempt_id, position);

create index if not exists question_reports_status_idx on question_reports (status, created_at desc);

alter table question_reports enable row level security;
revoke all on question_reports from anon, authenticated;

comment on table question_reports is
  'Questions students reported as wrong or impossible, with a copy of the question as served. Admin dashboard only.';

-- ---------------------------------------------------------------------------
-- 0021_pause_custom_tests.sql
-- ---------------------------------------------------------------------------

-- Exampeak: pausing a timed custom test.
--
-- Run this in the Supabase SQL editor on its own, after
-- 0020_student_tests_and_reports.sql. On a project that already has students
-- on it, do not run all of run-all.sql instead (see the README). Nothing
-- already in the database changes: test_attempts gains two columns, and every
-- attempt so far reads as never paused.
--
-- From the session with Nihad on 25 November 2026: a tester preparing for the
-- SAT asked for a pause button, to finish every question while still
-- practising against the clock. Only custom tests have one.
--
-- The API measures the time limit from created_at, and takes these two off it.
-- Until this has been run the pause button answers that tests cannot be paused
-- just now, and everything else works as before.
--
-- Every statement here is safe to run twice.

alter table test_attempts
  add column if not exists paused_at timestamptz;

alter table test_attempts
  add column if not exists paused_seconds int not null default 0;

alter table test_attempts drop constraint if exists test_attempts_paused_seconds_check;
alter table test_attempts
  add constraint test_attempts_paused_seconds_check check (paused_seconds >= 0);

comment on column test_attempts.paused_at is
  'When the clock was paused, or null while it runs. Timed custom tests only.';

comment on column test_attempts.paused_seconds is
  'Seconds of every finished pause, which the time limit does not count.';

-- ---------------------------------------------------------------------------
-- 0022_private_picture_list_and_test_counts.sql
-- ---------------------------------------------------------------------------

-- Exampeak: nobody can list the pictures any more, lists of tests read less,
-- and a test that is handed in is saved in one step.
--
-- Run this in the Supabase SQL editor on its own, after
-- 0021_pause_custom_tests.sql. On a project that already has students on it,
-- do not run all of run-all.sql instead (see the README). It can be run before
-- or after the API that knows about it is deployed: each works without the
-- other. No test, picture or result changes.
--
-- Every statement here is safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. The question pictures cannot be listed
-- ---------------------------------------------------------------------------
-- 0001 let everybody read storage.objects for this bucket. A public bucket
-- shows its pictures without that; what it added was the list of them, open to
-- anyone with the public key: every picture students put in their tests, the
-- ones for friends only too, each in a folder named after their account.
--
-- With no policy left the public key can neither list the bucket nor write to
-- it, as for profile photos (0018). Pictures still open by their address, and
-- the API reads and writes with the secret key, which passes policies.
--
-- (Rerunning 0001 on its own would bring the policy back; run-all.sql runs this
-- after it, which leaves it gone.)

drop policy if exists "question images publicly readable" on storage.objects;

-- ---------------------------------------------------------------------------
-- 2. How many questions a test has, without reading them
-- ---------------------------------------------------------------------------
-- A list of tests shows how many questions each has, and read every question
-- of every test to count them. Postgres keeps these two in step with `items`
-- itself: the number of questions, and the ids of the ones picked from the
-- bank, so one that has left the bank since is not counted.

alter table student_tests
  add column if not exists question_count int
  generated always as (jsonb_array_length(items)) stored;

alter table student_tests
  add column if not exists bank_question_ids jsonb
  generated always as (jsonb_path_query_array(items, '$[*].questionId')) stored;

comment on column student_tests.question_count is
  'How many questions items holds. Worked out by the database; for lists.';

comment on column student_tests.bank_question_ids is
  'The ids of the bank questions in items. Worked out by the database; for lists.';

-- ---------------------------------------------------------------------------
-- 3. A hand-in is saved whole or not at all
-- ---------------------------------------------------------------------------
-- The API marked the test as handed in with one request and wrote the answers
-- with others. If the database stopped in between for longer than the API
-- tries again, the result stayed half saved for good: a score over answers
-- shown as left blank. This does both in one transaction, so any failure
-- leaves the test open, to be handed in again.
--
-- It takes a test only while it is still open, as the API's own request does.
-- Whose test it is the API has checked before it calls this.
--
-- true:  handed in and saved. Also when this same hand-in (known by its time)
--        was saved before and only the reply was lost.
-- false: another hand-in of this test was there first, or it is gone.

create or replace function public.complete_attempt(
  p_attempt_id uuid,
  p_submitted_at timestamptz,
  p_score int,
  p_total_marks int,
  p_total_questions int,
  p_percentage numeric,
  p_time_taken_seconds int,
  p_answers jsonb
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  written int;
begin
  update public.test_attempts
  set score = p_score,
      total_marks = p_total_marks,
      total_questions = p_total_questions,
      percentage = p_percentage,
      time_taken_seconds = p_time_taken_seconds,
      submitted_at = p_submitted_at
  where id = p_attempt_id
    and submitted_at is null;

  if not found then
    return exists (
      select 1 from public.test_attempts
      where id = p_attempt_id and submitted_at = p_submitted_at
    );
  end if;

  update public.attempt_questions as question
  set student_answer = answer.student_answer,
      is_correct = answer.is_correct,
      score = answer.score,
      feedback = answer.feedback
  from jsonb_to_recordset(p_answers) as answer(
    "position" int, student_answer text, is_correct boolean, score int, feedback text
  )
  where question.attempt_id = p_attempt_id
    and question."position" = answer."position";

  get diagnostics written = row_count;
  if written < jsonb_array_length(p_answers) then
    raise exception 'Only % of % answers could be saved', written, jsonb_array_length(p_answers);
  end if;

  return true;
end;
$$;

-- Only the API calls it, with the secret key.
revoke all on function public.complete_attempt(uuid, timestamptz, int, int, int, numeric, int, jsonb)
  from public, anon, authenticated;
grant execute on function public.complete_attempt(uuid, timestamptz, int, int, int, numeric, int, jsonb)
  to service_role;

-- ---------------------------------------------------------------------------
-- 0023_tests_taken_off_the_list.sql
-- ---------------------------------------------------------------------------

-- Exampeak: remembering that an admin took a student's test off the public list.
--
-- Run this in the Supabase SQL editor on its own, after
-- 0022_private_picture_list_and_test_counts.sql. On a project that already has
-- students on it, do not run all of run-all.sql instead (see the README). It
-- can be run before or after the API that knows about it is deployed: each
-- works without the other. No test changes, and none is marked by this.
--
-- An admin could take a reported test off the public list, but nothing said so
-- to the student who made it, and saving it again could publish it as it was.
-- With this column the student is told, and the test cannot be published until
-- the admin allows it again. Until this has been run a test is taken off the
-- list as before, without the mark.
--
-- The table's rights stay as 0020 left them: only the API reads and writes it.
--
-- Every statement here is safe to run twice.

alter table student_tests
  add column if not exists taken_down_at timestamptz;

comment on column student_tests.taken_down_at is
  'When an admin took the test off the public list, or null. It cannot be published while this is set.';

-- ---------------------------------------------------------------------------
-- 0024_questions_without_a_text.sql
-- ---------------------------------------------------------------------------

-- Exampeak: questions that speak of a text nobody sees.
--
-- Run this in the Supabase SQL editor on its own, after
-- 0023_tests_taken_off_the_list.sql. On a project that already has students on
-- it, do not run all of run-all.sql instead, nor supabase/seeds/all-questions.sql
-- again, which would undo corrections made on the admin page (see the README).
-- It can be run before or after the API is deployed: nothing in the API depends
-- on it.
--
-- Thirteen questions of the April 2026 papers spoke of a text, or of an
-- underlined word, that the site does not show. Question 5 of 12 April cannot
-- be answered without its announcement, so it goes back to draft until that is
-- there. The others can be answered without the text, and no longer speak of it.
--
-- A question is changed only while its wording is still the old one, so a
-- correction made by hand stays, and so does a question that has been given its
-- text or a picture since. Only the bank changes: a test already taken keeps
-- the wording it was taken with, and its result.
--
-- The answer says how many questions were changed: 13 on a bank as the seed
-- file left it, 0 on an empty one or when this is run again. It is one
-- statement, and safe to run twice.

with
apr12_q5 as (
  update questions
  set status = 'draft'
  where external_ref = 'dim-2026-04-12-variant-a:q5'
    and prompt = 'Read the announcement about the free Saturday ''Basics of Literature'' course for adults. Choose the correct statement:'
    and status = 'ready'
    and passage_id is null and image_url is null
  returning id
),
apr12_q22 as (
  update questions
  set prompt = 'Choose the antonym of the word “noisy”: “The central street is very noisy.”'
  where external_ref = 'dim-2026-04-12-variant-a:q22'
    and prompt = 'Choose the antonym of the underlined word: “The central street is very noisy.”'
  returning id
),
apr12_q43 as (
  update questions
  set prompt = 'Какое слово является синонимом слова «моментально»?'
  where external_ref = 'dim-2026-04-12-variant-a:q43'
    and prompt = 'Какое слово в тексте является синонимом слова «моментально»?'
    and passage_id is null and image_url is null
  returning id
),
apr12_q44 as (
  update questions
  set prompt = 'Какое слово соответствует по значению фразеологизму «зарубить на носу»?'
  where external_ref = 'dim-2026-04-12-variant-a:q44'
    and prompt = 'Какое слово в тексте соответствует по значению фразеологизму «зарубить на носу»?'
    and passage_id is null and image_url is null
  returning id
),
apr12_q48 as (
  update questions
  set prompt = 'Какое слово соответствует значению «обработка твёрдой поверхности трением, чтобы сделать её гладкой или придать ей определённую форму»?'
  where external_ref = 'dim-2026-04-12-variant-a:q48'
    and prompt = 'Какое слово в тексте соответствует значению «обработка твёрдой поверхности трением, чтобы сделать её гладкой или придать ей определённую форму»?'
    and passage_id is null and image_url is null
  returning id
),
apr12_q50 as (
  update questions
  set prompt = 'Какое выражение употреблено в переносном значении?'
  where external_ref = 'dim-2026-04-12-variant-a:q50'
    and prompt = 'Какое выражение употреблено в тексте в переносном значении?'
    and passage_id is null and image_url is null
  returning id
),
apr12_q53 as (
  update questions
  set prompt = 'Какой фразеологизм соответствует по значению слову «обмануть»?'
  where external_ref = 'dim-2026-04-12-variant-a:q53'
    and prompt = 'Какой фразеологизм соответствует по значению слову «обмануть» в тексте?'
    and passage_id is null and image_url is null
  returning id
),
apr26_q40 as (
  update questions
  set prompt = 'Какое слово соответствует фразеологизму «как сквозь землю провалиться»?'
  where external_ref = 'dim-2026-04-26-variant-d:q40'
    and prompt = 'Какое слово в тексте соответствует фразеологизму «как сквозь землю провалиться»?'
    and passage_id is null and image_url is null
  returning id
),
apr26_q42 as (
  update questions
  set prompt = 'Какое слово является синонимом слова «великолепный»?'
  where external_ref = 'dim-2026-04-26-variant-d:q42'
    and prompt = 'Какое слово в тексте является синонимом слова «великолепный»?'
    and passage_id is null and image_url is null
  returning id
),
apr26_q47 as (
  update questions
  set prompt = 'Какое выражение употреблено в переносном значении?'
  where external_ref = 'dim-2026-04-26-variant-d:q47'
    and prompt = 'Какое выражение употреблено в тексте в переносном значении?'
    and passage_id is null and image_url is null
  returning id
),
apr26_q50 as (
  update questions
  set prompt = 'Объясните значение выражения «терпеливое выхаживание».'
  where external_ref = 'dim-2026-04-26-variant-d:q50'
    and prompt = 'Объясните значение подчёркнутого в тексте выражения «терпеливое выхаживание».'
    and passage_id is null and image_url is null
  returning id
),
apr26_q52 as (
  update questions
  set prompt = 'Какое слово соответствует значению «чувство признательности к кому-либо за оказанное добро»?'
  where external_ref = 'dim-2026-04-26-variant-d:q52'
    and prompt = 'Какое слово в тексте соответствует значению «чувство признательности к кому-либо за оказанное добро»?'
    and passage_id is null and image_url is null
  returning id
),
apr26_q53 as (
  update questions
  set prompt = 'Какой фразеологизм соответствует по значению слову «много»?'
  where external_ref = 'dim-2026-04-26-variant-d:q53'
    and prompt = 'Какой фразеологизм в тексте соответствует по значению слову «много»?'
    and passage_id is null and image_url is null
  returning id
)
select count(*) as questions_changed
from (
  select id from apr12_q5
  union all
  select id from apr12_q22
  union all
  select id from apr12_q43
  union all
  select id from apr12_q44
  union all
  select id from apr12_q48
  union all
  select id from apr12_q50
  union all
  select id from apr12_q53
  union all
  select id from apr26_q40
  union all
  select id from apr26_q42
  union all
  select id from apr26_q47
  union all
  select id from apr26_q50
  union all
  select id from apr26_q52
  union all
  select id from apr26_q53
) as changed;

commit;
