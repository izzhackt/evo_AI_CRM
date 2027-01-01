-- Отчёт «Маркетинга» для агента «Директор» (01.01.2027). Номер временный: окончательный даст ведущая сессия при слиянии.
--
-- Числа «Директора» и экрана «Маркетинг» считает одно ядро. Функция экрана platform.marketing_overview_v1 делится на
-- закрытое ядро platform_private.marketing_overview_core_v1 (тело той же функции без проверки прав) и прежнюю обёртку:
-- админ, период, счёт договоров отчёта продаж. Тело ядра берётся из базы с проверкой каждого заменяемого куска, чтобы
-- изменения соседей не потерялись. Инструмент platform.ai_agent_tool_marketing_report_v1 — только «Директору», только
-- service_role, без личных данных лидов; в запуске по событию (заявка сайта, входящее сообщение) закрыт.

BEGIN;

DO $amr_guard$
BEGIN
  IF to_regprocedure('platform_private.marketing_overview_core_v1(uuid,date,date,bigint)') IS NOT NULL
    OR to_regprocedure('platform.ai_agent_tool_marketing_report_v1(uuid,text,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'amr_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.marketing_overview_v1(date,date)') IS NULL
    OR to_regprocedure('platform_private.marketing_cohort(uuid,date,date)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_tool_begin(uuid,text,text,jsonb)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_arg_date(jsonb,text)') IS NULL
    OR to_regprocedure('platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'amr_prerequisites_missing' USING ERRCODE = '55000';
  END IF;
END
$amr_guard$;

-- Кусок текста обязан встречаться ровно один раз: тогда замена не может молча ничего не сделать или задеть лишнее.
CREATE FUNCTION pg_temp.amr_once(p_body TEXT, p_old TEXT, p_new TEXT, p_label TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  IF (length(p_body) - length(replace(p_body, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'amr_fragment_not_found: %', p_label USING ERRCODE = '55000';
  END IF;
  RETURN replace(p_body, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Ядро обзора и прежняя функция экрана поверх него.
-- ---------------------------------------------------------------------------
DO $amr_core$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO body FROM pg_proc p WHERE p.oid = 'platform.marketing_overview_v1(date,date)'::REGPROCEDURE;
  body := pg_temp.amr_once(body, $old$  SELECT * INTO actor FROM platform_private.marketing_admin_actor();$old$,
    $new$  SELECT p_organization_id AS organization_id INTO actor;$new$, 'actor');
  body := pg_temp.amr_once(body,
    $old$report_sales:=(platform.staff_sales_count_v1(actor.organization_id,p_from,p_to)->>'sales')::BIGINT;$old$,
    $new$report_sales:=p_report_sales;$new$, 'report sales');
  EXECUTE 'CREATE FUNCTION platform_private.marketing_overview_core_v1(p_organization_id UUID, p_from DATE, p_to DATE, '
    || 'p_report_sales BIGINT) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '''' AS '
    || quote_literal(body);
END
$amr_core$;

CREATE OR REPLACE FUNCTION platform.marketing_overview_v1(p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE actor RECORD; report_sales BIGINT;
BEGIN
  SELECT * INTO actor FROM platform_private.marketing_admin_actor();
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_from < DATE '1900-01-01' OR p_to > DATE '2100-12-31'
    OR p_to - p_from > 365 THEN RAISE EXCEPTION 'marketing_period_invalid' USING ERRCODE = '22023'; END IF;
  report_sales := (platform.staff_sales_count_v1(actor.organization_id, p_from, p_to) ->> 'sales')::BIGINT;
  RETURN platform_private.marketing_overview_core_v1(actor.organization_id, p_from, p_to, report_sales);
END
$fn$;

-- ---------------------------------------------------------------------------
-- 2. Инструмент «Директора».
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.ai_agent_tool_schemas (tool, kind, audit, input_schema) VALUES
  ('marketing_report', 'read', 'none', $j${"type":"object","properties":{"from":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"First day of the period (YYYY-MM-DD)"},"to":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"Last day of the period (YYYY-MM-DD)"}},"required":["from","to"],"additionalProperties":false}$j$::jsonb);

CREATE FUNCTION platform.ai_agent_tool_marketing_report_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  a platform_private.ai_agents;
  v_from DATE;
  v_to DATE;
  v_sales BIGINT;
  v_overview JSONB;
  v_campaigns JSONB;
  v_omitted BIGINT;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'marketing_report', p_args);
  IF a.key <> 'director' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_from := platform_private.ai_agent_arg_date(p_args, 'from');
  v_to := platform_private.ai_agent_arg_date(p_args, 'to');
  IF v_from IS NULL OR v_to IS NULL OR v_from > v_to OR v_from < DATE '1900-01-01' OR v_to > DATE '2100-12-31'
    OR v_to - v_from > 365 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  -- Договоры по дате договора, как в отчёте продаж; «Директор» видит всю организацию.
  SELECT count(*) INTO v_sales FROM platform_private.sales_register r
    WHERE r.organization_id = p_organization_id AND NOT r.archived AND r.withdrawal_kind IS NULL
      AND NULLIF(r.fields ->> 'signing_date', '')::DATE BETWEEN v_from AND v_to;
  v_overview := platform_private.marketing_overview_core_v1(p_organization_id, v_from, v_to, v_sales);
  -- Кампании (метка utm из ссылки сайта) той же выборки лидов, что у обзора; названия сравниваются без регистра. Метки
  -- приходят от посетителей сайта, поэтому первыми идут кампании с записанным расходом: предел их не отрежет.
  WITH funded AS (
    SELECT lower(btrim(s ->> 'campaign')) AS key FROM jsonb_array_elements(v_overview #> '{spend,inside_period}') AS s
  ), tagged AS (
    SELECT lower(btrim(c.campaign)) AS key, min(btrim(c.campaign)) AS campaign, count(*) AS leads,
      count(*) FILTER (WHERE c.contract_signed_on IS NOT NULL) AS contract
    FROM platform_private.marketing_cohort(p_organization_id, v_from, v_to) AS c
    WHERE btrim(c.campaign) <> ''
    GROUP BY lower(btrim(c.campaign))
  ), shown AS (
    SELECT t.* FROM tagged AS t
    ORDER BY EXISTS (SELECT 1 FROM funded AS f WHERE f.key = t.key) DESC, t.leads DESC, t.campaign
    LIMIT 50
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('campaign', s.campaign, 'leads', s.leads, 'leads_with_contract', s.contract)
      ORDER BY s.leads DESC, s.campaign), '[]'::JSONB),
    (SELECT count(*) FROM tagged) - count(*)
    INTO v_campaigns, v_omitted
    FROM shown AS s;
  RETURN v_overview || jsonb_build_object('campaigns', v_campaigns, 'campaigns_omitted', v_omitted);
END
$fn$;

-- ---------------------------------------------------------------------------
-- 3. Запуск по событию не получает отчёт по всей организации (кусок проверки 420, соседние правки остаются).
-- ---------------------------------------------------------------------------
DO $amr_scope$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO body FROM pg_proc p
    WHERE p.oid = 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE;
  body := pg_temp.amr_once(body, $old$  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;
$old$, $new$  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;

  -- Отчёт «Маркетинга» по всей организации — по расписанию и вручную, не по событию.
  IF p_tool = 'marketing_report' THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'report');
  END IF;
$new$, 'scope check');
  EXECUTE 'CREATE OR REPLACE FUNCTION platform.ai_agent_mcp_scope_check_v1(p_organization_id UUID, p_agent_key TEXT, '
    || 'p_tool TEXT, p_args JSONB) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '''' AS '
    || quote_literal(body);
END
$amr_scope$;

-- ---------------------------------------------------------------------------
-- 4. Права: ядро закрыто всем ролям API, инструмент — только service_role (как остальные инструменты агентов).
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION platform_private.marketing_overview_core_v1(UUID, DATE, DATE, BIGINT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform.ai_agent_tool_marketing_report_v1(UUID, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_tool_marketing_report_v1(UUID, TEXT, JSONB) TO service_role;

DO $amr_verify$
DECLARE f REGPROCEDURE;
BEGIN
  IF has_function_privilege('authenticated', 'platform_private.marketing_overview_core_v1(uuid,date,date,bigint)', 'EXECUTE')
    OR has_function_privilege('service_role', 'platform_private.marketing_overview_core_v1(uuid,date,date,bigint)', 'EXECUTE')
    OR has_function_privilege('anon', 'platform.ai_agent_tool_marketing_report_v1(uuid,text,jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'platform.ai_agent_tool_marketing_report_v1(uuid,text,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'platform.ai_agent_tool_marketing_report_v1(uuid,text,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'platform.marketing_overview_v1(date,date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'amr_verify_grants' USING ERRCODE = '55000';
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'platform_private.marketing_overview_core_v1(uuid,date,date,bigint)'::REGPROCEDURE,
    'platform.marketing_overview_v1(date,date)'::REGPROCEDURE,
    'platform.ai_agent_tool_marketing_report_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = f AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']) THEN
      RAISE EXCEPTION 'amr_verify_definer: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  -- Обёртка экрана зовёт ядро от имени своего владельца: ядро другой роли сломало бы экран («нет прав»).
  IF (SELECT count(DISTINCT p.proowner) FROM pg_proc p WHERE p.oid IN (
      'platform.marketing_overview_v1(date,date)'::REGPROCEDURE,
      'platform_private.marketing_overview_core_v1(uuid,date,date,bigint)'::REGPROCEDURE)) <> 1 THEN
    RAISE EXCEPTION 'amr_verify_owner' USING ERRCODE = '55000';
  END IF;
END
$amr_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
