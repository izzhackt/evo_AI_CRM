\set ON_ERROR_STOP on
-- Boundary suite for the «expenses_report» tool of «Директор». Runs right after its migration, matched by name, in one
-- transaction that is rolled back. Synthetic data only: no provider, no network, no real person, number or sum.
--
-- Proves: the tool gives the journal screen's totals by category and currency (an expense over several days split by days)
-- against the previous months for whole months and the previous same-length period otherwise, names categories without
-- entries and each period's currencies without an EVO rate, never gives a counterparty, a description or a name, only the
-- director calls it, only service_role executes it, and an event run cannot reach it.
BEGIN;

SET LOCAL TIME ZONE 'UTC';
DO $er_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$er_auth_role$;

\echo AI_AGENT_EXPENSES_REPORT_SUITE_START

CREATE FUNCTION pg_temp.er_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.er_id(INTEGER) TO authenticated;
CREATE FUNCTION pg_temp.er_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'ER526: %', message; END IF;
END
$$;
-- The statement under a role and claims: {"ok": result} or {"error": SQLSTATE, "message": text}.
CREATE FUNCTION pg_temp.er_call(p_role TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', p_role)::TEXT, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    result := jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.er_tool(p_agent TEXT, p_args JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.er_call('service_role',
    format('platform.ai_agent_tool_expenses_report_v1(%L::UUID, %L, %L::JSONB)', pg_temp.er_id(1), p_agent, p_args))
$$;

-- ---------------------------------------------------------------------------
-- Fixture: one organization, one administrator, the director and sales agents on.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.er_id(1), 'ER526 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.er_id(101), 'er526-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.er_id(201), pg_temp.er_id(101), 'ER526 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.er_id(301), pg_temp.er_id(1), pg_temp.er_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
SELECT platform_private.company_expense_categories_seed(pg_temp.er_id(1));
SELECT platform_private.ai_agents_ensure_rows(pg_temp.er_id(1));

SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.er_id(1) AND key IN ('director', 'sales');

-- December 2026 against November; amounts and rates are invented.
CREATE FUNCTION pg_temp.er_expense(n INTEGER, p_code TEXT, p_paid DATE, p_amount BIGINT, p_currency TEXT, p_kgs BIGINT,
  p_cancelled BOOLEAN DEFAULT FALSE, p_start DATE DEFAULT NULL, p_end DATE DEFAULT NULL) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.company_expenses(id, organization_id, request_id, category_id, paid_on, period_start, period_end,
    amount_minor, currency, fx_rate_to_kgs, amount_kgs_minor, counterparty, description, source, created_by,
    cancel_id, cancel_request_id, cancelled_at, cancelled_by, cancel_reason)
  SELECT pg_temp.er_id(1000 + n), pg_temp.er_id(1), pg_temp.er_id(2000 + n), c.id, p_paid, coalesce(p_start, p_paid),
    coalesce(p_end, p_paid), p_amount, p_currency,
    CASE WHEN p_kgs IS NOT NULL THEN round(p_kgs::NUMERIC / p_amount, 4) END, p_kgs,
    'ER526 Secret Person', 'ER526 secret payout note', 'manual', pg_temp.er_id(301),
    CASE WHEN p_cancelled THEN pg_temp.er_id(3000 + n) END, CASE WHEN p_cancelled THEN pg_temp.er_id(4000 + n) END,
    CASE WHEN p_cancelled THEN statement_timestamp() END, CASE WHEN p_cancelled THEN pg_temp.er_id(301) END,
    CASE WHEN p_cancelled THEN 'entered twice' END
  FROM platform_private.company_expense_categories c WHERE c.organization_id = pg_temp.er_id(1) AND c.code = p_code
$$;
SELECT pg_temp.er_expense(1, 'marketing', DATE '2026-12-05', 35000, 'USD', 3062500);
SELECT pg_temp.er_expense(2, 'services', DATE '2026-12-10', 12000, 'USD', 1050000);
SELECT pg_temp.er_expense(3, 'rent', DATE '2026-12-01', 9000000, 'KGS', 9000000);
SELECT pg_temp.er_expense(4, 'events', DATE '2026-12-20', 150000, 'CNY', NULL);
SELECT pg_temp.er_expense(5, 'rent', DATE '2026-12-02', 500, 'KGS', 500, TRUE);
SELECT pg_temp.er_expense(6, 'marketing', DATE '2026-11-10', 30000, 'USD', 2625000);
SELECT pg_temp.er_expense(7, 'payroll', DATE '2026-11-30', 5000000, 'KGS', 5000000);
SELECT pg_temp.er_expense(8, 'payroll', DATE '2026-10-31', 777, 'KGS', 777);
-- 14 days over the turn of a month: 10 days in January, 4 in February.
SELECT pg_temp.er_expense(9, 'services', DATE '2027-01-20', 14000, 'USD', 1225000, FALSE, DATE '2027-01-22', DATE '2027-02-04');
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE er_dec AS SELECT pg_temp.er_tool('director', '{"from":"2026-12-01","to":"2026-12-31"}') AS r;
SELECT pg_temp.er_assert((SELECT r #>> '{ok,previous_period,from}' = '2026-11-01' AND r #>> '{ok,previous_period,to}' = '2026-11-30' FROM er_dec),
  'a whole month is compared with the whole month before it');
SELECT pg_temp.er_assert((SELECT r #> '{ok,totals}' = '[
    {"currency":"CNY","amount":"1500.00","previous_amount":"0.00"},
    {"currency":"KGS","amount":"90000.00","previous_amount":"50000.00"},
    {"currency":"USD","amount":"470.00","previous_amount":"300.00"}]'::JSONB FROM er_dec), 'totals per currency, both periods; the cancelled and the older entry are out');
SELECT pg_temp.er_assert((SELECT r #> '{ok,total_kgs}' = '{"amount":"131125.00","previous_amount":"76250.00",
    "without_rate_currencies":["CNY"],"previous_without_rate_currencies":[]}'::JSONB FROM er_dec),
  'soms at the rate of entry; each period names its own currencies without a rate');
SELECT pg_temp.er_assert((SELECT r #>> '{ok,entries}' = '4' AND r #>> '{ok,previous_entries}' = '2' FROM er_dec), 'counts of live entries');
SELECT pg_temp.er_assert((SELECT jsonb_agg(c.value ->> 'category' ORDER BY c.ordinality) = '["marketing","services","payroll","rent","events"]'::JSONB
    FROM er_dec, jsonb_array_elements(er_dec.r #> '{ok,by_category}') WITH ORDINALITY AS c(value, ordinality)), 'categories in their order');
SELECT pg_temp.er_assert((SELECT c.value -> 'amounts' = '[{"currency":"KGS","amount":"0.00","previous_amount":"50000.00"}]'::JSONB
    FROM er_dec, jsonb_array_elements(er_dec.r #> '{ok,by_category}') c WHERE c.value ->> 'category' = 'payroll'),
  'a category only in the previous period shows zero now');
SELECT pg_temp.er_assert((SELECT r #> '{ok,categories_without_entries}' = '["Зарплаты и бонусы","Налоги и банковские комиссии","Комиссии партнёрам и выплаты вузам","Прочее"]'::JSONB FROM er_dec),
  'categories with nothing entered in the period are named');
SELECT pg_temp.er_assert((SELECT strpos(r::TEXT, 'Secret') = 0 AND strpos(r::TEXT, 'secret') = 0 AND strpos(r::TEXT, 'ER526 Admin') = 0 FROM er_dec),
  'no counterparty, description or name leaves the tool');
-- A range inside a month keeps the same length; quarters and years move by whole months.
SELECT pg_temp.er_assert((SELECT r #>> '{ok,previous_period,from}' = '2026-11-02' AND r #>> '{ok,previous_period,to}' = '2026-12-01'
  FROM (SELECT pg_temp.er_tool('director', '{"from":"2026-12-02","to":"2026-12-31"}') AS r) x), 'a part of a month keeps its length');
SELECT pg_temp.er_assert((SELECT r #>> '{ok,previous_period,from}' = '2026-07-01' AND r #>> '{ok,previous_period,to}' = '2026-09-30'
  FROM (SELECT pg_temp.er_tool('director', '{"from":"2026-10-01","to":"2026-12-31"}') AS r) x), 'a quarter against the quarter before');
CREATE TEMP TABLE er_jan AS SELECT pg_temp.er_tool('director', '{"from":"2027-01-01","to":"2027-01-31"}') AS r;
SELECT pg_temp.er_assert((SELECT r #> '{ok,total_kgs}' = '{"amount":"8750.00","previous_amount":"131125.00",
    "without_rate_currencies":[],"previous_without_rate_currencies":["CNY"]}'::JSONB FROM er_jan),
  'January counts its ten days; December had the currency without a rate');
-- The same numbers as the journal screen, read as the administrator.
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.er_id(101),
  'claims', jsonb_build_object('sub', pg_temp.er_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS er_admin \gset
SELECT set_config('request.jwt.claims', :'er_admin', TRUE) IS NOT NULL AS er_cfg \gset
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE er_screen AS SELECT platform.company_expenses_journal_v1(pg_temp.er_id(1), DATE '2027-02-01', DATE '2027-02-28') AS j;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE) IS NOT NULL AS er_cfg \gset
CREATE TEMP TABLE er_feb AS SELECT pg_temp.er_tool('director', '{"from":"2027-02-01","to":"2027-02-28"}') AS r;
SELECT pg_temp.er_assert((SELECT r #>> '{ok,previous_period,from}' = '2027-01-01' AND r #>> '{ok,previous_period,to}' = '2027-01-31'
    AND r #> '{ok,totals}' = '[{"currency":"USD","amount":"40.00","previous_amount":"100.00"}]'::JSONB
    AND r #>> '{ok,total_kgs,amount}' = '3500.00' FROM er_feb), 'February counts its four days against all of January');
SELECT pg_temp.er_assert((SELECT j #>> '{summary,totals,0,currency}' = 'USD' AND j #>> '{summary,totals,0,amount_minor}' = '4000'
    AND j #>> '{summary,total_kgs_minor}' = '350000' FROM er_screen), 'the screen counts the same four days');
SELECT pg_temp.er_assert(pg_temp.er_tool('director', '{"from":"2025-12-31","to":"2026-12-31"}') #>> '{ok,entries}' = '7'
  AND pg_temp.er_tool('director', '{"from":"2025-12-30","to":"2026-12-31"}') ->> 'error' = '22023'
  AND pg_temp.er_tool('director', '{"from":"2026-12-02","to":"2026-12-01"}') ->> 'error' = '22023'
  AND pg_temp.er_tool('director', '{"from":"2026-02-30","to":"2026-12-01"}') ->> 'error' = '22023'
  AND pg_temp.er_tool('director', '{"from":"2026-12-01"}') ->> 'error' = '22023',
  'at most 366 days, real dates, both ends');
SELECT pg_temp.er_assert(pg_temp.er_tool('sales', '{"from":"2026-12-01","to":"2026-12-31"}') ->> 'error' = '42501'
  AND pg_temp.er_call('authenticated', format('platform.ai_agent_tool_expenses_report_v1(%L::UUID, ''director'', ''{"from":"2026-12-01","to":"2026-12-31"}'')',
    pg_temp.er_id(1))) ->> 'error' = '42501', 'only the director, only through service_role');
UPDATE platform_private.ai_agents SET enabled = FALSE WHERE organization_id = pg_temp.er_id(1) AND key = 'director';
SELECT pg_temp.er_assert(pg_temp.er_tool('director', '{"from":"2026-12-01","to":"2026-12-31"}') ->> 'message' = 'agent_disabled',
  'a switched-off agent reads nothing');

-- An event run cannot reach the company's expenses.
SELECT pg_temp.er_assert((pg_temp.er_call('service_role', format('platform.ai_agent_mcp_scope_check_v1(%L::UUID, ''director'', ''expenses_report'', ''{}''::JSONB)',
  pg_temp.er_id(1))) #>> '{ok,scoped}') = 'false', 'no event: open');
INSERT INTO platform_private.ai_agent_runs(organization_id, agent_key, trigger_kind, status, trigger_ref)
VALUES (pg_temp.er_id(1), 'director', 'whatsapp_inbound', 'running', pg_temp.er_id(5001));
SELECT pg_temp.er_assert(pg_temp.er_call('service_role', format('platform.ai_agent_mcp_scope_check_v1(%L::UUID, ''director'', ''expenses_report'', ''{}''::JSONB)',
  pg_temp.er_id(1))) #> '{ok}' = '{"scoped":true,"allowed":false,"reason":"report"}'::JSONB, 'an event run reached the expenses report');

\echo AI_AGENT_EXPENSES_REPORT_SUITE_PASSED
ROLLBACK;
