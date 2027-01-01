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
--     payment but never the counterparty; the status names «выгружено до» and what has piled up;
--  5. the same money never goes twice and never disappears: a sale row added late, entered twice, moved or without a price;
--     payments keep their key when the other side starts to show them; one payment written on two dates or in two currencies
--     goes once; a sibling linked by the parent's phone takes nothing; every referenced contract and counterparty is sent;
--     the same request with other dates and «Смотреть как» write nothing;
--  6. what could be the same money twice is held and listed, never sent twice and never cancelled: a sale without a case next to a
--     case with the same sum (Latin and Cyrillic names), the student's own phone links them, matching is one to one, two sales of
--     one case both go, two sales and two cases of one lead, a repeated report row; «Разные люди» releases a pair; past files.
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

-- ---------------------------------------------------------------------------
-- 5. The same money never twice, never lost.
-- ---------------------------------------------------------------------------
-- Живые оплаты и договоры, у которых в 1С нет договора или контрагента.
CREATE FUNCTION pg_temp.oe_dangling() RETURNS BIGINT LANGUAGE SQL AS $$
  WITH live AS (
    SELECT DISTINCT ON (i.record_type, i.record_key) i.record_type, i.record_key, i.action, i.payload
    FROM platform_private.onec_export_items i JOIN platform_private.onec_export_batches b ON b.id = i.batch_id
    WHERE i.organization_id = pg_temp.oe_id(1) ORDER BY i.record_type, i.record_key, b.seq DESC
  )
  SELECT count(*) FROM live x WHERE x.action <> 'cancelled' AND x.record_type <> 'counterparty' AND (
    NOT EXISTS (SELECT 1 FROM live p WHERE p.record_type = 'counterparty' AND p.record_key = x.payload->>'counterparty_key')
    OR (x.payload ? 'contract_key' AND NOT EXISTS (SELECT 1 FROM live c WHERE c.record_type = 'contract' AND c.action <> 'cancelled'
      AND c.record_key = x.payload->>'contract_key')))
$$;
CREATE FUNCTION pg_temp.oe_expect(p_request INTEGER, p_rows TEXT[], p_message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_batch JSONB := pg_temp.oe_run(1, p_request, DATE '2026-12-31');
BEGIN
  PERFORM pg_temp.oe_assert(pg_temp.oe_rows(v_batch) = to_jsonb(p_rows), p_message || ': ' || pg_temp.oe_rows(v_batch)::TEXT);
  PERFORM pg_temp.oe_assert(pg_temp.oe_dangling() = 0, p_message || ': a record points at something 1C never got');
END
$$;

-- A case exported without a sale (opened before «с», pulled in by its payment).
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(21, 'OE Fee Student', 21);
UPDATE platform.student_cases SET handoff_at = TIMESTAMPTZ '2026-11-20 11:00+06' WHERE id = pg_temp.oe_id(21);
SELECT pg_temp.oe_obligation(21, 21, 300000, 'USD');
SELECT pg_temp.oe_event(21, 21, 21, 100000, 'USD', DATE '2026-12-08');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5001, ARRAY['contract case:21:USD new 300000', 'counterparty lead:900021 new',
  'payment event:700021 new 100000'], 'a case without a sale');
-- Its sale row appears with no price and no signing date: the contract stays, with the fee of the case.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(21, 21, '{"applicant_name":"OE Fee Student"}');
UPDATE platform_private.sales_register SET created_at = TIMESTAMPTZ '2026-12-10 10:00+06' WHERE id = pg_temp.oe_id(980021);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5002, ARRAY['contract case:21:USD changed 300000'], 'the case fee survives a row without a price');
-- The row is entered twice: two contracts, two different keys, and the payment's new contract goes with it.
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, lead_id, client_id, source_snapshot)
  VALUES (pg_temp.oe_id(980022), pg_temp.oe_id(1), DATE '2026-12-01', 'pipeline',
    '{"applicant_name":"OE Fee Student","signing_date":"2026-11-25","service_cost_minor":300000,"service_cost_currency":"USD"}',
    pg_temp.oe_id(900021), pg_temp.oe_id(970021), '{}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5003, ARRAY['contract case:21:USD changed', 'contract sale:980022 new 300000',
  'payment event:700021 changed 100000'], 'two rows of one case do not break the export');
-- One row moves to another student, the other is archived: the case gets its contract back under the same key.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(22, 'OE Moved Student', 22);
UPDATE platform_private.sales_register SET linked_lead_id = pg_temp.oe_id(900022) WHERE id = pg_temp.oe_id(980021);
UPDATE platform_private.sales_register SET archived = TRUE WHERE id = pg_temp.oe_id(980022);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5004, ARRAY['contract case:21:USD changed 300000', 'contract sale:980021 new',
  'contract sale:980022 cancelled 300000', 'counterparty lead:900022 new', 'payment event:700021 changed 100000'],
  'a moved row takes its own key and the case keeps its own');

-- Money already sent keeps its key: the same sum appears in the report later, nothing is cancelled and added again.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(23, 'OE Later Sale', 23);
SELECT pg_temp.oe_obligation(23, 23, 100000, 'USD');
SELECT pg_temp.oe_event(23, 23, 23, 40000, 'USD', DATE '2026-12-09');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5005, ARRAY['contract case:23:USD new 100000', 'counterparty lead:900023 new',
  'payment event:700023 new 40000'], 'paid in the case first');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(23, 23, '{"applicant_name":"OE Later Sale","contract_number":"OE-23","signing_date":"2026-12-09","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":40000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5006, ARRAY['contract case:23:USD changed 100000'], 'the report row changes only the contract');
-- The other way round, with dates far apart: the sent payment is changed, only the second one is new.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(24, 'OE Split Dates', 24);
SELECT pg_temp.oe_obligation(24, 24, 100000, 'USD');
SELECT pg_temp.oe_sale(24, 24, '{"applicant_name":"OE Split Dates","signing_date":"2026-12-03","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":40000,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET paid_date = DATE '2026-12-03' WHERE id = pg_temp.oe_id(980024);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5007, ARRAY['contract sale:980024 new 100000', 'counterparty lead:900024 new',
  'payment sale:980024 new 40000'], 'paid in the report first');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_event(24, 24, 24, 40000, 'USD', DATE '2026-12-20');
SELECT pg_temp.oe_event(25, 24, 24, 10000, 'USD', DATE '2026-12-22');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5008, ARRAY['payment event:700025 new 10000', 'payment sale:980024 changed 40000'],
  'the case side takes over without cancel and add');

-- One payment written twice goes once: 30.11 in the report and 02.12 in the case; som in the report and USD in the case.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(25, 'OE Month Edge', 25);
SELECT pg_temp.oe_obligation(25, 25, 100000, 'USD');
SELECT pg_temp.oe_sale(25, 25, '{"applicant_name":"OE Month Edge","signing_date":"2026-11-30","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":20000,"paid_currency":"USD"}');
SELECT pg_temp.oe_event(26, 25, 25, 20000, 'USD', DATE '2026-12-02');
SELECT pg_temp.oe_case(26, 'OE Som Payer', 26);
SELECT pg_temp.oe_obligation(26, 26, 100000, 'USD');
SELECT pg_temp.oe_sale(26, 26, '{"applicant_name":"OE Som Payer","signing_date":"2026-12-11","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":870000,"paid_currency":"KGS"}');
UPDATE platform_private.sales_register SET paid_contract_minor = 10000, paid_contract_currency = 'USD' WHERE id = pg_temp.oe_id(980026);
SELECT pg_temp.oe_event(27, 26, 26, 10000, 'USD', DATE '2026-12-11');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5009, ARRAY['contract sale:980025 new 100000', 'contract sale:980026 new 100000',
  'counterparty lead:900025 new', 'counterparty lead:900026 new', 'payment sale:980025 new 20000',
  'payment sale:980026 new 870000'], 'each payment once, the som one in som');

-- A sibling linked by the mother's phone: own contract, own counterparty, the elder's money untouched.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(27, 'OE Elder', 27);
SELECT pg_temp.oe_obligation(27, 27, 50000, 'USD');
SELECT pg_temp.oe_event(28, 27, 27, 10000, 'USD', DATE '2026-12-05');
INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.oe_id(1), pg_temp.oe_id(27), pg_temp.oe_id(950027), 'mother_mobile_phone', '+996700000027', 'needs_review', 1);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5010, ARRAY['contract case:27:USD new 50000', 'counterparty lead:900027 new',
  'payment event:700028 new 10000'], 'the elder');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(28, 28, '{"applicant_name":"OE Younger","phone":"+996 700 000 027","signing_date":"2026-12-05","service_cost_minor":60000,"service_cost_currency":"USD","paid_minor":10000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
-- Та же сумма в те же дни у похожей пары: без решения человека вторая сторона не уходит, а стоит в списке.
SELECT pg_temp.oe_expect(5011, ARRAY[]::TEXT[], 'the sibling with the same sum waits for a check');
SELECT pg_temp.oe_assert((SELECT x ->> 'held_count' = '1' AND x -> 'held' -> 0 ->> 'sale_id' = pg_temp.oe_id(980028)::TEXT
      AND x -> 'held' -> 0 ->> 'case_id' = pg_temp.oe_id(27)::TEXT AND x -> 'held' -> 0 ->> 'side' = 'sale'
      AND x -> 'held' -> 0 ->> 'reason' = 'amount' AND x -> 'held' -> 0 ->> 'sale_name' = 'OE Younger'
      AND x -> 'held' -> 0 ->> 'case_name' = 'OE Elder'
      AND x -> 'held' -> 0 -> 'records' @> '[{"type":"payment","currency":"USD","amount_minor":10000,"count":1}]'::JSONB
    FROM (SELECT pg_temp.oe_status(2) AS x) q), 'the held pair is listed with its sum: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);
CREATE FUNCTION pg_temp.oe_release(p_actor INTEGER, p_sale INTEGER, p_case INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.oe_as(p_actor, format('SELECT platform.onec_export_unrelated_v1(%L, %L, %L)', pg_temp.oe_id(1), pg_temp.oe_id(p_sale), pg_temp.oe_id(p_case)))
$$;
SELECT pg_temp.oe_assert(pg_temp.oe_release(4, 980028, 27) ->> 'error' = '42501' AND pg_temp.oe_release(6, 980028, 27) ->> 'error' = '42501'
  AND pg_temp.oe_release(2, 980028, 999) ->> 'error' = '22023'
  AND pg_temp.oe_as(1, format('SELECT CASE WHEN set_config(''transaction_read_only'', ''on'', TRUE) = ''on''
      THEN platform.onec_export_unrelated_v1(%L, %L, %L) END', pg_temp.oe_id(1), pg_temp.oe_id(980028), pg_temp.oe_id(27))) ->> 'error' = '25006',
  'only the Admin and the accountant decide, and not in «Смотреть как»');
SELECT pg_temp.oe_assert(pg_temp.oe_release(2, 980028, 27) ->> 'ok' = 'true' AND pg_temp.oe_status(2) ->> 'held_count' = '0', 'different people: released');
SELECT pg_temp.oe_expect(5015, ARRAY['contract sale:980028 new 60000', 'counterparty lead:900028 new',
  'payment sale:980028 new 10000'], 'the sibling is another person');

-- The same request with other dates, and «Смотреть как», write nothing; «выгружено до» does not move back.
SELECT pg_temp.oe_assert(pg_temp.oe_run(2, 4001, DATE '2026-12-30') ->> 'error' = '22023', 'another period is not a repeat');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_event(29, 27, 27, 5000, 'USD', DATE '2026-12-28');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_assert(pg_temp.oe_as(1, format('SELECT CASE WHEN set_config(''transaction_read_only'', ''on'', TRUE) = ''on''
    THEN platform.onec_export_run_v1(%L, DATE ''2026-12-01'', DATE ''2026-12-31'', %L) END', pg_temp.oe_id(1), pg_temp.oe_id(5012)))
  ->> 'error' = '25006', '«Смотреть как» cannot export');
SELECT pg_temp.oe_assert(pg_temp.oe_rows(pg_temp.oe_run(1, 5013, DATE '2026-12-30')) = to_jsonb(ARRAY['payment event:700029 new 5000'])
  AND pg_temp.oe_status(1) -> 'last' ->> 'period_to' = '2026-12-31', '«выгружено до» is the latest «по» of all files');

-- Old «SOM» in the case, «KGS» in the report: the same soms, one record, and 1C never sees «SOM».
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(30, 'OE Old Som', 30);
SELECT pg_temp.oe_obligation(30, 30, 2000000, 'SOM');
SELECT pg_temp.oe_event(30, 30, 30, 2000000, 'SOM', DATE '2026-12-22');
SELECT pg_temp.oe_sale(30, 30, '{"applicant_name":"OE Old Som","signing_date":"2026-12-22","service_cost_minor":2000000,"service_cost_currency":"KGS","paid_minor":2000000,"paid_currency":"KGS"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5014, ARRAY['contract sale:980030 new 2000000', 'counterparty lead:900030 new',
  'payment sale:980030 new 2000000'], 'one som payment');
SELECT pg_temp.oe_assert(NOT EXISTS (SELECT 1 FROM platform_private.onec_export_items i
    WHERE i.organization_id = pg_temp.oe_id(1) AND i.payload->>'currency' = 'SOM'), 'no SOM reaches 1C');

-- ---------------------------------------------------------------------------
-- 6. Nothing twice, nothing lost: held and listed instead.
-- ---------------------------------------------------------------------------
-- The same person recorded twice: Latin in the case, Cyrillic and no lead in the report. The money goes once, under the sale.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(40, 'Aigerim Toktosunova', 40);
SELECT pg_temp.oe_obligation(40, 40, 144100, 'USD');
SELECT pg_temp.oe_event(40, 40, 40, 44100, 'USD', DATE '2026-12-10');
SELECT pg_temp.oe_sale(40, NULL, '{"applicant_name":"Айгерим Токтосунова","signing_date":"2026-12-10","service_cost_minor":144100,"service_cost_currency":"USD","paid_minor":44100,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6001, ARRAY['contract sale:980040 new 144100', 'counterparty sale:980040 new',
  'payment sale:980040 new 44100'], 'a sale without a case and a case with the same sum go once');
SELECT pg_temp.oe_assert((SELECT x ->> 'side' = 'case' AND x ->> 'reason' = 'amount' AND x -> 'records' @> '[{"type":"contract","amount_minor":144100},{"type":"payment","amount_minor":44100,"count":1}]'::JSONB
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'sale_id' = pg_temp.oe_id(980040)::TEXT),
  'the case side is listed: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);
SELECT pg_temp.oe_assert(pg_temp.oe_release(1, 980040, 40) ->> 'ok' = 'true', 'released');
SELECT pg_temp.oe_expect(6002, ARRAY['contract case:40:USD new 144100', 'counterparty lead:900040 new',
  'payment event:700040 new 44100'], 'different people: both go');

-- The student's own phone from the questionnaire: the same person under another lead, one payment under the sale key.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(41, 'OE Latin Student', 41);
SELECT pg_temp.oe_obligation(41, 41, 133300, 'USD');
SELECT pg_temp.oe_event(41, 41, 41, 33300, 'USD', DATE '2026-12-14');
INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.oe_id(1), pg_temp.oe_id(41), pg_temp.oe_id(950041), 'mobile_phone', '+996 555 000 041', 'needs_review', 1);
SELECT pg_temp.oe_sale(41, 999, '{"applicant_name":"ОЕ Кириллица","phone":"0555000041","signing_date":"2026-12-14","service_cost_minor":133300,"service_cost_currency":"USD","paid_minor":33300,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6003, ARRAY['contract sale:980041 new 133300', 'counterparty lead:900999 new',
  'payment sale:980041 new 33300'], 'the own phone links the sale to the case');

-- One to one: two equal payments in the report (31.11 edge) and two in the case are two, not three.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(42, 'OE Two Payments', 42);
SELECT pg_temp.oe_obligation(42, 42, 111000, 'USD');
SELECT pg_temp.oe_sale(42, 42, '{"applicant_name":"OE Two Payments","signing_date":"2026-11-30","service_cost_minor":111000,"service_cost_currency":"USD","paid_minor":55500,"paid_currency":"USD"}');
INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency, created_by_membership_id)
  VALUES (pg_temp.oe_id(990042), pg_temp.oe_id(1), pg_temp.oe_id(980042), DATE '2026-11-30', 55500, 'USD', pg_temp.oe_id(302));
SELECT pg_temp.oe_event(42, 42, 42, 55500, 'USD', DATE '2026-12-01');
SELECT pg_temp.oe_event(43, 42, 42, 55500, 'USD', DATE '2026-12-01');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6004, ARRAY['contract sale:980042 new 111000', 'counterparty lead:900042 new',
  'payment extra:990042 new 55500', 'payment sale:980042 new 55500'], 'matching is one to one');

-- Two sales of one case both go; the first one already sent is never cancelled.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(43, 'OE Two Sales', 43);
SELECT pg_temp.oe_sale(43, 43, '{"applicant_name":"OE Two Sales","signing_date":"2026-12-10","service_cost_minor":31100,"service_cost_currency":"USD","paid_minor":31100,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6005, ARRAY['contract sale:980043 new 31100', 'counterparty lead:900043 new',
  'payment sale:980043 new 31100'], 'the first sale of the case');
SET LOCAL session_replication_role = replica;
-- Вторая продажа того же лида бывает только из воронки: на лид одна ручная строка и одна из воронки.
SET LOCAL session_replication_role = replica;
CREATE FUNCTION pg_temp.oe_funnel_sale(p_n INTEGER, p_lead INTEGER, p_fields JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, lead_id, client_id, source_snapshot)
  VALUES (pg_temp.oe_id(980000 + p_n), pg_temp.oe_id(1), DATE '2026-12-01', 'pipeline', p_fields, pg_temp.oe_id(900000 + p_lead),
    pg_temp.oe_id(970000 + p_n), '{}');
END
$$;
SELECT pg_temp.oe_funnel_sale(44, 43, '{"applicant_name":"OE Two Sales","signing_date":"2026-12-10","service_cost_minor":51100,"service_cost_currency":"USD","paid_minor":51100,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6006, ARRAY['contract sale:980044 new 51100', 'payment sale:980044 new 51100'],
  'the bigger second sale does not cancel the first');

-- Two sales and two cases of one lead, names spelled differently: the sales go, both cases wait.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(45, 'OE Twin One', 45);
-- Открытое дело у лида одно, поэтому первое из двух закрыто.
UPDATE platform.student_cases SET state = 'closed', closed_at = TIMESTAMPTZ '2026-12-20 11:00+06' WHERE id = pg_temp.oe_id(45);
SELECT pg_temp.oe_case(46, 'OE Twin Two', 45);
SELECT pg_temp.oe_obligation(45, 45, 122200, 'USD');
SELECT pg_temp.oe_obligation(46, 46, 123300, 'USD');
SELECT pg_temp.oe_event(45, 45, 45, 22200, 'USD', DATE '2026-12-12');
SELECT pg_temp.oe_event(46, 46, 46, 23300, 'USD', DATE '2026-12-13');
SELECT pg_temp.oe_sale(45, 45, '{"applicant_name":"ОЕ Первый","signing_date":"2026-12-12","service_cost_minor":122200,"service_cost_currency":"USD","paid_minor":22200,"paid_currency":"USD"}');
SELECT pg_temp.oe_funnel_sale(46, 45, '{"applicant_name":"ОЕ Второй","signing_date":"2026-12-13","service_cost_minor":123300,"service_cost_currency":"USD","paid_minor":23300,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6007, ARRAY['contract sale:980045 new 122200', 'contract sale:980046 new 123300', 'counterparty lead:900045 new',
  'payment sale:980045 new 22200', 'payment sale:980046 new 23300'], 'one lead, two and two: each sum once');
SELECT pg_temp.oe_assert((SELECT count(*) = 4 AND bool_and(x ->> 'reason' = 'lead' AND x ->> 'side' = 'case')
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'case_id' IN (pg_temp.oe_id(45)::TEXT, pg_temp.oe_id(46)::TEXT)),
  'both cases are listed against both sales: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);

-- The same report row twice and nothing in the case to confirm a second payment: one goes, the repeat is listed.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(47, 'OE Repeated Row', 47);
SELECT pg_temp.oe_sale(47, 47, '{"applicant_name":"OE Repeated Row","signing_date":"2026-12-15","service_cost_minor":11100,"service_cost_currency":"USD","paid_minor":11100,"paid_currency":"USD"}');
SELECT pg_temp.oe_funnel_sale(48, 47, '{"applicant_name":"OE Repeated Row","signing_date":"2026-12-15","service_cost_minor":11100,"service_cost_currency":"USD","paid_minor":11100,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6008, ARRAY['contract sale:980047 new 11100', 'contract sale:980048 new 11100', 'counterparty lead:900047 new',
  'payment sale:980047 new 11100'], 'a repeated row goes once');
SELECT pg_temp.oe_assert((SELECT x ->> 'reason' = 'repeat' AND x ->> 'sale_id' = pg_temp.oe_id(980048)::TEXT
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'case_id' = pg_temp.oe_id(47)::TEXT),
  'the repeat is listed: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);
SELECT pg_temp.oe_assert(pg_temp.oe_run(1, 6009, DATE '2026-12-31') -> 'batch_id' = 'null'::JSONB, 'held money is not offered again');

-- Past files: every export is listed with its rows, and can be downloaded again.
SELECT pg_temp.oe_assert((SELECT jsonb_array_length(x -> 'batches') = 12 AND (x -> 'batches' -> 0 ->> 'rows')::INT = 4
      AND x -> 'batches' -> 0 ->> 'by' = 'OE Actor 1' AND x -> 'batches' -> 0 ->> 'period_to' = '2026-12-31'
    FROM (SELECT pg_temp.oe_status(1) AS x) q), 'the latest twelve files: ' || (pg_temp.oe_status(1) -> 'batches')::TEXT);

\echo ONEC_EXPORT_SUITE_PASSED
ROLLBACK;
