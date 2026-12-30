-- ============================================================
-- 512_platform_china_entry_stage.sql
--
-- У дела Китая нет шагов «Новые» (`new`) и «Подбор вузов» (`shortlist`). Владелец, 29.12.2026: «новые и подбор вуза -
-- с воронки поступления Китая убрать». На доске Китая (`src/content/pipelines/admissions/cn.json`) этих колонок нет с
-- 03.12.2026, а дело Китая начинается с первого её шага — «Сбор документов» (`documents`, `entryStage` того же файла).
-- База об этом не знала: `new` стоит по умолчанию у `student_cases.pipeline_stage`, и дело, заведённое из договора,
-- передачи, заявки или кабинета, получало `new`; прямой перенос в эти шаги она тоже принимала.
--
--  - триггер BEFORE INSERT OR UPDATE OF target_country, pipeline_stage: у дела Китая `new` и `shortlist` записываются
--    как `documents` (дело заведено с Китаем, страну указали позже, шаг перенесли напрямую);
--  - дела Китая, уже стоящие в этих шагах, переводятся в `documents`;
--  - досье ИИ-агента (382/386): дело Китая до доски (договор, передача в приёмную) стоит в первом шаге своей доски —
--    «Сбор документов», а не в «Новые», и это не `stage_mismatch`. Для других стран проверка прежняя.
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

-- Досье агента сравнивает этап с колонками доски (382/386): до доски ждёт «Новые», а у дела Китая это «Сбор документов».
-- Меняется одна строка сборщика; если её там нет ровно один раз, миграция отказывает.
DO $china_entry_stage_dossier$
DECLARE
  body TEXT := pg_get_functiondef(to_regprocedure('platform_private.ai_agent_case_dossier_build(uuid,uuid,integer)'));
  old_line CONSTANT TEXT := 'ELSE NOT (s.pipeline_stage = ANY (v_expected)) END;';
  new_line CONSTANT TEXT := 'ELSE NOT (s.pipeline_stage = ANY (v_expected)
    OR (v_country_code IS NOT DISTINCT FROM ''CN'' AND s.pipeline_stage = ''documents'' AND ''new'' = ANY (v_expected))) END;';
BEGIN
  IF body IS NULL OR (length(body) - length(replace(body, old_line, ''))) / length(old_line) <> 1 THEN
    RAISE EXCEPTION 'china_entry_stage_dossier_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, old_line, new_line);
END
$china_entry_stage_dossier$;

-- Уже стоящие дела Китая: следующий оставшийся шаг доски — «Сбор документов».
UPDATE platform.student_cases
SET pipeline_stage = 'documents', updated_at = clock_timestamp()
WHERE pipeline_stage IN ('new', 'shortlist')
  AND platform_private.study_country_from_text(target_country) = 'CN';

COMMIT;
