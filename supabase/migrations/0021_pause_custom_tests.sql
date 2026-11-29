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
