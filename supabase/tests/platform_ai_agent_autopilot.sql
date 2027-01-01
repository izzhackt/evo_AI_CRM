\set ON_ERROR_STOP on
-- Boundary suite for the curator auto mode («Авторежим», 31.12.2026). Runs on the real chain right after the migration inside one
-- transaction that is rolled back. Synthetic data only; no provider, no real person.
--
-- Proves:
--  1. off by default; only the system administrator switches it; quiet hours and Sunday do nothing; a disabled agent does nothing;
--  2. «вхолостую» writes a journal of what it would do and nothing else; one pass a day;
--  3. «включён»: one reminder to the student (with the document names), curator tasks for what waits for them, a pending stage
--     proposal; a student without consent gets a task instead of a message; other directions and closed cases are never touched;
--     no second reminder within 3 days, no duplicate task, at most 20 reminders a day, even across mode switches, the longest
--     waiting first; no reminder to a portal that is not open, over an unanswered question, for a case taken off the board,
--     for contracts or visa papers too early, or a second one to the same student; three reminders without a change hand over
--     to the curator;
--  4. an agent run started by the auto mode never sends by itself (draft even with «Авто» on), reaches only the cases it was
--     given, loses its writing tools when the auto mode is switched off, and cannot start once it is off;
--  5. rights: a curator sees only their own agent and own cases, today's numbers only; anon and service_role cannot call the
--     staff functions and authenticated cannot call the job function.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo AUTOPILOT_SUITE_START

CREATE FUNCTION pg_temp.ap_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.ap_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'AUTOPILOT: %', message; END IF;
END
$$;
CREATE TEMP TABLE ap_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN, claims TEXT);
GRANT SELECT ON ap_actors TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.ap_id(INTEGER), pg_temp.ap_assert(BOOLEAN, TEXT) TO authenticated, service_role;

-- The job's call as the service role: the answer or {error, message}.
CREATE FUNCTION pg_temp.ap_service(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_claims TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(v_claims, ''), TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.ap_run(p_agent TEXT, p_now TIMESTAMPTZ) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ap_service(format('SELECT platform.ai_agent_autopilot_run_v1(%L, %L, %L)', pg_temp.ap_id(1), p_agent, p_now))
$$;
-- A staff function as the given actor: the answer or {error, message}.
CREATE FUNCTION pg_temp.ap_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_claims TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT a.claims FROM ap_actors a WHERE a.n = p_actor), TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(v_claims, ''), TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.ap_mode(p_actor INTEGER, p_mode TEXT, p_request INTEGER, p_agent TEXT DEFAULT 'curator-cn')
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ap_staff(p_actor, format('SELECT platform.ai_agent_autopilot_set_v1(%L, %L, %L, %L)', pg_temp.ap_id(1),
    p_agent, p_mode, pg_temp.ap_id(p_request)))
$$;
CREATE FUNCTION pg_temp.ap_tasks(p_case INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(t.title, ' | ' ORDER BY t.title), '') FROM platform.case_tasks t
  WHERE t.student_case_id = pg_temp.ap_id(p_case) AND t.task_type = 'autopilot'
$$;
CREATE FUNCTION pg_temp.ap_messages(p_case INTEGER) RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT count(*) FROM platform.case_chat_messages m WHERE m.student_case_id = pg_temp.ap_id(p_case)
$$;

-- Tuesday of next week, 12:00 in Bishkek: every age below is counted from it.
SELECT (date_trunc('week', (clock_timestamp() AT TIME ZONE 'Asia/Bishkek') + INTERVAL '7 days') + INTERVAL '1 day 12 hours')
  AT TIME ZONE 'Asia/Bishkek' AS ap_now \gset

-- ---------------------------------------------------------------------------
-- Fixture. 1 Admin, 2 Curator of China (own cases, direction CN), 6 Student with portal and consent, 7 Student who declined AI,
-- 9..12 and 720..741 one student each with consent. Cases: 701 CN documents missing and returned (student 6); 702 MY;
-- 703 CN declined student; 704 CN closed; 705 CN without a student: a submitted document, no university; 706 CN: the
-- student waits for an answer, application without a decision; 707 CN all documents approved with a university; 708 CN
-- silent; 709 the portal was never opened; 710 the student's account is blocked; 711 taken off the board; 712 an unanswered
-- question and missing documents; 713 documents of several stages; 714 a second case of the same student; 715 another
-- person's case. 720..741: 22 more CN cases (the daily cap).
-- ---------------------------------------------------------------------------
INSERT INTO ap_actors(n, coarse, sysadmin) VALUES (1, 'admin', TRUE), (2, 'curator', FALSE), (6, 'student', FALSE),
  (7, 'student', FALSE), (9, 'student', FALSE), (10, 'student', FALSE), (11, 'student', FALSE), (12, 'student', FALSE);
INSERT INTO ap_actors(n, coarse, sysadmin) SELECT k, 'student', FALSE FROM generate_series(720, 741) k;
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.ap_id(1), 'A514 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.ap_id(100 + n), 'a514-' || n || '@example.invalid', '{}'::JSONB FROM ap_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.ap_id(200 + n), pg_temp.ap_id(100 + n), 'A514 Actor ' || n, 'active', 1 FROM ap_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.ap_id(300 + a.n), pg_temp.ap_id(1), pg_temp.ap_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin
  FROM ap_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.ap_id(401), pg_temp.ap_id(1), 'organization', pg_temp.ap_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
VALUES (pg_temp.ap_id(1), pg_temp.ap_id(301), pg_temp.ap_id(401), 1, 1, TRUE, 'system', 'A514 synthetic organization scope',
  pg_temp.ap_id(601));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.ap_id(1000 + k), pg_temp.ap_id(1), 'student_case', pg_temp.ap_id(k), 1
  FROM (SELECT k FROM generate_series(701, 715) k UNION ALL SELECT k FROM generate_series(720, 741) k) x;

SELECT platform_private.ai_agents_ensure_rows(pg_temp.ap_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.ap_id(1) AND key = 'curator-cn';

SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.student_ai_consents (organization_id, auth_user_id, status, policy_version, source)
  SELECT pg_temp.ap_id(1), pg_temp.ap_id(100 + a.n), CASE WHEN a.n = 7 THEN 'declined' ELSE 'granted' END,
    platform_private.student_ai_consent_policy_version(), 'portal_web'
  FROM ap_actors a WHERE a.coarse = 'student';
INSERT INTO platform.staff_direction_assignments (organization_id, membership_id, direction_code)
  VALUES (pg_temp.ap_id(1), pg_temp.ap_id(302), 'CN');
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, portal_activated_at,
  current_curator_membership_id, responsible_sales_membership_id, source_key, student_display_name, target_country,
  target_degree, operational_stage, state, handoff_at, closed_at, current_scope_id, current_scope_version, admissions_direction,
  pipeline_stage, created_at, updated_at)
SELECT pg_temp.ap_id(f.k), pg_temp.ap_id(1),
  CASE WHEN f.student IS NOT NULL THEN pg_temp.ap_id(300 + f.student) END,
  CASE WHEN f.student IS NOT NULL THEN clock_timestamp() END, pg_temp.ap_id(302), pg_temp.ap_id(301), 'synthetic:a514:' || f.k,
  'A514 Student ' || f.k, f.direction, 'bachelor', 'contract_confirmed', f.state::platform.student_case_state, clock_timestamp(),
  CASE WHEN f.state = 'closed' THEN clock_timestamp() END, pg_temp.ap_id(1000 + f.k), 1, f.direction, 'documents',
  :'ap_now'::TIMESTAMPTZ - make_interval(days => f.created), :'ap_now'::TIMESTAMPTZ - make_interval(days => f.updated)
FROM (VALUES (701, 'CN', 'active', 6, 2, 1), (702, 'MY', 'active', 6, 30, 11), (703, 'CN', 'active', 7, 2, 1),
  (704, 'CN', 'closed', 6, 30, 11), (705, 'CN', 'active', NULL::INTEGER, 8, 1), (706, 'CN', 'active', 6, 2, 1),
  (707, 'CN', 'active', 6, 30, 1), (708, 'CN', 'active', NULL, 30, 11), (709, 'CN', 'active', 9, 2, 1),
  (710, 'CN', 'active', 10, 2, 1), (711, 'CN', 'active', 6, 2, 1), (712, 'CN', 'active', 11, 2, 1),
  (713, 'CN', 'active', 12, 2, 1), (714, 'CN', 'active', 12, 2, 1), (715, 'CN', 'active', NULL, 2, 1))
  AS f(k, direction, state, student, created, updated);
UPDATE platform.student_cases SET portal_activated_at = NULL WHERE id = pg_temp.ap_id(709);
UPDATE platform.profiles SET status = 'blocked' WHERE id = pg_temp.ap_id(210);
UPDATE platform.student_cases SET pipeline_hidden_at = clock_timestamp() WHERE id = pg_temp.ap_id(711);
UPDATE platform.student_cases SET current_curator_membership_id = pg_temp.ap_id(301) WHERE id = pg_temp.ap_id(715);
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, portal_activated_at,
  current_curator_membership_id, responsible_sales_membership_id, source_key, student_display_name, target_country,
  target_degree, operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction,
  pipeline_stage, created_at, updated_at)
SELECT pg_temp.ap_id(k), pg_temp.ap_id(1), pg_temp.ap_id(300 + k), clock_timestamp(), pg_temp.ap_id(302),
  pg_temp.ap_id(301), 'synthetic:a514:' || k, 'A514 Student ' || k, 'CN', 'bachelor', 'contract_confirmed', 'active', clock_timestamp(),
  pg_temp.ap_id(1000 + k), 1, 'CN', 'documents', :'ap_now'::TIMESTAMPTZ - INTERVAL '1 day',
  :'ap_now'::TIMESTAMPTZ - INTERVAL '1 day'
FROM generate_series(720, 741) k;
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label,
  group_label, intent_kind, current_version_id, current_version_no, created_at, updated_at)
SELECT pg_temp.ap_id(f.slot), pg_temp.ap_id(1), pg_temp.ap_id(f.kase), f.status::platform.document_slot_status,
  pg_temp.ap_id(302), f.label, 'Личные', 'custom', CASE WHEN f.status <> 'required' THEN pg_temp.ap_id(f.slot + 100) END,
  CASE WHEN f.status <> 'required' THEN 1 END, :'ap_now'::TIMESTAMPTZ - make_interval(days => f.age),
  :'ap_now'::TIMESTAMPTZ - make_interval(days => f.age)
FROM (VALUES (1301, 701, 'required', 'Аттестат', 6), (1302, 701, 'correction_required', 'Паспорт', 3),
  (1303, 702, 'required', 'Паспорт МУ', 9), (1304, 703, 'required', 'Медсправка', 6), (1305, 704, 'required', 'Закрытый', 9),
  (1306, 705, 'submitted', 'Выписка', 3), (1307, 707, 'approved', 'Диплом', 5)) AS f(slot, kase, status, label, age);
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label,
  group_label, intent_kind, created_at, updated_at)
SELECT pg_temp.ap_id(1500 + k), pg_temp.ap_id(1), pg_temp.ap_id(k), 'required', pg_temp.ap_id(302), 'Фото', 'Личные',
  'custom', :'ap_now'::TIMESTAMPTZ - INTERVAL '6 days', :'ap_now'::TIMESTAMPTZ - INTERVAL '6 days'
FROM (SELECT k FROM generate_series(720, 741) k UNION ALL SELECT unnest(ARRAY[709, 710, 711, 712, 714])) x;
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label,
  group_label, group_code, intent_kind, created_at, updated_at)
SELECT pg_temp.ap_id(1400 + f.n), pg_temp.ap_id(1), pg_temp.ap_id(713), 'required', pg_temp.ap_id(302), f.label,
  f.group_label, f.group_code, 'custom', :'ap_now'::TIMESTAMPTZ - INTERVAL '6 days', :'ap_now'::TIMESTAMPTZ - INTERVAL '6 days'
FROM (VALUES (1, 'Паспорт', 'Основные документы', 'core'), (2, 'Мотивационное письмо', 'Для поступления', 'admission'),
  (3, 'Договор с университетом', 'Договоры и оплата', 'contracts_payments'), (4, 'Справка из банка', 'Для визы', 'visa'))
  AS f(n, label, group_label, group_code);
INSERT INTO platform.case_chat_threads (organization_id, student_case_id, last_message_at, await_state)
  VALUES (pg_temp.ap_id(1), pg_temp.ap_id(706), :'ap_now'::TIMESTAMPTZ - INTERVAL '2 days', 'needs_reply'),
    (pg_temp.ap_id(1), pg_temp.ap_id(712), :'ap_now'::TIMESTAMPTZ - INTERVAL '3 hours', 'needs_reply');
INSERT INTO platform.membership_scope_assignments (organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
SELECT pg_temp.ap_id(1), c.student_membership_id, c.current_scope_id, c.current_scope_version, 1, TRUE, 'system',
  'A514 synthetic student scope', gen_random_uuid()
FROM platform.student_cases c WHERE c.organization_id = pg_temp.ap_id(1) AND c.student_membership_id IS NOT NULL;
INSERT INTO platform.university_applications (organization_id, student_case_id, institution_name, status,
  latest_evidence_reference, created_by_membership_id, created_at, updated_at)
SELECT pg_temp.ap_id(1), pg_temp.ap_id(f.k), 'A514 University', f.status::platform.application_status,
  CASE WHEN f.status <> 'preparation' THEN 'a514-synthetic' END, pg_temp.ap_id(302), :'ap_now'::TIMESTAMPTZ - INTERVAL '40 days', :'ap_now'::TIMESTAMPTZ - make_interval(days => f.age)
FROM (VALUES (706, 'submitted', 31), (707, 'preparation', 1), (708, 'preparation', 11)) AS f(k, status, age);
SET LOCAL session_replication_role = origin;

-- Roles through the installed commands: the curator of own cases.
UPDATE ap_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.ap_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.ap_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT WHERE a.n = 1;
SELECT claims AS ap_admin FROM ap_actors WHERE n = 1 \gset
SET LOCAL request.jwt.claims TO :'ap_admin';
SET LOCAL ROLE authenticated;
DO $ap_roles$
DECLARE r RECORD; published JSONB; items JSONB := '[]'; bindings JSONB := '[]';
BEGIN
  FOR r IN SELECT * FROM (VALUES
      (pg_temp.ap_id(801), 'A514 AI use', '["ai.agent.use","organization.read","staff.task.read","staff.task.complete"]'::JSONB, 810,
        jsonb_build_object('kind', 'organization', 'key', pg_temp.ap_id(1), 'resourceKind', NULL)),
      (pg_temp.ap_id(802), 'A514 curator', '["case.read.full","case.update.append"]'::JSONB, 820,
        jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))) AS x(role_id, label, keys, base, scope)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.ap_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'Autopilot synthetic role', 'permissionKeys', r.keys),
      'A514 create role', pg_temp.ap_id(r.base + 1));
    published := platform.staff_role_publish(pg_temp.ap_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.ap_id(1), r.role_id, 1) ->> 'impactFingerprint', 'A514 publish role', pg_temp.ap_id(r.base + 2));
    items := items || jsonb_build_object('roleId', r.role_id, 'scope', r.scope);
    bindings := bindings || jsonb_build_object('roleId', r.role_id, 'roleVersion', 2, 'bundleId', (published ->> 'bundleId')::UUID,
      'bundleVersion', 1);
  END LOOP;
  PERFORM platform.staff_role_assignments_save(pg_temp.ap_id(1), pg_temp.ap_id(302), 1, items, bindings, 'A514 grant roles',
    pg_temp.ap_id(830));
END
$ap_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';
UPDATE ap_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.ap_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.ap_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT WHERE a.n = 2;

-- Everything a pass could write: an off pass must leave all of it exactly as it was.
CREATE FUNCTION pg_temp.ap_footprint() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object(
    'messages', (SELECT count(*) FROM platform.case_chat_messages),
    'tasks', (SELECT count(*) FROM platform.case_tasks),
    'task_events', (SELECT count(*) FROM platform.case_task_events),
    'proposals', (SELECT count(*) FROM platform_private.agent_suggestions),
    'drafts', (SELECT count(*) FROM platform_private.ai_agent_drafts),
    'runs', (SELECT count(*) FROM platform_private.ai_agent_runs),
    'audit', (SELECT count(*) FROM platform.audit_events),
    'journal', (SELECT count(*) FROM platform_private.ai_agent_autopilot_log),
    'scope', (SELECT count(*) FROM platform_private.ai_agent_autopilot_scope),
    'switch', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.agent_key), '[]'::JSONB) FROM platform_private.ai_agent_autopilot x))
$$;

-- ---------------------------------------------------------------------------
-- 1. Off by default, only the administrator switches it, quiet hours.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ap_footprint() AS ap_untouched \gset
SELECT pg_temp.ap_assert(pg_temp.ap_run('curator-cn', :'ap_now') ->> 'status' = 'off', 'off by default');
SELECT pg_temp.ap_assert(pg_temp.ap_footprint() = :'ap_untouched'::JSONB, 'never switched on: a pass writes nothing');
SELECT pg_temp.ap_assert(pg_temp.ap_mode(2, 'on', 901) ->> 'message' = 'ai_agent_forbidden', 'a curator cannot switch it');
SELECT pg_temp.ap_assert(pg_temp.ap_mode(1, 'maybe', 902) ->> 'message' = 'ai_agent_invalid_patch', 'unknown mode refused');
SELECT pg_temp.ap_assert(pg_temp.ap_mode(1, 'dry_run', 903) ->> 'mode' = 'dry_run', 'the administrator switches to dry run');
SELECT pg_temp.ap_assert(pg_temp.ap_mode(1, 'dry_run', 903) ->> 'mode' = 'dry_run', 'the same request repeats the answer');
SELECT pg_temp.ap_assert(pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ - INTERVAL '3 hours') ->> 'status' = 'quiet',
  '09:00 is quiet');
SELECT pg_temp.ap_assert(pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '7 hours') ->> 'status' = 'quiet',
  '19:00 is quiet');
SELECT pg_temp.ap_assert(pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '5 days') ->> 'status' = 'quiet',
  'Sunday is quiet');
SELECT pg_temp.ap_assert(pg_temp.ap_mode(1, 'dry_run', 904, 'curator-my') ->> 'mode' = 'dry_run', 'the MY agent too');
SELECT pg_temp.ap_assert(pg_temp.ap_run('curator-my', :'ap_now') ->> 'status' = 'disabled', 'a disabled agent does nothing');

-- ---------------------------------------------------------------------------
-- 2. Dry run.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ap_run('curator-cn', :'ap_now') AS ap_dry \gset
SELECT pg_temp.ap_assert(:'ap_dry'::JSONB ->> 'status' = 'ok' AND :'ap_dry'::JSONB ->> 'mode' = 'dry_run'
    AND (:'ap_dry'::JSONB ->> 'messages')::INTEGER = 20 AND (:'ap_dry'::JSONB ->> 'proposals')::INTEGER = 1
    AND :'ap_dry'::JSONB -> 'launch' = 'null'::JSONB,
  'dry run counts what it would do: ' || :'ap_dry');
SELECT pg_temp.ap_assert((SELECT count(*) FROM platform.case_chat_messages WHERE organization_id = pg_temp.ap_id(1)) = 0
    AND (SELECT count(*) FROM platform.case_tasks WHERE organization_id = pg_temp.ap_id(1)) = 0
    AND (SELECT count(*) FROM platform_private.agent_suggestions WHERE organization_id = pg_temp.ap_id(1)) = 0
    AND (SELECT count(*) FROM platform_private.ai_agent_drafts WHERE organization_id = pg_temp.ap_id(1)) = 0,
  'dry run writes nothing but its journal');
SELECT pg_temp.ap_assert((SELECT count(*) FROM platform_private.ai_agent_autopilot_log l WHERE l.outcome = 'done') = 0
    AND (SELECT count(*) FROM platform_private.ai_agent_autopilot_log l WHERE l.skip_reason = 'daily_cap') = 4
    AND (SELECT count(*) FROM platform_private.ai_agent_autopilot_log l
      WHERE l.student_case_id IN (pg_temp.ap_id(702), pg_temp.ap_id(704), pg_temp.ap_id(711))) = 0,
  'the journal: only planned or skipped, the cap, no MY, closed or hidden case');
SELECT pg_temp.ap_assert(pg_temp.ap_run('curator-cn', :'ap_now') ->> 'status' = 'done_today', 'once a day');

-- ---------------------------------------------------------------------------
-- 3. On.
-- ---------------------------------------------------------------------------
-- A student asks while the pass is running (the plan is already built): nothing goes over the question.
SAVEPOINT ap_race;
CREATE FUNCTION pg_temp.ap_students_ask() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  -- As the first reminder leaves, every other student writes.
  INSERT INTO platform.case_chat_threads (organization_id, student_case_id, last_message_at, await_state)
  SELECT c.organization_id, c.id, clock_timestamp(), 'needs_reply' FROM platform.student_cases c
  WHERE c.organization_id = NEW.organization_id AND c.id <> NEW.student_case_id
  ON CONFLICT (organization_id, student_case_id) DO UPDATE SET await_state = 'needs_reply', last_message_at = EXCLUDED.last_message_at;
  RETURN NULL;
END
$$;
CREATE TRIGGER ap_students_ask AFTER INSERT ON platform.case_chat_messages
  FOR EACH ROW EXECUTE FUNCTION pg_temp.ap_students_ask();
SELECT pg_temp.ap_mode(1, 'on', 915);
SELECT pg_temp.ap_run('curator-cn', :'ap_now') AS ap_asked \gset
SELECT pg_temp.ap_assert((:'ap_asked'::JSONB ->> 'messages')::INTEGER = 1
    AND (SELECT count(*) FROM platform.case_chat_messages WHERE organization_id = pg_temp.ap_id(1)) = 1
    AND (SELECT count(*) FROM platform_private.ai_agent_drafts WHERE organization_id = pg_temp.ap_id(1)) = 1,
  'only the reminder sent before the questions: ' || :'ap_asked');
SELECT pg_temp.ap_assert((SELECT count(*) FROM platform.case_chat_threads t WHERE t.await_state = 'awaiting_student') = 1
    AND (SELECT count(*) FROM platform_private.ai_agent_autopilot_log l WHERE l.action = 'message' AND l.outcome = 'done') = 1
    AND (SELECT count(*) FROM platform_private.ai_agent_autopilot_log l WHERE l.action = 'message' AND l.outcome = 'skipped'
      AND l.skip_reason = 'awaiting_reply' AND l.run_on = (:'ap_now'::TIMESTAMPTZ AT TIME ZONE 'Asia/Bishkek')::DATE) >= 20,
  'the questions still wait for a reply and the journal says so');
DROP TRIGGER ap_students_ask ON platform.case_chat_messages;
SELECT pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '2 days');
SELECT pg_temp.ap_assert(pg_temp.ap_tasks(720) LIKE '%Ответить студенту: ждёт больше суток%',
  'the question is not lost: the curator gets a task: ' || pg_temp.ap_tasks(720));
ROLLBACK TO SAVEPOINT ap_race;

SELECT pg_temp.ap_assert(pg_temp.ap_mode(1, 'on', 905) ->> 'mode' = 'on', 'switched on');
SELECT pg_temp.ap_run('curator-cn', :'ap_now') AS ap_on \gset
SELECT pg_temp.ap_assert(:'ap_on'::JSONB ->> 'status' = 'ok' AND (:'ap_on'::JSONB ->> 'messages')::INTEGER = 20,
  'twenty reminders sent: ' || :'ap_on');
SELECT pg_temp.ap_assert((SELECT count(*) FROM platform.case_chat_messages WHERE organization_id = pg_temp.ap_id(1)) = 20,
  'twenty chat messages');
SELECT pg_temp.ap_assert(pg_temp.ap_messages(701) = 1 AND (SELECT m.body LIKE '%Нужно переделать: Паспорт.%'
    AND m.body LIKE '%Ждём от вас: Аттестат.%' AND m.author_membership_id = pg_temp.ap_id(302)
    FROM platform.case_chat_messages m WHERE m.student_case_id = pg_temp.ap_id(701)), 'the reminder of case 701 names its documents');
SELECT pg_temp.ap_assert(platform_private.ai_agent_autopilot_names('["А","Б","В","Г","Д","Е","Ж"]'::JSONB)
    = 'А; Б; В; Г; Д; ещё документов: 2',
  'a long list is cut to five names and says how many are left');
SELECT pg_temp.ap_assert((SELECT bool_and(d.status = 'sent' AND d.sent_by_agent) FROM platform_private.ai_agent_drafts d
  WHERE d.organization_id = pg_temp.ap_id(1)), 'the reminders are recorded as sent by the agent');
SELECT pg_temp.ap_assert(pg_temp.ap_messages(703) = 0 AND pg_temp.ap_tasks(703) = 'Напомнить студенту о документах'
    AND (SELECT t.description LIKE '%согласие на ИИ%' AND t.assignee_membership_id = pg_temp.ap_id(302)
      FROM platform.case_tasks t WHERE t.student_case_id = pg_temp.ap_id(703)),
  'a student who declined AI gets no message; the curator gets a task');
SELECT pg_temp.ap_assert(pg_temp.ap_tasks(705) = 'Подобрать вуз и программу | Проверить документы: 1', 'case 705: ' || pg_temp.ap_tasks(705));
SELECT pg_temp.ap_assert(pg_temp.ap_tasks(706) = 'Ответить студенту: ждёт больше суток | Узнать решение по заявке'
    AND (SELECT t.priority = 'high' FROM platform.case_tasks t
      WHERE t.student_case_id = pg_temp.ap_id(706) AND t.title LIKE 'Ответить%'),
  'case 706: ' || pg_temp.ap_tasks(706));
SELECT pg_temp.ap_assert((SELECT count(*) FROM platform_private.agent_suggestions g WHERE g.case_id = pg_temp.ap_id(707)
    AND g.kind = 'stage' AND g.status = 'pending' AND g.payload ->> 'stage' = 'ready_to_submit') = 1,
  'the accepted documents become a pending stage proposal');
SELECT pg_temp.ap_assert((SELECT c.pipeline_stage = 'documents' FROM platform.student_cases c WHERE c.id = pg_temp.ap_id(707)),
  'the case itself does not move without a person');
SELECT pg_temp.ap_assert(pg_temp.ap_tasks(708) = 'Дело без движения: поставить следующий шаг', 'case 708: ' || pg_temp.ap_tasks(708));
SELECT pg_temp.ap_assert(pg_temp.ap_tasks(702) = '' AND pg_temp.ap_tasks(704) = '' AND pg_temp.ap_messages(702) = 0,
  'another direction and a closed case are untouched');
SELECT pg_temp.ap_assert(:'ap_on'::JSONB -> 'judgement' @> jsonb_build_array(
    jsonb_build_object('caseId', pg_temp.ap_id(705), 'reason', 'review'),
    jsonb_build_object('caseId', pg_temp.ap_id(705), 'reason', 'university')),
  'what needs judgement goes to an agent run: ' || :'ap_on');
SELECT pg_temp.ap_assert(pg_temp.ap_messages(709) = 0 AND pg_temp.ap_messages(710) = 0
    AND (SELECT count(*) = 2 AND bool_and(t.description LIKE 'У студента нет доступа в Портал.%') FROM platform.case_tasks t
      WHERE t.student_case_id IN (pg_temp.ap_id(709), pg_temp.ap_id(710))),
  'a portal never opened or a blocked account gets no message, the curator gets a task');
SELECT pg_temp.ap_assert(pg_temp.ap_messages(711) = 0 AND pg_temp.ap_tasks(711) = '', 'a case off the board is left alone');
SELECT pg_temp.ap_assert(pg_temp.ap_messages(712) = 0
    AND (SELECT t.await_state = 'needs_reply' FROM platform.case_chat_threads t WHERE t.student_case_id = pg_temp.ap_id(712))
    AND (SELECT l.skip_reason = 'awaiting_reply' FROM platform_private.ai_agent_autopilot_log l
      WHERE l.student_case_id = pg_temp.ap_id(712) AND l.action = 'message' ORDER BY l.id DESC LIMIT 1),
  'no reminder over an unanswered question');
SELECT pg_temp.ap_assert((SELECT m.body LIKE '%Ждём от вас: Мотивационное письмо; Паспорт.%'
    AND m.body NOT LIKE '%Договор с университетом%' AND m.body NOT LIKE '%Справка из банка%'
    FROM platform.case_chat_messages m WHERE m.student_case_id = pg_temp.ap_id(713)),
  'contracts and visa papers are not asked for before the university confirms');
SELECT pg_temp.ap_assert(pg_temp.ap_messages(714) = 0, 'one reminder to a student, however many cases they have');

-- Switching off and on gives the day no second allowance.
SELECT pg_temp.ap_mode(1, 'off', 910);
SELECT pg_temp.ap_mode(1, 'on', 911);
SELECT pg_temp.ap_run('curator-cn', :'ap_now') AS ap_again \gset
SELECT pg_temp.ap_assert(:'ap_again'::JSONB ->> 'status' = 'ok' AND (:'ap_again'::JSONB ->> 'messages')::INTEGER = 0
    AND (SELECT count(*) FROM platform.case_chat_messages WHERE organization_id = pg_temp.ap_id(1)) = 20,
  'the daily limits hold across passes: ' || :'ap_again');

-- The next day: nothing twice. Four days later: the reminder again for what is still missing.
SELECT pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '1 day') AS ap_next \gset
SELECT pg_temp.ap_assert(:'ap_next'::JSONB ->> 'status' = 'ok' AND pg_temp.ap_messages(701) = 1
    AND pg_temp.ap_tasks(705) = 'Подобрать вуз и программу | Проверить документы: 1'
    AND (SELECT count(*) FROM platform_private.agent_suggestions g WHERE g.case_id = pg_temp.ap_id(707) AND g.status = 'pending') = 1,
  'no second reminder, task or proposal the next day: ' || :'ap_next');
SELECT pg_temp.ap_assert((SELECT l.skip_reason = 'recently_reminded' FROM platform_private.ai_agent_autopilot_log l
  WHERE l.student_case_id = pg_temp.ap_id(701) AND l.action = 'message' ORDER BY l.id DESC LIMIT 1), 'skipped as recently reminded');
-- The longest waiting goes first: 741 was reminded before everyone else and must not be last in the queue again.
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agent_autopilot_log SET created_at = :'ap_now'::TIMESTAMPTZ - INTERVAL '10 days'
  WHERE student_case_id = pg_temp.ap_id(741) AND action = 'message' AND outcome = 'done';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '4 days') AS ap_later \gset
SELECT pg_temp.ap_assert(:'ap_later'::JSONB ->> 'status' = 'ok' AND pg_temp.ap_messages(701) = 2
    AND pg_temp.ap_messages(741) = 2,
  'a second reminder after three days, the longest waiting first: ' || :'ap_later');

-- A curator dismissed both proposals of case 705 the day before the next pass.
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.agent_suggestions (organization_id, kind, case_id, agent_key, text, reason, status,
  decided_by_membership_id, decided_at, expires_at, target_key, payload)
SELECT pg_temp.ap_id(1), f.kind, pg_temp.ap_id(705), 'curator-cn', 'A514 proposal', 'A514 reason', 'dismissed',
  pg_temp.ap_id(302), :'ap_now'::TIMESTAMPTZ + INTERVAL '5 days', :'ap_now'::TIMESTAMPTZ + INTERVAL '20 days',
  f.kind, '{"a514": true}'::JSONB
FROM (VALUES ('university'), ('document_review')) AS f(kind);
SET LOCAL session_replication_role = origin;

-- With Claude set up, the pass hands the judgement cases to one run: everything the application needs to start it.
UPDATE platform_private.ai_agents SET sync_status = 'ok', claude_agent_id = 'agent_A514TEST01', claude_agent_version = 3,
  claude_environment_id = 'env_a514', claude_vault_id = 'vlt_a514'
  WHERE organization_id = pg_temp.ap_id(1) AND key = 'curator-cn';
-- The curator closes the reply task of 706 without answering: not asked again within a week, asked again after it.
SELECT pg_temp.ap_assert((SELECT t.description LIKE '%«Не требуется»%' FROM platform.case_tasks t
  WHERE t.student_case_id = pg_temp.ap_id(706) AND t.title LIKE 'Ответить%'), 'the reply task says how to end the wait');
SET LOCAL session_replication_role = replica;
UPDATE platform.case_tasks SET status = 'done' WHERE student_case_id = pg_temp.ap_id(706) AND title LIKE 'Ответить%';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '6 days') AS ap_launch \gset
SELECT pg_temp.ap_assert((SELECT count(*) FROM platform.case_tasks t
  WHERE t.student_case_id = pg_temp.ap_id(706) AND t.title LIKE 'Ответить%') = 1, 'no new reply task within a week');
SELECT pg_temp.ap_assert(:'ap_launch'::JSONB -> 'launch' ->> 'claudeAgentId' = 'agent_A514TEST01'
    AND :'ap_launch'::JSONB -> 'launch' ->> 'key' = 'curator-cn' AND :'ap_launch'::JSONB -> 'launch' ->> 'vaultId' = 'vlt_a514'
    AND (:'ap_launch'::JSONB -> 'launch' ->> 'runBudgetUsd')::NUMERIC > 0,
  'the run is described for the application: ' || :'ap_launch');
SELECT pg_temp.ap_assert(NOT (:'ap_launch'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.ap_id(705))))
    AND :'ap_launch'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.ap_id(701), 'reason', 'university')),
  'a dismissed proposal is not asked for again: ' || :'ap_launch');
SELECT pg_temp.ap_assert(NOT (:'ap_launch'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.ap_id(703))))
    AND NOT (:'ap_launch'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.ap_id(711)))),
  'a student who declined AI and a hidden case never reach Claude: ' || :'ap_launch');

-- A new file after the «Не то» is checked again; the university is still not asked for.
SET LOCAL session_replication_role = replica;
UPDATE platform.document_slots SET updated_at = :'ap_now'::TIMESTAMPTZ + INTERVAL '6 days' WHERE id = pg_temp.ap_id(1306);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '9 days') AS ap_newer \gset
SELECT pg_temp.ap_assert(:'ap_newer'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.ap_id(705), 'reason', 'review'))
    AND NOT (:'ap_newer'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.ap_id(705), 'reason', 'university'))),
  'a new file is checked again: ' || :'ap_newer');
SELECT pg_temp.ap_assert((SELECT count(*) = 2 AND count(*) FILTER (WHERE t.status = 'open') = 1 FROM platform.case_tasks t
  WHERE t.student_case_id = pg_temp.ap_id(706) AND t.title LIKE 'Ответить%'), 'the unanswered question comes back after a week');

-- Three reminders and nothing changed in the documents: the curator takes over.
SELECT pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '13 days') AS ap_stuck \gset
SELECT pg_temp.ap_assert(pg_temp.ap_messages(701) = 3
    AND EXISTS (SELECT 1 FROM platform.case_tasks t WHERE t.student_case_id = pg_temp.ap_id(701)
      AND t.description LIKE 'Напоминали трижды%'),
  'after three reminders a task, not a fourth: ' || :'ap_stuck');

-- ---------------------------------------------------------------------------
-- 4. A run started by the auto mode.
-- ---------------------------------------------------------------------------
UPDATE platform_private.ai_agents SET auto_send = TRUE WHERE organization_id = pg_temp.ap_id(1) AND key = 'curator-cn';
SELECT pg_temp.ap_service(format('SELECT platform.ai_agent_runtime_run_reserve_v1(%L, %L, %L, %L, NULL, NULL, %L, NULL, NULL)',
  pg_temp.ap_id(1), 'curator-cn', 'auto', 'auto:a514', 'A514 auto run')) AS ap_reserved \gset
SELECT pg_temp.ap_assert(:'ap_reserved'::JSONB ->> 'reserved' = 'true', 'an auto run can be reserved: ' || :'ap_reserved');
SELECT pg_temp.ap_service(format('SELECT platform.ai_agent_tool_send_message_v1(%L, %L, %L)', pg_temp.ap_id(1), 'curator-cn',
  jsonb_build_object('channel', 'portal', 'case_id', pg_temp.ap_id(706), 'text', 'A514 text from the run'))) AS ap_sent \gset
SELECT pg_temp.ap_assert(:'ap_sent'::JSONB ->> 'mode' = 'draft', 'the auto run never sends by itself: ' || :'ap_sent');
SELECT pg_temp.ap_service(format('SELECT platform.ai_agent_mcp_scope_check_v1(%L, %L, %L, %L)', pg_temp.ap_id(1), 'curator-cn',
  'create_task', '{}'::JSONB)) AS ap_scope_on \gset
SELECT pg_temp.ap_assert(:'ap_scope_on'::JSONB ->> 'allowed' = 'true', 'writing tools are open while on: ' || :'ap_scope_on');
-- The run reaches only the cases it was given.
CREATE FUNCTION pg_temp.ap_scope(p_tool TEXT, p_args JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ap_service(format('SELECT platform.ai_agent_mcp_scope_check_v1(%L, %L, %L, %L)', pg_temp.ap_id(1),
    'curator-cn', p_tool, p_args))
$$;
SELECT student_case_id AS ap_given FROM platform_private.ai_agent_autopilot_scope
  WHERE agent_key = 'curator-cn' ORDER BY student_case_id LIMIT 1 \gset
SELECT pg_temp.ap_assert(pg_temp.ap_scope('add_note', jsonb_build_object('case_id', :'ap_given'::UUID, 'body', 'x'))
    ->> 'allowed' = 'true', 'the given case is open to the run');
SELECT pg_temp.ap_assert(pg_temp.ap_scope('add_note', jsonb_build_object('case_id', pg_temp.ap_id(707), 'body', 'x'))
    ->> 'reason' = 'case' AND pg_temp.ap_scope('get_case', jsonb_build_object('case_id', pg_temp.ap_id(707))) ->> 'reason' = 'case'
    AND pg_temp.ap_scope('list_conversations', '{}'::JSONB) ->> 'reason' = 'listing'
    AND pg_temp.ap_scope('search_catalog', '{}'::JSONB) ->> 'allowed' = 'true',
  'another case is closed to the run, the catalogue is not');
SELECT pg_temp.ap_assert(pg_temp.ap_scope('list_student_cases', '{}'::JSONB) ->> 'reason' = 'listing'
    AND pg_temp.ap_scope('search_clients', '{"query": "A514"}'::JSONB) ->> 'reason' = 'listing'
    AND pg_temp.ap_scope('list_tasks', '{"status": "open"}'::JSONB) ->> 'reason' = 'listing'
    AND pg_temp.ap_scope('payments_summary', '{}'::JSONB) ->> 'reason' = 'listing'
    AND pg_temp.ap_scope('list_tasks', jsonb_build_object('case_id', :'ap_given'::UUID)) ->> 'allowed' = 'true'
    AND pg_temp.ap_scope('payments_summary', jsonb_build_object('case_id', pg_temp.ap_id(707))) ->> 'reason' = 'case',
  'the run cannot list the direction, only what names a given case');
SELECT pg_temp.ap_assert(pg_temp.ap_mode(1, 'off', 906) ->> 'mode' = 'off', 'stopped');
SELECT pg_temp.ap_service(format('SELECT platform.ai_agent_mcp_scope_check_v1(%L, %L, %L, %L)', pg_temp.ap_id(1), 'curator-cn',
  'create_task', '{}'::JSONB)) AS ap_scope_off \gset
SELECT pg_temp.ap_assert(:'ap_scope_off'::JSONB ->> 'reason' = 'autopilot_off', 'stop closes writing tools: ' || :'ap_scope_off');
SELECT pg_temp.ap_assert(pg_temp.ap_service(format('SELECT platform.ai_agent_mcp_scope_check_v1(%L, %L, %L, %L)',
  pg_temp.ap_id(1), 'curator-cn', 'get_case', '{}'::JSONB)) ->> 'allowed' = 'true', 'reading stays open');
SELECT pg_temp.ap_footprint() AS ap_stopped \gset
SELECT pg_temp.ap_assert(pg_temp.ap_run('curator-cn', :'ap_now'::TIMESTAMPTZ + INTERVAL '1 day') ->> 'status' = 'off',
  'stopped: the job does nothing');
SELECT pg_temp.ap_assert(pg_temp.ap_footprint() = :'ap_stopped'::JSONB, 'stopped: a pass writes nothing');
SELECT pg_temp.ap_assert(pg_temp.ap_service(format(
    'SELECT platform.ai_agent_runtime_run_reserve_v1(%L, %L, %L, %L, NULL, NULL, %L, NULL, NULL)',
    pg_temp.ap_id(1), 'curator-cn', 'auto', 'auto:a514-off', 'A514 auto run')) ->> 'reason' = 'autopilot_off',
  'no run can start once stopped');
-- A session whose start was not confirmed may still be working: it stays closed.
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agent_runs SET status = 'failed', error_code = 'create_unconfirmed', ended_at = clock_timestamp()
  WHERE id = (:'ap_reserved'::JSONB ->> 'runId')::UUID;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ap_assert(pg_temp.ap_scope('create_task', '{}'::JSONB) ->> 'reason' = 'autopilot_off',
  'an unconfirmed session stays closed');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agent_runs SET error_code = 'start_lost' WHERE id = (:'ap_reserved'::JSONB ->> 'runId')::UUID;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ap_assert(pg_temp.ap_scope('create_task', '{}'::JSONB) ->> 'reason' = 'autopilot_off'
    AND pg_temp.ap_scope('list_student_cases', '{}'::JSONB) ->> 'reason' = 'listing',
  'a lost start stays closed');
-- A replayed «Выключен» still switches off, even after someone switched it on again.
SELECT pg_temp.ap_mode(1, 'on', 912);
SELECT pg_temp.ap_assert(pg_temp.ap_mode(1, 'off', 906) ->> 'mode' = 'off', 'the stop wins on a replay');
SELECT pg_temp.ap_assert(platform_private.ai_agent_autopilot_mode(pg_temp.ap_id(1), 'curator-cn') = 'off', 'and is stored');

-- ---------------------------------------------------------------------------
-- 5. Rights and what staff see.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ap_staff(2, format('SELECT platform.ai_agent_autopilot_v1(%L, %L)', pg_temp.ap_id(1), 'curator-cn')) AS ap_view \gset
SELECT pg_temp.ap_assert(:'ap_view'::JSONB ->> 'mode' = 'off' AND :'ap_view'::JSONB -> 'today' ->> 'messages' IS NOT NULL
    AND position(pg_temp.ap_id(702)::TEXT IN :'ap_view') = 0,
  'the curator sees their own agent: ' || left(:'ap_view', 300));
SELECT pg_temp.ap_assert(pg_temp.ap_staff(2, format('SELECT platform.ai_agent_autopilot_v1(%L, %L)', pg_temp.ap_id(1),
  'curator-my')) ->> 'message' = 'ai_agent_forbidden', 'not the agent of another direction');
-- Today: one reminder, forty skips and a dry-run line of 701, then many tasks of a case the curator cannot see.
INSERT INTO platform_private.ai_agent_autopilot_log (organization_id, agent_key, student_case_id, run_on, reason, action,
  outcome, skip_reason)
SELECT pg_temp.ap_id(1), 'curator-cn', pg_temp.ap_id(f.kase), (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE,
  f.reason, f.action, f.outcome, f.skip
FROM (VALUES (1, 701, 'documents', 'message', 'done', NULL::TEXT, 1), (2, 701, 'documents', 'message', 'skipped',
  'recently_reminded', 40), (3, 701, 'documents', 'message', 'planned', NULL, 3), (4, 715, 'silent', 'task', 'done', NULL, 120))
  AS f(n, kase, reason, action, outcome, skip, times), generate_series(1, f.times)
ORDER BY f.n;
SELECT pg_temp.ap_staff(2, format('SELECT platform.ai_agent_autopilot_v1(%L, %L)', pg_temp.ap_id(1), 'curator-cn')) AS ap_mine \gset
SELECT pg_temp.ap_assert((SELECT count(*) FROM jsonb_array_elements(:'ap_mine'::JSONB -> 'log') l WHERE l ->> 'outcome' = 'done') = 1
    AND (SELECT count(*) FROM jsonb_array_elements(:'ap_mine'::JSONB -> 'log') l WHERE l ->> 'outcome' = 'skipped') = 30
    AND position(pg_temp.ap_id(715)::TEXT IN :'ap_mine') = 0
    AND :'ap_mine'::JSONB -> 'today' = '{"messages": 1, "tasks": 0, "proposals": 0, "skipped": 1}'::JSONB,
  'the curator sees their own lines and numbers, sent ones not pushed out: ' || (:'ap_mine'::JSONB ->> 'today'));
SELECT pg_temp.ap_staff(1, format('SELECT platform.ai_agent_autopilot_v1(%L, %L)', pg_temp.ap_id(1), 'curator-cn')) AS ap_all \gset
SELECT pg_temp.ap_assert(:'ap_all'::JSONB -> 'today' ->> 'tasks' = '1'
    AND (SELECT count(*) FROM jsonb_array_elements(:'ap_all'::JSONB -> 'log') l WHERE l ->> 'outcome' <> 'skipped') = 100,
  'the administrator sees every case; numbers count cases, the journal is cut: ' || (:'ap_all'::JSONB ->> 'today'));
SELECT pg_temp.ap_mode(1, 'dry_run', 913);
SELECT pg_temp.ap_assert(pg_temp.ap_staff(2, format('SELECT platform.ai_agent_autopilot_v1(%L, %L)', pg_temp.ap_id(1),
  'curator-cn')) -> 'today' ->> 'messages' = '1', 'a dry run counts a case once, however many passes wrote it');
SELECT pg_temp.ap_mode(1, 'off', 914);
SELECT pg_temp.ap_assert(NOT has_function_privilege('anon', 'platform.ai_agent_autopilot_v1(uuid,text)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'platform.ai_agent_autopilot_set_v1(uuid,text,text,uuid)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'platform.ai_agent_autopilot_run_v1(uuid,text,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'platform_private.ai_agent_autopilot_plan(uuid,text,timestamptz)', 'EXECUTE'),
  'grants: the job for the service, the switch for staff, the plan for neither');

\echo AUTOPILOT_SUITE_PASSED

ROLLBACK;
