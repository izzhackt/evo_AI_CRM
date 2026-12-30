\set ON_ERROR_STOP on
-- Boundary suite for the curator auto mode («Авторежим», 31.12.2026). Runs on the real chain right after the migration inside one
-- transaction that is rolled back. Synthetic data only; no provider, no real person.
--
-- Proves:
--  1. off by default; only the system administrator switches it; quiet hours and Sunday do nothing; a disabled agent does nothing;
--  2. «вхолостую» writes a journal of what it would do and nothing else; one pass a day;
--  3. «включён»: one reminder to the student (with the document names), curator tasks for what waits for them, a pending stage
--     proposal; a student without consent gets a task instead of a message; other directions and closed cases are never touched;
--     no second reminder within 3 days, no duplicate task, at most 20 reminders a day;
--  4. an agent run started by the auto mode never sends by itself (draft even with «Авто» on) and loses its writing tools when
--     the auto mode is switched off;
--  5. rights: a curator sees only their own agent and own cases; anon and service_role cannot call the staff functions and
--     authenticated cannot call the job function.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A514_AUTOPILOT_SUITE_START

CREATE FUNCTION pg_temp.a514_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a514_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A514: %', message; END IF;
END
$$;
CREATE TEMP TABLE a514_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN, claims TEXT);
GRANT SELECT ON a514_actors TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.a514_id(INTEGER), pg_temp.a514_assert(BOOLEAN, TEXT) TO authenticated, service_role;

-- The job's call as the service role: the answer or {error, message}.
CREATE FUNCTION pg_temp.a514_service(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a514_run(p_agent TEXT, p_now TIMESTAMPTZ) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a514_service(format('SELECT platform.ai_agent_autopilot_run_v1(%L, %L, %L)', pg_temp.a514_id(1), p_agent, p_now))
$$;
-- A staff function as the given actor: the answer or {error, message}.
CREATE FUNCTION pg_temp.a514_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_claims TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT a.claims FROM a514_actors a WHERE a.n = p_actor), TRUE);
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
CREATE FUNCTION pg_temp.a514_mode(p_actor INTEGER, p_mode TEXT, p_request INTEGER, p_agent TEXT DEFAULT 'curator-cn')
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a514_staff(p_actor, format('SELECT platform.ai_agent_autopilot_set_v1(%L, %L, %L, %L)', pg_temp.a514_id(1),
    p_agent, p_mode, pg_temp.a514_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a514_tasks(p_case INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(t.title, ' | ' ORDER BY t.title), '') FROM platform.case_tasks t
  WHERE t.student_case_id = pg_temp.a514_id(p_case) AND t.task_type = 'autopilot'
$$;
CREATE FUNCTION pg_temp.a514_messages(p_case INTEGER) RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT count(*) FROM platform.case_chat_messages m WHERE m.student_case_id = pg_temp.a514_id(p_case)
$$;

-- Tuesday of next week, 12:00 in Bishkek: every age below is counted from it.
SELECT (date_trunc('week', (clock_timestamp() AT TIME ZONE 'Asia/Bishkek') + INTERVAL '7 days') + INTERVAL '1 day 12 hours')
  AT TIME ZONE 'Asia/Bishkek' AS a514_now \gset

-- ---------------------------------------------------------------------------
-- Fixture. 1 Admin, 2 Curator of China (own cases, direction CN), 6 Student with portal and consent, 7 Student who declined AI.
-- Cases: 701 CN documents missing and returned (student 6); 702 MY; 703 CN declined student; 704 CN closed; 705 CN without a
-- portal: a submitted document, no university; 706 CN: the student waits for an answer, application without a decision;
-- 707 CN all documents approved with a university; 708 CN silent. 720..741: 22 more CN cases of student 6 (the daily cap).
-- ---------------------------------------------------------------------------
INSERT INTO a514_actors(n, coarse, sysadmin) VALUES (1, 'admin', TRUE), (2, 'curator', FALSE), (6, 'student', FALSE),
  (7, 'student', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a514_id(1), 'A514 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a514_id(100 + n), 'a514-' || n || '@example.invalid', '{}'::JSONB FROM a514_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a514_id(200 + n), pg_temp.a514_id(100 + n), 'A514 Actor ' || n, 'active', 1 FROM a514_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a514_id(300 + a.n), pg_temp.a514_id(1), pg_temp.a514_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin
  FROM a514_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a514_id(401), pg_temp.a514_id(1), 'organization', pg_temp.a514_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
VALUES (pg_temp.a514_id(1), pg_temp.a514_id(301), pg_temp.a514_id(401), 1, 1, TRUE, 'system', 'A514 synthetic organization scope',
  pg_temp.a514_id(601));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a514_id(1000 + k), pg_temp.a514_id(1), 'student_case', pg_temp.a514_id(k), 1
  FROM (SELECT k FROM generate_series(701, 708) k UNION ALL SELECT k FROM generate_series(720, 741) k) x;

SELECT platform_private.ai_agents_ensure_rows(pg_temp.a514_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.a514_id(1) AND key = 'curator-cn';

SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.student_ai_consents (organization_id, auth_user_id, status, policy_version, source) VALUES
  (pg_temp.a514_id(1), pg_temp.a514_id(106), 'granted', platform_private.student_ai_consent_policy_version(), 'portal_web'),
  (pg_temp.a514_id(1), pg_temp.a514_id(107), 'declined', platform_private.student_ai_consent_policy_version(), 'portal_web');
INSERT INTO platform.staff_direction_assignments (organization_id, membership_id, direction_code)
  VALUES (pg_temp.a514_id(1), pg_temp.a514_id(302), 'CN');
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, portal_activated_at,
  current_curator_membership_id, responsible_sales_membership_id, source_key, student_display_name, target_country,
  target_degree, operational_stage, state, handoff_at, closed_at, current_scope_id, current_scope_version, admissions_direction,
  pipeline_stage, created_at, updated_at)
SELECT pg_temp.a514_id(f.k), pg_temp.a514_id(1),
  CASE WHEN f.student IS NOT NULL THEN pg_temp.a514_id(300 + f.student) END,
  CASE WHEN f.student IS NOT NULL THEN clock_timestamp() END, pg_temp.a514_id(302), pg_temp.a514_id(301), 'synthetic:a514:' || f.k,
  'A514 Student ' || f.k, f.direction, 'bachelor', 'contract_confirmed', f.state::platform.student_case_state, clock_timestamp(),
  CASE WHEN f.state = 'closed' THEN clock_timestamp() END, pg_temp.a514_id(1000 + f.k), 1, f.direction, 'documents',
  :'a514_now'::TIMESTAMPTZ - make_interval(days => f.created), :'a514_now'::TIMESTAMPTZ - make_interval(days => f.updated)
FROM (VALUES (701, 'CN', 'active', 6, 2, 1), (702, 'MY', 'active', 6, 30, 11), (703, 'CN', 'active', 7, 2, 1),
  (704, 'CN', 'closed', 6, 30, 11), (705, 'CN', 'active', NULL::INTEGER, 8, 1), (706, 'CN', 'active', 6, 2, 1),
  (707, 'CN', 'active', 6, 30, 1), (708, 'CN', 'active', NULL, 30, 11)) AS f(k, direction, state, student, created, updated);
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, portal_activated_at,
  current_curator_membership_id, responsible_sales_membership_id, source_key, student_display_name, target_country,
  target_degree, operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction,
  pipeline_stage, created_at, updated_at)
SELECT pg_temp.a514_id(k), pg_temp.a514_id(1), pg_temp.a514_id(306), clock_timestamp(), pg_temp.a514_id(302),
  pg_temp.a514_id(301), 'synthetic:a514:' || k, 'A514 Student ' || k, 'CN', 'bachelor', 'contract_confirmed', 'active', clock_timestamp(),
  pg_temp.a514_id(1000 + k), 1, 'CN', 'documents', :'a514_now'::TIMESTAMPTZ - INTERVAL '1 day',
  :'a514_now'::TIMESTAMPTZ - INTERVAL '1 day'
FROM generate_series(720, 741) k;
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label,
  group_label, intent_kind, current_version_id, current_version_no, created_at, updated_at)
SELECT pg_temp.a514_id(f.slot), pg_temp.a514_id(1), pg_temp.a514_id(f.kase), f.status::platform.document_slot_status,
  pg_temp.a514_id(302), f.label, 'Личные', 'custom', CASE WHEN f.status <> 'required' THEN pg_temp.a514_id(f.slot + 100) END,
  CASE WHEN f.status <> 'required' THEN 1 END, :'a514_now'::TIMESTAMPTZ - make_interval(days => f.age),
  :'a514_now'::TIMESTAMPTZ - make_interval(days => f.age)
FROM (VALUES (1301, 701, 'required', 'Аттестат', 6), (1302, 701, 'correction_required', 'Паспорт', 3),
  (1303, 702, 'required', 'Паспорт МУ', 9), (1304, 703, 'required', 'Медсправка', 6), (1305, 704, 'required', 'Закрытый', 9),
  (1306, 705, 'submitted', 'Выписка', 3), (1307, 707, 'approved', 'Диплом', 5)) AS f(slot, kase, status, label, age);
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label,
  group_label, intent_kind, created_at, updated_at)
SELECT pg_temp.a514_id(1500 + k), pg_temp.a514_id(1), pg_temp.a514_id(k), 'required', pg_temp.a514_id(302), 'Фото', 'Личные',
  'custom', :'a514_now'::TIMESTAMPTZ - INTERVAL '6 days', :'a514_now'::TIMESTAMPTZ - INTERVAL '6 days'
FROM generate_series(720, 741) k;
INSERT INTO platform.case_chat_threads (organization_id, student_case_id, last_message_at, await_state)
  VALUES (pg_temp.a514_id(1), pg_temp.a514_id(706), :'a514_now'::TIMESTAMPTZ - INTERVAL '2 days', 'needs_reply');
INSERT INTO platform.university_applications (organization_id, student_case_id, institution_name, status,
  latest_evidence_reference, created_by_membership_id, created_at, updated_at)
SELECT pg_temp.a514_id(1), pg_temp.a514_id(f.k), 'A514 University', f.status::platform.application_status,
  CASE WHEN f.status <> 'preparation' THEN 'a514-synthetic' END, pg_temp.a514_id(302), :'a514_now'::TIMESTAMPTZ - INTERVAL '40 days', :'a514_now'::TIMESTAMPTZ - make_interval(days => f.age)
FROM (VALUES (706, 'submitted', 31), (707, 'preparation', 1), (708, 'preparation', 11)) AS f(k, status, age);
SET LOCAL session_replication_role = origin;

-- Roles through the installed commands: the curator of own cases.
UPDATE a514_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a514_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a514_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT WHERE a.n = 1;
SELECT claims AS a514_admin FROM a514_actors WHERE n = 1 \gset
SET LOCAL request.jwt.claims TO :'a514_admin';
SET LOCAL ROLE authenticated;
DO $a514_roles$
DECLARE r RECORD; published JSONB; items JSONB := '[]'; bindings JSONB := '[]';
BEGIN
  FOR r IN SELECT * FROM (VALUES
      (pg_temp.a514_id(801), 'A514 AI use', '["ai.agent.use","organization.read","staff.task.read","staff.task.complete"]'::JSONB, 810,
        jsonb_build_object('kind', 'organization', 'key', pg_temp.a514_id(1), 'resourceKind', NULL)),
      (pg_temp.a514_id(802), 'A514 curator', '["case.read.full","case.update.append"]'::JSONB, 820,
        jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))) AS x(role_id, label, keys, base, scope)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.a514_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'Autopilot synthetic role', 'permissionKeys', r.keys),
      'A514 create role', pg_temp.a514_id(r.base + 1));
    published := platform.staff_role_publish(pg_temp.a514_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a514_id(1), r.role_id, 1) ->> 'impactFingerprint', 'A514 publish role', pg_temp.a514_id(r.base + 2));
    items := items || jsonb_build_object('roleId', r.role_id, 'scope', r.scope);
    bindings := bindings || jsonb_build_object('roleId', r.role_id, 'roleVersion', 2, 'bundleId', (published ->> 'bundleId')::UUID,
      'bundleVersion', 1);
  END LOOP;
  PERFORM platform.staff_role_assignments_save(pg_temp.a514_id(1), pg_temp.a514_id(302), 1, items, bindings, 'A514 grant roles',
    pg_temp.a514_id(830));
END
$a514_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';
UPDATE a514_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a514_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a514_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT WHERE a.n = 2;

-- ---------------------------------------------------------------------------
-- 1. Off by default, only the administrator switches it, quiet hours.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a514_assert(pg_temp.a514_run('curator-cn', :'a514_now') ->> 'status' = 'off', 'off by default');
SELECT pg_temp.a514_assert(pg_temp.a514_mode(2, 'on', 901) ->> 'message' = 'ai_agent_forbidden', 'a curator cannot switch it');
SELECT pg_temp.a514_assert(pg_temp.a514_mode(1, 'maybe', 902) ->> 'message' = 'ai_agent_invalid_patch', 'unknown mode refused');
SELECT pg_temp.a514_assert(pg_temp.a514_mode(1, 'dry_run', 903) ->> 'mode' = 'dry_run', 'the administrator switches to dry run');
SELECT pg_temp.a514_assert(pg_temp.a514_mode(1, 'dry_run', 903) ->> 'mode' = 'dry_run', 'the same request repeats the answer');
SELECT pg_temp.a514_assert(pg_temp.a514_run('curator-cn', :'a514_now'::TIMESTAMPTZ - INTERVAL '3 hours') ->> 'status' = 'quiet',
  '09:00 is quiet');
SELECT pg_temp.a514_assert(pg_temp.a514_run('curator-cn', :'a514_now'::TIMESTAMPTZ + INTERVAL '7 hours') ->> 'status' = 'quiet',
  '19:00 is quiet');
SELECT pg_temp.a514_assert(pg_temp.a514_run('curator-cn', :'a514_now'::TIMESTAMPTZ + INTERVAL '5 days') ->> 'status' = 'quiet',
  'Sunday is quiet');
SELECT pg_temp.a514_assert(pg_temp.a514_mode(1, 'dry_run', 904, 'curator-my') ->> 'mode' = 'dry_run', 'the MY agent too');
SELECT pg_temp.a514_assert(pg_temp.a514_run('curator-my', :'a514_now') ->> 'status' = 'disabled', 'a disabled agent does nothing');

-- ---------------------------------------------------------------------------
-- 2. Dry run.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a514_run('curator-cn', :'a514_now') AS a514_dry \gset
SELECT pg_temp.a514_assert(:'a514_dry'::JSONB ->> 'status' = 'ok' AND :'a514_dry'::JSONB ->> 'mode' = 'dry_run'
    AND (:'a514_dry'::JSONB ->> 'messages')::INTEGER = 20 AND (:'a514_dry'::JSONB ->> 'proposals')::INTEGER = 1
    AND :'a514_dry'::JSONB -> 'launch' = 'null'::JSONB,
  'dry run counts what it would do: ' || :'a514_dry');
SELECT pg_temp.a514_assert((SELECT count(*) FROM platform.case_chat_messages WHERE organization_id = pg_temp.a514_id(1)) = 0
    AND (SELECT count(*) FROM platform.case_tasks WHERE organization_id = pg_temp.a514_id(1)) = 0
    AND (SELECT count(*) FROM platform_private.agent_suggestions WHERE organization_id = pg_temp.a514_id(1)) = 0
    AND (SELECT count(*) FROM platform_private.ai_agent_drafts WHERE organization_id = pg_temp.a514_id(1)) = 0,
  'dry run writes nothing but its journal');
SELECT pg_temp.a514_assert((SELECT count(*) FROM platform_private.ai_agent_autopilot_log l WHERE l.outcome = 'done') = 0
    AND (SELECT count(*) FROM platform_private.ai_agent_autopilot_log l WHERE l.skip_reason = 'daily_cap') = 3
    AND (SELECT count(*) FROM platform_private.ai_agent_autopilot_log l
      WHERE l.student_case_id IN (pg_temp.a514_id(702), pg_temp.a514_id(704))) = 0,
  'the journal: only planned or skipped, the cap, no MY or closed case');
SELECT pg_temp.a514_assert(pg_temp.a514_run('curator-cn', :'a514_now') ->> 'status' = 'done_today', 'once a day');

-- ---------------------------------------------------------------------------
-- 3. On.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a514_assert(pg_temp.a514_mode(1, 'on', 905) ->> 'mode' = 'on', 'switched on');
SELECT pg_temp.a514_run('curator-cn', :'a514_now') AS a514_on \gset
SELECT pg_temp.a514_assert(:'a514_on'::JSONB ->> 'status' = 'ok' AND (:'a514_on'::JSONB ->> 'messages')::INTEGER = 20,
  'twenty reminders sent: ' || :'a514_on');
SELECT pg_temp.a514_assert((SELECT count(*) FROM platform.case_chat_messages WHERE organization_id = pg_temp.a514_id(1)) = 20,
  'twenty chat messages');
SELECT pg_temp.a514_assert(pg_temp.a514_messages(701) = 1 AND (SELECT m.body LIKE '%Нужно переделать: Паспорт.%'
    AND m.body LIKE '%Ждём от вас: Аттестат.%' AND m.author_membership_id = pg_temp.a514_id(302)
    FROM platform.case_chat_messages m WHERE m.student_case_id = pg_temp.a514_id(701)), 'the reminder of case 701 names its documents');
SELECT pg_temp.a514_assert((SELECT bool_and(d.status = 'sent' AND d.sent_by_agent) FROM platform_private.ai_agent_drafts d
  WHERE d.organization_id = pg_temp.a514_id(1)), 'the reminders are recorded as sent by the agent');
SELECT pg_temp.a514_assert(pg_temp.a514_messages(703) = 0 AND pg_temp.a514_tasks(703) = 'Напомнить студенту о документах'
    AND (SELECT t.description LIKE '%согласие на ИИ%' AND t.assignee_membership_id = pg_temp.a514_id(302)
      FROM platform.case_tasks t WHERE t.student_case_id = pg_temp.a514_id(703)),
  'a student who declined AI gets no message; the curator gets a task');
SELECT pg_temp.a514_assert(pg_temp.a514_tasks(705) = 'Подобрать вуз и программу | Проверить документы: 1', 'case 705: ' || pg_temp.a514_tasks(705));
SELECT pg_temp.a514_assert(pg_temp.a514_tasks(706) = 'Ответить студенту: ждёт больше суток | Узнать решение по заявке'
    AND (SELECT t.priority = 'high' FROM platform.case_tasks t
      WHERE t.student_case_id = pg_temp.a514_id(706) AND t.title LIKE 'Ответить%'),
  'case 706: ' || pg_temp.a514_tasks(706));
SELECT pg_temp.a514_assert((SELECT count(*) FROM platform_private.agent_suggestions g WHERE g.case_id = pg_temp.a514_id(707)
    AND g.kind = 'stage' AND g.status = 'pending' AND g.payload ->> 'stage' = 'ready_to_submit') = 1,
  'the accepted documents become a pending stage proposal');
SELECT pg_temp.a514_assert((SELECT c.pipeline_stage = 'documents' FROM platform.student_cases c WHERE c.id = pg_temp.a514_id(707)),
  'the case itself does not move without a person');
SELECT pg_temp.a514_assert(pg_temp.a514_tasks(708) = 'Дело без движения: поставить следующий шаг', 'case 708: ' || pg_temp.a514_tasks(708));
SELECT pg_temp.a514_assert(pg_temp.a514_tasks(702) = '' AND pg_temp.a514_tasks(704) = '' AND pg_temp.a514_messages(702) = 0,
  'another direction and a closed case are untouched');
SELECT pg_temp.a514_assert(:'a514_on'::JSONB -> 'judgement' @> jsonb_build_array(
    jsonb_build_object('caseId', pg_temp.a514_id(705), 'reason', 'review'),
    jsonb_build_object('caseId', pg_temp.a514_id(705), 'reason', 'university')),
  'what needs judgement goes to an agent run: ' || :'a514_on');

-- The next day: nothing twice. Four days later: the reminder again for what is still missing.
SELECT pg_temp.a514_run('curator-cn', :'a514_now'::TIMESTAMPTZ + INTERVAL '1 day') AS a514_next \gset
SELECT pg_temp.a514_assert(:'a514_next'::JSONB ->> 'status' = 'ok' AND pg_temp.a514_messages(701) = 1
    AND pg_temp.a514_tasks(705) = 'Подобрать вуз и программу | Проверить документы: 1'
    AND (SELECT count(*) FROM platform_private.agent_suggestions g WHERE g.case_id = pg_temp.a514_id(707) AND g.status = 'pending') = 1,
  'no second reminder, task or proposal the next day: ' || :'a514_next');
SELECT pg_temp.a514_assert((SELECT l.skip_reason = 'recently_reminded' FROM platform_private.ai_agent_autopilot_log l
  WHERE l.student_case_id = pg_temp.a514_id(701) ORDER BY l.id DESC LIMIT 1), 'skipped as recently reminded');
SELECT pg_temp.a514_run('curator-cn', :'a514_now'::TIMESTAMPTZ + INTERVAL '4 days') AS a514_later \gset
SELECT pg_temp.a514_assert(:'a514_later'::JSONB ->> 'status' = 'ok' AND pg_temp.a514_messages(701) = 2,
  'a second reminder after three days: ' || :'a514_later');

-- A curator dismissed both proposals of case 705 the day before the next pass.
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.agent_suggestions (organization_id, kind, case_id, agent_key, text, reason, status,
  decided_by_membership_id, decided_at, expires_at, target_key, payload)
SELECT pg_temp.a514_id(1), f.kind, pg_temp.a514_id(705), 'curator-cn', 'A514 proposal', 'A514 reason', 'dismissed',
  pg_temp.a514_id(302), :'a514_now'::TIMESTAMPTZ + INTERVAL '5 days', :'a514_now'::TIMESTAMPTZ + INTERVAL '20 days',
  f.kind, '{"a514": true}'::JSONB
FROM (VALUES ('university'), ('document_review')) AS f(kind);
SET LOCAL session_replication_role = origin;

-- With Claude set up, the pass hands the judgement cases to one run: everything the application needs to start it.
UPDATE platform_private.ai_agents SET sync_status = 'ok', claude_agent_id = 'agent_A514TEST01', claude_agent_version = 3,
  claude_environment_id = 'env_a514', claude_vault_id = 'vlt_a514'
  WHERE organization_id = pg_temp.a514_id(1) AND key = 'curator-cn';
SELECT pg_temp.a514_run('curator-cn', :'a514_now'::TIMESTAMPTZ + INTERVAL '6 days') AS a514_launch \gset
SELECT pg_temp.a514_assert(:'a514_launch'::JSONB -> 'launch' ->> 'claudeAgentId' = 'agent_A514TEST01'
    AND :'a514_launch'::JSONB -> 'launch' ->> 'key' = 'curator-cn' AND :'a514_launch'::JSONB -> 'launch' ->> 'vaultId' = 'vlt_a514'
    AND (:'a514_launch'::JSONB -> 'launch' ->> 'runBudgetUsd')::NUMERIC > 0,
  'the run is described for the application: ' || :'a514_launch');
SELECT pg_temp.a514_assert(NOT (:'a514_launch'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.a514_id(705))))
    AND :'a514_launch'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.a514_id(701), 'reason', 'university')),
  'a dismissed proposal is not asked for again: ' || :'a514_launch');

-- A new file after the «Не то» is checked again; the university is still not asked for.
SET LOCAL session_replication_role = replica;
UPDATE platform.document_slots SET updated_at = :'a514_now'::TIMESTAMPTZ + INTERVAL '6 days' WHERE id = pg_temp.a514_id(1306);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a514_run('curator-cn', :'a514_now'::TIMESTAMPTZ + INTERVAL '9 days') AS a514_newer \gset
SELECT pg_temp.a514_assert(:'a514_newer'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.a514_id(705), 'reason', 'review'))
    AND NOT (:'a514_newer'::JSONB -> 'judgement' @> jsonb_build_array(jsonb_build_object('caseId', pg_temp.a514_id(705), 'reason', 'university'))),
  'a new file is checked again: ' || :'a514_newer');

-- ---------------------------------------------------------------------------
-- 4. A run started by the auto mode.
-- ---------------------------------------------------------------------------
UPDATE platform_private.ai_agents SET auto_send = TRUE WHERE organization_id = pg_temp.a514_id(1) AND key = 'curator-cn';
SELECT pg_temp.a514_service(format('SELECT platform.ai_agent_runtime_run_reserve_v1(%L, %L, %L, %L, NULL, NULL, %L, NULL, NULL)',
  pg_temp.a514_id(1), 'curator-cn', 'auto', 'auto:a514', 'A514 auto run')) AS a514_reserved \gset
SELECT pg_temp.a514_assert(:'a514_reserved'::JSONB ->> 'reserved' = 'true', 'an auto run can be reserved: ' || :'a514_reserved');
SELECT pg_temp.a514_service(format('SELECT platform.ai_agent_tool_send_message_v1(%L, %L, %L)', pg_temp.a514_id(1), 'curator-cn',
  jsonb_build_object('channel', 'portal', 'case_id', pg_temp.a514_id(706), 'text', 'A514 text from the run'))) AS a514_sent \gset
SELECT pg_temp.a514_assert(:'a514_sent'::JSONB ->> 'mode' = 'draft', 'the auto run never sends by itself: ' || :'a514_sent');
SELECT pg_temp.a514_service(format('SELECT platform.ai_agent_mcp_scope_check_v1(%L, %L, %L, %L)', pg_temp.a514_id(1), 'curator-cn',
  'create_task', '{}'::JSONB)) AS a514_scope_on \gset
SELECT pg_temp.a514_assert(:'a514_scope_on'::JSONB ->> 'allowed' = 'true', 'writing tools are open while on: ' || :'a514_scope_on');
SELECT pg_temp.a514_assert(pg_temp.a514_mode(1, 'off', 906) ->> 'mode' = 'off', 'stopped');
SELECT pg_temp.a514_service(format('SELECT platform.ai_agent_mcp_scope_check_v1(%L, %L, %L, %L)', pg_temp.a514_id(1), 'curator-cn',
  'create_task', '{}'::JSONB)) AS a514_scope_off \gset
SELECT pg_temp.a514_assert(:'a514_scope_off'::JSONB ->> 'reason' = 'autopilot_off', 'stop closes writing tools: ' || :'a514_scope_off');
SELECT pg_temp.a514_assert(pg_temp.a514_service(format('SELECT platform.ai_agent_mcp_scope_check_v1(%L, %L, %L, %L)',
  pg_temp.a514_id(1), 'curator-cn', 'get_case', '{}'::JSONB)) ->> 'allowed' = 'true', 'reading stays open');
SELECT pg_temp.a514_assert(pg_temp.a514_run('curator-cn', :'a514_now'::TIMESTAMPTZ + INTERVAL '1 day') ->> 'status' = 'off',
  'stopped: the job does nothing');

-- ---------------------------------------------------------------------------
-- 5. Rights and what staff see.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a514_staff(2, format('SELECT platform.ai_agent_autopilot_v1(%L, %L)', pg_temp.a514_id(1), 'curator-cn')) AS a514_view \gset
SELECT pg_temp.a514_assert(:'a514_view'::JSONB ->> 'mode' = 'off' AND :'a514_view'::JSONB -> 'today' ->> 'messages' IS NOT NULL
    AND position(pg_temp.a514_id(702)::TEXT IN :'a514_view') = 0,
  'the curator sees their own agent: ' || left(:'a514_view', 300));
SELECT pg_temp.a514_assert(pg_temp.a514_staff(2, format('SELECT platform.ai_agent_autopilot_v1(%L, %L)', pg_temp.a514_id(1),
  'curator-my')) ->> 'message' = 'ai_agent_forbidden', 'not the agent of another direction');
SELECT pg_temp.a514_assert(NOT has_function_privilege('anon', 'platform.ai_agent_autopilot_v1(uuid,text)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'platform.ai_agent_autopilot_set_v1(uuid,text,text,uuid)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'platform.ai_agent_autopilot_run_v1(uuid,text,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'platform_private.ai_agent_autopilot_plan(uuid,text,timestamptz)', 'EXECUTE'),
  'grants: the job for the service, the switch for staff, the plan for neither');

\echo A514_AUTOPILOT_SUITE_PASSED

ROLLBACK;
