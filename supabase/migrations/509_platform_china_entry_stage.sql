-- ============================================================
-- 509_platform_china_entry_stage.sql
--
-- У дела Китая нет шагов «Новые» (`new`) и «Подбор вузов» (`shortlist`). Владелец, 29.12.2026: «новые и подбор вуза -
-- с воронки поступления Китая убрать». На доске Китая (`src/content/pipelines/admissions/cn.json`) этих колонок нет с
-- 03.12.2026, а дело Китая начинается с первого её шага — «Сбор документов» (`documents`, `entryStage` того же файла).
-- База об этом не знала: `new` стоит по умолчанию у `student_cases.pipeline_stage`, и дело, заведённое из договора,
-- передачи, заявки или кабинета, получало `new`; прямой перенос в эти шаги она тоже принимала.
--
--  - триггер BEFORE INSERT OR UPDATE OF target_country, pipeline_stage: у дела Китая `new` и `shortlist` записываются
--    как `documents` (дело заведено с Китаем, страну указали позже, шаг перенесли напрямую);
--  - дела Китая, уже стоящие в этих шагах, переводятся в `documents`.
--
-- Страна — по стране дела (`target_country`), тем же правилом `study_country_from_text`, что и фильтр доски; другие
-- страны и остальные шаги не меняются. Согласие базы и доски сверяет `tests/admissions-pipeline-steps.test.mjs`,
-- поведение — `supabase/tests/platform_china_entry_stage.sql`.
--
-- Forward-only: повтор отказывает china_entry_stage_already_applied.
-- ============================================================

BEGIN;

DO $china_entry_stage_guard$
BEGIN
  IF to_regprocedure('platform_private.student_case_china_entry_stage()') IS NOT NULL THEN
    RAISE EXCEPTION 'china_entry_stage_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.study_country_from_text(text)') IS NULL
    OR to_regclass('platform.student_cases') IS NULL THEN
    RAISE EXCEPTION 'china_entry_stage_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$china_entry_stage_guard$;

CREATE FUNCTION platform_private.student_case_china_entry_stage()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.pipeline_stage IN ('new', 'shortlist')
    AND platform_private.study_country_from_text(NEW.target_country) = 'CN' THEN
    NEW.pipeline_stage := 'documents';
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION platform_private.student_case_china_entry_stage()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Имя стоит раньше `student_cases_pipeline_version` по алфавиту: тот триггер считает версию колонки по уже исправленному
-- шагу, поэтому «перенос» дела Китая из `documents` в `new` ничего не меняет и версию не растит.
CREATE TRIGGER student_cases_china_entry_stage
  BEFORE INSERT OR UPDATE OF target_country, pipeline_stage ON platform.student_cases
  FOR EACH ROW
  EXECUTE FUNCTION platform_private.student_case_china_entry_stage();

COMMENT ON FUNCTION platform_private.student_case_china_entry_stage() IS
  'A China case has no «Новые»/«Подбор вузов» step: its pipeline_stage new/shortlist is stored as documents (the China board entry step).';

-- Уже стоящие дела Китая: следующий оставшийся шаг доски — «Сбор документов».
UPDATE platform.student_cases
SET pipeline_stage = 'documents', updated_at = clock_timestamp()
WHERE pipeline_stage IN ('new', 'shortlist')
  AND platform_private.study_country_from_text(target_country) = 'CN';

COMMIT;
