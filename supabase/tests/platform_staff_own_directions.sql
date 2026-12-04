\set ON_ERROR_STOP on
-- Boundary suite for migration 393 «свои направления сотрудника». Runs on the real chain right after 393 inside one
-- transaction that is rolled back. Synthetic data only.
--
-- Proves:
--  1. posture: EXECUTE to authenticated only (not anon, not service_role), SECURITY DEFINER with the empty search_path;
--  2. a staff member reads exactly their own directions from the staff card, sorted; no card or no directions — [];
--  3. another staff member's directions never leak into the answer;
--  4. a student, a staff member of another organization and a call without an organization get 42501;
--  5. the call writes nothing.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A393_STAFF_OWN_DIRECTIONS_SUITE_START

CREATE FUNCTION pg_temp.a393_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('39300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a393_id(INTEGER) TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.a393_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A393: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a393_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE a393_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a393_claims TO authenticated;
CREATE FUNCTION pg_temp.a393_own(p_actor INTEGER, p_org INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a393_call('authenticated', (SELECT claims FROM a393_claims WHERE actor = p_actor),
    format('SELECT platform.staff_own_directions_v1(%L::uuid)', pg_temp.a393_id(p_org)))
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a393_assert(
  has_function_privilege('authenticated', 'platform.staff_own_directions_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.staff_own_directions_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.staff_own_directions_v1(uuid)', 'EXECUTE'),
  'EXECUTE to authenticated only');
SELECT pg_temp.a393_assert(
  (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] FROM pg_proc p
    WHERE p.oid = 'platform.staff_own_directions_v1(uuid)'::REGPROCEDURE),
  'SECURITY DEFINER with the empty search_path');

-- ---------------------------------------------------------------------------
-- Fixture. Organizations 1 and 2.
--   1 org 1 curator, card direction MY          2 org 1 curator, no staff card
--   3 org 1 admin, card directions TR and CN    4 org 1 student
--   5 org 2 curator, card direction CN          6 org 1 sales, card without directions
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a393_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role);
INSERT INTO a393_actors VALUES (1, 1, 'curator'), (2, 1, 'curator'), (3, 1, 'admin'), (4, 1, 'student'), (5, 2, 'curator'),
  (6, 1, 'sales');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a393_id(1), 'A393 Fictional organization', 'active'),
  (pg_temp.a393_id(2), 'A393 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a393_id(100 + n), 'a393-' || n || '@example.invalid', '{}'::JSONB FROM a393_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a393_id(200 + n), pg_temp.a393_id(100 + n), 'A393 Actor ' || n, 'active', 1 FROM a393_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a393_id(300 + a.n), pg_temp.a393_id(a.org), pg_temp.a393_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a393_actors a;
INSERT INTO platform.staff_organizational_details(organization_id, membership_id) VALUES
  (pg_temp.a393_id(1), pg_temp.a393_id(301)),
  (pg_temp.a393_id(1), pg_temp.a393_id(303)),
  (pg_temp.a393_id(2), pg_temp.a393_id(305)),
  (pg_temp.a393_id(1), pg_temp.a393_id(306));
INSERT INTO platform.staff_direction_assignments(organization_id, membership_id, direction_code) VALUES
  (pg_temp.a393_id(1), pg_temp.a393_id(301), 'MY'),
  (pg_temp.a393_id(1), pg_temp.a393_id(303), 'TR'),
  (pg_temp.a393_id(1), pg_temp.a393_id(303), 'CN'),
  (pg_temp.a393_id(2), pg_temp.a393_id(305), 'CN');
INSERT INTO a393_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a393_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a393_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a393_actors a;

CREATE TEMP TABLE a393_rows_before AS SELECT count(*) AS n FROM platform.staff_direction_assignments;

-- ---------------------------------------------------------------------------
-- 2–3. Own directions only.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a393_assert(pg_temp.a393_own(1, 1) = '{"schemaVersion": 1, "directions": ["MY"]}'::JSONB,
  'the MY curator reads MY');
SELECT pg_temp.a393_assert(pg_temp.a393_own(2, 1) = '{"schemaVersion": 1, "directions": []}'::JSONB,
  'no staff card — empty list');
SELECT pg_temp.a393_assert(pg_temp.a393_own(3, 1) = '{"schemaVersion": 1, "directions": ["CN", "TR"]}'::JSONB,
  'two directions, sorted; an administrator reads only their own');
SELECT pg_temp.a393_assert(pg_temp.a393_own(6, 1) = '{"schemaVersion": 1, "directions": []}'::JSONB,
  'a card without directions — empty list');

-- ---------------------------------------------------------------------------
-- 4. Refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a393_assert(pg_temp.a393_own(4, 1) ->> 'error' = '42501', 'a student is refused');
SELECT pg_temp.a393_assert(pg_temp.a393_own(5, 1) ->> 'error' = '42501', 'another organization is refused');
SELECT pg_temp.a393_assert(
  pg_temp.a393_call('authenticated', (SELECT claims FROM a393_claims WHERE actor = 1),
    'SELECT platform.staff_own_directions_v1(NULL)') ->> 'error' = '42501',
  'no organization is refused');
SELECT pg_temp.a393_assert(
  pg_temp.a393_call('anon', '{"role":"anon"}',
    format('SELECT platform.staff_own_directions_v1(%L::uuid)', pg_temp.a393_id(1))) ->> 'error' = '42501',
  'anon is refused');

-- ---------------------------------------------------------------------------
-- 5. Nothing written.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a393_assert((SELECT count(*) FROM platform.staff_direction_assignments) = (SELECT n FROM a393_rows_before),
  'the read writes nothing');

\echo A393_STAFF_OWN_DIRECTIONS_SUITE_PASSED
ROLLBACK;
