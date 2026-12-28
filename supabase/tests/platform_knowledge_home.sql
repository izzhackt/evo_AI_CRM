\set ON_ERROR_STOP on
-- Boundary suite for migration 493: the main screen of the knowledge library as folders (look chosen on 28.12.2026).
-- Runs on the real chain inside one transaction that is rolled back, with its own synthetic organizations, people and materials.
-- No provider, no storage, no real person.
--
-- Proves:
--  1. posture: one read, SECURITY DEFINER with an empty search_path, for signed-in staff only;
--  2. a material counts in its folder and in every folder above it; an empty folder is not in the answer; a folder is not a material;
--  3. «Неразобранное» and «На уточнении» of an area equal the lists `kb_query_v1` opens;
--  4. the trash and the archive are not counted and not recent, and come back with their undo command;
--  5. the six materials changed last, newest first, without folders, secrets, page text and sources;
--  6. only the administrator of the organization reads it; other organizations never leak in; an empty library is an empty answer.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A493_KNOWLEDGE_HOME_SUITE_START

DO $a493_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a493_auth_role$;

CREATE FUNCTION pg_temp.a493_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('49300000-0000-4000-a000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a493_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A493: %', message; END IF;
END
$$;
-- The JSONB result of a statement run as a role with the given JWT claims, or {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.a493_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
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
CREATE TEMP TABLE a493_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.a493_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a493_call('authenticated', (SELECT claims FROM a493_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a493_home(p_actor INTEGER DEFAULT 1, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a493_staff(p_actor, format('SELECT platform.kb_home_v1(%L)', pg_temp.a493_id(p_org)))
$$;
-- How many rows the list of a state holds: the number the link must show.
CREATE FUNCTION pg_temp.a493_state(p_mode TEXT, p_area TEXT) RETURNS INTEGER LANGUAGE SQL AS $$
  SELECT jsonb_array_length(pg_temp.a493_staff(1, format('SELECT platform.kb_query_v1(%L, %L::jsonb)', pg_temp.a493_id(1),
    jsonb_build_object('mode', p_mode, 'area', p_area, 'limit', 200))) -> 'items')
$$;
CREATE FUNCTION pg_temp.a493_command(p_op TEXT, p_node INTEGER, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a493_staff(1, format('SELECT platform.kb_command_v1(%L, %L, %L::jsonb)', pg_temp.a493_id(1), pg_temp.a493_id(p_request),
    jsonb_build_object('op', p_op, 'id', pg_temp.a493_id(p_node), 'expectedVersion', (SELECT version FROM platform_private.kb_nodes WHERE id = pg_temp.a493_id(p_node)))))
$$;
CREATE FUNCTION pg_temp.a493_folder(p_home JSONB, p_node INTEGER) RETURNS INTEGER LANGUAGE SQL IMMUTABLE AS $$
  SELECT (p_home -> 'folders' ->> pg_temp.a493_id(p_node)::TEXT)::INTEGER
$$;
CREATE FUNCTION pg_temp.a493_recent(p_home JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT COALESCE((SELECT string_agg(e.item ->> 'title', ' | ' ORDER BY e.place) FROM jsonb_array_elements(p_home -> 'recent') WITH ORDINALITY e(item, place)), '')
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 administrator, 2 staff member. Organization 2: 3 administrator. Organization 3 has no materials: 4.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a493_id(1), 'A493 Fictional organization', 'active'),
  (pg_temp.a493_id(2), 'A493 Other fictional organization', 'active'),
  (pg_temp.a493_id(3), 'A493 Empty fictional organization', 'active');
CREATE TEMP TABLE a493_actors(n INTEGER PRIMARY KEY, org INTEGER, admin BOOLEAN);
INSERT INTO a493_actors VALUES (1, 1, TRUE), (2, 1, FALSE), (3, 2, TRUE), (4, 3, TRUE);
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a493_id(100 + n), 'a493-' || n || '@example.invalid', '{}'::JSONB FROM a493_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a493_id(200 + n), pg_temp.a493_id(100 + n), 'A493 Actor ' || n, 'active', 1 FROM a493_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a493_id(300 + a.n), pg_temp.a493_id(a.org), pg_temp.a493_id(200 + a.n), 'active',
    CASE WHEN a.admin THEN 'admin'::platform.business_role END,
    CASE WHEN a.admin THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a493_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.a493_id(301), pg_temp.a493_id(303), pg_temp.a493_id(304));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a493_id(400 + n), pg_temp.a493_id(n), 'organization', pg_temp.a493_id(n), 1 FROM generate_series(1, 3) n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a493_id(a.org), pg_temp.a493_id(300 + a.n), pg_temp.a493_id(400 + a.org), 1, 1, TRUE, 'system', 'A493 synthetic scope', pg_temp.a493_id(600 + a.n)
  FROM a493_actors a WHERE a.admin;
INSERT INTO a493_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a493_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a493_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM a493_actors a;

-- Folders 10 → 11 → 12 and the empty 13; pages by day of change, the newest last.
CREATE FUNCTION pg_temp.a493_node(p_n INTEGER, p_area TEXT, p_parent INTEGER, p_kind TEXT, p_title TEXT, p_day INTEGER,
  p_question TEXT DEFAULT '', p_source JSONB DEFAULT '{}', p_org INTEGER DEFAULT 1) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, review_question, source, created_at, updated_at, updated_by)
  VALUES (pg_temp.a493_id(p_n), pg_temp.a493_id(p_org), p_area, CASE WHEN p_parent IS NOT NULL THEN pg_temp.a493_id(p_parent) END, p_kind, p_title,
    CASE WHEN p_kind = 'page' THEN 'A493 synthetic text' ELSE '' END, p_question, p_source, TIMESTAMPTZ '2026-02-01 00:00:00+00',
    TIMESTAMPTZ '2026-02-01 00:00:00+00' + p_day * INTERVAL '1 day', pg_temp.a493_id(CASE p_org WHEN 1 THEN 301 ELSE 303 END))
$$;
SELECT pg_temp.a493_node(10, 'internal', NULL, 'folder', 'A493 Countries', 60);
SELECT pg_temp.a493_node(11, 'internal', 10, 'folder', 'A493 First country', 60);
SELECT pg_temp.a493_node(12, 'internal', 11, 'folder', 'A493 First city', 60);
SELECT pg_temp.a493_node(13, 'internal', NULL, 'folder', 'A493 Empty', 60);
SELECT pg_temp.a493_node(20, 'internal', 10, 'page', 'page 20', 1);
SELECT pg_temp.a493_node(21, 'internal', 11, 'page', 'page 21', 2, 'A493 which year?');
SELECT pg_temp.a493_node(22, 'internal', 12, 'page', 'page 22', 3);
SELECT pg_temp.a493_node(23, 'internal', 12, 'page', 'page 23', 4, '', '{"classification":"unapproved_candidate"}');
SELECT pg_temp.a493_node(24, 'internal', NULL, 'page', 'page 24', 5);
SELECT pg_temp.a493_node(30, 'clients', NULL, 'folder', 'A493 Client questions', 60);
SELECT pg_temp.a493_node(31, 'clients', 30, 'page', 'page 31', 6);
SELECT pg_temp.a493_node(32, 'raw', NULL, 'page', 'page 32', 7);
SELECT pg_temp.a493_node(40, 'secrets', NULL, 'secret', 'A493 synthetic access', 90);
SELECT pg_temp.a493_node(50, 'internal', NULL, 'folder', 'A493 Other countries', 60, '', '{}', 2);
SELECT pg_temp.a493_node(51, 'internal', 50, 'page', 'page 51', 99, 'A493 other question', '{}', 2);

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a493_assert((SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig @> ARRAY['search_path=""'] FROM pg_proc p
  WHERE p.oid = 'platform.kb_home_v1(uuid)'::regprocedure), 'the read is not a stable definer function with an empty search_path');
SELECT pg_temp.a493_assert((SELECT bool_and(has_function_privilege(r.name, 'platform.kb_home_v1(uuid)', 'EXECUTE') = (r.name = 'authenticated'))
  FROM (VALUES ('anon'), ('authenticated'), ('service_role')) r(name)), 'the read is open to more than signed-in staff');

-- ---------------------------------------------------------------------------
-- 2–3. Numbers.
-- ---------------------------------------------------------------------------
DO $a493_numbers$
DECLARE home JSONB := pg_temp.a493_home(); area TEXT;
BEGIN
  PERFORM pg_temp.a493_assert(pg_temp.a493_folder(home, 10) = 4 AND pg_temp.a493_folder(home, 11) = 3 AND pg_temp.a493_folder(home, 12) = 2,
    'nested materials are not counted in every folder above: ' || (home -> 'folders')::TEXT);
  PERFORM pg_temp.a493_assert(pg_temp.a493_folder(home, 13) IS NULL, 'an empty folder has a number');
  PERFORM pg_temp.a493_assert((SELECT count(*) = 4 FROM jsonb_object_keys(home -> 'folders')), 'a folder of another organization is in the answer');
  PERFORM pg_temp.a493_assert((home #>> '{areas,internal,materials}')::INTEGER = 5 AND (home #>> '{areas,secrets,materials}')::INTEGER = 1,
    'areas count something else than materials: ' || (home -> 'areas')::TEXT);
  PERFORM pg_temp.a493_assert((home #>> '{areas,internal,inbox}')::INTEGER = 2 AND (home #>> '{areas,internal,review}')::INTEGER = 1, 'the states of the internal area are wrong');
  FOREACH area IN ARRAY ARRAY['internal', 'clients', 'raw', 'secrets'] LOOP
    PERFORM pg_temp.a493_assert((home #>> ARRAY['areas', area, 'inbox'])::INTEGER = pg_temp.a493_state('inbox', area)
      AND (home #>> ARRAY['areas', area, 'review'])::INTEGER = pg_temp.a493_state('review', area), 'a number differs from the list it opens: ' || area);
  END LOOP;
END
$a493_numbers$;

-- ---------------------------------------------------------------------------
-- 5. Recent: six, newest first, no folders and no secrets, no text and no source.
-- ---------------------------------------------------------------------------
DO $a493_recent$
DECLARE home JSONB := pg_temp.a493_home();
BEGIN
  PERFORM pg_temp.a493_assert(pg_temp.a493_recent(home) = 'page 32 | page 31 | page 24 | page 23 | page 22 | page 21', 'wrong order: ' || pg_temp.a493_recent(home));
  PERFORM pg_temp.a493_assert((SELECT bool_and(NOT (e ? 'body') AND NOT (e ? 'source') AND e ->> 'organization_id' = pg_temp.a493_id(1)::TEXT)
    FROM jsonb_array_elements(home -> 'recent') e), 'a recent row carries page text, a source or another organization');
  PERFORM pg_temp.a493_assert(home::TEXT NOT LIKE '%A493 synthetic access%', 'the title of a secret leaked');
END
$a493_recent$;

-- ---------------------------------------------------------------------------
-- 4. The trash and the archive.
-- ---------------------------------------------------------------------------
DO $a493_states$
DECLARE home JSONB; op TEXT; back TEXT; request INTEGER := 700;
BEGIN
  FOR op, back IN SELECT * FROM (VALUES ('trash', 'restore'), ('archive', 'unarchive')) x(op, back) LOOP
    PERFORM pg_temp.a493_assert(NOT pg_temp.a493_command(op, 11, request) ? 'error', op || ' failed');
    home := pg_temp.a493_home();
    PERFORM pg_temp.a493_assert(pg_temp.a493_folder(home, 10) = 1 AND pg_temp.a493_folder(home, 11) IS NULL AND (home #>> '{areas,internal,materials}')::INTEGER = 2,
      op || ' is still counted: ' || home::TEXT);
    PERFORM pg_temp.a493_assert(pg_temp.a493_recent(home) = 'page 32 | page 31 | page 24 | page 20', op || ' is still recent: ' || pg_temp.a493_recent(home));
    PERFORM pg_temp.a493_assert(NOT pg_temp.a493_command(back, 11, request + 1) ? 'error', back || ' failed');
    PERFORM pg_temp.a493_assert(pg_temp.a493_folder(pg_temp.a493_home(), 10) = 4, back || ' did not bring the numbers back');
    request := request + 2;
  END LOOP;
END
$a493_states$;

-- ---------------------------------------------------------------------------
-- 6. Who reads.
-- ---------------------------------------------------------------------------
DO $a493_access$
DECLARE other JSONB := pg_temp.a493_home(3, 2);
BEGIN
  PERFORM pg_temp.a493_assert(pg_temp.a493_home(2, 1) ->> 'message' = 'knowledge_forbidden' AND pg_temp.a493_home(2, 1) ->> 'error' = '42501', 'a staff member reads the library');
  PERFORM pg_temp.a493_assert(pg_temp.a493_home(1, 2) ->> 'error' = '42501' AND pg_temp.a493_home(3, 1) ->> 'error' = '42501', 'an administrator reads another organization');
  PERFORM pg_temp.a493_assert(pg_temp.a493_call('anon', '', format('SELECT platform.kb_home_v1(%L)', pg_temp.a493_id(1))) ->> 'error' = '42501', 'a stranger reads the library');
  PERFORM pg_temp.a493_assert(pg_temp.a493_recent(other) = 'page 51' AND pg_temp.a493_folder(other, 50) = 1 AND (other #>> '{areas,internal,review}')::INTEGER = 1, 'the other organization reads something else');
  PERFORM pg_temp.a493_assert(pg_temp.a493_home(4, 3) = '{"areas": {}, "folders": {}, "recent": []}'::JSONB, 'an empty library is not an empty answer');
END
$a493_access$;

ROLLBACK;
\echo A493_KNOWLEDGE_HOME_SUITE_PASSED
