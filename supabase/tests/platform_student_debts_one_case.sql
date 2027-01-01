\set ON_ERROR_STOP on
-- «Долги студентов»: у лида с двумя делами долг одной продажи считается один раз (проверка CRM 30.12.2026, №74). Runs on the
-- real chain right after the migration inside one transaction that is rolled back. Synthetic data only: no real person or
-- amount.
--
-- Proves: the only sale of a lead joins one of its cases: the one that holds the contract payments (even when it is closed),
-- else the open one, else the latest; rows and currency totals count it once; a second case with its own fees keeps its own
-- row; a lead with two sales keeps the earlier join, so the second sale's debt is not lost.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
DO $onecase_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$onecase_auth_role$;

\echo STUDENT_DEBTS_ONE_CASE_SUITE_START

CREATE FUNCTION pg_temp.oc_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5220c000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.oc_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'ONECASE: %', message; END IF;
END
$$;

-- 101 system Admin, 102 Sales, 104 the curator of the cases.
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.oc_id(1), 'Synthetic one-case organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.oc_id(2), pg_temp.oc_id(1), 'organization', pg_temp.oc_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.oc_id(100 + n), 'onecase-' || n || '@example.invalid', '{}'::JSONB FROM unnest(ARRAY[1, 2, 4]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.oc_id(200 + n), pg_temp.oc_id(100 + n), 'OneCase Staff ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 4]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.oc_id(300 + m.n), pg_temp.oc_id(1), pg_temp.oc_id(200 + m.n), 'active', m.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions b WHERE b.role = m.role::platform.business_role AND b.status = 'published'
     ORDER BY b.version DESC LIMIT 1), m.n = 1
  FROM (VALUES (1, 'admin'), (2, 'sales'), (4, 'curator')) AS m(n, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.oc_id(1), pg_temp.oc_id(301), pg_temp.oc_id(2), 1, 1, TRUE, 'system', 'synthetic organization scope',
    pg_temp.oc_id(601));

-- Case n of lead l; a closed case has its closing moment. «p_age» — days ago it was created.
CREATE FUNCTION pg_temp.oc_case(p_n INTEGER, p_lead INTEGER, p_state TEXT, p_age INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.oc_id(4000 + p_n), pg_temp.oc_id(1), 'student_case', pg_temp.oc_id(2000 + p_n), 1);
  INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, operational_stage, state, handoff_at, closed_at, current_scope_id, current_scope_version,
    canonical_lead_id, canonical_client_id, created_at)
  VALUES (pg_temp.oc_id(2000 + p_n), pg_temp.oc_id(1), pg_temp.oc_id(302), pg_temp.oc_id(304), 'synthetic:onecase:' || p_n,
    'OneCase Student ' || p_n, 'intake_review', p_state::platform.student_case_state, statement_timestamp() - interval '40 days',
    CASE WHEN p_state = 'closed' THEN statement_timestamp() END, pg_temp.oc_id(4000 + p_n), 1,
    pg_temp.oc_id(1000 + p_lead), pg_temp.oc_id(3000 + p_lead), statement_timestamp() - make_interval(days => p_age));
END
$$;
CREATE FUNCTION pg_temp.oc_fee(p_case INTEGER, p_amount BIGINT) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.payment_obligations (id, organization_id, student_case_id, label, category, amount_minor, currency,
    due_at, next_action, created_by_membership_id)
  VALUES (pg_temp.oc_id(5000 + p_case), pg_temp.oc_id(1), pg_temp.oc_id(2000 + p_case), 'Contract', 'evo_service_fee', p_amount,
    'USD', NULL, NULL, pg_temp.oc_id(302))
$$;
CREATE FUNCTION pg_temp.oc_sale(p_lead INTEGER, p_cost BIGINT, p_paid BIGINT, p_sale INTEGER DEFAULT NULL) RETURNS VOID
LANGUAGE SQL AS $$
  INSERT INTO platform_private.sales_register(id, organization_id, report_month, fields, linked_lead_id)
  VALUES (pg_temp.oc_id(6000 + coalesce(p_sale, p_lead)), pg_temp.oc_id(1), DATE '2026-11-01',
    jsonb_build_object('applicant_name', 'OneCase Sale ' || p_lead, 'service_cost_minor', p_cost, 'service_cost_currency', 'USD',
      'paid_minor', p_paid, 'paid_currency', 'USD'), pg_temp.oc_id(1000 + p_lead))
$$;

SET LOCAL session_replication_role = replica;
-- Lead 1: the sale was handed to a case that is closed now; a new open case has no fees.
SELECT pg_temp.oc_case(1, 1, 'closed', 30);
SELECT pg_temp.oc_fee(1, 100000);
SELECT pg_temp.oc_case(2, 1, 'active', 5);
SELECT pg_temp.oc_sale(1, 100000, 20000);
-- Lead 2: no fees anywhere: the open case.
SELECT pg_temp.oc_case(3, 2, 'closed', 5);
SELECT pg_temp.oc_case(4, 2, 'active', 30);
SELECT pg_temp.oc_sale(2, 50000, 0);
-- Lead 3: two closed cases without fees: the latest.
SELECT pg_temp.oc_case(5, 3, 'closed', 30);
SELECT pg_temp.oc_case(6, 3, 'closed', 5);
SELECT pg_temp.oc_sale(3, 30000, 0);
-- Lead 4: both cases have their own fees: the sale joins the open one, the closed one keeps its own row.
SELECT pg_temp.oc_case(7, 4, 'closed', 30);
SELECT pg_temp.oc_fee(7, 70000);
SELECT pg_temp.oc_case(8, 4, 'active', 5);
SELECT pg_temp.oc_fee(8, 90000);
SELECT pg_temp.oc_sale(4, 90000, 10000);
-- Lead 5: a returning student, two sales: the old contract is paid on the closed case, the new one has no fees yet.
SELECT pg_temp.oc_case(9, 5, 'closed', 30);
SELECT pg_temp.oc_fee(9, 40000);
SELECT pg_temp.oc_case(10, 5, 'active', 5);
SELECT pg_temp.oc_sale(5, 40000, 40000);
SELECT pg_temp.oc_sale(5, 60000, 15000, 15);
SET LOCAL session_replication_role = origin;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.oc_id(101),
  'claims', jsonb_build_object('sub', pg_temp.oc_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS onecase_admin \gset
SET request.jwt.claims TO :'onecase_admin';
SELECT pg_temp.oc_id(1) AS onecase_org \gset
SET ROLE authenticated;
SELECT platform.student_debts_v2(:'onecase_org')::TEXT AS onecase_debts \gset
RESET ROLE;
RESET request.jwt.claims;

SELECT pg_temp.oc_assert((SELECT jsonb_object_agg(r ->> 'case_id', jsonb_build_array(r ->> 'sale_id', (r ->> 'paid_minor')::BIGINT,
      (r ->> 'debt_minor')::BIGINT)) FROM jsonb_array_elements(:'onecase_debts'::JSONB -> 'rows') r)
  = jsonb_build_object(
    pg_temp.oc_id(2001)::TEXT, jsonb_build_array(pg_temp.oc_id(6001), 20000, 80000),
    pg_temp.oc_id(2004)::TEXT, jsonb_build_array(pg_temp.oc_id(6002), 0, 50000),
    pg_temp.oc_id(2006)::TEXT, jsonb_build_array(pg_temp.oc_id(6003), 0, 30000),
    pg_temp.oc_id(2007)::TEXT, jsonb_build_array(NULL, 0, 70000),
    pg_temp.oc_id(2008)::TEXT, jsonb_build_array(pg_temp.oc_id(6004), 10000, 80000),
    pg_temp.oc_id(2010)::TEXT, jsonb_build_array(pg_temp.oc_id(6005), 40000, 20000)),
  'one case per sale: ' || (:'onecase_debts'::JSONB -> 'rows')::TEXT);
SELECT pg_temp.oc_assert(:'onecase_debts'::JSONB -> 'totals'
    = '[{"currency":"USD","cost_minor":400000,"paid_minor":70000,"debt_minor":330000,"row_count":6}]'::JSONB
  AND :'onecase_debts'::JSONB ->> 'row_count' = '6',
  'the totals count each sale once: ' || (:'onecase_debts'::JSONB -> 'totals')::TEXT);

\echo STUDENT_DEBTS_ONE_CASE_SUITE_PASSED
ROLLBACK;
