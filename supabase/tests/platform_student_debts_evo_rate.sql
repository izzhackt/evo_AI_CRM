\set ON_ERROR_STOP on
-- Boundary suite for migration 430 «Долги студентов» по курсу EVO (владелец 11.12.2026). Runs on the real chain right after 430
-- inside one transaction that is rolled back; the fixture is the 332 suite's (synthetic organizations, members, roles made through
-- the REAL staff_role_* commands) plus a case paid in som against a EUR fee. No real person, no real amount.
--
-- Proves:
--  1. the replaced function keeps its contract: SECURITY DEFINER, STABLE, empty search_path, EXECUTE for authenticated only, one
--     signature; the Admin and finance.read.full over the organization read, the scope own and a sales reader are refused (42501);
--  2. each payment counts in the currency of its own fee; a payment in another currency is converted by the organization's EVO rate
--     (KGS per unit, KGS = 1, rounded like salesConvertMinor: 1 000.00 KGS at 87,5 = 11.43 USD) and subtracted; a fee in a currency
--     whose payment sits on another fee owes its whole cost; without a rate the payment is not subtracted and the row is flagged;
--  3. setting the EUR rate converts the EUR case; another organization's rate never applies; the read changes nothing.
BEGIN;

SET LOCAL TIME ZONE 'UTC';
GRANT evo_ai_agent TO postgres WITH INHERIT FALSE, SET TRUE;
DO $t430_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$t430_auth_role$;

\echo T430_STUDENT_DEBTS_SUITE_START

CREATE FUNCTION pg_temp.t430_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('43000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.t430_id(INTEGER) TO authenticated;
CREATE FUNCTION pg_temp.t430_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'T430: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.t430_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.t430_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'error' $$;
CREATE TEMP TABLE t430_claims(actor INTEGER PRIMARY KEY, claims TEXT);
-- A read: actor, organization number (0 = NULL organization).
CREATE FUNCTION pg_temp.t430_read(p_actor INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t430_call('authenticated', (SELECT claims FROM t430_claims WHERE actor = p_actor),
    format('SELECT platform.student_debts_v1(%L)', CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.t430_id(p_org) END))
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1 and 2.
--   actor 1 org 1 Admin (system admin)      actor 2 org 1 accountant: finance.read.full, scope organization
--   actor 3 org 1 finance.read.full, scope own   actor 4 org 1 sales report reader (lead.read, sales.register.read)
--   actor 5 org 1 Student                   actor 6 org 1 member without a role (also the curator of the cases)
--   actor 7 org 2 Admin (system admin)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t430_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO t430_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (3, 1, NULL, FALSE), (4, 1, NULL, FALSE),
  (5, 1, 'student', FALSE), (6, 1, NULL, FALSE), (7, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.t430_id(1), 'T430 Fictional organization', 'active'), (pg_temp.t430_id(2), 'T430 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.t430_id(100 + n), 't430-' || n || '@example.invalid', '{}'::JSONB FROM t430_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.t430_id(200 + n), pg_temp.t430_id(100 + n), 'T430 Actor ' || n, 'active', 1 FROM t430_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.t430_id(300 + a.n), pg_temp.t430_id(a.org), pg_temp.t430_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM t430_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.t430_id(300 + n) FROM t430_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.t430_id(401), pg_temp.t430_id(1), 'organization', pg_temp.t430_id(1), 1),
  (pg_temp.t430_id(402), pg_temp.t430_id(2), 'organization', pg_temp.t430_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.t430_id(1), pg_temp.t430_id(301), pg_temp.t430_id(401), 1, 1, TRUE, 'system', 'T430 synthetic scope', pg_temp.t430_id(601)),
  (pg_temp.t430_id(2), pg_temp.t430_id(307), pg_temp.t430_id(402), 1, 1, TRUE, 'system', 'T430 synthetic scope', pg_temp.t430_id(602));

CREATE TEMP TABLE t430_roles(role_id UUID PRIMARY KEY, org INTEGER, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO t430_roles VALUES
  (pg_temp.t430_id(1101), 1, 'Full finance', '["finance.read.full"]', 1110),
  (pg_temp.t430_id(1102), 1, 'Sales report', '["lead.read", "sales.register.read"]', 1120);
CREATE TEMP TABLE t430_grants(org INTEGER, actor INTEGER, role_id UUID, scope JSONB);
INSERT INTO t430_grants VALUES
  (1, 2, pg_temp.t430_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.t430_id(1)::TEXT, 'resourceKind', NULL)),
  (1, 3, pg_temp.t430_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
  (1, 4, pg_temp.t430_id(1102), jsonb_build_object('kind', 'organization', 'key', pg_temp.t430_id(1)::TEXT, 'resourceKind', NULL));
CREATE TEMP TABLE t430_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id IN (pg_temp.t430_id(1), pg_temp.t430_id(2));
GRANT SELECT ON t430_roles, t430_grants, t430_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t430_id(101),
  'claims', jsonb_build_object('sub', pg_temp.t430_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS t430_admin1_setup \gset
SELECT set_config('t430.admin1', :'t430_admin1_setup', TRUE) IS NOT NULL AS t430_cfg \gset
DO $t430_roles$
DECLARE r RECORD; g RECORD; published JSONB; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB; saved TEXT;
BEGIN
  saved := current_setting('request.jwt.claims', TRUE);
  FOR r IN SELECT * FROM t430_roles ORDER BY request_base LOOP
    PERFORM set_config('request.jwt.claims', current_setting('t430.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM platform.staff_role_command(pg_temp.t430_id(r.org), r.role_id, 0, 'create',
      jsonb_build_object('label', 'T430 ' || r.label, 'description', 'Migration 430 synthetic role', 'permissionKeys', r.keys),
      'T430 create role', pg_temp.t430_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.t430_id(r.org), r.role_id, 1,
      platform.staff_role_impact(pg_temp.t430_id(r.org), r.role_id, 1) ->> 'impactFingerprint',
      'T430 publish role', pg_temp.t430_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
    EXECUTE 'RESET ROLE';
  END LOOP;
  FOR g IN SELECT DISTINCT org, actor FROM t430_grants ORDER BY org, actor LOOP
    PERFORM set_config('request.jwt.claims', current_setting('t430.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT jsonb_agg(jsonb_build_object('roleId', x.role_id, 'scope', x.scope) ORDER BY x.role_id),
      jsonb_agg(jsonb_build_object('roleId', x.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> x.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY x.role_id)
      INTO items, bindings FROM t430_grants x WHERE x.org = g.org AND x.actor = g.actor;
    PERFORM platform.staff_role_assignments_save(pg_temp.t430_id(g.org), pg_temp.t430_id(300 + g.actor),
      (SELECT access_version FROM t430_versions WHERE membership_id = pg_temp.t430_id(300 + g.actor)), items, bindings,
      'T430 grant role', pg_temp.t430_id(2000 + g.actor));
    EXECUTE 'RESET ROLE';
  END LOOP;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
END
$t430_roles$;
INSERT INTO t430_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t430_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.t430_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM t430_actors a;

-- Student cases, obligations and payments (direct rows: the suite proves the read, not the write path; triggers are off for these inserts).
SET LOCAL session_replication_role = replica;
CREATE FUNCTION pg_temp.t430_case(p_n INTEGER, p_org INTEGER, p_name TEXT, p_country TEXT, p_direction TEXT, p_curator INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.t430_id(500000 + p_n), pg_temp.t430_id(p_org), 'student_case', pg_temp.t430_id(p_n), 1);
  INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at,
    current_scope_id, current_scope_version)
  VALUES (pg_temp.t430_id(p_n), pg_temp.t430_id(p_org), pg_temp.t430_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END),
    CASE WHEN p_curator IS NULL THEN NULL ELSE pg_temp.t430_id(300 + p_curator) END,
    'synthetic:t430:' || p_n, p_name, p_country, 'Bachelor', p_direction, 'contract_confirmed',
    CASE WHEN p_curator IS NULL THEN 'pending' ELSE 'active' END::platform.student_case_state,
    CASE WHEN p_curator IS NULL THEN NULL ELSE TIMESTAMPTZ '2026-09-11 11:00+06' END,
    pg_temp.t430_id(500000 + p_n), 1);
END
$$;
CREATE FUNCTION pg_temp.t430_obligation(p_n INTEGER, p_case INTEGER, p_org INTEGER, p_amount BIGINT, p_currency TEXT, p_paid BIGINT, p_refunded BIGINT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency, due_at, next_action,
    total_paid_minor, total_refunded_minor, created_by_membership_id)
  VALUES (pg_temp.t430_id(600000 + p_n), pg_temp.t430_id(p_org), pg_temp.t430_id(p_case), 'T430 contract', 'evo_service_fee', p_amount, p_currency,
    '2026-09-12 10:00+06', 'T430 collect', p_paid, p_refunded, pg_temp.t430_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END));
END
$$;
CREATE FUNCTION pg_temp.t430_event(p_n INTEGER, p_obligation INTEGER, p_case INTEGER, p_org INTEGER, p_type TEXT, p_amount BIGINT, p_currency TEXT, p_ref INTEGER DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_events(id, organization_id, student_case_id, payment_obligation_id, event_type, referenced_payment_event_id, amount_minor, currency, occurred_at,
    source_key, actor_membership_id, request_id)
  VALUES (pg_temp.t430_id(700000 + p_n), pg_temp.t430_id(p_org), pg_temp.t430_id(p_case), pg_temp.t430_id(600000 + p_obligation), p_type::platform.payment_event_type,
    CASE WHEN p_ref IS NULL THEN NULL ELSE pg_temp.t430_id(700000 + p_ref) END, p_amount, p_currency, '2026-09-12 12:00+06', 't430-synthetic', pg_temp.t430_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END), pg_temp.t430_id(800000 + p_n));
END
$$;
-- C1 owes 3000.00 USD (cost 5000.00, paid 2000.00); C2: USD fully paid, KGS owes 600.00; C3: refund brings 200.00 USD of debt back;
-- C4 fully paid; C5 (no curator) owes its whole 1000.00 USD; C6: other organization owes 9999.00 USD.
SELECT pg_temp.t430_case(1, 1, 'T430 Student One', 'CN', 'Engineering', 6);
SELECT pg_temp.t430_case(2, 1, 'T430 Student Two', 'MY', 'Medicine', 6);
SELECT pg_temp.t430_case(3, 1, 'T430 Student Three', 'CN', NULL, 6);
SELECT pg_temp.t430_case(4, 1, 'T430 Student Four', 'CN', 'Law', 6);
SELECT pg_temp.t430_case(5, 1, 'T430 Student Five', 'KG', 'Arts', NULL);
SELECT pg_temp.t430_case(6, 2, 'T430 Other Org Student', 'CN', 'Law', NULL);
SELECT pg_temp.t430_case(7, 1, 'T430 Student Seven', 'CN', 'Law', 6);
SELECT pg_temp.t430_case(8, 1, 'T430 Student Eight', 'CN', 'Law', 6);
SELECT pg_temp.t430_case(9, 1, 'T430 Student Nine', 'CN', 'Law', 6);
SELECT pg_temp.t430_case(10, 1, 'T430 Student Ten', 'CN', 'Law', 6);
SELECT pg_temp.t430_obligation(1, 1, 1, 500000, 'USD', 200000, 0);
SELECT pg_temp.t430_event(1, 1, 1, 1, 'payment', 200000, 'USD');
SELECT pg_temp.t430_obligation(2, 2, 1, 100000, 'USD', 100000, 0);
SELECT pg_temp.t430_event(2, 2, 2, 1, 'payment', 100000, 'USD');
SELECT pg_temp.t430_obligation(3, 2, 1, 90000, 'KGS', 30000, 0);
SELECT pg_temp.t430_event(3, 3, 2, 1, 'payment', 30000, 'KGS');
SELECT pg_temp.t430_obligation(4, 3, 1, 100000, 'USD', 100000, 20000);
SELECT pg_temp.t430_event(4, 4, 3, 1, 'payment', 100000, 'USD');
SELECT pg_temp.t430_event(5, 4, 3, 1, 'refund', 20000, 'USD', 4);
SELECT pg_temp.t430_obligation(5, 4, 1, 50000, 'USD', 50000, 0);
SELECT pg_temp.t430_event(6, 5, 4, 1, 'payment', 50000, 'USD');
SELECT pg_temp.t430_obligation(6, 5, 1, 100000, 'USD', 0, 0);
SELECT pg_temp.t430_obligation(7, 6, 2, 999900, 'USD', 0, 0);
-- C7: only a third-party cost (not a contract fee) - never a debt; C8: an archived fee - never a debt;
-- C9: owes 1000.00 USD and paid 1000.00 in KGS (a currency the fee is not in) - the row stays and says so.
SELECT pg_temp.t430_obligation(8, 7, 1, 700000, 'USD', 0, 0);
UPDATE platform.payment_obligations SET category = 'third_party_cost' WHERE id = pg_temp.t430_id(600008);
SELECT pg_temp.t430_obligation(9, 8, 1, 800000, 'USD', 0, 0);
UPDATE platform.payment_obligations SET archived_at = TIMESTAMPTZ '2026-09-14 10:00+06' WHERE id = pg_temp.t430_id(600009);
SELECT pg_temp.t430_obligation(10, 9, 1, 100000, 'USD', 0, 0);
SELECT pg_temp.t430_event(7, 10, 9, 1, 'payment', 100000, 'KGS');
-- C10: fees in USD (1000.00) and KGS (500.00); the payment of 500.00 sits on the USD fee but is recorded in KGS - the USD row keeps its debt and says so.
SELECT pg_temp.t430_obligation(11, 10, 1, 100000, 'USD', 0, 0);
SELECT pg_temp.t430_obligation(12, 10, 1, 50000, 'KGS', 0, 0);
SELECT pg_temp.t430_event(8, 11, 10, 1, 'payment', 50000, 'KGS');
-- C11: a EUR fee of 1000.00 paid with 100.00 KGS - no EUR rate yet.
SELECT pg_temp.t430_case(11, 1, 'T430 Student Eleven', 'IT', 'Design', 6);
SELECT pg_temp.t430_obligation(13, 11, 1, 100000, 'EUR', 0, 0);
SELECT pg_temp.t430_event(9, 13, 11, 1, 'payment', 10000, 'KGS');
SET LOCAL session_replication_role = origin;
-- The EVO rate of organization 1: 1 USD = 87,5 KGS (EUR not set). Organization 2 has a USD rate that must never reach organization 1.
INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id) VALUES
  (pg_temp.t430_id(1), 'USD', 87.5, pg_temp.t430_id(301)), (pg_temp.t430_id(2), 'USD', 1, pg_temp.t430_id(307));

-- ---------------------------------------------------------------------------
-- 1. The contract stays.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t430_assert((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND p.provolatile = 's'
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
    FROM pg_proc p WHERE p.oid = 'platform.student_debts_v1(uuid)'::regprocedure)
  AND (SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'platform' AND p.proname = 'student_debts_v1'),
  'one signature, SECURITY DEFINER, STABLE, empty search_path, EXECUTE for authenticated only');
SELECT pg_temp.t430_assert(pg_temp.t430_err(pg_temp.t430_read(1)) IS NULL AND pg_temp.t430_err(pg_temp.t430_read(2)) IS NULL
  AND pg_temp.t430_err(pg_temp.t430_read(3)) = '42501' AND pg_temp.t430_err(pg_temp.t430_read(4)) = '42501'
  AND pg_temp.t430_err(pg_temp.t430_read(5)) = '42501' AND pg_temp.t430_err(pg_temp.t430_read(7, 1)) = '42501',
  'the Admin and the accountant read; scope own, a sales reader, a Student and another organization are refused');

-- ---------------------------------------------------------------------------
-- 2. The numbers with 1 USD = 87,5 KGS.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t430_before AS SELECT (SELECT count(*) FROM platform.payment_events) events,
  (SELECT coalesce(sum(total_paid_minor), 0) FROM platform.payment_obligations) paid, (SELECT count(*) FROM platform_private.sales_fx_rates) rates;
SELECT pg_temp.t430_read(2)::TEXT AS t430_debts \gset
SELECT pg_temp.t430_assert((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'t430_debts'::JSONB) k) = ARRAY['case_row_count', 'organization_id', 'rows', 'schema_version', 'totals', 'truncated']
  AND (:'t430_debts'::JSONB ->> 'schema_version') = '1' AND (:'t430_debts'::JSONB ->> 'case_row_count') = '8'
  AND (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r) k) = ARRAY['case_id', 'cost_minor', 'country', 'curator', 'currency', 'debt_minor', 'direction', 'has_other_currency_payments', 'paid_minor', 'student_name'])
      FROM jsonb_array_elements(:'t430_debts'::JSONB -> 'rows') r),
  'the answer keeps the 332 shape (the same keys), eight debt rows');
SELECT pg_temp.t430_assert((SELECT jsonb_agg(jsonb_build_array(r ->> 'student_name', r ->> 'currency', (r ->> 'cost_minor')::BIGINT, (r ->> 'paid_minor')::BIGINT,
      (r ->> 'debt_minor')::BIGINT, (r ->> 'has_other_currency_payments')::BOOLEAN) ORDER BY ord)
    FROM jsonb_array_elements(:'t430_debts'::JSONB -> 'rows') WITH ORDINALITY x(r, ord))
  = '[["T430 Student One", "USD", 500000, 200000, 300000, false],
      ["T430 Student Eleven", "EUR", 100000, 0, 100000, true],
      ["T430 Student Five", "USD", 100000, 0, 100000, false],
      ["T430 Student Ten", "USD", 100000, 571, 99429, false],
      ["T430 Student Nine", "USD", 100000, 1143, 98857, false],
      ["T430 Student Two", "KGS", 90000, 30000, 60000, false],
      ["T430 Student Ten", "KGS", 50000, 0, 50000, false],
      ["T430 Student Three", "USD", 100000, 80000, 20000, false]]'::JSONB,
  'C9: 1 000.00 KGS on a USD fee = 11.43 USD; C10: 500.00 KGS on the USD fee = 5.71 USD and the KGS fee owes its whole cost; C11: no EUR rate - not subtracted, flagged; the rest as in 332');
SELECT pg_temp.t430_assert(:'t430_debts'::JSONB -> 'totals'
  = '[{"currency":"EUR","cost_minor":100000,"paid_minor":0,"debt_minor":100000,"case_count":1},{"currency":"KGS","cost_minor":140000,"paid_minor":30000,"debt_minor":110000,"case_count":2},{"currency":"USD","cost_minor":900000,"paid_minor":281714,"debt_minor":618286,"case_count":5}]'::JSONB,
  'totals per currency, never added across currencies');

-- ---------------------------------------------------------------------------
-- 3. The EUR rate converts the EUR case; nothing is written by the read.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id) VALUES (pg_temp.t430_id(1), 'EUR', 100, pg_temp.t430_id(301));
SELECT pg_temp.t430_read(1)::TEXT AS t430_eur \gset
SELECT pg_temp.t430_assert((SELECT jsonb_build_array((r ->> 'paid_minor')::BIGINT, (r ->> 'debt_minor')::BIGINT, (r ->> 'has_other_currency_payments')::BOOLEAN)
    FROM jsonb_array_elements(:'t430_eur'::JSONB -> 'rows') r WHERE r ->> 'student_name' = 'T430 Student Eleven') = '[100, 99900, false]'::JSONB,
  '100.00 KGS at 1 EUR = 100 KGS = 1.00 EUR is subtracted once the EUR rate is set');
SELECT pg_temp.t430_assert(pg_temp.t430_read(7, 2) -> 'totals' -> 0 = '{"currency": "USD", "cost_minor": 999900, "paid_minor": 0, "debt_minor": 999900, "case_count": 1}'::JSONB,
  'the other organization reads only its own debt');
SELECT pg_temp.t430_assert((SELECT events = (SELECT count(*) FROM platform.payment_events) AND paid = (SELECT coalesce(sum(total_paid_minor), 0) FROM platform.payment_obligations)
    AND rates + 1 = (SELECT count(*) FROM platform_private.sales_fx_rates) FROM t430_before), 'the read changed no payment, obligation or rate');

\echo A430_STUDENT_DEBTS_RATE_SUITE_PASSED
ROLLBACK;
