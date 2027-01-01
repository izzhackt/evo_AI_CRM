\set ON_ERROR_STOP on
-- Boundary suite for the QA 30.12.2026 task findings (the platform_qa_tasks migration). Runs right after it, in one
-- transaction that is rolled back; synthetic organization, staff (coarse role NULL with production-like roles) and cases.
-- Proves:
--  1. a step saved by a curator makes a task authored by that curator and sends them no assignment notice; a step saved
--     by another person is authored by that person and notifies the assignee; a step written without a signed-in person
--     falls back to the responsible administrator; clearing records the person who cleared it;
--  2. a returned step task is the case step again; when the case already has another step it returns as an ordinary task
--     and the current step is untouched; a curator of another case cannot return it; a member without the right to set
--     the step (case.route.manage) gets an ordinary task back and the case gets no step;
--  3. staff_case_task_result_v1 gives the latest completion result (and the earlier ones) to who may open the task (NULL before completion and
--     for a completion without text) and refuses another curator and anon.
BEGIN;

DO $qa_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$qa_auth_role$;

CREATE FUNCTION pg_temp.qa_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5a140000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.qa_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'QA_TASKS: %', message; END IF;
END
$$;
-- SQLSTATE of a failing statement, or 'ok'.
CREATE FUNCTION pg_temp.qa_error(sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql; RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE;
END
$$;
CREATE TEMP TABLE qa_today AS SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bishkek')::DATE AS d;
GRANT SELECT ON qa_today TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.qa_id(INTEGER), pg_temp.qa_assert(BOOLEAN, TEXT), pg_temp.qa_error(TEXT) TO authenticated, anon;

SELECT 'QA_TASKS_SUITE_START' AS qa_suite_marker;

-- Fixture: 1 system Admin (the responsible one), 2 curator A (cases 501 and 503), 3 curator B (case 502), 4 curator C
-- (case 504), whose role lacks case.route.manage.
CREATE TEMP TABLE qa_actors(n INTEGER, coarse platform.business_role, label TEXT);
INSERT INTO qa_actors VALUES (1, 'admin', 'QA Admin'), (2, NULL, 'QA Curator A'), (3, NULL, 'QA Curator B'),
  (4, NULL, 'QA Curator C');
GRANT SELECT ON qa_actors TO authenticated;
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.qa_id(1), 'QA Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.qa_id(100 + n), 'qa-tasks-' || n || '@example.invalid', '{}'::JSONB FROM qa_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.qa_id(200 + n), pg_temp.qa_id(100 + n), label, 'active', 1 FROM qa_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.qa_id(300 + n), pg_temp.qa_id(1), pg_temp.qa_id(200 + n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM qa_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.qa_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.qa_id(401), pg_temp.qa_id(1), 'organization', pg_temp.qa_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.qa_id(1), pg_temp.qa_id(301), pg_temp.qa_id(401), 1, 1, TRUE, 'system', 'QA scope', pg_temp.qa_id(601));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.qa_id(420 + k), pg_temp.qa_id(1), 'student_case', pg_temp.qa_id(500 + k), 1 FROM generate_series(1, 4) AS k;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, operational_stage, state, handoff_at,
  current_scope_id, current_scope_version, pipeline_stage)
SELECT pg_temp.qa_id(500 + f.k), pg_temp.qa_id(1), pg_temp.qa_id(301), pg_temp.qa_id(f.curator),
  'synthetic:qa-tasks:' || f.k, 'QA Student ' || f.k, 'MY', 'Bachelor', 'contract_confirmed', 'active', clock_timestamp(),
  pg_temp.qa_id(420 + f.k), 1, 'documents'
FROM (VALUES (1, 302), (2, 303), (3, 302), (4, 304)) AS f(k, curator);
SET LOCAL session_replication_role = origin;

-- The production Admissions role (own cases).
CREATE TEMP TABLE qa_role(keys JSONB);
INSERT INTO qa_role VALUES ('["case.read.full","case.read.summary","case.route.manage","case.update.append","case.workflow.read","client.read","profile.read.full","staff.task.complete","staff.task.edit","staff.task.read","task.assign","task.create","task.manage","task.visibility.manage"]');
CREATE TEMP TABLE qa_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.qa_id(1);
GRANT SELECT ON qa_role, qa_versions TO authenticated;

-- Claims minted by the installed token hook from the live rows.
CREATE FUNCTION pg_temp.qa_as(n INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
    'user_id', pg_temp.qa_id(100 + n),
    'claims', jsonb_build_object('sub', pg_temp.qa_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
END
$$;

SELECT pg_temp.qa_as(1);
SET LOCAL ROLE authenticated;
DO $qa_roles$
DECLARE published JSONB; m INTEGER;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.qa_id(1), pg_temp.qa_id(1101), 0, 'create',
    jsonb_build_object('label', 'QA Admissions', 'description', 'QA tasks synthetic role',
      'permissionKeys', (SELECT keys FROM qa_role)), 'QA create role', pg_temp.qa_id(1102));
  published := platform.staff_role_publish(pg_temp.qa_id(1), pg_temp.qa_id(1101), 1,
    platform.staff_role_impact(pg_temp.qa_id(1), pg_temp.qa_id(1101), 1) ->> 'impactFingerprint',
    'QA publish role', pg_temp.qa_id(1103));
  FOREACH m IN ARRAY ARRAY[302, 303] LOOP
    PERFORM platform.staff_role_assignments_save(pg_temp.qa_id(1), pg_temp.qa_id(m),
      (SELECT access_version FROM qa_versions WHERE membership_id = pg_temp.qa_id(m)),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.qa_id(1101),
        'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.qa_id(1101), 'roleVersion', 2,
        'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'QA grant role', pg_temp.qa_id(2000 + m));
  END LOOP;
  -- The same role without case.route.manage.
  PERFORM platform.staff_role_command(pg_temp.qa_id(1), pg_temp.qa_id(1201), 0, 'create',
    jsonb_build_object('label', 'QA Tasks only', 'description', 'QA tasks synthetic role without the step right',
      'permissionKeys', (SELECT keys - 'case.route.manage' FROM qa_role)), 'QA create role', pg_temp.qa_id(1202));
  published := platform.staff_role_publish(pg_temp.qa_id(1), pg_temp.qa_id(1201), 1,
    platform.staff_role_impact(pg_temp.qa_id(1), pg_temp.qa_id(1201), 1) ->> 'impactFingerprint',
    'QA publish role', pg_temp.qa_id(1203));
  PERFORM platform.staff_role_assignments_save(pg_temp.qa_id(1), pg_temp.qa_id(304),
    (SELECT access_version FROM qa_versions WHERE membership_id = pg_temp.qa_id(304)),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.qa_id(1201),
      'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.qa_id(1201), 'roleVersion', 2,
      'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
    'QA grant role', pg_temp.qa_id(2304));
END
$qa_roles$;
RESET ROLE;

-- The commands the screens call, as the signed-in actor n.
CREATE FUNCTION pg_temp.qa_step(n INTEGER, case_no INTEGER, step TEXT, due DATE, request INTEGER) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE v BIGINT;
BEGIN
  SELECT admissions_version INTO v FROM platform.student_cases WHERE id = pg_temp.qa_id(case_no);
  PERFORM pg_temp.qa_as(n);
  SET LOCAL ROLE authenticated;
  PERFORM platform.set_case_next_action_v1(pg_temp.qa_id(1), pg_temp.qa_id(case_no), v, step, due, pg_temp.qa_id(request));
  RESET ROLE;
END
$$;
CREATE FUNCTION pg_temp.qa_status(n INTEGER, task UUID, status TEXT, reason TEXT, request INTEGER) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE t platform.case_tasks%ROWTYPE; code TEXT;
BEGIN
  SELECT * INTO STRICT t FROM platform.case_tasks WHERE id = task;
  PERFORM pg_temp.qa_as(n);
  SET LOCAL ROLE authenticated;
  code := pg_temp.qa_error(format('SELECT platform.change_case_task(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    t.organization_id, t.id, status, t.assignee_membership_id, t.priority, t.due_at, t.due_on, t.student_visible,
    t.version, pg_temp.qa_id(request), reason));
  RESET ROLE;
  RETURN code;
END
$$;
CREATE FUNCTION pg_temp.qa_result(n INTEGER, case_no INTEGER, task UUID) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  PERFORM pg_temp.qa_as(n);
  SET LOCAL ROLE authenticated;
  r := platform.staff_case_task_result_v1(pg_temp.qa_id(1), pg_temp.qa_id(case_no), task);
  RESET ROLE;
  RETURN r;
END
$$;
CREATE FUNCTION pg_temp.qa_open_step(case_no INTEGER) RETURNS UUID LANGUAGE SQL AS $$
  SELECT id FROM platform.case_tasks WHERE student_case_id = pg_temp.qa_id(case_no) AND task_type = 'next_step'
    AND status NOT IN ('done', 'cancelled') ORDER BY created_at DESC, id LIMIT 1
$$;
CREATE FUNCTION pg_temp.qa_notices(membership INTEGER, task UUID) RETURNS INTEGER LANGUAGE SQL AS $$
  SELECT count(*)::INTEGER FROM platform.staff_notifications
  WHERE recipient_membership_id = pg_temp.qa_id(membership) AND case_task_id = task AND kind = 'case_task_assigned'
$$;

-- ---------------------------------------------------------------------------
-- 1. Authorship and notices.
-- ---------------------------------------------------------------------------
SELECT pg_temp.qa_step(2, 501, 'Позвонить студенту', (SELECT d FROM qa_today) + 3, 901);
SELECT pg_temp.qa_open_step(501) AS qa_own \gset
SELECT pg_temp.qa_assert((SELECT assignee_membership_id = pg_temp.qa_id(302) AND created_by_membership_id = pg_temp.qa_id(302)
    FROM platform.case_tasks WHERE id = :'qa_own'),
  'the own step task is authored by the curator who saved it');
SELECT pg_temp.qa_assert((SELECT bool_and(actor_membership_id = pg_temp.qa_id(302)) AND count(*) = 1
    FROM platform.case_task_events WHERE case_task_id = :'qa_own'), 'its event too');
SELECT pg_temp.qa_assert(pg_temp.qa_notices(302, :'qa_own') = 0, 'nobody is told about their own step');

SELECT pg_temp.qa_step(1, 502, 'Собрать документы', (SELECT d FROM qa_today) + 2, 902);
SELECT pg_temp.qa_open_step(502) AS qa_other \gset
SELECT pg_temp.qa_assert((SELECT assignee_membership_id = pg_temp.qa_id(303) AND created_by_membership_id = pg_temp.qa_id(301)
    FROM platform.case_tasks WHERE id = :'qa_other') AND pg_temp.qa_notices(303, :'qa_other') = 1,
  'a step saved by the administrator is authored by them and the curator is told');

-- A write without a signed-in person (a service write): the responsible administrator, as before.
SELECT set_config('request.jwt.claims', '', TRUE);
UPDATE platform.student_cases SET next_action = 'Служебный шаг', admissions_version = admissions_version + 1
  WHERE id = pg_temp.qa_id(503);
SELECT pg_temp.qa_open_step(503) AS qa_service \gset
SELECT pg_temp.qa_assert((SELECT created_by_membership_id = pg_temp.qa_id(301) AND assignee_membership_id = pg_temp.qa_id(302)
    FROM platform.case_tasks WHERE id = :'qa_service'), 'a service write falls back to the responsible administrator');

SELECT pg_temp.qa_step(2, 501, NULL, NULL, 903);
SELECT pg_temp.qa_assert((SELECT status = 'cancelled' FROM platform.case_tasks WHERE id = :'qa_own')
  AND (SELECT actor_membership_id = pg_temp.qa_id(302) FROM platform.case_task_events
    WHERE case_task_id = :'qa_own' AND new_status = 'cancelled'), 'clearing records the curator who cleared it');

-- ---------------------------------------------------------------------------
-- 2 and 3. Completion result, returning, refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.qa_step(2, 501, 'Отправить анкету', (SELECT d FROM qa_today) + 5, 904);
SELECT pg_temp.qa_open_step(501) AS qa_task \gset
SELECT pg_temp.qa_assert(pg_temp.qa_result(2, 501, :'qa_task') IS NULL, 'an open task has no result');
SELECT pg_temp.qa_assert(pg_temp.qa_status(2, :'qa_task', 'done', 'Анкета отправлена, ждём паспорт', 905) = 'ok', 'the curator completes it');
SELECT pg_temp.qa_assert((SELECT next_action IS NULL FROM platform.student_cases WHERE id = pg_temp.qa_id(501)), 'the step is cleared');
SELECT pg_temp.qa_result(2, 501, :'qa_task')::TEXT AS qa_first \gset
SELECT pg_temp.qa_assert((:'qa_first'::JSONB) ->> 'result' = 'Анкета отправлена, ждём паспорт'
  AND (:'qa_first'::JSONB) ->> 'completed_by' = 'QA Curator A' AND (:'qa_first'::JSONB) ->> 'completed_at' IS NOT NULL,
  'the result, who and when: ' || :'qa_first');

SELECT pg_temp.qa_as(3);
SET LOCAL ROLE authenticated;
SELECT pg_temp.qa_assert(pg_temp.qa_error(format('SELECT platform.staff_case_task_result_v1(%L, %L, %L)',
  pg_temp.qa_id(1), pg_temp.qa_id(501), :'qa_task')) = '42501', 'another curator cannot read the result');
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);
SET LOCAL ROLE anon;
SELECT pg_temp.qa_assert(pg_temp.qa_error(format('SELECT platform.staff_case_task_result_v1(%L, %L, %L)',
  pg_temp.qa_id(1), pg_temp.qa_id(501), :'qa_task')) = '42501', 'anon has no door at all');
RESET ROLE;
SELECT pg_temp.qa_assert(pg_temp.qa_status(3, :'qa_task', 'open', 'Возвращена в работу', 906) = '42501',
  'another curator cannot return it');
SELECT pg_temp.qa_assert((SELECT status = 'done' FROM platform.case_tasks WHERE id = :'qa_task'), 'and nothing changed');

SELECT admissions_version AS qa_before FROM platform.student_cases WHERE id = pg_temp.qa_id(501) \gset
SELECT pg_temp.qa_assert(pg_temp.qa_status(2, :'qa_task', 'open', 'Возвращена в работу', 907) = 'ok', 'the curator returns it');
SELECT pg_temp.qa_assert((SELECT next_action = 'Отправить анкету' AND next_action_due_on = (SELECT d FROM qa_today) + 5
    AND admissions_version = :qa_before + 1 FROM platform.student_cases WHERE id = pg_temp.qa_id(501))
  AND (SELECT status = 'open' AND task_type = 'next_step' FROM platform.case_tasks WHERE id = :'qa_task'),
  'the returned task is the case step again');
SELECT pg_temp.qa_step(2, 501, 'Отправить анкету и паспорт', (SELECT d FROM qa_today) + 5, 908);
SELECT pg_temp.qa_assert((SELECT title = 'Отправить анкету и паспорт' FROM platform.case_tasks WHERE id = :'qa_task')
  AND (SELECT count(*) = 1 FROM platform.case_tasks WHERE student_case_id = pg_temp.qa_id(501) AND task_type = 'next_step'
    AND status = 'open'), 'changing the step changes the returned task, no second one');

SELECT pg_temp.qa_assert(pg_temp.qa_status(2, :'qa_task', 'done', 'Паспорт получен', 909) = 'ok', 'completed again');
SELECT pg_temp.qa_assert(pg_temp.qa_result(2, 501, :'qa_task') ->> 'result' = 'Паспорт получен', 'the latest result');
SELECT pg_temp.qa_assert(jsonb_array_length(pg_temp.qa_result(2, 501, :'qa_task') -> 'earlier') = 1
  AND pg_temp.qa_result(2, 501, :'qa_task') -> 'earlier' -> 0 ->> 'result' = 'Анкета отправлена, ждём паспорт',
  'the earlier completion keeps its own result');

SELECT pg_temp.qa_step(2, 501, 'Подать заявку', (SELECT d FROM qa_today) + 7, 910);
SELECT pg_temp.qa_open_step(501) AS qa_next \gset
SELECT pg_temp.qa_assert(pg_temp.qa_status(2, :'qa_task', 'open', 'Возвращена в работу', 911) = 'ok', 'returned beside a new step');
SELECT pg_temp.qa_assert((SELECT status = 'open' AND task_type = 'follow_up' FROM platform.case_tasks WHERE id = :'qa_task')
  AND (SELECT status = 'open' AND task_type = 'next_step' FROM platform.case_tasks WHERE id = :'qa_next')
  AND (SELECT next_action = 'Подать заявку' AND next_action_due_on = (SELECT d FROM qa_today) + 7
    FROM platform.student_cases WHERE id = pg_temp.qa_id(501)),
  'the returned task is an ordinary one and the current step is untouched');

SELECT pg_temp.qa_assert(pg_temp.qa_status(1, :'qa_next', 'done', NULL, 912) = 'ok', 'the administrator completes without text');
SELECT pg_temp.qa_result(1, 501, :'qa_next')::TEXT AS qa_silent \gset
SELECT pg_temp.qa_assert((:'qa_silent'::JSONB) -> 'result' = 'null'::JSONB AND (:'qa_silent'::JSONB) ->> 'completed_by' = 'QA Admin',
  'a completion without text has no result: ' || :'qa_silent');

-- A task cancelled by mistake is returned the same way.
SELECT pg_temp.qa_step(2, 501, 'Оплатить взнос', (SELECT d FROM qa_today) + 4, 913);
SELECT pg_temp.qa_open_step(501) AS qa_mistake \gset
SELECT pg_temp.qa_assert(pg_temp.qa_status(2, :'qa_mistake', 'cancelled', 'Поставлена по ошибке', 914) = 'ok', 'the curator cancels their task');
SELECT pg_temp.qa_assert((SELECT next_action IS NULL FROM platform.student_cases WHERE id = pg_temp.qa_id(501)), 'its step is cleared');
SELECT pg_temp.qa_assert(pg_temp.qa_status(2, :'qa_mistake', 'open', 'Возвращена в работу', 915) = 'ok', 'and returns it');
SELECT pg_temp.qa_assert((SELECT next_action = 'Оплатить взнос' FROM platform.student_cases WHERE id = pg_temp.qa_id(501)),
  'it is the step again');

-- Curator C may create and complete tasks but not set the case step: a returned step task must not become the step.
SELECT pg_temp.qa_as(4) \g /dev/null
SET LOCAL ROLE authenticated;
SELECT pg_temp.qa_assert(pg_temp.qa_error(format('SELECT platform.set_case_next_action_v1(%L, %L, %L, %L, %L, %L)',
  pg_temp.qa_id(1), pg_temp.qa_id(504), 0, 'Собрать справки', (SELECT d FROM qa_today) + 3, pg_temp.qa_id(916))) = '42501',
  'without case.route.manage the step cannot be set');
SELECT platform.create_case_task(pg_temp.qa_id(1), pg_temp.qa_id(504), 'next_step', 'Собрать справки', pg_temp.qa_id(304),
  'normal', NULL, (SELECT d FROM qa_today) + 3, 'open', FALSE, 0, pg_temp.qa_id(917)) ->> 'case_task_id' AS qa_plain \gset
RESET ROLE;
SELECT pg_temp.qa_assert(pg_temp.qa_status(4, :'qa_plain', 'done', 'Справки собраны', 918) = 'ok', 'they complete their task');
SELECT pg_temp.qa_assert(pg_temp.qa_status(4, :'qa_plain', 'open', 'Возвращена в работу', 919) = 'ok', 'and return it');
SELECT pg_temp.qa_assert((SELECT next_action IS NULL AND next_action_due_on IS NULL
    FROM platform.student_cases WHERE id = pg_temp.qa_id(504))
  AND (SELECT status = 'open' AND task_type = 'follow_up' FROM platform.case_tasks WHERE id = :'qa_plain'),
  'the returned task is an ordinary one and the case gets no step');

\echo QA_TASKS_SUITE_PASSED
ROLLBACK;
