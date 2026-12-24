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
