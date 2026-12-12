\set ON_ERROR_STOP on
-- Boundary suite for migration 436 «Долги студентов» из двух источников (владелец 11.12.2026). Runs on the real chain right after-- 436 inside one transaction that is rolled back; the fixture is the 430 suite's (synthetic organizations, members, roles made through
-- the REAL staff_role_* commands) plus synthetic sales report rows, sale conditions and questionnaire phones. No real person or amount.
--
-- Proves:
--  1. the new function's posture: SECURITY DEFINER, STABLE, empty search_path, EXECUTE for authenticated only, one signature; the
--     Admin and finance.read.full over the organization read, the scope own, a sales reader, a Student and another organization are
--     refused (42501); student_debts_v1 is still there;
--  2. one student = one row in the contract currency: a som payment kept as its own «received» tranche is converted and subtracted
--     from the USD contract (no separate KGS row); a sale and its case are one row and the payment is the larger record, never the
--     sum; a sale finds its case by lead, by a unique phone, by a unique full name; a phone shared by two cases matches none; a case
--     without fees takes its cost from its sale; a sale without a case is its own row, the manager's contract amount wins over the
--     rate; withdrawn, archived and unknown-payment sales make no row; a case without sale conditions keeps the per-currency rows;
--  3. without a rate a payment is not subtracted and the row is flagged; setting the rate converts it; another organization never
--     mixes in; the read changes nothing.
BEGIN;
DO $t436_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$t436_auth_role$;

\echo T436_STUDENT_DEBTS_SUITE_START

CREATE FUNCTION pg_temp.t436_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('43600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.t436_id(INTEGER) TO authenticated;
CREATE FUNCTION pg_temp.t436_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'T436: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.t436_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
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
CREATE FUNCTION pg_temp.t436_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'error' $$;
CREATE TEMP TABLE t436_claims(actor INTEGER PRIMARY KEY, claims TEXT);
-- A read: actor, organization number (0 = NULL organization).
CREATE FUNCTION pg_temp.t436_read(p_actor INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t436_call('authenticated', (SELECT claims FROM t436_claims WHERE actor = p_actor),
    format('SELECT platform.student_debts_v2(%L)', CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.t436_id(p_org) END))
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1 and 2.
--   actor 1 org 1 Admin (system admin)      actor 2 org 1 accountant: finance.read.full, scope organization
--   actor 3 org 1 finance.read.full, scope own   actor 4 org 1 sales report reader (lead.read, sales.register.read)
--   actor 5 org 1 Student                   actor 6 org 1 member without a role (also the curator of the cases)
--   actor 7 org 2 Admin (system admin)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t436_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO t436_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (3, 1, NULL, FALSE), (4, 1, NULL, FALSE),
  (5, 1, 'student', FALSE), (6, 1, NULL, FALSE), (7, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.t436_id(1), 'T436 Fictional organization', 'active'), (pg_temp.t436_id(2), 'T436 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.t436_id(100 + n), 't436-' || n || '@example.invalid', '{}'::JSONB FROM t436_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.t436_id(200 + n), pg_temp.t436_id(100 + n), 'T436 Actor ' || n, 'active', 1 FROM t436_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.t436_id(300 + a.n), pg_temp.t436_id(a.org), pg_temp.t436_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM t436_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.t436_id(300 + n) FROM t436_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.t436_id(401), pg_temp.t436_id(1), 'organization', pg_temp.t436_id(1), 1),
  (pg_temp.t436_id(402), pg_temp.t436_id(2), 'organization', pg_temp.t436_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.t436_id(1), pg_temp.t436_id(301), pg_temp.t436_id(401), 1, 1, TRUE, 'system', 'T436 synthetic scope', pg_temp.t436_id(601)),
  (pg_temp.t436_id(2), pg_temp.t436_id(307), pg_temp.t436_id(402), 1, 1, TRUE, 'system', 'T436 synthetic scope', pg_temp.t436_id(602));

CREATE TEMP TABLE t436_roles(role_id UUID PRIMARY KEY, org INTEGER, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO t436_roles VALUES
  (pg_temp.t436_id(1101), 1, 'Full finance', '["finance.read.full"]', 1110),
  (pg_temp.t436_id(1102), 1, 'Sales report', '["lead.read", "sales.register.read"]', 1120);
CREATE TEMP TABLE t436_grants(org INTEGER, actor INTEGER, role_id UUID, scope JSONB);
INSERT INTO t436_grants VALUES
  (1, 2, pg_temp.t436_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.t436_id(1)::TEXT, 'resourceKind', NULL)),
  (1, 3, pg_temp.t436_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
  (1, 4, pg_temp.t436_id(1102), jsonb_build_object('kind', 'organization', 'key', pg_temp.t436_id(1)::TEXT, 'resourceKind', NULL));
CREATE TEMP TABLE t436_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id IN (pg_temp.t436_id(1), pg_temp.t436_id(2));
GRANT SELECT ON t436_roles, t436_grants, t436_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t436_id(101),
  'claims', jsonb_build_object('sub', pg_temp.t436_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS t436_admin1_setup \gset
SELECT set_config('t436.admin1', :'t436_admin1_setup', TRUE) IS NOT NULL AS t436_cfg \gset
DO $t436_roles$
DECLARE r RECORD; g RECORD; published JSONB; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB; saved TEXT;
BEGIN
  saved := current_setting('request.jwt.claims', TRUE);
  FOR r IN SELECT * FROM t436_roles ORDER BY request_base LOOP
    PERFORM set_config('request.jwt.claims', current_setting('t436.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM platform.staff_role_command(pg_temp.t436_id(r.org), r.role_id, 0, 'create',
      jsonb_build_object('label', 'T436 ' || r.label, 'description', 'Migration 436 synthetic role', 'permissionKeys', r.keys),
      'T436 create role', pg_temp.t436_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.t436_id(r.org), r.role_id, 1,
      platform.staff_role_impact(pg_temp.t436_id(r.org), r.role_id, 1) ->> 'impactFingerprint',
      'T436 publish role', pg_temp.t436_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
    EXECUTE 'RESET ROLE';
  END LOOP;
  FOR g IN SELECT DISTINCT org, actor FROM t436_grants ORDER BY org, actor LOOP
    PERFORM set_config('request.jwt.claims', current_setting('t436.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT jsonb_agg(jsonb_build_object('roleId', x.role_id, 'scope', x.scope) ORDER BY x.role_id),
      jsonb_agg(jsonb_build_object('roleId', x.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> x.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY x.role_id)
      INTO items, bindings FROM t436_grants x WHERE x.org = g.org AND x.actor = g.actor;
    PERFORM platform.staff_role_assignments_save(pg_temp.t436_id(g.org), pg_temp.t436_id(300 + g.actor),
      (SELECT access_version FROM t436_versions WHERE membership_id = pg_temp.t436_id(300 + g.actor)), items, bindings,
      'T436 grant role', pg_temp.t436_id(2000 + g.actor));
    EXECUTE 'RESET ROLE';
  END LOOP;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
END
$t436_roles$;
INSERT INTO t436_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t436_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.t436_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM t436_actors a;

-- Student cases, obligations and payments (direct rows: the suite proves the read, not the write path; triggers are off for these inserts).
SET LOCAL session_replication_role = replica;
CREATE FUNCTION pg_temp.t436_case(p_n INTEGER, p_org INTEGER, p_name TEXT, p_country TEXT, p_direction TEXT, p_curator INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.t436_id(500000 + p_n), pg_temp.t436_id(p_org), 'student_case', pg_temp.t436_id(p_n), 1);
  INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at,
    current_scope_id, current_scope_version)
  VALUES (pg_temp.t436_id(p_n), pg_temp.t436_id(p_org), pg_temp.t436_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END),
    CASE WHEN p_curator IS NULL THEN NULL ELSE pg_temp.t436_id(300 + p_curator) END,
    'synthetic:t436:' || p_n, p_name, p_country, 'Bachelor', p_direction, 'contract_confirmed',
    CASE WHEN p_curator IS NULL THEN 'pending' ELSE 'active' END::platform.student_case_state,
    CASE WHEN p_curator IS NULL THEN NULL ELSE TIMESTAMPTZ '2026-09-11 11:00+06' END,
    pg_temp.t436_id(500000 + p_n), 1);
END
$$;
CREATE FUNCTION pg_temp.t436_obligation(p_n INTEGER, p_case INTEGER, p_org INTEGER, p_amount BIGINT, p_currency TEXT, p_paid BIGINT, p_refunded BIGINT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency, due_at, next_action,
    total_paid_minor, total_refunded_minor, created_by_membership_id)
  VALUES (pg_temp.t436_id(600000 + p_n), pg_temp.t436_id(p_org), pg_temp.t436_id(p_case), 'T436 contract', 'evo_service_fee', p_amount, p_currency,
    '2026-09-12 10:00+06', 'T436 collect', p_paid, p_refunded, pg_temp.t436_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END));
END
$$;
CREATE FUNCTION pg_temp.t436_event(p_n INTEGER, p_obligation INTEGER, p_case INTEGER, p_org INTEGER, p_type TEXT, p_amount BIGINT, p_currency TEXT, p_ref INTEGER DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_events(id, organization_id, student_case_id, payment_obligation_id, event_type, referenced_payment_event_id, amount_minor, currency, occurred_at,
    source_key, actor_membership_id, request_id)
  VALUES (pg_temp.t436_id(700000 + p_n), pg_temp.t436_id(p_org), pg_temp.t436_id(p_case), pg_temp.t436_id(600000 + p_obligation), p_type::platform.payment_event_type,
    CASE WHEN p_ref IS NULL THEN NULL ELSE pg_temp.t436_id(700000 + p_ref) END, p_amount, p_currency, '2026-09-12 12:00+06', 't436-synthetic', pg_temp.t436_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END), pg_temp.t436_id(800000 + p_n));
END
$$;
CREATE FUNCTION pg_temp.t436_lead(p_case INTEGER, p_currency TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  -- The case's lead and, when a currency is given, its sale conditions (what 307 writes for a sale turned into a case).
  UPDATE platform.student_cases SET canonical_lead_id = pg_temp.t436_id(900000 + p_case) WHERE id = pg_temp.t436_id(p_case);
  IF p_currency IS NOT NULL THEN
    INSERT INTO platform_private.lead_sale_conditions(lead_id, organization_id, fields, revision, updated_by_membership_id)
    VALUES (pg_temp.t436_id(900000 + p_case), pg_temp.t436_id(1),
      jsonb_build_object('service_cost_currency', p_currency, 'service_cost_minor', '1'), 1, pg_temp.t436_id(302));
  END IF;
END
$$;
CREATE FUNCTION pg_temp.t436_phone(p_case INTEGER, p_key TEXT, p_value TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.t436_id(1), pg_temp.t436_id(p_case), pg_temp.t436_id(950000 + p_case), p_key, p_value, 'needs_review', 1);
END
$$;
-- A working sale of organization 1 (manual source); p_lead_case links it to that case's lead.
CREATE FUNCTION pg_temp.t436_sale(p_n INTEGER, p_lead_case INTEGER, p_fields JSONB, p_contract_minor BIGINT DEFAULT NULL, p_contract_currency TEXT DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, linked_lead_id, paid_contract_minor, paid_contract_currency)
  VALUES (pg_temp.t436_id(980000 + p_n), pg_temp.t436_id(1), DATE '2026-11-01', 'manual', p_fields,
    CASE WHEN p_lead_case IS NULL THEN NULL ELSE pg_temp.t436_id(900000 + p_lead_case) END, p_contract_minor, p_contract_currency);
END
$$;

-- S1: USD contract 1500.00; the 43 750.00 KGS paid at the sale sits on its own «received» KGS tranche (as 307 writes it); the sale
--     (linked by lead) says the same. 43 750 KGS / 87,5 = 500.00 USD, counted once: debt 1000.00 USD, no KGS row.
SELECT pg_temp.t436_case(1, 1, 'T436 Student One', 'CN', 'Engineering', 6);
SELECT pg_temp.t436_lead(1, 'USD');
SELECT pg_temp.t436_obligation(1, 1, 1, 150000, 'USD', 0, 0);
SELECT pg_temp.t436_obligation(2, 1, 1, 4375000, 'KGS', 4375000, 0);
SELECT pg_temp.t436_event(1, 2, 1, 1, 'payment', 4375000, 'KGS');
SELECT pg_temp.t436_sale(1, 1, '{"applicant_name":"T436 Student One","service_cost_minor":150000,"service_cost_currency":"USD","paid_minor":4375000,"paid_currency":"KGS"}');
-- S2: USD contract 1300.00, nothing paid in the case; the sale has no lead but the same phone (other spelling): paid 500.00 USD.
SELECT pg_temp.t436_case(2, 1, 'T436 Student Two', 'MY', 'Medicine', 6);
SELECT pg_temp.t436_lead(2, 'USD');
SELECT pg_temp.t436_obligation(3, 2, 1, 130000, 'USD', 0, 0);
SELECT pg_temp.t436_phone(2, 'mobile_phone', '+996700123456');
SELECT pg_temp.t436_sale(2, NULL, '{"applicant_name":"T436 Студент Два","phone":"0 (700) 12-34-56","service_cost_minor":130000,"service_cost_currency":"USD","paid_minor":50000,"paid_currency":"USD"}');
-- S3: EUR contract 1000.00; the case has a later payment of 300.00, the sale only its first 200.00: the larger record, 300.00.
SELECT pg_temp.t436_case(3, 1, 'T436 Student Three', 'IT', 'Design', 6);
SELECT pg_temp.t436_lead(3, 'EUR');
SELECT pg_temp.t436_obligation(4, 3, 1, 100000, 'EUR', 30000, 0);
SELECT pg_temp.t436_event(2, 4, 3, 1, 'payment', 30000, 'EUR');
SELECT pg_temp.t436_sale(3, 3, '{"applicant_name":"T436 Student Three","service_cost_minor":100000,"service_cost_currency":"EUR","paid_minor":20000,"paid_currency":"EUR"}');
-- S4: a case without fees; its sale (no lead, no phone, the same full name in other case and spacing) gives cost 600.00, paid 300.00.
SELECT pg_temp.t436_case(4, 1, 'T436 Student Four', 'CN', 'Law', 6);
SELECT pg_temp.t436_sale(4, NULL, '{"applicant_name":"  t436   student FOUR ","service_cost_minor":60000,"service_cost_currency":"USD","paid_minor":30000,"paid_currency":"USD"}');
-- S5: a sale without a case: 2000.00 USD, paid 100 000 KGS, the manager's contract amount 1200.00 USD wins over the rate.
SELECT pg_temp.t436_sale(5, NULL, '{"applicant_name":"T436 Sale Five","country":"Китай","program":"Business","service_cost_minor":200000,"service_cost_currency":"USD","paid_minor":10000000,"paid_currency":"KGS"}', 120000, 'USD');
-- S6 withdrawn, S7 archived, S8 payment unknown: no row.
SELECT pg_temp.t436_sale(6, NULL, '{"applicant_name":"T436 Sale Six","service_cost_minor":90000,"service_cost_currency":"USD","paid_minor":0,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET withdrawal_kind = 'unpaid', withdrawn_at = TIMESTAMPTZ '2026-11-20 10:00+06', withdrawn_by_membership_id = pg_temp.t436_id(302)
  WHERE id = pg_temp.t436_id(980006);
SELECT pg_temp.t436_sale(7, NULL, '{"applicant_name":"T436 Sale Seven","service_cost_minor":90000,"service_cost_currency":"USD","paid_minor":0,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET archived = TRUE WHERE id = pg_temp.t436_id(980007);
SELECT pg_temp.t436_sale(8, NULL, '{"applicant_name":"T436 Sale Eight","service_cost_minor":90000,"service_cost_currency":"USD","paid_raw":"half"}');
-- S9: a sale without a case, 1000.00 EUR paid 10 000 KGS - no EUR rate yet.
SELECT pg_temp.t436_sale(9, NULL, '{"applicant_name":"T436 Sale Nine","service_cost_minor":100000,"service_cost_currency":"EUR","paid_minor":1000000,"paid_currency":"KGS"}');
-- S10: a case without sale conditions keeps 430's per-currency rows: KGS owes 60 000.00, USD is paid.
SELECT pg_temp.t436_case(10, 1, 'T436 Student Ten', 'CN', 'Law', 6);
SELECT pg_temp.t436_obligation(5, 10, 1, 9000000, 'KGS', 3000000, 0);
SELECT pg_temp.t436_event(3, 5, 10, 1, 'payment', 3000000, 'KGS');
SELECT pg_temp.t436_obligation(6, 10, 1, 100000, 'USD', 100000, 0);
SELECT pg_temp.t436_event(4, 6, 10, 1, 'payment', 100000, 'USD');
-- S11: two cases share a parent's phone; the sale with that phone matches neither and stays a sale row (500.00 USD, nothing paid).
SELECT pg_temp.t436_case(11, 1, 'T436 Sibling A', 'CN', 'Law', 6);
SELECT pg_temp.t436_case(12, 1, 'T436 Sibling B', 'CN', 'Law', 6);
SELECT pg_temp.t436_phone(11, 'mother_mobile_phone', '+996555000111');
SELECT pg_temp.t436_phone(12, 'mother_mobile_phone', '+996555000111');
SELECT pg_temp.t436_sale(11, NULL, '{"applicant_name":"T436 Sale Eleven","phone":"+996 555 000 111","service_cost_minor":50000,"service_cost_currency":"USD","paid_minor":0,"paid_currency":"USD"}');
-- S12: organization 2 owes 9999.00 USD.
SELECT pg_temp.t436_case(13, 2, 'T436 Other Org Student', 'CN', 'Law', NULL);
SELECT pg_temp.t436_obligation(7, 13, 2, 999900, 'USD', 0, 0);
SET LOCAL session_replication_role = origin;
INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id) VALUES
  (pg_temp.t436_id(1), 'USD', 87.5, pg_temp.t436_id(301)), (pg_temp.t436_id(2), 'USD', 1, pg_temp.t436_id(307));

-- ---------------------------------------------------------------------------
-- 1. Posture and access.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t436_assert((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND p.provolatile = 's'
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
    FROM pg_proc p WHERE p.oid = 'platform.student_debts_v2(uuid)'::regprocedure)
  AND (SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'platform' AND p.proname = 'student_debts_v2')
  AND to_regprocedure('platform.student_debts_v1(uuid)') IS NOT NULL,
  'one signature, SECURITY DEFINER, STABLE, empty search_path, EXECUTE for authenticated only; v1 stays');
SELECT pg_temp.t436_assert(pg_temp.t436_err(pg_temp.t436_read(1)) IS NULL AND pg_temp.t436_err(pg_temp.t436_read(2)) IS NULL
  AND pg_temp.t436_err(pg_temp.t436_read(3)) = '42501' AND pg_temp.t436_err(pg_temp.t436_read(4)) = '42501'
  AND pg_temp.t436_err(pg_temp.t436_read(5)) = '42501' AND pg_temp.t436_err(pg_temp.t436_read(7, 1)) = '42501'
  AND pg_temp.t436_err(pg_temp.t436_read(1, 0)) = '42501',
  'the Admin and the accountant read; scope own, a sales reader, a Student, another organization and no organization are refused');

-- ---------------------------------------------------------------------------
-- 2. The numbers with 1 USD = 87,5 KGS.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t436_before AS SELECT (SELECT count(*) FROM platform.payment_events) events,
  (SELECT count(*) FROM platform_private.sales_register) sales, (SELECT count(*) FROM platform_private.sales_fx_rates) rates;
SELECT pg_temp.t436_read(2)::TEXT AS t436_debts \gset
SELECT pg_temp.t436_assert((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'t436_debts'::JSONB) k) = ARRAY['organization_id', 'row_count', 'rows', 'schema_version', 'totals', 'truncated']
  AND (:'t436_debts'::JSONB ->> 'schema_version') = '2' AND (:'t436_debts'::JSONB ->> 'row_count') = '8'
  AND (:'t436_debts'::JSONB ->> 'truncated') = 'false'
  AND (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r) k) = ARRAY['case_id', 'cost_minor', 'country', 'curator', 'currency', 'debt_minor', 'direction', 'has_unconverted_payments', 'kind', 'paid_minor', 'sale_id', 'student_name'])
      FROM jsonb_array_elements(:'t436_debts'::JSONB -> 'rows') r),
  'the v2 shape, eight debt rows');
SELECT pg_temp.t436_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'kind', r ->> 'student_name', r ->> 'currency', (r ->> 'cost_minor')::BIGINT, (r ->> 'paid_minor')::BIGINT,
      (r ->> 'debt_minor')::BIGINT, (r ->> 'has_unconverted_payments')::BOOLEAN) ORDER BY ord)
    FROM jsonb_array_elements(:'t436_debts'::JSONB -> 'rows') WITH ORDINALITY x(r, ord))
  = '[["case", "T436 Student Ten", "KGS", 9000000, 3000000, 6000000, false],
      ["sale", "T436 Sale Nine", "EUR", 100000, 0, 100000, true],
      ["case", "T436 Student One", "USD", 150000, 50000, 100000, false],
      ["sale", "T436 Sale Five", "USD", 200000, 120000, 80000, false],
      ["case", "T436 Student Two", "USD", 130000, 50000, 80000, false],
      ["case", "T436 Student Three", "EUR", 100000, 30000, 70000, false],
      ["sale", "T436 Sale Eleven", "USD", 50000, 0, 50000, false],
      ["case", "T436 Student Four", "USD", 60000, 30000, 30000, false]]'::JSONB,
  'S1 som tranche converted once, no KGS row; S2 by phone; S3 the larger record; S4 by name, cost from the sale; S5 manager amount; S9 flagged; S10 per currency; S11 shared phone stays a sale; S6-S8 no row');
SELECT pg_temp.t436_assert((SELECT bool_and(CASE r ->> 'kind'
      WHEN 'case' THEN r ->> 'case_id' IS NOT NULL AND r ->> 'curator' = 'T436 Actor 6'
      ELSE r ->> 'case_id' IS NULL AND r ->> 'curator' IS NULL AND r ->> 'sale_id' IS NOT NULL END)
    FROM jsonb_array_elements(:'t436_debts'::JSONB -> 'rows') r)
  AND (SELECT r ->> 'sale_id' = pg_temp.t436_id(980001)::TEXT AND r ->> 'case_id' = pg_temp.t436_id(1)::TEXT
    FROM jsonb_array_elements(:'t436_debts'::JSONB -> 'rows') r WHERE r ->> 'student_name' = 'T436 Student One')
  AND (SELECT r ->> 'country' = 'Китай' AND r ->> 'direction' = 'Business' AND r ->> 'sale_id' = pg_temp.t436_id(980005)::TEXT
    FROM jsonb_array_elements(:'t436_debts'::JSONB -> 'rows') r WHERE r ->> 'student_name' = 'T436 Sale Five'),
  'a case row names its case and curator (and its sale when it has one); a sale row names only its sale, with the sale''s country and program');
SELECT pg_temp.t436_assert(:'t436_debts'::JSONB -> 'totals'
  = '[{"currency":"EUR","cost_minor":200000,"paid_minor":30000,"debt_minor":170000,"row_count":2},{"currency":"KGS","cost_minor":9000000,"paid_minor":3000000,"debt_minor":6000000,"row_count":1},{"currency":"USD","cost_minor":590000,"paid_minor":250000,"debt_minor":340000,"row_count":5}]'::JSONB,
  'totals per currency, never added across currencies');

-- ---------------------------------------------------------------------------
-- 3. The EUR rate converts S9; the other organization stays apart; nothing is written by the read.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id) VALUES (pg_temp.t436_id(1), 'EUR', 100, pg_temp.t436_id(301));
SELECT pg_temp.t436_read(1)::TEXT AS t436_eur \gset
SELECT pg_temp.t436_assert((SELECT jsonb_build_array((r ->> 'paid_minor')::BIGINT, (r ->> 'debt_minor')::BIGINT, (r ->> 'has_unconverted_payments')::BOOLEAN)
    FROM jsonb_array_elements(:'t436_eur'::JSONB -> 'rows') r WHERE r ->> 'student_name' = 'T436 Sale Nine') = '[10000, 90000, false]'::JSONB,
  '10 000.00 KGS at 1 EUR = 100 KGS = 100.00 EUR is subtracted once the EUR rate is set');
SELECT pg_temp.t436_assert(pg_temp.t436_read(7, 2) -> 'totals' = '[{"currency": "USD", "cost_minor": 999900, "paid_minor": 0, "debt_minor": 999900, "row_count": 1}]'::JSONB,
  'the other organization reads only its own debt, and none of organization 1''s sales');
SELECT pg_temp.t436_assert((SELECT events = (SELECT count(*) FROM platform.payment_events) AND sales = (SELECT count(*) FROM platform_private.sales_register)
    AND rates + 1 = (SELECT count(*) FROM platform_private.sales_fx_rates) FROM t436_before), 'the read changed no payment, sale or rate');

\echo A436_STUDENT_DEBTS_BOTH_SOURCES_SUITE_PASSED
ROLLBACK;
