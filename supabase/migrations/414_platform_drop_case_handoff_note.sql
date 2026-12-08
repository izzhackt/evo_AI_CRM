-- ============================================================
-- 414_platform_drop_case_handoff_note.sql
--
-- Удаление функции platform.case_handoff_note_v1(uuid, uuid) (миграция 383): она отдавала карточке «Передача» последнюю заметку
-- «Передача дела». Карточку и все вызовы убрал PR #1728 (решение владельца 08.12.2026), больше её никто не вызывает.
--
-- Намеренно НЕ тронуто: живой процесс приёма дела куратором (respond_student_case_handoff,
-- staff_student_case_handoff_acknowledgement, staff_student_case_handoff_context) и старые заметки «Передача дела» в данных.
--
-- Защита: если функции нет в ожидаемом виде или её вызывает другая функция, миграция падает и ничего не меняет.
-- Forward-only: повтор — a414_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- ============================================================

BEGIN;

DO $a414_guard$
BEGIN
  IF to_regprocedure('platform.case_handoff_note_v1(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a414_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT pg_catalog.pg_get_function_result(p.oid) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.case_handoff_note_v1(uuid,uuid)'::regprocedure) IS DISTINCT FROM 'jsonb' THEN
    RAISE EXCEPTION 'a414_signature_drift: platform.case_handoff_note_v1 returns an unexpected type' USING ERRCODE = '55000';
  END IF;
  -- Чужие функции, которые её вызывают: удаление сломало бы их.
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    WHERE p.prosrc ILIKE '%case\_handoff\_note%'
      AND p.oid <> 'platform.case_handoff_note_v1(uuid,uuid)'::regprocedure
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  ) THEN
    RAISE EXCEPTION 'a414_caller_drift: another function mentions case_handoff_note' USING ERRCODE = '55000';
  END IF;
END
$a414_guard$;

DROP FUNCTION platform.case_handoff_note_v1(uuid, uuid);

COMMIT;
