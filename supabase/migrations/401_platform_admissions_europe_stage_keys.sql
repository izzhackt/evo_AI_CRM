-- 401: три новых шага «Воронки поступления» для досок Европы (решение владельца 05.12.2026: «для Италии — СБОР ДОКУМЕНТОВ,
-- ПОДАЧА, ОЖИДАНИЕ, ПРИГЛАШЕНИЕ, СТИПЕНДИЯ, DDV, ВИЗА, БИЛЕТ; для Чехии и Польши — ПОДАЧА, ЖИЛЬЕ, ВИЗА, МЕД СТРАХОВКА,
-- ПОДГОТОВКА К ВЫЛЕТУ»). Между «Поступление подтверждено» и «Оформление визы» у Италии два шага, которых нет среди
-- девяти ключей базы (187), а у Чехии и Польши — шаг между визой и подготовкой к выезду. Подписи шагов живут в файлах
-- src/content/pipelines/admissions/*.json; здесь только ключи и их место в общем порядке:
--
--   new, shortlist, documents, ready_to_submit, awaiting_decision, confirmed,
--   scholarship (Стипендия), ddv (DDV), visa, insurance (Мед. страховка), predeparture, arrived
--
-- Этап портала студента (case_portal_stage, 386) для трёх новых ключей — «виза и подготовка к отъезду», как у confirmed,
-- visa и predeparture: студент видит тот же этап, что и раньше. Слова для досье ИИ-агентов (382) — те же, что на доске.
--
--  a) CHECK student_cases_pipeline_stage_check: двенадцать ключей.
--  b) Списки ключей в телах функций (шаблон 399: каждый фрагмент обязан встретиться ровно столько раз, сколько ожидается,
--     иначе миграция падает): перемещение по доске (v1, v2), создание дела из CRM и из отчёта продаж, обновление дела
--     (импорт и сверка с amoCRM), закрытие и повторное открытие дела, очередь «Студенты» и её счётчики (порядок этапов).
--  c) case_portal_stage, ai_agent_dossier_expected_boards, ai_agent_dossier_word.
-- Ни одно дело не меняет шага: новые ключи появляются только когда сотрудник или сверка переводит дело в новую колонку.
-- Forward-only: повтор отказывает a401_already_applied.
BEGIN;

DO $a401_pre$
DECLARE def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
  WHERE conrelid = 'platform.student_cases'::REGCLASS AND conname = 'student_cases_pipeline_stage_check';
  IF def IS NULL THEN
    RAISE EXCEPTION 'a401_requires_187';
  END IF;
  IF position('scholarship' IN def) > 0 THEN
    RAISE EXCEPTION 'a401_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a401_pre$;

CREATE FUNCTION pg_temp.a401_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a401_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- a) Правило базы
-- ---------------------------------------------------------------------------
ALTER TABLE platform.student_cases DROP CONSTRAINT student_cases_pipeline_stage_check;
ALTER TABLE platform.student_cases ADD CONSTRAINT student_cases_pipeline_stage_check CHECK (pipeline_stage IN (
  'new', 'shortlist', 'documents', 'ready_to_submit', 'awaiting_decision', 'confirmed',
  'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived'));

-- ---------------------------------------------------------------------------
-- b) Списки ключей в функциях
-- ---------------------------------------------------------------------------
SELECT pg_temp.a401_replace('platform.move_case_pipeline_v1(uuid,uuid,text,boolean,uuid)',
  $old$'confirmed','visa','predeparture','arrived'$old$,
  $new$'confirmed','scholarship','ddv','visa','insurance','predeparture','arrived'$new$, 1);
SELECT pg_temp.a401_replace('platform.move_case_pipeline_v2(uuid,uuid,text,boolean,uuid,bigint)',
  $old$'confirmed','visa','predeparture','arrived'$old$,
  $new$'confirmed','scholarship','ddv','visa','insurance','predeparture','arrived'$new$, 1);

SELECT pg_temp.a401_replace('platform_private.create_admissions_student_case(uuid,uuid,uuid,jsonb,text,text,text)',
  $old$'confirmed', 'visa', 'predeparture', 'arrived'];$old$,
  $new$'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived'];$new$, 1);
SELECT pg_temp.a401_replace('platform_private.create_sales_report_student_case(uuid,uuid,uuid,uuid,jsonb,text,text,text)',
  $old$'confirmed', 'visa', 'predeparture', 'arrived'];$old$,
  $new$'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived'];$new$, 1);
SELECT pg_temp.a401_replace('platform.update_admissions_direct_case_v1(uuid,uuid,uuid,text,text,jsonb,text)',
  $old$'confirmed', 'visa', 'predeparture', 'arrived'];$old$,
  $new$'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived'];$new$, 1);

-- Повторное открытие дела, закрытого «Поступил»: шаг до «Прибыл» восстанавливается из журнала, если он рабочий.
SELECT pg_temp.a401_replace('platform.set_student_case_closed_v1(uuid,uuid,bigint,boolean,text,text,uuid)',
  $old$'awaiting_decision', 'confirmed', 'visa', 'predeparture')$old$,
  $new$'awaiting_decision', 'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture')$new$, 1);

-- Очередь «Студенты»: фильтр «Этап» и порядок этапов в счётчиках.
SELECT pg_temp.a401_replace('platform.staff_student_case_queue_v1(text,integer,text,text,text,uuid,text,text)',
  $old$'awaiting_decision', 'confirmed', 'visa', 'predeparture', 'arrived'))$old$,
  $new$'awaiting_decision', 'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived'))$new$, 1);
SELECT pg_temp.a401_replace('platform.staff_student_case_queue_counts_v1(text,text,uuid,text,text)',
  $old$'awaiting_decision', 'confirmed', 'visa', 'predeparture', 'arrived'))$old$,
  $new$'awaiting_decision', 'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived'))$new$, 1);
SELECT pg_temp.a401_replace('platform.staff_student_case_queue_counts_v1(text,text,uuid,text,text)',
  $old$'confirmed', 'visa', 'predeparture', 'arrived']::TEXT[]$old$,
  $new$'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived']::TEXT[]$new$, 1);

-- ---------------------------------------------------------------------------
-- c) Этап портала и досье агентов
-- ---------------------------------------------------------------------------
SELECT pg_temp.a401_replace('platform_private.case_portal_stage(text,text)',
  $old$WHEN 'visa' THEN 'visa_and_predeparture'$old$,
  $new$WHEN 'scholarship' THEN 'visa_and_predeparture'
      WHEN 'ddv' THEN 'visa_and_predeparture'
      WHEN 'visa' THEN 'visa_and_predeparture'
      WHEN 'insurance' THEN 'visa_and_predeparture'$new$, 1);
SELECT pg_temp.a401_replace('platform_private.ai_agent_dossier_expected_boards(text)',
  $old$ARRAY['confirmed', 'visa', 'predeparture']$old$,
  $new$ARRAY['confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture']$new$, 1);
SELECT pg_temp.a401_replace('platform_private.ai_agent_dossier_word(text,text)',
  $old$('board_column', 'visa', 'Оформление визы'),$old$,
  $new$('board_column', 'scholarship', 'Стипендия'),
    ('board_column', 'ddv', 'DDV'),
    ('board_column', 'visa', 'Оформление визы'),
    ('board_column', 'insurance', 'Мед. страховка'),$new$, 1);

COMMIT;
