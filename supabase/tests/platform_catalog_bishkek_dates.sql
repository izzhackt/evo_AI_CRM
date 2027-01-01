\set ON_ERROR_STOP on
-- Boundary suite for migration 520 «Даты каталога вузов по Бишкеку» (проверка CRM 30.12.2026, №73). Runs on the real
-- chain right after 520 inside one transaction that is rolled back. Synthetic data only.
--
-- The time of day it runs at does not matter: the expected day is computed here as the Bishkek day, and the session
-- time zone is put far west (current_date is then behind Bishkek, as between 00:00 and 06:00 there) or far east
-- (current_date is then ahead of Bishkek).
--
-- Proves:
--  1. with current_date behind, today's Bishkek date is accepted for a rate, a cost check date, a city fact check date
--     and an import with an agency confirmation; a confirmation is stamped with that day and ageDays counts from it;
--  2. with current_date ahead, tomorrow's Bishkek date is refused by the same calls (22023) and writes nothing; a
--     confirmation is still stamped with the Bishkek day and ageDays still counts from it;
--  3. the UTC day still saves, so the released app (which sends the UTC day) keeps working;
--  4. owner, grants, SECURITY DEFINER and search_path of the six functions did not move.
BEGIN;

\echo A520_CATALOG_BISHKEK_DATES_SUITE_START

CREATE FUNCTION pg_temp.a520_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a520_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A520: %', message; END IF;
END
$$;
-- The Bishkek day, whatever the session time zone.
CREATE FUNCTION pg_temp.a520_today() RETURNS DATE LANGUAGE SQL VOLATILE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE
$$;
-- One RPC expression as the organization's Admin (live hook claims) or as service_role. {"ok": result} or
-- {"error": sqlstate, "message": text}.
CREATE FUNCTION pg_temp.a520_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_who = 'service_role' THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::TEXT, TRUE);
      SET LOCAL ROLE service_role;
    ELSE
      PERFORM set_config('request.jwt.claims', current_setting('a520.claims'), TRUE);
      SET LOCAL ROLE authenticated;
    END IF;
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
CREATE FUNCTION pg_temp.a520_rate(p_currency TEXT, p_as_of DATE, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a520_call('admin', format('platform.staff_catalog_fx_rate_set_v1(%L::UUID, %L, %L::DATE, 7.1, NULL, NULL, %L::UUID)',
    pg_temp.a520_id(1), p_currency, p_as_of, pg_temp.a520_id(p_request)))
$$;
-- A draft agency cost of the one university, checked on p_verified.
CREATE FUNCTION pg_temp.a520_cost(p_verified DATE, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a520_call('admin', format('platform.staff_catalog_cost_upsert_v1(%L::UUID, %L::JSONB, 0, %L::UUID)',
    pg_temp.a520_id(1),
    jsonb_build_object('id', NULL, 'institutionId', pg_temp.a520_id(701), 'programId', NULL, 'studyLevel', 'bachelor',
      'teachingLanguage', 'en', 'costKind', 'tuition', 'period', 'year', 'amountMinMinor', 100000, 'amountMaxMinor', NULL,
      'currency', 'CNY', 'academicYear', '2026/27', 'noteRu', NULL, 'noteKy', NULL, 'sourceKind', 'agency',
      'sourceName', 'A520 Agency', 'sourceUrl', 'https://agency.example-a520.org/fees', 'verifiedOn', p_verified),
    pg_temp.a520_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a520_city(p_key TEXT, p_verified DATE, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a520_call('admin', format('platform.staff_catalog_city_upsert_v1(%L::UUID, %L::JSONB, 0, %L::UUID)',
    pg_temp.a520_id(1),
    jsonb_build_object('key', p_key, 'country', 'CN', 'nameRu', 'Город ' || p_key, 'nameKy', 'Шаар ' || p_key,
      'nameEn', 'A520 ' || p_key, 'lat', NULL, 'lng', NULL, 'photo', NULL, 'summaryRu', NULL, 'summaryKy', NULL,
      'factRu', 'Синтетический факт.', 'factKy', 'Синтетикалык факт.', 'factSourceUrl', 'https://en.wikipedia.org/wiki/A520',
      'factVerifiedOn', p_verified, 'kyReview', 'pending'),
    pg_temp.a520_id(p_request)))
$$;
-- One agency row with a confirmation, by the service role naming the Admin (the import script's path).
CREATE FUNCTION pg_temp.a520_import(p_key TEXT, p_verified DATE, p_confirmed DATE, p_request INTEGER)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a520_call('service_role', format('platform.staff_catalog_cost_import_v1(%L::UUID, %L::JSONB, %L::UUID, %L::UUID)',
    pg_temp.a520_id(1),
    jsonb_build_array(jsonb_build_object('importKey', p_key, 'institutionId', pg_temp.a520_id(701), 'costKind', 'tuition',
      'period', 'year', 'amountMinMinor', 100000, 'currency', 'CNY', 'sourceKind', 'agency', 'sourceName', 'A520 Agency',
      'sourceUrl', 'https://agency.example-a520.org/fees', 'verifiedOn', p_verified,
      'confirmation', jsonb_build_object('confirmedOn', p_confirmed, 'reason', 'A520 synthetic confirmation'))),
    pg_temp.a520_id(p_request), pg_temp.a520_id(301)))
$$;
CREATE FUNCTION pg_temp.a520_confirm(p_cost UUID, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a520_call('admin', format('platform.staff_catalog_cost_confirm_v1(%L::UUID, %L::UUID, 1, %L, %L::UUID)',
    pg_temp.a520_id(1), p_cost, 'A520 synthetic confirmation', pg_temp.a520_id(p_request)))
$$;
-- ageDays of the CNY rate of a date, as the staff read serves it.
CREATE FUNCTION pg_temp.a520_age(p_as_of DATE) RETURNS INTEGER LANGUAGE SQL AS $$
  SELECT (rate ->> 'ageDays')::INTEGER
  FROM jsonb_array_elements(pg_temp.a520_call('admin',
    format('platform.staff_catalog_geography_v1(%L::UUID)', pg_temp.a520_id(1))) #> '{ok,fxRates}') AS rate
  WHERE rate ->> 'currency' = 'CNY' AND (rate ->> 'asOf')::DATE = p_as_of
$$;

-- One organization with one live system Admin and one university.
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a520_id(1), 'A520 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a520_id(101), 'a520-admin@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a520_id(201), pg_temp.a520_id(101), 'A520 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.a520_id(301), pg_temp.a520_id(1), pg_temp.a520_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a520_id(401), pg_temp.a520_id(1), 'organization', pg_temp.a520_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a520_id(1), pg_temp.a520_id(301), pg_temp.a520_id(401), 1, 1, TRUE, 'system',
    'A520 synthetic organization scope', pg_temp.a520_id(601));
SET LOCAL session_replication_role = replica;
INSERT INTO platform.catalog_institutions(id, organization_id, institution_kind, institution_name, country_code, city,
  source_registry_id, source_revision, import_batch_id, source_record_key, approved_by_membership_id)
  VALUES (pg_temp.a520_id(701), pg_temp.a520_id(1), 'university', 'A520 Alpha China', 'CN', 'A520 city',
    pg_temp.a520_id(721), 'synthetic-a520-rev', pg_temp.a520_id(741), 'rec_' || repeat('a', 32), pg_temp.a520_id(301));
SET LOCAL session_replication_role = origin;
SELECT set_config('a520.claims', (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a520_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a520_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE) AS a520_claimed \gset

-- 1. current_date behind Bishkek (the night there): today in Bishkek saves.
SET LOCAL TIME ZONE '<-30>30';
SELECT pg_temp.a520_assert(current_date < pg_temp.a520_today(), 'the session day is not behind Bishkek');
SELECT pg_temp.a520_rate('CNY', pg_temp.a520_today(), 1001) AS a520_rate \gset
SELECT pg_temp.a520_rate('CNY', pg_temp.a520_today() - 2, 1002) AS a520_older_rate \gset
SELECT pg_temp.a520_cost(pg_temp.a520_today(), 1003) AS a520_cost \gset
SELECT pg_temp.a520_city('a520-today', pg_temp.a520_today(), 1004) AS a520_city \gset
SELECT pg_temp.a520_import('a520:today', pg_temp.a520_today(), pg_temp.a520_today(), 1005) AS a520_import \gset
SELECT pg_temp.a520_assert(v.result::JSONB ? 'ok', v.label || ' refused today in Bishkek: ' || v.result)
FROM (VALUES ('rate', :'a520_rate'), ('older rate', :'a520_older_rate'), ('cost', :'a520_cost'), ('city', :'a520_city'),
  ('import', :'a520_import')) AS v(label, result);
SELECT pg_temp.a520_confirm((:'a520_cost'::JSONB #>> '{ok,costId}')::UUID, 1006) AS a520_confirmed \gset
SELECT pg_temp.a520_assert((:'a520_confirmed'::JSONB #>> '{ok,confirmedOn}')::DATE = pg_temp.a520_today(),
  'a confirmation was not dated today in Bishkek: ' || :'a520_confirmed');
SELECT pg_temp.a520_assert((SELECT confirmed_on = pg_temp.a520_today() AND verified_on = pg_temp.a520_today()
  FROM platform.catalog_costs WHERE organization_id = pg_temp.a520_id(1) AND import_key = 'a520:today'),
  'the imported row did not keep today in Bishkek');
SELECT pg_temp.a520_assert(pg_temp.a520_age(pg_temp.a520_today()) = 0 AND pg_temp.a520_age(pg_temp.a520_today() - 2) = 2,
  'ageDays did not count from today in Bishkek (behind)');

-- 2. current_date ahead of Bishkek: tomorrow in Bishkek is still refused and writes nothing.
SET LOCAL TIME ZONE '<+30>-30';
SELECT pg_temp.a520_assert(current_date > pg_temp.a520_today(), 'the session day is not ahead of Bishkek');
SELECT concat_ws('/', (SELECT count(*) FROM platform.catalog_fx_rates WHERE organization_id = pg_temp.a520_id(1)),
  (SELECT count(*) FROM platform.catalog_costs WHERE organization_id = pg_temp.a520_id(1)),
  (SELECT count(*) FROM platform.catalog_cities WHERE organization_id = pg_temp.a520_id(1))) AS a520_before \gset
SELECT pg_temp.a520_assert(v.result ->> 'error' = '22023', v.label || ' accepted tomorrow in Bishkek: ' || v.result::TEXT)
FROM (VALUES
  ('rate', pg_temp.a520_rate('CNY', pg_temp.a520_today() + 1, 1101)),
  ('cost', pg_temp.a520_cost(pg_temp.a520_today() + 1, 1102)),
  ('city', pg_temp.a520_city('a520-tomorrow', pg_temp.a520_today() + 1, 1103)),
  ('import check date', pg_temp.a520_import('a520:late-check', pg_temp.a520_today() + 1, pg_temp.a520_today(), 1104)),
  ('import confirmation', pg_temp.a520_import('a520:late-confirm', pg_temp.a520_today(), pg_temp.a520_today() + 1, 1105))
) AS v(label, result);
SELECT pg_temp.a520_assert(:'a520_before' = concat_ws('/',
  (SELECT count(*) FROM platform.catalog_fx_rates WHERE organization_id = pg_temp.a520_id(1)),
  (SELECT count(*) FROM platform.catalog_costs WHERE organization_id = pg_temp.a520_id(1)),
  (SELECT count(*) FROM platform.catalog_cities WHERE organization_id = pg_temp.a520_id(1))), 'a refused call wrote a row');
SELECT pg_temp.a520_cost(pg_temp.a520_today(), 1106) AS a520_second \gset
SELECT pg_temp.a520_confirm((:'a520_second'::JSONB #>> '{ok,costId}')::UUID, 1107) AS a520_second_confirmed \gset
SELECT pg_temp.a520_assert((:'a520_second_confirmed'::JSONB #>> '{ok,confirmedOn}')::DATE = pg_temp.a520_today(),
  'a confirmation was not dated today in Bishkek (ahead): ' || :'a520_second_confirmed');
SELECT pg_temp.a520_assert(pg_temp.a520_age(pg_temp.a520_today()) = 0, 'ageDays did not count from today in Bishkek (ahead)');

-- 3. The released app sends the UTC day (never later than the Bishkek day): it still saves.
SET LOCAL TIME ZONE 'UTC';
SELECT pg_temp.a520_assert(v.result ? 'ok', v.label || ' refused the UTC day: ' || v.result::TEXT)
FROM (VALUES
  ('rate', pg_temp.a520_rate('MYR', current_date, 1201)),
  ('cost', pg_temp.a520_cost(current_date, 1202)),
  ('city', pg_temp.a520_city('a520-utc', current_date, 1203)),
  ('import', pg_temp.a520_import('a520:utc', current_date, current_date, 1204))
) AS v(label, result);

-- 4. Posture.
SELECT pg_temp.a520_assert(count(*) = 6 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']
    AND pg_catalog.pg_get_userbyid(p.proowner) = 'postgres'
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = v.staff
    AND has_function_privilege('service_role', p.oid, 'EXECUTE') = v.service
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')), 'owner, grants or posture of a rewritten function moved')
FROM (VALUES
  ('platform_private.catalog_cost_input(uuid,uuid,jsonb)', FALSE, FALSE),
  ('platform.staff_catalog_city_upsert_v1(uuid,jsonb,bigint,uuid)', TRUE, FALSE),
  ('platform.staff_catalog_cost_confirm_v1(uuid,uuid,bigint,text,uuid)', TRUE, FALSE),
  ('platform.staff_catalog_cost_import_v1(uuid,jsonb,uuid,uuid)', TRUE, TRUE),
  ('platform.staff_catalog_fx_rate_set_v1(uuid,text,date,numeric,text,text,uuid,uuid)', TRUE, TRUE),
  ('platform_private.catalog_geography_staff_json(uuid,uuid)', FALSE, FALSE)
) AS v(signature, staff, service)
JOIN pg_catalog.pg_proc AS p ON p.oid = to_regprocedure(v.signature);

\echo A520_CATALOG_BISHKEK_DATES_SUITE_PASSED
ROLLBACK;
