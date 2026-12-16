\set ON_ERROR_STOP on
-- Boundary suite for migration 450: the case «Следующий шаг» is a task; «просрочено» only on a task (owner, 16.12.2026).
-- Runs on the real chain right after 450 inside one transaction that is rolled back; synthetic organization, staff and cases
-- (invented names). Proves:
--  1. setting a step through platform.set_case_next_action_v1 makes ONE open task for the curator (or, when the curator
--     cannot take tasks, for the responsible administrator); changing it updates the same task; clearing cancels it;
--  2. completing / cancelling the step's task by the real task command clears the step and bumps admissions_version; moving
--     the task's day moves the step's date; a step set again makes a new task;
--  3. the backfill loop is idempotent and skips closed cases and cases without a step;
--  4. admissions_attention_flags: 'overdue' comes from an open task past due only, not from a past step date and not from a
--     past application deadline;
--  5. the deadline watch: an application deadline in 5 days and a passed one give a task due on the deadline day, one in 20
--     days gives none; the next_step_overdue reason is gone; repeated runs create nothing new.
BEGIN;

DO $a450_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a450_auth_role$;

CREATE FUNCTION pg_temp.t450_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('45000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.t450_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A450: %', message; END IF;
END
$$;
CREATE TEMP TABLE t450_today AS SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bishkek')::DATE AS d;
GRANT SELECT ON t450_today TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION pg_temp.t450_id(INTEGER), pg_temp.t450_assert(BOOLEAN, TEXT) TO authenticated, service_role;

\echo A450_CASE_STEP_IS_TASK_SUITE_START

-- Fixture: 1 admin (system admin: the responsible one), 3 curator, 4 a blocked former curator.
CREATE TEMP TABLE t450_actors(n INTEGER, role platform.business_role, st platform.membership_status);
INSERT INTO t450_actors VALUES (1, 'admin', 'active'), (3, 'curator', 'active'), (4, 'curator', 'active');
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.t450_id(1), 'T450 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.t450_id(100 + n), 't450-' || n || '@example.invalid', '{}'::JSONB FROM t450_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.t450_id(200 + n), pg_temp.t450_id(100 + n), 'T450 Actor ' || n, 'active', 1 FROM t450_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.t450_id(300 + a.n), pg_temp.t450_id(1), pg_temp.t450_id(200 + a.n), 'active', a.role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM t450_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.t450_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.t450_id(401), pg_temp.t450_id(1), 'organization', pg_temp.t450_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.t450_id(1), pg_temp.t450_id(301), pg_temp.t450_id(401), 1, 1, TRUE, 'system', 'T450 synthetic scope', pg_temp.t450_id(601)),
  (pg_temp.t450_id(1), pg_temp.t450_id(303), pg_temp.t450_id(401), 1, 1, TRUE, 'system', 'T450 synthetic scope', pg_temp.t450_id(603));
UPDATE platform.organization_memberships SET status = 'blocked' WHERE id = pg_temp.t450_id(304);

INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.t450_id(500 + (k - 700)), pg_temp.t450_id(1), 'student_case', pg_temp.t450_id(k), 1 FROM generate_series(701, 710) AS k;
-- Cases (triggers off for the fixture: nothing of 450 runs while they are inserted).
--  701 curator 303, no step      702 curator 303, step with a date (backfill)   703 curator 304 (blocked), no step
--  704 closed, step (backfill skips)   705 curator 303, past step + past application deadline, no task
--  706 curator 303, application deadline in 5 days   707 application deadline in 20 days
--  708 curator 303, application deadline yesterday   709 curator 303, step without a date (backfill)
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, intake, operational_stage, state, handoff_at,
  closed_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage, next_action, next_action_due_on,
  created_at, updated_at)
SELECT pg_temp.t450_id(c.n), pg_temp.t450_id(1), pg_temp.t450_id(301),
  CASE WHEN c.n = 703 THEN pg_temp.t450_id(304) ELSE pg_temp.t450_id(303) END,
  't450-case-' || c.n, 'T450 Студент ' || c.n, 'China', 'bachelor', 'CN', '2027-09', 'intake',
  CASE WHEN c.n = 704 THEN 'closed' ELSE 'active' END::platform.student_case_state,
  clock_timestamp() - INTERVAL '30 days', CASE WHEN c.n = 704 THEN clock_timestamp() - INTERVAL '2 days' END,
  pg_temp.t450_id(500 + (c.n - 700)), 1, 'CN', 'documents', c.step,
  CASE WHEN c.step IS NOT NULL THEN (SELECT d FROM t450_today) + c.due END,
  clock_timestamp() - INTERVAL '31 days', clock_timestamp() - INTERVAL '1 hour'
FROM (VALUES
  (701, NULL::TEXT, NULL::INTEGER), (702, 'Позвонить студенту', 4), (703, NULL, NULL), (704, 'Закрытое дело', 4),
  (705, 'Старый шаг', -3), (706, NULL, NULL), (707, NULL, NULL), (708, NULL, NULL), (709, 'Шаг без даты', NULL)) AS c(n, step, due);
INSERT INTO platform.university_applications (id, organization_id, student_case_id, institution_name, program_name, status,
  latest_evidence_reference, created_by_membership_id, university_deadline_on)
SELECT pg_temp.t450_id(800 + a.n), pg_temp.t450_id(1), pg_temp.t450_id(a.n), 'Fictional University ' || a.n, 'Program', 'preparation',
  NULL, pg_temp.t450_id(301), (SELECT d FROM t450_today) + a.due
FROM (VALUES (705, -2), (706, 5), (707, 20), (708, -1)) AS a(n, due);
SET LOCAL session_replication_role = origin;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t450_id(101),
  'claims', jsonb_build_object('sub', pg_temp.t450_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS t450_admin \gset
SELECT pg_temp.t450_assert(platform_private.ai_agents_responsible(pg_temp.t450_id(1)) = pg_temp.t450_id(301), 'fixture: the administrator is the responsible one');

-- ---------------------------------------------------------------------------
-- 3. Backfill loop (first, while the fixture steps have no tasks): idempotent, closed cases and cases without a step skipped.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.t450_backfill() RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT c.id FROM platform.student_cases c WHERE c.state = 'active' AND c.next_action IS NOT NULL ORDER BY c.created_at, c.id LOOP
    PERFORM platform_private.case_step_task_sync(r.id);
  END LOOP;
END
$$;
SELECT pg_temp.t450_assert((SELECT count(*) = 0 FROM platform.case_tasks WHERE task_type = 'next_step' AND organization_id = pg_temp.t450_id(1)),
  'no step task of this organization before the backfill, got ' || (SELECT count(*)::TEXT FROM platform.case_tasks WHERE task_type = 'next_step'));
SELECT pg_temp.t450_backfill();
SELECT pg_temp.t450_backfill();
SELECT pg_temp.t450_assert(
  (SELECT count(*) = 3 FROM platform.case_tasks WHERE task_type = 'next_step' AND status = 'open' AND organization_id = pg_temp.t450_id(1))
  AND (SELECT count(*) = 1 FROM platform.case_tasks WHERE task_type = 'next_step' AND student_case_id = pg_temp.t450_id(702)
    AND title = 'Позвонить студенту' AND due_on = (SELECT d FROM t450_today) + 4 AND NOT student_visible)
  AND (SELECT count(*) = 1 FROM platform.case_tasks WHERE task_type = 'next_step' AND student_case_id = pg_temp.t450_id(709) AND due_on IS NULL)
  AND NOT EXISTS (SELECT 1 FROM platform.case_tasks WHERE task_type = 'next_step' AND student_case_id = pg_temp.t450_id(704))
  AND (SELECT count(*) = 3 FROM platform.case_task_events e JOIN platform.case_tasks t ON t.id = e.case_task_id
    WHERE t.task_type = 'next_step' AND e.new_status = 'open' AND t.organization_id = pg_temp.t450_id(1)),
  'the backfill makes one open task for each active case with a step (702, 705, 709), twice is the same, a closed case none, each with its event');
UPDATE platform.case_tasks SET status = 'cancelled' WHERE task_type = 'next_step' AND student_case_id = pg_temp.t450_id(709);
-- The task of 709 was cancelled by hand: the trigger cleared that step.
SELECT pg_temp.t450_assert((SELECT next_action IS NULL AND next_action_due_on IS NULL FROM platform.student_cases WHERE id = pg_temp.t450_id(709)),
  'cancelling a step task clears the step of the case');

-- ---------------------------------------------------------------------------
-- 1. The real command: set / change / clear.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'t450_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_case_next_action_v1(pg_temp.t450_id(1), pg_temp.t450_id(701),
  (SELECT admissions_version FROM platform.student_cases WHERE id = pg_temp.t450_id(701)),
  '  Собрать документы  ', (SELECT d FROM t450_today) + 3, pg_temp.t450_id(901)) AS t450_r1 \gset
RESET ROLE;
SELECT pg_temp.t450_assert(
  (SELECT count(*) = 1 FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step')
  AND (SELECT status = 'open' AND title = 'Собрать документы' AND due_on = (SELECT d FROM t450_today) + 3 AND NOT student_visible
         AND assignee_membership_id IN (pg_temp.t450_id(303), pg_temp.t450_id(301))
       FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step')
  AND (:'t450_r1'::JSONB ->> 'next_action') = 'Собрать документы',
  'setting a step makes one open task with the step text and date');
SELECT assignee_membership_id = pg_temp.t450_id(303) AS t450_to_curator FROM platform.case_tasks
  WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step' \gset
\echo curator_took_the_task=:t450_to_curator

SET LOCAL request.jwt.claims TO :'t450_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_case_next_action_v1(pg_temp.t450_id(1), pg_temp.t450_id(701),
  (SELECT admissions_version FROM platform.student_cases WHERE id = pg_temp.t450_id(701)),
  'Позвонить родителям', (SELECT d FROM t450_today) + 6, pg_temp.t450_id(902)) AS t450_r2 \gset
RESET ROLE;
SELECT pg_temp.t450_assert(
  (SELECT count(*) = 1 FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step')
  AND (SELECT status = 'open' AND title = 'Позвонить родителям' AND due_on = (SELECT d FROM t450_today) + 6
       FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step'),
  'changing the step updates the same task, no second one');

SET LOCAL request.jwt.claims TO :'t450_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_case_next_action_v1(pg_temp.t450_id(1), pg_temp.t450_id(701),
  (SELECT admissions_version FROM platform.student_cases WHERE id = pg_temp.t450_id(701)), NULL, NULL, pg_temp.t450_id(903)) AS t450_r3 \gset
RESET ROLE;
SELECT pg_temp.t450_assert(
  (SELECT count(*) = 0 FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step' AND status = 'open')
  AND (SELECT count(*) = 1 FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step' AND status = 'cancelled')
  AND (SELECT next_action IS NULL FROM platform.student_cases WHERE id = pg_temp.t450_id(701)),
  'clearing the step cancels its task');

-- A curator who cannot take tasks: the responsible administrator gets it.
SET LOCAL request.jwt.claims TO :'t450_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_case_next_action_v1(pg_temp.t450_id(1), pg_temp.t450_id(703),
  (SELECT admissions_version FROM platform.student_cases WHERE id = pg_temp.t450_id(703)),
  'Шаг без куратора', (SELECT d FROM t450_today) + 2, pg_temp.t450_id(904)) AS t450_r4 \gset
RESET ROLE;
SELECT pg_temp.t450_assert(
  (SELECT assignee_membership_id = pg_temp.t450_id(301) FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(703) AND task_type = 'next_step' AND status = 'open'),
  'a curator who cannot take tasks: the step task goes to the responsible administrator');

-- ---------------------------------------------------------------------------
-- 2. Task -> step, with the real task command.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'t450_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_case_next_action_v1(pg_temp.t450_id(1), pg_temp.t450_id(701),
  (SELECT admissions_version FROM platform.student_cases WHERE id = pg_temp.t450_id(701)),
  'Отправить анкету', (SELECT d FROM t450_today) + 5, pg_temp.t450_id(905)) AS t450_r5 \gset
RESET ROLE;
SELECT pg_temp.t450_assert((SELECT count(*) = 2 FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step')
  AND (SELECT count(*) = 1 FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step' AND status = 'open'),
  'a step set again after a clear makes a new task (the cancelled one stays as history)');
SELECT id::TEXT AS t450_task, version::TEXT AS t450_task_version, assignee_membership_id::TEXT AS t450_task_assignee
  FROM platform.case_tasks WHERE student_case_id = pg_temp.t450_id(701) AND task_type = 'next_step' AND status = 'open' \gset
-- A new day through the task command moves the step's date.
SET LOCAL request.jwt.claims TO :'t450_admin';
SET LOCAL ROLE authenticated;
SELECT platform.change_case_task(pg_temp.t450_id(1), :'t450_task'::UUID, 'open', :'t450_task_assignee'::UUID, 'normal', NULL,
  (SELECT d FROM t450_today) + 9, FALSE, :t450_task_version::BIGINT, pg_temp.t450_id(906), 'T450 move the day') AS t450_move \gset
RESET ROLE;
SELECT pg_temp.t450_assert(
  (SELECT next_action_due_on = (SELECT d FROM t450_today) + 9 AND next_action = 'Отправить анкету' FROM platform.student_cases WHERE id = pg_temp.t450_id(701)),
  'a new day on the step task moves the date of the step');
SELECT version::TEXT AS t450_task_version, admissions_version::TEXT AS t450_case_version
  FROM platform.case_tasks t JOIN platform.student_cases c ON c.id = t.student_case_id WHERE t.id = :'t450_task'::UUID \gset
SET LOCAL request.jwt.claims TO :'t450_admin';
SET LOCAL ROLE authenticated;
SELECT platform.change_case_task(pg_temp.t450_id(1), :'t450_task'::UUID, 'done', :'t450_task_assignee'::UUID, 'normal', NULL,
  (SELECT d FROM t450_today) + 9, FALSE, :t450_task_version::BIGINT, pg_temp.t450_id(907), 'T450 done') AS t450_done \gset
RESET ROLE;
SELECT pg_temp.t450_assert(
  (SELECT next_action IS NULL AND next_action_due_on IS NULL AND admissions_version = :t450_case_version::BIGINT + 1
   FROM platform.student_cases WHERE id = pg_temp.t450_id(701))
  AND (SELECT status = 'done' FROM platform.case_tasks WHERE id = :'t450_task'::UUID),
  'completing the step task through the task command clears the step and bumps admissions_version by one');

-- ---------------------------------------------------------------------------
-- 4. Flags: 'overdue' only from an open task past due.
-- ---------------------------------------------------------------------------
-- 705: its backfilled step task is open and past due, so the flag is raised by the TASK.
SELECT pg_temp.t450_assert('overdue' = ANY (platform_private.admissions_attention_flags(pg_temp.t450_id(705))),
  'a step task past due raises the overdue flag');
-- 710: a past step date and a past application deadline, but no task (inserted after the backfill, triggers off).
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, intake, operational_stage, state, handoff_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, next_action, next_action_due_on, created_at, updated_at)
VALUES (pg_temp.t450_id(710), pg_temp.t450_id(1), pg_temp.t450_id(301), pg_temp.t450_id(303), 't450-case-710', 'T450 Студент 710',
  'China', 'bachelor', 'CN', '2027-09', 'intake', 'active', clock_timestamp() - INTERVAL '30 days', pg_temp.t450_id(510), 1, 'CN',
  'documents', 'Просроченный шаг без задачи', (SELECT d FROM t450_today) - 3, clock_timestamp() - INTERVAL '31 days', clock_timestamp());
INSERT INTO platform.university_applications (id, organization_id, student_case_id, institution_name, program_name, status,
  latest_evidence_reference, created_by_membership_id, university_deadline_on)
VALUES (pg_temp.t450_id(810), pg_temp.t450_id(1), pg_temp.t450_id(710), 'Fictional University 710', 'Program', 'preparation', NULL,
  pg_temp.t450_id(301), (SELECT d FROM t450_today) - 2);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.t450_assert(
  NOT ('overdue' = ANY (platform_private.admissions_attention_flags(pg_temp.t450_id(710))))
  AND EXISTS (SELECT 1 FROM platform_private.admissions_deadline_rows(pg_temp.t450_id(710)) d WHERE d.deadline < (SELECT d FROM t450_today)),
  'a past step date and a past application deadline do not raise the overdue flag without a task');
INSERT INTO platform.case_tasks (id, organization_id, student_case_id, task_type, title, assignee_membership_id, status, created_by_membership_id, due_on)
  VALUES (pg_temp.t450_id(951), pg_temp.t450_id(1), pg_temp.t450_id(710), 'admissions', 'T450 overdue task', pg_temp.t450_id(303), 'open',
    pg_temp.t450_id(301), (SELECT d FROM t450_today) - 1);
SELECT pg_temp.t450_assert('overdue' = ANY (platform_private.admissions_attention_flags(pg_temp.t450_id(710))),
  'an open task past due raises the overdue flag');
UPDATE platform.case_tasks SET status = 'done' WHERE id = pg_temp.t450_id(951);
SELECT pg_temp.t450_assert(NOT ('overdue' = ANY (platform_private.admissions_attention_flags(pg_temp.t450_id(710)))),
  'a done task no longer does');

-- ---------------------------------------------------------------------------
-- 5. The deadline watch.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t450_assert(
  NOT EXISTS (SELECT 1 FROM platform_private.case_deadline_watch_rows(pg_temp.t450_id(1), (SELECT d FROM t450_today)) WHERE reason_code = 'next_step_overdue')
  AND (SELECT count(*) = 4 FROM platform_private.case_deadline_watch_rows(pg_temp.t450_id(1), (SELECT d FROM t450_today)) WHERE reason_code = 'deadline_due'
    AND case_id IN (pg_temp.t450_id(705), pg_temp.t450_id(706), pg_temp.t450_id(708), pg_temp.t450_id(710)))
  AND NOT EXISTS (SELECT 1 FROM platform_private.case_deadline_watch_rows(pg_temp.t450_id(1), (SELECT d FROM t450_today)) WHERE case_id = pg_temp.t450_id(707)),
  'application deadlines in 5 days and passed ones are rows; the one in 20 days is not; no next_step_overdue rows');
SELECT detail AS t450_detail FROM platform_private.case_deadline_watch_rows(pg_temp.t450_id(1), (SELECT d FROM t450_today))
  WHERE case_id = pg_temp.t450_id(706) AND reason_code = 'deadline_due' \gset
SELECT pg_temp.t450_assert(:'t450_detail' = '«подача заявки · Fictional University 706»', 'the row names the deadline and the university: ' || :'t450_detail');
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims TO '{"role":"service_role"}';
SELECT platform.case_deadline_watch_run_v1(pg_temp.t450_id(1), (SELECT d FROM t450_today), FALSE) AS t450_run1 \gset
SELECT platform.case_deadline_watch_run_v1(pg_temp.t450_id(1), (SELECT d FROM t450_today), FALSE) AS t450_run2 \gset
RESET ROLE;
SELECT pg_temp.t450_assert(
  (:'t450_run1'::JSONB -> 'by_reason' -> 'deadline_due' ->> 'created') = '4'
  AND NOT (:'t450_run1'::JSONB -> 'by_reason') ? 'next_step_overdue'
  AND (:'t450_run2'::JSONB ->> 'created') = '0'
  AND (SELECT count(*) = 4 FROM platform.case_tasks WHERE organization_id = pg_temp.t450_id(1) AND task_type = 'deadline_watch' AND title LIKE 'Срок заявки или визы — %'),
  'the watch makes four deadline tasks once: ' || :'t450_run1');
SELECT pg_temp.t450_assert(
  (SELECT title = 'Срок заявки или визы — «подача заявки · Fictional University 706»: ' || to_char((SELECT d FROM t450_today) + 5, 'DD.MM.YYYY')
     AND due_on = (SELECT d FROM t450_today) + 5 AND priority = 'normal' AND status = 'open'
   FROM platform.case_tasks WHERE task_type = 'deadline_watch' AND student_case_id = pg_temp.t450_id(706))
  AND (SELECT due_on = (SELECT d FROM t450_today) - 1 AND priority = 'high'
   FROM platform.case_tasks WHERE task_type = 'deadline_watch' AND student_case_id = pg_temp.t450_id(708)),
  'the task title, the due day (the deadline itself) and the priority');
SELECT pg_temp.t450_assert('overdue' = ANY (platform_private.admissions_attention_flags(pg_temp.t450_id(708)))
  AND NOT ('overdue' = ANY (platform_private.admissions_attention_flags(pg_temp.t450_id(706)))),
  'the passed deadline became an overdue task and raises the flag; the one in 5 days does not yet');

\echo A450_CASE_STEP_IS_TASK_SUITE_PASSED
ROLLBACK;
