\set ON_ERROR_STOP on
-- Boundary suite for the 1C export (owner 31.12.2026). Runs on the real chain right after the *_platform_onec_export.sql
-- migration inside one transaction that is rolled back. Synthetic organizations, members (roles made through the REAL
-- staff_role_* commands), cases, payments and sales report rows; no real person or amount.
--
-- Proves:
--  1. posture: the three commands are SECURITY DEFINER with an empty search_path, EXECUTE for authenticated only; the journal
--     tables and the helpers are private. The Admin and finance.read.full over the organization use them; scope own, a sales
--     reader, a Student, a member without a role, another organization and no organization are refused (42501);
--  2. the first export: counterparties, contracts, payments and refunds; money written both in the case and in the sale goes
--     once under the sale's key; the file's December payments equal «Получено за месяц»; history before «с» stays out;
--  3. the same request returns the same batch; a new request with nothing changed makes no batch;
--  4. later: changed, cancelled and new rows only (a payment moving from the case side to the sale side is not «changed»); a sale
--     linked to a lead keeps its counterparty; an older batch can be downloaded again; an archived sale cancels its contract and
--     payment but never the counterparty; the status names «выгружено до» and what has piled up.
BEGIN;
DO $oe_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$oe_auth_role$;

\echo ONEC_EXPORT_SUITE_START

CREATE FUNCTION pg_temp.oe_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('0ec50000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.oe_id(INTEGER) TO authenticated;
CREATE FUNCTION pg_temp.oe_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'OE: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.oe_call(p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE oe_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.oe_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.oe_call((SELECT claims FROM oe_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.oe_run(p_actor INTEGER, p_request INTEGER, p_to DATE, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.oe_as(p_actor, format('SELECT platform.onec_export_run_v1(%L, DATE ''2026-12-01'', DATE %L, %L)',
    CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.oe_id(p_org) END, p_to, pg_temp.oe_id(p_request)))
$$;
CREATE FUNCTION pg_temp.oe_status(p_actor INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.oe_as(p_actor, format('SELECT platform.onec_export_status_v1(%L)', CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.oe_id(p_org) END))
$$;
-- «тип ключ действие сумма» по строке на запись: ключи из фикстуры короче для сравнения.
CREATE FUNCTION pg_temp.oe_rows(p_batch JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT coalesce(jsonb_agg(concat_ws(' ', i ->> 'type', regexp_replace(i ->> 'key', '0ec50000-0000-4000-8000-0*', '', 'g'), i ->> 'action',
      i -> 'data' ->> 'amount_minor') ORDER BY i ->> 'type', regexp_replace(i ->> 'key', '0ec50000-0000-4000-8000-0*', '', 'g') COLLATE "C"), '[]'::JSONB)
  FROM jsonb_array_elements(p_batch -> 'items') i
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1 and 2.
--   actor 1 org 1 Admin (system admin)      actor 2 org 1 accountant: finance.read.full, scope organization
--   actor 3 org 1 finance.read.full, scope own   actor 4 org 1 sales report reader
--   actor 5 org 1 Student                   actor 6 org 1 member without a role (the curator)
--   actor 7 org 2 Admin (system admin)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE oe_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO oe_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (3, 1, NULL, FALSE), (4, 1, NULL, FALSE),
  (5, 1, 'student', FALSE), (6, 1, NULL, FALSE), (7, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.oe_id(1), 'OE Fictional organization', 'active'), (pg_temp.oe_id(2), 'OE Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.oe_id(100 + n), 'oe-' || n || '@example.invalid', '{}'::JSONB FROM oe_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.oe_id(200 + n), pg_temp.oe_id(100 + n), 'OE Actor ' || n, 'active', 1 FROM oe_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.oe_id(300 + a.n), pg_temp.oe_id(a.org), pg_temp.oe_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM oe_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.oe_id(300 + n) FROM oe_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.oe_id(401), pg_temp.oe_id(1), 'organization', pg_temp.oe_id(1), 1),
  (pg_temp.oe_id(402), pg_temp.oe_id(2), 'organization', pg_temp.oe_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.oe_id(1), pg_temp.oe_id(301), pg_temp.oe_id(401), 1, 1, TRUE, 'system', 'OE synthetic scope', pg_temp.oe_id(601)),
  (pg_temp.oe_id(2), pg_temp.oe_id(307), pg_temp.oe_id(402), 1, 1, TRUE, 'system', 'OE synthetic scope', pg_temp.oe_id(602));

CREATE TEMP TABLE oe_roles(role_id UUID PRIMARY KEY, org INTEGER, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO oe_roles VALUES
  (pg_temp.oe_id(1101), 1, 'Full finance', '["finance.read.full"]', 1110),
  (pg_temp.oe_id(1102), 1, 'Sales report', '["lead.read", "sales.register.read"]', 1120);
CREATE TEMP TABLE oe_grants(org INTEGER, actor INTEGER, role_id UUID, scope JSONB);
INSERT INTO oe_grants VALUES
  (1, 2, pg_temp.oe_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.oe_id(1)::TEXT, 'resourceKind', NULL)),
  (1, 3, pg_temp.oe_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
  (1, 4, pg_temp.oe_id(1102), jsonb_build_object('kind', 'organization', 'key', pg_temp.oe_id(1)::TEXT, 'resourceKind', NULL));
CREATE TEMP TABLE oe_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id IN (pg_temp.oe_id(1), pg_temp.oe_id(2));
GRANT SELECT ON oe_roles, oe_grants, oe_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.oe_id(101),
  'claims', jsonb_build_object('sub', pg_temp.oe_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS oe_admin1_setup \gset
SELECT set_config('oe.admin1', :'oe_admin1_setup', TRUE) IS NOT NULL AS oe_cfg \gset
DO $oe_roles_setup$
DECLARE r RECORD; g RECORD; published JSONB; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB; saved TEXT;
BEGIN
  saved := current_setting('request.jwt.claims', TRUE);
  FOR r IN SELECT * FROM oe_roles ORDER BY request_base LOOP
    PERFORM set_config('request.jwt.claims', current_setting('oe.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM platform.staff_role_command(pg_temp.oe_id(r.org), r.role_id, 0, 'create',
      jsonb_build_object('label', 'OE ' || r.label, 'description', 'OE synthetic role', 'permissionKeys', r.keys),
      'OE create role', pg_temp.oe_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.oe_id(r.org), r.role_id, 1,
      platform.staff_role_impact(pg_temp.oe_id(r.org), r.role_id, 1) ->> 'impactFingerprint',
      'OE publish role', pg_temp.oe_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
    EXECUTE 'RESET ROLE';
  END LOOP;
  FOR g IN SELECT DISTINCT org, actor FROM oe_grants ORDER BY org, actor LOOP
    PERFORM set_config('request.jwt.claims', current_setting('oe.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT jsonb_agg(jsonb_build_object('roleId', x.role_id, 'scope', x.scope) ORDER BY x.role_id),
      jsonb_agg(jsonb_build_object('roleId', x.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> x.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY x.role_id)
      INTO items, bindings FROM oe_grants x WHERE x.org = g.org AND x.actor = g.actor;
    PERFORM platform.staff_role_assignments_save(pg_temp.oe_id(g.org), pg_temp.oe_id(300 + g.actor),
      (SELECT access_version FROM oe_versions WHERE membership_id = pg_temp.oe_id(300 + g.actor)), items, bindings,
      'OE grant role', pg_temp.oe_id(2000 + g.actor));
    EXECUTE 'RESET ROLE';
  END LOOP;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
END
$oe_roles_setup$;
INSERT INTO oe_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.oe_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.oe_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM oe_actors a;

-- Cases, obligations, payments and sales as direct rows (the suite proves the export, not the write paths; triggers are off).
SET LOCAL session_replication_role = replica;
CREATE FUNCTION pg_temp.oe_case(p_n INTEGER, p_name TEXT, p_lead INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.oe_id(500000 + p_n), pg_temp.oe_id(1), 'student_case', pg_temp.oe_id(p_n), 1);
  INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at,
    canonical_lead_id, current_scope_id, current_scope_version)
  VALUES (pg_temp.oe_id(p_n), pg_temp.oe_id(1), pg_temp.oe_id(302), pg_temp.oe_id(306), 'synthetic:oe:' || p_n, p_name,
    'CN', 'Bachelor', 'Engineering', 'contract_confirmed', 'active', TIMESTAMPTZ '2026-12-02 11:00+06',
    pg_temp.oe_id(900000 + p_lead), pg_temp.oe_id(500000 + p_n), 1);
END
$$;
CREATE FUNCTION pg_temp.oe_obligation(p_n INTEGER, p_case INTEGER, p_amount BIGINT, p_currency TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency,
    total_paid_minor, total_refunded_minor, created_by_membership_id)
  VALUES (pg_temp.oe_id(600000 + p_n), pg_temp.oe_id(1), pg_temp.oe_id(p_case), 'OE service fee ' || p_n, 'evo_service_fee',
    p_amount, p_currency, 0, 0, pg_temp.oe_id(302));
END
$$;
CREATE FUNCTION pg_temp.oe_event(p_n INTEGER, p_obligation INTEGER, p_case INTEGER, p_amount BIGINT, p_currency TEXT, p_day DATE,
  p_refunds INTEGER DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_event_records(id, organization_id, student_case_id, payment_obligation_id, event_type,
    referenced_payment_event_id, amount_minor, currency, occurred_at, source_key, actor_membership_id, request_id)
  VALUES (pg_temp.oe_id(700000 + p_n), pg_temp.oe_id(1), pg_temp.oe_id(p_case), pg_temp.oe_id(600000 + p_obligation),
    CASE WHEN p_refunds IS NULL THEN 'payment' ELSE 'refund' END::platform.payment_event_type,
    pg_temp.oe_id(700000 + p_refunds), p_amount, p_currency, (p_day::TEXT || ' 12:00+06')::TIMESTAMPTZ, 'oe-synthetic',
    pg_temp.oe_id(302), pg_temp.oe_id(800000 + p_n));
END
$$;
CREATE FUNCTION pg_temp.oe_sale(p_n INTEGER, p_lead INTEGER, p_fields JSONB, p_parent TEXT DEFAULT '') RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, linked_lead_id, parent_name)
  VALUES (pg_temp.oe_id(980000 + p_n), pg_temp.oe_id(1), DATE '2026-12-01', 'manual', p_fields,
    CASE WHEN p_lead IS NULL THEN NULL ELSE pg_temp.oe_id(900000 + p_lead) END, p_parent);
END
$$;

-- Sale 1 with case 1 (same lead): the first payment is written in both; a second one only in the case.
SELECT pg_temp.oe_case(1, 'OE Student One', 1);
SELECT pg_temp.oe_obligation(1, 1, 100000, 'USD');
SELECT pg_temp.oe_event(1, 1, 1, 40000, 'USD', DATE '2026-12-12');
SELECT pg_temp.oe_event(2, 1, 1, 10000, 'USD', DATE '2026-12-20');
SELECT pg_temp.oe_sale(1, 1, '{"applicant_name":"OE Student One","phone":"+996 700 100 001","contract_number":"OE-1","signing_date":"2026-12-12","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":40000,"paid_currency":"USD"}');
-- Sale 2 without a case, the parent is named.
SELECT pg_temp.oe_sale(2, NULL, '{"applicant_name":"OE Sale Only","contract_number":"OE-2","signing_date":"2026-12-17","service_cost_minor":50000,"service_cost_currency":"USD","paid_minor":5000,"paid_currency":"USD"}', 'OE Parent');
-- Case 3 without a sale: a payment, a refund and an older payment before «с».
SELECT pg_temp.oe_case(3, 'OE Direct Student', 3);
SELECT pg_temp.oe_obligation(3, 3, 30000, 'EUR');
SELECT pg_temp.oe_event(3, 3, 3, 10000, 'EUR', DATE '2026-12-05');
SELECT pg_temp.oe_event(4, 3, 3, 1000, 'EUR', DATE '2026-11-15');
SELECT pg_temp.oe_event(5, 3, 3, 2000, 'EUR', DATE '2026-12-21', 3);
-- Sale 3 refused before any money: nothing for 1C.
SELECT pg_temp.oe_sale(3, NULL, '{"applicant_name":"OE Refused","signing_date":"2026-12-18","service_cost_minor":70000,"service_cost_currency":"USD"}');
UPDATE platform_private.sales_register SET withdrawal_kind = 'unpaid', withdrawn_at = now(), withdrawn_by_membership_id = pg_temp.oe_id(302)
  WHERE id = pg_temp.oe_id(980003);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. Posture and access.
-- ---------------------------------------------------------------------------
SELECT pg_temp.oe_assert((SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE'))
    FROM pg_proc p WHERE p.oid IN ('platform.onec_export_run_v1(uuid,date,date,uuid)'::regprocedure,
      'platform.onec_export_batch_v1(uuid,uuid)'::regprocedure, 'platform.onec_export_status_v1(uuid)'::regprocedure))
  AND NOT has_function_privilege('authenticated', 'platform_private.onec_export_source(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.onec_export_batch_payload(uuid,uuid)', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'platform_private.onec_export_batches', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform_private.onec_export_items', 'SELECT'),
  'three commands for authenticated only; the journal and helpers stay private');
SELECT pg_temp.oe_assert((SELECT bool_and(CASE WHEN a.actor IN (1, 2) THEN pg_temp.oe_status(a.actor) ->> 'error' IS NULL
      ELSE pg_temp.oe_status(a.actor) ->> 'error' = '42501' AND pg_temp.oe_run(a.actor, 3000 + a.actor, DATE '2026-12-31') ->> 'error' = '42501' END)
    FROM (VALUES (1), (2), (3), (4), (5), (6), (7)) a(actor))
  AND pg_temp.oe_status(1, 0) ->> 'error' = '42501' AND pg_temp.oe_run(1, 3100, DATE '2026-12-31', 0) ->> 'error' = '42501',
  'the Admin and the accountant; nobody else, not another organization, not no organization');
SELECT pg_temp.oe_assert(pg_temp.oe_status(1) -> 'last' = 'null'::JSONB AND pg_temp.oe_status(1) -> 'first_from' = 'null'::JSONB,
  'nothing was exported yet');

-- ---------------------------------------------------------------------------
-- 2. The first export.
-- ---------------------------------------------------------------------------
SELECT pg_temp.oe_run(2, 4001, DATE '2026-12-31')::TEXT AS oe_first \gset
SELECT pg_temp.oe_assert(pg_temp.oe_rows(:'oe_first'::JSONB) = to_jsonb(ARRAY[
    'contract case:3:EUR new 30000', 'contract sale:980001 new 100000', 'contract sale:980002 new 50000',
    'counterparty lead:900001 new', 'counterparty lead:900003 new', 'counterparty sale:980002 new',
    'payment event:700002 new 10000', 'payment event:700003 new 10000', 'payment sale:980001 new 40000', 'payment sale:980002 new 5000',
    'refund event:700005 new 2000']),
  'first export: money written twice goes once under the sale key; the November payment and the refused sale stay out: '
    || pg_temp.oe_rows(:'oe_first'::JSONB)::TEXT);
SELECT pg_temp.oe_assert((SELECT jsonb_agg(jsonb_build_array(x.currency, x.total) ORDER BY x.currency) FROM (
      SELECT i -> 'data' ->> 'currency' AS currency, sum((i -> 'data' ->> 'amount_minor')::BIGINT) AS total
      FROM jsonb_array_elements(:'oe_first'::JSONB -> 'items') i WHERE i ->> 'type' = 'payment' GROUP BY 1) x)
  = (SELECT jsonb_agg(jsonb_build_array(t ->> 'currency', (t ->> 'received_minor')::BIGINT) ORDER BY t ->> 'currency')
      FROM jsonb_array_elements(pg_temp.oe_as(1, format('SELECT platform.reports_month_received_v1(%L, 2026, 12)', pg_temp.oe_id(1))) -> 'totals') t),
  'the file''s December payments are «Получено за декабрь»');
SELECT pg_temp.oe_assert((SELECT i -> 'data' ->> 'contract_key' = 'sale:' || pg_temp.oe_id(980001) AND i -> 'display' ->> 'contract_number' = 'OE-1'
    FROM jsonb_array_elements(:'oe_first'::JSONB -> 'items') i WHERE i ->> 'key' = 'event:' || pg_temp.oe_id(700002))
  AND (SELECT i -> 'data' ->> 'parent_name' = 'OE Parent' FROM jsonb_array_elements(:'oe_first'::JSONB -> 'items') i
    WHERE i ->> 'type' = 'counterparty' AND i ->> 'key' = 'sale:' || pg_temp.oe_id(980002)),
  'a case payment points at the contract and its number; the parent is on the counterparty');

-- ---------------------------------------------------------------------------
-- 3. Repeat.
-- ---------------------------------------------------------------------------
SELECT pg_temp.oe_assert(pg_temp.oe_run(2, 4001, DATE '2026-12-31') = :'oe_first'::JSONB, 'the same request returns the same batch');
SELECT pg_temp.oe_assert(pg_temp.oe_run(1, 4002, DATE '2026-12-31') -> 'batch_id' = 'null'::JSONB, 'nothing changed: no batch');
SELECT pg_temp.oe_assert((SELECT count(*) = 1 FROM platform_private.onec_export_batches), 'one batch in the journal');
SELECT pg_temp.oe_assert(pg_temp.oe_status(2) -> 'last' ->> 'period_to' = '2026-12-31' AND pg_temp.oe_status(2) -> 'last' ->> 'by' = 'OE Actor 2'
  AND pg_temp.oe_status(2) -> 'pending' = '[]'::JSONB, 'status: exported up to 31.12, nothing pending');

-- ---------------------------------------------------------------------------
-- 4. Later changes.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
DELETE FROM platform.payment_event_records WHERE id = pg_temp.oe_id(700002);
UPDATE platform_private.sales_register SET fields = fields || '{"service_cost_minor":60000}'::JSONB,
  linked_lead_id = pg_temp.oe_id(900009) WHERE id = pg_temp.oe_id(980002);
INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency, created_by_membership_id)
  VALUES (pg_temp.oe_id(990001), pg_temp.oe_id(1), pg_temp.oe_id(980001), DATE '2026-12-28', 5000, 'USD', pg_temp.oe_id(302));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_assert(pg_temp.oe_status(2) -> 'pending'
  = '[{"type":"contract","action":"changed","count":1},{"type":"payment","action":"cancelled","count":1},{"type":"payment","action":"new","count":1}]'::JSONB,
  'status: one contract changed, one payment to cancel, one new: ' || (pg_temp.oe_status(2) -> 'pending')::TEXT);
SELECT pg_temp.oe_run(1, 4003, DATE '2026-12-31')::TEXT AS oe_second \gset
SELECT pg_temp.oe_assert(pg_temp.oe_rows(:'oe_second'::JSONB) = to_jsonb(ARRAY[
    'contract sale:980002 changed 60000', 'payment event:700002 cancelled 10000', 'payment extra:990001 new 5000']),
  'only what changed; the sale linked to a lead keeps its counterparty key: ' || pg_temp.oe_rows(:'oe_second'::JSONB)::TEXT);
SELECT pg_temp.oe_assert(pg_temp.oe_as(1, format('SELECT platform.onec_export_batch_v1(%L, %L)', pg_temp.oe_id(1), :'oe_first'::JSONB ->> 'batch_id'))
    = :'oe_first'::JSONB
  AND pg_temp.oe_as(7, format('SELECT platform.onec_export_batch_v1(%L, %L)', pg_temp.oe_id(2), :'oe_first'::JSONB ->> 'batch_id')) ->> 'error' = 'P0002'
  AND pg_temp.oe_as(7, format('SELECT platform.onec_export_batch_v1(%L, %L)', pg_temp.oe_id(1), :'oe_first'::JSONB ->> 'batch_id')) ->> 'error' = '42501',
  'an older batch downloads again unchanged; the other organization cannot');

-- A sale removed from the report: its contract and payment are cancelled, the counterparty stays in 1C.
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET archived = TRUE WHERE id = pg_temp.oe_id(980002);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_run(1, 4004, DATE '2026-12-31')::TEXT AS oe_third \gset
SELECT pg_temp.oe_assert(pg_temp.oe_rows(:'oe_third'::JSONB) = to_jsonb(ARRAY[
    'contract sale:980002 cancelled 60000', 'payment sale:980002 cancelled 5000']),
  'an archived sale cancels its contract and payment only: ' || pg_temp.oe_rows(:'oe_third'::JSONB)::TEXT);

\echo ONEC_EXPORT_SUITE_PASSED
ROLLBACK;
