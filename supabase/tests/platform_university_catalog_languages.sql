\set ON_ERROR_STOP on
-- Suite of «platform_university_catalog_languages»: the light staff catalogue read also says in which languages the programmes
-- are taught, and staff read the photos of the study countries (28.12.2026). Runs right after its migration on the real chain inside one rolled-back transaction. Proven: each
-- card lists how many programmes of which level are taught in which language, word for word from the latest published card; a
-- programme without a language is in no pair; the earlier keys and filters are untouched; a staff member without catalog.read,
-- another organization and anon are refused as before; the function keeps its posture and grants. Synthetic data only.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.ucl_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('49200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.ucl_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'UCL: %', message; END IF;
END
$$;
-- A staff read (the light catalogue read by default) as a signed-in person (n) or as anon (0): {ok: value} or {error}.
CREATE FUNCTION pg_temp.ucl_read(p_who INTEGER, p_args TEXT, p_function TEXT DEFAULT 'staff_university_catalog_rows_v1') RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_claims TEXT; v_state TEXT;
BEGIN
  v_claims := CASE WHEN p_who = 0 THEN '{"role":"anon"}' ELSE (platform_private.custom_access_token_hook(jsonb_build_object(
    'user_id', pg_temp.ucl_id(100 + p_who),
    'claims', jsonb_build_object('sub', pg_temp.ucl_id(100 + p_who), 'role', 'authenticated'))) -> 'claims')::TEXT END;
  BEGIN
    PERFORM set_config('request.jwt.claims', v_claims, TRUE);
    IF p_who = 0 THEN SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
    EXECUTE format('SELECT platform.%I(%s)', p_function, p_args) INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    RESET ROLE;
    RETURN jsonb_build_object('error', v_state);
  END;
END
$$;
CREATE FUNCTION pg_temp.ucl_program(p_id TEXT, p_level TEXT, p_language TEXT) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('id', p_id, 'title', 'UCL programme ' || p_id, 'level', p_level, 'duration', NULL, 'language', p_language,
    'summary', 'Synthetic public program', 'sourceUrl', 'https://university.example-ucl.edu/programs/' || p_id, 'intakes', '[]'::JSONB)
$$;
CREATE FUNCTION pg_temp.ucl_content(p_name TEXT, p_country TEXT, p_programs JSONB) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('name', p_name, 'country', p_country, 'city', NULL, 'overview', 'Synthetic overview',
    'websiteUrl', 'https://university.example-ucl.edu', 'sourceUrl', 'https://university.example-ucl.edu/admissions',
    'verifiedOn', '2026-12-01', 'notes', '', 'photoKey', NULL, 'programs', p_programs)
$$;

-- 1 — the Admin of A, 2 — staff of A without a single permission, 3 — the Admin of B.
CREATE TEMP TABLE ucl_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role);
INSERT INTO ucl_actors VALUES (1, 1, 'admin'), (2, 1, NULL), (3, 2, 'admin');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.ucl_id(1), 'UCL Fictional organization A'), (pg_temp.ucl_id(2), 'UCL Fictional organization B');
INSERT INTO auth.users(id, email, raw_user_meta_data) SELECT pg_temp.ucl_id(100 + n), 'ucl-' || n || '@example.invalid', '{}'::JSONB FROM ucl_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.ucl_id(200 + n), pg_temp.ucl_id(100 + n), 'UCL Actor ' || n, 'active', 1 FROM ucl_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.ucl_id(300 + a.n), pg_temp.ucl_id(a.org), pg_temp.ucl_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END, COALESCE(a.coarse = 'admin', FALSE)
  FROM ucl_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.ucl_id(400 + o), pg_temp.ucl_id(o), 'organization', pg_temp.ucl_id(o), 1 FROM generate_series(1, 2) o;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.ucl_id(a.org), pg_temp.ucl_id(300 + a.n), pg_temp.ucl_id(400 + a.org), 1, 1, TRUE, 'system', 'UCL synthetic scope', pg_temp.ucl_id(600 + a.n)
  FROM ucl_actors a WHERE a.coarse IS NOT NULL;

-- Replica mode skips triggers and the import-provenance key; every CHECK, the content check included, applies.
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE ucl_cards(n INTEGER, version INTEGER, content JSONB);
INSERT INTO ucl_cards VALUES
  -- An older version with another language must not leak into the answer.
  (1, 1, pg_temp.ucl_content('UCL Alpha University', 'CN', jsonb_build_array(pg_temp.ucl_program('old', 'bachelor', 'Немецкий')))),
  (1, 2, pg_temp.ucl_content('UCL Alpha University', 'CN', jsonb_build_array(
    pg_temp.ucl_program('cs', 'bachelor', 'Английский'), pg_temp.ucl_program('ee', 'bachelor', 'Английский'),
    pg_temp.ucl_program('law', 'bachelor', 'Китайский'), pg_temp.ucl_program('mba', 'master', 'Английский или китайский — по потоку'),
    pg_temp.ucl_program('art', 'master', NULL)))),
  (2, 1, pg_temp.ucl_content('UCL Beta Institute', 'MY', jsonb_build_array(pg_temp.ucl_program('fdn', 'foundation', NULL))));
INSERT INTO platform.catalog_institutions(id, organization_id, institution_kind, institution_name, country_code, city, source_registry_id,
  source_revision, import_batch_id, source_record_key, approved_by_membership_id)
  SELECT DISTINCT ON (c.n) pg_temp.ucl_id(700 + c.n), pg_temp.ucl_id(1), 'university', c.content ->> 'name', c.content ->> 'country', NULL,
    pg_temp.ucl_id(720), 'synthetic-ucl-rev', pg_temp.ucl_id(740), 'rec_' || md5('ucl-' || c.n), pg_temp.ucl_id(301) FROM ucl_cards c;
INSERT INTO platform_private.university_catalog_publications(id, organization_id, institution_id, base_version, version, content, source_registry_id,
  status, reason, created_by_membership_id, reviewed_by_membership_id, reviewed_at)
  SELECT pg_temp.ucl_id(5000 + c.n * 10 + c.version), pg_temp.ucl_id(1), pg_temp.ucl_id(700 + c.n), c.version - 1, c.version, c.content,
    pg_temp.ucl_id(720), 'published', 'UCL synthetic review', pg_temp.ucl_id(301), pg_temp.ucl_id(301), TIMESTAMPTZ '2026-12-10 08:00:00+00'
  FROM ucl_cards c;
SET LOCAL session_replication_role = origin;

SELECT pg_temp.ucl_read(1, quote_literal(pg_temp.ucl_id(1)) || '::UUID') -> 'ok' AS ucl_all \gset
SELECT pg_temp.ucl_assert((SELECT i -> 'languages' FROM jsonb_array_elements(:'ucl_all'::JSONB -> 'items') i WHERE i ->> 'id' = pg_temp.ucl_id(701)::TEXT)
    = '[{"level": "bachelor", "language": "Английский", "count": 2}, {"level": "bachelor", "language": "Китайский", "count": 1},
        {"level": "master", "language": "Английский или китайский — по потоку", "count": 1}]'::JSONB,
  'programmes by level and language of the latest version, word for word; no pair for a programme without a language');
SELECT pg_temp.ucl_assert((SELECT i -> 'languages' = '[]'::JSONB AND i -> 'levels' = '{"foundation": 1}'::JSONB
    FROM jsonb_array_elements(:'ucl_all'::JSONB -> 'items') i WHERE i ->> 'id' = pg_temp.ucl_id(702)::TEXT),
  'a card without a single stated language has an empty list and its programmes are still counted');
SELECT pg_temp.ucl_assert((SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(i) k)
      = ARRAY['content', 'deadlinePrograms', 'id', 'languages', 'levels', 'publishedAt', 'version'])
    FROM jsonb_array_elements(:'ucl_all'::JSONB -> 'items') i),
  'the row keeps every earlier key and gains exactly one');
SELECT pg_temp.ucl_assert(jsonb_array_length(pg_temp.ucl_read(1, format('%L::UUID, NULL, %L', pg_temp.ucl_id(1), 'MY')) -> 'ok' -> 'items') = 1
    AND jsonb_array_length(pg_temp.ucl_read(1, format('%L::UUID, NULL, NULL, %L', pg_temp.ucl_id(1), 'master')) -> 'ok' -> 'items') = 1
    AND pg_temp.ucl_read(1, format('%L::UUID, NULL, %L', pg_temp.ucl_id(1), 'cn')) ->> 'error' = '22023',
  'the country and level filters and their checks are as before');
SELECT pg_temp.ucl_assert(pg_temp.ucl_read(2, quote_literal(pg_temp.ucl_id(1)) || '::UUID') ->> 'error' = '42501'
    AND pg_temp.ucl_read(3, quote_literal(pg_temp.ucl_id(1)) || '::UUID') ->> 'error' = '42501'
    AND pg_temp.ucl_read(0, quote_literal(pg_temp.ucl_id(1)) || '::UUID') ->> 'error' = '42501',
  'staff without catalog.read, another organization and anon are refused');
SELECT pg_temp.ucl_assert(p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'),
  'the function keeps SECURITY DEFINER, STABLE, the empty search_path and its grants')
FROM pg_catalog.pg_proc p WHERE p.oid = 'platform.staff_university_catalog_rows_v1(uuid,text,text,text)'::REGPROCEDURE;

-- Photos of the study countries: the same bytes the portal reads, only countries that have one, in the product's order.
SELECT pg_temp.ucl_read(1, quote_literal(pg_temp.ucl_id(1)) || '::UUID', 'staff_catalog_country_photos_v1') -> 'ok' AS ucl_photos \gset
SELECT pg_temp.ucl_assert(:'ucl_photos'::JSONB = jsonb_build_object('organizationId', pg_temp.ucl_id(1), 'countries',
    (SELECT jsonb_agg(jsonb_build_object('code', s.country_code, 'photo', s.photo) ORDER BY s.sort_order)
      FROM platform.study_countries s WHERE s.photo IS NOT NULL))
    AND jsonb_array_length(:'ucl_photos'::JSONB -> 'countries') > 0,
  'every study country with a photo, its stored photo word for word, in the order of the product');
SELECT pg_temp.ucl_assert(pg_temp.ucl_read(2, quote_literal(pg_temp.ucl_id(1)) || '::UUID', 'staff_catalog_country_photos_v1') ->> 'error' = '42501'
    AND pg_temp.ucl_read(3, quote_literal(pg_temp.ucl_id(1)) || '::UUID', 'staff_catalog_country_photos_v1') ->> 'error' = '42501'
    AND pg_temp.ucl_read(0, quote_literal(pg_temp.ucl_id(1)) || '::UUID', 'staff_catalog_country_photos_v1') ->> 'error' = '42501'
    AND pg_temp.ucl_read(1, 'NULL::UUID', 'staff_catalog_country_photos_v1') ->> 'error' = '42501',
  'country photos: staff without catalog.read, another organization, anon and no organization are refused');
SELECT pg_temp.ucl_assert(p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE'),
  'country photos: SECURITY DEFINER, STABLE, the empty search_path, executable only by authenticated')
FROM pg_catalog.pg_proc p WHERE p.oid = 'platform.staff_catalog_country_photos_v1(uuid)'::REGPROCEDURE;

\echo UNIVERSITY_CATALOG_LANGUAGES_SUITE_PASSED

ROLLBACK;
