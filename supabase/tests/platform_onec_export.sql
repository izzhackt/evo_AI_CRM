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
-- Ссылка на то, что ждёт решения: строка отчёта, дело, запись отчёта или дела (номера как в фикстуре).
CREATE FUNCTION pg_temp.oe_ref(p_kind TEXT, p_n INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT p_kind || ':' || pg_temp.oe_id(CASE p_kind WHEN 'case' THEN p_n WHEN 'event' THEN 700000 + p_n WHEN 'extra' THEN 990000 + p_n
    ELSE 980000 + p_n END)::TEXT
$$;
GRANT EXECUTE ON FUNCTION pg_temp.oe_ref(TEXT, INTEGER) TO authenticated;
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
      'platform.onec_export_batch_v1(uuid,uuid)'::regprocedure, 'platform.onec_export_status_v1(uuid)'::regprocedure,
      'platform.onec_export_release_v1(uuid,text,text)'::regprocedure))
  AND NOT has_function_privilege('authenticated', 'platform_private.onec_export_source(uuid,date)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.onec_export_moved(text,uuid,boolean)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.onec_export_diff(uuid,date,date)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.onec_export_batch_payload(uuid,uuid)', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'platform_private.onec_export_batches', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform_private.onec_export_items', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform_private.onec_export_covers', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform_private.onec_export_apart', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform_private.onec_export_holds', 'SELECT'),
  'four commands for authenticated only; the journal and helpers stay private');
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
-- Its sale row appears with no price and no signing date: the only row of the case carries the case fee, so it is that contract.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(21, 21, '{"applicant_name":"OE Fee Student"}');
UPDATE platform_private.sales_register SET created_at = TIMESTAMPTZ '2026-12-10 10:00+06' WHERE id = pg_temp.oe_id(980021);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5002, ARRAY[]::TEXT[], 'the sent case contract stays as it is');
SELECT pg_temp.oe_assert(pg_temp.oe_status(2) ->> 'held_count' = '0', 'and nothing waits: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);
-- A second row with the fee's price appears: the first row stays the sent contract, the new one waits as a repeat.
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, lead_id, client_id, source_snapshot)
  VALUES (pg_temp.oe_id(980022), pg_temp.oe_id(1), DATE '2026-12-01', 'pipeline',
    '{"applicant_name":"OE Fee Student","signing_date":"2026-12-02","service_cost_minor":300000,"service_cost_currency":"USD"}',
    pg_temp.oe_id(900021), pg_temp.oe_id(970021), '{}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5003, ARRAY[]::TEXT[], 'nothing twice');
SELECT pg_temp.oe_assert((SELECT count(*) = 1 FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x
    WHERE x ->> 'a' = pg_temp.oe_ref('row', 22) AND x ->> 'reason' = 'repeat' AND x ->> 'b' = pg_temp.oe_ref('row', 21)
      AND x -> 'records' @> '[{"type":"contract"}]'::JSONB), 'the second contract is listed: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);
-- One row moves to another student, the other is archived: the sent case records are not rewritten.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(22, 'OE Moved Student', 22);
UPDATE platform_private.sales_register SET linked_lead_id = pg_temp.oe_id(900022) WHERE id = pg_temp.oe_id(980021);
UPDATE platform_private.sales_register SET archived = TRUE WHERE id = pg_temp.oe_id(980022);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(5004, ARRAY['contract sale:980021 new', 'counterparty lead:900022 new'],
  'a moved row goes on its own; nothing sent is changed or cancelled');

-- Money already sent stays as it is: the same sum appears in the report later and is not sent again.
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
SELECT pg_temp.oe_expect(5006, ARRAY[]::TEXT[], 'the report row is the sent contract and payment');
-- The other way round, with dates far apart: the sent payment stays, the case payments wait for a person.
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
SELECT pg_temp.oe_expect(5008, ARRAY[]::TEXT[], 'the sent payment is not rewritten and nothing is sent twice');
SELECT pg_temp.oe_assert((SELECT count(*) = 2 AND bool_and(x ->> 'side' = 'case' AND x ->> 'b' = pg_temp.oe_ref('sale', 24)
      AND x ->> 'reason' = CASE WHEN x ->> 'a' = pg_temp.oe_ref('event', 24) THEN 'several' ELSE 'money' END)
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'case_id' = pg_temp.oe_id(24)::TEXT),
  'both case payments are listed: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);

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
SELECT pg_temp.oe_assert((SELECT count(*) = 1 AND bool_and(x ->> 'b' = pg_temp.oe_ref('case', 27) AND x ->> 'side' = 'report'
      AND x ->> 'reason' = 'parent' AND x ->> 'name' = 'OE Younger' AND x ->> 'other_name' = 'OE Elder'
      AND x ->> 'case_id' = pg_temp.oe_id(27)::TEXT
      AND x -> 'records' @> '[{"type":"payment","currency":"USD","amount_minor":10000,"count":1}]'::JSONB)
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'a' = pg_temp.oe_ref('row', 28)),
  'the held pair is listed with its sum: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);
CREATE FUNCTION pg_temp.oe_release(p_actor INTEGER, p_held TEXT, p_other TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.oe_as(p_actor, format('SELECT platform.onec_export_release_v1(%L, %L, %L)', pg_temp.oe_id(1), p_held, p_other))
$$;
SELECT pg_temp.oe_assert(pg_temp.oe_release(4, pg_temp.oe_ref('row', 28), pg_temp.oe_ref('case', 27)) ->> 'error' = '42501'
  AND pg_temp.oe_release(6, pg_temp.oe_ref('row', 28), pg_temp.oe_ref('case', 27)) ->> 'error' = '42501'
  AND pg_temp.oe_release(2, pg_temp.oe_ref('row', 28), pg_temp.oe_ref('case', 999)) ->> 'error' = '22023'
  AND pg_temp.oe_release(2, pg_temp.oe_ref('row', 28), 'student:' || pg_temp.oe_id(27)) ->> 'error' = '22023'
  AND pg_temp.oe_release(2, pg_temp.oe_ref('row', 28), pg_temp.oe_ref('row', 28)) ->> 'error' = '22023'
  AND pg_temp.oe_as(1, format('SELECT CASE WHEN set_config(''transaction_read_only'', ''on'', TRUE) = ''on''
      THEN platform.onec_export_release_v1(%L, %L, %L) END', pg_temp.oe_id(1), pg_temp.oe_ref('row', 28), pg_temp.oe_ref('case', 27))) ->> 'error' = '25006',
  'only the Admin and the accountant decide, and not in «Смотреть как»');
SELECT pg_temp.oe_assert(pg_temp.oe_release(2, pg_temp.oe_ref('row', 28), pg_temp.oe_ref('case', 27)) ->> 'ok' = 'true'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'a' = pg_temp.oe_ref('row', 28)),
  'different people: released');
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
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'b' = pg_temp.oe_ref('row', 40)),
  'the case side is listed: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);
SELECT pg_temp.oe_assert(pg_temp.oe_release(1, pg_temp.oe_ref('case', 40), pg_temp.oe_ref('row', 40)) ->> 'ok' = 'true', 'released');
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

-- Several candidates are not guessed: two equal payments in the report (30.11) and two in the case wait for a person.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(42, 'OE Two Payments', 42);
SELECT pg_temp.oe_obligation(42, 42, 111000, 'USD');
SELECT pg_temp.oe_sale(42, 42, '{"applicant_name":"OE Two Payments","signing_date":"2026-11-30","service_cost_minor":111000,"service_cost_currency":"USD","paid_minor":55500,"paid_currency":"USD"}');
INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency, created_by_membership_id)
  VALUES (pg_temp.oe_id(990042), pg_temp.oe_id(1), pg_temp.oe_id(980042), DATE '2026-11-30', 55500, 'USD', pg_temp.oe_id(302));
SELECT pg_temp.oe_event(42, 42, 42, 55500, 'USD', DATE '2026-12-01');
SELECT pg_temp.oe_event(43, 42, 42, 55500, 'USD', DATE '2026-12-01');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6004, ARRAY[]::TEXT[], 'two by two is not guessed; the contract of November stays out');
SELECT pg_temp.oe_assert((SELECT count(*) = 2 AND bool_and(x ->> 'reason' = 'several' AND x ->> 'side' = 'case')
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'case_id' = pg_temp.oe_id(42)::TEXT),
  'both case payments are listed: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);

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
SELECT pg_temp.oe_assert((SELECT count(*) = 2 AND bool_and(x ->> 'reason' = 'lead' AND x ->> 'side' = 'case')
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'case_id' IN (pg_temp.oe_id(45)::TEXT, pg_temp.oe_id(46)::TEXT)),
  'both cases are listed against both sales: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);

-- The same report row twice and nothing in the case to confirm a second payment: one goes, the repeat is listed.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(47, 'OE Repeated Row', 47);
SELECT pg_temp.oe_sale(47, 47, '{"applicant_name":"OE Repeated Row","signing_date":"2026-12-15","service_cost_minor":11100,"service_cost_currency":"USD","paid_minor":11100,"paid_currency":"USD"}');
SELECT pg_temp.oe_funnel_sale(48, 47, '{"applicant_name":"OE Repeated Row","signing_date":"2026-12-15","service_cost_minor":11100,"service_cost_currency":"USD","paid_minor":11100,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(6008, ARRAY['contract sale:980047 new 11100', 'counterparty lead:900047 new',
  'payment sale:980047 new 11100'], 'a repeated row goes once, with its contract');
SELECT pg_temp.oe_assert((SELECT bool_and(x ->> 'reason' = 'repeat') AND bool_or(x ->> 'a' = pg_temp.oe_ref('row', 48))
    FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'case_id' = pg_temp.oe_id(47)::TEXT),
  'the repeat is listed: ' || (pg_temp.oe_status(2) -> 'held')::TEXT);
SELECT pg_temp.oe_assert(pg_temp.oe_run(1, 6009, DATE '2026-12-31') -> 'batch_id' = 'null'::JSONB, 'held money is not offered again');

-- Past files: every export is listed with its rows, and can be downloaded again.
SELECT pg_temp.oe_assert((SELECT jsonb_array_length(x -> 'batches') = 12 AND (x -> 'batches' -> 0 ->> 'rows')::INT = 3
      AND x -> 'batches' -> 0 ->> 'by' = 'OE Actor 1' AND x -> 'batches' -> 0 ->> 'period_to' = '2026-12-31'
    FROM (SELECT pg_temp.oe_status(1) AS x) q), 'the latest twelve files: ' || (pg_temp.oe_status(1) -> 'batches')::TEXT);

-- ---------------------------------------------------------------------------
-- 7. Six cases found in review (02.01.2027): sent records stay, doubts are listed.
-- ---------------------------------------------------------------------------
-- What waits for a person, by what waits and what it looks like.
CREATE FUNCTION pg_temp.oe_waits(p_a TEXT, p_b TEXT, p_reason TEXT) RETURNS BOOLEAN LANGUAGE SQL AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.onec_export_source(pg_temp.oe_id(1)) s
    WHERE s.hold ->> 'a' = p_a AND s.hold ->> 'b' = p_b AND s.hold ->> 'reason' = p_reason)
$$;

-- 7.1 A younger sibling without a lead, linked only by the mother's phone: own sum and price are listed, the elder's go.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(101, 'OE Mother Elder', 101);
SELECT pg_temp.oe_obligation(101, 101, 50000, 'USD');
SELECT pg_temp.oe_event(101, 101, 101, 10100, 'USD', DATE '2026-12-05');
INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.oe_id(1), pg_temp.oe_id(101), pg_temp.oe_id(950101), 'mother_mobile_phone', '+996700000101', 'needs_review', 1);
SELECT pg_temp.oe_sale(101, NULL, '{"applicant_name":"OE Mother Younger","phone":"+996 700 000 101","signing_date":"2026-12-06","service_cost_minor":40000,"service_cost_currency":"USD","paid_minor":6000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7001, ARRAY['contract case:101:USD new 50000', 'counterparty lead:900101 new', 'payment event:700101 new 10100'],
  'the elder goes with the elder''s price, the younger waits');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 101), pg_temp.oe_ref('case', 101), 'parent')
  AND (SELECT count(*) = 2 FROM platform_private.onec_export_source(pg_temp.oe_id(1)) s
    WHERE s.hold ->> 'a' = pg_temp.oe_ref('row', 101) AND s.payload ->> 'amount_minor' IN ('6000', '40000')),
  'the sibling''s payment and contract are listed');

-- 7.2 35 000 KGS in the report (400 USD by contract) and two case payments of 200 USD: the report goes, the case waits.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(102, 'OE Som Split', 102);
SELECT pg_temp.oe_obligation(102, 102, 100000, 'USD');
SELECT pg_temp.oe_sale(102, 102, '{"applicant_name":"OE Som Split","signing_date":"2026-12-10","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":3500000,"paid_currency":"KGS"}');
UPDATE platform_private.sales_register SET paid_contract_minor = 40000, paid_contract_currency = 'USD' WHERE id = pg_temp.oe_id(980102);
SELECT pg_temp.oe_event(102, 102, 102, 20000, 'USD', DATE '2026-12-10');
SELECT pg_temp.oe_event(103, 102, 102, 20000, 'USD', DATE '2026-12-11');
-- The same with a top-up in soms.
SELECT pg_temp.oe_case(103, 'OE Som Topup', 103);
SELECT pg_temp.oe_obligation(103, 103, 100000, 'USD');
SELECT pg_temp.oe_sale(103, 103, '{"applicant_name":"OE Som Topup","signing_date":"2026-12-01","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":10200,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET paid_date = DATE '2026-12-01' WHERE id = pg_temp.oe_id(980103);
INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency, created_by_membership_id)
  VALUES (pg_temp.oe_id(990103), pg_temp.oe_id(1), pg_temp.oe_id(980103), DATE '2026-12-12', 1750000, 'KGS', pg_temp.oe_id(302));
SELECT pg_temp.oe_event(104, 103, 103, 10200, 'USD', DATE '2026-12-01');
SELECT pg_temp.oe_event(105, 103, 103, 10200, 'USD', DATE '2026-12-12');
SELECT pg_temp.oe_event(106, 103, 103, 10200, 'USD', DATE '2026-12-13');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7002, ARRAY['contract sale:980102 new 100000', 'contract sale:980103 new 100000', 'counterparty lead:900102 new',
  'counterparty lead:900103 new', 'payment extra:990103 new 1750000', 'payment sale:980102 new 3500000',
  'payment sale:980103 new 10200'], 'one side of each sum goes');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('event', 102), pg_temp.oe_ref('sale', 102), 'money')
  AND pg_temp.oe_waits(pg_temp.oe_ref('event', 103), pg_temp.oe_ref('sale', 102), 'money')
  AND pg_temp.oe_waits(pg_temp.oe_ref('event', 105), pg_temp.oe_ref('extra', 103), 'money')
  AND pg_temp.oe_waits(pg_temp.oe_ref('event', 106), pg_temp.oe_ref('extra', 103), 'money'), 'the case payments are listed');

-- 7.3 A twin of the sale that is linked to no case, next to a case that has its own sale: 500 goes once, the twin is listed.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(104, 'OE Twin Payer', 104);
SELECT pg_temp.oe_obligation(104, 104, 100000, 'USD');
SELECT pg_temp.oe_sale(104, 104, '{"applicant_name":"OE Twin Payer","phone":"+996 700 000 104","signing_date":"2026-12-03","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":50000,"paid_currency":"USD"}');
SELECT pg_temp.oe_event(107, 104, 104, 50000, 'USD', DATE '2026-12-03');
-- Twin by the phone, and a copy with no common sign at all (same sum, price and day).
SELECT pg_temp.oe_sale(105, NULL, '{"applicant_name":"ОЕ Двойник","phone":"+996 700 000 104","signing_date":"2026-12-03","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":50000,"paid_currency":"USD"}');
SELECT pg_temp.oe_sale(106, NULL, '{"applicant_name":"ОЕ Копия","signing_date":"2026-12-04","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":50000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7003, ARRAY['contract sale:980104 new 100000', 'counterparty lead:900104 new', 'payment sale:980104 new 50000'],
  'the twins do not go');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 105), pg_temp.oe_ref('row', 104), 'repeat')
  AND pg_temp.oe_waits(pg_temp.oe_ref('row', 106), pg_temp.oe_ref('row', 104), 'repeat'), 'both twins are listed');

-- 7.4 The sale was sent, then the lead got a second case: nothing moves, the money is not sent under a second key.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(107, 'OE Second Case', 107);
SELECT pg_temp.oe_obligation(107, 107, 100000, 'USD');
SELECT pg_temp.oe_sale(107, 107, '{"applicant_name":"OE Second Case","signing_date":"2026-12-10","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":20000,"paid_currency":"USD"}');
SELECT pg_temp.oe_event(108, 107, 107, 20000, 'USD', DATE '2026-12-10');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7004, ARRAY['contract sale:980107 new 100000', 'counterparty lead:900107 new', 'payment sale:980107 new 20000'],
  'the sale and its case payment once');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET state = 'closed', closed_at = TIMESTAMPTZ '2026-12-20 11:00+06' WHERE id = pg_temp.oe_id(107);
SELECT pg_temp.oe_case(108, 'OE Second Case', 107);
SELECT pg_temp.oe_obligation(108, 108, 120000, 'USD');
-- The same money written once more, into the new case.
SELECT pg_temp.oe_event(109, 108, 108, 20000, 'USD', DATE '2026-12-11');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7005, ARRAY['contract case:108:USD new 120000'], 'the second contract goes, the money does not');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('event', 109), pg_temp.oe_ref('sale', 107), 'lead'), 'the copy in the new case is listed');

-- 7.5 Sale A sent, its double B held, then the payment is written in the case with B's date: B does not go.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(109, 'OE Double One', 109);
SELECT pg_temp.oe_obligation(109, 109, 100000, 'USD');
SELECT pg_temp.oe_sale(109, 109, '{"applicant_name":"OE Double One","signing_date":"2026-12-01","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":30000,"paid_currency":"USD"}');
SELECT pg_temp.oe_case(111, 'OE Double Two', 111);
SELECT pg_temp.oe_obligation(111, 111, 100000, 'USD');
SELECT pg_temp.oe_sale(111, 111, '{"applicant_name":"OE Double Two","signing_date":"2026-12-01","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":31000,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET paid_date = DATE '2026-12-01' WHERE id IN (pg_temp.oe_id(980109), pg_temp.oe_id(980111));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7006, ARRAY['contract sale:980109 new 100000', 'contract sale:980111 new 100000', 'counterparty lead:900109 new',
  'counterparty lead:900111 new', 'payment sale:980109 new 30000', 'payment sale:980111 new 31000'], 'the first rows');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_funnel_sale(110, 109, '{"applicant_name":"OE Double One","signing_date":"2026-12-12","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":30000,"paid_currency":"USD"}');
SELECT pg_temp.oe_funnel_sale(112, 111, '{"applicant_name":"OE Double Two","signing_date":"2026-12-12","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":31000,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET paid_date = DATE '2026-12-12' WHERE id IN (pg_temp.oe_id(980110), pg_temp.oe_id(980112));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7007, ARRAY[]::TEXT[], 'the doubles wait');
SET LOCAL session_replication_role = replica;
-- One payment near the double only, one near both.
SELECT pg_temp.oe_event(110, 109, 109, 30000, 'USD', DATE '2026-12-12');
SELECT pg_temp.oe_event(111, 111, 111, 31000, 'USD', DATE '2026-12-05');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7008, ARRAY[]::TEXT[], 'the double never goes, whatever the case payment is dated');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 110), pg_temp.oe_ref('row', 109), 'repeat')
  AND pg_temp.oe_waits(pg_temp.oe_ref('event', 110), pg_temp.oe_ref('sale', 109), 'several'), 'the double and the unclear payment are listed');

-- 7.6 A held row dated before the start is linked later: the sent payment is not cancelled.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(113, 'OE Early Row', 113);
SELECT pg_temp.oe_obligation(113, 113, 100000, 'USD');
SELECT pg_temp.oe_event(113, 113, 113, 41000, 'USD', DATE '2026-12-10');
SELECT pg_temp.oe_case(116, 'OE Earlier Row', 116);
SELECT pg_temp.oe_obligation(116, 116, 100000, 'USD');
SELECT pg_temp.oe_event(116, 116, 116, 42000, 'USD', DATE '2026-12-10');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7009, ARRAY['contract case:113:USD new 100000', 'contract case:116:USD new 100000', 'counterparty lead:900113 new',
  'counterparty lead:900116 new', 'payment event:700113 new 41000', 'payment event:700116 new 42000'], 'paid in the cases');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(114, NULL, '{"applicant_name":"ОЕ Ранняя","signing_date":"2026-11-28","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":41000,"paid_currency":"USD"}');
SELECT pg_temp.oe_sale(115, NULL, '{"applicant_name":"ОЕ Совсем Ранняя","signing_date":"2026-11-15","service_cost_minor":100000,"service_cost_currency":"USD","paid_minor":42000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7010, ARRAY[]::TEXT[], 'the early rows do not go');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET linked_lead_id = pg_temp.oe_id(900113) WHERE id = pg_temp.oe_id(980114);
UPDATE platform_private.sales_register SET linked_lead_id = pg_temp.oe_id(900116) WHERE id = pg_temp.oe_id(980115);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7011, ARRAY[]::TEXT[], 'a later link cancels nothing and adds nothing');

-- 7.7 Two rows of one student without a price, with different sums: one contract goes, the other is listed; both payments go.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(117, 'OE No Price', 117);
SELECT pg_temp.oe_sale(117, 117, '{"applicant_name":"OE No Price","signing_date":"2026-12-05","paid_minor":12000,"paid_currency":"USD"}');
SELECT pg_temp.oe_funnel_sale(118, 117, '{"applicant_name":"OE No Price","signing_date":"2026-12-06","paid_minor":13000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7012, ARRAY['contract sale:980117 new', 'counterparty lead:900117 new', 'payment sale:980117 new 12000',
  'payment sale:980118 new 13000'], 'one contract without a price, both payments');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 118), pg_temp.oe_ref('row', 117), 'repeat'), 'the second empty row is listed');

-- 7.8 What waited at an export keeps waiting, whatever changes next to it. A row that shares its name with two cases stays held
-- when both cases are renamed; an edit of the row itself asks again.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(120, 'OE Kept Question', 120);
SELECT pg_temp.oe_obligation(120, 120, 99100, 'USD');
SELECT pg_temp.oe_case(121, 'OE Kept Question', 121);
SELECT pg_temp.oe_obligation(121, 121, 99050, 'USD');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7013, ARRAY['contract case:120:USD new 99100', 'contract case:121:USD new 99050', 'counterparty lead:900120 new',
  'counterparty lead:900121 new'], 'the cases go first');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(120, NULL, '{"applicant_name":"OE Kept Question","signing_date":"2026-12-04","service_cost_minor":98100,"service_cost_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7014, ARRAY[]::TEXT[], 'the row waits by name');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 120), pg_temp.oe_ref('case', 120), 'name'), 'listed by name');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET student_display_name = 'OE Renamed Student' WHERE id = pg_temp.oe_id(120);
UPDATE platform.student_cases SET student_display_name = 'OE Other Student' WHERE id = pg_temp.oe_id(121);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7015, ARRAY['counterparty lead:900120 changed', 'counterparty lead:900121 changed'],
  'other records changing do not let the row go');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 120), pg_temp.oe_ref('case', 120), 'name'), 'still listed');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET fields = fields || '{"service_cost_minor":98200}' WHERE id = pg_temp.oe_id(980120);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7034, ARRAY['contract sale:980120 new 98200', 'counterparty sale:980120 new'], 'the edited row is asked again');

-- 7.9 An unlinked row at the price of a case contract already in 1C waits; the student's own row takes the contract.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(122, 'OE Price Twin', 122);
SELECT pg_temp.oe_obligation(122, 122, 99700, 'USD');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7016, ARRAY['contract case:122:USD new 99700', 'counterparty lead:900122 new'], 'the case contract');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(122, NULL, '{"applicant_name":"ОЕ Двойник","signing_date":"2026-12-03","service_cost_minor":99700,"service_cost_currency":"USD"}');
SELECT pg_temp.oe_funnel_sale(123, 122, '{"applicant_name":"OE Price Twin","signing_date":"2026-12-02","service_cost_minor":99700,"service_cost_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7017, ARRAY[]::TEXT[], 'the unlinked twin does not go');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 122), pg_temp.oe_ref('case', 122), 'contract'), 'it waits');
-- An older row with the same price entered later: the row that already stands for the contract keeps its place.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(124, 122, '{"applicant_name":"OE Price Twin","signing_date":"2026-12-01","service_cost_minor":99700,"service_cost_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7018, ARRAY[]::TEXT[], 'the covered row does not become a second contract');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 124), pg_temp.oe_ref('row', 123), 'repeat'), 'the new one waits');

-- 7.10 «Это разное» answers what was asked: the contract question of a repeated row leaves its money question open.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(126, 'OE Scope', 126);
SELECT pg_temp.oe_sale(126, 126, '{"applicant_name":"OE Scope","signing_date":"2026-12-10","service_cost_minor":97000,"service_cost_currency":"USD","paid_minor":37000,"paid_currency":"USD"}');
SELECT pg_temp.oe_funnel_sale(127, 126, '{"applicant_name":"OE Scope","signing_date":"2026-12-10","service_cost_minor":97000,"service_cost_currency":"USD","paid_minor":37000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7019, ARRAY['contract sale:980126 new 97000', 'counterparty lead:900126 new', 'payment sale:980126 new 37000'],
  'one of the two');
SELECT pg_temp.oe_assert(pg_temp.oe_release(2, pg_temp.oe_ref('row', 127), pg_temp.oe_ref('row', 126)) ->> 'ok' = 'true', 'contract answered');
SELECT pg_temp.oe_expect(7020, ARRAY['contract sale:980127 new 97000'], 'only the contract goes');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('sale', 127), pg_temp.oe_ref('sale', 126), 'repeat'), 'the money still waits');

-- 7.11 Two price questions on one case: answering one does not send the other.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(128, 'OE Two Prices', 128);
SELECT pg_temp.oe_obligation(128, 128, 96000, 'USD');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7021, ARRAY['contract case:128:USD new 96000', 'counterparty lead:900128 new'], 'the case contract');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(128, 128, '{"applicant_name":"OE Two Prices","signing_date":"2026-12-05","service_cost_minor":86000,"service_cost_currency":"USD"}');
SELECT pg_temp.oe_funnel_sale(129, 128, '{"applicant_name":"OE Two Prices","signing_date":"2026-12-06","service_cost_minor":26000,"service_cost_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7022, ARRAY[]::TEXT[], 'both prices differ: both wait');
SELECT pg_temp.oe_assert(pg_temp.oe_release(2, pg_temp.oe_ref('row', 129), pg_temp.oe_ref('case', 128)) ->> 'ok' = 'true', 'the course is another contract');
SELECT pg_temp.oe_expect(7023, ARRAY['contract sale:980129 new 26000'], 'only the answered one goes');
SELECT pg_temp.oe_expect(7024, ARRAY[]::TEXT[], 'and the other still waits');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 128), pg_temp.oe_ref('case', 128), 'price'), 'listed');

-- 7.12 A sent row linked to another student: the first case's records wait and go after the answer.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(130, 'OE Namesake', 130);
SELECT pg_temp.oe_obligation(130, 130, 95000, 'USD');
SELECT pg_temp.oe_sale(130, NULL, '{"applicant_name":"OE Namesake","signing_date":"2026-12-10","service_cost_minor":95000,"service_cost_currency":"USD","paid_minor":35500,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7025, ARRAY['contract sale:980130 new 95000', 'counterparty sale:980130 new', 'payment sale:980130 new 35500'],
  'linked by name');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(131, 'OE Right Student', 131);
UPDATE platform_private.sales_register SET linked_lead_id = pg_temp.oe_id(900131), fields = fields || '{"applicant_name":"OE Right Student"}'
  WHERE id = pg_temp.oe_id(980130);
SELECT pg_temp.oe_event(130, 130, 130, 35500, 'USD', DATE '2026-12-14');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7026, ARRAY['counterparty sale:980130 changed'], 'the row keeps its records; the first case waits');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('case', 130), pg_temp.oe_ref('row', 130), 'relinked')
  AND pg_temp.oe_waits(pg_temp.oe_ref('event', 130), pg_temp.oe_ref('sale', 130), 'relinked'), 'both listed');
SELECT pg_temp.oe_assert(pg_temp.oe_release(2, pg_temp.oe_ref('case', 130), pg_temp.oe_ref('row', 130)) ->> 'ok' = 'true'
  AND pg_temp.oe_release(2, pg_temp.oe_ref('event', 130), pg_temp.oe_ref('sale', 130)) ->> 'ok' = 'true', 'another student');
SELECT pg_temp.oe_expect(7027, ARRAY['contract case:130:USD new 95000', 'counterparty lead:900130 new', 'payment event:700130 new 35500'],
  'the namesake goes');

-- 7.13 A payment without a date is listed, not lost: there is nothing to answer, only to fill in.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(132, NULL, '{"applicant_name":"OE Undated","service_cost_minor":94000,"service_cost_currency":"USD","paid_minor":23000,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET created_at = TIMESTAMPTZ '2026-12-15 10:00+06' WHERE id = pg_temp.oe_id(980132);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7028, ARRAY['contract sale:980132 new 94000', 'counterparty sale:980132 new'], 'the contract goes');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('sale', 132), pg_temp.oe_ref('row', 132), 'incomplete')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.oe_status(2) -> 'held') x WHERE x ->> 'a' = pg_temp.oe_ref('sale', 132))
  AND pg_temp.oe_release(2, pg_temp.oe_ref('sale', 132), pg_temp.oe_ref('row', 132)) ->> 'error' = '22023', 'listed, nothing to answer');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET paid_date = DATE '2026-12-16' WHERE id = pg_temp.oe_id(980132);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7029, ARRAY['payment sale:980132 new 23000'], 'the date is written: it goes');

-- 7.14 A second fee in another currency does not change the sent contract.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(134, 'OE Two Fees', 134);
SELECT pg_temp.oe_obligation(134, 134, 93000, 'USD');
SELECT pg_temp.oe_sale(134, 134, '{"applicant_name":"OE Two Fees","signing_date":"2026-12-10","paid_minor":33000,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7030, ARRAY['contract sale:980134 new 93000', 'counterparty lead:900134 new', 'payment sale:980134 new 33000'],
  'the fee is the price');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_obligation(135, 134, 900000, 'KGS');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7031, ARRAY[]::TEXT[], 'the second fee changes nothing');

-- 7.15 The curator accepting a case later does not change the date of its sent contract.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(136, 'OE Not Accepted', 136);
UPDATE platform.student_cases SET state = 'pending', handoff_at = NULL, current_curator_membership_id = NULL,
  created_at = TIMESTAMPTZ '2026-12-02 10:00+06' WHERE id = pg_temp.oe_id(136);
SELECT pg_temp.oe_obligation(136, 136, 92000, 'USD');
SELECT pg_temp.oe_event(136, 136, 136, 32000, 'USD', DATE '2026-12-03');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7032, ARRAY['contract case:136:USD new 92000', 'counterparty lead:900136 new', 'payment event:700136 new 32000'],
  'a case not accepted yet');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET state = 'active', handoff_at = TIMESTAMPTZ '2026-12-09 10:00+06', current_curator_membership_id = pg_temp.oe_id(306)
  WHERE id = pg_temp.oe_id(136);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7033, ARRAY[]::TEXT[], 'accepting the case changes nothing in 1C');

-- 7.16 «Это разное» about the person answers only that line: the same sum on both sides still goes once.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(140, 'OE Answer Case', 140);
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone)
  VALUES (pg_temp.oe_id(970140), pg_temp.oe_id(1), 'OE Answer Case', 'oe answer case', '+996 700 000 140');
UPDATE platform.student_cases SET canonical_client_id = pg_temp.oe_id(970140) WHERE id = pg_temp.oe_id(140);
SELECT pg_temp.oe_obligation(140, 140, 191000, 'USD');
SELECT pg_temp.oe_event(140, 140, 140, 14140, 'USD', DATE '2026-12-05');
SELECT pg_temp.oe_sale(140, NULL, '{"applicant_name":"ОЕ Другой Ответ","phone":"+996 700 999 140","signing_date":"2026-12-05","service_cost_minor":91100,"service_cost_currency":"USD","paid_minor":14150,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7040, ARRAY['contract case:140:USD new 191000', 'contract sale:980140 new 91100', 'counterparty lead:900140 new',
  'counterparty sale:980140 new', 'payment event:700140 new 14140', 'payment sale:980140 new 14150'], 'nothing alike, both go');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET fields = fields || '{"phone":"+996 700 000 140"}' WHERE id = pg_temp.oe_id(980140);
INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency, created_by_membership_id)
  VALUES (pg_temp.oe_id(990140), pg_temp.oe_id(1), pg_temp.oe_id(980140), DATE '2026-12-10', 14160, 'USD', pg_temp.oe_id(302));
SELECT pg_temp.oe_event(141, 140, 140, 14160, 'USD', DATE '2026-12-10');
SELECT pg_temp.oe_event(142, 140, 140, 14170, 'USD', DATE '2026-12-11');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('case', 140), pg_temp.oe_ref('row', 140), 'phone'), 'asked about the person');
SELECT pg_temp.oe_assert(pg_temp.oe_release(2, pg_temp.oe_ref('case', 140), pg_temp.oe_ref('row', 140)) ->> 'ok' = 'true', 'another person');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('event', 141), pg_temp.oe_ref('extra', 140), 'several'), 'the same sum is still asked');
SELECT pg_temp.oe_expect(7041, ARRAY['counterparty sale:980140 changed', 'payment event:700142 new 14170', 'payment extra:990140 new 14160'],
  'the other sums go, the same one once');

-- 7.17 A case payment counted by a sent report payment never goes by itself, however the report row is corrected afterwards.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(143, 'OE Counted Money', 143);
SELECT pg_temp.oe_obligation(143, 143, 192000, 'USD');
SELECT pg_temp.oe_event(143, 143, 143, 14310, 'USD', DATE '2026-12-12');
SELECT pg_temp.oe_sale(143, 143, '{"applicant_name":"OE Counted Money","signing_date":"2026-12-12","service_cost_minor":192000,"service_cost_currency":"USD","paid_minor":14310,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7042, ARRAY['contract sale:980143 new 192000', 'counterparty lead:900143 new', 'payment sale:980143 new 14310'],
  'one payment for both sides');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET paid_date = DATE '2026-11-05' WHERE id = pg_temp.oe_id(980143);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7043, ARRAY['payment sale:980143 changed 14310'], 'the date is corrected by more than a month');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET fields = fields || '{"paid_minor":14320}' WHERE id = pg_temp.oe_id(980143);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7044, ARRAY['payment sale:980143 changed 14320'], 'then the amount: the case payment does not go');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('event', 143), pg_temp.oe_ref('sale', 143), 'counted'), 'listed instead');

-- 7.18 A row without a lead is corrected to another student: the counterparty already in 1C is never renamed to that name.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(144, 'OE Wrong Student', 144);
SELECT pg_temp.oe_obligation(144, 144, 193000, 'USD');
SELECT pg_temp.oe_event(144, 144, 144, 7440, 'USD', DATE '2026-12-01');
INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.oe_id(1), pg_temp.oe_id(144), pg_temp.oe_id(950144), 'mobile_phone', '+996700000144', 'needs_review', 1);
SELECT pg_temp.oe_sale(144, NULL, '{"applicant_name":"OE Wrong Student","phone":"+996 700 000 144","signing_date":"2026-12-04","service_cost_minor":193000,"service_cost_currency":"USD","paid_minor":14410,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7045, ARRAY['contract sale:980144 new 193000', 'counterparty lead:900144 new', 'payment sale:980144 new 14410'],
  'linked by the student phone');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET fields = fields || '{"applicant_name":"OE Right Person","phone":"+996 700 000 145"}' WHERE id = pg_temp.oe_id(980144);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7046, ARRAY['contract sale:980144 changed 193000', 'counterparty sale:980144 new', 'payment sale:980144 changed 14410'],
  'the records move to a new counterparty');
SELECT pg_temp.oe_assert((SELECT count(*) = 1 FROM platform_private.onec_export_items i
    WHERE i.record_type = 'counterparty' AND i.record_key = 'lead:' || pg_temp.oe_id(900144)::TEXT)
  AND (SELECT bool_and(x.cp = 'sale:' || pg_temp.oe_id(980144)::TEXT) FROM (SELECT DISTINCT ON (i.record_type) i.payload->>'counterparty_key' AS cp
    FROM platform_private.onec_export_items i JOIN platform_private.onec_export_batches b ON b.id = i.batch_id
    WHERE i.record_key = 'sale:' || pg_temp.oe_id(980144)::TEXT AND i.record_type <> 'counterparty' ORDER BY i.record_type, b.seq DESC) x),
  'the old name stays; the contract and payment point at the new one');

-- 7.19 A second sale and its fee in the same case do not change the contract already sent.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(146, 'OE Second Service', 146);
SELECT pg_temp.oe_obligation(146, 146, 194000, 'USD');
SELECT pg_temp.oe_sale(146, 146, '{"applicant_name":"OE Second Service","signing_date":"2026-12-05","service_cost_minor":194000,"service_cost_currency":"USD","contract_number":"OE-146"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7047, ARRAY['contract sale:980146 new 194000', 'counterparty lead:900146 new'], 'the first contract');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_obligation(147, 146, 30700, 'USD');
SELECT pg_temp.oe_sale(147, NULL, '{"applicant_name":"OE Second Service","signing_date":"2026-12-20","service_cost_minor":30700,"service_cost_currency":"USD","contract_number":"OE-147"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7048, ARRAY['contract sale:980147 new 30700', 'counterparty sale:980147 new'], 'only the second one goes');

-- 7.20 What was listed stays listed: an export in between that did not ask it (the money was counted) does not forget it.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(158, 'OE Memory Case', 158);
SELECT pg_temp.oe_obligation(158, 158, 202000, 'USD');
SELECT pg_temp.oe_event(158, 158, 158, 15800, 'USD', DATE '2026-12-20');
SELECT pg_temp.oe_sale(159, NULL, '{"applicant_name":"OE Memory Other","signing_date":"2026-12-20","service_cost_minor":71000,"service_cost_currency":"USD","paid_minor":15800,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7060, ARRAY['contract sale:980159 new 71000', 'counterparty sale:980159 new', 'payment sale:980159 new 15800'],
  'the other row goes, the case waits');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('case', 158), pg_temp.oe_ref('row', 159), 'amount'), 'listed by amount');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET fields = fields || '{"paid_minor":15900}' WHERE id = pg_temp.oe_id(980159);
SELECT pg_temp.oe_sale(158, 158, '{"applicant_name":"OE Memory Case","signing_date":"2026-12-19","service_cost_minor":202000,"service_cost_currency":"USD","paid_minor":15800,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET paid_date = DATE '2026-12-19' WHERE id = pg_temp.oe_id(980158);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7061, ARRAY['contract sale:980158 new 202000', 'counterparty lead:900158 new', 'payment sale:980158 new 15800',
  'payment sale:980159 changed 15900'], 'the student row takes the case money');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET archived = TRUE WHERE id = pg_temp.oe_id(980158);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('case', 158), pg_temp.oe_ref('row', 159), 'amount'), 'remembered');
SELECT pg_temp.oe_expect(7062, ARRAY['contract sale:980158 cancelled 202000', 'payment sale:980158 cancelled 15800'],
  'the deleted row is cancelled; the case money does not go by itself');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('case', 158), pg_temp.oe_ref('row', 159), 'amount'), 'still listed');

-- 7.21 A case renamed and a student's new phone leave the sent records of the report row linked to them alone.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(148, 'OE Renamed Later', 148);
SELECT pg_temp.oe_obligation(148, 148, 195000, 'USD');
SELECT pg_temp.oe_event(148, 148, 148, 14810, 'USD', DATE '2026-12-06');
INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.oe_id(1), pg_temp.oe_id(148), pg_temp.oe_id(950148), 'mobile_phone', '+996700000148', 'needs_review', 1);
SELECT pg_temp.oe_sale(148, NULL, '{"applicant_name":"ОЕ Переименуют","phone":"+996 700 000 148","signing_date":"2026-12-06","service_cost_minor":95100,"service_cost_currency":"USD","paid_minor":14810,"paid_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7049, ARRAY['contract sale:980148 new 195000', 'counterparty lead:900148 new', 'payment sale:980148 new 14810'],
  'linked by the student phone');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET student_display_name = 'OE Renamed Spelling' WHERE id = pg_temp.oe_id(148);
UPDATE platform.student_profile_fields SET value = '+996555000148' WHERE student_case_id = pg_temp.oe_id(148);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7050, ARRAY[]::TEXT[], 'nothing changes in 1C');
SELECT pg_temp.oe_assert(NOT EXISTS (SELECT 1 FROM platform_private.onec_export_source(pg_temp.oe_id(1)) s
    WHERE s.hold ->> 'a' IN (pg_temp.oe_ref('case', 148), pg_temp.oe_ref('row', 148))
      OR s.hold ->> 'b' IN (pg_temp.oe_ref('case', 148), pg_temp.oe_ref('row', 148))), 'and nothing is asked');

-- 7.22 A contract counted by a case contract, then the row's phone is corrected to another student: it is listed, not lost.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(150, 'OE First Child', 150);
SELECT pg_temp.oe_case(151, 'OE Second Child', 151);
SELECT pg_temp.oe_obligation(150, 150, 196000, 'USD');
INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state, profile_revision)
  VALUES (pg_temp.oe_id(1), pg_temp.oe_id(150), pg_temp.oe_id(950150), 'mobile_phone', '+996700000150', 'needs_review', 1),
         (pg_temp.oe_id(1), pg_temp.oe_id(151), pg_temp.oe_id(950151), 'mobile_phone', '+996700000151', 'needs_review', 1);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7051, ARRAY['contract case:150:USD new 196000', 'counterparty lead:900150 new'], 'the case contract');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(150, NULL, '{"applicant_name":"ОЕ Набранное","phone":"+996 700 000 150","signing_date":"2026-12-12","service_cost_minor":196000,"service_cost_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7052, ARRAY[]::TEXT[], 'the row is counted by it');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET fields = fields || '{"phone":"+996 700 000 151","paid_minor":15100,"paid_currency":"USD"}' WHERE id = pg_temp.oe_id(980150);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7053, ARRAY['counterparty lead:900151 new', 'payment sale:980150 new 15100'], 'the money goes');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('row', 150), pg_temp.oe_ref('case', 150), 'counted'), 'the contract is listed');

-- 7.23 A second fee in the currency of the sale conditions does not rewrite the contract sent in the first one.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(152, 'OE Som Conditions', 152);
INSERT INTO platform_private.lead_sale_conditions(organization_id, lead_id, fields, updated_by_membership_id)
  VALUES (pg_temp.oe_id(1), pg_temp.oe_id(900152), '{"service_cost_minor":"8750000","service_cost_currency":"KGS"}', pg_temp.oe_id(302));
SELECT pg_temp.oe_obligation(152, 152, 197000, 'USD');
SELECT pg_temp.oe_sale(152, 152, '{"applicant_name":"OE Som Conditions","signing_date":"2026-12-12","service_cost_minor":8750000,"service_cost_currency":"KGS"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7054, ARRAY['contract sale:980152 new 197000', 'counterparty lead:900152 new'], 'the fee is the price');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_obligation(153, 152, 500000, 'KGS');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7055, ARRAY[]::TEXT[], 'the second fee changes nothing');

-- 7.24 The same payment written into two rows after their contracts were sent: it goes once.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_sale(154, 154, '{"applicant_name":"OE Twice Typed","phone":"+996 700 000 154","signing_date":"2026-12-12","service_cost_minor":198000,"service_cost_currency":"USD"}');
SELECT pg_temp.oe_sale(155, NULL, '{"applicant_name":"OE Twice Typed","phone":"+996 700 000 154","signing_date":"2026-12-12","service_cost_minor":108000,"service_cost_currency":"USD"}');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7056, ARRAY['contract sale:980154 new 198000', 'contract sale:980155 new 108000', 'counterparty lead:900154 new',
  'counterparty sale:980155 new'], 'two contracts');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET fields = fields || '{"paid_minor":15400,"paid_currency":"USD"}', paid_date = DATE '2026-12-14' WHERE id IN (pg_temp.oe_id(980154), pg_temp.oe_id(980155));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7057, ARRAY['payment sale:980154 new 15400'], 'one payment');
SELECT pg_temp.oe_assert(pg_temp.oe_waits(pg_temp.oe_ref('sale', 155), pg_temp.oe_ref('sale', 154), 'repeat'), 'the other is listed');

-- 7.25 A pair goes on the date of the report payment. Paid before the start in the report and after it in the case: a person decides.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.oe_case(156, 'OE Month End', 156);
SELECT pg_temp.oe_obligation(156, 156, 199000, 'USD');
SELECT pg_temp.oe_sale(156, 156, '{"applicant_name":"OE Month End","signing_date":"2026-12-30","service_cost_minor":199000,"service_cost_currency":"USD","paid_minor":15600,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET paid_date = DATE '2026-12-30' WHERE id = pg_temp.oe_id(980156);
SELECT pg_temp.oe_event(156, 156, 156, 15600, 'USD', DATE '2027-01-02');
SELECT pg_temp.oe_case(157, 'OE Before Start', 157);
SELECT pg_temp.oe_obligation(157, 157, 201000, 'USD');
SELECT pg_temp.oe_sale(157, 157, '{"applicant_name":"OE Before Start","signing_date":"2026-11-30","service_cost_minor":201000,"service_cost_currency":"USD","paid_minor":15700,"paid_currency":"USD"}');
UPDATE platform_private.sales_register SET paid_date = DATE '2026-11-30' WHERE id = pg_temp.oe_id(980157);
SELECT pg_temp.oe_event(157, 157, 157, 15700, 'USD', DATE '2026-12-02');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.oe_expect(7058, ARRAY['contract sale:980156 new 199000', 'counterparty lead:900156 new', 'payment sale:980156 new 15600'],
  'December money only');
SELECT pg_temp.oe_assert((SELECT bool_and(i.payload->>'date' = '2026-12-30') FROM platform_private.onec_export_items i
    WHERE i.record_type = 'payment' AND i.record_key = 'sale:' || pg_temp.oe_id(980156)::TEXT)
  AND pg_temp.oe_waits(pg_temp.oe_ref('event', 157), pg_temp.oe_ref('sale', 157), 'several'), 'dated by the report; the other is listed');


-- ---------------------------------------------------------------------------
-- 8. Random runs: report rows, case payments (also in halves), money written down later on the other side, duplicate rows (with
--    and without a price, dated earlier or later), a second service and its fee, second cases, cases not accepted yet, links, a
--    row moved to another student (by lead or by phone), a case renamed or a student phone changed, the phone of a sent row
--    corrected, edits of money and price, a sent date moved by more than a month, a second fee in soms next to sale conditions
--    in soms, erased dates, refusals, removals, releases and repeated exports. Organization 2; every run is rolled back. The generator knows which real payment and which sale each record writes
--    down and checks after every export:
--    (1) a real payment is never in 1C more than once and nothing removed stays there; (2) every record is in 1C, covered by
--    one that is, or listed (or older than the start); (3) «Изменить» and «Отменить» touch only records that were edited or
--    removed; (4) nothing points at what 1C never got; (5) an export right after an export is empty; (6) a person with a common
--    sign has no more contracts in 1C than sales; (7) a released pair is not asked again; (8) what was listed at an export does
--    not go into a later file unless it was edited or released; (9) what counts as already sent is the same payment or the same
--    person; (10) no record sits under another person's counterparty and no counterparty takes another person's name; (11) a
--    row with a price is in the file, counted or listed; (12) every reason of the list is one the screen knows. Not
--    generated, because no data could tell them apart: two different payments of the same sum within three weeks
--    written on opposite sides only; a copy of a row with no common sign at all, or whose price or sum was corrected afterwards
--    in one of the two; another currency without the sum by contract in another case; parts of a payment in a case when the
--    report row has no common sign with it; a date moved by more than a month before either side was sent.
--    oe.random_runs and oe.random_seed widen the search (default: 40 runs, one seed).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE rr_payment(n INTEGER PRIMARY KEY, person INTEGER, usd BIGINT, day DATE, twin BOOLEAN NOT NULL DEFAULT FALSE,
  sides TEXT NOT NULL, copied BOOLEAN NOT NULL DEFAULT FALSE, service BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TEMP TABLE rr_record(key TEXT PRIMARY KEY, payment INTEGER NOT NULL, person INTEGER NOT NULL, row_n INTEGER, case_n INTEGER,
  half BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TEMP TABLE rr_person(n INTEGER PRIMARY KEY, price BIGINT, mode TEXT, own_phone BOOLEAN, cases INTEGER NOT NULL DEFAULT 0,
  main_row INTEGER, main_paid BOOLEAN NOT NULL DEFAULT FALSE, pipeline_used BOOLEAN NOT NULL DEFAULT FALSE,
  manual_linked BOOLEAN NOT NULL DEFAULT FALSE, som_extra BOOLEAN NOT NULL DEFAULT FALSE, last_case INTEGER,
  services INTEGER NOT NULL DEFAULT 1, moved BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TEMP TABLE rr_row(n INTEGER PRIMARY KEY, person INTEGER, mode TEXT, service INTEGER NOT NULL DEFAULT 1);
-- What was listed at an export and has not been edited or released since.
CREATE TEMP TABLE rr_held(record_type TEXT, record_key TEXT, a TEXT, b TEXT, PRIMARY KEY (record_type, record_key));
CREATE TEMP TABLE rr_case(n INTEGER PRIMARY KEY, person INTEGER);
CREATE TEMP TABLE rr_touched(key TEXT PRIMARY KEY);
-- Sent records whose date was moved far: the next sum correction goes to them first.
CREATE TEMP TABLE rr_far(key TEXT PRIMARY KEY);
CREATE TEMP TABLE rr_ids(kind TEXT PRIMARY KEY, n INTEGER NOT NULL);

CREATE FUNCTION pg_temp.rr_int(p_from INTEGER, p_to INTEGER) RETURNS INTEGER LANGUAGE SQL VOLATILE AS $$
  SELECT p_from + floor(random() * (p_to - p_from + 1))::INTEGER
$$;
CREATE FUNCTION pg_temp.rr_next(p_kind TEXT) RETURNS INTEGER LANGUAGE SQL AS $$
  INSERT INTO rr_ids(kind, n) VALUES (p_kind, 1) ON CONFLICT (kind) DO UPDATE SET n = rr_ids.n + 1 RETURNING n
$$;
CREATE FUNCTION pg_temp.rr_sale(p_n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.oe_id(1000000 + p_n) $$;
CREATE FUNCTION pg_temp.rr_student(p_n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.oe_id(20000 + p_n) $$;
CREATE FUNCTION pg_temp.rr_touch(p_what TEXT) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO rr_touched VALUES (p_what) ON CONFLICT DO NOTHING
$$;

-- The records of a report row stop being «listed and unchanged».
CREATE FUNCTION pg_temp.rr_lift_row(p_row INTEGER) RETURNS VOID LANGUAGE SQL AS $$
  DELETE FROM rr_held h WHERE h.record_key = 'sale:' || pg_temp.rr_sale(p_row)
    OR h.record_key IN (SELECT 'extra:' || x.id FROM platform_private.sales_register_extra_payments x WHERE x.record_id = pg_temp.rr_sale(p_row))
$$;

CREATE FUNCTION pg_temp.rr_new_case(p_person INTEGER) RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE c INTEGER := pg_temp.rr_next('case'); p rr_person%ROWTYPE; v_pending BOOLEAN := pg_temp.rr_int(1, 6) = 1;
BEGIN
  SELECT * INTO p FROM rr_person WHERE n = p_person;
  UPDATE platform.student_cases SET state = 'closed', closed_at = TIMESTAMPTZ '2026-12-28 11:00+06',
      handoff_at = coalesce(handoff_at, TIMESTAMPTZ '2026-12-09 10:00+06'),
      current_curator_membership_id = coalesce(current_curator_membership_id, pg_temp.oe_id(307))
    WHERE organization_id = pg_temp.oe_id(2) AND canonical_lead_id = pg_temp.oe_id(920000 + p_person) AND state <> 'closed';
  INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.oe_id(520000 + c), pg_temp.oe_id(2), 'student_case', pg_temp.rr_student(c), 1);
  INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at,
    canonical_lead_id, current_scope_id, current_scope_version)
  VALUES (pg_temp.rr_student(c), pg_temp.oe_id(2), pg_temp.oe_id(307), pg_temp.oe_id(307), 'synthetic:rr:' || c,
    'RR Person ' || p_person, 'CN', 'Bachelor', 'Engineering', 'contract_confirmed', 'active', TIMESTAMPTZ '2026-12-02 11:00+06',
    pg_temp.oe_id(920000 + p_person), pg_temp.oe_id(520000 + c), 1);
  IF v_pending THEN
    -- Not accepted by a curator yet.
    UPDATE platform.student_cases SET state = 'pending', handoff_at = NULL, current_curator_membership_id = NULL,
      created_at = TIMESTAMPTZ '2026-12-02 10:00+06' WHERE id = pg_temp.rr_student(c);
  END IF;
  INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency,
    total_paid_minor, total_refunded_minor, created_by_membership_id)
  VALUES (pg_temp.oe_id(620000 + c), pg_temp.oe_id(2), pg_temp.rr_student(c), 'RR service fee', 'evo_service_fee',
    p.price + CASE WHEN p.cases > 0 THEN 7000 ELSE 0 END, 'USD', 0, 0, pg_temp.oe_id(307));
  IF p.own_phone THEN
    INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state,
      profile_revision)
    VALUES (pg_temp.oe_id(2), pg_temp.rr_student(c), pg_temp.oe_id(960000 + c), 'mobile_phone', '+9967000000' || (10 + p_person),
      'needs_review', 1);
  END IF;
  -- The mother's number is on every case: siblings share it.
  INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value, review_state,
    profile_revision)
  VALUES (pg_temp.oe_id(2), pg_temp.rr_student(c), pg_temp.oe_id(960000 + c), 'mother_mobile_phone', '+996700000099',
    'needs_review', 1);
  INSERT INTO rr_case(n, person) VALUES (c, p_person);
  UPDATE rr_person SET cases = cases + 1, last_case = c WHERE n = p_person;
  RETURN c;
END
$$;

-- A report row of a person. mode: lead (linked), name (same spelling, no lead), phone (own number, other spelling), parent
-- (mother's number, other spelling), none (no common sign but money and price), pipeline (the funnel row of the lead).
CREATE FUNCTION pg_temp.rr_new_row(p_person INTEGER, p_mode TEXT, p_signed DATE, p_price BIGINT) RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE r INTEGER := pg_temp.rr_next('row'); v_name TEXT; v_phone TEXT;
BEGIN
  v_name := CASE WHEN p_mode IN ('lead', 'name', 'pipeline') THEN 'RR Person ' || p_person ELSE 'Другое написание ' || r END;
  v_phone := CASE p_mode WHEN 'phone' THEN '+9967000000' || (10 + p_person) WHEN 'parent' THEN '+996700000099' END;
  INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, linked_lead_id, lead_id,
    client_id, source_snapshot)
  VALUES (pg_temp.rr_sale(r), pg_temp.oe_id(2), DATE '2026-12-01', CASE WHEN p_mode = 'pipeline' THEN 'pipeline' ELSE 'manual' END,
    jsonb_strip_nulls(jsonb_build_object('applicant_name', v_name, 'phone', v_phone, 'signing_date', p_signed::TEXT,
      'service_cost_minor', p_price, 'service_cost_currency', CASE WHEN p_price IS NOT NULL THEN 'USD' END)),
    CASE WHEN p_mode = 'lead' THEN pg_temp.oe_id(920000 + p_person) END,
    CASE WHEN p_mode = 'pipeline' THEN pg_temp.oe_id(920000 + p_person) END,
    CASE WHEN p_mode = 'pipeline' THEN pg_temp.oe_id(930000 + p_person) END,
    CASE WHEN p_mode = 'pipeline' THEN '{}'::JSONB END);
  INSERT INTO rr_row(n, person, mode) VALUES (r, p_person, p_mode);
  RETURN r;
END
$$;

-- The row's first payment (soms carry the sum by contract) or a top-up (soms do not).
CREATE FUNCTION pg_temp.rr_row_money(p_person INTEGER, p_payment INTEGER, p_usd BIGINT, p_day DATE, p_signed DATE) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE p rr_person%ROWTYPE; v_som BOOLEAN; v_mode TEXT; v_row INTEGER; x INTEGER;
BEGIN
  SELECT * INTO p FROM rr_person WHERE n = p_person;
  IF p.main_row IS NULL THEN
    v_mode := p.mode;
    IF v_mode = 'lead' AND p.manual_linked THEN v_mode := 'name'; END IF;
    v_row := pg_temp.rr_new_row(p_person, v_mode, p_signed, CASE WHEN pg_temp.rr_int(1, 10) = 1 THEN NULL ELSE p.price END);
    UPDATE rr_person SET main_row = v_row, manual_linked = manual_linked OR v_mode = 'lead' WHERE n = p_person;
    SELECT * INTO p FROM rr_person WHERE n = p_person;
  END IF;
  -- Soms without the sum by contract (a top-up) are comparable only inside one case of a linked row.
  v_som := pg_temp.rr_int(1, 4) = 1 AND (NOT p.main_paid OR (p.mode = 'lead' AND p.cases <= 1));
  IF NOT p.main_paid THEN
    UPDATE platform_private.sales_register SET fields = fields || jsonb_build_object('paid_minor', CASE WHEN v_som THEN p_usd * 87 ELSE p_usd END,
        'paid_currency', CASE WHEN v_som THEN 'KGS' ELSE 'USD' END),
      paid_date = p_day, paid_contract_minor = CASE WHEN v_som THEN p_usd END, paid_contract_currency = CASE WHEN v_som THEN 'USD' END
    WHERE id = pg_temp.rr_sale(p.main_row);
    INSERT INTO rr_record(key, payment, person, row_n) VALUES ('sale:' || pg_temp.rr_sale(p.main_row), p_payment, p_person, p.main_row);
    UPDATE rr_person SET main_paid = TRUE WHERE n = p_person;
  ELSE
    x := pg_temp.rr_next('extra');
    INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency,
      created_by_membership_id)
    VALUES (pg_temp.oe_id(1100000 + x), pg_temp.oe_id(2), pg_temp.rr_sale(p.main_row), p_day,
      CASE WHEN v_som THEN p_usd * 87 ELSE p_usd END, CASE WHEN v_som THEN 'KGS' ELSE 'USD' END, pg_temp.oe_id(307));
    INSERT INTO rr_record(key, payment, person, row_n) VALUES ('extra:' || pg_temp.oe_id(1100000 + x), p_payment, p_person, p.main_row);
    UPDATE rr_person SET som_extra = som_extra OR v_som WHERE n = p_person;
  END IF;
END
$$;

CREATE FUNCTION pg_temp.rr_event(p_case INTEGER, p_payment INTEGER, p_usd BIGINT, p_day DATE, p_half BOOLEAN) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE e INTEGER := pg_temp.rr_next('event');
BEGIN
  INSERT INTO platform.payment_event_records(id, organization_id, student_case_id, payment_obligation_id, event_type, amount_minor,
    currency, occurred_at, source_key, actor_membership_id, request_id)
  VALUES (pg_temp.oe_id(720000 + e), pg_temp.oe_id(2), pg_temp.rr_student(p_case), pg_temp.oe_id(620000 + p_case), 'payment', p_usd,
    'USD', (p_day::TEXT || ' 12:00+06')::TIMESTAMPTZ, 'oe-synthetic', pg_temp.oe_id(307), pg_temp.oe_id(820000 + e));
  INSERT INTO rr_record(key, payment, person, case_n, half)
    SELECT 'event:' || pg_temp.oe_id(720000 + e), p_payment, person, p_case, p_half FROM rr_case WHERE n = p_case;
END
$$;

-- The case side of a payment: one record, sometimes two halves (their sums are unlike any whole payment). Halves only where the
-- person has a common sign with the report: by money alone halves cannot be connected.
CREATE FUNCTION pg_temp.rr_case_money(p_case INTEGER, p_payment INTEGER, p_usd BIGINT, p_day DATE) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF pg_temp.rr_int(1, 6) = 1 AND EXISTS (SELECT 1 FROM rr_case k JOIN rr_person p ON p.n = k.person WHERE k.n = p_case
      AND (p.mode IN ('lead', 'name') OR (p.mode = 'phone' AND p.own_phone))
      AND NOT EXISTS (SELECT 1 FROM rr_row w WHERE w.person = p.n AND w.mode IN ('none', 'parent'))) THEN
    PERFORM pg_temp.rr_event(p_case, p_payment, p_usd / 2 + 3, p_day, TRUE);
    PERFORM pg_temp.rr_event(p_case, p_payment, p_usd - p_usd / 2 - 3, p_day + pg_temp.rr_int(0, 2), TRUE);
  ELSE
    PERFORM pg_temp.rr_event(p_case, p_payment, p_usd, p_day, FALSE);
  END IF;
END
$$;

-- What a record says now: the sum in contract currency and the day.
CREATE FUNCTION pg_temp.rr_value(p_key TEXT, OUT usd BIGINT, OUT day DATE) LANGUAGE plpgsql AS $$
BEGIN
  IF p_key LIKE 'sale:%' THEN
    SELECT CASE WHEN s.fields ->> 'paid_currency' = 'USD' THEN (s.fields ->> 'paid_minor')::BIGINT
        ELSE coalesce(s.paid_contract_minor, (s.fields ->> 'paid_minor')::BIGINT / 87) END, s.paid_date INTO usd, day
    FROM platform_private.sales_register s WHERE 'sale:' || s.id::TEXT = p_key;
  ELSIF p_key LIKE 'extra:%' THEN
    SELECT CASE WHEN x.currency = 'USD' THEN x.amount_minor ELSE x.amount_minor / 87 END, x.paid_on INTO usd, day
    FROM platform_private.sales_register_extra_payments x WHERE 'extra:' || x.id::TEXT = p_key;
  ELSE
    SELECT e.amount_minor, (e.occurred_at AT TIME ZONE 'Asia/Bishkek')::DATE INTO usd, day
    FROM platform.payment_events e WHERE 'event:' || e.id::TEXT = p_key;
  END IF;
END
$$;

-- One random step. Returns what it did, for the report of a failure.
CREATE FUNCTION pg_temp.rr_step(p_persons INTEGER) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE
  k INTEGER := pg_temp.rr_int(1, p_persons);
  dice INTEGER := pg_temp.rr_int(1, 144);
  p rr_person%ROWTYPE;
  q rr_payment%ROWTYPE;
  rec rr_record%ROWTYPE;
  v_usd BIGINT; v_day DATE; v_side TEXT; v_som BOOLEAN; v_twin BOOLEAN; v_n INTEGER; v_row INTEGER; v_case INTEGER; v_mode TEXT;
  v_source TEXT; v_key TEXT; v_from INTEGER; v_all BOOLEAN; v_split BOOLEAN; v_price BIGINT;
BEGIN
  SELECT * INTO p FROM rr_person WHERE n = k;
  IF dice <= 34 THEN
    -- A new real payment: in the report, in the case, or in both.
    v_usd := (ARRAY[10000, 20000, 50000])[pg_temp.rr_int(1, 3)];
    v_day := DATE '2026-11-26' + pg_temp.rr_int(0, 27);
    v_side := (ARRAY['report', 'case', 'both', 'both'])[pg_temp.rr_int(1, 4)];
    SELECT count(*) > 0 INTO v_twin FROM rr_payment x WHERE x.person = k AND x.usd = v_usd AND abs(x.day - v_day) <= 20;
    IF v_twin THEN
      -- Two equal payments close together are only told apart when both are written on both sides.
      IF v_side <> 'both' OR EXISTS (SELECT 1 FROM rr_payment x WHERE x.person = k AND x.usd = v_usd AND abs(x.day - v_day) <= 20
        AND x.sides <> 'both') THEN RETURN format('person %s: twin skipped', k); END IF;
    END IF;
    v_n := pg_temp.rr_next('payment');
    INSERT INTO rr_payment(n, person, usd, day, twin, sides) VALUES (v_n, k, v_usd, v_day, v_twin, v_side);
    UPDATE rr_payment SET twin = TRUE WHERE v_twin AND person = k AND usd = v_usd AND abs(day - v_day) <= 20;
    IF v_side IN ('case', 'both') AND p.cases = 0 THEN PERFORM pg_temp.rr_new_case(k); SELECT * INTO p FROM rr_person WHERE n = k; END IF;
    IF v_side IN ('report', 'both') THEN PERFORM pg_temp.rr_row_money(k, v_n, v_usd, v_day, v_day); END IF;
    IF v_side IN ('case', 'both') THEN
      PERFORM pg_temp.rr_case_money(p.last_case, v_n, v_usd, v_day + CASE WHEN v_side = 'both' THEN pg_temp.rr_int(-3, 3) ELSE 0 END);
    END IF;
    RETURN format('person %s: payment %s %s %s %s', k, v_n, v_usd, v_day, v_side);
  ELSIF dice <= 43 THEN
    -- The case gets a payment the report already has.
    SELECT x.* INTO q FROM rr_payment x WHERE x.person = k AND NOT x.twin AND NOT x.service AND x.sides = 'report' ORDER BY random() LIMIT 1;
    IF NOT FOUND THEN RETURN format('person %s: nothing to record in the case', k); END IF;
    SELECT r.key INTO v_key FROM rr_record r WHERE r.payment = q.n AND r.row_n IS NOT NULL ORDER BY r.key LIMIT 1;
    IF v_key IS NULL THEN RETURN format('person %s: payment %s is gone', k, q.n); END IF;
    SELECT * INTO v_usd, v_day FROM pg_temp.rr_value(v_key);
    IF v_day IS NULL THEN RETURN format('person %s: payment %s has no date to copy', k, q.n); END IF;
    IF p.cases = 0 THEN PERFORM pg_temp.rr_new_case(k); SELECT * INTO p FROM rr_person WHERE n = k; END IF;
    PERFORM pg_temp.rr_case_money(p.last_case, q.n, v_usd, v_day + pg_temp.rr_int(-3, 3));
    UPDATE rr_payment SET sides = 'both' WHERE n = q.n;
    RETURN format('person %s: payment %s written in the case %s', k, q.n, p.last_case);
  ELSIF dice <= 50 THEN
    -- The report gets a payment the case already has.
    SELECT x.* INTO q FROM rr_payment x WHERE x.person = k AND NOT x.twin AND x.sides = 'case'
      AND NOT EXISTS (SELECT 1 FROM rr_record r WHERE r.payment = x.n AND r.half) ORDER BY random() LIMIT 1;
    IF NOT FOUND THEN RETURN format('person %s: nothing to record in the report', k); END IF;
    SELECT r.key INTO v_key FROM rr_record r WHERE r.payment = q.n ORDER BY r.key LIMIT 1;
    IF v_key IS NULL THEN RETURN format('person %s: payment %s is gone', k, q.n); END IF;
    SELECT * INTO v_usd, v_day FROM pg_temp.rr_value(v_key);
    PERFORM pg_temp.rr_row_money(k, q.n, v_usd, v_day + pg_temp.rr_int(-3, 3), v_day);
    UPDATE rr_payment SET sides = 'both' WHERE n = q.n;
    RETURN format('person %s: payment %s written in the report', k, q.n);
  ELSIF dice <= 58 THEN
    -- The same payment entered again as a second row: by the funnel, by name, by phone, or a bare copy.
    SELECT x.* INTO q FROM rr_payment x WHERE x.person = k AND NOT x.twin AND NOT x.copied AND NOT x.service AND x.sides <> 'case'
      ORDER BY random() LIMIT 1;
    IF NOT FOUND THEN RETURN 'no payment to copy'; END IF;
    SELECT w.mode, r.key, r.row_n INTO v_source, v_key, v_from FROM rr_record r JOIN rr_row w ON w.n = r.row_n
    WHERE r.payment = q.n ORDER BY r.key LIMIT 1;
    IF NOT FOUND THEN RETURN 'no report record to copy'; END IF;
    SELECT CASE WHEN s.fields ? 'service_cost_minor' THEN (s.fields ->> 'service_cost_minor')::BIGINT END INTO v_price
    FROM platform_private.sales_register s WHERE s.id = pg_temp.rr_sale(v_from);
    IF v_source IN ('lead', 'name', 'pipeline') THEN
      v_mode := CASE WHEN pg_temp.rr_int(1, 2) = 1 AND NOT p.pipeline_used THEN 'pipeline' ELSE 'name' END;
    ELSIF v_source = 'phone' THEN v_mode := 'phone';
    ELSIF v_key LIKE 'sale:%' AND v_price IS NOT NULL THEN v_mode := 'none';
    ELSE RETURN 'nothing to copy with a common sign';
    END IF;
    SELECT * INTO v_usd, v_day FROM pg_temp.rr_value(v_key);
    IF v_day IS NULL THEN RETURN 'nothing dated to copy'; END IF;
    -- The copy is sometimes entered without a price, and sometimes dated before the row it copies.
    IF pg_temp.rr_int(1, 4) = 1 THEN v_price := NULL; END IF;
    v_row := pg_temp.rr_new_row(k, v_mode, v_day + pg_temp.rr_int(-1, 1), v_price);
    UPDATE rr_person SET pipeline_used = pipeline_used OR v_mode = 'pipeline' WHERE n = k;
    UPDATE rr_payment SET copied = TRUE WHERE n = q.n;
    -- The copy says what the record it copies says now.
    IF v_key LIKE 'sale:%' THEN
      UPDATE platform_private.sales_register n SET fields = n.fields
          || jsonb_build_object('paid_minor', (o.fields ->> 'paid_minor')::BIGINT, 'paid_currency', o.fields ->> 'paid_currency'),
        paid_date = o.paid_date, paid_contract_minor = o.paid_contract_minor, paid_contract_currency = o.paid_contract_currency
      FROM platform_private.sales_register o WHERE n.id = pg_temp.rr_sale(v_row) AND 'sale:' || o.id::TEXT = v_key;
    ELSE
      UPDATE platform_private.sales_register n SET fields = n.fields
          || jsonb_build_object('paid_minor', x.amount_minor, 'paid_currency', x.currency), paid_date = x.paid_on
      FROM platform_private.sales_register_extra_payments x WHERE n.id = pg_temp.rr_sale(v_row) AND 'extra:' || x.id::TEXT = v_key;
    END IF;
    INSERT INTO rr_record(key, payment, person, row_n) VALUES ('sale:' || pg_temp.rr_sale(v_row), q.n, k, v_row);
    RETURN format('person %s: payment %s again as a %s row %s', k, q.n, v_mode, v_row);
  ELSIF dice <= 62 THEN
    -- A second case of the same person, sometimes with a report payment written in it.
    IF p.cases <> 1 OR p.som_extra THEN RETURN 'no second case'; END IF;
    v_case := pg_temp.rr_new_case(k);
    SELECT x.* INTO q FROM rr_payment x WHERE x.person = k AND NOT x.twin AND NOT x.service AND x.sides = 'report' ORDER BY random() LIMIT 1;
    IF FOUND AND pg_temp.rr_int(1, 2) = 1 THEN
      SELECT r.key INTO v_key FROM rr_record r WHERE r.payment = q.n ORDER BY r.key LIMIT 1;
      IF v_key IS NOT NULL THEN
        SELECT * INTO v_usd, v_day FROM pg_temp.rr_value(v_key);
        IF v_day IS NULL THEN RETURN format('person %s: second case %s', k, v_case); END IF;
        PERFORM pg_temp.rr_event(v_case, q.n, v_usd, v_day + pg_temp.rr_int(-2, 2), FALSE);
        UPDATE rr_payment SET sides = 'both' WHERE n = q.n;
        RETURN format('person %s: second case %s with a copy of payment %s', k, v_case, q.n);
      END IF;
    END IF;
    RETURN format('person %s: second case %s', k, v_case);
  ELSIF dice <= 70 THEN
    -- A row without a lead is linked to the lead.
    IF p.main_row IS NULL OR p.manual_linked THEN RETURN 'nothing to link'; END IF;
    UPDATE platform_private.sales_register SET linked_lead_id = pg_temp.oe_id(920000 + k) WHERE id = pg_temp.rr_sale(p.main_row)
      AND source_kind = 'manual';
    UPDATE rr_person SET manual_linked = TRUE, mode = 'lead' WHERE n = k;
    PERFORM pg_temp.rr_lift_row(p.main_row);
    DELETE FROM rr_held WHERE record_key = 'sale:' || pg_temp.rr_sale(p.main_row);
    RETURN format('person %s: row %s linked to the lead', k, p.main_row);
  ELSIF dice <= 80 THEN
    -- A record is edited: another sum (one no other payment has) or a day or two later.
    SELECT r.* INTO rec FROM rr_record r JOIN rr_payment x ON x.n = r.payment WHERE r.person = k AND NOT x.twin AND NOT x.copied
      ORDER BY (r.key IN (SELECT f.key FROM rr_far f)) DESC, random() LIMIT 1;
    IF NOT FOUND THEN RETURN 'nothing to edit'; END IF;
    v_usd := 30001 + 7 * pg_temp.rr_next('edit');
    v_split := EXISTS (SELECT 1 FROM rr_record r WHERE r.payment = rec.payment AND r.half);
    v_som := pg_temp.rr_int(1, 2) = 1 AND NOT v_split;
    -- A corrected sum stays comparable only inside one case; otherwise the correction is made on both sides.
    v_all := v_som AND EXISTS (SELECT 1 FROM rr_record r JOIN rr_row w ON w.n = r.row_n WHERE r.payment = rec.payment
      AND (w.mode NOT IN ('lead', 'pipeline') OR p.cases > 1));
    FOR rec IN SELECT r.* FROM rr_record r WHERE r.payment = rec.payment AND (v_all OR r.key = rec.key) LOOP
      IF rec.key LIKE 'sale:%' THEN
        UPDATE platform_private.sales_register SET fields = fields || CASE WHEN v_som THEN jsonb_build_object('paid_minor', v_usd, 'paid_currency', 'USD')
            ELSE '{}'::JSONB END, paid_contract_minor = CASE WHEN v_som THEN NULL ELSE paid_contract_minor END,
          paid_contract_currency = CASE WHEN v_som THEN NULL ELSE paid_contract_currency END,
          paid_date = CASE WHEN v_som THEN paid_date ELSE paid_date + 2 END
        WHERE id = pg_temp.rr_sale(rec.row_n);
      ELSIF rec.key LIKE 'extra:%' THEN
        UPDATE platform_private.sales_register_extra_payments SET amount_minor = CASE WHEN v_som THEN v_usd ELSE amount_minor END,
          currency = CASE WHEN v_som THEN 'USD' ELSE currency END, paid_on = CASE WHEN v_som THEN paid_on ELSE paid_on + 2 END
        WHERE 'extra:' || id = rec.key;
      ELSE
        UPDATE platform.payment_event_records SET amount_minor = CASE WHEN v_som THEN v_usd ELSE amount_minor END,
          occurred_at = CASE WHEN v_som THEN occurred_at ELSE occurred_at + INTERVAL '2 days' END
        WHERE 'event:' || id = rec.key;
      END IF;
      PERFORM pg_temp.rr_touch('payment ' || rec.key);
      DELETE FROM rr_held WHERE record_type = 'payment' AND record_key = rec.key;
    END LOOP;
    RETURN format('payment %s edited: %s%s', rec.payment, CASE WHEN v_som THEN v_usd::TEXT ELSE 'date' END, CASE WHEN v_all THEN ' on both sides' ELSE '' END);
  ELSIF dice <= 84 THEN
    -- The price of the row is corrected (not of a row that was copied).
    IF p.main_row IS NULL OR EXISTS (SELECT 1 FROM rr_record r JOIN rr_payment x ON x.n = r.payment
      WHERE r.row_n = p.main_row AND x.copied) THEN RETURN 'no price to edit'; END IF;
    v_price := p.price + 100 * pg_temp.rr_next('price');
    UPDATE platform_private.sales_register SET fields = fields || jsonb_build_object('service_cost_minor', v_price,
      'service_cost_currency', 'USD') WHERE id = pg_temp.rr_sale(p.main_row);
    PERFORM pg_temp.rr_touch('contract sale:' || pg_temp.rr_sale(p.main_row));
    DELETE FROM rr_held WHERE record_type = 'contract' AND record_key = 'sale:' || pg_temp.rr_sale(p.main_row);
    RETURN format('person %s: price of row %s is now %s', k, p.main_row, v_price);
  ELSIF dice <= 87 THEN
    -- The fee of the case is corrected.
    IF p.cases = 0 THEN RETURN 'no fee to edit'; END IF;
    UPDATE platform.payment_obligations SET amount_minor = amount_minor + 100 WHERE id = pg_temp.oe_id(620000 + p.last_case);
    PERFORM pg_temp.rr_touch('contract case:' || pg_temp.rr_student(p.last_case) || ':USD');
    PERFORM pg_temp.rr_touch('contract sale:' || pg_temp.rr_sale(w.n)) FROM rr_row w WHERE w.person = k;
    DELETE FROM rr_held WHERE record_type = 'contract' AND record_key = 'case:' || pg_temp.rr_student(p.last_case) || ':USD';
    RETURN format('person %s: fee of case %s corrected', k, p.last_case);
  ELSIF dice <= 90 THEN
    -- The student refuses.
    IF p.main_row IS NULL THEN RETURN 'no row to refuse'; END IF;
    UPDATE platform_private.sales_register SET withdrawal_kind = 'unpaid', withdrawn_at = now(),
      withdrawn_by_membership_id = pg_temp.oe_id(307) WHERE id = pg_temp.rr_sale(p.main_row) AND withdrawal_kind IS NULL;
    PERFORM pg_temp.rr_touch('contract sale:' || pg_temp.rr_sale(p.main_row));
    DELETE FROM rr_held WHERE record_type = 'contract' AND record_key = 'sale:' || pg_temp.rr_sale(p.main_row);
    RETURN format('person %s: row %s marked as a refusal', k, p.main_row);
  ELSIF dice <= 100 THEN
    -- A record is removed (the row with its extras, one extra or one case payment).
    SELECT r.* INTO rec FROM rr_record r JOIN rr_payment x ON x.n = r.payment WHERE r.person = k AND NOT x.twin ORDER BY random() LIMIT 1;
    IF NOT FOUND THEN RETURN 'nothing to remove'; END IF;
    IF rec.key LIKE 'sale:%' THEN
      IF EXISTS (SELECT 1 FROM rr_record r JOIN rr_payment x ON x.n = r.payment WHERE r.row_n = rec.row_n AND x.twin) THEN
        RETURN 'row with twins kept';
      END IF;
      UPDATE platform_private.sales_register SET archived = TRUE WHERE id = pg_temp.rr_sale(rec.row_n);
      -- A question about something removed is asked again.
      DELETE FROM rr_held h WHERE right(h.a, 36) = pg_temp.rr_sale(rec.row_n)::TEXT OR right(h.b, 36) = pg_temp.rr_sale(rec.row_n)::TEXT
        OR h.a IN (SELECT 'extra:' || x.id FROM platform_private.sales_register_extra_payments x WHERE x.record_id = pg_temp.rr_sale(rec.row_n))
        OR h.b IN (SELECT 'extra:' || x.id FROM platform_private.sales_register_extra_payments x WHERE x.record_id = pg_temp.rr_sale(rec.row_n));
      PERFORM pg_temp.rr_lift_row(rec.row_n);
      -- The fee of a second service goes with its row.
      IF (SELECT w.service FROM rr_row w WHERE w.n = rec.row_n) = 2 THEN
        DELETE FROM platform.payment_obligations o USING rr_case k2 WHERE o.id = pg_temp.oe_id(640000 + k2.n) AND k2.person = rec.person;
        PERFORM pg_temp.rr_touch('contract case:' || pg_temp.rr_student(k2.n) || ':USD') FROM rr_case k2 WHERE k2.person = rec.person;
      END IF;
      PERFORM pg_temp.rr_touch('payment ' || r.key) FROM rr_record r WHERE r.row_n = rec.row_n;
      PERFORM pg_temp.rr_touch('contract sale:' || pg_temp.rr_sale(rec.row_n));
      DELETE FROM rr_record WHERE row_n = rec.row_n;
      -- A copy that stays is the sale from now on.
      UPDATE rr_person owner SET main_row = (SELECT min(w.n) FROM rr_row w JOIN platform_private.sales_register s
          ON s.id = pg_temp.rr_sale(w.n) WHERE w.person = owner.n AND NOT s.archived),
        main_paid = EXISTS (SELECT 1 FROM rr_record r WHERE r.row_n = (SELECT min(w.n) FROM rr_row w JOIN platform_private.sales_register s
          ON s.id = pg_temp.rr_sale(w.n) WHERE w.person = owner.n AND NOT s.archived) AND r.key LIKE 'sale:%')
      WHERE owner.main_row = rec.row_n;
      RETURN format('row %s archived', rec.row_n);
    ELSIF rec.key LIKE 'extra:%' THEN
      UPDATE platform_private.sales_register_extra_payments SET removed_at = now(), removed_by_membership_id = pg_temp.oe_id(307)
        WHERE 'extra:' || id = rec.key;
    ELSE
      DELETE FROM platform.payment_event_records WHERE 'event:' || id = rec.key;
    END IF;
    PERFORM pg_temp.rr_touch('payment ' || rec.key);
    DELETE FROM rr_record WHERE key = rec.key;
    DELETE FROM rr_held h WHERE h.record_key = rec.key OR h.a = rec.key OR h.b = rec.key;
    RETURN format('%s of payment %s removed', split_part(rec.key, ':', 1), rec.payment);
  ELSIF dice <= 108 THEN
    -- The same student buys a second service: another row with another price and its own payment.
    IF p.main_row IS NULL OR p.services > 1 OR p.cases > 1 OR p.moved OR p.mode NOT IN ('lead', 'name') THEN RETURN 'no second service'; END IF;
    v_mode := CASE WHEN pg_temp.rr_int(1, 2) = 1 AND NOT p.pipeline_used THEN 'pipeline' ELSE 'name' END;
    v_day := DATE '2026-12-01' + pg_temp.rr_int(0, 20);
    v_usd := (ARRAY[15000, 25000])[pg_temp.rr_int(1, 2)];
    v_row := pg_temp.rr_new_row(k, v_mode, v_day, p.price / 4);
    v_n := pg_temp.rr_next('payment');
    INSERT INTO rr_payment(n, person, usd, day, sides, service) VALUES (v_n, k, v_usd, v_day, 'report', TRUE);
    UPDATE platform_private.sales_register SET fields = fields || jsonb_build_object('paid_minor', v_usd, 'paid_currency', 'USD'),
      paid_date = v_day WHERE id = pg_temp.rr_sale(v_row);
    INSERT INTO rr_record(key, payment, person, row_n) VALUES ('sale:' || pg_temp.rr_sale(v_row), v_n, k, v_row);
    UPDATE rr_row SET service = 2 WHERE n = v_row;
    UPDATE rr_person SET services = 2, pipeline_used = pipeline_used OR v_mode = 'pipeline' WHERE n = k;
    IF p.cases = 1 THEN
      -- Its fee is written in the same case. The sent contract of the first service does not change.
      INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency,
        total_paid_minor, total_refunded_minor, created_by_membership_id)
      VALUES (pg_temp.oe_id(640000 + p.last_case), pg_temp.oe_id(2), pg_temp.rr_student(p.last_case), 'RR second service', 'evo_service_fee',
        p.price / 4, 'USD', 0, 0, pg_temp.oe_id(307));
      PERFORM pg_temp.rr_touch('contract case:' || pg_temp.rr_student(p.last_case) || ':USD');
      DELETE FROM rr_held WHERE record_type = 'contract' AND record_key = 'case:' || pg_temp.rr_student(p.last_case) || ':USD';
    END IF;
    RETURN format('person %s: second service, row %s', k, v_row);
  ELSIF dice <= 114 THEN
    -- The row turns out to be about another student: linked to another lead and renamed, or its phone and name corrected.
    IF p.main_row IS NULL OR p.mode NOT IN ('name', 'lead', 'phone') OR (p.mode = 'name' AND p.manual_linked) OR p.services > 1
      OR p.moved OR (p.mode = 'phone' AND NOT p.own_phone)
      OR (SELECT count(*) FROM rr_row w WHERE w.person = k) <> 1
      OR EXISTS (SELECT 1 FROM rr_record x JOIN rr_record y ON y.payment = x.payment WHERE x.row_n = p.main_row AND y.case_n IS NOT NULL)
    THEN RETURN 'no row to move'; END IF;
    v_n := 50 + pg_temp.rr_next('moved');
    v_mode := CASE WHEN p.mode = 'phone' THEN 'phone' ELSE 'lead' END;
    INSERT INTO rr_person(n, price, mode, own_phone, main_row, main_paid, manual_linked, moved)
      VALUES (v_n, p.price, v_mode, FALSE, p.main_row, p.main_paid, v_mode = 'lead', TRUE);
    UPDATE platform_private.sales_register SET linked_lead_id = CASE WHEN v_mode = 'lead' THEN pg_temp.oe_id(920000 + v_n) END,
      fields = fields || jsonb_build_object('applicant_name', 'RR Moved ' || v_n)
        || CASE WHEN v_mode = 'phone' THEN jsonb_build_object('phone', '+9967000000' || (10 + v_n)) ELSE '{}'::JSONB END
    WHERE id = pg_temp.rr_sale(p.main_row);
    UPDATE rr_row SET person = v_n, mode = v_mode WHERE n = p.main_row;
    UPDATE rr_record SET person = v_n WHERE row_n = p.main_row;
    UPDATE rr_payment x SET person = v_n WHERE EXISTS (SELECT 1 FROM rr_record r WHERE r.payment = x.n AND r.row_n = p.main_row);
    UPDATE rr_person SET main_row = NULL, main_paid = FALSE WHERE n = k;
    PERFORM pg_temp.rr_touch('contract sale:' || pg_temp.rr_sale(p.main_row));
    PERFORM pg_temp.rr_touch('counterparty sale:' || pg_temp.rr_sale(p.main_row));
    PERFORM pg_temp.rr_touch('payment ' || r.key) FROM rr_record r WHERE r.row_n = p.main_row;
    PERFORM pg_temp.rr_lift_row(p.main_row);
    DELETE FROM rr_held WHERE record_key = 'sale:' || pg_temp.rr_sale(p.main_row);
    RETURN format('person %s: row %s moved to another student (%s)', k, p.main_row, v_n);
  ELSIF dice <= 119 THEN
    -- The date of a report payment is erased.
    -- (An extra payment cannot lose its date: the table requires it.)
    SELECT r.* INTO rec FROM rr_record r JOIN rr_payment x ON x.n = r.payment
      WHERE r.person = k AND r.key LIKE 'sale:%' AND NOT x.twin AND NOT x.copied ORDER BY random() LIMIT 1;
    IF NOT FOUND THEN RETURN 'no date to erase'; END IF;
    UPDATE platform_private.sales_register SET paid_date = NULL, fields = fields - 'signing_date' WHERE id = pg_temp.rr_sale(rec.row_n);
    PERFORM pg_temp.rr_touch('contract sale:' || pg_temp.rr_sale(rec.row_n));
    DELETE FROM rr_held WHERE record_type = 'contract' AND record_key = 'sale:' || pg_temp.rr_sale(rec.row_n);
    PERFORM pg_temp.rr_touch('payment ' || rec.key);
    DELETE FROM rr_held WHERE record_type = 'payment' AND record_key = rec.key;
    UPDATE rr_payment SET copied = TRUE WHERE n = rec.payment;
    RETURN format('payment %s: date erased on %s', rec.payment, split_part(rec.key, ':', 1));
  ELSIF dice <= 124 THEN
    -- A second fee in soms is added to the case: nothing sent may change.
    IF p.cases = 0 OR EXISTS (SELECT 1 FROM platform.payment_obligations o WHERE o.id = pg_temp.oe_id(630000 + p.last_case)) THEN
      RETURN 'no second fee'; END IF;
    INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency,
      total_paid_minor, total_refunded_minor, created_by_membership_id)
    VALUES (pg_temp.oe_id(630000 + p.last_case), pg_temp.oe_id(2), pg_temp.rr_student(p.last_case), 'RR second fee', 'evo_service_fee',
      900000, 'KGS', 0, 0, pg_temp.oe_id(307));
    RETURN format('person %s: second fee on case %s', k, p.last_case);
  ELSIF dice <= 130 THEN
    -- The date of a sent payment turns out to be wrong by more than a month.
    SELECT r.* INTO rec FROM rr_record r JOIN rr_payment x ON x.n = r.payment
      JOIN pg_temp.rr_live() l ON l.record_type = 'payment' AND l.record_key = r.key
    WHERE r.person = k AND NOT x.twin AND NOT x.copied AND NOT r.half AND r.key NOT IN (SELECT f.key FROM rr_far f)
    ORDER BY random() LIMIT 1;
    IF NOT FOUND THEN RETURN 'nothing sent to re-date'; END IF;
    IF rec.key LIKE 'sale:%' THEN
      UPDATE platform_private.sales_register SET paid_date = paid_date - 37 WHERE id = pg_temp.rr_sale(rec.row_n) AND paid_date IS NOT NULL;
    ELSIF rec.key LIKE 'extra:%' THEN
      UPDATE platform_private.sales_register_extra_payments SET paid_on = paid_on - 37 WHERE 'extra:' || id = rec.key;
    ELSE
      UPDATE platform.payment_event_records SET occurred_at = occurred_at - INTERVAL '37 days' WHERE 'event:' || id = rec.key;
    END IF;
    INSERT INTO rr_far VALUES (rec.key);
    PERFORM pg_temp.rr_touch('payment ' || rec.key);
    DELETE FROM rr_held WHERE record_type = 'payment' AND record_key = rec.key;
    RETURN format('payment %s: date of %s moved by 37 days', rec.payment, split_part(rec.key, ':', 1));
  ELSIF dice <= 135 THEN
    -- A case is renamed (the spelling corrected) or the student takes another phone: sent records stay as they are.
    IF p.cases = 0 OR EXISTS (SELECT 1 FROM rr_row w WHERE w.person = k AND w.mode NOT IN ('lead', 'pipeline')
        AND NOT EXISTS (SELECT 1 FROM pg_temp.rr_live() l WHERE l.record_key = 'sale:' || pg_temp.rr_sale(w.n))) THEN
      RETURN 'no case to rename'; END IF;
    IF pg_temp.rr_int(1, 2) = 1 THEN
      UPDATE platform.student_cases SET student_display_name = 'RR Person ' || k || ' ' || pg_temp.rr_next('rename')
        WHERE organization_id = pg_temp.oe_id(2) AND canonical_lead_id = pg_temp.oe_id(920000 + k);
      v_source := 'renamed';
    ELSE
      UPDATE platform.student_profile_fields f SET value = '+99655500' || lpad(pg_temp.rr_next('rename')::TEXT, 4, '0')
        FROM rr_case c WHERE c.person = k AND f.organization_id = pg_temp.oe_id(2) AND f.student_case_id = pg_temp.rr_student(c.n)
        AND f.field_key = 'mobile_phone';
      v_source := 'got another phone';
    END IF;
    PERFORM pg_temp.rr_touch('counterparty lead:' || pg_temp.oe_id(920000 + k));
    RETURN format('person %s: case %s', k, v_source);
  ELSIF dice <= 140 THEN
    -- The phone in a row that went to 1C (or was counted there) is corrected: it may stop looking like its case.
    SELECT w.n INTO v_row FROM rr_row w JOIN platform_private.sales_register s ON s.id = pg_temp.rr_sale(w.n) AND NOT s.archived
    WHERE w.person = k AND w.mode IN ('phone', 'name', 'lead') AND (
      EXISTS (SELECT 1 FROM platform_private.onec_export_items i WHERE i.record_key = 'sale:' || pg_temp.rr_sale(w.n))
      OR EXISTS (SELECT 1 FROM platform_private.onec_export_covers c WHERE c.covered_key = 'sale:' || pg_temp.rr_sale(w.n)))
    ORDER BY random() LIMIT 1;
    IF NOT FOUND THEN RETURN 'no sent row to correct'; END IF;
    UPDATE platform_private.sales_register SET fields = fields || jsonb_build_object('phone',
      '+99655500' || lpad(pg_temp.rr_next('rename')::TEXT, 4, '0')) WHERE id = pg_temp.rr_sale(v_row);
    PERFORM pg_temp.rr_touch('contract sale:' || pg_temp.rr_sale(v_row));
    PERFORM pg_temp.rr_touch('counterparty sale:' || pg_temp.rr_sale(v_row));
    PERFORM pg_temp.rr_touch('counterparty lead:' || pg_temp.oe_id(920000 + k));
    DELETE FROM rr_held WHERE record_key = 'sale:' || pg_temp.rr_sale(v_row) AND record_type = 'contract';
    RETURN format('person %s: phone of row %s corrected', k, v_row);
  ELSE
    -- The curator accepts a case that was waiting: nothing changes in 1C.
    UPDATE platform.student_cases SET state = 'active', handoff_at = TIMESTAMPTZ '2026-12-09 10:00+06',
      current_curator_membership_id = pg_temp.oe_id(307) WHERE organization_id = pg_temp.oe_id(2) AND state = 'pending'
      AND canonical_lead_id = pg_temp.oe_id(920000 + k);
    RETURN format('person %s: case accepted', k);
  END IF;
END
$$;

-- The checks read the source with the start every run exports from, as the first file fixes it.
-- Latest state of each key in organization 2.
CREATE FUNCTION pg_temp.rr_live() RETURNS TABLE(record_type TEXT, record_key TEXT, payload JSONB) LANGUAGE SQL AS $$
  SELECT x.record_type, x.record_key, x.payload FROM (
    SELECT DISTINCT ON (i.record_type, i.record_key) i.record_type, i.record_key, i.action, i.payload
    FROM platform_private.onec_export_items i JOIN platform_private.onec_export_batches b ON b.id = i.batch_id
    WHERE i.organization_id = pg_temp.oe_id(2) ORDER BY i.record_type, i.record_key, b.seq DESC) x
  WHERE x.action <> 'cancelled'
$$;

-- Every money record that exists now, and where it is: in the file, covered by a record of the file, listed, older than the start.
CREATE FUNCTION pg_temp.rr_places() RETURNS TABLE(key TEXT, day DATE, place TEXT) LANGUAGE SQL AS $$
  WITH existing AS (
    SELECT 'sale:' || s.id AS key, s.paid_date AS day FROM platform_private.sales_register s
      WHERE s.organization_id = pg_temp.oe_id(2) AND NOT s.archived AND s.fields ? 'paid_minor'
    UNION ALL
    SELECT 'extra:' || x.id, x.paid_on FROM platform_private.sales_register_extra_payments x
      JOIN platform_private.sales_register s ON s.id = x.record_id AND NOT s.archived
      WHERE x.organization_id = pg_temp.oe_id(2) AND x.removed_at IS NULL
    UNION ALL
    SELECT 'event:' || e.id, (e.occurred_at AT TIME ZONE 'Asia/Bishkek')::DATE FROM platform.payment_events e
      WHERE e.organization_id = pg_temp.oe_id(2)
  ), src AS MATERIALIZED (
    SELECT s.record_key, s.hold, s.covered_by FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') s WHERE s.record_type = 'payment'
  ), sent AS MATERIALIZED (
    SELECT l.record_key FROM pg_temp.rr_live() l WHERE l.record_type = 'payment'
  )
  SELECT x.key, x.day, CASE
      WHEN x.key IN (SELECT record_key FROM sent) THEN 'file'
      WHEN x.key IN (SELECT s.record_key FROM src s JOIN sent l ON l.record_key = s.covered_by) THEN 'covered'
      WHEN x.key IN (SELECT record_key FROM src WHERE hold IS NOT NULL) THEN 'listed'
      WHEN x.day < DATE '2026-12-01' THEN 'old'
      ELSE 'lost' END
  FROM existing x
$$;

-- What is wrong after an export; NULL when nothing.
CREATE FUNCTION pg_temp.rr_check(p_batch JSONB) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v_wrong TEXT;
BEGIN
  IF p_batch ? 'error' THEN RETURN 'export failed: ' || (p_batch ->> 'message'); END IF;
  -- A payment may also move off a contract that this very file cancels.
  SELECT string_agg(i ->> 'action' || ' ' || (i ->> 'type') || ' ' || right(i ->> 'key', 7), ', ') INTO v_wrong
  FROM jsonb_array_elements(p_batch -> 'items') i
  WHERE i ->> 'action' <> 'new' AND NOT EXISTS (SELECT 1 FROM rr_touched t WHERE t.key = (i ->> 'type') || ' ' || (i ->> 'key'))
    AND NOT (i ->> 'type' = 'payment' AND i ->> 'action' = 'changed' AND EXISTS (
      SELECT 1 FROM (SELECT x.payload FROM platform_private.onec_export_items x JOIN platform_private.onec_export_batches b ON b.id = x.batch_id
        WHERE x.record_type = 'payment' AND x.record_key = i ->> 'key' AND b.id <> (p_batch ->> 'batch_id')::UUID
        ORDER BY b.seq DESC LIMIT 1) was
      WHERE was.payload - 'contract_key' = (i -> 'data') - 'contract_key'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_batch -> 'items') c WHERE c ->> 'type' = 'contract' AND c ->> 'action' = 'cancelled'
          AND c ->> 'key' = was.payload ->> 'contract_key')));
  IF v_wrong IS NOT NULL THEN RETURN '(3) touched without an edit: ' || v_wrong; END IF;
  DELETE FROM rr_touched t WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(p_batch -> 'items') i
    WHERE t.key = (i ->> 'type') || ' ' || (i ->> 'key'));
  -- A whole record counts two, a half one: more than two of one payment is the same money twice.
  SELECT string_agg(format('payment %s: %s', r.payment, r.keys), '; ') INTO v_wrong FROM (
    SELECT r.payment, string_agg(split_part(r.key, ':', 1) || ':' || right(r.key, 7), ' + ') AS keys FROM rr_record r
    JOIN pg_temp.rr_live() l ON l.record_type = 'payment' AND l.record_key = r.key
    GROUP BY r.payment HAVING sum(CASE WHEN r.half THEN 1 ELSE 2 END) > 2) r;
  IF v_wrong IS NOT NULL THEN RETURN '(1) twice in 1C: ' || v_wrong; END IF;
  SELECT string_agg(split_part(l.record_key, ':', 1) || ':' || right(l.record_key, 7), ', ') INTO v_wrong FROM pg_temp.rr_live() l
  WHERE l.record_type = 'payment' AND l.record_key NOT IN (SELECT r.key FROM rr_record r);
  IF v_wrong IS NOT NULL THEN RETURN '(1) still in 1C after removal: ' || v_wrong; END IF;
  SELECT string_agg(split_part(x.key, ':', 1) || ':' || right(x.key, 7) || ' ' || x.day, ', ') INTO v_wrong
  FROM pg_temp.rr_places() x WHERE x.place = 'lost';
  IF v_wrong IS NOT NULL THEN RETURN '(2) neither in 1C nor listed: ' || v_wrong; END IF;
  SELECT string_agg(l.record_type || ' ' || right(l.record_key, 7), ', ') INTO v_wrong FROM pg_temp.rr_live() l
  WHERE l.record_type <> 'counterparty' AND (
    NOT EXISTS (SELECT 1 FROM pg_temp.rr_live() p WHERE p.record_type = 'counterparty' AND p.record_key = l.payload ->> 'counterparty_key')
    OR (l.payload ? 'contract_key' AND NOT EXISTS (SELECT 1 FROM pg_temp.rr_live() c WHERE c.record_type = 'contract'
      AND c.record_key = l.payload ->> 'contract_key')));
  IF v_wrong IS NOT NULL THEN RETURN '(4) points at what 1C never got: ' || v_wrong; END IF;
  SELECT string_agg(format('person %s: %s contracts for %s sales', c.person, c.n, greatest(1, p.cases)), '; ') INTO v_wrong FROM (
    SELECT x.person, count(DISTINCT x.sale) AS n FROM (
      SELECT w.person, 'row ' || w.n AS sale FROM pg_temp.rr_live() l JOIN rr_row w ON l.record_key = 'sale:' || pg_temp.rr_sale(w.n)
      WHERE l.record_type = 'contract'
      UNION ALL
      -- A case with fees in two currencies goes as two contracts, as «Долги» shows two lines.
      SELECT k.person, 'case ' || k.n FROM pg_temp.rr_live() l JOIN rr_case k ON l.record_key LIKE 'case:' || pg_temp.rr_student(k.n) || ':%'
      WHERE l.record_type = 'contract') x
    GROUP BY x.person) c
  JOIN rr_person p ON p.n = c.person
  WHERE c.n > greatest(1, p.cases) + p.services - 1 AND NOT EXISTS (SELECT 1 FROM rr_row w WHERE w.person = p.n
    AND (w.mode IN ('parent', 'none') OR (w.mode = 'phone' AND NOT p.own_phone)));
  IF v_wrong IS NOT NULL THEN RETURN '(6) more contracts than sales: ' || v_wrong; END IF;
  SELECT string_agg((i ->> 'type') || ' ' || right(i ->> 'key', 7), ', ') INTO v_wrong FROM jsonb_array_elements(p_batch -> 'items') i
    JOIN rr_held h ON h.record_type = i ->> 'type' AND h.record_key = i ->> 'key' WHERE i ->> 'action' = 'new';
  IF v_wrong IS NOT NULL THEN RETURN '(8) listed, then sent by itself: ' || v_wrong; END IF;
  SELECT string_agg(split_part(s.record_key, ':', 1) || ':' || right(s.record_key, 7) || ' by ' || split_part(s.covered_by, ':', 1) || ':'
      || right(s.covered_by, 7), ', ') INTO v_wrong
  FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') s
  WHERE s.covered_by IS NOT NULL AND CASE WHEN s.record_type = 'payment'
    THEN (SELECT x.payment FROM rr_record x WHERE x.key = s.record_key) IS DISTINCT FROM (SELECT y.payment FROM rr_record y WHERE y.key = s.covered_by)
    ELSE (SELECT w.person FROM rr_row w WHERE 'sale:' || pg_temp.rr_sale(w.n) = s.record_key)
      IS DISTINCT FROM (SELECT k.person FROM rr_case k WHERE s.covered_by LIKE 'case:' || pg_temp.rr_student(k.n) || ':%') END;
  IF v_wrong IS NOT NULL THEN RETURN '(9) counted as sent by a different one: ' || v_wrong; END IF;
  SELECT string_agg(l.record_type || ' ' || right(l.record_key, 7) || ' under ' || right(l.payload ->> 'counterparty_key', 7), ', ') INTO v_wrong
  FROM pg_temp.rr_live() l
  JOIN rr_row w ON l.record_key = 'sale:' || pg_temp.rr_sale(w.n)
    OR l.record_key IN (SELECT 'extra:' || x.id FROM platform_private.sales_register_extra_payments x WHERE x.record_id = pg_temp.rr_sale(w.n))
  WHERE l.record_type <> 'counterparty' AND l.payload ->> 'counterparty_key' LIKE 'lead:%'
    AND l.payload ->> 'counterparty_key' <> 'lead:' || pg_temp.oe_id(920000 + w.person);
  IF v_wrong IS NOT NULL THEN RETURN '(10) under another person: ' || v_wrong; END IF;
  SELECT string_agg('counterparty ' || right(l.record_key, 7) || ' ' || (l.payload ->> 'name'), ', ') INTO v_wrong
  FROM pg_temp.rr_live() l JOIN rr_person p ON l.record_key = 'lead:' || pg_temp.oe_id(920000 + p.n)
  WHERE l.record_type = 'counterparty' AND l.payload ->> 'name' LIKE 'RR Moved %' AND NOT p.moved;
  IF v_wrong IS NOT NULL THEN RETURN '(10) renamed to another person: ' || v_wrong; END IF;
  SELECT string_agg('row ' || w.n, ', ') INTO v_wrong FROM rr_row w
  JOIN platform_private.sales_register s ON s.id = pg_temp.rr_sale(w.n) AND NOT s.archived
  WHERE s.fields ? 'service_cost_minor' AND s.withdrawal_kind IS NULL
    AND NOT EXISTS (SELECT 1 FROM pg_temp.rr_live() l WHERE l.record_type = 'contract' AND l.record_key = 'sale:' || s.id)
    AND NOT EXISTS (SELECT 1 FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') x
      WHERE x.record_type = 'contract' AND x.record_key = 'sale:' || s.id
        AND (x.hold IS NOT NULL OR x.covered_by IS NOT NULL OR x.record_date < DATE '2026-12-01'));
  IF v_wrong IS NOT NULL THEN RETURN '(11) a priced row neither in 1C nor listed: ' || v_wrong; END IF;
  SELECT string_agg(DISTINCT s.hold ->> 'reason', ', ') INTO v_wrong
  FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') s
  WHERE s.hold IS NOT NULL AND s.hold ->> 'reason' NOT IN ('parent', 'lead', 'phone', 'name', 'amount', 'contract', 'repeat',
    'several', 'money', 'price', 'relinked', 'counted', 'incomplete');
  IF v_wrong IS NOT NULL THEN RETURN '(12) a reason the screen does not know: ' || v_wrong; END IF;
  RETURN NULL;
END
$$;

-- «Это разное», pressed only where it is true: other people for a row or a case, other money for records.
CREATE FUNCTION pg_temp.rr_release() RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE h RECORD; v_result JSONB; v_step TEXT; v_kinds TEXT[];
BEGIN
  FOR h IN SELECT DISTINCT s.hold ->> 'a' AS a, s.hold ->> 'b' AS b FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') s
    WHERE s.hold IS NOT NULL ORDER BY 1, 2
  LOOP
    IF h.a ~ '^(row|case):' OR h.b ~ '^(row|case):' THEN
      -- Different people, or two different services of one person (a case stands for the first one).
      -- One person and service: «other money» is still true when nothing listed on this line is written on the other side.
      CONTINUE WHEN (SELECT coalesce(bool_or(x.person = y.person AND x.service = y.service), TRUE) FROM
          (SELECT person, service FROM rr_row WHERE 'row:' || pg_temp.rr_sale(n) = h.a
            UNION ALL SELECT person, 1 FROM rr_case WHERE 'case:' || pg_temp.rr_student(n) = h.a
            UNION ALL SELECT person, 1 FROM rr_record WHERE key = h.a) x,
          (SELECT person, service FROM rr_row WHERE 'row:' || pg_temp.rr_sale(n) = h.b
            UNION ALL SELECT person, 1 FROM rr_case WHERE 'case:' || pg_temp.rr_student(n) = h.b
            UNION ALL SELECT person, 1 FROM rr_record WHERE key = h.b) y)
        AND EXISTS (SELECT 1 FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') s WHERE s.hold ->> 'a' = h.a AND s.hold ->> 'b' = h.b
          AND (s.record_type = 'contract' OR EXISTS (SELECT 1 FROM rr_record l JOIN rr_record o ON o.payment = l.payment
            WHERE l.key = s.record_key AND o.key <> l.key AND (o.key = h.b OR 'row:' || pg_temp.rr_sale(o.row_n) = h.b
              OR 'case:' || pg_temp.rr_student(o.case_n) = h.b))));
    ELSE
      CONTINUE WHEN (SELECT coalesce(bool_or(x.payment = y.payment), TRUE) FROM rr_record x, rr_record y WHERE x.key = h.a AND y.key = h.b);
    END IF;
    CONTINUE WHEN pg_temp.rr_int(1, 2) = 1;
    SELECT array_agg(DISTINCT s.record_type = 'contract')::TEXT[] INTO v_kinds
    FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') s WHERE s.hold ->> 'a' = h.a AND s.hold ->> 'b' = h.b;
    -- The answer covers the pair both ways, for contracts and for money separately.
    DELETE FROM rr_held WHERE ((a = h.a AND b = h.b) OR (a = h.b AND b = h.a)) AND (record_type = 'contract')::TEXT = ANY(v_kinds);
    v_result := pg_temp.oe_as(7, format('SELECT platform.onec_export_release_v1(%L, %L, %L)', pg_temp.oe_id(2), h.a, h.b));
    v_step := format('release %s:%s / %s:%s %s', split_part(h.a, ':', 1), right(h.a, 7), split_part(h.b, ':', 1), right(h.b, 7),
      coalesce(v_result ->> 'message', ''));
    -- A released pair is not asked about again.
    IF v_result ->> 'message' IS NULL AND EXISTS (SELECT 1 FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') s
      WHERE ((s.hold ->> 'a' = h.a AND s.hold ->> 'b' = h.b) OR (s.hold ->> 'a' = h.b AND s.hold ->> 'b' = h.a))
        AND (s.record_type = 'contract')::TEXT = ANY(v_kinds)) THEN
      RETURN 'STILL HELD after ' || v_step;
    END IF;
    RETURN v_step;
  END LOOP;
  RETURN NULL;
END
$$;

CREATE TEMP TABLE rr_failures(run INTEGER, trace TEXT);
DO $rr_runs$
DECLARE
  v_runs CONSTANT INTEGER := coalesce(NULLIF(current_setting('oe.random_runs', TRUE), ''), '40')::INTEGER;
  v_trace TEXT; v_wrong TEXT; v_batch JSONB; v_persons INTEGER; v_steps INTEGER; v_did TEXT; v_request INTEGER; v_exports INTEGER := 0;
  v_released INTEGER := 0; v_failed INTEGER := 0; v_changed INTEGER := 0; v_places INTEGER[] := ARRAY[0, 0, 0, 0]; v_run_places INTEGER[];
BEGIN
  PERFORM setseed(coalesce(NULLIF(current_setting('oe.random_seed', TRUE), ''), '0.20270102')::DOUBLE PRECISION);
  FOR v_run IN 1..v_runs LOOP
    v_wrong := NULL; v_trace := '';
    BEGIN
      SET LOCAL session_replication_role = replica;
      v_persons := CASE WHEN pg_temp.rr_int(1, 3) = 1 THEN 2 ELSE 1 END;
      FOR k IN 1..v_persons LOOP
        INSERT INTO rr_person(n, price, mode, own_phone)
        VALUES (k, CASE WHEN pg_temp.rr_int(1, 2) = 1 THEN 100000 ELSE 150000 END,
          (ARRAY['lead', 'lead', 'lead', 'name', 'phone', 'parent', 'none'])[pg_temp.rr_int(1, 7)], pg_temp.rr_int(1, 2) = 1);
        v_trace := v_trace || format(' [person %s: price %s, row %s, own phone %s]', k,
          (SELECT price FROM rr_person WHERE n = k), (SELECT mode FROM rr_person WHERE n = k), (SELECT own_phone FROM rr_person WHERE n = k));
        IF pg_temp.rr_int(1, 4) = 1 THEN
          INSERT INTO platform_private.lead_sale_conditions(organization_id, lead_id, fields, updated_by_membership_id)
          VALUES (pg_temp.oe_id(2), pg_temp.oe_id(920000 + k),
            jsonb_build_object('service_cost_minor', (SELECT price * 87 FROM rr_person WHERE n = k)::TEXT, 'service_cost_currency', 'KGS'),
            pg_temp.oe_id(307));
          v_trace := v_trace || ' [conditions in soms]';
        END IF;
      END LOOP;
      v_steps := pg_temp.rr_int(6, 16);
      v_request := 0;
      FOR v_step IN 1..v_steps + 2 LOOP
        SET LOCAL session_replication_role = replica;
        IF v_step <= v_steps THEN
          v_did := pg_temp.rr_step(v_persons);
          v_trace := v_trace || E'\n  ' || v_did;
        END IF;
        SET LOCAL session_replication_role = origin;
        IF v_step > v_steps OR pg_temp.rr_int(1, 5) <= 2 THEN
          INSERT INTO rr_held(record_type, record_key, a, b)
            SELECT DISTINCT ON (s.record_type, s.record_key) s.record_type, s.record_key, s.hold ->> 'a', s.hold ->> 'b'
            FROM platform_private.onec_export_source(pg_temp.oe_id(2), DATE '2026-12-01') s WHERE s.hold IS NOT NULL
            ON CONFLICT (record_type, record_key) DO UPDATE SET a = excluded.a, b = excluded.b;
          v_request := v_request + 1;
          v_batch := pg_temp.oe_as(7, format('SELECT platform.onec_export_run_v1(%L, DATE ''2026-12-01'', DATE ''2026-12-31'', %L)',
            pg_temp.oe_id(2), pg_temp.oe_id(40000 + v_request)));
          v_exports := v_exports + 1;
          v_trace := v_trace || E'\n  export ' || coalesce((SELECT string_agg(i ->> 'action' || ' ' || (i ->> 'type') || ' ' || right(i ->> 'key', 7)
              || coalesce(' ' || (i -> 'data' ->> 'amount_minor'), ''), ', ') FROM jsonb_array_elements(v_batch -> 'items') i), '(empty)');
          v_changed := v_changed + (SELECT count(*) FROM jsonb_array_elements(v_batch -> 'items') i WHERE i ->> 'action' <> 'new');
          v_wrong := pg_temp.rr_check(v_batch);
          EXIT WHEN v_wrong IS NOT NULL;
          v_request := v_request + 1;
          v_batch := pg_temp.oe_as(7, format('SELECT platform.onec_export_run_v1(%L, DATE ''2026-12-01'', DATE ''2026-12-31'', %L)',
            pg_temp.oe_id(2), pg_temp.oe_id(40000 + v_request)));
          IF v_batch ->> 'batch_id' IS NOT NULL OR v_batch ? 'error' THEN
            v_wrong := '(5) the export right after is not empty: ' || v_batch::TEXT;
            EXIT;
          END IF;
          IF pg_temp.rr_int(1, 5) <= 3 THEN
            v_did := pg_temp.rr_release();
            IF v_did IS NOT NULL THEN v_released := v_released + 1; v_trace := v_trace || E'\n  ' || v_did; END IF;
            IF v_did LIKE 'STILL HELD%' THEN v_wrong := '(7) ' || v_did; EXIT; END IF;
          END IF;
        END IF;
      END LOOP;
      SELECT ARRAY[count(*) FILTER (WHERE x.place = 'file'), count(*) FILTER (WHERE x.place = 'covered'),
        count(*) FILTER (WHERE x.place = 'listed'), count(*) FILTER (WHERE x.place = 'old')]::INTEGER[] INTO v_run_places
      FROM pg_temp.rr_places() x;
      FOR k IN 1..4 LOOP v_places[k] := v_places[k] + v_run_places[k]; END LOOP;
      RAISE EXCEPTION 'rr_rollback' USING ERRCODE = 'OE001';
    EXCEPTION WHEN SQLSTATE 'OE001' THEN NULL;
    END;
    IF v_wrong IS NOT NULL THEN
      v_failed := v_failed + 1;
      INSERT INTO rr_failures VALUES (v_run, v_wrong || v_trace);
      EXIT WHEN v_failed >= 5;
    END IF;
  END LOOP;
  RAISE NOTICE 'OE: random runs %, exports %, releases %, failed %; records at the end: file %, covered %, listed %, old %; changed or cancelled %',
    v_runs, v_exports, v_released, v_failed, v_places[1], v_places[2], v_places[3], v_places[4], v_changed;
END
$rr_runs$;
SELECT pg_temp.oe_assert(NOT EXISTS (SELECT 1 FROM rr_failures),
  'random runs: ' || coalesce((SELECT E'\n' || string_agg('run ' || run || ': ' || trace, E'\n') FROM rr_failures), ''));

\echo ONEC_EXPORT_SUITE_PASSED
ROLLBACK;
