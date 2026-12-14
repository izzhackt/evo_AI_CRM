\set ON_ERROR_STOP on
-- Boundary suite for migration 445 «Получено за месяц» из дел и «Отчёта продаж» вместе (владелец 14.12.2026). Runs on the real chain
-- right after 445 inside one transaction that is rolled back; the fixture is the 436 suite's (synthetic organizations, members, roles
-- made through the REAL staff_role_* commands) plus synthetic cases, payments and sales report rows. No real person or amount.
--
-- Proves:
--  1. posture: reports_month_received_v1 is SECURITY DEFINER, STABLE, empty search_path, EXECUTE for authenticated only; the private
--     helper sales_register_case_links is executable by nobody; the Admin and finance.read.full over the organization read; the scope
--     own, a sales reader, a Student, another organization and no organization are refused (42501); a bad month is 22023;
--  2. the month's money per currency, never converted: a sale and its case count once as the larger record (by lead, by phone); a
--     sale without a case counts on its own, a withdrawn sale too; refunds, archived sales, other months and payments outside the
--     Bishkek month do not count; a sale with an unreadable payment is skipped without an error;
--  3. another organization never mixes in; the read changes nothing.
BEGIN;
DO $t445_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$t445_auth_role$;

\echo T445_MONTH_RECEIVED_SUITE_START

CREATE FUNCTION pg_temp.t445_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('44500000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.t445_id(INTEGER) TO authenticated;
CREATE FUNCTION pg_temp.t445_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'T445: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.t445_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.t445_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'error' $$;
CREATE TEMP TABLE t445_claims(actor INTEGER PRIMARY KEY, claims TEXT);
-- A read: actor, organization number (0 = NULL organization).
CREATE FUNCTION pg_temp.t445_read(p_actor INTEGER, p_org INTEGER DEFAULT 1, p_year INTEGER DEFAULT 2026, p_month INTEGER DEFAULT 11) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t445_call('authenticated', (SELECT claims FROM t445_claims WHERE actor = p_actor),
    format('SELECT platform.reports_month_received_v1(%L, %s, %s)', CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.t445_id(p_org) END, p_year, p_month))
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1 and 2.
--   actor 1 org 1 Admin (system admin)      actor 2 org 1 accountant: finance.read.full, scope organization
--   actor 3 org 1 finance.read.full, scope own   actor 4 org 1 sales report reader (lead.read, sales.register.read)
--   actor 5 org 1 Student                   actor 6 org 1 member without a role (also the curator of the cases)
--   actor 7 org 2 Admin (system admin)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t445_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO t445_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (3, 1, NULL, FALSE), (4, 1, NULL, FALSE),
  (5, 1, 'student', FALSE), (6, 1, NULL, FALSE), (7, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.t445_id(1), 'T445 Fictional organization', 'active'), (pg_temp.t445_id(2), 'T445 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.t445_id(100 + n), 't445-' || n || '@example.invalid', '{}'::JSONB FROM t445_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.t445_id(200 + n), pg_temp.t445_id(100 + n), 'T445 Actor ' || n, 'active', 1 FROM t445_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.t445_id(300 + a.n), pg_temp.t445_id(a.org), pg_temp.t445_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM t445_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.t445_id(300 + n) FROM t445_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.t445_id(401), pg_temp.t445_id(1), 'organization', pg_temp.t445_id(1), 1),
  (pg_temp.t445_id(402), pg_temp.t445_id(2), 'organization', pg_temp.t445_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.t445_id(1), pg_temp.t445_id(301), pg_temp.t445_id(401), 1, 1, TRUE, 'system', 'T445 synthetic scope', pg_temp.t445_id(601)),
  (pg_temp.t445_id(2), pg_temp.t445_id(307), pg_temp.t445_id(402), 1, 1, TRUE, 'system', 'T445 synthetic scope', pg_temp.t445_id(602));

CREATE TEMP TABLE t445_roles(role_id UUID PRIMARY KEY, org INTEGER, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO t445_roles VALUES
  (pg_temp.t445_id(1101), 1, 'Full finance', '["finance.read.full"]', 1110),
  (pg_temp.t445_id(1102), 1, 'Sales report', '["lead.read", "sales.register.read"]', 1120);
CREATE TEMP TABLE t445_grants(org INTEGER, actor INTEGER, role_id UUID, scope JSONB);
INSERT INTO t445_grants VALUES
  (1, 2, pg_temp.t445_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.t445_id(1)::TEXT, 'resourceKind', NULL)),
  (1, 3, pg_temp.t445_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
  (1, 4, pg_temp.t445_id(1102), jsonb_build_object('kind', 'organization', 'key', pg_temp.t445_id(1)::TEXT, 'resourceKind', NULL));
CREATE TEMP TABLE t445_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id IN (pg_temp.t445_id(1), pg_temp.t445_id(2));
GRANT SELECT ON t445_roles, t445_grants, t445_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t445_id(101),
  'claims', jsonb_build_object('sub', pg_temp.t445_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS t445_admin1_setup \gset
SELECT set_config('t445.admin1', :'t445_admin1_setup', TRUE) IS NOT NULL AS t445_cfg \gset
DO $t445_roles$
DECLARE r RECORD; g RECORD; published JSONB; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB; saved TEXT;
BEGIN
  saved := current_setting('request.jwt.claims', TRUE);
  FOR r IN SELECT * FROM t445_roles ORDER BY request_base LOOP
    PERFORM set_config('request.jwt.claims', current_setting('t445.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM platform.staff_role_command(pg_temp.t445_id(r.org), r.role_id, 0, 'create',
      jsonb_build_object('label', 'T445 ' || r.label, 'description', 'Migration 445 synthetic role', 'permissionKeys', r.keys),
      'T445 create role', pg_temp.t445_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.t445_id(r.org), r.role_id, 1,
      platform.staff_role_impact(pg_temp.t445_id(r.org), r.role_id, 1) ->> 'impactFingerprint',
      'T445 publish role', pg_temp.t445_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
    EXECUTE 'RESET ROLE';
  END LOOP;
  FOR g IN SELECT DISTINCT org, actor FROM t445_grants ORDER BY org, actor LOOP
    PERFORM set_config('request.jwt.claims', current_setting('t445.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT jsonb_agg(jsonb_build_object('roleId', x.role_id, 'scope', x.scope) ORDER BY x.role_id),
      jsonb_agg(jsonb_build_object('roleId', x.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> x.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY x.role_id)
      INTO items, bindings FROM t445_grants x WHERE x.org = g.org AND x.actor = g.actor;
    PERFORM platform.staff_role_assignments_save(pg_temp.t445_id(g.org), pg_temp.t445_id(300 + g.actor),
      (SELECT access_version FROM t445_versions WHERE membership_id = pg_temp.t445_id(300 + g.actor)), items, bindings,
      'T445 grant role', pg_temp.t445_id(2000 + g.actor));
    EXECUTE 'RESET ROLE';
  END LOOP;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
END
$t445_roles$;
INSERT INTO t445_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t445_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.t445_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM t445_actors a;

-- Cases, payments and sales report rows (direct rows: the suite proves the read, not the write path; triggers are off for these inserts).
SET LOCAL session_replication_role = replica;
CREATE FUNCTION pg_temp.t445_case(p_n INTEGER, p_org INTEGER, p_name TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.t445_id(500000 + p_n), pg_temp.t445_id(p_org), 'student_case', pg_temp.t445_id(p_n), 1);
  INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at,
    current_scope_id, current_scope_version, canonical_lead_id)
  VALUES (pg_temp.t445_id(p_n), pg_temp.t445_id(p_org), pg_temp.t445_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END), NULL,
    'synthetic:t445:' || p_n, p_name, 'CN', 'Bachelor', 'Law', 'contract_confirmed', 'pending', NULL,
    pg_temp.t445_id(500000 + p_n), 1, pg_temp.t445_id(900000 + p_n));
  INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency, due_at, next_action,
    total_paid_minor, total_refunded_minor, created_by_membership_id)
  VALUES (pg_temp.t445_id(600000 + p_n), pg_temp.t445_id(p_org), pg_temp.t445_id(p_n), 'T445 contract', 'evo_service_fee', 999999, 'USD',
    '2026-11-12 10:00+06', 'T445 collect', 0, 0, pg_temp.t445_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END));
END
$$;
CREATE FUNCTION pg_temp.t445_event(p_n INTEGER, p_case INTEGER, p_org INTEGER, p_type TEXT, p_amount BIGINT, p_currency TEXT, p_at TIMESTAMPTZ, p_ref INTEGER DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_events(id, organization_id, student_case_id, payment_obligation_id, event_type, referenced_payment_event_id, amount_minor, currency, occurred_at,
    source_key, actor_membership_id, request_id)
  VALUES (pg_temp.t445_id(700000 + p_n), pg_temp.t445_id(p_org), pg_temp.t445_id(p_case), pg_temp.t445_id(600000 + p_case), p_type::platform.payment_event_type,
    CASE WHEN p_ref IS NULL THEN NULL ELSE pg_temp.t445_id(700000 + p_ref) END, p_amount, p_currency, p_at, 't445-synthetic', pg_temp.t445_id(CASE WHEN p_org = 1 THEN 302 ELSE 307 END), pg_temp.t445_id(800000 + p_n));
END
$$;
CREATE FUNCTION pg_temp.t445_phone(p_case INTEGER, p_value TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.t445_id(1), pg_temp.t445_id(p_case), pg_temp.t445_id(950000 + p_case), 'mobile_phone', p_value, 'needs_review', 1);
END
$$;
-- A sale of organization 1 (manual source) in report month p_month; p_lead_case links it to that case's lead.
CREATE FUNCTION pg_temp.t445_sale(p_n INTEGER, p_lead_case INTEGER, p_month DATE, p_fields JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, linked_lead_id)
  VALUES (pg_temp.t445_id(980000 + p_n), pg_temp.t445_id(1), p_month, 'manual', p_fields,
    CASE WHEN p_lead_case IS NULL THEN NULL ELSE pg_temp.t445_id(900000 + p_lead_case) END);
END
$$;

-- M1: 43 750.00 KGS paid at a November sale and copied into its case the same month (lead link): counted once.
SELECT pg_temp.t445_case(1, 1, 'T445 Student One');
SELECT pg_temp.t445_event(1, 1, 1, 'payment', 4375000, 'KGS', '2026-11-05 12:00+06');
SELECT pg_temp.t445_sale(1, 1, DATE '2026-11-01', '{"applicant_name":"T445 Student One","paid_minor":4375000,"paid_currency":"KGS"}');
-- M2: the case got 300.00 EUR in November, its sale says 200.00: the larger, 300.00; a 30.00 EUR refund does not lower «получено».
SELECT pg_temp.t445_case(2, 1, 'T445 Student Two');
SELECT pg_temp.t445_event(2, 2, 1, 'payment', 30000, 'EUR', '2026-11-20 12:00+06');
SELECT pg_temp.t445_event(3, 2, 1, 'refund', 3000, 'EUR', '2026-11-21 12:00+06', 2);
SELECT pg_temp.t445_sale(2, 2, DATE '2026-11-01', '{"applicant_name":"T445 Student Two","paid_minor":20000,"paid_currency":"EUR"}');
-- M3: a sale without a lead finds its case by phone: 500.00 USD, the case has no payment.
SELECT pg_temp.t445_case(3, 1, 'T445 Student Three');
SELECT pg_temp.t445_phone(3, '+996700445003');
SELECT pg_temp.t445_sale(3, NULL, DATE '2026-11-01', '{"applicant_name":"T445 Другое имя","phone":"0 700 445 003","paid_minor":50000,"paid_currency":"USD"}');
-- M4: a sale without a case, 100.00 USD; a withdrawn sale that still paid 20.00 USD counts too.
SELECT pg_temp.t445_sale(4, NULL, DATE '2026-11-01', '{"applicant_name":"T445 Sale Four","paid_minor":10000,"paid_currency":"USD"}');
SELECT pg_temp.t445_sale(5, NULL, DATE '2026-11-01', '{"applicant_name":"T445 Sale Five","paid_minor":2000,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET withdrawal_kind = 'unpaid', withdrawn_at = TIMESTAMPTZ '2026-11-25 10:00+06', withdrawn_by_membership_id = pg_temp.t445_id(302)
  WHERE id = pg_temp.t445_id(980005);
-- M5: archived 999.00 USD, an October sale 700.00 USD, a payment raw text only, an unreadable amount: none count in November.
SELECT pg_temp.t445_sale(6, NULL, DATE '2026-11-01', '{"applicant_name":"T445 Sale Six","paid_minor":99900,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET archived = TRUE WHERE id = pg_temp.t445_id(980006);
SELECT pg_temp.t445_sale(7, NULL, DATE '2026-10-01', '{"applicant_name":"T445 Sale Seven","paid_minor":70000,"paid_currency":"USD"}');
SELECT pg_temp.t445_sale(8, NULL, DATE '2026-11-01', '{"applicant_name":"T445 Sale Eight","paid_raw":"half"}');
SELECT pg_temp.t445_sale(9, NULL, DATE '2026-11-01', '{"applicant_name":"T445 Sale Nine","paid_minor":"много","paid_currency":"USD"}');
-- M6: Bishkek month edges: 31.10 23:30 is October, 01.11 00:30 is November (50.00 USD).
SELECT pg_temp.t445_case(4, 1, 'T445 Student Four');
SELECT pg_temp.t445_event(4, 4, 1, 'payment', 8000, 'USD', '2026-10-31 23:30+06');
SELECT pg_temp.t445_event(5, 4, 1, 'payment', 5000, 'USD', '2026-11-01 00:30+06');
-- M7: organization 2 got 77.00 USD in November.
SELECT pg_temp.t445_case(10, 2, 'T445 Other Org Student');
SELECT pg_temp.t445_event(6, 10, 2, 'payment', 7700, 'USD', '2026-11-10 12:00+06');
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. Posture and access.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t445_assert((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND p.provolatile = 's'
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
    FROM pg_proc p WHERE p.oid = 'platform.reports_month_received_v1(uuid,integer,integer)'::regprocedure)
  AND (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND p.provolatile = 's'
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
    FROM pg_proc p WHERE p.oid = 'platform_private.sales_register_case_links(uuid)'::regprocedure),
  'the read: SECURITY DEFINER, STABLE, empty search_path, EXECUTE for authenticated only; the helper: executable by nobody');
SELECT pg_temp.t445_assert(pg_temp.t445_err(pg_temp.t445_read(1)) IS NULL AND pg_temp.t445_err(pg_temp.t445_read(2)) IS NULL
  AND pg_temp.t445_err(pg_temp.t445_read(3)) = '42501' AND pg_temp.t445_err(pg_temp.t445_read(4)) = '42501'
  AND pg_temp.t445_err(pg_temp.t445_read(5)) = '42501' AND pg_temp.t445_err(pg_temp.t445_read(7, 1)) = '42501'
  AND pg_temp.t445_err(pg_temp.t445_read(1, 0)) = '42501'
  AND pg_temp.t445_err(pg_temp.t445_read(1, 1, 2026, 13)) = '22023' AND pg_temp.t445_err(pg_temp.t445_read(1, 1, 1899, 5)) = '22023',
  'the Admin and the accountant read; scope own, a sales reader, a Student, another organization and no organization are refused; a bad month is invalid');

-- ---------------------------------------------------------------------------
-- 2. November of organization 1.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t445_before AS SELECT (SELECT count(*) FROM platform.payment_events) events,
  (SELECT count(*) FROM platform_private.sales_register) sales;
SELECT pg_temp.t445_read(2)::TEXT AS t445_nov \gset
SELECT pg_temp.t445_assert((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'t445_nov'::JSONB) k) = ARRAY['month', 'organization_id', 'schema_version', 'totals', 'year']
  AND (:'t445_nov'::JSONB ->> 'schema_version') = '1' AND (:'t445_nov'::JSONB ->> 'year') = '2026' AND (:'t445_nov'::JSONB ->> 'month') = '11'
  AND (:'t445_nov'::JSONB ->> 'organization_id') = pg_temp.t445_id(1)::TEXT,
  'the v1 shape');
SELECT pg_temp.t445_assert(:'t445_nov'::JSONB -> 'totals'
  = '[{"currency": "EUR", "received_minor": "30000", "student_count": 1},
      {"currency": "KGS", "received_minor": "4375000", "student_count": 1},
      {"currency": "USD", "received_minor": "67000", "student_count": 4}]'::JSONB,
  'M1 once; M2 the larger record, refund ignored; M3 by phone; M4 sale-only and withdrawn count; M5 none; M6 only the November edge');
SELECT pg_temp.t445_assert(pg_temp.t445_read(1, 1, 2026, 10) -> 'totals'
  = '[{"currency": "USD", "received_minor": "78000", "student_count": 2}]'::JSONB,
  'October: the October sale 700.00 and the 31.10 23:30 payment 80.00');
SELECT pg_temp.t445_assert(pg_temp.t445_read(1, 1, 2026, 12) -> 'totals' = '[]'::JSONB, 'an empty month has no totals');

-- ---------------------------------------------------------------------------
-- 3. The other organization stays apart; nothing is written by the read.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t445_assert(pg_temp.t445_read(7, 2) -> 'totals' = '[{"currency": "USD", "received_minor": "7700", "student_count": 1}]'::JSONB,
  'the other organization reads only its own money');
SELECT pg_temp.t445_assert((SELECT events = (SELECT count(*) FROM platform.payment_events) AND sales = (SELECT count(*) FROM platform_private.sales_register)
    FROM t445_before), 'the read changed no payment or sale');

\echo A445_MONTH_RECEIVED_BOTH_SOURCES_SUITE_PASSED
ROLLBACK;
