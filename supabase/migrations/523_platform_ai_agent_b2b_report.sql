-- 523 (номер временный): инструмент «B2B-партнёры» агента «Директор» (план исправлений ИИ-агентов 01.01.2027, п. 5.2.5).
-- НОМЕР ВРЕМЕННЫЙ: окончательный назначает ведущая сессия перед слиянием.
--
--   1. `b2b_board_v1` разделена на закрытое ядро (весь список партнёров без проверки прав) и прежнюю функцию экрана с той
--      же проверкой и тем же пределом 500: экран и агент считают одним кодом. Ядро берётся из ТЕКУЩЕГО тела, якоря ровно
--      один раз.
--   2. Новый инструмент `b2b_report` (только «Директор», не в запуске по событию): строки списка без имён, адресов и
--      текста писем (итоги по видам, этапам и «что ждёт человека» считает приложение теми же функциями, что экран), за
--      период — новые партнёры, кому писали и кто писал нам (`b2b_thread`, как «Ждут вас»), и лиды, переведённые на этап
--      «Сотрудничество» (те же входы в этап, что у воронки: `sales_stage_entries_v1`).
-- Ничего не включает и не отправляет.
BEGIN;

DO $abr_guard$
BEGIN
  IF to_regprocedure('platform.ai_agent_tool_b2b_report_v1(uuid,text,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'agent_b2b_report_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.b2b_board_v1(uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_board_core_v1(uuid,integer)') IS NOT NULL
    OR to_regprocedure('platform_private.b2b_thread(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.lead_is_partner(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.sales_stage_entries_v1(uuid,uuid[])') IS NULL
    OR to_regprocedure('platform_private.ai_agent_tool_begin(uuid,text,text,jsonb)') IS NULL
    OR to_regprocedure('platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'agent_b2b_report_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$abr_guard$;

-- Замена фрагмента тела функции: якорь обязан встретиться ровно один раз, иначе миграция падает.
CREATE FUNCTION pg_temp.abr_once(p_body TEXT, p_old TEXT, p_new TEXT, p_label TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  IF (length(p_body) - length(replace(p_body, p_old, ''))) <> length(p_old) THEN
    RAISE EXCEPTION 'agent_b2b_report_anchor_drift: %', p_label USING ERRCODE = '55000';
  END IF;
  RETURN replace(p_body, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. «Партнёры»: список — ядро без проверки прав, функция экрана — прежняя проверка и вызов ядра с пределом 500.
-- ---------------------------------------------------------------------------
DO $abr_board$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p WHERE p.oid = 'platform.b2b_board_v1(uuid)'::REGPROCEDURE;
  body := pg_temp.abr_once(body, $old$  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
$old$, $new$  -- Права проверил вызывающий (функция экрана или инструмент директора).
$new$, 'board.gate');
  body := pg_temp.abr_once(body, $old$ORDER BY x.updated_at DESC, x.id LIMIT 500) AS p$old$,
    $new$ORDER BY x.updated_at DESC, x.id LIMIT p_limit) AS p$new$, 'board.limit');
  EXECUTE 'CREATE FUNCTION platform_private.b2b_board_core_v1(p_organization_id UUID, p_limit INTEGER) RETURNS JSONB '
    || 'LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '''' AS ' || quote_literal(body);
END
$abr_board$;

CREATE OR REPLACE FUNCTION platform.b2b_board_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  RETURN platform_private.b2b_board_core_v1(p_organization_id, 500);
END
$$;

REVOKE ALL ON FUNCTION platform_private.b2b_board_core_v1(UUID, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON FUNCTION platform_private.b2b_board_core_v1(UUID, INTEGER) IS
  'Список «Партнёров» без проверки прав (p_limit NULL — все); зовут только b2b_board_v1 и инструмент агента b2b_report.';

-- ---------------------------------------------------------------------------
-- 2. b2b_report: только «Директор». Имён, адресов и текста писем в ответе нет.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_tool_b2b_report_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; v_from DATE; v_to DATE; v_from_ts TIMESTAMPTZ; v_to_ts TIMESTAMPTZ;
  v_board JSONB; v_out JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'b2b_report', p_args);
  IF a.key <> 'director' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_from := platform_private.ai_agent_arg_date(p_args, 'from');
  v_to := platform_private.ai_agent_arg_date(p_args, 'to');
  IF v_to < v_from OR v_to > v_from + 800 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_from_ts := v_from::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  v_to_ts := (v_to + 1)::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  v_board := platform_private.b2b_board_core_v1(p_organization_id, NULL);

  WITH
  partners AS MATERIALIZED (
    -- «Из почты»: карточку создала загрузка переписки (521), а не человек и не агент.
    SELECT p.id, p.created_at, EXISTS (SELECT 1 FROM platform.audit_events e
        WHERE e.organization_id = p.organization_id AND e.resource_type = 'b2b_partner' AND e.resource_id = p.id
          AND e.action = 'b2b.import' AND e.after_state ->> 'status' = 'created') AS from_mail
    FROM platform_private.b2b_partners p WHERE p.organization_id = p_organization_id),
  added AS (SELECT * FROM partners WHERE created_at >= v_from_ts AND created_at < v_to_ts),
  -- Сказанное друг другу (записанное, почта и привязанные чаты) — тот же расчёт, что у «Ждут вас».
  letters AS MATERIALIZED (
    SELECT p.id AS partner_id, t.direction, t.at
    FROM partners p CROSS JOIN LATERAL platform_private.b2b_thread(p_organization_id, p.id) t),
  in_period AS (SELECT * FROM letters WHERE at >= v_from_ts AND at < v_to_ts),
  -- Впервые: первое письмо партнёру и его первое письмо нам за всю переписку.
  firsts AS (SELECT partner_id, direction, min(at) AS at FROM letters GROUP BY partner_id, direction),
  -- Лиды, переведённые на «Сотрудничество»: те же входы в этап и тот же отбор (без тестовых и «Это партнёр»), что у воронки.
  moved AS (
    SELECT DISTINCT s.lead_id
    FROM platform_private.sales_stage_entries_v1(p_organization_id, NULL) s
    JOIN platform.leads l ON l.organization_id = p_organization_id AND l.id = s.lead_id
    WHERE s.stage_key = 'partnership' AND s.entered_at >= v_from_ts AND s.entered_at < v_to_ts
      AND NOT l.is_test AND NOT platform_private.lead_is_partner(p_organization_id, l.id))
  SELECT jsonb_build_object(
    'source', 'Раздел «Партнёры»; лиды «Сотрудничества» — воронка «Продажи»',
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', r -> 'kind', 'stage', r -> 'stage',
        'doNotContact', r -> 'doNotContact', 'pending', r -> 'pending', 'awaitingUs', r -> 'awaitingUs',
        'reminderDue', r -> 'reminderDue'))
      FROM jsonb_array_elements(v_board -> 'partners') AS r), '[]'::JSONB),
    'new_contacts_today', jsonb_build_object('count', v_board -> 'newToday', 'limit', v_board -> 'newLimit'),
    'in_period', jsonb_build_object(
      'added', jsonb_build_object(
        'count', (SELECT count(*) FROM added WHERE NOT from_mail),
        'loaded_from_mail', (SELECT count(*) FROM added WHERE from_mail)),
      'we_wrote', (SELECT jsonb_build_object('partners', count(DISTINCT partner_id), 'messages', count(*),
          'first_time', (SELECT count(*) FROM firsts f WHERE f.direction = 'out' AND f.at >= v_from_ts AND f.at < v_to_ts))
        FROM in_period WHERE direction = 'out'),
      'they_wrote', (SELECT jsonb_build_object('partners', count(DISTINCT partner_id), 'messages', count(*),
          'first_time', (SELECT count(*) FROM firsts f WHERE f.direction = 'in' AND f.at >= v_from_ts AND f.at < v_to_ts))
        FROM in_period WHERE direction = 'in')),
    'partnership_leads', jsonb_build_object('moved_in_period', (SELECT count(*) FROM moved)),
    'rule', 'Организации из «Партнёров» — не лиды и в продажах не считаются. Лиды на этапе «Сотрудничество» — лиды '
      || 'продаж: входят в новые и квалифицированные, как на «Маркетинге» и «Сегодня»; закрытые кнопкой «Это партнёр» '
      || 'не считаются нигде.',
    'notes', jsonb_build_array(
      'Итоги по видам и этапам — на сейчас, как в разделе «Партнёры». Когда партнёр получил этап, не записывается: '
        || 'сколько стало партнёрами за период, посчитать нельзя.',
      'Письма — по своим датам, в том числе из загруженной почты; черновики и заметки не считаются.')
  ) INTO v_out;
  RETURN v_out;
END
$$;

INSERT INTO platform_private.ai_agent_tool_schemas (tool, kind, audit, input_schema) VALUES
  ('b2b_report', 'read', 'none', $j${"type":"object","properties":{"from":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"First day of the period (YYYY-MM-DD)"},"to":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"Last day of the period (YYYY-MM-DD)"}},"required":["from","to"],"additionalProperties":false}$j$::jsonb);

REVOKE ALL ON FUNCTION platform.ai_agent_tool_b2b_report_v1(UUID, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_tool_b2b_report_v1(UUID, TEXT, JSONB) TO service_role;
COMMENT ON FUNCTION platform.ai_agent_tool_b2b_report_v1(UUID, TEXT, JSONB) IS
  'Только агент «director»: партнёры счётчиками (без имён, адресов и писем) и лиды, переведённые на «Сотрудничество».';

-- Отчёт по всей организации не относится ни к одному чату, лиду или делу: в запуске по событию закрыт.
DO $abr_scope$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE;
  body := pg_temp.abr_once(body, $old$  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;
$old$, $new$  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;

  IF p_tool = 'b2b_report' THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'report');
  END IF;
$new$, 'scope.b2b_report');
  EXECUTE 'CREATE OR REPLACE FUNCTION platform.ai_agent_mcp_scope_check_v1(p_organization_id UUID, p_agent_key TEXT, '
    || 'p_tool TEXT, p_args JSONB) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '''' AS '
    || quote_literal(body);
END
$abr_scope$;

-- ---------------------------------------------------------------------------
-- Проверка в конце: определитель, пустой search_path, права.
-- ---------------------------------------------------------------------------
DO $abr_verify$
DECLARE f REGPROCEDURE;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'platform.ai_agent_tool_b2b_report_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE,
    'platform.b2b_board_v1(uuid)'::REGPROCEDURE,
    'platform_private.b2b_board_core_v1(uuid,integer)'::REGPROCEDURE] LOOP
    IF (SELECT p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR NOT p.prosecdef
        FROM pg_catalog.pg_proc p WHERE p.oid = f) THEN
      RAISE EXCEPTION 'agent_b2b_report_verify_function: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'platform.ai_agent_tool_b2b_report_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE] LOOP
    IF NOT has_function_privilege('service_role', f::OID, 'EXECUTE')
      OR has_function_privilege('authenticated', f::OID, 'EXECUTE') OR has_function_privilege('anon', f::OID, 'EXECUTE')
      OR has_function_privilege('evo_ai_agent', f::OID, 'EXECUTE') THEN
      RAISE EXCEPTION 'agent_b2b_report_verify_tool_grant: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  f := 'platform_private.b2b_board_core_v1(uuid,integer)'::REGPROCEDURE;
  IF has_function_privilege('service_role', f::OID, 'EXECUTE') OR has_function_privilege('authenticated', f::OID, 'EXECUTE')
    OR has_function_privilege('anon', f::OID, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f::OID, 'EXECUTE') THEN
    RAISE EXCEPTION 'agent_b2b_report_verify_core_grant' USING ERRCODE = '55000';
  END IF;
  IF NOT has_function_privilege('authenticated', 'platform.b2b_board_v1(uuid)'::REGPROCEDURE::OID, 'EXECUTE') THEN
    RAISE EXCEPTION 'agent_b2b_report_verify_screen_grant' USING ERRCODE = '55000';
  END IF;
END
$abr_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
