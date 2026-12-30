\set ON_ERROR_STOP on

-- Migration 510: the EVO rate for the payment block of a case. Whoever reads the block reads the rate, nobody else does,
-- and the sales-report read stays closed to them. Fixture as in platform_case_payment_restore.sql (505), reduced.
-- Synthetic data only; everything is rolled back.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

-- «История» (132) calls auth.role(), which managed Supabase Auth owns. The same transaction-local stand-in as in the 505 suite.
DO $a510_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a510_auth_role$;

CREATE FUNCTION pg_temp.a510_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51000000-0000-4000-8000-'||lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a510_assert(p_condition BOOLEAN, p_message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Migration 510 assertion failed: %', p_message; END IF;
END $$;
-- Runs one command as the current role and insists on the refusal.
CREATE FUNCTION pg_temp.a510_refused(p_sql TEXT, p_state TEXT, p_message TEXT, p_label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state OR (p_message IS NOT NULL AND SQLERRM <> p_message) THEN
      RAISE EXCEPTION 'Migration 510 %: expected % %, got % %', p_label, p_state, p_message, SQLSTATE, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Migration 510 %: the command was accepted', p_label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.a510_id(INTEGER), pg_temp.a510_assert(BOOLEAN, TEXT),
  pg_temp.a510_refused(TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

INSERT INTO platform.organizations (id, name) VALUES (pg_temp.a510_id(1), 'Migration 510 synthetic organization');
INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
VALUES (pg_temp.a510_id(2), pg_temp.a510_id(1), 'organization', pg_temp.a510_id(1), 1);
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  (pg_temp.a510_id(101), 'a510-admin@example.invalid', '{}'), (pg_temp.a510_id(102), 'a510-sales-a@example.invalid', '{}'),
  (pg_temp.a510_id(103), 'a510-sales-b@example.invalid', '{}'), (pg_temp.a510_id(104), 'a510-curator@example.invalid', '{}'),
  (pg_temp.a510_id(105), 'a510-student@example.invalid', '{}');
INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.a510_id(201), pg_temp.a510_id(101), 'A510 Admin', 'active', 1),
  (pg_temp.a510_id(202), pg_temp.a510_id(102), 'A510 Sales A', 'active', 1),
  (pg_temp.a510_id(203), pg_temp.a510_id(103), 'A510 Sales B', 'active', 1),
  (pg_temp.a510_id(204), pg_temp.a510_id(104), 'A510 Curator', 'active', 1),
  (pg_temp.a510_id(205), pg_temp.a510_id(105), 'A510 Student', 'active', 1);
INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
SELECT pg_temp.a510_id(300 + m.n), pg_temp.a510_id(1), pg_temp.a510_id(200 + m.n), 'active', m.role::platform.business_role,
  (SELECT id FROM platform.role_bundle_versions b WHERE b.role = m.role::platform.business_role AND b.status = 'published'
   ORDER BY b.version DESC LIMIT 1), m.n = 1
FROM (VALUES (1, 'admin'), (2, 'sales'), (3, 'sales'), (4, 'curator'), (5, 'student')) AS m(n, role);

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a510_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a510_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a510_admin_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a510_id(102),
  'claims', jsonb_build_object('sub', pg_temp.a510_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS a510_sales_a_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a510_id(103),
  'claims', jsonb_build_object('sub', pg_temp.a510_id(103), 'role', 'authenticated'))) -> 'claims')::TEXT AS a510_sales_b_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a510_id(105),
  'claims', jsonb_build_object('sub', pg_temp.a510_id(105), 'role', 'authenticated'))) -> 'claims')::TEXT AS a510_student_claims \gset

SET request.jwt.claims TO :'a510_admin_claims';
SET ROLE authenticated;

SELECT platform.staff_role_command(
  pg_temp.a510_id(1), pg_temp.a510_id(401), 0, 'create',
  jsonb_build_object('label', 'A510 case-agreement writers',
    'description', 'Migration 510 synthetic role',
    'permissionKeys', jsonb_build_array('case.read.full', 'case.update.append', 'finance.read.summary')),
  'A510 create role', pg_temp.a510_id(411)
) AS a510_role_created \gset
SELECT pg_temp.a510_assert(
  :'a510_role_created'::JSONB = jsonb_build_object('status','applied','roleId',pg_temp.a510_id(401),'version',1),
  'role creation did not apply as expected');

SELECT platform.staff_role_impact(pg_temp.a510_id(1), pg_temp.a510_id(401), 1) ->> 'impactFingerprint'
  AS a510_role_impact_fingerprint \gset
SELECT platform.staff_role_publish(
  pg_temp.a510_id(1), pg_temp.a510_id(401), 1, :'a510_role_impact_fingerprint',
  'A510 publish role', pg_temp.a510_id(412)
) AS a510_role_published \gset
SELECT (:'a510_role_published'::JSONB ->> 'bundleId') AS a510_role_bundle_id \gset

SELECT platform.staff_role_assignments_save(
  pg_temp.a510_id(1), pg_temp.a510_id(304), 1,
  jsonb_build_array(jsonb_build_object('roleId', pg_temp.a510_id(401),
    'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
  jsonb_build_array(jsonb_build_object('roleId', pg_temp.a510_id(401), 'roleVersion', 2,
    'bundleId', :'a510_role_bundle_id'::UUID, 'bundleVersion', 1)),
  'A510 grant Curator', pg_temp.a510_id(413)
) AS a510_curator_grant \gset

RESET ROLE;
RESET request.jwt.claims;

SELECT pg_temp.a510_assert(
  (:'a510_curator_grant'::JSONB ->> 'status') = 'applied', 'Curator grant did not apply');

-- REBUILD: the grant above bumped the Curator membership's access_version;
-- the claims fetched at the top of this suite are now stale.
SELECT (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a510_id(104), 'claims', jsonb_build_object('sub', pg_temp.a510_id(104), 'role', 'authenticated')
)) -> 'claims')::TEXT AS a510_curator_claims \gset

-- Case k: lead 1000+k (the cost lives in its sale conditions), case 2000+k, curator = 304.
CREATE FUNCTION pg_temp.a510_case(k INTEGER, cost BIGINT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.clients (id, organization_id, display_name, normalized_name)
  VALUES (pg_temp.a510_id(3000 + k), pg_temp.a510_id(1), 'A510 Client ' || k,
    platform_private.normalize_person_name('A510 Client ' || k));
  INSERT INTO platform.leads (id, organization_id, client_id, current_owner_membership_id, stage_key, source_key)
  VALUES (pg_temp.a510_id(1000 + k), pg_temp.a510_id(1), pg_temp.a510_id(3000 + k), pg_temp.a510_id(302), 'new', 'website');
  IF cost IS NOT NULL THEN
    INSERT INTO platform_private.lead_sale_conditions (organization_id, lead_id, fields, revision, updated_by_membership_id)
    VALUES (pg_temp.a510_id(1), pg_temp.a510_id(1000 + k), platform_private.lead_sale_condition_fields(
      jsonb_build_object('service_cost_minor', cost::TEXT, 'service_cost_currency', 'EUR')), 1, pg_temp.a510_id(302));
  END IF;
  INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a510_id(4000 + k), pg_temp.a510_id(1), 'student_case', pg_temp.a510_id(2000 + k), 1);
  SET LOCAL session_replication_role = replica;
  INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, operational_stage, state, handoff_at, current_scope_id, current_scope_version,
    canonical_lead_id, canonical_client_id)
  VALUES (pg_temp.a510_id(2000 + k), pg_temp.a510_id(1), pg_temp.a510_id(302), pg_temp.a510_id(304),
    'synthetic:a510:' || k, 'A510 Case ' || k, 'intake_review', 'active', statement_timestamp(), pg_temp.a510_id(4000 + k), 1,
    pg_temp.a510_id(1000 + k), pg_temp.a510_id(3000 + k));
  SET LOCAL session_replication_role = origin;
END $$;
SELECT pg_temp.a510_case(1, 150000);

-- Rates of this organization and of another one: only this organization's come back.
INSERT INTO platform.organizations (id, name) VALUES (pg_temp.a510_id(9), 'Migration 510 other organization');
INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
SELECT pg_temp.a510_id(309), pg_temp.a510_id(9), pg_temp.a510_id(203), 'suspended', 'sales'::platform.business_role,
  (SELECT id FROM platform.role_bundle_versions b WHERE b.role = 'sales'::platform.business_role AND b.status = 'published'
   ORDER BY b.version DESC LIMIT 1), FALSE;
INSERT INTO platform_private.sales_fx_rates (organization_id, currency, kgs_per_unit, updated_by_membership_id) VALUES
  (pg_temp.a510_id(1), 'USD', 87.5, pg_temp.a510_id(301)),
  (pg_temp.a510_id(1), 'EUR', 100, pg_temp.a510_id(301)),
  (pg_temp.a510_id(9), 'USD', 11, pg_temp.a510_id(309));

SET request.jwt.claims TO :'a510_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a510_assert(
  (SELECT jsonb_agg(jsonb_build_object('c', r ->> 'currency', 'k', (r ->> 'kgs_per_unit')::NUMERIC) ORDER BY r ->> 'currency')
   FROM jsonb_array_elements(platform.staff_case_evo_rates_v1(pg_temp.a510_id(2001))) AS r)
  = '[{"c":"EUR","k":100},{"c":"USD","k":87.5}]'::JSONB, 'the curator of the case reads the rates of the organization');
SELECT pg_temp.a510_refused(format('SELECT platform.staff_sales_fx_rates_v1(%L::UUID)', pg_temp.a510_id(1)),
  '42501', 'sales_register_forbidden', 'the sales report rate stays closed to the curator');
SELECT pg_temp.a510_refused(format('SELECT platform.staff_case_evo_rates_v1(%L::UUID)', pg_temp.a510_id(2999)),
  '42501', NULL, 'an unknown case');
SELECT pg_temp.a510_refused('SELECT platform.staff_case_evo_rates_v1(NULL::UUID)', '22023', NULL, 'no case');

SET request.jwt.claims TO :'a510_admin_claims';
SELECT pg_temp.a510_assert(jsonb_array_length(platform.staff_case_evo_rates_v1(pg_temp.a510_id(2001))) = 2, 'the Admin reads the rates');

SET request.jwt.claims TO :'a510_sales_b_claims';
SELECT pg_temp.a510_refused(format('SELECT platform.staff_case_evo_rates_v1(%L::UUID)', pg_temp.a510_id(2001)),
  '42501', NULL, 'a colleague without this case');

SET request.jwt.claims TO :'a510_student_claims';
SELECT pg_temp.a510_refused(format('SELECT platform.staff_case_evo_rates_v1(%L::UUID)', pg_temp.a510_id(2001)),
  '42501', NULL, 'a student');
RESET ROLE;
RESET request.jwt.claims;

SELECT pg_temp.a510_assert(
  has_function_privilege('authenticated', 'platform.staff_case_evo_rates_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.staff_case_evo_rates_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.staff_case_evo_rates_v1(uuid)', 'EXECUTE'),
  'only a signed-in caller may execute the read');

SELECT 'A510_CASE_EVO_RATES_SUITE_PASSED' AS result;
ROLLBACK;
