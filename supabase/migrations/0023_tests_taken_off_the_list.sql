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
