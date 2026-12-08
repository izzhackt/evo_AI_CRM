\set ON_ERROR_STOP on
-- Boundary suite for migration 414 «Удаление функции заметки передачи» (решение владельца 08.12.2026). Runs on the real chain right
-- after 414 inside one transaction that is rolled back. Synthetic data only.
--
-- Proves: platform.case_handoff_note_v1 is gone, and the three live curator-acceptance handoff functions and the other
-- suggestion functions of 383 are still there.
BEGIN;

\echo A414_DROP_CASE_HANDOFF_NOTE_SUITE_START

CREATE FUNCTION pg_temp.a414_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A414: %', message; END IF;
END
$$;

SELECT pg_temp.a414_assert(to_regprocedure('platform.case_handoff_note_v1(uuid,uuid)') IS NULL, 'the function is gone');
SELECT pg_temp.a414_assert(NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'platform' AND p.proname = 'case_handoff_note_v1'),
  'no overload is left');
SELECT pg_temp.a414_assert((SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'platform' AND p.proname IN
      ('respond_student_case_handoff', 'staff_student_case_handoff_acknowledgement', 'staff_student_case_handoff_context')) = 3,
  'the three live handoff functions stay');
SELECT pg_temp.a414_assert(to_regprocedure('platform.agent_case_target_v1(uuid,uuid)') IS NOT NULL
    AND to_regprocedure('platform.agent_suggestion_read_v1(uuid,uuid)') IS NOT NULL
    AND to_regprocedure('platform.agent_suggestion_decide_v1(uuid,uuid,text,bigint,text,uuid)') IS NOT NULL,
  'the other suggestion functions of 383 stay');

\echo A414_DROP_CASE_HANDOFF_NOTE_SUITE_PASSED
ROLLBACK;
