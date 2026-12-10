\set ON_ERROR_STOP on
-- Boundary suite for migration 427 («Отчёт продаж»: одно правило месяца и курс EVO; владелец 11.12.2026).
-- Fixture as in platform_sales_report_withdrawal.sql (307), reduced: organization 1 with the system Admin (1), a
-- register reader (6, sales.register.read only, coarse role NULL), a Student (5); organization 2 with its Admin (20).
-- Proves:
--  1. read_sales_register_v5: working records of a month are the ones whose sale date is in the month (whatever the
--     report month), equal to staff_sales_count_v1 plus refusals; a record without a sale date is only in the 'undated'
--     slice (by report month); the archive goes by sale date, else by report month; the order is by sale date, newest
--     first; the slices 'other_sale_date' and 'filed_elsewhere' answer as before;
--  2. the rates: closed table; staff_sales_fx_rates_v1 for a register reader and the Admin, refused to the Student and
--     to another organization's Admin; staff_set_sales_fx_rate_v1 only for the Admin (target.manage), strict values,
--     upsert, one journal row per change without record data; organizations are isolated.
-- Isolated synthetic SQL fixtures only.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $smr_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$smr_auth_role$;

CREATE FUNCTION pg_temp.smr_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('427e0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.smr_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'SMR: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.smr_as(p_claims TEXT, p_role TEXT, p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE answer TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql; answer := 'ok';
  EXCEPTION WHEN OTHERS THEN answer := SQLSTATE || ':' || SQLERRM;
  END;
  RESET ROLE;
  RETURN answer;
END
$$;
CREATE FUNCTION pg_temp.smr_json(p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE answer JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  SET LOCAL ROLE authenticated;
  EXECUTE p_sql INTO answer;
  RESET ROLE;
  RETURN answer;
END
$$;
CREATE FUNCTION pg_temp.smr_grantees(p_fn REGPROCEDURE) RETURNS TEXT[] LANGUAGE SQL STABLE AS $$
  SELECT COALESCE(array_agg(DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::REGROLE::TEXT END), ARRAY[]::TEXT[])
  FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
  WHERE p.oid = p_fn AND a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner
$$;
CREATE FUNCTION pg_temp.smr_fields(p_name TEXT, p_signing DATE) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('applicant_name', p_name, 'phone', '', 'signing_date', p_signing, 'manager_label', 'SMR Manager',
    'status_raw', '', 'service_cost_minor', 100000, 'service_cost_currency', 'USD', 'paid_minor', 4375000,
    'paid_currency', 'KGS', 'needs_review', FALSE)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.smr_id(INTEGER) TO authenticated, anon, service_role;

SELECT 'SMR_SALES_MONTH_RATE_SUITE_START' AS smr_suite_marker;

-- ---------------------------------------------------------------------------
-- 0. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.smr_assert(p.proconfig = ARRAY['search_path=""'] AND p.prosecdef AND pg_temp.smr_grantees(x.fn) = x.grantees,
  x.fn::TEXT || ': definer, empty search_path, grantees ' || pg_temp.smr_grantees(x.fn)::TEXT)
FROM (VALUES
  ('platform.read_sales_register_v5(uuid,integer,integer,integer,uuid,boolean,text,text,boolean,text,text)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform.staff_sales_fx_rates_v1(uuid)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform.staff_set_sales_fx_rate_v1(uuid,text,numeric)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform_private.sales_fx_rates_payload(uuid)'::REGPROCEDURE, ARRAY[]::TEXT[])
) AS x(fn, grantees) JOIN pg_proc p ON p.oid = x.fn;
SELECT pg_temp.smr_assert((SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_class c WHERE c.oid = 'platform_private.sales_fx_rates'::REGCLASS)
  AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'platform_private' AND tablename = 'sales_fx_rates')
  AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(role_name)
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(privilege)
      WHERE has_table_privilege(r.role_name, 'platform_private.sales_fx_rates', p.privilege)),
  'sales_fx_rates: forced RLS, no policy, no client privilege');

-- ---------------------------------------------------------------------------
-- Fixture (as 307's suite).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE smr_actors(n INTEGER, coarse platform.business_role);
INSERT INTO smr_actors VALUES (1, 'admin'), (5, 'student'), (6, NULL);
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.smr_id(1), 'SMR Fictional organization'),
  (pg_temp.smr_id(2), 'SMR Second organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.smr_id(100 + n), 'smr-' || n || '@example.invalid', '{}'::JSONB FROM smr_actors;
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.smr_id(120), 'smr-org2@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.smr_id(200 + n), pg_temp.smr_id(100 + n), 'SMR Actor ' || n, 'active', 1 FROM smr_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.smr_id(220), pg_temp.smr_id(120), 'SMR Org2 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.smr_id(300 + n), pg_temp.smr_id(1), pg_temp.smr_id(200 + n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM smr_actors a;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.smr_id(320), pg_temp.smr_id(2), pg_temp.smr_id(220), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.smr_id(301), pg_temp.smr_id(320));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.smr_id(401), pg_temp.smr_id(1), 'organization', pg_temp.smr_id(1), 1),
  (pg_temp.smr_id(402), pg_temp.smr_id(2), 'organization', pg_temp.smr_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.smr_id(1), pg_temp.smr_id(301), pg_temp.smr_id(401), 1, 1, TRUE, 'system', 'SMR synthetic organization scope', pg_temp.smr_id(601)),
  (pg_temp.smr_id(2), pg_temp.smr_id(320), pg_temp.smr_id(402), 1, 1, TRUE, 'system', 'SMR synthetic organization scope', pg_temp.smr_id(602));

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.smr_id(101),
  'claims', jsonb_build_object('sub', pg_temp.smr_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS smr_admin_setup \gset
SET LOCAL request.jwt.claims TO :'smr_admin_setup';
SET LOCAL ROLE authenticated;
DO $smr_roles$
DECLARE published JSONB;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.smr_id(1), pg_temp.smr_id(1107), 0, 'create',
    jsonb_build_object('label', 'SMR Register reader', 'description', 'Migration 427 synthetic role',
      'permissionKeys', '["sales.register.read"]'::JSONB), 'SMR create role', pg_temp.smr_id(1171));
  published := platform.staff_role_publish(pg_temp.smr_id(1), pg_temp.smr_id(1107), 1,
    platform.staff_role_impact(pg_temp.smr_id(1), pg_temp.smr_id(1107), 1) ->> 'impactFingerprint',
    'SMR publish role', pg_temp.smr_id(1172));
  PERFORM platform.staff_role_assignments_save(pg_temp.smr_id(1), pg_temp.smr_id(306), 1,
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.smr_id(1107),
      'scope', jsonb_build_object('kind', 'organization', 'key', pg_temp.smr_id(1), 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.smr_id(1107), 'roleVersion', 2,
      'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
    'SMR grant roles', pg_temp.smr_id(2306));
END
$smr_roles$;
RESET ROLE;

CREATE TEMP TABLE smr_claims AS SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.smr_id(100 + n), 'claims', jsonb_build_object('sub', pg_temp.smr_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT AS claims
  FROM (SELECT n FROM smr_actors UNION ALL SELECT 20) AS a(n);
CREATE FUNCTION pg_temp.smr_user(p_n INTEGER, p_sql TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.smr_as((SELECT claims FROM smr_claims WHERE n = p_n), 'authenticated', p_sql)
$$;
CREATE FUNCTION pg_temp.smr_user_json(p_n INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.smr_json((SELECT claims FROM smr_claims WHERE n = p_n), p_sql)
$$;
CREATE FUNCTION pg_temp.smr_read(p_month INTEGER, p_slice TEXT DEFAULT NULL, p_archived BOOLEAN DEFAULT FALSE, p_org INTEGER DEFAULT 1)
RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT format('SELECT platform.read_sales_register_v5(%L::UUID, 2026, %s, 0, NULL, %L, NULL, NULL, NULL, NULL, %L)',
    pg_temp.smr_id(p_org), coalesce(p_month::TEXT, 'NULL'), p_archived, p_slice)
$$;
CREATE FUNCTION pg_temp.smr_names(p_read JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT coalesce(string_agg(r ->> 'applicant_name', ',' ORDER BY ord), '') FROM jsonb_array_elements(p_read -> 'rows') WITH ORDINALITY AS t(r, ord)
$$;

-- Records of organization 1. Report month / sale date:
--  A  Nov / 05.11   B  Nov / 28.10 (sold in October, filed in November)   C  Dec / 30.11 (sold in November, filed in December)
--  D  Nov / none    E  Nov / 20.11, refused (partial)                     F  Nov / 12.11, archived     G  Oct / none, archived
INSERT INTO platform_private.sales_register(id, organization_id, report_month, owner_membership_id, source_kind, fields, archived)
SELECT pg_temp.smr_id(6000 + k), pg_temp.smr_id(1), month::DATE, NULL, 'manual', pg_temp.smr_fields('SMR ' || name, signing::DATE), archived
FROM (VALUES (1, 'A', '2026-11-01', '2026-11-05', FALSE), (2, 'B', '2026-11-01', '2026-10-28', FALSE), (3, 'C', '2026-12-01', '2026-11-30', FALSE),
  (4, 'D', '2026-11-01', NULL, FALSE), (5, 'E', '2026-11-01', '2026-11-20', FALSE), (6, 'F', '2026-11-01', '2026-11-12', TRUE),
  (7, 'G', '2026-10-01', NULL, TRUE)) AS t(k, name, month, signing, archived);
UPDATE platform_private.sales_register SET withdrawal_kind = 'partial', withdrawn_at = now(), withdrawn_by_membership_id = pg_temp.smr_id(301)
  WHERE id = pg_temp.smr_id(6005);
INSERT INTO platform_private.sales_register(id, organization_id, report_month, owner_membership_id, source_kind, fields)
  VALUES (pg_temp.smr_id(6031), pg_temp.smr_id(2), '2026-11-01', NULL, 'manual', pg_temp.smr_fields('SMR Foreign', DATE '2026-11-10'));

-- ---------------------------------------------------------------------------
-- 1. One month rule.
-- ---------------------------------------------------------------------------
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(11))) = 'SMR C,SMR E,SMR A',
  'November: the records sold in November (C filed in December included, B sold in October and D without a date out), newest sale first; got '
    || pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(11))));
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(10))) = 'SMR B', 'October: B, sold in October and filed in November');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(12))) = '', 'December: nothing sold in December');
SELECT pg_temp.smr_assert((pg_temp.smr_user_json(1, pg_temp.smr_read(11)) ->> 'total_count')::INT
    = (pg_temp.smr_user_json(1, format($q$SELECT platform.staff_sales_count_v1(%L::UUID, DATE '2026-11-01', DATE '2026-11-30')$q$, pg_temp.smr_id(1))) ->> 'sales')::INT + 1,
  'the November list is the count «Продажи» plus the one refusal');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(11, 'undated'))) = 'SMR D', 'the undated slice of November: D, by report month');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(11, 'other_sale_date'))) = 'SMR B', 'the other-sale-date slice answers as before');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(11, 'filed_elsewhere'))) = 'SMR C', 'the filed-elsewhere slice answers as before');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(11, NULL, TRUE))) = 'SMR F', 'the November archive: F by sale date');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(10, NULL, TRUE))) = 'SMR G', 'the October archive: G without a date, by report month');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(1, pg_temp.smr_read(NULL))) = 'SMR C,SMR E,SMR A,SMR B', 'the year: every dated working record, newest sale first');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(6, pg_temp.smr_read(11))) = 'SMR C,SMR E,SMR A', 'the register reader sees the same month');
SELECT pg_temp.smr_assert(pg_temp.smr_names(pg_temp.smr_user_json(20, pg_temp.smr_read(11, NULL, FALSE, 2))) = 'SMR Foreign', 'organizations stay apart');

-- ---------------------------------------------------------------------------
-- 2. The EVO rate.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.smr_set(p_currency TEXT, p_rate TEXT, p_org INTEGER DEFAULT 1) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT format('SELECT platform.staff_set_sales_fx_rate_v1(%L::UUID, %L, %s::NUMERIC)', pg_temp.smr_id(p_org), p_currency, coalesce(p_rate, 'NULL'))
$$;
CREATE FUNCTION pg_temp.smr_rates(p_org INTEGER DEFAULT 1) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT format('SELECT platform.staff_sales_fx_rates_v1(%L::UUID)', pg_temp.smr_id(p_org))
$$;
SELECT pg_temp.smr_assert(pg_temp.smr_user_json(6, pg_temp.smr_rates()) = '[]'::JSONB, 'no rate yet: an empty list for the reader');
SELECT pg_temp.smr_assert(pg_temp.smr_user(n, pg_temp.smr_rates()) LIKE '42501:%', 'reading the rates is refused to actor ' || n) FROM (VALUES (5), (20)) AS t(n);
SELECT pg_temp.smr_assert(pg_temp.smr_user(n, pg_temp.smr_set('USD', '87.5')) LIKE '42501:%', 'setting a rate is refused to actor ' || n)
  FROM (VALUES (5), (6), (20)) AS t(n);
SELECT pg_temp.smr_assert(pg_temp.smr_user(1, pg_temp.smr_set(c, r)) LIKE '22023:sales_fx_rate_invalid%', 'refused: ' || c || ' ' || coalesce(r, 'NULL'))
  FROM (VALUES ('KGS', '1'), ('usd', '87.5'), ('USD', '0'), ('USD', '-1'), ('USD', '100000.5'), ('USD', '87.12345'), ('USD', NULL), ('RUB', '1')) AS t(c, r);
SELECT pg_temp.smr_assert((SELECT count(*) FROM platform_private.sales_fx_rates) = 0, 'a refused call writes nothing');
SELECT pg_temp.smr_assert(pg_temp.smr_user_json(1, pg_temp.smr_set('USD', '87.5')) -> 0 ->> 'kgs_per_unit' = '87.5000', 'the Admin sets USD 87.5');
SELECT pg_temp.smr_assert(pg_temp.smr_user_json(1, pg_temp.smr_set('EUR', '100')) -> 1 ->> 'currency' = 'USD', 'EUR added, USD kept, sorted by currency');
SELECT pg_temp.smr_assert(pg_temp.smr_user_json(1, pg_temp.smr_set('USD', '88.25')) -> 1 ->> 'kgs_per_unit' = '88.2500', 'a second USD replaces the first');
SELECT pg_temp.smr_assert((SELECT count(*) FROM platform_private.sales_fx_rates WHERE organization_id = pg_temp.smr_id(1)) = 2, 'one row per currency');
SELECT pg_temp.smr_assert(pg_temp.smr_user_json(6, pg_temp.smr_rates()) -> 0 ->> 'currency' = 'EUR'
    AND jsonb_array_length(pg_temp.smr_user_json(6, pg_temp.smr_rates())) = 2, 'the reader reads both rates');
SELECT pg_temp.smr_assert(pg_temp.smr_user_json(20, pg_temp.smr_rates(2)) = '[]'::JSONB, 'organization 2 has no rate');
SELECT pg_temp.smr_assert((SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.smr_id(1) AND action = 'sales.register.rate') = 3
    AND NOT EXISTS (SELECT 1 FROM platform.audit_events WHERE action = 'sales.register.rate' AND (after_state::TEXT LIKE '%SMR%' OR after_state ?| ARRAY['applicant_name', 'phone'])),
  'one journal row per change, the rate only');

SELECT 'SMR_SALES_MONTH_RATE_SUITE_PASSED' AS smr_suite_marker;
ROLLBACK;
