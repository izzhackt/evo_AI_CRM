\set ON_ERROR_STOP on
-- Boundary suite for migration 397 «теги дела и сведения доски». Runs on the real chain right after 397 inside one transaction
-- that is rolled back. Synthetic data only.
--
-- Proves:
--  1. posture: both tables have forced RLS, no policies and no API grants; the four functions are EXECUTE to authenticated only;
--     the journal allowlist has `case.tag.change`;
--  2. a staff member with `case.update.append` on the case adds a new tag; the same name in another case (other case, spaces) is
--     the same tag; a repeated request_id replays without a second journal row; the same request_id elsewhere is a conflict;
--     adding a tag already on the case changes nothing;
--  3. a reader without `case.update.append`, a student and another organization's administrator cannot add or remove (42501);
--     invalid input (no tag, both tag and name, blank, 61 characters, control character) is refused with 22023;
--  4. the tag list and the board facts are read by staff with `case.read.full` (not a student, not another organization);
--     facts carry the case's tags and open tasks; the cabinet state only for the administrator and the case's curator;
--     more than 400 cases is refused;
--  5. removing a tag deletes the link and journals it; removing what is not there writes nothing.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A397_CASE_TAGS_SUITE_START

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
  SELECT ('397e0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID $$;
GRANT EXECUTE ON FUNCTION pg_temp.id(BIGINT) TO authenticated;
CREATE FUNCTION pg_temp.ok(p_label TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT '') RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A397 CHECK FAILED: % (%)', p_label, p_detail; END IF;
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
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ok('tables: forced RLS, no policies, no grants',
  (SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c
    WHERE c.oid IN ('platform.case_tags'::REGCLASS, 'platform.case_tag_links'::REGCLASS))
  AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'platform' AND p.tablename IN ('case_tags', 'case_tag_links'))
  AND NOT has_table_privilege('authenticated', 'platform.case_tags', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform.case_tag_links', 'INSERT')
  AND NOT has_table_privilege('service_role', 'platform.case_tags', 'SELECT')
  AND NOT has_table_privilege('anon', 'platform.case_tag_links', 'SELECT'));
SELECT pg_temp.ok('functions: authenticated only, SECURITY DEFINER with empty search_path',
  has_function_privilege('authenticated', 'platform.case_tag_add_v1(uuid,uuid,uuid,text,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.case_tag_remove_v1(uuid,uuid,uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.case_tags_v1(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.staff_admissions_board_facts_v1(uuid,uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.case_tags_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.case_tag_add_v1(uuid,uuid,uuid,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.case_tags_reader(uuid)', 'EXECUTE')
  AND (SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']) FROM pg_proc p
    WHERE p.pronamespace = 'platform'::REGNAMESPACE
      AND p.proname IN ('case_tag_add_v1', 'case_tag_remove_v1', 'case_tags_v1', 'staff_admissions_board_facts_v1')));
SELECT pg_temp.ok('journal allowlist: case.tag.change', 'case.tag.change' = ANY (platform_private.p7a_safe_audit_actions())
  AND cardinality(platform_private.p7a_safe_audit_actions()) = cardinality(platform_private.p7a_safe_audit_actions_pre_case_tags()) + 1);

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 301 system administrator, 302 editor (case.read.full + case.update.append, curator of case 4001),
-- 303 reader (case.read.full, no case.update.append), 304 student. Organization 2: 320 system administrator.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.id(1), 'A397 Fictional organization'), (pg_temp.id(2), 'A397 Second organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  (pg_temp.id(101), 'a397-admin@example.invalid', '{}'), (pg_temp.id(102), 'a397-editor@example.invalid', '{}'),
  (pg_temp.id(103), 'a397-reader@example.invalid', '{}'), (pg_temp.id(104), 'a397-student@example.invalid', '{}'),
  (pg_temp.id(120), 'a397-other-admin@example.invalid', '{}');
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.id(201), pg_temp.id(101), 'A397 Admin', 'active', 1), (pg_temp.id(202), pg_temp.id(102), 'A397 Editor', 'active', 1),
  (pg_temp.id(203), pg_temp.id(103), 'A397 Reader', 'active', 1), (pg_temp.id(204), pg_temp.id(104), 'A397 Student', 'active', 1),
  (pg_temp.id(220), pg_temp.id(120), 'A397 Other admin', 'active', 1);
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
  (pg_temp.id(1), pg_temp.id(301), pg_temp.id(401), 1, 1, TRUE, 'system', 'A397 scope', pg_temp.id(601)),
  (pg_temp.id(2), pg_temp.id(320), pg_temp.id(402), 1, 1, TRUE, 'system', 'A397 scope', pg_temp.id(602));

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
    (pg_temp.id(1101), 'A397 Editor', '["case.read.full","case.read.summary","case.workflow.read","client.read","case.update.append"]'::JSONB, 1100),
    (pg_temp.id(1102), 'A397 Reader', '["case.read.full","case.read.summary","case.workflow.read","client.read"]'::JSONB, 1110)) AS t(role_id, label, keys, base)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'A397 synthetic role', 'permissionKeys', r.keys), 'A397 create role', pg_temp.id(r.base + 1));
    published := platform.staff_role_publish(pg_temp.id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.id(1), r.role_id, 1) ->> 'impactFingerprint', 'A397 publish role', pg_temp.id(r.base + 2));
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
      'A397 grant', pg_temp.id(2000 + m));
  END LOOP;
END $assign$;
RESET ROLE;

SET LOCAL session_replication_role = replica;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id) VALUES
  (pg_temp.id(304), pg_temp.id(1), pg_temp.id(204), 'active', 'student',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1));
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id, source_key, student_display_name, target_country, target_degree, state,
  handoff_at, current_scope_id, current_scope_version, created_at, updated_at) VALUES
  (pg_temp.id(4001), pg_temp.id(1), pg_temp.id(302), pg_temp.id(302), 'a397:case:1', 'A397 Student One', 'CN', 'bachelor', 'active', TIMESTAMPTZ '2026-09-15 00:00:00+00', pg_temp.id(401), 1, TIMESTAMPTZ '2026-09-02 00:00:00+00', TIMESTAMPTZ '2026-10-02 00:00:00+00'),
  (pg_temp.id(4002), pg_temp.id(1), pg_temp.id(302), pg_temp.id(303), 'a397:case:2', 'A397 Student Two', 'CN', 'bachelor', 'active', TIMESTAMPTZ '2026-09-15 00:00:00+00', pg_temp.id(401), 1, TIMESTAMPTZ '2026-09-02 00:00:00+00', TIMESTAMPTZ '2026-10-02 00:00:00+00');
INSERT INTO platform.case_tasks(id, organization_id, student_case_id, task_type, title, assignee_membership_id, status, created_by_membership_id) VALUES
  (pg_temp.id(5001), pg_temp.id(1), pg_temp.id(4001), 'general', 'A397 open task', pg_temp.id(302), 'open', pg_temp.id(301)),
  (pg_temp.id(5002), pg_temp.id(1), pg_temp.id(4001), 'general', 'A397 done task', pg_temp.id(302), 'done', pg_temp.id(301));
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
CREATE TEMP TABLE journal_before AS SELECT count(*) AS n FROM platform.audit_events WHERE action = 'case.tag.change';

-- ---------------------------------------------------------------------------
-- 2. Add, same name, replay, conflict, no-op.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t AS SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, '  Agent A  ', 9001)) AS r;
SELECT pg_temp.ok('editor adds a new tag', (SELECT r ->> 'tag_name' = 'Agent A' AND (r ->> 'tag_created')::BOOLEAN AND (r ->> 'changed')::BOOLEAN
  AND NOT (r ->> 'replayed')::BOOLEAN FROM t), (SELECT r::TEXT FROM t));
SELECT r ->> 'tag_id' AS alex FROM t \gset
SELECT pg_temp.ok('the same name (other case, case and spaces) is the same tag',
  (SELECT r ->> 'tag_id' = :'alex' AND NOT (r ->> 'tag_created')::BOOLEAN FROM (SELECT pg_temp.as_actor(2, pg_temp.add_sql(4002, NULL, 'agent a', 9002)) AS r) x));
SELECT pg_temp.ok('a repeated request_id replays', (SELECT (r ->> 'replayed')::BOOLEAN AND r ->> 'tag_id' = :'alex'
  FROM (SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, 'Agent A', 9001)) AS r) x));
SELECT pg_temp.ok('the same request_id with another tag is a conflict',
  (SELECT r ->> 'error' = '22023' FROM (SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, 'Agent Z', 9001)) AS r) x));
SELECT pg_temp.ok('the same request_id for another case is a conflict',
  (SELECT r ->> 'error' = '22023' FROM (SELECT pg_temp.as_actor(2, pg_temp.add_sql(4002, NULL, 'Agent A', 9001)) AS r) x));
SELECT pg_temp.ok('a tag already on the case changes nothing', (SELECT NOT (r ->> 'changed')::BOOLEAN
  FROM (SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, :'alex'::UUID, NULL, 9003)) AS r) x));
SELECT pg_temp.ok('two links, one tag', (SELECT count(*) = 2 FROM platform.case_tag_links WHERE tag_id = :'alex'::UUID)
  AND (SELECT count(*) = 1 FROM platform.case_tags WHERE organization_id = pg_temp.id(1)));
SELECT pg_temp.ok('journal: one row per request', (SELECT count(*) FROM platform.audit_events WHERE action = 'case.tag.change')
  = (SELECT n FROM journal_before) + 3);

-- ---------------------------------------------------------------------------
-- 3. Refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ok('a reader without case.update.append cannot add',
  (SELECT r ->> 'error' = '42501' FROM (SELECT pg_temp.as_actor(3, pg_temp.add_sql(4001, NULL, 'Agent B', 9101)) AS r) x));
SELECT pg_temp.ok('a reader cannot remove',
  (SELECT r ->> 'error' = '42501' FROM (SELECT pg_temp.as_actor(3, pg_temp.remove_sql(4001, :'alex'::UUID, 9102)) AS r) x));
SELECT pg_temp.ok('a student cannot add',
  (SELECT r ->> 'error' = '42501' FROM (SELECT pg_temp.as_actor(4, pg_temp.add_sql(4001, NULL, 'X', 9103)) AS r) x));
SELECT pg_temp.ok('another organization cannot add',
  (SELECT r ->> 'error' = '42501' FROM (SELECT pg_temp.as_actor(20, pg_temp.add_sql(4001, NULL, 'X', 9104)) AS r) x));
SELECT pg_temp.ok('invalid input is 22023', (SELECT bool_and(r ->> 'error' = '22023') FROM (
  SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, NULL, 9201)) AS r
  UNION ALL SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, :'alex'::UUID, 'Agent A', 9202))
  UNION ALL SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, '   ', 9203))
  UNION ALL SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, repeat('x', 61), 9204))
  UNION ALL SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, NULL, 'A' || chr(7), 9205))) x));
SELECT pg_temp.ok('an unknown tag id is not found',
  (SELECT r ->> 'error' = 'P0002' FROM (SELECT pg_temp.as_actor(2, pg_temp.add_sql(4001, pg_temp.id(9999), NULL, 9206)) AS r) x));

-- ---------------------------------------------------------------------------
-- 4. Reads.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ok('the tag list counts readable active cases',
  (SELECT r -> 'tags' = jsonb_build_array(jsonb_build_object('id', :'alex', 'name', 'Agent A', 'cases', 2))
   FROM (SELECT pg_temp.as_actor(3, format('SELECT platform.case_tags_v1(%L::uuid)', pg_temp.id(1))) AS r) x));
SELECT pg_temp.ok('a student and another organization cannot read the list', (SELECT bool_and(r ->> 'error' = '42501') FROM (
  SELECT pg_temp.as_actor(4, format('SELECT platform.case_tags_v1(%L::uuid)', pg_temp.id(1))) AS r
  UNION ALL SELECT pg_temp.as_actor(20, format('SELECT platform.case_tags_v1(%L::uuid)', pg_temp.id(1)))) x));
CREATE TEMP TABLE facts_reader AS SELECT pg_temp.as_actor(3, format('SELECT platform.staff_admissions_board_facts_v1(%L::uuid, ARRAY[%L, %L]::uuid[])',
  pg_temp.id(1), pg_temp.id(4001), pg_temp.id(4002))) AS r;
SELECT pg_temp.ok('facts: tags and open tasks; the reader sees the cabinet only of their own case',
  (SELECT r -> 'rows' = jsonb_build_array(
    jsonb_build_object('student_case_id', pg_temp.id(4001), 'tags', jsonb_build_array(jsonb_build_object('id', :'alex', 'name', 'Agent A')),
      'open_tasks', 1, 'cabinet', NULL),
    jsonb_build_object('student_case_id', pg_temp.id(4002), 'tags', jsonb_build_array(jsonb_build_object('id', :'alex', 'name', 'Agent A')),
      'open_tasks', 0, 'cabinet', 'none'))
   FROM facts_reader), (SELECT r::TEXT FROM facts_reader));
SELECT pg_temp.ok('facts: the administrator sees every cabinet state',
  (SELECT r -> 'rows' -> 0 ->> 'cabinet' = 'none' FROM (SELECT pg_temp.as_actor(1, format(
    'SELECT platform.staff_admissions_board_facts_v1(%L::uuid, ARRAY[%L]::uuid[])', pg_temp.id(1), pg_temp.id(4001))) AS r) x));
SELECT pg_temp.ok('facts: another organization sees nothing', (SELECT r ->> 'error' = '42501' FROM (SELECT pg_temp.as_actor(20, format(
    'SELECT platform.staff_admissions_board_facts_v1(%L::uuid, ARRAY[%L]::uuid[])', pg_temp.id(1), pg_temp.id(4001))) AS r) x));
SELECT pg_temp.ok('facts: more than 400 cases is refused', (SELECT r ->> 'error' = '22023' FROM (SELECT pg_temp.as_actor(3, format(
    'SELECT platform.staff_admissions_board_facts_v1(%L::uuid, (SELECT array_agg(gen_random_uuid()) FROM generate_series(1, 401)))',
    pg_temp.id(1))) AS r) x));

SELECT pg_temp.ok('a tab-led name is cleaned, not refused', (SELECT r ->> 'tag_name' = 'Agent C'
  FROM (SELECT pg_temp.as_actor(2, pg_temp.add_sql(4002, NULL, E'\tAgent   C ', 9207)) AS r) x));

-- ---------------------------------------------------------------------------
-- 5. Remove.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ok('editor removes the tag', (SELECT (r ->> 'changed')::BOOLEAN AND r ->> 'tag_name' = 'Agent A'
  FROM (SELECT pg_temp.as_actor(2, pg_temp.remove_sql(4002, :'alex'::UUID, 9301)) AS r) x));
CREATE TEMP TABLE journal_mid AS SELECT count(*) AS n FROM platform.audit_events WHERE action = 'case.tag.change';
SELECT pg_temp.ok('removing what is not there writes nothing', (SELECT NOT (r ->> 'changed')::BOOLEAN
  FROM (SELECT pg_temp.as_actor(2, pg_temp.remove_sql(4002, :'alex'::UUID, 9302)) AS r) x)
  AND (SELECT count(*) FROM platform.audit_events WHERE action = 'case.tag.change') = (SELECT n FROM journal_mid));
SELECT pg_temp.ok('one link left', (SELECT count(*) = 1 FROM platform.case_tag_links WHERE tag_id = :'alex'::UUID));

\echo A397_CASE_TAGS_SUITE_PASSED
ROLLBACK;
