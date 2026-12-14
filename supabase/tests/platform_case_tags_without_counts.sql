\set ON_ERROR_STOP on
-- Boundary suite for migration 444 «список тегов без числа дел». Runs on the real chain right after 444 inside one transaction
-- that is rolled back. Synthetic data only; the fixture is the 397 suite's (organization, roles, two cases).
--
-- Proves:
--  1. posture is unchanged: SECURITY DEFINER, empty search_path, EXECUTE to authenticated only; the body is the 444 one and no
--     longer checks access case by case;
--  2. staff with `case.read.full` get every tag of the organization, ordered by name, each as exactly {id, name}: a tag left
--     on no case is still listed (as in 397, where it came with 0);
--  3. a student and another organization's administrator are refused (42501), as in 397.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A444_CASE_TAGS_WITHOUT_COUNTS_SUITE_START

-- The disposable chain's stand-in for auth.users has no last_sign_in_at (as in the 388 suite); Supabase has it.
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;

DO $r$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END $r$;

CREATE FUNCTION pg_temp.id(n BIGINT) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('444e0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID $$;
GRANT EXECUTE ON FUNCTION pg_temp.id(BIGINT) TO authenticated;
CREATE FUNCTION pg_temp.ok(p_label TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT '') RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A444 CHECK FAILED: % (%)', p_label, p_detail; END IF;
END $$;
-- Runs SQL as an authenticated actor; returns the JSON answer or {"error": SQLSTATE}.
CREATE FUNCTION pg_temp.run_as(p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE answer JSONB; v_state TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN EXECUTE p_sql INTO answer;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE; answer := jsonb_build_object('error', v_state);
  END;
  RESET ROLE;
  RETURN COALESCE(answer, 'null'::JSONB);
END $$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 301 system administrator, 302 editor (case.read.full + case.update.append, curator of case 4001),
-- 303 reader (case.read.full, no case.update.append), 304 student. Organization 2: 320 system administrator.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.id(1), 'A444 Fictional organization'), (pg_temp.id(2), 'A444 Second organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  (pg_temp.id(101), 'a444-admin@example.invalid', '{}'), (pg_temp.id(102), 'a444-editor@example.invalid', '{}'),
  (pg_temp.id(103), 'a444-reader@example.invalid', '{}'), (pg_temp.id(104), 'a444-student@example.invalid', '{}'),
  (pg_temp.id(120), 'a444-other-admin@example.invalid', '{}');
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.id(201), pg_temp.id(101), 'A444 Admin', 'active', 1), (pg_temp.id(202), pg_temp.id(102), 'A444 Editor', 'active', 1),
  (pg_temp.id(203), pg_temp.id(103), 'A444 Reader', 'active', 1), (pg_temp.id(204), pg_temp.id(104), 'A444 Student', 'active', 1),
  (pg_temp.id(220), pg_temp.id(120), 'A444 Other admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id) VALUES
  (pg_temp.id(301), pg_temp.id(1), pg_temp.id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1)),
  (pg_temp.id(302), pg_temp.id(1), pg_temp.id(202), 'active', NULL, NULL),
  (pg_temp.id(303), pg_temp.id(1), pg_temp.id(203), 'active', NULL, NULL),
  (pg_temp.id(320), pg_temp.id(2), pg_temp.id(220), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.id(301), pg_temp.id(320));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.id(401), pg_temp.id(1), 'organization', pg_temp.id(1), 1), (pg_temp.id(402), pg_temp.id(2), 'organization', pg_temp.id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.id(1), pg_temp.id(301), pg_temp.id(401), 1, 1, TRUE, 'system', 'A444 scope', pg_temp.id(601)),
  (pg_temp.id(2), pg_temp.id(320), pg_temp.id(402), 1, 1, TRUE, 'system', 'A444 scope', pg_temp.id(602));

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.id(101),
  'claims', jsonb_build_object('sub', pg_temp.id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS admin_claims \gset
SET LOCAL request.jwt.claims TO :'admin_claims';
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE bundles(role_id UUID, bundle_id UUID);
GRANT SELECT, INSERT ON bundles TO authenticated;
DO $roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (pg_temp.id(1101), 'A444 Editor', '["case.read.full","case.read.summary","case.workflow.read","client.read","case.update.append"]'::JSONB, 1100),
    (pg_temp.id(1102), 'A444 Reader', '["case.read.full","case.read.summary","case.workflow.read","client.read"]'::JSONB, 1110)) AS t(role_id, label, keys, base)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'A444 synthetic role', 'permissionKeys', r.keys), 'A444 create role', pg_temp.id(r.base + 1));
    published := platform.staff_role_publish(pg_temp.id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.id(1), r.role_id, 1) ->> 'impactFingerprint', 'A444 publish role', pg_temp.id(r.base + 2));
    INSERT INTO bundles VALUES (r.role_id, (published ->> 'bundleId')::UUID);
  END LOOP;
END $roles$;
DO $assign$
DECLARE m BIGINT; r UUID;
BEGIN
  FOR m, r IN SELECT * FROM (VALUES (302::BIGINT, pg_temp.id(1101)), (303::BIGINT, pg_temp.id(1102))) AS t(m, r) LOOP
    PERFORM platform.staff_role_assignments_save(pg_temp.id(1), pg_temp.id(m),
      (SELECT p.access_version FROM platform.profiles p JOIN platform.organization_memberships mm ON mm.profile_id = p.id WHERE mm.id = pg_temp.id(m)),
      jsonb_build_array(jsonb_build_object('roleId', r, 'scope', jsonb_build_object('kind', 'organization', 'key', pg_temp.id(1), 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', r, 'roleVersion', 2, 'bundleId', (SELECT b.bundle_id FROM bundles b WHERE b.role_id = r), 'bundleVersion', 1)),
      'A444 grant', pg_temp.id(2000 + m));
  END LOOP;
END $assign$;
RESET ROLE;

SET LOCAL session_replication_role = replica;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id) VALUES
  (pg_temp.id(304), pg_temp.id(1), pg_temp.id(204), 'active', 'student',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1));
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id, source_key, student_display_name, target_country, target_degree, state,
  handoff_at, current_scope_id, current_scope_version, created_at, updated_at) VALUES
  (pg_temp.id(4001), pg_temp.id(1), pg_temp.id(302), pg_temp.id(302), 'a444:case:1', 'A444 Student One', 'CN', 'bachelor', 'active', TIMESTAMPTZ '2026-09-15 00:00:00+00', pg_temp.id(401), 1, TIMESTAMPTZ '2026-09-02 00:00:00+00', TIMESTAMPTZ '2026-10-02 00:00:00+00'),
  (pg_temp.id(4002), pg_temp.id(1), pg_temp.id(302), pg_temp.id(303), 'a444:case:2', 'A444 Student Two', 'CN', 'bachelor', 'active', TIMESTAMPTZ '2026-09-15 00:00:00+00', pg_temp.id(401), 1, TIMESTAMPTZ '2026-09-02 00:00:00+00', TIMESTAMPTZ '2026-10-02 00:00:00+00');
INSERT INTO platform.case_tasks(id, organization_id, student_case_id, task_type, title, assignee_membership_id, status, created_by_membership_id) VALUES
  (pg_temp.id(5001), pg_temp.id(1), pg_temp.id(4001), 'general', 'A444 open task', pg_temp.id(302), 'open', pg_temp.id(301)),
  (pg_temp.id(5002), pg_temp.id(1), pg_temp.id(4001), 'general', 'A444 done task', pg_temp.id(302), 'done', pg_temp.id(301));
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE claims AS
SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT AS c
FROM unnest(ARRAY[1, 2, 3, 4, 20]) AS n;
GRANT SELECT ON claims TO authenticated;
CREATE FUNCTION pg_temp.as_actor(p_n INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.run_as((SELECT c FROM claims WHERE n = p_n), p_sql) $$;
CREATE FUNCTION pg_temp.add_sql(p_case BIGINT, p_tag UUID, p_name TEXT, p_request BIGINT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT format('SELECT platform.case_tag_add_v1(%L::uuid, %L::uuid, %L::uuid, %L, %L::uuid)',
    pg_temp.id(1), pg_temp.id(p_case), p_tag, p_name, pg_temp.id(p_request)) $$;
CREATE FUNCTION pg_temp.remove_sql(p_case BIGINT, p_tag UUID, p_request BIGINT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT format('SELECT platform.case_tag_remove_v1(%L::uuid, %L::uuid, %L::uuid, %L::uuid)',
    pg_temp.id(1), pg_temp.id(p_case), p_tag, pg_temp.id(p_request)) $$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ok('case_tags_v1: authenticated only, SECURITY DEFINER with empty search_path',
  has_function_privilege('authenticated', 'platform.case_tags_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.case_tags_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.case_tags_v1(uuid)', 'EXECUTE')
  AND (SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']
    FROM pg_proc p WHERE p.oid = 'platform.case_tags_v1(uuid)'::REGPROCEDURE));
SELECT pg_temp.ok('case_tags_v1 is the 444 body: no access check per case',
  (SELECT position('a444' IN p.prosrc) > 0 AND position('platform_can_read_student_case' IN p.prosrc) = 0
    FROM pg_proc p WHERE p.oid = 'platform.case_tags_v1(uuid)'::REGPROCEDURE));

-- ---------------------------------------------------------------------------
-- 2. Tags: «Agent C» on case 4002 (later taken off), «agent a» on both cases, «Agent B» on case 4001.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE added AS
SELECT 'c' AS k, pg_temp.as_actor(2, pg_temp.add_sql(4002, NULL, 'Agent C', 9001)) AS r
UNION ALL SELECT 'a', pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, 'agent a', 9002))
UNION ALL SELECT 'b', pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, 'Agent B', 9003));
SELECT pg_temp.ok('three tags added', (SELECT count(*) = 3 AND bool_and((r ->> 'changed')::BOOLEAN) FROM added),
  (SELECT string_agg(r::TEXT, ' ') FROM added));
SELECT pg_temp.ok('the second case gets «agent a» too',
  (SELECT (r ->> 'changed')::BOOLEAN FROM (SELECT pg_temp.as_actor(2, pg_temp.add_sql(4002, NULL, 'agent a', 9004)) AS r) x));
-- A tag left without any case (its only link removed): 397 listed it with 0, 444 still lists it.
SELECT pg_temp.ok('«Agent C» is taken off its only case',
  (SELECT (r ->> 'changed')::BOOLEAN FROM (SELECT pg_temp.as_actor(2, pg_temp.remove_sql(4002, (SELECT (r ->> 'tag_id')::UUID FROM added WHERE k = 'c'), 9005)) AS r) x));

CREATE TEMP TABLE listed AS SELECT pg_temp.as_actor(3, format('SELECT platform.case_tags_v1(%L::uuid)', pg_temp.id(1))) AS r;
SELECT pg_temp.ok('the reader gets every tag by name, each exactly {id, name}',
  (SELECT r = jsonb_build_object('schemaVersion', 1, 'tags', jsonb_build_array(
      jsonb_build_object('id', (SELECT r ->> 'tag_id' FROM added WHERE k = 'a'), 'name', 'agent a'),
      jsonb_build_object('id', (SELECT r ->> 'tag_id' FROM added WHERE k = 'b'), 'name', 'Agent B'),
      jsonb_build_object('id', (SELECT r ->> 'tag_id' FROM added WHERE k = 'c'), 'name', 'Agent C')))
   FROM listed), (SELECT r::TEXT FROM listed));
SELECT pg_temp.ok('the administrator gets the same list',
  (SELECT r = (SELECT r FROM listed) FROM (SELECT pg_temp.as_actor(1, format('SELECT platform.case_tags_v1(%L::uuid)', pg_temp.id(1))) AS r) x));

-- ---------------------------------------------------------------------------
-- 3. Refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ok('a student and another organization cannot read the list', (SELECT bool_and(r ->> 'error' = '42501') FROM (
  SELECT pg_temp.as_actor(4, format('SELECT platform.case_tags_v1(%L::uuid)', pg_temp.id(1))) AS r
  UNION ALL SELECT pg_temp.as_actor(20, format('SELECT platform.case_tags_v1(%L::uuid)', pg_temp.id(1)))) x));

\echo A444_CASE_TAGS_WITHOUT_COUNTS_SUITE_PASSED
ROLLBACK;
