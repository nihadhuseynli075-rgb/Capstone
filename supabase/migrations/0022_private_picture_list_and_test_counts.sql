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
