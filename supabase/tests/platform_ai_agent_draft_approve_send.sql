\set ON_ERROR_STOP on
-- Boundary suite for migration 481 «Одобрить и отправить». Runs on the real chain right after 481 inside one transaction that is
-- rolled back, with a synthetic organization, members, Wazzup elements and clients: no Wazzup, no WhatsApp, no message to anyone,
-- no real number or key. The draft comes from the REAL agent tool, the send chain is the REAL manual one (authorization ->
-- queue -> exact claim -> finish).
--
-- Proves:
--  1. posture: `ai_agents_draft_approve_send_v1` is a definer with an empty search_path, for a staff session only;
--  2. the agent tool marks a draft `receive_only` only where a member cannot reply either; it never sends by itself;
--  3. approval authorizes the approver's own manual send of the edited, trimmed text (one authorization, one work item, draft
--     `sending`); a replay of the click, and the chat's own request with the same id, answer with the same authorization;
--     the claim, the finish and the draft mark complete it, the echo adds no second message, a second approval is refused;
--  4. every refusal writes no authorization and names its reason: sending off, stale channel, a newer client message, a closed
--     chat, the same reply already sent, the same text still queued, an approver who may not write to the chat.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A481_DRAFT_APPROVE_SEND_SUITE_START

CREATE FUNCTION pg_temp.a481_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('48100000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a481_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A481: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a481_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a481_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a481_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE TEMP TABLE a481_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a481_claims TO authenticated;
CREATE FUNCTION pg_temp.a481_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a481_call('authenticated', (SELECT claims FROM a481_claims WHERE actor = p_actor), p_sql)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a481_id(INTEGER) TO authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- Fixture: one organization. 1 system Admin; 2 a member who may manage the Sales agent but may not write to chats.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a481_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a481_actors VALUES (1, 'admin', TRUE), (2, NULL, FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a481_id(1), 'A481 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a481_id(100 + n), 'a481-' || n || '@example.invalid', '{}'::JSONB FROM a481_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a481_id(200 + n), pg_temp.a481_id(100 + n), 'A481 Actor ' || n, 'active', 1 FROM a481_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a481_id(300 + a.n), pg_temp.a481_id(1), pg_temp.a481_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a481_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a481_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a481_id(401), pg_temp.a481_id(1), 'organization', pg_temp.a481_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a481_id(1), pg_temp.a481_id(301), pg_temp.a481_id(401), 1, 1, TRUE, 'system', 'A481 synthetic scope', pg_temp.a481_id(601));
CREATE FUNCTION pg_temp.a481_claims_for(p_n INTEGER) RETURNS TEXT LANGUAGE SQL VOLATILE AS $$
  SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a481_id(100 + p_n),
    'claims', jsonb_build_object('sub', pg_temp.a481_id(100 + p_n), 'role', 'authenticated'))) -> 'claims')::TEXT
$$;
INSERT INTO a481_claims(actor, claims) SELECT a.n, pg_temp.a481_claims_for(a.n) FROM a481_actors a;
CREATE TEMP TABLE a481_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a481_id(1);
GRANT SELECT ON a481_versions TO authenticated;
SELECT claims AS a481_admin_claims FROM a481_claims WHERE actor = 1 \gset
SET LOCAL request.jwt.claims TO :'a481_admin_claims';
SET LOCAL ROLE authenticated;
DO $a481_role$
DECLARE published JSONB; v_role UUID := pg_temp.a481_id(1101);
BEGIN
  PERFORM platform.staff_role_command(pg_temp.a481_id(1), v_role, 0, 'create',
    jsonb_build_object('label', 'A481 ИИ и лиды', 'description', 'Migration 481 synthetic role',
      'permissionKeys', '["ai.agent.manage","ai.agent.use","organization.read","lead.read","lead.sales.workflow.manage"]'::JSONB),
    'A481 create role', pg_temp.a481_id(1121));
  published := platform.staff_role_publish(pg_temp.a481_id(1), v_role, 1,
    platform.staff_role_impact(pg_temp.a481_id(1), v_role, 1) ->> 'impactFingerprint', 'A481 publish role', pg_temp.a481_id(1122));
  PERFORM platform.staff_role_assignments_save(pg_temp.a481_id(1), pg_temp.a481_id(302),
    (SELECT access_version FROM a481_versions WHERE membership_id = pg_temp.a481_id(302)),
    jsonb_build_array(jsonb_build_object('roleId', v_role,
      'scope', jsonb_build_object('kind', 'organization', 'key', pg_temp.a481_id(1), 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', v_role, 'roleVersion', 2, 'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
    'A481 grant role', pg_temp.a481_id(1123));
END
$a481_role$;
RESET ROLE;
UPDATE a481_claims c SET claims = pg_temp.a481_claims_for(c.actor);

CREATE TEMP TABLE a481_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a481_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a481_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a481_id(9001) $$;
CREATE FUNCTION pg_temp.a481_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a481_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE TEMP SEQUENCE a481_req START 8000;
CREATE FUNCTION pg_temp.a481_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.a481_id(nextval('a481_req')::INTEGER) $$;
-- One Wazzup message element (inbound, or an echo of a reply typed on the phone), persisted and projected.
CREATE FUNCTION pg_temp.a481_ingest(p_id TEXT, p_chat TEXT, p_text TEXT, p_n INTEGER, p_echo BOOLEAN DEFAULT FALSE) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE v_message JSONB; v_elements JSONB; r JSONB; v_event UUID;
BEGIN
  v_message := jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a481_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', pg_temp.a481_ts(p_n), 'type', 'text', 'isEcho', p_echo, 'text', p_text,
    'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END, 'authorId', CASE WHEN p_echo THEN 'a481-phone' END));
  v_elements := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', v_message));
  r := pg_temp.a481_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a481_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'A481 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a481_id(1) AND e.provider = 'wazzup' AND e.event_type = 'message' AND e.payload_id = p_id
  ORDER BY e.received_at DESC LIMIT 1;
  RETURN pg_temp.a481_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a481_id(1), v_event,
    pg_temp.a481_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.a481_conv(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a481_id(1) AND b.chat_digits = p_digits
$$;
CREATE FUNCTION pg_temp.a481_flag(p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a481_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, %L, %L)', pg_temp.a481_id(1), p_on, pg_temp.a481_rq()))
$$;
CREATE FUNCTION pg_temp.a481_observe(p_state TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a481_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, %L, %L)', pg_temp.a481_id(1), pg_temp.a481_channel(),
    p_state, clock_timestamp()))
$$;
-- A draft written by the real agent tool; returns its id.
CREATE FUNCTION pg_temp.a481_draft(p_conv UUID, p_text TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.a481_svc(format('SELECT platform.ai_agent_tool_send_message_v1(%L, ''sales'', %L::jsonb)', pg_temp.a481_id(1),
    jsonb_build_object('channel', 'whatsapp', 'conversation_id', p_conv, 'text', p_text, 'reason', 'A481 проверка')));
  IF (r ->> 'status') IS DISTINCT FROM 'draft_created' THEN RAISE EXCEPTION 'A481 draft: %', r; END IF;
  RETURN (r ->> 'draft_id')::UUID;
END
$$;
CREATE FUNCTION pg_temp.a481_row(p_draft UUID) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object('status', d.status, 'failure', d.failure_code, 'byAgent', d.sent_by_agent,
    'authorizationId', d.provider ->> 'authorizationId', 'workItemId', d.provider ->> 'workItemId')
  FROM platform_private.ai_agent_drafts d WHERE d.id = p_draft
$$;
CREATE FUNCTION pg_temp.a481_approve(p_draft UUID, p_request UUID DEFAULT NULL, p_edit TEXT DEFAULT NULL, p_actor INTEGER DEFAULT 1)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a481_as(p_actor, format('SELECT platform.ai_agents_draft_approve_send_v1(%L, %L, %L, %L)',
    pg_temp.a481_id(1), p_draft, p_edit, COALESCE(p_request, pg_temp.a481_rq())))
$$;
-- The chat's own authorization request (what the app calls to deliver), under the given click id.
CREATE FUNCTION pg_temp.a481_manual(p_conv UUID, p_text TEXT, p_request UUID) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_source UUID := platform_private.ai_latest_inbound(pg_temp.a481_id(1), p_conv);
BEGIN
  RETURN pg_temp.a481_as(1, format($q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL, %L, 'staff_chat_reply', %L, %L)$q$,
    pg_temp.a481_id(1), p_conv, v_source, p_text,
    encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.a481_id(1)::TEXT, p_conv::TEXT,
      v_source::TEXT, 'staff-authored', p_request::TEXT])::TEXT, 'UTF8')), 'hex'), p_request));
END
$$;
CREATE FUNCTION pg_temp.a481_authorizations() RETURNS BIGINT LANGUAGE SQL STABLE AS $$
  SELECT count(*) FROM platform.manual_send_authorizations WHERE organization_id = pg_temp.a481_id(1)
$$;

SELECT pg_temp.a481_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0042'', %L, %L)',
  pg_temp.a481_id(1), pg_temp.a481_channel(), repeat('c', 64), pg_temp.a481_rq())) AS a481_bind \gset
SELECT pg_temp.a481_observe('active') AS a481_obs \gset
SELECT pg_temp.a481_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a481_id(1), pg_temp.a481_rq())) AS a481_cfg \gset
SELECT pg_temp.a481_ingest('in-' || n, '99600000481' || n, 'Тестовый вопрос ' || n, n) FROM generate_series(1, 7) AS n;
SELECT pg_temp.a481_conv('996000004811') AS a481_c1, pg_temp.a481_conv('996000004812') AS a481_c2, pg_temp.a481_conv('996000004813') AS a481_c3,
  pg_temp.a481_conv('996000004814') AS a481_c4, pg_temp.a481_conv('996000004815') AS a481_c5, pg_temp.a481_conv('996000004816') AS a481_c6,
  pg_temp.a481_conv('996000004817') AS a481_c7 \gset
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a481_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE, auto_send = TRUE WHERE organization_id = pg_temp.a481_id(1) AND key = 'sales';

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a481_assert(
  (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
   FROM pg_proc p WHERE p.oid = 'platform.ai_agents_draft_approve_send_v1(uuid,uuid,text,uuid)'::REGPROCEDURE),
  'posture: a definer with an empty search_path, executable by a staff session only');

-- ---------------------------------------------------------------------------
-- 2. The agent's mark. Even in «Авто» the agent only drafts; `receive_only` stays only where a member cannot reply either.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a481_flag(FALSE) AS a481_off \gset
SELECT pg_temp.a481_draft(:'a481_c1'::UUID, 'Ответ, пока отправка выключена') AS a481_d0 \gset
SELECT pg_temp.a481_assert((pg_temp.a481_row(:'a481_d0'::UUID) ->> 'failure') = 'receive_only',
  'sending off: the draft is marked receive_only');
SELECT pg_temp.a481_flag(TRUE) AS a481_on \gset
SELECT pg_temp.a481_draft(:'a481_c1'::UUID, 'Да, такая программа есть.') AS a481_d1 \gset
SELECT pg_temp.a481_assert(pg_temp.a481_row(:'a481_d1'::UUID) = '{"status":"pending","failure":null,"byAgent":false,"authorizationId":null,"workItemId":null}'::JSONB
  AND pg_temp.a481_authorizations() = 0,
  'sending on: the draft just waits for approval, the agent in «Авто» authorizes nothing: ' || pg_temp.a481_row(:'a481_d1'::UUID)::TEXT);

-- ---------------------------------------------------------------------------
-- 3. Approve and send.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a481_rq() AS a481_click \gset
SELECT pg_temp.a481_approve(:'a481_d1'::UUID, :'a481_click'::UUID, E'\u00a0 Да, программа есть:\tрасскажу подробнее.\r\nНапишите класс.\u2003') AS a481_a1 \gset
SELECT pg_temp.a481_assert((:'a481_a1'::JSONB ->> 'authorized') = 'true' AND (:'a481_a1'::JSONB ->> 'status') = 'sending'
  AND (:'a481_a1'::JSONB ->> 'sendText') = E'Да, программа есть: расскажу подробнее.\nНапишите класс.'
  AND (:'a481_a1'::JSONB ->> 'sourceMessageId')::UUID = platform_private.ai_latest_inbound(pg_temp.a481_id(1), :'a481_c1'::UUID)
  AND (:'a481_a1'::JSONB ->> 'sendRequestId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$',
  'approval authorizes the edited, trimmed text for the client''s last message: ' || :'a481_a1');
SELECT pg_temp.a481_assert(pg_temp.a481_authorizations() = 1
  AND (SELECT a.kind = 'manual' AND a.final_text = :'a481_a1'::JSONB ->> 'sendText' AND a.authorized_by_membership_id = pg_temp.a481_id(301)
         AND a.reason = 'staff_chat_reply' AND a.ai_agent_draft_id IS NULL AND i.state = 'queued'
         AND pg_temp.a481_row(:'a481_d1'::UUID) = jsonb_build_object('status', 'sending', 'failure', NULL, 'byAgent', FALSE,
           'authorizationId', a.id::TEXT, 'workItemId', i.id::TEXT)
       FROM platform.manual_send_authorizations a
       JOIN platform_private.durable_work_items i ON i.organization_id = a.organization_id AND i.manual_send_authorization_id = a.id
       WHERE a.organization_id = pg_temp.a481_id(1)),
  'one manual authorization by the approver, one queued work item, the draft is sending and names them');
-- The same click again, and the delivery request the app makes with the returned id: the same authorization.
SELECT pg_temp.a481_approve(:'a481_d1'::UUID, :'a481_click'::UUID, E'\u00a0 Да, программа есть:\tрасскажу подробнее.\r\nНапишите класс.\u2003') AS a481_a1r \gset
SELECT pg_temp.a481_manual(:'a481_c1'::UUID, :'a481_a1'::JSONB ->> 'sendText', (:'a481_a1'::JSONB ->> 'sendRequestId')::UUID) AS a481_m1 \gset
SELECT pg_temp.a481_assert((:'a481_a1r'::JSONB ->> 'authorized') = 'true' AND (:'a481_a1r'::JSONB ->> 'sendRequestId') = (:'a481_a1'::JSONB ->> 'sendRequestId')
  AND (:'a481_m1'::JSONB ->> 'work_item_id') = pg_temp.a481_row(:'a481_d1'::UUID) ->> 'workItemId' AND pg_temp.a481_authorizations() = 1,
  'a replayed click and the delivery request answer with the same authorization: ' || :'a481_m1');
SELECT pg_temp.a481_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 60, ''a481-worker'', %L)',
  pg_temp.a481_id(1), :'a481_m1'::JSONB ->> 'work_item_id', pg_temp.a481_rq())) AS a481_cl \gset
SELECT pg_temp.a481_assert((:'a481_cl'::JSONB ->> 'claimed') = 'true' AND (:'a481_cl'::JSONB ->> 'transport') = 'wazzup'
  AND (:'a481_cl'::JSONB ->> 'final_text') = (:'a481_a1'::JSONB ->> 'sendText'), 'the exact claim hands this text to Wazzup');
SELECT pg_temp.a481_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, ''succeeded'', NULL, ''wz-a481-1'', %L, %L)',
  pg_temp.a481_id(1), :'a481_cl'::JSONB ->> 'work_item_id', :'a481_cl'::JSONB ->> 'attempt_id',
  :'a481_cl'::JSONB ->> 'manual_send_authorization_id', clock_timestamp()::TEXT, pg_temp.a481_rq())) AS a481_fin \gset
SELECT pg_temp.a481_svc(format('SELECT platform.ai_agent_runtime_draft_mark_v1(%L, %L, ''sent'', NULL, %L, %L::jsonb)', pg_temp.a481_id(1),
  :'a481_d1', pg_temp.a481_id(301), jsonb_build_object('messageId', :'a481_fin'::JSONB ->> 'communication_message_id'))) AS a481_mark \gset
SELECT pg_temp.a481_ingest('wz-a481-1', '996000004811', :'a481_a1'::JSONB ->> 'sendText', 20, TRUE) AS a481_echo \gset
SELECT pg_temp.a481_assert((:'a481_mark'::JSONB ->> 'status') = 'sent'
  AND (SELECT count(*) = 1 FROM platform.communication_messages WHERE conversation_id = :'a481_c1'::UUID AND direction = 'outbound'),
  'the draft is sent and the thread has the reply exactly once, echo included: ' || :'a481_fin' || :'a481_echo');
SELECT pg_temp.a481_approve(:'a481_d1'::UUID) AS a481_again \gset
SELECT pg_temp.a481_approve(:'a481_d1'::UUID, :'a481_click'::UUID, E'\u00a0 Да, программа есть:\tрасскажу подробнее.\r\nНапишите класс.\u2003') AS a481_late \gset
SELECT pg_temp.a481_assert((:'a481_again'::JSONB ->> 'error') = '55000' AND (:'a481_again'::JSONB ->> 'message') = 'ai_agent_draft_not_pending'
  AND (:'a481_late'::JSONB ->> 'authorized') = 'false' AND (:'a481_late'::JSONB ->> 'status') = 'sent' AND pg_temp.a481_authorizations() = 1,
  'a sent draft cannot be approved again, and a late replay of the click sends nothing: ' || :'a481_again' || :'a481_late');

-- ---------------------------------------------------------------------------
-- 4. Refusals: nothing authorized, the reason on the draft.
-- ---------------------------------------------------------------------------
-- Sending switched off after the draft was written.
SELECT pg_temp.a481_draft(:'a481_c2'::UUID, 'Ответ два') AS a481_d2 \gset
SELECT pg_temp.a481_flag(FALSE) AS a481_off2 \gset
SELECT pg_temp.a481_approve(:'a481_d2'::UUID) AS a481_r2 \gset
SELECT pg_temp.a481_flag(TRUE) AS a481_on2 \gset
SELECT pg_temp.a481_assert((:'a481_r2'::JSONB ->> 'authorized') = 'false' AND (:'a481_r2'::JSONB ->> 'reason') = 'receive_only'
  AND (pg_temp.a481_row(:'a481_d2'::UUID) ->> 'status') = 'pending' AND pg_temp.a481_authorizations() = 1,
  'sending off: refused with receive_only, the draft waits: ' || :'a481_r2');
-- A stale channel: the next approval of the same draft works once it is back.
SELECT pg_temp.a481_observe('disabled') AS a481_down \gset
SELECT pg_temp.a481_approve(:'a481_d2'::UUID) AS a481_r3 \gset
SELECT pg_temp.a481_assert((:'a481_r3'::JSONB ->> 'reason') = 'whatsapp_unavailable' AND (:'a481_r3'::JSONB ->> 'status') = 'pending'
  AND pg_temp.a481_authorizations() = 1, 'the channel is not active: refused, the draft waits: ' || :'a481_r3');
SELECT pg_temp.a481_observe('active') AS a481_up \gset
SELECT pg_temp.a481_approve(:'a481_d2'::UUID) AS a481_r4 \gset
SELECT pg_temp.a481_assert((:'a481_r4'::JSONB ->> 'authorized') = 'true' AND pg_temp.a481_authorizations() = 2,
  'the channel is back: the same draft is authorized: ' || :'a481_r4');
-- A newer client message.
SELECT pg_temp.a481_draft(:'a481_c3'::UUID, 'Ответ три') AS a481_d3 \gset
SELECT pg_temp.a481_ingest('in-3b', '996000004813', 'Ещё вопрос', 30) AS a481_new \gset
SELECT pg_temp.a481_approve(:'a481_d3'::UUID) AS a481_r5 \gset
SELECT pg_temp.a481_assert((:'a481_r5'::JSONB ->> 'reason') = 'conversation_moved_on' AND (:'a481_r5'::JSONB ->> 'status') = 'failed'
  AND pg_temp.a481_authorizations() = 2, 'a newer client message: the draft is closed, nothing authorized: ' || :'a481_r5');
-- A closed chat.
SELECT pg_temp.a481_draft(:'a481_c4'::UUID, 'Ответ четыре') AS a481_d4 \gset
UPDATE platform.communication_conversations SET status = 'closed' WHERE id = :'a481_c4'::UUID;
SELECT pg_temp.a481_approve(:'a481_d4'::UUID) AS a481_r6 \gset
SELECT pg_temp.a481_assert((:'a481_r6'::JSONB ->> 'reason') = 'conversation_closed' AND (:'a481_r6'::JSONB ->> 'status') = 'failed'
  AND pg_temp.a481_authorizations() = 2, 'a closed chat: refused: ' || :'a481_r6');
-- The same reply already went out (typed on the phone, other spacing).
SELECT pg_temp.a481_draft(:'a481_c5'::UUID, E'Ответ пять.\nС уважением') AS a481_d5 \gset
SELECT pg_temp.a481_ingest('phone-5', '996000004815', 'Ответ пять. С уважением', 40, TRUE) AS a481_phone \gset
SELECT pg_temp.a481_approve(:'a481_d5'::UUID) AS a481_r7 \gset
SELECT pg_temp.a481_assert((:'a481_r7'::JSONB ->> 'reason') = 'already_sent' AND (:'a481_r7'::JSONB ->> 'status') = 'failed'
  AND pg_temp.a481_authorizations() = 2, 'the reply was already sent by hand: no second copy: ' || :'a481_r7');
-- The same text is still queued from the chat.
SELECT pg_temp.a481_draft(:'a481_c6'::UUID, 'Ответ шесть') AS a481_d6 \gset
SELECT pg_temp.a481_manual(:'a481_c6'::UUID, 'Ответ шесть', pg_temp.a481_rq()) AS a481_q6 \gset
SELECT pg_temp.a481_approve(:'a481_d6'::UUID) AS a481_r8 \gset
SELECT pg_temp.a481_assert((:'a481_r8'::JSONB ->> 'reason') = 'duplicate_unresolved' AND (:'a481_r8'::JSONB ->> 'status') = 'pending'
  AND pg_temp.a481_authorizations() = 3, 'the same text is on its way: refused, the draft waits: ' || :'a481_r8' || :'a481_q6');
-- The approver may manage the agent but may not write to this chat.
SELECT pg_temp.a481_draft(:'a481_c7'::UUID, 'Ответ семь') AS a481_d7 \gset
SELECT pg_temp.a481_approve(:'a481_d7'::UUID, NULL, NULL, 2) AS a481_r9 \gset
SELECT pg_temp.a481_assert((:'a481_r9'::JSONB ->> 'reason') = 'sender_unavailable' AND (:'a481_r9'::JSONB ->> 'status') = 'pending'
  AND pg_temp.a481_authorizations() = 3, 'no right to write to the chat: refused in the database: ' || :'a481_r9');

SELECT 'A481_DRAFT_APPROVE_SEND_SUITE_PASSED' AS a481_suite_marker;
ROLLBACK;
