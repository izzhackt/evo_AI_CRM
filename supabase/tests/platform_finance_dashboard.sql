\set ON_ERROR_STOP on
-- Boundary suite for «Финансовый отчёт»: the debts, the month's money and the payment schedule (owner 31.12.2026). Runs on the
-- real chain right after the *_platform_finance_dashboard.sql migration inside one transaction that is rolled back. Synthetic
-- organizations, members (roles made through the REAL staff_role_* commands), cases, payments and sales report rows; no real
-- person or amount.
--
-- Proves:
--  1. finance_schedule_v1 posture: SECURITY DEFINER, STABLE, empty search_path, EXECUTE for authenticated only; the Admin and
--     finance.read.full over the organization read it, the debts and the month; scope own, a sales reader, a Student, another
--     organization and no organization are refused (42501). The case-link helper stays private;
--  2. «Получено» counts once the money of a lead with a closed AND an open case: the sale joins one case (the open one; the
--     closed one when it carries the same fee; never one closed before the sale was signed). The debts keep the rows of 523:
--     the case with the fee and the fee-less one both show. Without a lead link nothing is guessed: a phone or a name shared by
--     two cases keeps the sale a row of its own, one case still matches; a closed case's unpaid fee is a debt. A returning
--     client: the old paid contract stays on its closed case, the new sale's debt shows on the new case;
--  3. the debts carry totals per destination country, the month's money a split by country; currencies are never added;
--  4. the schedule: only active cases; overdue is a due date before today (today itself is not overdue); expected is today plus
--     30 days; undated and later rows are apart; paid and archived rows are out; the talk list is overdue plus due within 7 days,
--     oldest first; nothing is written.
BEGIN;
DO $fd_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$fd_auth_role$;

\echo FINANCE_DASHBOARD_SUITE_START

CREATE FUNCTION pg_temp.fd_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('fda50000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.fd_id(INTEGER) TO authenticated;
CREATE FUNCTION pg_temp.fd_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'FD: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.fd_call(p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE TEMP TABLE fd_claims(actor INTEGER PRIMARY KEY, claims TEXT);
-- The three reads: actor, organization number (0 = NULL organization).
CREATE FUNCTION pg_temp.fd_debts(p_actor INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.fd_call((SELECT claims FROM fd_claims WHERE actor = p_actor),
    format('SELECT platform.student_debts_v2(%L)', CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.fd_id(p_org) END))
$$;
CREATE FUNCTION pg_temp.fd_received(p_actor INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.fd_call((SELECT claims FROM fd_claims WHERE actor = p_actor),
    format('SELECT platform.reports_month_received_v1(%L, 2026, 12)', CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.fd_id(p_org) END))
$$;
CREATE FUNCTION pg_temp.fd_schedule(p_actor INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.fd_call((SELECT claims FROM fd_claims WHERE actor = p_actor),
    format('SELECT platform.finance_schedule_v1(%L, DATE %L)', CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.fd_id(p_org) END, '2026-12-31'))
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1 and 2.
--   actor 1 org 1 Admin (system admin)      actor 2 org 1 accountant: finance.read.full, scope organization
--   actor 3 org 1 finance.read.full, scope own   actor 4 org 1 sales report reader (lead.read, sales.register.read)
--   actor 5 org 1 Student                   actor 6 org 1 member without a role (the curator of the cases)
--   actor 7 org 2 Admin (system admin)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE fd_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO fd_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (3, 1, NULL, FALSE), (4, 1, NULL, FALSE),
  (5, 1, 'student', FALSE), (6, 1, NULL, FALSE), (7, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.fd_id(1), 'FD Fictional organization', 'active'), (pg_temp.fd_id(2), 'FD Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.fd_id(100 + n), 'fd-' || n || '@example.invalid', '{}'::JSONB FROM fd_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.fd_id(200 + n), pg_temp.fd_id(100 + n), 'FD Actor ' || n, 'active', 1 FROM fd_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.fd_id(300 + a.n), pg_temp.fd_id(a.org), pg_temp.fd_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM fd_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.fd_id(300 + n) FROM fd_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.fd_id(401), pg_temp.fd_id(1), 'organization', pg_temp.fd_id(1), 1),
  (pg_temp.fd_id(402), pg_temp.fd_id(2), 'organization', pg_temp.fd_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.fd_id(1), pg_temp.fd_id(301), pg_temp.fd_id(401), 1, 1, TRUE, 'system', 'FD synthetic scope', pg_temp.fd_id(601)),
  (pg_temp.fd_id(2), pg_temp.fd_id(307), pg_temp.fd_id(402), 1, 1, TRUE, 'system', 'FD synthetic scope', pg_temp.fd_id(602));

CREATE TEMP TABLE fd_roles(role_id UUID PRIMARY KEY, org INTEGER, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO fd_roles VALUES
  (pg_temp.fd_id(1101), 1, 'Full finance', '["finance.read.full"]', 1110),
  (pg_temp.fd_id(1102), 1, 'Sales report', '["lead.read", "sales.register.read"]', 1120);
CREATE TEMP TABLE fd_grants(org INTEGER, actor INTEGER, role_id UUID, scope JSONB);
INSERT INTO fd_grants VALUES
  (1, 2, pg_temp.fd_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.fd_id(1)::TEXT, 'resourceKind', NULL)),
  (1, 3, pg_temp.fd_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
  (1, 4, pg_temp.fd_id(1102), jsonb_build_object('kind', 'organization', 'key', pg_temp.fd_id(1)::TEXT, 'resourceKind', NULL));
CREATE TEMP TABLE fd_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id IN (pg_temp.fd_id(1), pg_temp.fd_id(2));
GRANT SELECT ON fd_roles, fd_grants, fd_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.fd_id(101),
  'claims', jsonb_build_object('sub', pg_temp.fd_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS fd_admin1_setup \gset
SELECT set_config('fd.admin1', :'fd_admin1_setup', TRUE) IS NOT NULL AS fd_cfg \gset
DO $fd_roles_setup$
DECLARE r RECORD; g RECORD; published JSONB; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB; saved TEXT;
BEGIN
  saved := current_setting('request.jwt.claims', TRUE);
  FOR r IN SELECT * FROM fd_roles ORDER BY request_base LOOP
    PERFORM set_config('request.jwt.claims', current_setting('fd.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM platform.staff_role_command(pg_temp.fd_id(r.org), r.role_id, 0, 'create',
      jsonb_build_object('label', 'FD ' || r.label, 'description', 'Finance dashboard synthetic role', 'permissionKeys', r.keys),
      'FD create role', pg_temp.fd_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.fd_id(r.org), r.role_id, 1,
      platform.staff_role_impact(pg_temp.fd_id(r.org), r.role_id, 1) ->> 'impactFingerprint',
      'FD publish role', pg_temp.fd_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
    EXECUTE 'RESET ROLE';
  END LOOP;
  FOR g IN SELECT DISTINCT org, actor FROM fd_grants ORDER BY org, actor LOOP
    PERFORM set_config('request.jwt.claims', current_setting('fd.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT jsonb_agg(jsonb_build_object('roleId', x.role_id, 'scope', x.scope) ORDER BY x.role_id),
      jsonb_agg(jsonb_build_object('roleId', x.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> x.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY x.role_id)
      INTO items, bindings FROM fd_grants x WHERE x.org = g.org AND x.actor = g.actor;
    PERFORM platform.staff_role_assignments_save(pg_temp.fd_id(g.org), pg_temp.fd_id(300 + g.actor),
      (SELECT access_version FROM fd_versions WHERE membership_id = pg_temp.fd_id(300 + g.actor)), items, bindings,
      'FD grant role', pg_temp.fd_id(2000 + g.actor));
    EXECUTE 'RESET ROLE';
  END LOOP;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
END
$fd_roles_setup$;
INSERT INTO fd_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.fd_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.fd_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM fd_actors a;

-- Cases, obligations, payments and sales as direct rows (the suite proves the reads, not the write paths; triggers are off).
SET LOCAL session_replication_role = replica;
CREATE FUNCTION pg_temp.fd_case(p_n INTEGER, p_name TEXT, p_country TEXT, p_state TEXT, p_lead INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.fd_id(500000 + p_n), pg_temp.fd_id(1), 'student_case', pg_temp.fd_id(p_n), 1);
  INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at,
    closed_at, canonical_lead_id, current_scope_id, current_scope_version)
  VALUES (pg_temp.fd_id(p_n), pg_temp.fd_id(1), pg_temp.fd_id(302), pg_temp.fd_id(306), 'synthetic:fd:' || p_n, p_name,
    p_country, 'Bachelor', 'Engineering', 'contract_confirmed', p_state::platform.student_case_state,
    TIMESTAMPTZ '2026-09-11 11:00+06' + make_interval(days => p_n),
    CASE WHEN p_state = 'closed' THEN TIMESTAMPTZ '2026-11-30 11:00+06' END,
    pg_temp.fd_id(900000 + p_lead), pg_temp.fd_id(500000 + p_n), 1);
END
$$;
CREATE FUNCTION pg_temp.fd_obligation(p_n INTEGER, p_case INTEGER, p_amount BIGINT, p_currency TEXT, p_paid BIGINT, p_due DATE,
  p_category TEXT DEFAULT 'evo_service_fee', p_archived BOOLEAN DEFAULT FALSE) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency, due_at,
    next_action, total_paid_minor, total_refunded_minor, created_by_membership_id, archived_at)
  VALUES (pg_temp.fd_id(600000 + p_n), pg_temp.fd_id(1), pg_temp.fd_id(p_case), 'FD tranche ' || p_n,
    p_category::platform.obligation_category, p_amount, p_currency,
    CASE WHEN p_due IS NULL THEN NULL ELSE (p_due::TEXT || ' 00:00+06')::TIMESTAMPTZ END, NULL, p_paid, 0, pg_temp.fd_id(302),
    CASE WHEN p_archived THEN TIMESTAMPTZ '2026-12-01 10:00+06' END);
END
$$;
CREATE FUNCTION pg_temp.fd_event(p_n INTEGER, p_obligation INTEGER, p_case INTEGER, p_amount BIGINT, p_currency TEXT, p_at TIMESTAMPTZ) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_event_records(id, organization_id, student_case_id, payment_obligation_id, event_type, amount_minor,
    currency, occurred_at, source_key, actor_membership_id, request_id)
  VALUES (pg_temp.fd_id(700000 + p_n), pg_temp.fd_id(1), pg_temp.fd_id(p_case), pg_temp.fd_id(600000 + p_obligation), 'payment',
    p_amount, p_currency, p_at, 'fd-synthetic', pg_temp.fd_id(302), pg_temp.fd_id(800000 + p_n));
END
$$;
CREATE FUNCTION pg_temp.fd_phone(p_case INTEGER, p_key TEXT, p_value TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.fd_id(1), pg_temp.fd_id(p_case), pg_temp.fd_id(950000 + p_case), p_key, p_value, 'needs_review', 1);
END
$$;
CREATE FUNCTION pg_temp.fd_sale(p_n INTEGER, p_lead INTEGER, p_fields JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, linked_lead_id)
  VALUES (pg_temp.fd_id(980000 + p_n), pg_temp.fd_id(1), DATE '2026-12-01', 'manual', p_fields,
    CASE WHEN p_lead IS NULL THEN NULL ELSE pg_temp.fd_id(900000 + p_lead) END);
END
$$;

-- One lead, a closed and an open case (the double count of the owner's complaint).
SELECT pg_temp.fd_case(1, 'FD Student Two Cases', 'CN', 'closed', 1);
SELECT pg_temp.fd_case(2, 'FD Student Two Cases', 'CN', 'active', 1);
-- Two cases under two leads with one phone, and two with one name: the sale without a lead is not guessed onto either.
SELECT pg_temp.fd_case(3, 'FD Phone Twice', 'MY', 'closed', 3);
SELECT pg_temp.fd_case(4, 'FD Phone Twice', 'MY', 'active', 4);
SELECT pg_temp.fd_case(5, 'FD Name Twice', 'IT', 'closed', 5);
SELECT pg_temp.fd_case(6, 'FD Name Twice', 'IT', 'active', 6);
-- Siblings: two names, one parent's phone.
SELECT pg_temp.fd_case(7, 'FD Sibling A', 'CN', 'active', 7);
SELECT pg_temp.fd_case(8, 'FD Sibling B', 'CN', 'active', 8);
-- A closed case that still owes.
SELECT pg_temp.fd_case(9, 'FD Closed Debtor', 'CN', 'closed', 9);
-- One lead: the fee stayed on the closed case, the new one has none yet.
SELECT pg_temp.fd_case(10, 'FD Fee On Closed', 'CN', 'closed', 10);
SELECT pg_temp.fd_case(11, 'FD Fee On Closed', 'CN', 'active', 10);
-- One lead: an old contract paid and closed, then a new sale of the same price signed after the closure.
SELECT pg_temp.fd_case(12, 'FD New Contract', 'CN', 'closed', 12);
SELECT pg_temp.fd_case(13, 'FD New Contract', 'CN', 'active', 12);
-- A phone of one case only: it still finds it.
SELECT pg_temp.fd_case(14, 'FD Phone Once', 'CN', 'active', 14);
SELECT pg_temp.fd_phone(3, 'mobile_phone', '+996700000001');
SELECT pg_temp.fd_phone(4, 'mobile_phone', '+996 700 000 001');
SELECT pg_temp.fd_phone(7, 'mother_mobile_phone', '+996555000111');
SELECT pg_temp.fd_phone(8, 'mother_mobile_phone', '+996555000111');
SELECT pg_temp.fd_phone(14, 'mobile_phone', '+996700000014');

SELECT pg_temp.fd_obligation(1, 2, 100000, 'USD', 40000, DATE '2026-12-20');
SELECT pg_temp.fd_obligation(2, 4, 50000, 'USD', 0, DATE '2027-01-05');
SELECT pg_temp.fd_obligation(3, 6, 30000, 'EUR', 0, DATE '2027-01-25');
SELECT pg_temp.fd_obligation(4, 7, 20000, 'USD', 0, NULL);
SELECT pg_temp.fd_obligation(5, 8, 10000, 'USD', 0, DATE '2027-03-01');
SELECT pg_temp.fd_obligation(6, 9, 100000, 'USD', 0, DATE '2026-01-01');
SELECT pg_temp.fd_obligation(7, 7, 5000, 'USD', 5000, DATE '2026-11-01');
SELECT pg_temp.fd_obligation(8, 7, 7000, 'USD', 0, DATE '2026-12-01', 'evo_service_fee', TRUE);
SELECT pg_temp.fd_obligation(9, 8, 3000, 'USD', 0, DATE '2026-12-31');
SELECT pg_temp.fd_obligation(10, 4, 1000, 'USD', 0, DATE '2026-12-25', 'third_party_cost');
SELECT pg_temp.fd_obligation(11, 10, 100000, 'USD', 0, DATE '2026-10-05');
SELECT pg_temp.fd_obligation(12, 12, 300000, 'USD', 300000, DATE '2026-09-25');
SELECT pg_temp.fd_obligation(13, 14, 20000, 'USD', 0, DATE '2027-06-01');
SELECT pg_temp.fd_event(1, 1, 2, 40000, 'USD', TIMESTAMPTZ '2026-12-12 12:00+06');
SELECT pg_temp.fd_event(2, 7, 7, 5000, 'USD', TIMESTAMPTZ '2026-11-02 12:00+06');
SELECT pg_temp.fd_event(3, 12, 12, 300000, 'USD', TIMESTAMPTZ '2026-09-20 12:00+06');

SELECT pg_temp.fd_sale(1, 1, '{"applicant_name":"FD Student Two Cases","signing_date":"2026-12-12","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":40000,"paid_currency":"USD"}');
SELECT pg_temp.fd_sale(2, NULL, '{"applicant_name":"FD Phone Twice","phone":"0700 000 001","signing_date":"2026-12-15","service_cost_minor":50000,"service_cost_currency":"USD","paid_minor":20000,"paid_currency":"USD"}');
SELECT pg_temp.fd_sale(3, NULL, '{"applicant_name":" fd  name TWICE ","signing_date":"2026-12-16","service_cost_minor":30000,"service_cost_currency":"EUR","paid_minor":0,"paid_currency":"EUR"}');
SELECT pg_temp.fd_sale(4, NULL, '{"applicant_name":"FD Sale Sibling","phone":"+996 555 000 111","country":"Италия","signing_date":"2026-12-17","service_cost_minor":50000,"service_cost_currency":"USD","paid_minor":5000,"paid_currency":"USD"}');
SELECT pg_temp.fd_sale(5, 10, '{"applicant_name":"FD Fee On Closed","signing_date":"2026-10-01","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":40000,"paid_currency":"USD"}');
SELECT pg_temp.fd_sale(6, 12, '{"applicant_name":"FD New Contract","signing_date":"2026-12-18","service_cost_minor":300000,"service_cost_currency":"USD","paid_minor":0,"paid_currency":"USD"}');
SELECT pg_temp.fd_sale(7, NULL, '{"applicant_name":"FD Phone Once","phone":"0700 000 014","signing_date":"2026-12-19","service_cost_minor":20000,"service_cost_currency":"USD","paid_minor":5000,"paid_currency":"USD"}');
INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id)
  VALUES (pg_temp.fd_id(1), 'USD', 87.5, pg_temp.fd_id(302));
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. Posture and access.
-- ---------------------------------------------------------------------------
SELECT pg_temp.fd_assert((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND p.provolatile = 's'
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
    FROM pg_proc p WHERE p.oid = 'platform.finance_schedule_v1(uuid,date)'::regprocedure)
  AND NOT has_function_privilege('authenticated', 'platform_private.sales_register_case_links(uuid)', 'EXECUTE'),
  'finance_schedule_v1: SECURITY DEFINER, STABLE, empty search_path, authenticated only; the case-link helper stays private');
SELECT pg_temp.fd_assert((SELECT bool_and(
      CASE WHEN actor IN (1, 2) THEN pg_temp.fd_schedule(actor) ->> 'error' IS NULL AND pg_temp.fd_debts(actor) ->> 'error' IS NULL
          AND pg_temp.fd_received(actor) ->> 'error' IS NULL
        ELSE pg_temp.fd_schedule(actor) ->> 'error' = '42501' AND pg_temp.fd_debts(actor) ->> 'error' = '42501'
          AND pg_temp.fd_received(actor) ->> 'error' = '42501' END)
    FROM (VALUES (1), (2), (3), (4), (5), (6), (7)) a(actor))
  AND pg_temp.fd_schedule(1, 0) ->> 'error' = '42501',
  'the Admin and the accountant read; scope own, a sales reader, a Student, a member without a role, another organization and no organization are refused');

CREATE TEMP TABLE fd_before AS SELECT (SELECT count(*) FROM platform.payment_events) events,
  (SELECT count(*) FROM platform.payment_obligations) obligations, (SELECT count(*) FROM platform_private.sales_register) sales;

-- ---------------------------------------------------------------------------
-- 2. A closed and an open case: one month's payment; the debts as 523 shows them.
-- ---------------------------------------------------------------------------
SELECT pg_temp.fd_debts(2)::TEXT AS fd_debts_json \gset
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'kind', r ->> 'case_id', r ->> 'currency', (r ->> 'paid_minor')::BIGINT,
      (r ->> 'debt_minor')::BIGINT) ORDER BY (r ->> 'debt_minor')::BIGINT DESC, r ->> 'currency', r ->> 'case_id')
    FROM jsonb_array_elements(:'fd_debts_json'::JSONB -> 'rows') r)
  = jsonb_build_array(
      jsonb_build_array('case', pg_temp.fd_id(13), 'USD', 0, 300000),
      jsonb_build_array('case', pg_temp.fd_id(9), 'USD', 0, 100000),
      jsonb_build_array('case', pg_temp.fd_id(1), 'USD', 40000, 60000),
      jsonb_build_array('case', pg_temp.fd_id(2), 'USD', 40000, 60000),
      jsonb_build_array('case', pg_temp.fd_id(10), 'USD', 40000, 60000),
      jsonb_build_array('case', pg_temp.fd_id(11), 'USD', 40000, 60000),
      jsonb_build_array('case', pg_temp.fd_id(4), 'USD', 0, 50000),
      jsonb_build_array('sale', NULL, 'USD', 5000, 45000),
      jsonb_build_array('case', pg_temp.fd_id(6), 'EUR', 0, 30000),
      jsonb_build_array('sale', NULL, 'EUR', 0, 30000),
      jsonb_build_array('sale', NULL, 'USD', 20000, 30000),
      jsonb_build_array('case', pg_temp.fd_id(7), 'USD', 5000, 20000),
      jsonb_build_array('case', pg_temp.fd_id(14), 'USD', 5000, 15000),
      jsonb_build_array('case', pg_temp.fd_id(8), 'USD', 0, 13000)),
  'debts keep the rows of 523 (a case with the fee and a fee-less one both show); two phone or name matches stay apart; a single match joins');
SELECT pg_temp.fd_assert(:'fd_debts_json'::JSONB -> 'totals'
  = '[{"currency":"EUR","cost_minor":60000,"paid_minor":0,"debt_minor":60000,"row_count":2},{"currency":"USD","cost_minor":1008000,"paid_minor":195000,"debt_minor":813000,"row_count":12}]'::JSONB,
  'totals per currency');
SELECT pg_temp.fd_assert((SELECT jsonb_agg(t ORDER BY (t ->> 'country') COLLATE "C", t ->> 'currency')
    FROM jsonb_array_elements(:'fd_debts_json'::JSONB -> 'country_totals') t)
  = '[{"country":"","currency":"EUR","debt_minor":30000,"row_count":1},{"country":"","currency":"USD","debt_minor":30000,"row_count":1},{"country":"CN","currency":"USD","debt_minor":688000,"row_count":9},{"country":"IT","currency":"EUR","debt_minor":30000,"row_count":1},{"country":"MY","currency":"USD","debt_minor":50000,"row_count":1},{"country":"Италия","currency":"USD","debt_minor":45000,"row_count":1}]'::JSONB,
  'debt totals per destination country');

SELECT pg_temp.fd_received(1)::TEXT AS fd_received_json \gset
SELECT pg_temp.fd_assert(:'fd_received_json'::JSONB -> 'totals'
  = '[{"currency":"USD","received_minor":"70000","student_count":4}]'::JSONB,
  'December: the sale and the open case''s payment are one (400 once); 200 and 50 of sales apart and 50 by phone');
SELECT pg_temp.fd_assert((SELECT jsonb_agg(t ORDER BY (t ->> 'country') COLLATE "C") FROM jsonb_array_elements(:'fd_received_json'::JSONB -> 'by_country') t)
  = '[{"country":"","currency":"USD","received_minor":"20000"},{"country":"CN","currency":"USD","received_minor":"45000"},{"country":"Италия","currency":"USD","received_minor":"5000"}]'::JSONB,
  'the month by country');

-- ---------------------------------------------------------------------------
-- 3. The schedule on 31.12.2026.
-- ---------------------------------------------------------------------------
SELECT pg_temp.fd_schedule(2)::TEXT AS fd_plan \gset
SELECT pg_temp.fd_assert((:'fd_plan'::JSONB ->> 'today') = '2026-12-31' AND (:'fd_plan'::JSONB ->> 'schema_version') = '1'
  AND (:'fd_plan'::JSONB ->> 'next_due_on') = '2026-12-31', 'the day and the next due date');
SELECT pg_temp.fd_assert(:'fd_plan'::JSONB -> 'totals'
  = '[{"currency":"EUR","overdue_minor":0,"overdue_students":0,"expected_minor":30000,"expected_students":1,"undated_minor":0,"undated_students":0},{"currency":"USD","overdue_minor":61000,"overdue_students":2,"expected_minor":53000,"expected_students":2,"undated_minor":20000,"undated_students":1}]'::JSONB,
  'overdue (before today, any category), expected in 30 days (today included), undated; closed, paid and archived rows are out');
SELECT pg_temp.fd_assert((SELECT jsonb_agg(t ORDER BY (t ->> 'country') COLLATE "C", t ->> 'currency') FROM jsonb_array_elements(:'fd_plan'::JSONB -> 'by_country') t)
  = '[{"country":"CN","currency":"USD","overdue_minor":60000,"expected_minor":3000},{"country":"IT","currency":"EUR","overdue_minor":0,"expected_minor":30000},{"country":"MY","currency":"USD","overdue_minor":1000,"expected_minor":50000}]'::JSONB,
  'the schedule by country');
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'case_id', r ->> 'due_on', (r ->> 'amount_minor')::BIGINT, r ->> 'curator'))
    FROM jsonb_array_elements(:'fd_plan'::JSONB -> 'talk') r)
  = jsonb_build_array(
      jsonb_build_array(pg_temp.fd_id(2), '2026-12-20', 60000, 'FD Actor 6'),
      jsonb_build_array(pg_temp.fd_id(4), '2026-12-25', 1000, 'FD Actor 6'),
      jsonb_build_array(pg_temp.fd_id(8), '2026-12-31', 3000, 'FD Actor 6'),
      jsonb_build_array(pg_temp.fd_id(4), '2027-01-05', 50000, 'FD Actor 6'))
  AND (:'fd_plan'::JSONB ->> 'talk_count') = '4',
  'talk: overdue first, then due within 7 days; the 25.01 and undated rows are not there');
SELECT pg_temp.fd_assert((:'fd_plan'::JSONB ->> 'overdue_students') = '2' AND (:'fd_plan'::JSONB ->> 'expected_students') = '3'
  AND (:'fd_plan'::JSONB -> 'rates' -> 0 ->> 'currency') = 'USD' AND (:'fd_plan'::JSONB -> 'rates' -> 0 ->> 'kgs_per_unit')::NUMERIC = 87.5,
  'students counted once across currencies; the EVO rate comes with the schedule');
SELECT pg_temp.fd_assert(pg_temp.fd_schedule(7, 2) -> 'totals' = '[]'::JSONB AND pg_temp.fd_schedule(7, 2) -> 'talk' = '[]'::JSONB,
  'the other organization sees none of organization 1');
SELECT pg_temp.fd_assert((SELECT events = (SELECT count(*) FROM platform.payment_events)
    AND obligations = (SELECT count(*) FROM platform.payment_obligations)
    AND sales = (SELECT count(*) FROM platform_private.sales_register) FROM fd_before), 'the reads changed nothing');

-- ---------------------------------------------------------------------------
-- 4. Old «SOM» and «KGS» are the same soms: one payment written both ways is counted once.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
SELECT pg_temp.fd_case(15, 'FD Soms', 'CN', 'active', 15);
SELECT pg_temp.fd_obligation(14, 15, 2000000, 'SOM', 2000000, NULL);
SELECT pg_temp.fd_event(4, 14, 15, 2000000, 'SOM', TIMESTAMPTZ '2026-12-22 12:00+06');
SELECT pg_temp.fd_sale(8, 15, '{"applicant_name":"FD Soms","signing_date":"2026-12-22","service_cost_minor":2000000,"service_cost_currency":"KGS","paid_minor":2000000,"paid_currency":"KGS"}');
-- The fee typed as SOM, the first payment only in the report, in KGS.
SELECT pg_temp.fd_case(16, 'FD Som Debtor', 'CN', 'active', 16);
SELECT pg_temp.fd_obligation(15, 16, 100000, 'SOM', 0, DATE '2026-12-01');
SELECT pg_temp.fd_sale(9, 16, '{"applicant_name":"FD Som Debtor","signing_date":"2026-11-10","service_cost_minor":100000,"service_cost_currency":"KGS","paid_minor":40000,"paid_currency":"KGS"}');
-- One lead, the SOM fee on the case closed after the contract was signed: the report row stays with that case.
SELECT pg_temp.fd_case(17, 'FD Som Closed', 'CN', 'closed', 17);
SELECT pg_temp.fd_case(18, 'FD Som Closed', 'CN', 'active', 17);
SELECT pg_temp.fd_obligation(16, 17, 100000, 'SOM', 0, NULL);
SELECT pg_temp.fd_sale(10, 17, '{"applicant_name":"FD Som Closed","signing_date":"2026-11-10","service_cost_minor":100000,"service_cost_currency":"KGS","paid_minor":0,"paid_currency":"KGS"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.fd_assert((SELECT jsonb_agg(t ORDER BY t ->> 'currency') FROM jsonb_array_elements(pg_temp.fd_received(1) -> 'totals') t)
  = '[{"currency":"KGS","received_minor":"2000000","student_count":1},{"currency":"USD","received_minor":"70000","student_count":4}]'::JSONB,
  'a case payment in SOM and the same money of the sale in KGS are counted once, as KGS');
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'currency', (r ->> 'paid_minor')::BIGINT, (r ->> 'debt_minor')::BIGINT))
    FROM jsonb_array_elements(pg_temp.fd_debts(2) -> 'rows') r WHERE r ->> 'case_id' = pg_temp.fd_id(16)::TEXT)
  = '[["KGS",40000,60000]]'::JSONB, 'a fee in SOM and the report payment in KGS meet in one debt row');
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(t ->> 'currency', (t ->> 'overdue_minor')::BIGINT))
    FROM jsonb_array_elements(pg_temp.fd_schedule(2) -> 'totals') t WHERE t ->> 'currency' IN ('KGS', 'SOM'))
  = '[["KGS",100000]]'::JSONB, 'the schedule names the soms KGS');
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'case_id', r ->> 'currency', (r ->> 'debt_minor')::BIGINT) ORDER BY r ->> 'case_id')
    FROM jsonb_array_elements(pg_temp.fd_debts(2) -> 'rows') r WHERE r ->> 'case_id' IN (pg_temp.fd_id(17)::TEXT, pg_temp.fd_id(18)::TEXT))
  = jsonb_build_array(jsonb_build_array(pg_temp.fd_id(17), 'KGS', 100000), jsonb_build_array(pg_temp.fd_id(18), 'KGS', 100000)),
  'a SOM fee case and the fee-less case of the same lead both show (523)');

-- ---------------------------------------------------------------------------
-- 5. A returning client: the old contract is paid on a case closed before the new sale was signed; the new case has no fee
--    yet. The new sale joins the new case, so its debt is not lost on the old paid one; its payment is counted once.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
SELECT pg_temp.fd_case(19, 'FD Returning', 'CN', 'closed', 19);
SELECT pg_temp.fd_case(20, 'FD Returning', 'CN', 'active', 19);
SELECT pg_temp.fd_obligation(17, 19, 40000, 'USD', 40000, NULL);
SELECT pg_temp.fd_event(5, 17, 19, 40000, 'USD', TIMESTAMPTZ '2026-10-01 12:00+06');
SELECT pg_temp.fd_sale(11, 19, '{"applicant_name":"FD Returning","signing_date":"2026-12-23","service_cost_minor":60000,"service_cost_currency":"USD","paid_minor":15000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'case_id', (r ->> 'paid_minor')::BIGINT, (r ->> 'debt_minor')::BIGINT))
    FROM jsonb_array_elements(pg_temp.fd_debts(2) -> 'rows') r WHERE r ->> 'case_id' IN (pg_temp.fd_id(19)::TEXT, pg_temp.fd_id(20)::TEXT))
  = jsonb_build_array(jsonb_build_array(pg_temp.fd_id(20), 15000, 45000)), 'a returning client''s new debt is on the new case');
SELECT pg_temp.fd_assert((SELECT case_id = pg_temp.fd_id(20) FROM platform_private.sales_register_case_links(pg_temp.fd_id(1))
    WHERE sale_id = pg_temp.fd_id(980011)), 'the month links the new sale to the new case');
SELECT pg_temp.fd_assert((SELECT t FROM jsonb_array_elements(pg_temp.fd_received(1) -> 'totals') t WHERE t ->> 'currency' = 'USD')
  = '{"currency":"USD","received_minor":"85000","student_count":5}'::JSONB, 'the returning client''s payment is counted once');

-- ---------------------------------------------------------------------------
-- 6. A closed case paid in full is the previous contract, even when it was closed on or after the signing day or the sale has
--    no signing date: the new sale joins the new case and its debt is shown there.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
SELECT pg_temp.fd_case(21, 'FD Paid Closed Later', 'CN', 'closed', 21);
SELECT pg_temp.fd_case(22, 'FD Paid Closed Later', 'CN', 'active', 21);
SELECT pg_temp.fd_case(23, 'FD Paid Closed Undated', 'CN', 'closed', 23);
SELECT pg_temp.fd_case(24, 'FD Paid Closed Undated', 'CN', 'active', 23);
SELECT pg_temp.fd_obligation(18, 21, 40000, 'USD', 40000, NULL);
SELECT pg_temp.fd_obligation(19, 23, 40000, 'USD', 40000, NULL);
SELECT pg_temp.fd_event(6, 18, 21, 40000, 'USD', TIMESTAMPTZ '2026-10-02 12:00+06');
SELECT pg_temp.fd_event(7, 19, 23, 40000, 'USD', TIMESTAMPTZ '2026-10-03 12:00+06');
SELECT pg_temp.fd_sale(12, 21, '{"applicant_name":"FD Paid Closed Later","signing_date":"2026-11-10","service_cost_minor":60000,"service_cost_currency":"USD","paid_minor":55000,"paid_currency":"USD"}');
SELECT pg_temp.fd_sale(13, 23, '{"applicant_name":"FD Paid Closed Undated","service_cost_minor":60000,"service_cost_currency":"USD","paid_minor":55000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(sale_id, case_id) ORDER BY sale_id)
    FROM platform_private.sales_register_case_links(pg_temp.fd_id(1)) WHERE sale_id IN (pg_temp.fd_id(980012), pg_temp.fd_id(980013)))
  = jsonb_build_array(jsonb_build_array(pg_temp.fd_id(980012), pg_temp.fd_id(22)), jsonb_build_array(pg_temp.fd_id(980013), pg_temp.fd_id(24))),
  'a paid closed case does not take the new sale');
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'case_id', (r ->> 'debt_minor')::BIGINT) ORDER BY r ->> 'case_id')
    FROM jsonb_array_elements(pg_temp.fd_debts(2) -> 'rows') r
    WHERE r ->> 'case_id' IN (pg_temp.fd_id(21)::TEXT, pg_temp.fd_id(22)::TEXT, pg_temp.fd_id(23)::TEXT, pg_temp.fd_id(24)::TEXT))
  = jsonb_build_array(jsonb_build_array(pg_temp.fd_id(22), 5000), jsonb_build_array(pg_temp.fd_id(24), 5000)), 'the new 5 000 debt is shown');

-- ---------------------------------------------------------------------------
-- 7. A long tail of old debts does not push today's payments out of the list of students to talk to.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
SELECT pg_temp.fd_case(100 + n, 'FD Old Debt ' || n, 'CN', 'active', 100 + n) FROM generate_series(1, 101) n;
SELECT pg_temp.fd_obligation(100 + n, 100 + n, 1000, 'USD', 0, DATE '2026-01-15') FROM generate_series(1, 101) n;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.fd_assert((SELECT count(*) FILTER (WHERE r ->> 'due_on' < '2026-12-31') = 100
      AND count(*) FILTER (WHERE r ->> 'due_on' >= '2026-12-31') = 2
    FROM jsonb_array_elements(pg_temp.fd_schedule(2) -> 'talk') r)
  AND (pg_temp.fd_schedule(2) ->> 'talk_count') = '106', 'old debts are cut at 100, today and the next days stay');

-- ---------------------------------------------------------------------------
-- 8. A payment due today and a later one of the same student are two rows, each with its own day.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
SELECT pg_temp.fd_case(220, 'FD Two Dates', 'CN', 'active', 220);
SELECT pg_temp.fd_obligation(220, 220, 10000, 'USD', 0, DATE '2026-12-31'), pg_temp.fd_obligation(221, 220, 50000, 'USD', 0, DATE '2027-01-05');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.fd_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'due_on', (r ->> 'amount_minor')::BIGINT) ORDER BY r ->> 'due_on')
    FROM jsonb_array_elements(pg_temp.fd_schedule(2) -> 'talk') r WHERE r ->> 'case_id' = pg_temp.fd_id(220)::TEXT)
  = '[["2026-12-31",10000],["2027-01-05",50000]]'::JSONB,
  'today''s 100 and the 500 five days later are not one sum dated today');

\echo FINANCE_DASHBOARD_SUITE_PASSED
ROLLBACK;
