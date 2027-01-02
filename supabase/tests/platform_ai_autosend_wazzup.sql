\set ON_ERROR_STOP on
-- Boundary suite for the night mode of the chat assistant through Wazzup. Runs right after its migration, matched by
-- name, in one transaction that is rolled back; synthetic organization, people, numbers and usernames, nothing is sent.
-- Proves: both new switches ship off (Instagram channel, Wazzup auto-send permission); with any switch off no send
-- authorization is claimed and no attempt is made; a switch flipped between authorize and claim cancels the decision;
-- shadow journals without the permission; the happy path sends once and the echo (even one that arrives first) is not a
-- staff reply; partner chats (also by a partner contact alone) and Instagram comments get no night answer; turning staff
-- sending off drops the night permission; a fresh unknown result holds the chat, an old one does not; the day assistant,
-- memory and drafts refuse a switched-off channel.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo AUTOSEND_WAZZUP_SUITE_START

DO $aw_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$aw_auth_role$;

CREATE FUNCTION pg_temp.w_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('7a000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.w_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'AW: %', message; END IF;
END
$$;
-- The JSONB result of a call as a role, or {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.w_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.w_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.w_agent(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_call('evo_ai_agent', NULL, p_sql)
$$;
GRANT evo_ai_agent TO postgres WITH INHERIT FALSE, SET TRUE;

-- Fixture: a system admin (answers and manages) and a sales employee.
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.w_id(1), 'AW Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  (pg_temp.w_id(101), 'aw-admin@example.invalid', '{}'::JSONB), (pg_temp.w_id(102), 'aw-sales@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.w_id(201), pg_temp.w_id(101), 'AW Admin', 'active', 1),
  (pg_temp.w_id(202), pg_temp.w_id(102), 'AW Seller', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
VALUES
  (pg_temp.w_id(301), pg_temp.w_id(1), pg_temp.w_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00'),
  (pg_temp.w_id(302), pg_temp.w_id(1), pg_temp.w_id(202), 'active', 'sales',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'sales' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00');
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.w_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.w_id(401), pg_temp.w_id(1), 'organization', pg_temp.w_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
VALUES (pg_temp.w_id(1), pg_temp.w_id(301), pg_temp.w_id(401), 1, 1, TRUE, 'system', 'AW synthetic scope', pg_temp.w_id(601)),
  (pg_temp.w_id(1), pg_temp.w_id(302), pg_temp.w_id(401), 1, 1, TRUE, 'system', 'AW synthetic scope', pg_temp.w_id(602));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.w_id(101),
  'claims', jsonb_build_object('sub', pg_temp.w_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS aw_admin \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.w_id(102),
  'claims', jsonb_build_object('sub', pg_temp.w_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS aw_sales \gset
CREATE TEMP TABLE aw_claims(who TEXT PRIMARY KEY, claims TEXT NOT NULL);
INSERT INTO aw_claims VALUES ('admin', :'aw_admin'), ('sales', :'aw_sales');
CREATE FUNCTION pg_temp.w_as(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_call('authenticated', (SELECT c.claims FROM aw_claims c WHERE c.who = p_who), p_sql)
$$;

-- Wazzup: a WhatsApp and an Instagram channel, both live; replies from the CRM are on.
CREATE FUNCTION pg_temp.w_wa() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.w_id(9001) $$;
CREATE FUNCTION pg_temp.w_ig() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.w_id(9002) $$;
CREATE FUNCTION pg_temp.w_observe(p_channel UUID, p_state TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, %L, %L)', pg_temp.w_id(1), p_channel,
    p_state, clock_timestamp()))
$$;
CREATE FUNCTION pg_temp.w_configure() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', TRUE, TRUE, %L)',
    pg_temp.w_id(1), gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.w_send_switch(p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, %L, %L)', pg_temp.w_id(1), p_on,
    gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.w_autosend_switch(p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_svc(format('SELECT platform.whatsapp_transport_ai_autosend_v1(%L, %L, %L)', pg_temp.w_id(1), p_on,
    gen_random_uuid()))
$$;
SELECT pg_temp.w_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0071'', %L, %L)',
  pg_temp.w_id(1), pg_temp.w_wa(), repeat('b', 64), gen_random_uuid())) AS aw_bind \gset
SELECT pg_temp.w_observe(pg_temp.w_wa(), 'active') AS aw_obs \gset
SELECT pg_temp.w_configure() AS aw_cfg \gset
SELECT pg_temp.w_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)', pg_temp.w_id(1), pg_temp.w_ig(),
  gen_random_uuid())) AS aw_ig \gset
SELECT pg_temp.w_observe(pg_temp.w_ig(), 'active') AS aw_obs_ig \gset
SELECT pg_temp.w_assert(:'aw_cfg'::JSONB ->> 'transport' = 'wazzup' AND NOT (:'aw_ig'::JSONB ? 'error'),
  'fixture: channels: ' || :'aw_cfg' || :'aw_ig');
SELECT pg_temp.w_send_switch(TRUE) AS aw_send \gset
SELECT pg_temp.w_assert(:'aw_send'::JSONB ->> 'sendEnabled' = 'true', 'fixture: send on: ' || :'aw_send');

-- Incoming Wazzup messages: one second apart, the newest a few seconds old.
CREATE TEMP SEQUENCE aw_msg_seq;
CREATE TEMP TABLE aw_clock AS SELECT date_trunc('second', clock_timestamp()) - INTERVAL '70 seconds' AS t0;
CREATE FUNCTION pg_temp.w_ingest(p_msg JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_msg));
  r JSONB; v_event UUID;
BEGIN
  r := pg_temp.w_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.w_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'AW persist: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.w_id(1) AND e.provider = 'wazzup' AND e.payload_id = p_msg ->> 'messageId';
  r := pg_temp.w_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.w_id(1), v_event,
    pg_temp.w_id(301), gen_random_uuid()));
  IF r ? 'error' THEN RAISE EXCEPTION 'AW project: %', r; END IF;
  RETURN (SELECT b.communication_message_id FROM platform_private.wazzup_message_bindings b
    WHERE b.organization_id = pg_temp.w_id(1) AND b.wazzup_message_id = p_msg ->> 'messageId');
END
$$;
-- p_chat: WhatsApp digits or an Instagram username; p_echo: our own message seen by Wazzup.
CREATE FUNCTION pg_temp.w_message(p_id TEXT, p_chat TEXT, p_text TEXT, p_ig BOOLEAN DEFAULT FALSE,
  p_echo BOOLEAN DEFAULT FALSE, p_extra JSONB DEFAULT '{}'::JSONB) RETURNS UUID LANGUAGE SQL AS $$
  SELECT pg_temp.w_ingest(jsonb_build_object('messageId', p_id,
    'channelId', CASE WHEN p_ig THEN pg_temp.w_ig() ELSE pg_temp.w_wa() END,
    'chatType', CASE WHEN p_ig THEN 'instagram' ELSE 'whatsapp' END, 'chatId', p_chat,
    'dateTime', to_char((SELECT t0 FROM aw_clock) + nextval('aw_msg_seq') * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'type', 'text', 'isEcho', p_echo, 'text', p_text, 'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END,
    'contact', jsonb_build_object('name', 'Айдана Тестова')) || p_extra)
$$;
CREATE FUNCTION pg_temp.w_conv(p_key TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.w_id(1) AND b.chat_digits = p_key
$$;
-- A fresh client message in a fresh chat: {c: conversation, m: message}.
CREATE FUNCTION pg_temp.w_inbound(p_id TEXT, p_chat TEXT, p_ig BOOLEAN DEFAULT FALSE,
  p_text TEXT DEFAULT 'Здравствуйте! Сколько стоит учёба?', p_extra JSONB DEFAULT '{}'::JSONB) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE v_message UUID;
BEGIN
  v_message := pg_temp.w_message(p_id, p_chat, p_text, p_ig, FALSE, p_extra);
  IF v_message IS NULL THEN RAISE EXCEPTION 'AW: message % was not stored', p_id; END IF;
  RETURN jsonb_build_object('c', pg_temp.w_conv(CASE WHEN p_ig THEN 'ig:' || lower(p_chat) ELSE p_chat END), 'm', v_message);
END
$$;

-- The assistant: consent, autosend on, live (not shadow), the schedule covers now.
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_consent_record_v1(%L, ''grant'', ''gemini-v1-2026-10-06'', %L)',
  pg_temp.w_id(1), gen_random_uuid())) AS aw_consent \gset
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_autosend_v1(%L)', pg_temp.w_id(1))) ->> 'version' AS aw_v0 \gset
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_autosend_enable_v1(%L, TRUE, %s, %L)', pg_temp.w_id(1), :aw_v0,
  gen_random_uuid())) AS aw_enable \gset
SELECT pg_temp.w_assert(:'aw_consent'::JSONB ->> 'status' = 'granted' AND :'aw_enable'::JSONB ->> 'enabled' = 'true',
  'fixture: assistant on: ' || :'aw_consent' || :'aw_enable');
UPDATE platform_private.ai_autosend_settings s SET shadow_mode = FALSE, disclosure_enabled = FALSE,
  schedule = (SELECT jsonb_object_agg(d, jsonb_build_array(jsonb_build_object(
    'from', to_char((clock_timestamp() AT TIME ZONE 'Asia/Bishkek') - INTERVAL '3 hours', 'HH24:MI'),
    'to', to_char((clock_timestamp() AT TIME ZONE 'Asia/Bishkek') + INTERVAL '2 hours', 'HH24:MI'))))
    FROM unnest(ARRAY['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) d)
WHERE s.organization_id = pg_temp.w_id(1);

-- The night pipeline, step by step.
CREATE FUNCTION pg_temp.w_due(p JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.w_agent(format('SELECT platform_ai_agent.autosend_due_v1(%L::jsonb)',
    jsonb_build_array(jsonb_build_object('conversationId', p ->> 'c', 'messageId', p ->> 'm'))));
  RETURN CASE WHEN r ? 'error' THEN r ELSE r -> 'items' -> 0 END;
END
$$;
CREATE FUNCTION pg_temp.w_commit(p_decision UUID) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE c JSONB;
BEGIN
  c := pg_temp.w_agent(format('SELECT platform_ai_agent.autosend_context_v1(%L, ''aw-worker'', 120)', p_decision));
  IF c ->> 'action' IS DISTINCT FROM 'decide' THEN RAISE EXCEPTION 'AW context: %', c; END IF;
  RETURN pg_temp.w_agent(format('SELECT platform_ai_agent.autosend_commit_v1(%L, ''aw-worker'', ''answer'', ''ru'', %L,
    NULL, NULL, NULL, ''claude-haiku-5-5'')', p_decision, 'Здравствуйте! Какой уровень обучения вас интересует?'));
END
$$;
-- due → context → commit; the send time is moved to now. Returns the decision id.
CREATE FUNCTION pg_temp.w_scheduled(p JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE d JSONB; c JSONB;
BEGIN
  d := pg_temp.w_due(p);
  IF d ->> 'status' IS DISTINCT FROM 'considering' THEN RAISE EXCEPTION 'AW due: %', d; END IF;
  c := pg_temp.w_commit((d ->> 'decisionId')::UUID);
  IF c ->> 'status' IS DISTINCT FROM 'scheduled' THEN RAISE EXCEPTION 'AW commit: %', c; END IF;
  UPDATE platform_private.ai_autosend_log SET send_at = clock_timestamp() - INTERVAL '1 second'
  WHERE id = (d ->> 'decisionId')::UUID;
  RETURN (d ->> 'decisionId')::UUID;
END
$$;
CREATE FUNCTION pg_temp.w_authorize(p_decision UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_svc(format('SELECT platform.ai_autosend_authorize_v1(%L, %L, ''WAZZUP'', %L)', pg_temp.w_id(1),
    p_decision, gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.w_claim(p_work UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 120, ''aw-worker'', %L)',
    pg_temp.w_id(1), p_work, gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.w_finish(p_claim JSONB, p_provider_id TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, ''succeeded'', NULL, %L, %L, %L)',
    pg_temp.w_id(1), p_claim ->> 'work_item_id', p_claim ->> 'attempt_id', p_claim ->> 'manual_send_authorization_id',
    p_provider_id, clock_timestamp()::TEXT, gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.w_record(p_decision UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.w_svc(format('SELECT platform.ai_autosend_record_v1(%L, %L, ''sent'', NULL, %L)', pg_temp.w_id(1),
    p_decision, gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.w_row(p_decision UUID) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT l.status || ':' || COALESCE(l.reason_code, '') FROM platform_private.ai_autosend_log l WHERE l.id = p_decision
$$;
-- No attempt and no provider binding for this decision's work: nothing could have left.
CREATE FUNCTION pg_temp.w_untouched(p_decision UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
  SELECT NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log l
      JOIN platform_private.durable_work_attempts a ON a.organization_id = l.organization_id AND a.work_item_id = l.work_item_id
      WHERE l.id = p_decision)
    AND NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log l
      JOIN platform_private.wazzup_send_bindings w ON w.organization_id = l.organization_id
        AND w.durable_work_item_id = l.work_item_id
      WHERE l.id = p_decision)
$$;
-- Authorize now, then flip something, then try to claim: nothing may leave and the journal keeps the reason.
CREATE FUNCTION pg_temp.w_flip_blocks(p_decision UUID, p_flip TEXT, p_reason TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE a JSONB; c JSONB;
BEGIN
  a := pg_temp.w_authorize(p_decision);
  PERFORM pg_temp.w_assert(a ->> 'authorized' = 'true', p_reason || ': authorize before the flip: ' || a);
  EXECUTE p_flip;
  c := pg_temp.w_claim((a ->> 'work_item_id')::UUID);
  PERFORM pg_temp.w_assert(c ->> 'claimed' = 'false' AND pg_temp.w_untouched(p_decision)
    AND pg_temp.w_row(p_decision) = 'cancelled:' || p_reason,
    p_reason || ': claim after the flip: ' || c || ' row ' || pg_temp.w_row(p_decision));
END
$$;

\echo AW_FIXTURE_READY

-- 1. Both new switches ship off; only the admin sees «can manage».
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channels_v1(%L)', pg_temp.w_id(1))) AS aw_ch \gset
SELECT pg_temp.w_assert(:'aw_ch'::JSONB = '{"whatsapp": true, "instagram": false, "wazzupAutosend": false,
  "whatsappChange": null, "instagramChange": null, "canManage": true}'::JSONB, 'defaults: ' || :'aw_ch');
-- The fixture seller has no assistant permission: the read is closed to them as the settings read is.
SELECT pg_temp.w_as('sales', format('SELECT platform.ai_agent_channels_v1(%L)', pg_temp.w_id(1))) AS aw_ch_s \gset
SELECT pg_temp.w_assert(:'aw_ch_s'::JSONB ->> 'message' = 'ai_agent_forbidden', 'no assistant permission, no read: ' || :'aw_ch_s');
SELECT pg_temp.w_assert(pg_temp.w_as('sales', format('SELECT platform.ai_agent_channel_set_v1(%L, ''instagram'', TRUE)',
    pg_temp.w_id(1))) ->> 'message' = 'ai_admin_required'
  AND pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''telegram'', TRUE)',
    pg_temp.w_id(1))) ->> 'error' = '22023'
  AND pg_temp.w_as('admin', format('SELECT platform.whatsapp_transport_ai_autosend_v1(%L, TRUE, %L)', pg_temp.w_id(1),
    gen_random_uuid())) ->> 'error' = '42501'
  AND pg_temp.w_agent(format('SELECT platform.ai_agent_channels_v1(%L)', pg_temp.w_id(1))) ->> 'error' = '42501',
  'only the admin switches channels; the operator command is not for staff; the agent reads no settings');
-- Who changed a channel last and when (the settings screen shows it); a repeat without a change leaves no mark.
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''instagram'', FALSE)',
  pg_temp.w_id(1))) AS aw_same \gset
SELECT pg_temp.w_assert(:'aw_same'::JSONB -> 'instagramChange' = 'null'::JSONB, 'no change, no mark: ' || :'aw_same');
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', FALSE)', pg_temp.w_id(1)));
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', TRUE)',
  pg_temp.w_id(1))) AS aw_marked \gset
SELECT pg_temp.w_assert(:'aw_marked'::JSONB #>> '{whatsappChange,byName}' = 'AW Admin'
  AND (:'aw_marked'::JSONB #>> '{whatsappChange,at}')::TIMESTAMPTZ > clock_timestamp() - INTERVAL '1 minute'
  AND :'aw_marked'::JSONB -> 'instagramChange' = 'null'::JSONB, 'who and when: ' || :'aw_marked');

-- 2. No permission: a live decision is refused already at «due», nothing is authorized.
SELECT pg_temp.w_inbound('aw-a1', '996000007001') AS a1 \gset
SELECT pg_temp.w_due(:'a1'::JSONB) AS a1_due \gset
SELECT pg_temp.w_assert(:'a1_due'::JSONB ->> 'status' = 'skipped' AND :'a1_due'::JSONB ->> 'reasonCode' = 'auto_send_off'
  AND (SELECT l.channel = 'whatsapp' AND l.reason_ru = 'Автоответы через Wazzup не разрешены'
       FROM platform_private.ai_autosend_log l WHERE l.id = (:'a1_due'::JSONB ->> 'decisionId')::UUID)
  AND NOT EXISTS (SELECT 1 FROM platform.manual_send_authorizations a WHERE a.organization_id = pg_temp.w_id(1)
    AND a.kind = 'ai_autosend'), 'no permission: ' || :'a1_due');

-- 3. Shadow mode works without the permission and authorizes nothing.
UPDATE platform_private.ai_autosend_settings SET shadow_mode = TRUE WHERE organization_id = pg_temp.w_id(1);
SELECT pg_temp.w_inbound('aw-s1', '996000007002') AS s1 \gset
SELECT pg_temp.w_due(:'s1'::JSONB) AS s1_due \gset
SELECT pg_temp.w_assert(:'s1_due'::JSONB ->> 'status' = 'considering', 'shadow considered: ' || :'s1_due');
SELECT pg_temp.w_commit((:'s1_due'::JSONB ->> 'decisionId')::UUID) AS s1_commit \gset
SELECT pg_temp.w_authorize((:'s1_due'::JSONB ->> 'decisionId')::UUID) AS s1_auth \gset
SELECT pg_temp.w_assert(:'s1_commit'::JSONB ->> 'status' = 'shadow' AND :'s1_auth'::JSONB ->> 'authorized' = 'false'
  AND pg_temp.w_untouched((:'s1_due'::JSONB ->> 'decisionId')::UUID)
  AND NOT EXISTS (SELECT 1 FROM platform.manual_send_authorizations a WHERE a.organization_id = pg_temp.w_id(1)
    AND a.kind = 'ai_autosend'), 'shadow journals only: ' || :'s1_commit' || :'s1_auth');
UPDATE platform_private.ai_autosend_settings SET shadow_mode = FALSE WHERE organization_id = pg_temp.w_id(1);

-- 4. The permission: an operator command, needs replies on, falls with a transport change.
SELECT pg_temp.w_send_switch(FALSE);
SELECT pg_temp.w_autosend_switch(TRUE) AS aw_early \gset
SELECT pg_temp.w_send_switch(TRUE);
SELECT pg_temp.w_autosend_switch(TRUE) AS aw_grant \gset
SELECT pg_temp.w_configure() AS aw_reconfigured \gset
SELECT pg_temp.w_assert(:'aw_early'::JSONB ->> 'message' = 'whatsapp_send_not_enabled'
  AND :'aw_grant'::JSONB ->> 'aiAutosendEnabled' = 'true'
  AND (SELECT NOT s.ai_autosend_enabled AND NOT s.send_enabled FROM platform_private.whatsapp_transport_state s
       WHERE s.organization_id = pg_temp.w_id(1))
  AND EXISTS (SELECT 1 FROM platform_private.wazzup_operator_events e WHERE e.organization_id = pg_temp.w_id(1)
    AND e.action = 'autosend.configure'),
  'permission: ' || :'aw_early' || :'aw_grant' || :'aw_reconfigured');
SELECT pg_temp.w_send_switch(TRUE);
SELECT pg_temp.w_autosend_switch(TRUE) AS aw_granted \gset
SELECT pg_temp.w_observe(pg_temp.w_wa(), 'active');

-- 5. The happy path: one send through Wazzup, «sent» in the journal, the echo is not a second message or a staff reply.
SELECT pg_temp.w_inbound('aw-h1', '996000007003') AS h1 \gset
SELECT pg_temp.w_scheduled(:'h1'::JSONB) AS h1_d \gset
SELECT pg_temp.w_authorize(:'h1_d') AS h1_auth \gset
SELECT pg_temp.w_claim((:'h1_auth'::JSONB ->> 'work_item_id')::UUID) AS h1_claim \gset
SELECT pg_temp.w_assert(:'h1_claim'::JSONB ->> 'claimed' = 'true' AND :'h1_claim'::JSONB ->> 'transport' = 'wazzup'
  AND :'h1_claim'::JSONB ->> 'wazzup_channel_id' = pg_temp.w_wa()::TEXT
  AND :'h1_claim'::JSONB ->> 'final_text' = 'Здравствуйте! Какой уровень обучения вас интересует?',
  'claim: ' || :'h1_claim');
SELECT pg_temp.w_finish(:'h1_claim'::JSONB, 'aw-sent-1') AS h1_finish \gset
SELECT pg_temp.w_record(:'h1_d') AS h1_record \gset
SELECT pg_temp.w_message('aw-sent-1', '996000007003', 'Здравствуйте! Какой уровень обучения вас интересует?', FALSE, TRUE);
SELECT pg_temp.w_assert(:'h1_record'::JSONB ->> 'status' = 'sent' AND pg_temp.w_row(:'h1_d') = 'sent:'
  AND (SELECT count(*) = 1 FROM platform.communication_messages m WHERE m.conversation_id = (:'h1'::JSONB ->> 'c')::UUID
       AND m.direction = 'outbound'), 'sent once: ' || :'h1_finish' || :'h1_record');
SELECT pg_temp.w_inbound('aw-h2', '996000007003', FALSE, 'А общежитие есть?') AS h2 \gset
SELECT pg_temp.w_due(:'h2'::JSONB) AS h2_due \gset
SELECT pg_temp.w_assert(:'h2_due'::JSONB ->> 'status' = 'considering', 'our own reply is not a staff reply: ' || :'h2_due');

-- 6. The echo arrives before the send is finished: still one message, still not a staff reply.
SELECT pg_temp.w_inbound('aw-r1', '996000007004') AS r1 \gset
SELECT pg_temp.w_scheduled(:'r1'::JSONB) AS r1_d \gset
SELECT pg_temp.w_authorize(:'r1_d') AS r1_auth \gset
SELECT pg_temp.w_claim((:'r1_auth'::JSONB ->> 'work_item_id')::UUID) AS r1_claim \gset
SELECT pg_temp.w_message('aw-sent-2', '996000007004', 'Здравствуйте! Какой уровень обучения вас интересует?', FALSE, TRUE);
SELECT pg_temp.w_finish(:'r1_claim'::JSONB, 'aw-sent-2') AS r1_finish \gset
SELECT pg_temp.w_record(:'r1_d') AS r1_record \gset
SELECT pg_temp.w_inbound('aw-r2', '996000007004', FALSE, 'Спасибо, а сроки?') AS r2 \gset
SELECT pg_temp.w_due(:'r2'::JSONB) AS r2_due \gset
SELECT pg_temp.w_assert(:'r1_record'::JSONB ->> 'status' = 'sent' AND :'r2_due'::JSONB ->> 'status' = 'considering'
  AND (SELECT count(*) = 1 FROM platform.communication_messages m WHERE m.conversation_id = (:'r1'::JSONB ->> 'c')::UUID
       AND m.direction = 'outbound'), 'echo first: ' || :'r1_finish' || :'r1_record' || :'r2_due');

-- 7. Anything switched off between authorize and claim: nothing leaves, the decision is cancelled with the reason.
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f1', '996000007011')) AS f1 \gset
SELECT pg_temp.w_flip_blocks(:'f1', format('SELECT pg_temp.w_as(''admin'', %L)',
  format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', FALSE)', pg_temp.w_id(1))), 'channel_off');
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', TRUE)', pg_temp.w_id(1)));
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f2', '996000007012')) AS f2 \gset
SELECT pg_temp.w_flip_blocks(:'f2', 'SELECT pg_temp.w_autosend_switch(FALSE)', 'auto_send_off');
SELECT pg_temp.w_autosend_switch(TRUE);
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f3', '996000007013')) AS f3 \gset
SELECT pg_temp.w_flip_blocks(:'f3', 'SELECT pg_temp.w_send_switch(FALSE)', 'receive_only');
SELECT pg_temp.w_send_switch(TRUE);
SELECT pg_temp.w_autosend_switch(TRUE);
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f4', '996000007014')) AS f4 \gset
SELECT pg_temp.w_flip_blocks(:'f4', 'SELECT pg_temp.w_observe(pg_temp.w_wa(), ''disabled'')', 'channel_down');
SELECT pg_temp.w_observe(pg_temp.w_wa(), 'active');
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f5', '996000007015')) AS f5 \gset
SELECT pg_temp.w_flip_blocks(:'f5', format('SELECT pg_temp.w_as(''admin'', %L)',
  format('SELECT platform.ai_agents_power_set_v1(%L, TRUE)', pg_temp.w_id(1))), 'agents_off');
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agents_power_set_v1(%L, FALSE)', pg_temp.w_id(1)));
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f6', '996000007016')) AS f6 \gset
SELECT pg_temp.w_flip_blocks(:'f6', 'SELECT pg_temp.w_message(''aw-staff-1'', ''996000007016'', ''Добрый вечер, это менеджер'', FALSE, TRUE)',
  'staff_active');
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f7', '996000007017')) AS f7 \gset
SELECT pg_temp.w_flip_blocks(:'f7', format('UPDATE platform_private.ai_autosend_settings SET enabled = FALSE
  WHERE organization_id = %L', pg_temp.w_id(1)), 'disabled');
UPDATE platform_private.ai_autosend_settings SET enabled = TRUE WHERE organization_id = pg_temp.w_id(1);
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f8', '996000007018')) AS f8 \gset
SELECT pg_temp.w_flip_blocks(:'f8', format('UPDATE platform_private.ai_autosend_settings SET shadow_mode = TRUE
  WHERE organization_id = %L', pg_temp.w_id(1)), 'shadow_mode');
UPDATE platform_private.ai_autosend_settings SET shadow_mode = FALSE WHERE organization_id = pg_temp.w_id(1);
SELECT pg_temp.w_inbound('aw-f9', '996000007019') AS f9 \gset
SELECT pg_temp.w_scheduled(:'f9'::JSONB) AS f9_d \gset
SELECT pg_temp.w_flip_blocks(:'f9_d', format('INSERT INTO platform_private.ai_autosend_exclusions
  (conversation_id, organization_id, created_by) VALUES (%L, %L, %L)', :'f9'::JSONB ->> 'c', pg_temp.w_id(1),
  pg_temp.w_id(301)), 'excluded');
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-f10', '996000007020')) AS f10 \gset
SELECT pg_temp.w_flip_blocks(:'f10', 'SELECT pg_temp.w_message(''aw-client-2'', ''996000007020'', ''Ещё вопрос'')',
  'not_latest');

-- A switch flipped before authorize: refused there, no work at all.
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-g1', '996000007021')) AS g1 \gset
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', FALSE)', pg_temp.w_id(1)));
SELECT pg_temp.w_authorize(:'g1') AS g1_auth \gset
SELECT pg_temp.w_assert(:'g1_auth'::JSONB ->> 'authorized' = 'false' AND :'g1_auth'::JSONB ->> 'reason' = 'channel_off'
  AND (SELECT l.work_item_id IS NULL FROM platform_private.ai_autosend_log l WHERE l.id = :'g1'),
  'channel off before authorize: ' || :'g1_auth');

-- 8. WhatsApp switched off: no day assistant (ticket), no night decision, no memory, and the admin's changes are journaled.
SELECT pg_temp.w_inbound('aw-o1', '996000007022') AS o1 \gset
SELECT pg_temp.w_due(:'o1'::JSONB) AS o1_due \gset
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_ticket_v1(%L, ''answer'', %L)', pg_temp.w_id(1),
  :'o1'::JSONB ->> 'c')) AS o1_ticket \gset
SELECT platform_private.ai_memory_poke((:'o1'::JSONB ->> 'c')::UUID, TRUE, 0) AS o1_poke \gset
SELECT pg_temp.w_assert(:'o1_due'::JSONB ->> 'status' = 'refused' AND :'o1_due'::JSONB ->> 'reasonCode' = 'channel_off'
  AND :'o1_ticket'::JSONB ->> 'message' = 'ai_channel_off' AND :'o1_ticket'::JSONB ->> 'error' = '42501'
  AND :'o1_poke'::JSONB ->> 'reason' = 'ai_channel_off'
  AND NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log l WHERE l.conversation_id = (:'o1'::JSONB ->> 'c')::UUID),
  'channel off: ' || :'o1_due' || :'o1_ticket' || :'o1_poke');
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', TRUE)', pg_temp.w_id(1)));
-- WhatsApp was switched six times (off, on in section 1, then off, on, off, on); a repeated «on» writes nothing.
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', TRUE)', pg_temp.w_id(1)));
SELECT pg_temp.w_assert((SELECT count(*) = 6 FROM platform.audit_events e WHERE e.organization_id = pg_temp.w_id(1)
    AND e.action = 'ai.agent.config.change' AND e.reason LIKE 'Помощник в чате: канал WhatsApp %'),
  'every WhatsApp switch is journaled once');

-- 9. A partner chat (lead stage «Сотрудничество», or a partner link) gets no night answer.
SELECT pg_temp.w_inbound('aw-p1', '996000007031') AS p1 \gset
SELECT pg_temp.w_inbound('aw-p2', '996000007032') AS p2 \gset
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET stage_key = 'partnership' WHERE id = (SELECT c.canonical_lead_id
  FROM platform.communication_conversations c WHERE c.id = (:'p1'::JSONB ->> 'c')::UUID);
INSERT INTO platform_private.b2b_partner_conversations (organization_id, conversation_id, partner_id, linked_by)
  VALUES (pg_temp.w_id(1), (:'p2'::JSONB ->> 'c')::UUID, pg_temp.w_id(7777), 'staff');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.w_due(:'p1'::JSONB) AS p1_due \gset
SELECT pg_temp.w_due(:'p2'::JSONB) AS p2_due \gset
SELECT pg_temp.w_assert(:'p1_due'::JSONB ->> 'reasonCode' = 'b2b_chat' AND :'p2_due'::JSONB ->> 'reasonCode' = 'b2b_chat',
  'partner chats: ' || :'p1_due' || :'p2_due');
SELECT pg_temp.w_inbound('aw-p3', '996000007033') AS p3 \gset
SELECT pg_temp.w_inbound('aw-p4', '996000007034') AS p4 \gset
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.b2b_partners (id, organization_id, name, name_key, kind, source)
  VALUES (pg_temp.w_id(7778), pg_temp.w_id(1), 'Агентство «Пример»', 'агентство пример', 'agency', 'manual');
INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys, added_by_agent)
  VALUES (pg_temp.w_id(1), pg_temp.w_id(7778), 'phone', '+996 000 007 033', ARRAY['+996000007033'], FALSE),
  (pg_temp.w_id(1), pg_temp.w_id(7778), 'whatsapp', '+996 000 007 034', ARRAY['+996000007034'], TRUE);
SET LOCAL session_replication_role = origin;
-- A Kazakh number stored through «8» is the same partner as the +7 chat.
SELECT pg_temp.w_inbound('aw-p5', '77000000735') AS p5 \gset
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys, added_by_agent)
  VALUES (pg_temp.w_id(1), pg_temp.w_id(7778), 'phone', '8 700 000 07 35',
    platform_private.b2b_contact_keys('phone', '8 700 000 07 35'), FALSE);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.w_due(:'p5'::JSONB) AS p5_due \gset
SELECT pg_temp.w_assert(:'p5_due'::JSONB ->> 'reasonCode' = 'b2b_chat', 'partner stored through 8: ' || :'p5_due');
SELECT pg_temp.w_due(:'p3'::JSONB) AS p3_due \gset
SELECT pg_temp.w_due(:'p4'::JSONB) AS p4_due \gset
SELECT pg_temp.w_assert((SELECT c.canonical_lead_id IS NOT NULL FROM platform.communication_conversations c
    WHERE c.id = (:'p3'::JSONB ->> 'c')::UUID)
  AND :'p3_due'::JSONB ->> 'reasonCode' = 'b2b_chat' AND :'p4_due'::JSONB ->> 'status' = 'considering',
  'a partner contact without a link; an agent-found contact does not count: ' || :'p3_due' || :'p4_due');

-- 10. Instagram is off after the migration: no answer, no ticket, not polled; the admin switches it on.
SELECT pg_temp.w_inbound('aw-i1', 'Aidana.Night_01', TRUE) AS i1 \gset
SELECT pg_temp.w_due(:'i1'::JSONB) AS i1_due \gset
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_ticket_v1(%L, ''answer'', %L)', pg_temp.w_id(1),
  :'i1'::JSONB ->> 'c')) AS i1_ticket \gset
SELECT pg_temp.w_agent('SELECT platform_ai_agent.inbound_since_v1(NULL, NULL, 200)') AS i1_poll \gset
SELECT pg_temp.w_assert(:'i1_due'::JSONB ->> 'reasonCode' = 'channel_off' AND :'i1_ticket'::JSONB ->> 'message' = 'ai_channel_off'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'i1_poll'::JSONB -> 'items') e WHERE e ->> 'messageId' = :'i1'::JSONB ->> 'm')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(:'i1_poll'::JSONB -> 'items') e WHERE e ->> 'messageId' = :'h2'::JSONB ->> 'm'),
  'Instagram off: ' || :'i1_due' || :'i1_ticket' || :'i1_poll');
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''instagram'', TRUE)', pg_temp.w_id(1)));
SELECT pg_temp.w_inbound('aw-i2', 'aidana.night_02', TRUE) AS i2 \gset
SELECT pg_temp.w_scheduled(:'i2'::JSONB) AS i2_d \gset
SELECT pg_temp.w_authorize(:'i2_d') AS i2_auth \gset
SELECT pg_temp.w_claim((:'i2_auth'::JSONB ->> 'work_item_id')::UUID) AS i2_claim \gset
SELECT pg_temp.w_assert(:'i2_claim'::JSONB ->> 'raw_chat_id' = 'ig:aidana.night_02'
  AND :'i2_claim'::JSONB ->> 'wazzup_channel_id' = pg_temp.w_ig()::TEXT
  AND (SELECT l.channel = 'instagram' FROM platform_private.ai_autosend_log l WHERE l.id = :'i2_d'),
  'Instagram night answer: ' || :'i2_claim');
SELECT pg_temp.w_finish(:'i2_claim'::JSONB, 'aw-sent-ig') AS i2_finish \gset
SELECT pg_temp.w_assert(pg_temp.w_record(:'i2_d') ->> 'status' = 'sent', 'Instagram recorded: ' || :'i2_finish');
-- An Instagram partner contact written as a profile link excludes the chat too.
SELECT pg_temp.w_inbound('aw-i3', 'partner.agency_03', TRUE) AS i3 \gset
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys, added_by_agent)
  VALUES (pg_temp.w_id(1), pg_temp.w_id(7778), 'instagram', 'https://www.instagram.com/Partner.Agency_03/',
    platform_private.b2b_contact_keys('instagram', 'https://www.instagram.com/Partner.Agency_03/'), FALSE);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.w_due(:'i3'::JSONB) AS i3_due \gset
SELECT pg_temp.w_assert(:'i3_due'::JSONB ->> 'reasonCode' = 'b2b_chat', 'Instagram partner: ' || :'i3_due');

-- A comment under a post is not a direct message, even with the keyword that makes a card.
SELECT pg_temp.w_inbound('aw-c1', 'commenter_aw', TRUE, 'Китай', '{"instPost": {"id": "aw-post"}}'::JSONB) AS c1 \gset
SELECT pg_temp.w_due(:'c1'::JSONB) AS c1_due \gset
SELECT pg_temp.w_assert(:'c1_due'::JSONB ->> 'reasonCode' = 'instagram_comment', 'comment: ' || :'c1_due');

-- 11. Turning staff sending off drops the night permission; turning it on again does not restore it.
SELECT pg_temp.w_scheduled(pg_temp.w_inbound('aw-q1', '996000007051')) AS q1 \gset
SELECT pg_temp.w_send_switch(FALSE);
SELECT pg_temp.w_send_switch(TRUE);
SELECT pg_temp.w_authorize(:'q1') AS q1_auth \gset
SELECT pg_temp.w_assert(:'q1_auth'::JSONB ->> 'reason' = 'auto_send_off' AND (SELECT NOT s.ai_autosend_enabled
    AND s.send_enabled FROM platform_private.whatsapp_transport_state s WHERE s.organization_id = pg_temp.w_id(1)),
  'send off drops the night permission: ' || :'q1_auth');
SELECT pg_temp.w_autosend_switch(TRUE);

-- 12. An unknown Wazzup result holds the chat only while fresh: there is no read-back that could settle it.
SELECT pg_temp.w_inbound('aw-u1', '996000007052') AS u1 \gset
SELECT pg_temp.w_scheduled(:'u1'::JSONB) AS u1_d \gset
SELECT pg_temp.w_authorize(:'u1_d') AS u1_auth \gset
SELECT pg_temp.w_claim((:'u1_auth'::JSONB ->> 'work_item_id')::UUID) AS u1_claim \gset
SELECT pg_temp.w_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, ''unknown_result'',
  ''provider_timeout'', NULL, NULL, %L)', pg_temp.w_id(1), :'u1_claim'::JSONB ->> 'work_item_id',
  :'u1_claim'::JSONB ->> 'attempt_id', :'u1_claim'::JSONB ->> 'manual_send_authorization_id', gen_random_uuid())) AS u1_finish \gset
SELECT pg_temp.w_svc(format('SELECT platform.ai_autosend_record_v1(%L, %L, ''unknown'', ''provider_timeout'', %L)',
  pg_temp.w_id(1), :'u1_d', gen_random_uuid())) AS u1_record \gset
SELECT pg_temp.w_inbound('aw-u2', '996000007052', FALSE, 'А сроки подачи?') AS u2 \gset
SELECT pg_temp.w_due(:'u2'::JSONB) AS u2_due \gset
SET LOCAL session_replication_role = replica;
UPDATE platform.manual_send_authorizations SET authorized_at = clock_timestamp() - INTERVAL '20 minutes'
  WHERE id = (:'u1_claim'::JSONB ->> 'manual_send_authorization_id')::UUID;
SET LOCAL session_replication_role = origin;
-- Authorized long ago but tried just now (a retried send): the chat is still held.
SELECT pg_temp.w_inbound('aw-u3', '996000007052', FALSE, 'Вы здесь?') AS u3 \gset
SELECT pg_temp.w_due(:'u3'::JSONB) AS u3_due \gset
SET LOCAL session_replication_role = replica;
UPDATE platform_private.durable_work_attempts SET claimed_at = clock_timestamp() - INTERVAL '20 minutes'
  WHERE work_item_id = (:'u1_claim'::JSONB ->> 'work_item_id')::UUID;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.w_inbound('aw-u4', '996000007052', FALSE, 'Алло?') AS u4 \gset
SELECT pg_temp.w_due(:'u4'::JSONB) AS u4_due \gset
SELECT pg_temp.w_assert(:'u1_record'::JSONB ->> 'status' = 'unknown' AND :'u2_due'::JSONB ->> 'reasonCode' = 'staff_active'
  AND :'u3_due'::JSONB ->> 'reasonCode' = 'staff_active' AND :'u4_due'::JSONB ->> 'status' = 'considering',
  'unknown: ' || :'u1_finish' || :'u2_due' || :'u3_due' || :'u4_due');
-- The same text, still without a result, is not sent a second time.
SELECT pg_temp.w_commit((:'u4_due'::JSONB ->> 'decisionId')::UUID) AS u4_commit \gset
SELECT pg_temp.w_assert(:'u4_commit'::JSONB ->> 'status' = 'skipped'
  AND :'u4_commit'::JSONB ->> 'reasonCode' = 'duplicate_of_unresolved', 'same text after unknown: ' || :'u4_commit');

-- 13. A switched-off channel shows no chat memory and no saved draft, and a draft cannot be inserted.
UPDATE platform_private.ai_settings SET memory_enabled = TRUE WHERE organization_id = pg_temp.w_id(1);
SELECT pg_temp.w_inbound('aw-m1', '996000007053') AS m1 \gset
INSERT INTO platform_private.ai_client_memory (organization_id, conversation_id, interest, summary, covered_message_id,
    covered_count, interest_message_id, interest_updated_at)
  VALUES (pg_temp.w_id(1), (:'m1'::JSONB ->> 'c')::UUID, 'Малайзия, бакалавриат', 'Спрашивала о стоимости.',
    (:'m1'::JSONB ->> 'm')::UUID, 1, (:'m1'::JSONB ->> 'm')::UUID, statement_timestamp());
INSERT INTO platform_private.ai_answers (organization_id, conversation_id, source_message_id, intent,
  knowledge_fingerprint, status, result, model)
SELECT s.organization_id, (:'m1'::JSONB ->> 'c')::UUID, (:'m1'::JSONB ->> 'm')::UUID, 'reply',
  platform_private.ai_knowledge_fingerprint(s), 'ready', '{"reply": "Здравствуйте!"}'::JSONB, 'claude-haiku-5-5'
FROM platform_private.ai_settings s WHERE s.organization_id = pg_temp.w_id(1) RETURNING id AS m1_answer \gset
CREATE FUNCTION pg_temp.w_window(p_conv TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object(
    'memory', pg_temp.w_as('admin', format('SELECT platform.ai_agent_memory_v1(%L, %L)', pg_temp.w_id(1), p_conv)),
    'answer', pg_temp.w_as('admin', format('SELECT platform.ai_agent_answer_current_v1(%L, %L, NULL)', pg_temp.w_id(1), p_conv)))
$$;
SELECT pg_temp.w_window(:'m1'::JSONB ->> 'c') AS m1_on \gset
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', FALSE)', pg_temp.w_id(1)));
SELECT pg_temp.w_window(:'m1'::JSONB ->> 'c') AS m1_off \gset
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_answer_insert_v1(%L, %L, ''reply'')', pg_temp.w_id(1),
  :'m1_answer')) AS m1_insert \gset
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', TRUE)', pg_temp.w_id(1)));
SELECT pg_temp.w_as('admin', format('SELECT platform.ai_agent_answer_insert_v1(%L, %L, ''reply'')', pg_temp.w_id(1),
  :'m1_answer')) AS m1_insert_on \gset
SELECT pg_temp.w_assert(:'m1_insert_on'::JSONB ->> 'text' = 'Здравствуйте!', 'insert with the channel on: ' || :'m1_insert_on');
SELECT pg_temp.w_assert(:'m1_on'::JSONB -> 'memory' ->> 'active' = 'true'
  AND :'m1_on'::JSONB -> 'answer' -> 'answer' ->> 'answerId' = :'m1_answer'
  AND :'m1_off'::JSONB -> 'memory' ->> 'active' = 'false' AND :'m1_off'::JSONB -> 'memory' ->> 'interestDue' = 'false'
  AND :'m1_on'::JSONB -> 'memory' -> 'memory' ->> 'interest' = 'Малайзия, бакалавриат'
  AND :'m1_off'::JSONB -> 'memory' -> 'memory' = 'null'::JSONB
  AND :'m1_off'::JSONB -> 'answer' -> 'answer' = 'null'::JSONB AND :'m1_insert'::JSONB ->> 'message' = 'ai_channel_off',
  'channel off hides memory and drafts: ' || :'m1_on' || :'m1_off' || :'m1_insert');

-- 13b. A claim never finished (the CRM restarted) must not block the chat: the seller's next claim in it releases the night
-- work as «unknown», and the hourly maintenance does the same when nobody sends.
CREATE FUNCTION pg_temp.w_abandon(p_work UUID) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE platform_private.durable_work_attempts SET claimed_at = clock_timestamp() - INTERVAL '10 minutes',
    lease_expires_at = clock_timestamp() - INTERVAL '8 minutes' WHERE work_item_id = p_work;
  UPDATE platform_private.durable_work_items SET leased_until = clock_timestamp() - INTERVAL '8 minutes' WHERE id = p_work;
  SET LOCAL session_replication_role = origin;
  UPDATE pgmq.q_platform_work_v1 q SET vt = clock_timestamp() - INTERVAL '1 second' FROM platform_private.durable_work_items i
    WHERE i.id = p_work AND q.msg_id = i.queue_message_id;
END
$$;
CREATE FUNCTION pg_temp.w_item(p_work UUID) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT i.state::TEXT || ':' || COALESCE((SELECT a.outcome::TEXT FROM platform_private.durable_work_attempts a
    WHERE a.work_item_id = i.id ORDER BY a.attempt_number DESC LIMIT 1), '')
  FROM platform_private.durable_work_items i WHERE i.id = p_work
$$;
SELECT pg_temp.w_inbound('aw-ab1', '996000007054') AS ab1 \gset
SELECT pg_temp.w_scheduled(:'ab1'::JSONB) AS ab1_d \gset
SELECT pg_temp.w_authorize(:'ab1_d') AS ab1_auth \gset
SELECT pg_temp.w_claim((:'ab1_auth'::JSONB ->> 'work_item_id')::UUID) AS ab1_claim \gset
SELECT pg_temp.w_abandon((:'ab1_auth'::JSONB ->> 'work_item_id')::UUID);
CREATE FUNCTION pg_temp.w_manual(p_conv UUID, p_text TEXT, p_request UUID) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_source UUID := platform_private.ai_latest_inbound(pg_temp.w_id(1), p_conv);
BEGIN
  RETURN pg_temp.w_as('admin', format($q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL,
    %L, 'staff_chat_reply', %L, %L)$q$, pg_temp.w_id(1), p_conv, v_source, p_text,
    encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.w_id(1)::TEXT,
      p_conv::TEXT, v_source::TEXT, 'staff-authored', p_request::TEXT])::TEXT, 'UTF8')), 'hex'), p_request));
END
$$;
SELECT pg_temp.w_manual((:'ab1'::JSONB ->> 'c')::UUID, 'Ассаламу алейкум, отвечает менеджер.', pg_temp.w_id(9101)) AS ab_staff \gset
SELECT pg_temp.w_claim((:'ab_staff'::JSONB ->> 'work_item_id')::UUID) AS ab_staff_claim \gset
SELECT pg_temp.w_assert(:'ab1_claim'::JSONB ->> 'claimed' = 'true' AND :'ab_staff_claim'::JSONB ->> 'claimed' = 'true'
  AND pg_temp.w_item((:'ab1_auth'::JSONB ->> 'work_item_id')::UUID) = 'unknown_manual_review:unknown_result',
  'an abandoned claim is released by the seller''s own send: ' || :'ab1_claim' || :'ab_staff' || :'ab_staff_claim'
  || pg_temp.w_item((:'ab1_auth'::JSONB ->> 'work_item_id')::UUID));
SELECT pg_temp.w_inbound('aw-ab2', '996000007055') AS ab2 \gset
SELECT pg_temp.w_scheduled(:'ab2'::JSONB) AS ab2_d \gset
SELECT pg_temp.w_authorize(:'ab2_d') AS ab2_auth \gset
SELECT pg_temp.w_claim((:'ab2_auth'::JSONB ->> 'work_item_id')::UUID) AS ab2_claim \gset
SELECT pg_temp.w_assert(:'ab2_claim'::JSONB ->> 'claimed' = 'true', 'the second night claim: ' || :'ab2_claim');
SELECT pg_temp.w_abandon((:'ab2_auth'::JSONB ->> 'work_item_id')::UUID);
SELECT pg_temp.w_agent('SELECT platform_ai_agent.maintenance_v1()') AS ab_maintenance \gset
SELECT pg_temp.w_assert(NOT (:'ab_maintenance'::JSONB ? 'error')
  AND pg_temp.w_item((:'ab2_auth'::JSONB ->> 'work_item_id')::UUID) = 'unknown_manual_review:unknown_result',
  'maintenance releases it too: ' || :'ab_maintenance' || pg_temp.w_item((:'ab2_auth'::JSONB ->> 'work_item_id')::UUID));

-- 13c. The common inbound route (539): a sold client or a student gets no night answer, also when the sale or the case
--      appears after the answer was planned; the chat stays in the sales queue the whole time.
SELECT pg_temp.w_inbound('aw-sc1', '996000007061') AS sc1 \gset
SELECT pg_temp.w_inbound('aw-sc2', '996000007062') AS sc2 \gset
SELECT pg_temp.w_scheduled(:'sc2'::JSONB) AS sc2_d \gset
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET lifecycle_state = 'converted' WHERE id IN (SELECT c.canonical_lead_id
  FROM platform.communication_conversations c
  WHERE c.id IN ((:'sc1'::JSONB ->> 'c')::UUID, (:'sc2'::JSONB ->> 'c')::UUID));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.w_due(:'sc1'::JSONB) AS sc1_due \gset
SELECT pg_temp.w_authorize(:'sc2_d') AS sc2_auth \gset
SELECT pg_temp.w_assert((SELECT count(*) = 2 AND bool_and(c.queue = 'sales') FROM platform.communication_conversations c
    WHERE c.id IN ((:'sc1'::JSONB ->> 'c')::UUID, (:'sc2'::JSONB ->> 'c')::UUID))
  AND :'sc1_due'::JSONB ->> 'reasonCode' = 'student_chat' AND :'sc2_auth'::JSONB ->> 'authorized' = 'false'
  AND :'sc2_auth'::JSONB ->> 'reason' = 'student_chat',
  'sold client: ' || :'sc1_due' || :'sc2_auth');

-- 13d. A parent writing from their own number: the anketa of a student in work records it (the common route does not read
--      the anketa). The night mode leaves the chat to people; the parent of a finished student stays sales, like the student.
SELECT pg_temp.w_inbound('aw-pa1', '996000007063') AS pa1 \gset
SELECT pg_temp.w_inbound('aw-pa2', '77000007064') AS pa2 \gset
SELECT pg_temp.w_inbound('aw-pa3', '996000007065') AS pa3 \gset
SELECT pg_temp.w_scheduled(:'pa2'::JSONB) AS pa2_d \gset
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, source_key, student_display_name, current_scope_id,
  current_scope_version, responsible_sales_membership_id, canonical_client_id, state, current_curator_membership_id,
  handoff_at, closed_at)
SELECT pg_temp.w_id(c.n), pg_temp.w_id(1), 'aw-parent-case-' || c.n, 'Студент Выдуманный', pg_temp.w_id(9301), 1,
  pg_temp.w_id(9302), gen_random_uuid(), CASE WHEN c.done THEN 'closed' ELSE 'pending' END::platform.student_case_state,
  CASE WHEN c.done THEN pg_temp.w_id(9302) END, CASE WHEN c.done THEN now() END, CASE WHEN c.done THEN now() END
FROM (VALUES (9201, FALSE), (9202, TRUE)) AS c(n, done);
INSERT INTO platform.student_profile_fields (organization_id, student_case_id, student_profile_id, field_key, value,
  review_state, profile_revision)
SELECT pg_temp.w_id(1), pg_temp.w_id(f.n), pg_temp.w_id(f.n + 200), f.field, f.phone, 'needs_review', 1
FROM (VALUES (9201, 'father_mobile_phone', '000 007 063'), (9201, 'mother_mobile_phone', '8 700 000 70 64'),
  (9202, 'father_mobile_phone', '+996 000 007 065')) AS f(n, field, phone);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.w_due(:'pa1'::JSONB) AS pa1_due \gset
SELECT pg_temp.w_authorize(:'pa2_d') AS pa2_auth \gset
SELECT pg_temp.w_due(:'pa3'::JSONB) AS pa3_due \gset
SELECT pg_temp.w_assert(
  platform_private.inbound_route_v1(pg_temp.w_id(1), (:'pa1'::JSONB ->> 'c')::UUID) ->> 'route' = 'sales'
  AND :'pa1_due'::JSONB ->> 'reasonCode' = 'student_chat' AND :'pa2_auth'::JSONB ->> 'authorized' = 'false'
  AND :'pa2_auth'::JSONB ->> 'reason' = 'student_chat' AND :'pa3_due'::JSONB ->> 'status' = 'considering',
  'parents: ' || :'pa1_due' || :'pa2_auth' || :'pa3_due');

-- 13e. The morning summary hands the model only chats the night mode may serve: partner, student and client chats stay
--      counted in the summary, their text is not sent for qualification.
UPDATE platform_private.ai_autosend_log SET interval_end = clock_timestamp() - INTERVAL '1 second'
WHERE organization_id = pg_temp.w_id(1);
SELECT pg_temp.w_agent('SELECT platform_ai_agent.autosend_summary_due_v1()') AS m_due \gset
SELECT pg_temp.w_agent(format('SELECT platform_ai_agent.autosend_summary_context_v1(%L, ''aw-worker'', 120)',
  (SELECT s.id FROM platform_private.ai_autosend_summaries s WHERE s.organization_id = pg_temp.w_id(1)
    ORDER BY s.interval_start DESC LIMIT 1))) AS m_ctx \gset
SELECT pg_temp.w_assert(
  EXISTS (SELECT 1 FROM jsonb_array_elements(:'m_ctx'::JSONB -> 'chats') c
    WHERE c ->> 'conversationId' = :'ab2'::JSONB ->> 'c')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'m_ctx'::JSONB -> 'chats') c WHERE c ->> 'conversationId'
    IN (:'p1'::JSONB ->> 'c', :'p2'::JSONB ->> 'c', :'sc1'::JSONB ->> 'c', :'sc2'::JSONB ->> 'c', :'pa1'::JSONB ->> 'c',
      :'pa2'::JSONB ->> 'c'))
  AND (SELECT count(*) = 6 FROM platform_private.ai_autosend_summaries s, jsonb_array_elements(s.items) i
    WHERE s.organization_id = pg_temp.w_id(1) AND i ->> 'conversationId'
      IN (:'p1'::JSONB ->> 'c', :'p2'::JSONB ->> 'c', :'sc1'::JSONB ->> 'c', :'sc2'::JSONB ->> 'c', :'pa1'::JSONB ->> 'c',
        :'pa2'::JSONB ->> 'c')),
  'summary chats: ' || :'m_due' || (:'m_ctx'::JSONB - 'models')::TEXT);

-- 14. Autosend disabled (the shipped default) refuses «due» altogether.
SELECT pg_temp.w_inbound('aw-z1', '996000007041') AS z1 \gset
UPDATE platform_private.ai_autosend_settings SET enabled = FALSE WHERE organization_id = pg_temp.w_id(1);
SELECT pg_temp.w_due(:'z1'::JSONB) AS z1_due \gset
SELECT pg_temp.w_assert(:'z1_due'::JSONB ->> 'error' = '42501', 'disabled: ' || :'z1_due');

\echo AUTOSEND_WAZZUP_SUITE_PASSED
ROLLBACK;
