\set ON_ERROR_STOP on
-- Boundary suite for migration 449 «notify_staff пишет уведомление, а не задачу» (решение владельца 16.12.2026).
-- Runs on the real chain right after 449 inside one transaction that is rolled back, with its own synthetic organization,
-- an Admin (the agents' responsible person) and one curator. No provider, no Claude call, no real person.
--
-- Proves:
--  1. notify_staff creates one 'ai_notice' notification per recipient and NO staff task; the answer keeps `created`
--     (staff_id + notification_id) and `deduplicated`; dedupe_key still silences repeats; by direction works; the
--     audit row names the notification; bad selectors keep their error codes;
--  2. the bell (staff_notifications_page_v2) shows the notice to its recipient only, with title and text, unread;
--     reading it through the normal command marks it read;
--  3. the cleanup cancels open tasks that notify_staff created (found by the audit trail), writes a status event and an audit row,
--     marks their old bell rows read and does not notify anyone; it leaves a create_task task, an already done task and a
--     task that merely looks the same by title alone; a second run changes nothing.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A449_AI_NOTIFY_STAFF_SUITE_START

CREATE FUNCTION pg_temp.a449_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('44900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a449_id(INTEGER) TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.a449_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A449: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a449_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
GRANT EXECUTE ON FUNCTION pg_temp.a449_call(TEXT, TEXT, TEXT) TO authenticated, service_role;
CREATE FUNCTION pg_temp.a449_tool(p_args TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a449_call('service_role', '{"role":"service_role"}',
    format('SELECT platform.ai_agent_tool_notify_staff_v1(%L, ''director'', %L::jsonb)', pg_temp.a449_id(1), p_args))
$$;

-- ---------------------------------------------------------------------------
-- Fixture: 1 Admin (system admin = responsible), 2 curator (direction CN), 3 curator without direction.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a449_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a449_actors VALUES (1, 'admin', TRUE), (2, 'curator', FALSE), (3, 'curator', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a449_id(1), 'A449 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a449_id(100 + n), 'a449-' || n || '@example.invalid', '{}'::JSONB FROM a449_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a449_id(200 + n), pg_temp.a449_id(100 + n), 'A449 Actor ' || n, 'active', 1 FROM a449_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a449_id(300 + a.n), pg_temp.a449_id(1), pg_temp.a449_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a449_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a449_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a449_id(401), pg_temp.a449_id(1), 'organization', pg_temp.a449_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a449_id(1), pg_temp.a449_id(300 + n), pg_temp.a449_id(401), 1, 1, TRUE, 'system', 'A449 synthetic scope',
    pg_temp.a449_id(600 + n) FROM a449_actors;
INSERT INTO platform.staff_organizational_details(organization_id, membership_id)
  VALUES (pg_temp.a449_id(1), pg_temp.a449_id(302)) ON CONFLICT DO NOTHING;
INSERT INTO platform.staff_direction_assignments(organization_id, membership_id, direction_code)
  VALUES (pg_temp.a449_id(1), pg_temp.a449_id(302), 'CN');
CREATE TEMP TABLE a449_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a449_claims TO authenticated;
INSERT INTO a449_claims SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a449_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a449_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM a449_actors a;
-- Who may receive an assignment is 317's rule (role grants, tested in its own suite). Here every active staff member may, so the
-- fixture stays small; the stand-in lives only in this rolled-back transaction.
CREATE OR REPLACE FUNCTION platform_private.ai_agent_staff_assignable(p_organization_id UUID, p_membership_id UUID)
RETURNS BOOLEAN LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform.organization_memberships m
    WHERE m.organization_id = p_organization_id AND m.id = p_membership_id AND m.status = 'active'
      AND m."current_role" IS DISTINCT FROM 'student')
$$;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a449_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.a449_id(1);
SELECT pg_temp.a449_assert(platform_private.ai_agent_staff_assignable(pg_temp.a449_id(1), pg_temp.a449_id(302))
  AND platform_private.ai_agents_responsible(pg_temp.a449_id(1)) IS NOT NULL, 'fixture: the curator can be a recipient');

-- ---------------------------------------------------------------------------
-- 1. notify_staff writes a notification, not a task.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a449_tool(format('{"staff_id":"%s","title":"Неделя 50: сводка","body":"Подробности в отчёте","dedupe_key":"w50"}', pg_temp.a449_id(302))) AS a449_n1 \gset
SELECT pg_temp.a449_assert(jsonb_array_length((:'a449_n1'::JSONB) -> 'created') = 1 AND (:'a449_n1'::JSONB) ->> 'deduplicated' = 'false'
  AND (:'a449_n1'::JSONB) -> 'created' -> 0 ->> 'staff_id' = pg_temp.a449_id(302)::TEXT
  AND (:'a449_n1'::JSONB) -> 'created' -> 0 ? 'notification_id',
  'notify_staff answers with created[{staff_id, notification_id}] and deduplicated: ' || :'a449_n1');
SELECT pg_temp.a449_assert(
  (SELECT count(*) = 1 FROM platform.staff_notifications n
    WHERE n.id = ((:'a449_n1'::JSONB) -> 'created' -> 0 ->> 'notification_id')::UUID AND n.kind = 'ai_notice'
      AND n.recipient_membership_id = pg_temp.a449_id(302) AND n.ai_title = 'Неделя 50: сводка' AND n.ai_body = 'Подробности в отчёте'
      AND n.read_at IS NULL AND n.staff_task_id IS NULL)
  AND (SELECT count(*) = 0 FROM platform.staff_tasks WHERE organization_id = pg_temp.a449_id(1)),
  'one ai_notice for the recipient, and no staff task at all');
SELECT pg_temp.a449_assert(
  (SELECT count(*) = 1 FROM platform.audit_events e
    WHERE e.organization_id = pg_temp.a449_id(1) AND e.action = 'ai.agent.tool.write' AND e.resource_type = 'staff_notification'
      AND e.resource_id = ((:'a449_n1'::JSONB) -> 'created' -> 0 ->> 'notification_id')::UUID AND e.after_state ->> 'tool' = 'notify_staff')
  AND 'staff_notification' = ANY (platform_private.p7a_safe_audit_resource_types()),
  'the audit row names the notification, and the type is in the safe list');
SELECT pg_temp.a449_assert(
  pg_temp.a449_tool(format('{"staff_id":"%s","title":"Неделя 50: сводка","body":"Подробности в отчёте","dedupe_key":"w50"}', pg_temp.a449_id(302)))
    = '{"created":[],"deduplicated":true}'::JSONB
  AND jsonb_array_length(pg_temp.a449_tool(format('{"staff_id":"%s","title":"Другое","body":"Текст","dedupe_key":"w51"}', pg_temp.a449_id(302))) -> 'created') = 1
  AND (pg_temp.a449_tool('{"direction":"CN","title":"Направление","body":"Тест"}') -> 'created' -> 0 ->> 'staff_id') = pg_temp.a449_id(302)::TEXT,
  'dedupe_key silences a repeat for 24 hours, another key notifies again, direction selects the member');
SELECT pg_temp.a449_assert((SELECT count(*) = 3 FROM platform.staff_notifications WHERE kind = 'ai_notice'),
  'exactly three notices so far: the first, the other key, the direction one');
SELECT pg_temp.a449_assert(
  (pg_temp.a449_tool('{"direction":"TR","title":"t","body":"b"}') ->> 'error') = 'P0002'
  AND (pg_temp.a449_tool('{"title":"t","body":"b"}') ->> 'error') = '22023'
  AND (pg_temp.a449_tool(format('{"staff_id":"%s","direction":"CN","title":"t","body":"b"}', pg_temp.a449_id(302))) ->> 'error') = '22023',
  'an empty direction is not found, exactly one selector is required');
SELECT pg_temp.a449_assert((SELECT count(*) = 0 FROM platform.staff_tasks WHERE organization_id = pg_temp.a449_id(1))
  AND (SELECT count(*) = 3 FROM platform.staff_notifications WHERE kind = 'ai_notice'), 'refused calls changed nothing, still no task');

-- ---------------------------------------------------------------------------
-- 2. The bell.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a449_call('authenticated', (SELECT claims FROM a449_claims WHERE actor = 2),
  format('SELECT platform.staff_notifications_page_v2(%L, NULL, NULL)', pg_temp.a449_id(1))) AS a449_page2 \gset
SELECT pg_temp.a449_call('authenticated', (SELECT claims FROM a449_claims WHERE actor = 3),
  format('SELECT platform.staff_notifications_page_v2(%L, NULL, NULL)', pg_temp.a449_id(1))) AS a449_page3 \gset
SELECT pg_temp.a449_assert(
  (:'a449_page2'::JSONB ->> 'unread_count') = '3' AND jsonb_array_length(:'a449_page2'::JSONB -> 'items') = 3
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(:'a449_page2'::JSONB -> 'items') i
    WHERE i ->> 'kind' = 'ai_notice' AND i ->> 'ai_title' = 'Неделя 50: сводка' AND i ->> 'ai_body' = 'Подробности в отчёте' AND i -> 'read_at' = 'null'::JSONB)
  AND (:'a449_page3'::JSONB ->> 'unread_count') = '0' AND jsonb_array_length(:'a449_page3'::JSONB -> 'items') = 0,
  'the recipient sees the notices with title and text, unread; another member sees none: ' || left(:'a449_page2', 300));
SELECT pg_temp.a449_call('authenticated', (SELECT claims FROM a449_claims WHERE actor = 2),
  format('SELECT platform.mark_all_staff_notifications_read(%L)', pg_temp.a449_id(1))) AS a449_read \gset
SELECT pg_temp.a449_assert((SELECT count(*) = 3 FROM platform.staff_notifications WHERE kind = 'ai_notice' AND read_at IS NOT NULL),
  'mark-all-read reaches the notices: ' || :'a449_read');

-- ---------------------------------------------------------------------------
-- 3. The cleanup of the tasks the old notify_staff made.
-- ---------------------------------------------------------------------------
INSERT INTO platform.staff_tasks (id, organization_id, creator_membership_id, assignee_membership_id, title, description, status, priority, due_on)
VALUES
  (pg_temp.a449_id(901), pg_temp.a449_id(1), pg_temp.a449_id(301), pg_temp.a449_id(302), '[ИИ] Неделя 49: сводка', 'old notify_staff', 'open', 'high', CURRENT_DATE),
  (pg_temp.a449_id(902), pg_temp.a449_id(1), pg_temp.a449_id(301), pg_temp.a449_id(302), '[ИИ «Директор»] Позвонить', 'real create_task', 'open', 'normal', CURRENT_DATE),
  (pg_temp.a449_id(903), pg_temp.a449_id(1), pg_temp.a449_id(301), pg_temp.a449_id(302), '[ИИ] Давно сделано', 'old notify_staff, done', 'done', 'high', CURRENT_DATE),
  (pg_temp.a449_id(904), pg_temp.a449_id(1), pg_temp.a449_id(301), pg_temp.a449_id(302), '[ИИ] Похоже по названию', 'a person typed this', 'open', 'high', CURRENT_DATE),
  (pg_temp.a449_id(905), pg_temp.a449_id(1), pg_temp.a449_id(301), pg_temp.a449_id(302), '[ИИ] Неделя 48: сводка', 'old notify_staff, in progress', 'in_progress', 'high', CURRENT_DATE);
SELECT platform_private.ai_agent_audit(pg_temp.a449_id(1), NULL, 'director', 'ai.agent.tool.write', 'staff_task', pg_temp.a449_id(n), NULL,
    jsonb_build_object('agentKey', 'director', 'tool', t, 'taskId', pg_temp.a449_id(n)), 'A449 fixture')
  FROM (VALUES (901, 'notify_staff'), (902, 'create_task'), (903, 'notify_staff'), (905, 'notify_staff')) AS v(n, t);
INSERT INTO platform.staff_notifications (organization_id, recipient_membership_id, event_key, kind, staff_task_id)
  VALUES (pg_temp.a449_id(1), pg_temp.a449_id(302), 'a449-bell-901', 'task_assigned', pg_temp.a449_id(901)),
         (pg_temp.a449_id(1), pg_temp.a449_id(302), 'a449-bell-902', 'task_assigned', pg_temp.a449_id(902));
SELECT count(*) AS a449_notes_before FROM platform.staff_notifications \gset

SELECT platform_private.ai_notify_staff_tasks_cleanup_v1() AS a449_cancelled \gset
SELECT pg_temp.a449_assert(:'a449_cancelled'::INTEGER = 2, 'the cleanup reports the two open notify_staff tasks: ' || :'a449_cancelled');
SELECT pg_temp.a449_assert(
  (SELECT status::TEXT FROM platform.staff_tasks WHERE id = pg_temp.a449_id(901)) = 'cancelled'
  AND (SELECT status::TEXT FROM platform.staff_tasks WHERE id = pg_temp.a449_id(905)) = 'cancelled'
  AND (SELECT status::TEXT FROM platform.staff_tasks WHERE id = pg_temp.a449_id(902)) = 'open'
  AND (SELECT status::TEXT FROM platform.staff_tasks WHERE id = pg_temp.a449_id(903)) = 'done'
  AND (SELECT status::TEXT FROM platform.staff_tasks WHERE id = pg_temp.a449_id(904)) = 'open',
  'cancelled: the notify_staff tasks; kept: the create_task task, the done one, and the one that only looks the same by title');
SELECT pg_temp.a449_assert(
  (SELECT count(*) = 1 FROM platform.staff_task_events e WHERE e.staff_task_id = pg_temp.a449_id(901) AND e.action = 'status'
    AND e.version = 2 AND e.after_state ->> 'status' = 'cancelled' AND e.before_state ->> 'status' = 'open')
  AND (SELECT count(*) = 0 FROM platform.staff_task_events e WHERE e.staff_task_id IN (pg_temp.a449_id(902), pg_temp.a449_id(903), pg_temp.a449_id(904)))
  AND (SELECT count(*) = 1 FROM platform.audit_events e WHERE e.resource_id = pg_temp.a449_id(901) AND e.action = 'staff.task.status'),
  'the cancel is written like the normal path: a status event and an audit row, and only for the cancelled tasks');
SELECT pg_temp.a449_assert(
  (SELECT read_at IS NOT NULL FROM platform.staff_notifications WHERE event_key = 'a449-bell-901')
  AND (SELECT read_at IS NULL FROM platform.staff_notifications WHERE event_key = 'a449-bell-902')
  AND (SELECT count(*) FROM platform.staff_notifications) = :'a449_notes_before'::BIGINT,
  'old bell rows of the cancelled tasks are read, the others untouched, and the cancel notified nobody');
SELECT pg_temp.a449_assert(platform_private.ai_notify_staff_tasks_cleanup_v1() = 0, 'a second run changes nothing');

\echo A449_AI_NOTIFY_STAFF_SUITE_PASSED
ROLLBACK;
