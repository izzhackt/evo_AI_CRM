-- ============================================================
-- 386_platform_case_stage_from_board.sql
--
-- Доска — единственная правда о прогрессе дела (03.12.2026, задача владельца).
--
-- Зачем. Прогресс дела хранился дважды: колонка доски `student_cases.pipeline_stage` (187), которую двигают кураторы, и
-- `operational_stage`, который после 187 никто не двигает. Владелец видел «Документы» в CRM и «Приём, шаг 1» в кабинете.
-- 357 перевела колонку в этап кабинета прямо в теле `student_portal_overview_v2()` («дальний из двух»), а досье агентов
-- (382) читали сырой `operational_stage`: у 213 из 220 дел там `intake`, поэтому агент видел «приём дела» и флаг
-- «процесс и доска расходятся» у каждого дела в работе.
--
-- Правило теперь в одном месте — `platform_private.case_portal_stage(operational_stage, pipeline_stage)`:
--   * `operational_stage` на пути (intake … arrival_and_adaptation) — это только «дело в работе»: этап выводится из колонки
--     доски, сам `operational_stage` на него больше не влияет (раньше брался дальний из двух; на 03.12 ни у одного дела
--     `operational_stage` не стоит дальше `intake`, поэтому ответ кабинета не меняется ни у кого):
--       new → intake, shortlist → profile_and_route, documents → documents, ready_to_submit → applications,
--       awaiting_decision → decisions, confirmed / visa / predeparture → visa_and_predeparture, arrived → arrival_and_adaptation;
--   * любой другой `operational_stage` (договор, передача, анкета, завершено, закрыто, нестандартный) — жизненный цикл до
--     доски, отдаётся как есть.
-- TS-копия (`BOARD_TIMELINE_STAGE` в src/lib/portal/country-timeline.ts, нужна для выбора шага среди шагов одного этапа)
-- закрыта тестом расхождения с этой функцией (tests/portal-country-timeline.test.mjs).
--
-- Что читает функцию (замена проверенного фрагмента ТЕКУЩЕГО тела, каждый якорь ровно один раз, иначе миграция падает
-- `a386_anchor_drift:<функция>:<номер>`; CREATE OR REPLACE сохраняет владельца, SECURITY DEFINER, search_path и права):
--   1. `student_portal_overview_v2()` — выражение 357 заменено вызовом. Имя и тип колонки `operational_stage` прежние:
--      уже собранное приложение читает её без изменений.
--   2. `student_portal_cases()` и `student_portal_profile()` — та же колонка `operational_stage`, тот же вывод.
--   3. Досье агентов (382): слово этапа дела и флаг расхождения считаются от выведенного этапа (расхождение остаётся только
--      там, где дело ещё до доски — передано, анкета, договор — а карточку уже двигают); в `keys` добавлен `portal_stage`,
--      по нему приложение считает шаг пути. Сырые `keys.operational_stage` и `keys.pipeline_stage` остаются.
--   4. `set_student_case_closed_v1` — закрытие с исходом «Поступил» (`enrolled`) ставит карточку в колонку «Прибыл»
--      (`arrived`). Так кабинет доходит до последнего шага пути и у Китая, где колонки «Прибыл» на доске нет (уровень 1:
--      доска Китая показывает такое дело в последней колонке «Билеты & выезд»). Прежняя колонка пишется в журнал закрытия
--      (`before_state.pipeline_stage`); возврат дела в работу кладёт карточку обратно, если её переставило это закрытие.
--      Ответ функции не меняется. Импорт (`update_admissions_direct_case_v1`) колонку задаёт сам и не тронут.
--
-- Не тронуто (находки, не задачи — см. PR): флаги внимания `admissions_attention_flags` («Решения», «Визы», «Прибытие»)
-- по-прежнему смотрят на сырой `operational_stage` и поэтому молчат; плейбуки 137/138 (0 привязанных дел) и их ветки в
-- функциях; экраны сотрудников и инструменты агента `get_case` / `list_student_cases` / `get_client_card` отдают сырой
-- `operational_stage` рядом с `pipeline_stage`, как раньше.
--
-- Forward-only: повтор отказывает a386_already_applied. Файл самодостаточен: номер только в префиксе a386.
-- ============================================================

BEGIN;

DO $a386_guard$
BEGIN
  IF to_regprocedure('platform_private.case_portal_stage(text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'a386_already_applied';
  END IF;
  IF to_regprocedure('platform.student_portal_overview_v2()') IS NULL
    OR to_regprocedure('platform.student_portal_cases()') IS NULL
    OR to_regprocedure('platform.student_portal_profile()') IS NULL
    OR to_regprocedure('platform_private.ai_agent_case_dossier_build(uuid,uuid,integer)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_lead_dossier_build(uuid,uuid,integer)') IS NULL
    OR to_regprocedure('platform.set_student_case_closed_v1(uuid,uuid,bigint,boolean,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a386_prerequisite_missing';
  END IF;
END
$a386_guard$;

-- ---------------------------------------------------------------------------
-- 1. Этап дела из колонки доски — одно место.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.case_portal_stage(p_operational_stage TEXT, p_pipeline_stage TEXT)
RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_operational_stage IN ('intake', 'profile_and_route', 'documents', 'applications', 'decisions',
      'visa_and_predeparture', 'arrival_and_adaptation')
    THEN CASE p_pipeline_stage
      WHEN 'new' THEN 'intake'
      WHEN 'shortlist' THEN 'profile_and_route'
      WHEN 'documents' THEN 'documents'
      WHEN 'ready_to_submit' THEN 'applications'
      WHEN 'awaiting_decision' THEN 'decisions'
      WHEN 'confirmed' THEN 'visa_and_predeparture'
      WHEN 'visa' THEN 'visa_and_predeparture'
      WHEN 'predeparture' THEN 'visa_and_predeparture'
      WHEN 'arrived' THEN 'arrival_and_adaptation'
      ELSE p_operational_stage
    END
    ELSE p_operational_stage
  END
$$;

COMMENT ON FUNCTION platform_private.case_portal_stage(TEXT, TEXT) IS
  '386: этап дела для кабинета и агентов. Дело в работе — из колонки доски; до доски — жизненный цикл operational_stage.';

REVOKE ALL ON FUNCTION platform_private.case_portal_stage(TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- Замена проверенных фрагментов.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a386_patch(p_sig TEXT, p_tag TEXT, p_pairs TEXT[][]) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; n INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_sig));
  IF position('case_portal_stage' IN body) > 0 OR position('386:' IN body) > 0 THEN
    RAISE EXCEPTION 'a386_already_applied';
  END IF;
  FOR n IN 1 .. array_length(p_pairs, 1) LOOP
    IF (length(body) - length(replace(body, p_pairs[n][1], ''))) / length(p_pairs[n][1]) <> 1 THEN
      RAISE EXCEPTION 'a386_anchor_drift:%:%', p_tag, n;
    END IF;
    body := replace(body, p_pairs[n][1], p_pairs[n][2]);
  END LOOP;
  EXECUTE body;
END
$$;

-- 2. Обзор кабинета: выражение 357 (от его комментария до `END AS operational_stage,`) — вызовом функции.
DO $a386_overview$
DECLARE
  body TEXT := pg_get_functiondef('platform.student_portal_overview_v2()'::REGPROCEDURE);
  head CONSTANT TEXT := E'    -- 357: этап кабинета следует за колонкой доски (дальний из двух), см. заголовок миграции.\n';
  tail CONSTANT TEXT := E'    END AS operational_stage,\n';
  from_at INTEGER;
  to_at INTEGER;
BEGIN
  IF position('case_portal_stage' IN body) > 0 THEN
    RAISE EXCEPTION 'a386_already_applied';
  END IF;
  IF (length(body) - length(replace(body, head, ''))) / length(head) <> 1
    OR (length(body) - length(replace(body, tail, ''))) / length(tail) <> 1 THEN
    RAISE EXCEPTION 'a386_anchor_drift:overview:1';
  END IF;
  from_at := position(head IN body);
  to_at := position(tail IN body);
  IF to_at <= from_at THEN
    RAISE EXCEPTION 'a386_anchor_drift:overview:2';
  END IF;
  EXECUTE substr(body, 1, from_at - 1)
    || E'    -- 386: этап кабинета выводится из колонки доски в одном месте (platform_private.case_portal_stage).\n'
    || E'    platform_private.case_portal_stage(student_case.operational_stage, student_case.pipeline_stage) AS operational_stage,\n'
    || substr(body, to_at + length(tail));
END
$a386_overview$;

-- 3. Список дел и профиль кабинета: та же колонка, тот же вывод.
SELECT pg_temp.a386_patch('platform.student_portal_cases()', 'cases', ARRAY[
  ARRAY[E'    student_case.operational_stage,\n',
        E'    platform_private.case_portal_stage(student_case.operational_stage, student_case.pipeline_stage) AS operational_stage,\n']]);

SELECT pg_temp.a386_patch('platform.student_portal_profile()', 'profile', ARRAY[
  ARRAY[E'    student_case.operational_stage,\n',
        E'    platform_private.case_portal_stage(student_case.operational_stage, student_case.pipeline_stage) AS operational_stage,\n']]);

-- 4. Досье агентов (382): этап дела и флаг расхождения — от выведенного этапа; `keys.portal_stage` для шага пути.
SELECT pg_temp.a386_patch('platform_private.ai_agent_case_dossier_build(uuid,uuid,integer)', 'case_dossier', ARRAY[
  ARRAY[$o1$platform_private.ai_agent_dossier_word('process_stage', btrim(s.operational_stage))$o1$,
        $n1$platform_private.ai_agent_dossier_word('process_stage', platform_private.case_portal_stage(btrim(s.operational_stage), s.pipeline_stage))$n1$],
  ARRAY[$o2$platform_private.ai_agent_dossier_expected_boards(btrim(COALESCE(s.operational_stage, '')))$o2$,
        $n2$platform_private.ai_agent_dossier_expected_boards(platform_private.case_portal_stage(btrim(COALESCE(s.operational_stage, '')), s.pipeline_stage))$n2$],
  ARRAY[$o3$'Этап процесса (по плейбуку приёмной)'$o3$,
        $n3$'Этап дела (по колонке доски; до доски — передача, анкета, договор)'$n3$],
  ARRAY[$o4$'keys', jsonb_build_object('operational_stage', s.operational_stage, 'pipeline_stage', s.pipeline_stage,$o4$,
        $n4$'keys', jsonb_build_object('operational_stage', s.operational_stage, 'pipeline_stage', s.pipeline_stage,
      'portal_stage', platform_private.case_portal_stage(s.operational_stage, s.pipeline_stage),$n4$]]);

SELECT pg_temp.a386_patch('platform_private.ai_agent_lead_dossier_build(uuid,uuid,integer)', 'lead_dossier', ARRAY[
  ARRAY[$o1$platform_private.ai_agent_dossier_word('process_stage', v_case.operational_stage)$o1$,
        $n1$platform_private.ai_agent_dossier_word('process_stage', platform_private.case_portal_stage(v_case.operational_stage, v_case.pipeline_stage))$n1$]]);

-- 5. Закрытие «Поступил» ставит карточку в «Прибыл»; возврат в работу кладёт её обратно, если её переставило закрытие.
SELECT pg_temp.a386_patch('platform.set_student_case_closed_v1(uuid,uuid,bigint,boolean,text,text,uuid)', 'closure', ARRAY[
  ARRAY[E'  playbook_outcome TEXT;\n',
        E'  playbook_outcome TEXT;\n  new_pipeline_stage TEXT;\n'],
  ARRAY[$o2$    RAISE EXCEPTION 'case_closure_version_conflict' USING ERRCODE = 'PT409';
  END IF;
$o2$,
        $n2$    RAISE EXCEPTION 'case_closure_version_conflict' USING ERRCODE = 'PT409';
  END IF;

  -- 386: доска — единственная правда о прогрессе. «Поступил» ставит карточку в последнюю колонку «Прибыл», чтобы кабинет
  -- дошёл до последнего шага пути (у Китая колонки «Прибыл» на доске нет). Возврат в работу кладёт карточку в колонку
  -- до закрытия, только если её переставило последнее закрытие (журнал закрытия хранит прежнюю колонку).
  new_pipeline_stage := c.pipeline_stage;
  IF p_closed AND p_outcome = 'enrolled' THEN
    new_pipeline_stage := 'arrived';
  ELSIF NOT p_closed AND c.pipeline_stage = 'arrived' THEN
    SELECT COALESCE(CASE WHEN e.after_state ->> 'pipeline_stage' = 'arrived'
        AND e.before_state ->> 'pipeline_stage' IN ('new', 'shortlist', 'documents', 'ready_to_submit',
          'awaiting_decision', 'confirmed', 'visa', 'predeparture')
        THEN e.before_state ->> 'pipeline_stage' END, c.pipeline_stage)
      INTO new_pipeline_stage
    FROM platform.audit_events AS e
    WHERE e.organization_id = c.organization_id AND e.resource_type = 'student_case' AND e.resource_id = c.id
      AND e.action = 'case.lifecycle.change' AND e.after_state ->> 'case_state' = 'closed'
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT 1;
    new_pipeline_stage := COALESCE(new_pipeline_stage, c.pipeline_stage);
  END IF;
$n2$],
  ARRAY[E'    admissions_version = sc.admissions_version + 1\n  WHERE sc.organization_id = c.organization_id AND sc.id = c.id\n',
        E'    pipeline_stage = new_pipeline_stage,\n    admissions_version = sc.admissions_version + 1\n  WHERE sc.organization_id = c.organization_id AND sc.id = c.id\n'],
  ARRAY[$o4$    jsonb_build_object('case_state', c.state::TEXT, 'closed_at', c.closed_at,
      'admissions_version', c.admissions_version::TEXT),
$o4$,
        $n4$    jsonb_build_object('case_state', c.state::TEXT, 'closed_at', c.closed_at,
      'admissions_version', c.admissions_version::TEXT)
      || CASE WHEN changed.pipeline_stage IS DISTINCT FROM c.pipeline_stage
        THEN jsonb_build_object('pipeline_stage', c.pipeline_stage) ELSE '{}'::JSONB END,
$n4$],
  ARRAY[$o5$      'admissions_version', changed.admissions_version::TEXT),
    CASE WHEN p_closed THEN 'Case finished' ELSE 'Case returned to work' END,$o5$,
        $n5$      'admissions_version', changed.admissions_version::TEXT)
      || CASE WHEN changed.pipeline_stage IS DISTINCT FROM c.pipeline_stage
        THEN jsonb_build_object('pipeline_stage', changed.pipeline_stage) ELSE '{}'::JSONB END,
    CASE WHEN p_closed THEN 'Case finished' ELSE 'Case returned to work' END,$n5$]]);

COMMIT;
