\set ON_ERROR_STOP on
-- Boundary suite for migration 399 «Польша возвращается в единый список стран» (решение владельца 04.12.2026). The runner
-- invokes it once, right after 399 on the real migration chain, matched by name so a renumbering keeps the hook, and insists on
-- the marker at the end. It proves, with synthetic data only, rolled back:
--  (a) the database list equals src/lib/study-countries.json (codes, order, website values, names, direction EUROPE for PL) and
--      is CN, MY, AE, TR, IT, CZ, PL; the legacy website values no longer hold Poland; study_countries has PL seventh;
--  (b) the student catalogue shows a published Polish university and still hides a published card of a country outside the
--      product (GB); staff still see GB; the Polish card is visible by id, in the country filter and as a favourite;
--  (c) the student's own country choice accepts PL (saved, read back, replayed) and refuses GB; free text «Польша», «Poland»,
--      «polska» is recognised as PL;
--  (d) the website receiver accepts «Poland» as a current value with the lead direction EU (Europe), still accepts the legacy
--      values, still refuses everything else without a write;
--  (e) a university application may name PL and may not name GB (CHECK), the application and preparation commands hold PL,
--      and the approval copy names the country «Польша»;
--  (f) the helpers keep their closed posture.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $a399_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a399_auth_role$;

CREATE FUNCTION pg_temp.a399_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('39900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a399_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A399: %', message; END IF;
END
$$;
-- One RPC expression as somebody: a user id (its real hook claims, role authenticated) or 'service_role'.
CREATE FUNCTION pg_temp.a399_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_who = 'service_role' THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::TEXT, TRUE);
      SET LOCAL ROLE service_role;
    ELSE
      PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
        'user_id', p_who::UUID, 'claims', jsonb_build_object('sub', p_who::UUID, 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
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
CREATE FUNCTION pg_temp.a399_receive(p_request INTEGER, p_country TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a399_call('service_role', format(
    'platform.receive_website_lead(%L::UUID, %L::UUID, %L::UUID, %L, %L, 19, %L, %L, TRUE, %L, NULL, NULL)',
    pg_temp.a399_id(1), pg_temp.a399_id(301), pg_temp.a399_id(p_request), 'A399 Fictional Applicant',
    '+9990000' || lpad(p_request::TEXT, 5, '0'), 'A399 City', p_country, lpad(to_hex(p_request), 64, '0')))
$$;
CREATE FUNCTION pg_temp.a399_content(p_name TEXT, p_country TEXT) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'name', p_name, 'country', p_country, 'city', NULL, 'overview', 'A399 synthetic overview',
    'websiteUrl', 'https://university.example-a399.edu', 'sourceUrl', 'https://university.example-a399.edu/admissions',
    'verifiedOn', '2026-12-04', 'notes', '', 'photoKey', NULL,
    'programs', jsonb_build_array(jsonb_build_object(
      'id', 'cs', 'title', 'Synthetic computer science', 'level', 'bachelor', 'duration', NULL, 'language', NULL,
      'summary', 'Synthetic public program', 'sourceUrl', 'https://university.example-a399.edu/programs/cs',
      'intakes', jsonb_build_array())))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a399_id(INTEGER), pg_temp.a399_assert(BOOLEAN, TEXT) TO authenticated, service_role;

SELECT 'A399_POLAND_COUNTRY_SUITE_START' AS a399_suite_marker;

-- Fixture: one organization; 301 system Admin (the website intake owner); 304 a Student (catalogue reader, no case).
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a399_id(1), 'A399 Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a399_id(2), pg_temp.a399_id(1), 'organization', pg_temp.a399_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.a399_id(100 + n), 'a399-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 4]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.a399_id(201), pg_temp.a399_id(101), 'A399 Admin', 'active', 1),
  (pg_temp.a399_id(204), pg_temp.a399_id(104), 'A399 Student', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a399_id(300 + a.n), pg_temp.a399_id(1), pg_temp.a399_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 'admin'), (4, 'student')) AS a(n, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a399_id(1), pg_temp.a399_id(300 + n), pg_temp.a399_id(2), 1, 1, TRUE, 'system',
    'A399 synthetic organization scope', pg_temp.a399_id(600 + n)
  FROM unnest(ARRAY[1, 4]) AS n;

-- Catalogue (the 282 convention: replica mode skips only the import-provenance FK; valid_university_content still checks every
-- payload): published cards of Poland, Czechia and Great Britain (outside the product list).
SET LOCAL session_replication_role = replica;
INSERT INTO platform.catalog_institutions(id, organization_id, institution_kind, institution_name, country_code, city,
  source_registry_id, source_revision, import_batch_id, source_record_key, approved_by_membership_id)
  SELECT pg_temp.a399_id(700 + u.n), pg_temp.a399_id(1), 'university', u.name, u.country, NULL,
    pg_temp.a399_id(720 + u.n), 'synthetic-a399-rev', pg_temp.a399_id(740 + u.n), 'rec_' || repeat(u.letter, 32), pg_temp.a399_id(301)
  FROM (VALUES (1, 'A399 Alpha Poland', 'PL', 'a'), (2, 'A399 Beta Czechia', 'CZ', 'b'), (3, 'A399 Gamma Britain', 'GB', 'c'))
    AS u(n, name, country, letter);
INSERT INTO platform_private.university_catalog_publications(id, organization_id, institution_id, base_version, version, content,
  source_registry_id, status, reason, created_by_membership_id, reviewed_by_membership_id, reviewed_at)
  SELECT pg_temp.a399_id(760 + u.n), pg_temp.a399_id(1), pg_temp.a399_id(700 + u.n), 0, 1, pg_temp.a399_content(u.name, u.country),
    pg_temp.a399_id(720 + u.n), 'published', 'A399 synthetic review', pg_temp.a399_id(301), pg_temp.a399_id(301),
    statement_timestamp() - interval '1 day'
  FROM (VALUES (1, 'A399 Alpha Poland', 'PL'), (2, 'A399 Beta Czechia', 'CZ'), (3, 'A399 Gamma Britain', 'GB')) AS u(n, name, country);
SET LOCAL session_replication_role = origin;

SELECT pg_temp.a399_id(101)::TEXT AS a399_admin, pg_temp.a399_id(104)::TEXT AS a399_student \gset

-- ---------------------------------------------------------------------------
-- (a) One source: the DB list equals src/lib/study-countries.json
-- ---------------------------------------------------------------------------
\set a399_json `cat /workspace/src/lib/study-countries.json`
-- Migration 452 (17.12.2026) added AT and DE to the file. This suite proves the list valid at 399 (seven countries), so it
-- compares against the file without them; the post-452 suite platform_austria_germany_countries.sql compares the whole file.
SELECT jsonb_set(:'a399_json'::JSONB, '{countries}', (SELECT jsonb_agg(c ORDER BY i)
  FROM jsonb_array_elements(:'a399_json'::JSONB -> 'countries') WITH ORDINALITY AS x(c, i) WHERE c ->> 'code' NOT IN ('AT', 'DE'))) AS a399_json \gset
SELECT pg_temp.a399_assert(
  platform_private.study_country_codes() = ARRAY(SELECT c ->> 'code' FROM jsonb_array_elements(:'a399_json'::JSONB -> 'countries') WITH ORDINALITY AS x(c, i) ORDER BY i)
    AND platform_private.study_country_codes() = ARRAY['CN', 'MY', 'AE', 'TR', 'IT', 'CZ', 'PL']::TEXT[],
  'platform_private.study_country_codes() is not the list of study-countries.json');
SELECT pg_temp.a399_assert(
  platform_private.website_enquiry_country_values() =
    ARRAY(SELECT c ->> 'website' FROM jsonb_array_elements(:'a399_json'::JSONB -> 'countries') WITH ORDINALITY AS x(c, i) ORDER BY i)
      || (:'a399_json'::JSONB #>> '{undecided,website}')
    AND (:'a399_json'::JSONB #>> '{undecided,code}') = 'undecided',
  'the website values are not the website values of study-countries.json');
SELECT pg_temp.a399_assert(
  NOT (platform_private.website_enquiry_legacy_country_values() && platform_private.website_enquiry_country_values())
    AND NOT ('Poland' = ANY (platform_private.website_enquiry_legacy_country_values()))
    AND cardinality(platform_private.website_enquiry_legacy_country_values()) = 7,
  'the legacy website values overlap the current ones or still hold Poland');
SELECT pg_temp.a399_assert(
  (SELECT array_agg(c ->> 'code' || '|' || (c ->> 'ru') || '|' || (c ->> 'ky') || '|' || (c ->> 'website') ORDER BY i)
     FROM jsonb_array_elements(:'a399_json'::JSONB -> 'countries') WITH ORDINALITY AS x(c, i))
  = (SELECT array_agg(s.country_code || '|' || s.name_ru || '|' || s.name_ky || '|' || s.name_en ORDER BY s.sort_order) FROM platform.study_countries s),
  'platform.study_countries differs from study-countries.json (codes, order, RU, KY, English names)');
SELECT pg_temp.a399_assert(
  (SELECT s.sort_order = 7 AND s.photo IS NULL AND s.ky_review = 'pending' FROM platform.study_countries s WHERE s.country_code = 'PL')
    AND (SELECT count(*) FROM jsonb_array_elements(:'a399_json'::JSONB -> 'countries') c WHERE c ->> 'code' = 'PL' AND c ->> 'direction' = 'EUROPE') = 1,
  'Poland is not the seventh country card, or not in the EUROPE direction of the file');

-- ---------------------------------------------------------------------------
-- (b) The student catalogue
-- ---------------------------------------------------------------------------
SELECT pg_temp.a399_call(:'a399_student', 'platform.student_university_catalog()') AS a399_all \gset
SELECT pg_temp.a399_assert(
  ARRAY(SELECT x ->> 'id' FROM jsonb_array_elements(:'a399_all'::JSONB #> '{ok,items}') x ORDER BY x #>> '{content,name}')
    = ARRAY[pg_temp.a399_id(701)::TEXT, pg_temp.a399_id(702)::TEXT],
  'the student catalogue is not exactly the Poland and Czechia cards: ' || :'a399_all');
SELECT pg_temp.a399_assert(
  jsonb_array_length(pg_temp.a399_call(:'a399_student', 'platform.student_university_catalog(p_country => ''PL'')') #> '{ok,items}') = 1
    AND pg_temp.a399_call(:'a399_student', 'platform.student_university_catalog(p_country => ''GB'')') = '{"ok":{"items":[],"nextOffset":null}}'::JSONB
    AND jsonb_array_length(pg_temp.a399_call(:'a399_student', format('platform.student_university_catalog_by_ids_v1(ARRAY[%L]::UUID[])', pg_temp.a399_id(701))) #> '{ok,items}') = 1
    AND pg_temp.a399_call(:'a399_student', format('platform.student_university_catalog_by_ids_v1(ARRAY[%L]::UUID[])', pg_temp.a399_id(703)))
      = '{"error":"42501","message":"Institution is unavailable"}'::JSONB,
  'the Polish card is not readable by the student, or the British card is');
SELECT pg_temp.a399_call(:'a399_student', format('platform.set_university_favorite_v1(%L::UUID, TRUE)', pg_temp.a399_id(701))) AS a399_fav_pl \gset
SELECT pg_temp.a399_call(:'a399_student', format('platform.set_university_favorite_v1(%L::UUID, TRUE)', pg_temp.a399_id(703))) AS a399_fav_gb \gset
SELECT pg_temp.a399_assert(
  :'a399_fav_pl'::JSONB = jsonb_build_object('ok', jsonb_build_object('institutionId', pg_temp.a399_id(701), 'favored', TRUE, 'favoritesCount', 1))
    AND :'a399_fav_gb'::JSONB = '{"error":"42501","message":"Institution is unavailable"}'::JSONB,
  'the Polish card cannot be favoured or the British card can: ' || :'a399_fav_pl' || ' ' || :'a399_fav_gb');
SELECT pg_temp.a399_assert(
  jsonb_array_length(pg_temp.a399_call(:'a399_admin', format('platform.staff_university_catalog(%L::UUID)', pg_temp.a399_id(1))) #> '{ok,items}') = 3,
  'the staff catalogue no longer sees every country');
-- The country cards read by the student include Poland.
SELECT pg_temp.a399_assert(
  (pg_temp.a399_call(:'a399_student', 'platform.student_university_index_v1(NULL)') #>> '{ok}') IS NOT NULL
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.a399_call(:'a399_student', 'platform.student_university_index_v1(NULL)') #> '{ok,countries}') c
      WHERE c ->> 'code' = 'PL' AND c -> 'photo' = 'null'::JSONB),
  'the student university index does not list Poland (without photo)');

-- ---------------------------------------------------------------------------
-- (c) The student's own country choice and free text
-- ---------------------------------------------------------------------------
SELECT pg_temp.a399_call(:'a399_student', format('platform.set_student_country_choice_v1(%L, %L::UUID)', 'PL', pg_temp.a399_id(811))) AS a399_choice \gset
SELECT pg_temp.a399_assert(:'a399_choice'::JSONB #>> '{ok,country}' = 'PL' AND :'a399_choice'::JSONB #>> '{ok,source}' = 'saved'
    AND pg_temp.a399_call(:'a399_student', 'platform.student_country_choice_v1()') = :'a399_choice'::JSONB
    AND pg_temp.a399_call(:'a399_student', format('platform.set_student_country_choice_v1(%L, %L::UUID)', 'PL', pg_temp.a399_id(811))) = :'a399_choice'::JSONB
    AND pg_temp.a399_call(:'a399_student', format('platform.set_student_country_choice_v1(%L, %L::UUID)', 'GB', pg_temp.a399_id(812)))
      #>> '{error}' = '22023',
  'the student cannot choose Poland, read it back or replay it, or can choose Great Britain: ' || :'a399_choice');
SELECT pg_temp.a399_assert(bool_and(platform_private.study_country_from_text(t.text) IS NOT DISTINCT FROM t.code),
  'free text of Poland is not recognised as PL (and the others as before)')
FROM (VALUES ('Польша', 'PL'), (' ПОЛЬША ', 'PL'), ('Poland', 'PL'), ('polska', 'PL'), ('Republic of Poland', 'PL'), ('pl', 'PL'),
  ('Чехия', 'CZ'), ('Italy', 'IT'), ('Germany', NULL), ('Europe', NULL), ('UNDECIDED', NULL)) AS t(text, code);

-- ---------------------------------------------------------------------------
-- (d) The website receiver
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a399_website(n INTEGER, country TEXT, direction TEXT);
INSERT INTO a399_website VALUES
  (801, 'Poland', 'EU'), (802, 'Czechia', 'EU'), (803, 'China', 'CN'), (804, 'Undecided', NULL),
  (811, 'Germany', 'EU'), (812, 'Europe', 'EU'), (813, 'Cyprus', 'EU'), (814, 'United Kingdom', 'EU');
CREATE TEMP TABLE a399_website_result AS
  SELECT w.n, w.country, pg_temp.a399_receive(w.n, w.country) AS result FROM a399_website w;
SELECT pg_temp.a399_assert(bool_and(r.result = jsonb_build_object('ok', jsonb_build_object('status', 'accepted', 'request_id', pg_temp.a399_id(r.n)))),
  'a value of the site was not accepted: ' || string_agg(r.country || '=' || r.result::TEXT, '; '))
FROM a399_website_result r;
SELECT pg_temp.a399_assert(count(*) = 8, 'an accepted value did not open its own lead with the expected direction')
FROM a399_website w
JOIN platform_private.website_lead_receipts rc ON rc.request_id = pg_temp.a399_id(w.n)
JOIN platform.leads l ON l.id = rc.lead_id
WHERE l.source_key = 'website' AND l.interest_direction IS NOT DISTINCT FROM w.direction AND rc.payload ->> 'country' = w.country;
CREATE TEMP TABLE a399_refused AS
  SELECT v.n, v.country, pg_temp.a399_receive(v.n, v.country) AS result
  FROM (VALUES (821, 'Mars'), (822, 'Spain'), (823, 'poland'), (824, 'Polska'), (825, ''), (826, 'Poland '), (827, NULL::TEXT)) AS v(n, country);
SELECT pg_temp.a399_assert(bool_and(r.result = '{"error":"22023","message":"website_intake_invalid"}'::JSONB),
  'a value outside the site list was not refused 22023: ' || string_agg(coalesce(r.country, 'NULL') || '=' || r.result::TEXT, '; '))
FROM a399_refused r;
SELECT pg_temp.a399_assert((SELECT count(*) FROM platform_private.website_lead_receipts WHERE organization_id = pg_temp.a399_id(1)) = 8,
  'a refused website value wrote a receipt');

-- ---------------------------------------------------------------------------
-- (e) Applications, preparations and the approval copy
-- ---------------------------------------------------------------------------
-- The CHECK itself, with the triggers and foreign keys of the fixture out of the way: PL passes, GB does not.
SET LOCAL session_replication_role = replica;
DO $a399_check$
DECLARE refused BOOLEAN := FALSE;
BEGIN
  INSERT INTO platform.university_applications(id, organization_id, student_case_id, institution_name, created_by_membership_id, country)
  VALUES (pg_temp.a399_id(901), pg_temp.a399_id(1), pg_temp.a399_id(902), 'A399 Polish university', pg_temp.a399_id(301), 'PL');
  BEGIN
    INSERT INTO platform.university_applications(id, organization_id, student_case_id, institution_name, created_by_membership_id, country)
    VALUES (pg_temp.a399_id(903), pg_temp.a399_id(1), pg_temp.a399_id(902), 'A399 British university', pg_temp.a399_id(301), 'GB');
  EXCEPTION WHEN check_violation THEN refused := TRUE;
  END;
  IF NOT refused THEN RAISE EXCEPTION 'A399: an application naming GB was accepted'; END IF;
END
$a399_check$;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a399_assert(count(*) = 5 AND bool_and(strpos(p.prosrc, '''PL''') > 0),
  'an application or preparation command no longer holds PL in the product country list')
FROM pg_proc p
WHERE p.oid IN (
  'private.platform_create_university_application(uuid,uuid,text,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'::regprocedure,
  'private.platform_create_catalog_university_application(uuid,uuid,uuid,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'::regprocedure,
  'private.platform_update_university_application_details(uuid,uuid,boolean,date,text,text,bigint,uuid)'::regprocedure,
  'platform_private.guard_catalog_preparation_insert()'::regprocedure,
  'platform_private.select_catalog_intake(uuid,uuid,uuid,text,uuid,bigint,uuid,boolean)'::regprocedure);
SELECT pg_temp.a399_assert(strpos(pg_get_constraintdef(c.oid), 'ARRAY[' || array_to_string(ARRAY(SELECT quote_literal(x) || '::text' FROM unnest(platform_private.study_country_codes()) x), ', ') || ']') > 0,
  'the university_applications country CHECK is not the product country list')
FROM pg_constraint c
WHERE c.conrelid = 'platform.university_applications'::regclass AND c.conname = 'university_applications_country_check';
SELECT pg_temp.a399_assert(strpos(p.prosrc, 'WHEN ''PL'' THEN ''Польша''') > 0
    AND (length(p.prosrc) - length(replace(p.prosrc, 'WHEN ''PL'' THEN ''Польша''', ''))) / length('WHEN ''PL'' THEN ''Польша''') = 2
    AND p.prosecdef AND p.proconfig = ARRAY['search_path=""'] AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'),
  'the approval copy does not name Poland in both approval branches, or its posture changed')
FROM pg_proc p WHERE p.oid = 'platform.decide_student_application_v1(uuid,bigint,text,text,uuid)'::regprocedure;
-- The direction of a Polish анкета is Europe (177, untouched).
SELECT pg_temp.a399_assert(platform_private.student_application_direction('PL') = 'EUROPE',
  'a Polish анкета does not land in the Europe direction: ' || coalesce(platform_private.student_application_direction('PL'), 'NULL'));

-- ---------------------------------------------------------------------------
-- (f) Posture
-- ---------------------------------------------------------------------------
SELECT pg_temp.a399_assert(bool_and(p.proconfig = ARRAY['search_path=""']
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')),
  'a country list helper is callable by a client role or lost its search_path')
FROM pg_proc p WHERE p.oid IN ('platform_private.study_country_codes()'::regprocedure,
  'platform_private.website_enquiry_country_values()'::regprocedure,
  'platform_private.website_enquiry_legacy_country_values()'::regprocedure,
  'platform_private.study_country_from_text(text)'::regprocedure);

SELECT 'A399_POLAND_COUNTRY_SUITE_PASSED' AS a399_suite_marker;

ROLLBACK;
