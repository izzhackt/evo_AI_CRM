-- 528 (номер временный): инструмент «expenses_report» у агента «Директор» (задача владельца 01.01.2027): расходы компании по
-- категориям и валютам из того же ядра, что экран «Расходы», против прошлого периода: целые месяцы сравниваются с прошлыми
-- целыми, остальное — с периодом той же длины. Без контрагентов, описаний и имён: персональные выплаты не отдаются. В
-- запуске по событию закрыт. Только чтение.
BEGIN;

DO $er_guard$
BEGIN
  IF to_regprocedure('platform.ai_agent_tool_expenses_report_v1(uuid,text,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'agent_expenses_report_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.company_expenses_summary_core_v1(uuid,date,date,uuid,text,text)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_tool_begin(uuid,text,text,jsonb)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_arg_date(jsonb,text)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_money(numeric)') IS NULL
    OR to_regprocedure('platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'agent_expenses_report_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$er_guard$;

CREATE FUNCTION platform.ai_agent_tool_expenses_report_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; v_from DATE; v_to DATE; v_prev_from DATE; v_prev_to DATE; v_now JSONB; v_was JSONB;
  v_out JSONB; v_months INTEGER;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'expenses_report', p_args);
  IF a.key <> 'director' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_from := platform_private.ai_agent_arg_date(p_args, 'from');
  v_to := platform_private.ai_agent_arg_date(p_args, 'to');
  IF v_from < DATE '2020-01-01' OR v_to < v_from OR v_to - v_from > 365 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  -- Прошлый период — сразу перед этим. Целые месяцы сравниваются с прошлыми целыми (у декабря это ноябрь, а не 31 день до
  -- 1 декабря, куда попали бы и расходы 31 октября), остальное — с периодом той же длины.
  v_prev_to := v_from - 1;
  IF v_from = date_trunc('month', v_from::TIMESTAMP)::DATE
    AND v_to = (date_trunc('month', v_to::TIMESTAMP) + INTERVAL '1 month - 1 day')::DATE THEN
    v_months := ((EXTRACT(YEAR FROM v_to) - EXTRACT(YEAR FROM v_from)) * 12 + EXTRACT(MONTH FROM v_to)
      - EXTRACT(MONTH FROM v_from) + 1)::INTEGER;
    v_prev_from := (v_from - make_interval(months => v_months))::DATE;
  ELSE
    v_prev_from := v_prev_to - (v_to - v_from);
  END IF;
  v_now := platform_private.company_expenses_summary_core_v1(p_organization_id, v_from, v_to);
  v_was := platform_private.company_expenses_summary_core_v1(p_organization_id, v_prev_from, v_prev_to);

  WITH rows AS (
    SELECT p.period, r.value AS x FROM (VALUES (1, v_now), (0, v_was)) AS p(period, core),
      jsonb_array_elements(p.core -> 'by_category') AS r(value)
  ), cells AS (
    SELECT (x ->> 'category_id')::UUID AS category_id, x ->> 'currency' AS currency,
      sum((x ->> 'amount_minor')::NUMERIC) FILTER (WHERE period = 1) AS amount,
      sum((x ->> 'amount_minor')::NUMERIC) FILTER (WHERE period = 0) AS previous
    FROM rows GROUP BY 1, 2
  ), categories AS (
    SELECT c.code, c.label, c.sort_order, jsonb_agg(jsonb_build_object('currency', g.currency,
        'amount', platform_private.ai_agent_money(g.amount), 'previous_amount', platform_private.ai_agent_money(g.previous))
        ORDER BY g.currency) AS amounts
    FROM cells g JOIN platform_private.company_expense_categories c
      ON c.organization_id = p_organization_id AND c.id = g.category_id
    GROUP BY c.id, c.code, c.label, c.sort_order
  ), totals AS (
    SELECT currency, sum(amount) AS amount, sum(previous) AS previous FROM cells GROUP BY currency
  )
  SELECT jsonb_build_object(
    'source', 'Финансы → Расходы',
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'previous_period', jsonb_build_object('from', v_prev_from, 'to', v_prev_to),
    'by_category', COALESCE((SELECT jsonb_agg(jsonb_build_object('category', k.code, 'label', k.label, 'amounts', k.amounts)
        ORDER BY k.sort_order, k.label) FROM categories k), '[]'::JSONB),
    'totals', COALESCE((SELECT jsonb_agg(jsonb_build_object('currency', t.currency,
        'amount', platform_private.ai_agent_money(t.amount), 'previous_amount', platform_private.ai_agent_money(t.previous))
        ORDER BY t.currency) FROM totals t), '[]'::JSONB),
    'total_kgs', jsonb_build_object(
      'amount', platform_private.ai_agent_money((v_now ->> 'total_kgs_minor')::NUMERIC),
      'previous_amount', platform_private.ai_agent_money((v_was ->> 'total_kgs_minor')::NUMERIC),
      'without_rate_currencies', v_now -> 'currencies_without_rate',
      'previous_without_rate_currencies', v_was -> 'currencies_without_rate'),
    'entries', (v_now ->> 'entries')::BIGINT,
    'previous_entries', (v_was ->> 'entries')::BIGINT,
    'categories_without_entries', COALESCE((SELECT jsonb_agg(c.label ORDER BY c.sort_order, c.label)
      FROM platform_private.company_expense_categories c
      WHERE c.organization_id = p_organization_id AND c.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_now -> 'by_category') AS r(value)
          WHERE (r.value ->> 'category_id')::UUID = c.id)), '[]'::JSONB),
    'notes', jsonb_build_array('Расход за несколько дней разделён по дням своего периода.',
      'Сюда входит только то, что внесено в журнал.'))
  INTO v_out;
  RETURN v_out;
END
$$;

INSERT INTO platform_private.ai_agent_tool_schemas (tool, kind, audit, input_schema) VALUES
  ('expenses_report', 'read', 'none', $j${"type":"object","properties":{"from":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"First day of the period (YYYY-MM-DD)"},"to":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"Last day of the period (YYYY-MM-DD)"}},"required":["from","to"],"additionalProperties":false}$j$::jsonb);

REVOKE ALL ON FUNCTION platform.ai_agent_tool_expenses_report_v1(UUID, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_tool_expenses_report_v1(UUID, TEXT, JSONB) TO service_role;
COMMENT ON FUNCTION platform.ai_agent_tool_expenses_report_v1(UUID, TEXT, JSONB) IS
  'Только агент «director»: расходы компании по категориям и валютам, без контрагентов и имён.';

-- Запуск по событию читает только свой диалог, лид или дело: расходов компании в нём нет.
DO $er_scope$
DECLARE body TEXT; anchor TEXT := $a$  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;
$a$;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE;
  IF length(body) - length(replace(body, anchor, '')) <> length(anchor) THEN
    RAISE EXCEPTION 'agent_expenses_report_anchor_drift' USING ERRCODE = '55000';
  END IF;
  body := replace(body, anchor, anchor || $n$
  IF p_tool = 'expenses_report' THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'report');
  END IF;
$n$);
  EXECUTE 'CREATE OR REPLACE FUNCTION platform.ai_agent_mcp_scope_check_v1(p_organization_id UUID, p_agent_key TEXT, '
    || 'p_tool TEXT, p_args JSONB) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '''' AS '
    || quote_literal(body);
END
$er_scope$;

DO $er_verify$
DECLARE f REGPROCEDURE;
BEGIN
  FOREACH f IN ARRAY ARRAY['platform.ai_agent_tool_expenses_report_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE] LOOP
    IF (SELECT p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR NOT p.prosecdef
          FROM pg_catalog.pg_proc p WHERE p.oid = f)
      OR NOT has_function_privilege('service_role', f::OID, 'EXECUTE')
      OR has_function_privilege('authenticated', f::OID, 'EXECUTE') OR has_function_privilege('anon', f::OID, 'EXECUTE')
      OR has_function_privilege('evo_ai_agent', f::OID, 'EXECUTE') THEN
      RAISE EXCEPTION 'agent_expenses_report_verify: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$er_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
