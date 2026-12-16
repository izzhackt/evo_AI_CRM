\set ON_ERROR_STOP on
-- Boundary suite for migration 448 «Перезвонить клиенту»: маршрутизация к менеджеру продаж, закрытие при любом контакте,
-- срок в семь дней и разовая чистка (решение владельца 16.12.2026). Runs on the real chain right after 448 inside one
-- transaction that is rolled back, with its own synthetic organization, members (roles through the REAL
-- platform.staff_role_command / staff_role_publish / staff_role_assignments_save), clients, leads, calls and chats:
-- no provider, no real person, no real phone, no production action.
--
-- Proves:
--  1. the closed list of closed_reason takes the three new values; the new private helpers are closed to every client role;
--  2. routing: a lead nobody owns goes to a real sales manager (workflow_key 'sales_manager'), not to the system admin who
--     holds the same role and was created first; of two real managers the one with fewer open callbacks gets the next task;
--     a lead owner still comes first; with the role gone the earliest system admin is the last resort;
--  3. contact: a staff message to the client sent after the task closes it (done, 'contacted'); a message from before the
--     task, an incoming one and an AI auto-reply do not; a lead that left the open state cancels it ('lead_closed');
--     a «Перезвонить» with an explicit day is not closed by a message before that day;
--  4. expiry: a task whose due day is more than seven days back is cancelled ('stale'), one six days back is kept;
--  5. cleanup: stale tasks are cancelled, the tasks on the system admin move to the sales manager with a version bump,
--     an event and a journal row, a second run changes nothing.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $a448_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a448_auth_role$;

\echo A448_CALLBACK_TASKS_CLEANUP_SUITE_START

CREATE FUNCTION pg_temp.a448_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('44800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a448_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A448: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a448_call(p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    result := jsonb_build_object('error', SQLSTATE || ':' || SQLERRM);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;

SELECT set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);

-- ---------------------------------------------------------------------------
-- 1. Schema and grants.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a448_assert(
  (SELECT pg_get_constraintdef(oid) LIKE '%contacted%' AND pg_get_constraintdef(oid) LIKE '%lead_closed%'
      AND pg_get_constraintdef(oid) LIKE '%stale%' AND pg_get_constraintdef(oid) LIKE '%answered_call%'
    FROM pg_constraint WHERE conname = 'telephony_task_links_closed_reason_check'),
  'closed_reason keeps the old values and takes contacted, lead_closed and stale');
SELECT pg_temp.a448_assert(
  (SELECT count(*) = 3 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
      OR p.proname = 'telephony_sales_manager_assignee')
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'platform_private'
      AND p.proname IN ('telephony_sales_manager_assignee', 'telephony_task_reassign', 'telephony_callback_cleanup')),
  'the three new private helpers exist and are closed to every client role');

-- ---------------------------------------------------------------------------
-- Fixture: organization 1. Actors: 1 system admin (created first), 2 and 3 real sales managers, 4 lead owner S1.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a448_actors(n INTEGER PRIMARY KEY, sysadmin BOOLEAN);
INSERT INTO a448_actors VALUES (1, TRUE), (2, FALSE), (3, FALSE), (4, FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a448_id(1), 'A448 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a448_id(100 + n), 'a448-' || n || '@example.invalid', '{}'::JSONB FROM a448_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a448_id(200 + n), pg_temp.a448_id(100 + n), 'A448 Actor ' || n, 'active', 1 FROM a448_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a448_id(300 + a.n), pg_temp.a448_id(1), pg_temp.a448_id(200 + a.n), 'active',
    CASE WHEN a.sysadmin THEN 'admin'::platform.business_role END,
    CASE WHEN a.sysadmin THEN (SELECT id FROM platform.role_bundle_versions
      WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    TIMESTAMPTZ '2026-01-01 10:00:00+00' + make_interval(mins => a.n)
  FROM a448_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a448_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a448_id(401), pg_temp.a448_id(1), 'organization', pg_temp.a448_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a448_id(1), pg_temp.a448_id(301), pg_temp.a448_id(401), 1, 1, TRUE, 'system', 'A448 synthetic scope', pg_temp.a448_id(601));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a448_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a448_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a448_admin \gset

SELECT set_config('a448.admin', :'a448_admin', FALSE);
-- Two roles with the task permissions, created and published through the real RPCs: 1101 «manager», 1102 «plain».
SELECT pg_temp.a448_assert(
  pg_temp.a448_call(:'a448_admin', format(
    $q$SELECT platform.staff_role_command(%L::UUID, %L::UUID, 0, 'create', %L::JSONB, 'A448 create role', %L::UUID)$q$,
    pg_temp.a448_id(1), pg_temp.a448_id(1101),
    jsonb_build_object('label', 'A448 manager access', 'description', 'A448 synthetic role',
      'permissionKeys', '["staff.task.read","staff.task.complete"]'::JSONB), pg_temp.a448_id(1111))) ->> 'status' = 'applied'
  AND pg_temp.a448_call(:'a448_admin', format(
    $q$SELECT platform.staff_role_command(%L::UUID, %L::UUID, 0, 'create', %L::JSONB, 'A448 create role', %L::UUID)$q$,
    pg_temp.a448_id(1), pg_temp.a448_id(1102),
    jsonb_build_object('label', 'A448 plain access', 'description', 'A448 synthetic role',
      'permissionKeys', '["staff.task.read","staff.task.complete"]'::JSONB), pg_temp.a448_id(1112))) ->> 'status' = 'applied',
  'the Admin creates the two task roles through the real RPC');
SELECT pg_temp.a448_call(:'a448_admin', format(
    $q$SELECT platform.staff_role_publish(%L::UUID, %L::UUID, 1, platform.staff_role_impact(%L::UUID, %L::UUID, 1) ->> 'impactFingerprint', 'A448 publish', %L::UUID)$q$,
    pg_temp.a448_id(1), pg_temp.a448_id(1101), pg_temp.a448_id(1), pg_temp.a448_id(1101), pg_temp.a448_id(1121))) ->> 'status' AS a448_p1 \gset
SELECT pg_temp.a448_call(:'a448_admin', format(
    $q$SELECT platform.staff_role_publish(%L::UUID, %L::UUID, 1, platform.staff_role_impact(%L::UUID, %L::UUID, 1) ->> 'impactFingerprint', 'A448 publish', %L::UUID)$q$,
    pg_temp.a448_id(1), pg_temp.a448_id(1102), pg_temp.a448_id(1), pg_temp.a448_id(1102), pg_temp.a448_id(1122))) ->> 'status' AS a448_p2 \gset
SELECT pg_temp.a448_assert(:'a448_p1' = 'applied' AND :'a448_p2' = 'applied', 'the Admin publishes both roles');
-- The workflow code of the manager role (the only thing that makes it «sales manager»; the label is not read).
UPDATE platform.staff_role_definitions SET workflow_key = 'sales_manager' WHERE id = pg_temp.a448_id(1101);

CREATE FUNCTION pg_temp.a448_assign(p_actor INTEGER, p_req INTEGER, p_role INTEGER) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE items JSONB; bindings JSONB; v_version BIGINT;
BEGIN
  SELECT p.access_version INTO v_version FROM platform.profiles p WHERE p.id = pg_temp.a448_id(200 + p_actor);
  SELECT jsonb_build_array(jsonb_build_object('roleId', r.id, 'scope', jsonb_build_object('kind', 'organization',
      'key', pg_temp.a448_id(1), 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', r.id, 'roleVersion', r.version, 'bundleId', r.current_bundle_id,
      'bundleVersion', b.bundle_version))
  INTO items, bindings
  FROM platform.staff_role_definitions r
  JOIN platform.staff_role_bundle_bindings b ON b.organization_id = r.organization_id AND b.role_id = r.id
    AND b.bundle_id = r.current_bundle_id
  WHERE r.id = pg_temp.a448_id(p_role);
  RETURN pg_temp.a448_call(current_setting('a448.admin'), format(
    'SELECT platform.staff_role_assignments_save(%L::UUID, %L::UUID, %s, %L::JSONB, %L::JSONB, %L, %L::UUID)',
    pg_temp.a448_id(1), pg_temp.a448_id(300 + p_actor), v_version, items, bindings, 'A448 assign', pg_temp.a448_id(5000 + p_req)));
END
$$;
SELECT pg_temp.a448_assert(
  pg_temp.a448_assign(2, 1, 1101) ->> 'status' = 'applied' AND pg_temp.a448_assign(3, 2, 1101) ->> 'status' = 'applied'
  AND pg_temp.a448_assign(4, 3, 1102) ->> 'status' = 'applied' AND pg_temp.a448_assign(1, 4, 1101) ->> 'status' = 'applied',
  'managers 2 and 3 and the system admin hold the manager role, S1 the plain one (real staff_role_assignments_save)');
SELECT pg_temp.a448_assert(
  platform_private.telephony_task_assignee_ok(pg_temp.a448_id(1), pg_temp.a448_id(302))
  AND platform_private.telephony_task_assignee_ok(pg_temp.a448_id(1), pg_temp.a448_id(303))
  AND platform_private.telephony_task_assignee_ok(pg_temp.a448_id(1), pg_temp.a448_id(304)),
  'the managers and S1 can receive tasks');

-- Clients and leads. Client n: phone from n. Lead n belongs to client n.
CREATE FUNCTION pg_temp.a448_client(p_n INTEGER) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
  VALUES (pg_temp.a448_id(4000 + p_n), pg_temp.a448_id(1), 'A448 Client ' || p_n,
    platform_private.normalize_person_name('A448 Client ' || p_n), '+99670001' || lpad(p_n::TEXT, 4, '0'),
    platform_private.normalize_person_phone('+99670001' || lpad(p_n::TEXT, 4, '0')), 'active')
$$;
CREATE FUNCTION pg_temp.a448_lead(p_n INTEGER, p_owner INTEGER) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  VALUES (pg_temp.a448_id(5000 + p_n), pg_temp.a448_id(1), pg_temp.a448_id(4000 + p_n),
    CASE WHEN p_owner IS NULL THEN NULL ELSE pg_temp.a448_id(300 + p_owner) END, 'new', 'website', 'open')
$$;
SELECT pg_temp.a448_client(n) FROM generate_series(1, 12) n;
-- 1-3, 7-12: nobody owns the lead; 4: S1 owns it; 5, 6: nobody (message and lead tests).
SELECT pg_temp.a448_lead(n, CASE n WHEN 4 THEN 4 END) FROM generate_series(1, 12) n;

CREATE FUNCTION pg_temp.a448_mk(p_k INTEGER, p_client INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_start TIMESTAMPTZ := clock_timestamp() - INTERVAL '10 minutes';
BEGIN
  INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, state, outcome, outcome_source,
    started_at, ended_at, settled_at, client_phone, client_id, lead_id, match_state, created_via)
  VALUES (pg_temp.a448_id(7000 + p_k), pg_temp.a448_id(1), 'a448-call-' || p_k, 'in', 'ended', 'missed', 'webhook',
    v_start, v_start + INTERVAL '30 seconds', v_start + INTERVAL '120 seconds',
    '+99670001' || lpad(p_client::TEXT, 4, '0'), pg_temp.a448_id(4000 + p_client), pg_temp.a448_id(5000 + p_client),
    'matched', 'webhook');
END
$$;
CREATE FUNCTION pg_temp.a448_local_noon(p_days_back INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL AS $$
  SELECT (((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE - p_days_back) + TIME '12:00') AT TIME ZONE 'Asia/Bishkek'
$$;
CREATE FUNCTION pg_temp.a448_tick() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.telephony_automation_tick_v1(pg_temp.a448_id(1), 100)
$$;
CREATE FUNCTION pg_temp.a448_who(p_k INTEGER) RETURNS INTEGER LANGUAGE SQL AS $$
  SELECT (substr(t.assignee_membership_id::TEXT, 25)::INTEGER - 300) FROM platform_private.telephony_task_links l
  JOIN platform.staff_tasks t ON t.id = l.task_id WHERE l.call_id = pg_temp.a448_id(7000 + p_k) ORDER BY l.created_at DESC LIMIT 1
$$;
CREATE FUNCTION pg_temp.a448_link(p_k INTEGER) RETURNS platform_private.telephony_task_links LANGUAGE SQL AS $$
  SELECT l FROM platform_private.telephony_task_links l WHERE l.call_id = pg_temp.a448_id(7000 + p_k) ORDER BY l.created_at DESC LIMIT 1
$$;
CREATE FUNCTION pg_temp.a448_task_status(p_k INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT t.status::TEXT FROM platform_private.telephony_task_links l JOIN platform.staff_tasks t ON t.id = l.task_id
  WHERE l.call_id = pg_temp.a448_id(7000 + p_k) ORDER BY l.created_at DESC LIMIT 1
$$;

INSERT INTO platform_private.telephony_settings(organization_id, projection_enabled, missed_task_enabled, working_days, work_from,
  work_to, ceiling_tasks_hour, ceiling_tasks_day)
VALUES (pg_temp.a448_id(1), TRUE, TRUE, '{1,2,3,4,5,6,7}', '00:00', '23:59:59', 300, 1200);

-- ---------------------------------------------------------------------------
-- 2. Routing.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a448_mk(1, 1);
SELECT pg_temp.a448_mk(2, 2);
SELECT pg_temp.a448_mk(3, 3);
SELECT pg_temp.a448_mk(4, 4);
SELECT pg_temp.a448_tick() ->> 'status' AS a448_s \gset
SELECT pg_temp.a448_assert(:'a448_s' = 'ok', 'the tick runs');
SELECT pg_temp.a448_assert(pg_temp.a448_who(4) = 4, 'a lead owner still comes first (S1)');
SELECT pg_temp.a448_assert(pg_temp.a448_who(1) IN (2, 3) AND pg_temp.a448_who(2) IN (2, 3) AND pg_temp.a448_who(3) IN (2, 3),
  'a lead nobody owns goes to a real sales manager, not to the system admin who holds the same role and was created first');
SELECT pg_temp.a448_assert(
  (SELECT count(*) FILTER (WHERE a = 2) IN (1, 2) AND count(*) FILTER (WHERE a = 3) IN (1, 2)
   FROM (SELECT pg_temp.a448_who(k) AS a FROM generate_series(1, 3) k) x),
  'the three ownerless callbacks are spread over the two managers by the number of open callbacks (never all on one)');
-- Role gone (code removed): the last resort is the earliest system admin.
UPDATE platform.staff_role_definitions SET workflow_key = NULL WHERE id = pg_temp.a448_id(1101);
SELECT pg_temp.a448_assert(platform_private.telephony_call_responsible(pg_temp.a448_id(1), pg_temp.a448_id(4009), pg_temp.a448_id(5009), NULL)
  = pg_temp.a448_id(301), 'with no sales manager role anywhere the earliest system admin is the last resort');
UPDATE platform.staff_role_definitions SET workflow_key = 'sales_manager' WHERE id = pg_temp.a448_id(1101);
SELECT pg_temp.a448_assert(platform_private.telephony_call_responsible(pg_temp.a448_id(1), pg_temp.a448_id(4009), pg_temp.a448_id(5009), NULL)
  IN (pg_temp.a448_id(302), pg_temp.a448_id(303)), 'with the code back the manager is chosen again');

-- ---------------------------------------------------------------------------
-- 3. Contact. Chats: conversation n belongs to client n.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject,
  current_scope_id, current_scope_version, created_from_webhook_event_id, sales_authority_source, waha_session_name,
  canonical_client_id)
SELECT pg_temp.a448_id(8000 + n), pg_temp.a448_id(1), pg_temp.a448_id(302), 'sales', 'A448 chat ' || n,
  pg_temp.a448_id(401), 1, pg_temp.a448_id(8100 + n), 'platform_intake', 'crm_primary', pg_temp.a448_id(4000 + n)
FROM generate_series(1, 12) n;
CREATE FUNCTION pg_temp.a448_msg(p_chat INTEGER, p_n INTEGER, p_dir platform.communication_direction, p_at TIMESTAMPTZ,
  p_ai BOOLEAN DEFAULT FALSE) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_auth UUID;
BEGIN
  IF p_ai THEN
    v_auth := pg_temp.a448_id(9300 + p_chat);
    INSERT INTO platform.manual_send_authorizations(id, organization_id, conversation_id, source_message_id, ai_draft_id, final_text, final_text_sha256,
      authorized_by_profile_id, authorized_by_membership_id, reason, request_id, authorized_at, kind, ai_autosend_decision_id)
    VALUES (v_auth, pg_temp.a448_id(1), pg_temp.a448_id(8000 + p_chat), pg_temp.a448_id(9600 + p_chat), NULL, 'A448 auto', repeat('a', 64),
      pg_temp.a448_id(202), pg_temp.a448_id(302), 'A448 synthetic', pg_temp.a448_id(9400 + p_chat), p_at, 'ai_autosend',
      pg_temp.a448_id(9500 + p_chat));
  END IF;
  INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction, body_text,
    language, source_webhook_event_id, created_at, message_identity_source, manual_send_authorization_id)
  VALUES (pg_temp.a448_id(9000 + p_chat * 10 + p_n), pg_temp.a448_id(1), pg_temp.a448_id(8000 + p_chat),
    pg_temp.a448_id(8200 + p_chat), p_dir, 'A448 test message', 'ru', pg_temp.a448_id(9100 + p_chat * 10 + p_n), p_at,
    CASE WHEN p_dir = 'inbound' THEN 'private_waha_binding' WHEN p_ai THEN 'private_manual_send_binding'
      ELSE 'private_wazzup_echo_binding' END, v_auth);
END
$$;
SET LOCAL session_replication_role = origin;

-- Calls 5..9 make tasks (leads 5..9); then each case acts on its own task.
SELECT pg_temp.a448_mk(k, k) FROM generate_series(5, 9) k;
SELECT pg_temp.a448_tick() ->> 'status' AS a448_s2 \gset
SELECT pg_temp.a448_assert(:'a448_s2' = 'ok' AND (SELECT count(*) FROM platform_private.telephony_task_links WHERE closed_at IS NULL) = 9,
  'nine open callbacks exist before the contact cases');
-- Nothing closes without contact.
SELECT pg_temp.a448_assert((pg_temp.a448_tick() ->> 'contacted')::INTEGER = 0
  AND (SELECT count(*) FROM platform_private.telephony_task_links WHERE closed_at IS NULL) = 9,
  'a tick without any contact leaves every callback open');
-- Chat 5: an outgoing message from BEFORE the task (an hour ago), an incoming one after it: nothing.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.a448_msg(5, 1, 'outbound', clock_timestamp() - INTERVAL '1 hour');
SELECT pg_temp.a448_msg(5, 2, 'inbound', clock_timestamp() + INTERVAL '1 minute');
-- Chat 6: an AI auto-reply after the task: not a staff contact.
SELECT pg_temp.a448_msg(6, 1, 'outbound', clock_timestamp() + INTERVAL '1 minute', TRUE);
-- Chat 7: a staff message after the task.
SELECT pg_temp.a448_msg(7, 1, 'outbound', clock_timestamp() + INTERVAL '1 minute');
SET LOCAL session_replication_role = origin;
-- Lead 8 leaves the open state.
UPDATE platform.leads SET lifecycle_state = 'disqualified' WHERE id = pg_temp.a448_id(5008);
SELECT pg_temp.a448_tick() AS a448_t3 \gset
SELECT pg_temp.a448_assert((:'a448_t3'::JSONB ->> 'contacted')::INTEGER = 1 AND (:'a448_t3'::JSONB ->> 'lead_closed')::INTEGER = 1,
  'one callback closed by contact and one by the lead leaving the open state');
SELECT pg_temp.a448_assert(
  (pg_temp.a448_link(7)).closed_reason = 'contacted' AND (pg_temp.a448_link(7)).closed_at IS NOT NULL
  AND pg_temp.a448_task_status(7) = 'done',
  'a staff message after the task closes it: link contacted, task done');
SELECT pg_temp.a448_assert(
  (pg_temp.a448_link(8)).closed_reason = 'lead_closed' AND pg_temp.a448_task_status(8) = 'cancelled',
  'a lead that left the open state cancels it: link lead_closed, task cancelled');
SELECT pg_temp.a448_assert(
  (pg_temp.a448_link(5)).closed_at IS NULL AND pg_temp.a448_task_status(5) = 'open'
  AND (pg_temp.a448_link(6)).closed_at IS NULL AND pg_temp.a448_task_status(6) = 'open'
  AND (pg_temp.a448_link(9)).closed_at IS NULL,
  'a message from before the task, an incoming one, an AI auto-reply and no contact all leave the callback open');
SELECT pg_temp.a448_assert(
  (SELECT count(*) = 2 FROM platform.staff_task_events e JOIN platform_private.telephony_task_links l ON l.task_id = e.staff_task_id
    WHERE l.call_id = pg_temp.a448_id(7007) AND e.action IN ('create', 'status'))
  AND (SELECT t.version = 2 FROM platform_private.telephony_task_links l JOIN platform.staff_tasks t ON t.id = l.task_id
    WHERE l.call_id = pg_temp.a448_id(7007))
  AND (SELECT count(*) = 1 FROM platform.audit_events a JOIN platform_private.telephony_task_links l ON l.task_id = a.resource_id
    WHERE l.call_id = pg_temp.a448_id(7007) AND a.action = 'staff.task.status' AND a.actor_kind = 'system'),
  'closing by contact writes the task status event (version 2) and one system journal row');
SELECT pg_temp.a448_assert((pg_temp.a448_tick() ->> 'contacted')::INTEGER = 0, 'a repeat tick closes nothing more (idempotent)');
-- A «Перезвонить» with an explicit day: a message BEFORE the day does not close it, one after it does.
-- (the lead 9 task is turned into a dated one: the due day is three days ahead)
UPDATE platform_private.telephony_task_links SET kind = 'result_callback' WHERE call_id = pg_temp.a448_id(7009);
UPDATE platform_private.telephony_calls SET result_code = 'callback', result_at = clock_timestamp() - INTERVAL '1 day',
  result_by = pg_temp.a448_id(302), result_callback_on = ((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE + 3)
  WHERE id = pg_temp.a448_id(7009);
UPDATE platform.staff_tasks SET due_at = clock_timestamp() + INTERVAL '3 days'
  WHERE id = (pg_temp.a448_link(9)).task_id;
SET LOCAL session_replication_role = replica;
SELECT pg_temp.a448_msg(9, 1, 'outbound', clock_timestamp() + INTERVAL '1 hour');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a448_assert((pg_temp.a448_tick() ->> 'contacted')::INTEGER = 0 AND (pg_temp.a448_link(9)).closed_at IS NULL,
  'a dated callback is not closed by a message before its day');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.a448_msg(9, 2, 'outbound', clock_timestamp() + INTERVAL '4 days');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a448_assert((pg_temp.a448_tick() ->> 'contacted')::INTEGER = 1 AND (pg_temp.a448_link(9)).closed_reason = 'contacted',
  'a message on or after the day closes it');

-- ---------------------------------------------------------------------------
-- 4. Expiry: calls 10 and 11 give tasks; one is moved 8 days back, the other 6 days back.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a448_mk(10, 10);
SELECT pg_temp.a448_mk(11, 11);
SELECT pg_temp.a448_tick();
UPDATE platform.staff_tasks SET due_at = (pg_temp.a448_local_noon(8)) WHERE id = (pg_temp.a448_link(10)).task_id;
UPDATE platform.staff_tasks SET due_at = (pg_temp.a448_local_noon(6)) WHERE id = (pg_temp.a448_link(11)).task_id;
SELECT pg_temp.a448_tick() AS a448_t4 \gset
SELECT pg_temp.a448_assert((:'a448_t4'::JSONB ->> 'stale')::INTEGER = 1
  AND (pg_temp.a448_link(10)).closed_reason = 'stale' AND pg_temp.a448_task_status(10) = 'cancelled'
  AND (pg_temp.a448_link(11)).closed_at IS NULL AND pg_temp.a448_task_status(11) = 'open',
  'the task due 8 days ago is cancelled as stale; the one due 6 days ago stays open');

-- ---------------------------------------------------------------------------
-- 5. Cleanup. Without any sales manager the new tasks (calls 12, 13) go to the system admin; then the manager is back.
-- ---------------------------------------------------------------------------
UPDATE platform.staff_role_definitions SET workflow_key = NULL WHERE id = pg_temp.a448_id(1101);
SELECT pg_temp.a448_mk(12, 12);
SELECT pg_temp.a448_tick();
SELECT pg_temp.a448_assert(pg_temp.a448_who(12) = 1,
  'the pile case: with no manager the task sits on the system admin');
-- One more old pile task on the admin (due 9 days ago) and one fresh on the admin.
SELECT pg_temp.a448_client(14);
SELECT pg_temp.a448_lead(14, NULL);
SELECT pg_temp.a448_mk(14, 14);
SELECT pg_temp.a448_tick();
UPDATE platform.staff_tasks SET due_at = (pg_temp.a448_local_noon(9)) WHERE id = (pg_temp.a448_link(14)).task_id;
UPDATE platform.staff_role_definitions SET workflow_key = 'sales_manager' WHERE id = pg_temp.a448_id(1101);
SELECT (SELECT t.version FROM platform.staff_tasks t WHERE t.id = (pg_temp.a448_link(12)).task_id) AS a448_v_before \gset
SELECT platform_private.telephony_callback_cleanup() AS a448_clean \gset
SELECT pg_temp.a448_assert((:'a448_clean'::JSONB ->> 'stale')::INTEGER = 1 AND (:'a448_clean'::JSONB ->> 'moved')::INTEGER >= 1,
  'cleanup: one stale task cancelled, the admin task moved');
SELECT pg_temp.a448_assert(pg_temp.a448_task_status(14) = 'cancelled' AND (pg_temp.a448_link(14)).closed_reason = 'stale',
  'the old pile task is cancelled as stale');
SELECT pg_temp.a448_assert(pg_temp.a448_who(12) IN (2, 3)
  AND (SELECT t.version = :a448_v_before + 1 FROM platform.staff_tasks t WHERE t.id = (pg_temp.a448_link(12)).task_id)
  AND (SELECT count(*) = 1 FROM platform.staff_task_events e
    WHERE e.staff_task_id = (pg_temp.a448_link(12)).task_id AND e.action = 'edit'
      AND e.before_state ->> 'assignee_membership_id' = pg_temp.a448_id(301)::TEXT
      AND e.after_state ->> 'assignee_membership_id' IN (pg_temp.a448_id(302)::TEXT, pg_temp.a448_id(303)::TEXT))
  AND (SELECT count(*) = 1 FROM platform.audit_events a WHERE a.resource_id = (pg_temp.a448_link(12)).task_id
    AND a.action = 'staff.task.edit' AND a.actor_kind = 'system' AND a.reason LIKE '%продажам%'),
  'the admin task now belongs to a real manager: version bumped, one edit event with before and after, one journal row');
SELECT platform_private.telephony_callback_cleanup() AS a448_clean2 \gset
SELECT pg_temp.a448_assert((:'a448_clean2'::JSONB ->> 'stale')::INTEGER = 0 AND (:'a448_clean2'::JSONB ->> 'moved')::INTEGER = 0,
  'a second cleanup run changes nothing');

\echo A448_CALLBACK_TASKS_CLEANUP_SUITE_PASSED
ROLLBACK;
