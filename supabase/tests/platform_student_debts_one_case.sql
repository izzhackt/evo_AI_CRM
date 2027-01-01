\set ON_ERROR_STOP on
-- «Долги студентов»: у лида с двумя делами долг одной продажи считается один раз (проверка CRM 30.12.2026, №74). Runs on the
-- real chain right after the migration inside one transaction that is rolled back. Synthetic data only: no real person or
-- amount.
--
-- Proves: of a lead's cases without contract fees that hold nothing but its sale only one row is counted (the open case,
-- otherwise the latest), and no debt is ever hidden: cases with fees, also a paid deposit or a returning student, and cases
-- where another sale record was matched by name keep their rows.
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

-- Case n of lead l, created p_age days ago; a closed case was closed yesterday.
CREATE FUNCTION pg_temp.oc_case(p_n INTEGER, p_lead INTEGER, p_state TEXT, p_age INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.oc_id(4000 + p_n), pg_temp.oc_id(1), 'student_case', pg_temp.oc_id(2000 + p_n), 1);
  INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, operational_stage, state, handoff_at, closed_at, current_scope_id, current_scope_version,
    canonical_lead_id, canonical_client_id, created_at)
  VALUES (pg_temp.oc_id(2000 + p_n), pg_temp.oc_id(1), pg_temp.oc_id(302), pg_temp.oc_id(304), 'synthetic:onecase:' || p_n,
    'OneCase Student ' || p_n, 'intake_review', p_state::platform.student_case_state, statement_timestamp() - interval '50 days',
    CASE WHEN p_state = 'closed' THEN statement_timestamp() - interval '1 day' END, pg_temp.oc_id(4000 + p_n), 1,
    pg_temp.oc_id(1000 + p_lead), pg_temp.oc_id(3000 + p_lead), statement_timestamp() - make_interval(days => p_age));
END
$$;
-- The contract fee of a case and, if p_paid is given, its payment.
CREATE FUNCTION pg_temp.oc_fee(p_case INTEGER, p_amount BIGINT, p_paid BIGINT DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.payment_obligations (id, organization_id, student_case_id, label, category, amount_minor, currency,
    due_at, next_action, created_by_membership_id)
  VALUES (pg_temp.oc_id(5000 + p_case), pg_temp.oc_id(1), pg_temp.oc_id(2000 + p_case), 'Contract', 'evo_service_fee', p_amount,
    'USD', NULL, NULL, pg_temp.oc_id(302));
  IF p_paid IS NULL THEN RETURN; END IF;
  INSERT INTO platform.payment_events (organization_id, student_case_id, payment_obligation_id, event_type, amount_minor,
    currency, occurred_at, source_key, actor_membership_id, request_id)
  VALUES (pg_temp.oc_id(1), pg_temp.oc_id(2000 + p_case), pg_temp.oc_id(5000 + p_case), 'payment', p_paid, 'USD',
    statement_timestamp(), 'synthetic', pg_temp.oc_id(302), pg_temp.oc_id(7000 + p_case));
END
$$;
-- The report's record of a sale of lead l; p_pipeline: the CRM's own «pipeline» row next to the linked one.
CREATE FUNCTION pg_temp.oc_sale(p_lead INTEGER, p_cost BIGINT, p_paid BIGINT, p_pipeline BOOLEAN DEFAULT FALSE)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  facts JSONB := jsonb_build_object('applicant_name', 'OneCase Sale ' || p_lead,
    'service_cost_minor', p_cost, 'service_cost_currency', 'USD', 'paid_minor', p_paid, 'paid_currency', 'USD');
BEGIN
  IF p_pipeline THEN
    INSERT INTO platform_private.sales_register(id, organization_id, report_month, fields, source_kind, lead_id, client_id,
      source_snapshot)
    VALUES (pg_temp.oc_id(6100 + p_lead), pg_temp.oc_id(1), DATE '2026-11-01', facts, 'pipeline',
      pg_temp.oc_id(1000 + p_lead), pg_temp.oc_id(3000 + p_lead), '{}'::JSONB);
  ELSE
    INSERT INTO platform_private.sales_register(id, organization_id, report_month, fields, linked_lead_id)
    VALUES (pg_temp.oc_id(6000 + p_lead), pg_temp.oc_id(1), DATE '2026-11-01', facts, pg_temp.oc_id(1000 + p_lead));
  END IF;
END
$$;

-- A report row with no lead link: it finds case p_case by the student's name.
CREATE FUNCTION pg_temp.oc_unlinked(p_sale INTEGER, p_case INTEGER, p_cost BIGINT, p_paid BIGINT) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.sales_register(id, organization_id, report_month, fields)
  VALUES (pg_temp.oc_id(p_sale), pg_temp.oc_id(1), DATE '2026-11-01', jsonb_build_object(
    'applicant_name', 'OneCase Student ' || p_case, 'service_cost_minor', p_cost, 'service_cost_currency', 'USD',
    'paid_minor', p_paid, 'paid_currency', 'USD'))
$$;

SET LOCAL session_replication_role = replica;
-- Lead 1: a closed case and a new open one, neither with fees (the finding): one row, on the open case.
SELECT pg_temp.oc_case(1, 1, 'closed', 30);
SELECT pg_temp.oc_case(2, 1, 'active', 5);
SELECT pg_temp.oc_sale(1, 100000, 20000);
-- Lead 2: two closed cases without fees: the latest.
SELECT pg_temp.oc_case(3, 2, 'closed', 30);
SELECT pg_temp.oc_case(4, 2, 'closed', 5);
SELECT pg_temp.oc_sale(2, 50000, 0);
-- Lead 3: the closed case still owes its own fee: both rows stay, as before.
SELECT pg_temp.oc_case(5, 3, 'closed', 30);
SELECT pg_temp.oc_fee(5, 70000);
SELECT pg_temp.oc_case(6, 3, 'active', 5);
SELECT pg_temp.oc_sale(3, 90000, 10000);
-- Lead 4: a returning student: the old contract is paid, the new one is not.
SELECT pg_temp.oc_case(7, 4, 'closed', 30);
SELECT pg_temp.oc_fee(7, 40000, 40000);
SELECT pg_temp.oc_case(8, 4, 'active', 5);
SELECT pg_temp.oc_sale(4, 60000, 15000);
-- Lead 5: the closed case holds only a paid deposit: the rest of the contract stays visible.
SELECT pg_temp.oc_case(9, 5, 'closed', 30);
SELECT pg_temp.oc_fee(9, 10000, 10000);
SELECT pg_temp.oc_case(10, 5, 'active', 5);
SELECT pg_temp.oc_sale(5, 30000, 10000);
-- Lead 6: two live sales: the earlier join, both cases.
SELECT pg_temp.oc_case(11, 6, 'closed', 30);
SELECT pg_temp.oc_case(12, 6, 'active', 5);
SELECT pg_temp.oc_sale(6, 40000, 40000);
SELECT pg_temp.oc_sale(6, 60000, 15000, TRUE);
-- Lead 7: a second, paid record matched to the open case: the lead's own unpaid sale stays on the closed one.
SELECT pg_temp.oc_case(13, 7, 'closed', 30);
SELECT pg_temp.oc_case(14, 7, 'active', 5);
SELECT pg_temp.oc_sale(7, 100000, 0);
SELECT pg_temp.oc_unlinked(6207, 14, 100000, 100000);
-- Lead 8: the other record owes the same amount: equal figures, but not a copy, so both rows stay.
SELECT pg_temp.oc_case(15, 8, 'closed', 30);
SELECT pg_temp.oc_case(16, 8, 'active', 5);
SELECT pg_temp.oc_sale(8, 50000, 0);
SELECT pg_temp.oc_unlinked(6208, 16, 50000, 0);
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
    pg_temp.oc_id(2002)::TEXT, jsonb_build_array(pg_temp.oc_id(6001), 20000, 80000),
    pg_temp.oc_id(2004)::TEXT, jsonb_build_array(pg_temp.oc_id(6002), 0, 50000),
    pg_temp.oc_id(2005)::TEXT, jsonb_build_array(pg_temp.oc_id(6003), 10000, 60000),
    pg_temp.oc_id(2006)::TEXT, jsonb_build_array(pg_temp.oc_id(6003), 10000, 80000),
    pg_temp.oc_id(2008)::TEXT, jsonb_build_array(pg_temp.oc_id(6004), 15000, 45000),
    pg_temp.oc_id(2010)::TEXT, jsonb_build_array(pg_temp.oc_id(6005), 10000, 20000),
    pg_temp.oc_id(2011)::TEXT, jsonb_build_array(pg_temp.oc_id(6006), 40000, 20000),
    pg_temp.oc_id(2012)::TEXT, jsonb_build_array(pg_temp.oc_id(6006), 40000, 20000),
    pg_temp.oc_id(2013)::TEXT, jsonb_build_array(pg_temp.oc_id(6007), 0, 100000),
    pg_temp.oc_id(2015)::TEXT, jsonb_build_array(pg_temp.oc_id(6008), 0, 50000),
    pg_temp.oc_id(2016)::TEXT, jsonb_build_array(pg_temp.oc_id(6008), 0, 50000)),
  'only copies are dropped: ' || (:'onecase_debts'::JSONB -> 'rows')::TEXT);
SELECT pg_temp.oc_assert(:'onecase_debts'::JSONB -> 'totals'
    = '[{"currency":"USD","cost_minor":720000,"paid_minor":145000,"debt_minor":575000,"row_count":11}]'::JSONB
  AND :'onecase_debts'::JSONB ->> 'row_count' = '11',
  'the totals count a copied row once: ' || (:'onecase_debts'::JSONB -> 'totals')::TEXT);

\echo STUDENT_DEBTS_ONE_CASE_SUITE_PASSED
ROLLBACK;
