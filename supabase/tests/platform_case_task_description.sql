\set ON_ERROR_STOP on
-- Boundary suite for migration 476 «описание задачи по делу». Runs right after 476, matched by name, in one
-- transaction that is rolled back; synthetic organization, admin and case. Proves: the agent tool `create_task` keeps
-- the description of a case task (trimmed of surrounding blank space; a blank one is stored as none) as it already did
-- for a staff task; the task panel read (`staff_case_task_target`) and the personal calendar return it to the staff who
-- may see the task; a task without a description is read exactly as before (no `description` key); control
-- characters are refused.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo A476_CASE_TASK_DESCRIPTION_SUITE_START

CREATE FUNCTION pg_temp.a476_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a476_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A476: %', message; END IF;
END
$$;
-- The tool and the staff reads run as service_role and authenticated, which need the temp helper.
GRANT EXECUTE ON FUNCTION pg_temp.a476_id(INTEGER) TO service_role, authenticated;
-- The agent tool is called the way the app calls it: as service_role. Returns the new task id.
CREATE FUNCTION pg_temp.a476_create(p_args JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  r := platform.ai_agent_tool_create_task_v1(pg_temp.a476_id(1), 'director', p_args);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN (r ->> 'task_id')::UUID;
END
$$;

-- Fixture: an organization with one system admin and one handed-off case the admin curates.
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a476_id(1), 'A476 Fictional organization', 'active');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a476_id(401), pg_temp.a476_id(1), 'organization', pg_temp.a476_id(1), 1),
  (pg_temp.a476_id(402), pg_temp.a476_id(1), 'student_case', pg_temp.a476_id(501), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a476_id(101), 'a476@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a476_id(201), pg_temp.a476_id(101), 'A476 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.a476_id(301), pg_temp.a476_id(1), pg_temp.a476_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a476_id(301);
INSERT INTO platform.membership_scope_assignments(id, organization_id, membership_id, scope_id, scope_version,
    assignment_version, granted, actor_kind, actor_profile_id, reason, request_id)
  VALUES (pg_temp.a476_id(601), pg_temp.a476_id(1), pg_temp.a476_id(301), pg_temp.a476_id(401), 1, 1, TRUE, 'system', NULL,
    'A476 admin scope', pg_temp.a476_id(602));
-- Agents are created switched off, and the task tool needs «Директор» on.
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a476_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.a476_id(1) AND key = 'director';
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, responsible_sales_membership_id,
    current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
    operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage,
    created_at, updated_at)
  VALUES (pg_temp.a476_id(501), pg_temp.a476_id(1), NULL, pg_temp.a476_id(301), pg_temp.a476_id(301), 'a476-case',
    'A476 Студент', 'China', 'bachelor', 'CN', 'intake', 'active', clock_timestamp(), pg_temp.a476_id(402), 1, 'CN', 'new',
    clock_timestamp(), clock_timestamp());
SET LOCAL session_replication_role = origin;

-- 1. The agent tool: a case task keeps the description, trimmed; a blank one is none; a staff task is as before.
SELECT pg_temp.a476_create(jsonb_build_object('title', 'Проверить паспорт', 'case_id', pg_temp.a476_id(501),
  'description', E'\n  Первая строка.\nВторая строка.\n\n'))::TEXT AS a476_described \gset
SELECT pg_temp.a476_create(jsonb_build_object('title', 'Позвонить студенту', 'case_id', pg_temp.a476_id(501)))::TEXT AS a476_plain \gset
SELECT pg_temp.a476_create(jsonb_build_object('title', 'Напомнить о визе', 'case_id', pg_temp.a476_id(501),
  'description', E' \n\t\r\n '))::TEXT AS a476_blank \gset
SELECT pg_temp.a476_create(jsonb_build_object('title', 'Ответить клиенту', 'description', E'  Позвонить.\n'))::TEXT AS a476_staff \gset
SELECT pg_temp.a476_assert((SELECT description FROM platform.case_tasks WHERE id = :'a476_described')
  = E'Первая строка.\nВторая строка.', 'the description of a case task');
SELECT pg_temp.a476_assert((SELECT description IS NULL FROM platform.case_tasks WHERE id = :'a476_plain'), 'no description');
SELECT pg_temp.a476_assert((SELECT description IS NULL FROM platform.case_tasks WHERE id = :'a476_blank'), 'a blank one');
SELECT pg_temp.a476_assert((SELECT description FROM platform.staff_tasks WHERE id = :'a476_staff') = 'Позвонить.',
  'the description of a staff task');

-- 2. A control character is refused.
DO $check$
BEGIN
  UPDATE platform.case_tasks SET description = E'плохо\x07' WHERE organization_id = pg_temp.a476_id(1);
  RAISE EXCEPTION 'A476: a control character was accepted';
EXCEPTION WHEN check_violation THEN NULL;
END
$check$;

-- 3. What staff read: the task panel and the personal calendar, as the admin who is the assignee.
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a476_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a476_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a476_claims \gset
SELECT set_config('request.jwt.claims', :'a476_claims', TRUE);
SET LOCAL ROLE authenticated;
SELECT (platform.staff_case_task_target(pg_temp.a476_id(1), pg_temp.a476_id(501), :'a476_described') -> 'task')::TEXT AS a476_panel \gset
SELECT (platform.staff_case_task_target(pg_temp.a476_id(1), pg_temp.a476_id(501), :'a476_plain') -> 'task')::TEXT AS a476_panel_plain \gset
SELECT (platform.staff_personal_calendar_page_v1('undated', NULL, NULL, 100, NULL, NULL, NULL) -> 'rows')::TEXT AS a476_rows \gset
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);
SELECT pg_temp.a476_assert((:'a476_panel'::JSONB) ->> 'description' = E'Первая строка.\nВторая строка.', 'the panel');
SELECT pg_temp.a476_assert(NOT (:'a476_panel_plain'::JSONB) ? 'description'
  AND (SELECT count(*) FROM jsonb_object_keys(:'a476_panel_plain'::JSONB)) = 18, 'the panel of a plain task is unchanged');
SELECT pg_temp.a476_assert((SELECT r ->> 'details' FROM jsonb_array_elements(:'a476_rows'::JSONB) r
  WHERE r ->> 'task_id' = :'a476_described') = E'Первая строка.\nВторая строка.', 'the calendar');
SELECT pg_temp.a476_assert((SELECT r -> 'details' = 'null'::JSONB FROM jsonb_array_elements(:'a476_rows'::JSONB) r
  WHERE r ->> 'task_id' = :'a476_plain'), 'the calendar of a plain task');

\echo A476_CASE_TASK_DESCRIPTION_SUITE_PASSED
ROLLBACK;
