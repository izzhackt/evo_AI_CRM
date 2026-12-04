\set ON_ERROR_STOP on
-- Boundary suite for migration 394 «Курсы валют: источник необязателен». Runs on the real chain right after 394 inside
-- one transaction that is rolled back. Synthetic data only; no real organization, person or bank.
--
-- Proves:
--  1. staff_catalog_fx_rate_set_v1 saves a rate without a source name and without a source URL (both NULL), and a
--     KGS rate («1 USD = x KGS»); a repeated request_id returns the first receipt;
--  2. the strict writer stays strict: an empty or padded source name, an http:// source URL, USD and a future date are
--     refused with 22023 and write nothing; a direct INSERT with an empty source name is refused by the CHECK;
--  3. the student cost block names a rate without a source 'EVO' (shipped apps require a string) and still computes the
--     USD estimate from it; a rate with a source keeps its name;
--  4. grants did not move: authenticated and service_role execute the RPC, anon does not.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A394_FX_OPTIONAL_SOURCE_SUITE_START

CREATE FUNCTION pg_temp.a394_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('39400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a394_id(INTEGER) TO service_role;
CREATE FUNCTION pg_temp.a394_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A394: %', message; END IF;
END
$$;
-- A write and the read that checks it are separate statements: a statement does not see rows its own function call
-- wrote after the statement's snapshot was taken.
-- One RPC expression as service_role naming the organization's Admin. {"ok": result} or {"error": sqlstate}.
CREATE FUNCTION pg_temp.a394_call(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::TEXT, TRUE);
    SET LOCAL ROLE service_role;
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    RETURN jsonb_build_object('error', v_state);
  END;
END
$$;
-- staff_catalog_fx_rate_set_v1 for organization 1 by its Admin (membership 301).
CREATE FUNCTION pg_temp.a394_set(p_currency TEXT, p_as_of DATE, p_units NUMERIC, p_name TEXT, p_url TEXT, p_request INTEGER)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a394_call(format('platform.staff_catalog_fx_rate_set_v1(%L::UUID, %L, %L::DATE, %s, %L, %L, %L::UUID, %L::UUID)',
    pg_temp.a394_id(1), p_currency, p_as_of, p_units, p_name, p_url, pg_temp.a394_id(p_request), pg_temp.a394_id(301)))
$$;

-- One organization with one live system Admin (the 283 fixture shape).
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a394_id(1), 'A394 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a394_id(101), 'a394-admin@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a394_id(201), pg_temp.a394_id(101), 'A394 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.a394_id(301), pg_temp.a394_id(1), pg_temp.a394_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a394_id(401), pg_temp.a394_id(1), 'organization', pg_temp.a394_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a394_id(1), pg_temp.a394_id(301), pg_temp.a394_id(401), 1, 1, TRUE, 'system',
    'A394 synthetic organization scope', pg_temp.a394_id(601));

-- 1. A rate without a source name and URL; replay; a KGS rate.
SELECT pg_temp.a394_set('CNY', current_date - 2, 7.1, NULL, NULL, 1001) AS a394_first \gset
SELECT pg_temp.a394_assert(:'a394_first'::JSONB ? 'ok'
    AND (SELECT source_name IS NULL AND source_url IS NULL AND units_per_usd = 7.1 FROM platform.catalog_fx_rates
      WHERE organization_id = pg_temp.a394_id(1) AND currency = 'CNY'),
  'a rate without a source was not saved with NULL name and URL: ' || :'a394_first');
SELECT pg_temp.a394_set('CNY', current_date - 2, 7.1, NULL, NULL, 1001) AS a394_replay \gset
SELECT pg_temp.a394_assert(:'a394_replay'::JSONB = :'a394_first'::JSONB
    AND (SELECT count(*) FROM platform.catalog_fx_rates WHERE organization_id = pg_temp.a394_id(1)) = 1,
  'a repeated request_id did not return the first receipt');
SELECT pg_temp.a394_set('KGS', current_date, 87.45, 'A394 National Bank', NULL, 1002) AS a394_kgs \gset
SELECT pg_temp.a394_assert(:'a394_kgs'::JSONB ? 'ok'
    AND (SELECT source_name = 'A394 National Bank' FROM platform.catalog_fx_rates
      WHERE organization_id = pg_temp.a394_id(1) AND currency = 'KGS'),
  'a KGS rate with a source name was not saved: ' || :'a394_kgs');

-- 2. The writer stays strict.
SELECT pg_temp.a394_assert(
  pg_temp.a394_set('CNY', current_date, 7.2, '', NULL, 1010) ->> 'error' = '22023'
    AND pg_temp.a394_set('CNY', current_date, 7.2, ' A394 Bank', NULL, 1011) ->> 'error' = '22023'
    AND pg_temp.a394_set('CNY', current_date, 7.2, NULL, 'http://bank.example-a394.org/rates', 1012) ->> 'error' = '22023'
    AND pg_temp.a394_set('USD', current_date, 1, NULL, NULL, 1013) ->> 'error' = '22023'
    AND pg_temp.a394_set('CNY', current_date + 1, 7.2, NULL, NULL, 1014) ->> 'error' = '22023',
  'an empty or padded name, an http URL, USD or a future date was accepted');
SELECT pg_temp.a394_assert((SELECT count(*) FROM platform.catalog_fx_rates WHERE organization_id = pg_temp.a394_id(1)) = 2
    AND (SELECT count(*) FROM platform_private.catalog_geography_requests WHERE organization_id = pg_temp.a394_id(1)) = 2,
  'a refused rate wrote a row or a request record');
DO $$
BEGIN
  INSERT INTO platform.catalog_fx_rates(organization_id, currency, as_of, units_per_usd, source_name, set_by_membership_id, request_id)
    VALUES (pg_temp.a394_id(1), 'MYR', current_date, 4.2, '', pg_temp.a394_id(301), pg_temp.a394_id(1020));
  RAISE EXCEPTION 'A394: the CHECK accepted an empty source name';
EXCEPTION WHEN check_violation THEN NULL;
END
$$;

-- 3. The student cost block: a published CNY row priced with the rate that has no source.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.catalog_institutions(id, organization_id, institution_kind, institution_name, country_code, city,
  source_registry_id, source_revision, import_batch_id, source_record_key, approved_by_membership_id)
  VALUES (pg_temp.a394_id(701), pg_temp.a394_id(1), 'university', 'A394 Alpha China', 'CN', 'A394 city',
    pg_temp.a394_id(721), 'synthetic-a394-rev', pg_temp.a394_id(741), 'rec_' || repeat('a', 32), pg_temp.a394_id(301));
SET LOCAL session_replication_role = origin;
INSERT INTO platform.catalog_costs(id, organization_id, institution_id, study_level, teaching_language, cost_kind, period,
  amount_min_minor, currency, academic_year, source_kind, source_name, source_url, verified_on, status, published_at,
  published_by_membership_id, request_id, created_by_membership_id, updated_by_membership_id)
  VALUES (pg_temp.a394_id(801), pg_temp.a394_id(1), pg_temp.a394_id(701), 'bachelor', 'en', 'tuition', 'year',
    2500000, 'CNY', '2026/27', 'official', 'A394 University', 'https://university.example-a394.edu/fees', DATE '2026-10-16',
    'published', clock_timestamp(), pg_temp.a394_id(301), pg_temp.a394_id(1030), pg_temp.a394_id(301), pg_temp.a394_id(301));
SELECT platform_private.catalog_student_costs(pg_temp.a394_id(1), pg_temp.a394_id(701)) AS a394_costs \gset
SELECT pg_temp.a394_assert(:'a394_costs'::JSONB -> 'fxRates' = jsonb_build_array(jsonb_build_object('currency', 'CNY',
      'unitsPerUsd', 7.1, 'asOf', current_date - 2, 'sourceName', 'EVO'))
    AND (:'a394_costs'::JSONB #>> '{rows,0,usdApproxMin}')::INTEGER = 3520,
  'a rate without a source did not reach the student as EVO with its USD estimate: ' || :'a394_costs');
SELECT pg_temp.a394_set('CNY', current_date - 2, 7.1, 'A394 Central Bank', NULL, 1040) AS a394_named \gset
SELECT pg_temp.a394_assert(:'a394_named'::JSONB ? 'ok'
    AND platform_private.catalog_student_costs(pg_temp.a394_id(1), pg_temp.a394_id(701)) #>> '{fxRates,0,sourceName}' = 'A394 Central Bank',
  'a rate with a source lost its name for the student');

-- 4. Grants.
SELECT pg_temp.a394_assert(
  has_function_privilege('authenticated', 'platform.staff_catalog_fx_rate_set_v1(UUID, TEXT, DATE, NUMERIC, TEXT, TEXT, UUID, UUID)', 'EXECUTE')
    AND has_function_privilege('service_role', 'platform.staff_catalog_fx_rate_set_v1(UUID, TEXT, DATE, NUMERIC, TEXT, TEXT, UUID, UUID)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'platform.staff_catalog_fx_rate_set_v1(UUID, TEXT, DATE, NUMERIC, TEXT, TEXT, UUID, UUID)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'platform_private.catalog_student_costs(UUID, UUID)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'platform_private.catalog_student_costs(UUID, UUID)', 'EXECUTE'),
  'the RPC or the private cost helper changed its grants');

\echo A394_FX_OPTIONAL_SOURCE_SUITE_PASSED
ROLLBACK;
