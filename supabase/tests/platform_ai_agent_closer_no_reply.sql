-- Boundary suite for the migration *_platform_ai_agent_closer_no_reply.sql. Runs on the real chain right after it inside one
-- transaction that is rolled back, with its own synthetic organization; WhatsApp conversations come through the real WAHA
-- projection chain. No provider, no Claude call, no real person.
--
-- Proves: Closer writes no reply in a run for an incoming message of a chat (a plain `not_created` result, no draft), to
-- that chat or to the client's portal; other
-- chats, other agents, website requests, finished or stale runs and a direct order with its authority code are unchanged.
\set ON_ERROR_STOP on
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo CNR_CLOSER_NO_REPLY_SUITE_START

CREATE FUNCTION pg_temp.cnr_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.cnr_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'CNR: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.cnr_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE cnr_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON cnr_claims TO authenticated;
CREATE FUNCTION pg_temp.cnr_staff(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.cnr_call('authenticated', (SELECT claims FROM cnr_claims WHERE actor = 1), p_sql)
$$;
CREATE FUNCTION pg_temp.cnr_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.cnr_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.cnr_rt(p_fn TEXT, p_args TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.cnr_svc(format('SELECT platform.%s(%L, %s)', p_fn, pg_temp.cnr_id(1), p_args))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.cnr_id(INTEGER) TO authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- Fixture: one organization, one system admin (the intake owner), two WhatsApp chats through the real projection chain,
-- the agents sales and curator-cn switched on for incoming WhatsApp.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.cnr_id(1), 'CNR Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.cnr_id(101), 'cnr-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.cnr_id(201), pg_temp.cnr_id(101), 'CNR Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  VALUES (pg_temp.cnr_id(301), pg_temp.cnr_id(1), pg_temp.cnr_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00');
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.cnr_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.cnr_id(401), pg_temp.cnr_id(1), 'organization', pg_temp.cnr_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.cnr_id(1), pg_temp.cnr_id(301), pg_temp.cnr_id(401), 1, 1, TRUE, 'system', 'CNR synthetic scope', pg_temp.cnr_id(601));
INSERT INTO cnr_claims(actor, claims)
  SELECT 1, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.cnr_id(101),
    'claims', jsonb_build_object('sub', pg_temp.cnr_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT;

CREATE TEMP TABLE cnr_clock AS SELECT date_trunc('second', clock_timestamp()) AS t0;
GRANT SELECT ON cnr_clock TO authenticated, service_role;
CREATE FUNCTION pg_temp.cnr_ago(p_seconds INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL STABLE AS $$
  SELECT t0 - p_seconds * INTERVAL '1 second' FROM cnr_clock
$$;
CREATE SEQUENCE pg_temp.cnr_seq;
CREATE FUNCTION pg_temp.cnr_project(p_payload JSONB, p_at TIMESTAMPTZ) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  org CONSTANT UUID := pg_temp.cnr_id(1);
  n CONSTANT INTEGER := nextval('pg_temp.cnr_seq')::INTEGER;
  event_id CONSTANT UUID := pg_temp.cnr_id(20000 + n);
  enq JSONB; claim JSONB; proj JSONB; fin JSONB; work UUID; attempt UUID;
BEGIN
  INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref,
    provider_conversation_ref, provider_event_variant_ref, provider_request_id, waha_session_name, payload_id,
    event_type, provider_occurred_at, verification_status, raw_payload, verification_headers,
    verification_evidence_ref, payload_sha256, request_id)
  VALUES (event_id, org, 'waha', 'waha:crm_primary', NULL, NULL, 'cnr-' || n, 'crm_primary',
    p_payload ->> 'id', 'message.any', p_at,
    'verified', jsonb_build_object('event', 'message.any', 'session', 'crm_primary', 'payload', p_payload),
    '{"hmac_verified":true}', 'synthetic:cnr:' || n, lpad(to_hex(5290000 + n), 64, '0'), pg_temp.cnr_id(25000 + n));
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  enq := platform.enqueue_verified_webhook_work(org, event_id,
    encode(sha256(convert_to('cnr-message.any-' || (p_payload ->> 'id'), 'UTF8')), 'hex'), 8,
    pg_temp.cnr_id(30000 + n * 10 + 1));
  work := (enq ->> 'work_item_id')::UUID;
  claim := platform.claim_waha_webhook_work_item(org, work, 60, 'cnr', pg_temp.cnr_id(30000 + n * 10 + 2));
  attempt := (claim ->> 'attempt_id')::UUID;
  proj := platform.project_claimed_waha_event(org, work, attempt, pg_temp.cnr_id(301), pg_temp.cnr_id(30000 + n * 10 + 3));
  fin := platform.finish_waha_webhook_work(org, work, attempt, (proj ->> 'disposition')::platform.durable_work_finish_outcome,
    proj ->> 'error_code', proj ->> 'evidence_ref', NULL, pg_temp.cnr_id(30000 + n * 10 + 4));
  IF proj ->> 'disposition' IS DISTINCT FROM 'succeeded' THEN
    RAISE EXCEPTION 'CNR: projection failed: %', proj;
  END IF;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN proj;
END
$$;
-- A client message (p_seconds ago) of chat number p_chat; returns the conversation id.
CREATE FUNCTION pg_temp.cnr_inbound(p_chat INTEGER, p_seconds INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE chat TEXT := '7996529' || lpad(p_chat::TEXT, 4, '0') || '@c.us'; at TIMESTAMPTZ := pg_temp.cnr_ago(p_seconds);
BEGIN
  PERFORM pg_temp.cnr_project(jsonb_build_object('id', 'false_' || chat || '_CNR' || lpad(nextval('pg_temp.cnr_seq')::TEXT, 15, '0'),
    'timestamp', extract(epoch FROM at)::BIGINT, 'from', chat, 'fromMe', false, 'source', 'app',
    'body', 'Сообщение клиента ' || p_chat), at);
  RETURN (SELECT binding.conversation_id FROM platform_private.waha_direct_chat_bindings binding
    WHERE binding.organization_id = pg_temp.cnr_id(1) AND binding.normalized_chat_id = chat);
END
$$;

SELECT pg_temp.cnr_inbound(1, 900) AS cnr_chat_a, pg_temp.cnr_inbound(2, 800) AS cnr_chat_b \gset
SELECT pg_temp.cnr_staff(format('SELECT platform.ai_agents_list_v1(%L)', pg_temp.cnr_id(1))) \g /dev/null
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.cnr_id(1) AND key IN ('sales', 'director');
-- A portal case of the client of each chat.
INSERT INTO platform.student_cases (id, organization_id, source_key, student_display_name, current_scope_id,
    current_scope_version, canonical_lead_id, responsible_sales_membership_id, student_membership_id, portal_activated_at)
  SELECT pg_temp.cnr_id(900 + n), pg_temp.cnr_id(1), 'cnr:case:' || n, 'CNR Fictional student', pg_temp.cnr_id(401), 1,
    c.canonical_lead_id, pg_temp.cnr_id(301), pg_temp.cnr_id(301), clock_timestamp()
  FROM (VALUES (1, :'cnr_chat_a'::UUID), (2, :'cnr_chat_b'::UUID)) AS chat(n, id)
  JOIN platform.communication_conversations c ON c.id = chat.id;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.cnr_assert((SELECT count(canonical_lead_id) = 2 AND count(DISTINCT canonical_lead_id) = 2
  FROM platform.student_cases WHERE organization_id = pg_temp.cnr_id(1)), 'each chat has its own lead and case');
CREATE FUNCTION pg_temp.cnr_portal(p_case INTEGER, p_text TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.cnr_rt('ai_agent_tool_send_message_v1', format('%L, %L::jsonb', 'sales',
    jsonb_build_object('channel', 'portal', 'case_id', pg_temp.cnr_id(900 + p_case), 'text', p_text)))
$$;

-- A reply of one agent to one chat; the answer is the tool's status (or the error).
CREATE FUNCTION pg_temp.cnr_send(p_chat UUID, p_text TEXT, p_key TEXT DEFAULT 'sales', p_code TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.cnr_rt('ai_agent_tool_send_message_v1', format('%L, %L::jsonb', p_key,
    jsonb_strip_nulls(jsonb_build_object('channel', 'whatsapp', 'conversation_id', p_chat, 'text', p_text, 'authority_code', p_code))))
$$;
-- A run of one agent: reserved, and bound to its event when p_ref is given.
CREATE FUNCTION pg_temp.cnr_run(p_key TEXT, p_kind TEXT, p_ref UUID DEFAULT NULL, p_code TEXT DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql AS $$
DECLARE v_run UUID;
BEGIN
  v_run := (pg_temp.cnr_rt('ai_agent_runtime_run_reserve_v1', format('%L, %L, %L, %L, %L, NULL, NULL, NULL', p_key, p_kind,
    'cnr:' || nextval('pg_temp.cnr_seq'), CASE WHEN p_code IS NOT NULL THEN pg_temp.cnr_id(301) END,
    CASE WHEN p_code IS NOT NULL THEN encode(sha256(convert_to(p_code, 'UTF8')), 'hex') END)) ->> 'runId')::UUID;
  IF v_run IS NULL THEN RAISE EXCEPTION 'CNR: not reserved % %', p_key, p_kind; END IF;
  IF p_ref IS NOT NULL THEN
    PERFORM pg_temp.cnr_rt('ai_agent_runtime_run_trigger_v1', format('%L, %L', v_run, p_ref));
  END IF;
  RETURN v_run;
END
$$;
CREATE FUNCTION pg_temp.cnr_close(p_run UUID) RETURNS VOID LANGUAGE SQL AS $$
  UPDATE platform_private.ai_agent_runs SET status = 'completed', ended_at = clock_timestamp() WHERE id = p_run
$$;
CREATE FUNCTION pg_temp.cnr_drafts(p_chat UUID) RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT count(*) FROM platform_private.ai_agent_drafts WHERE organization_id = pg_temp.cnr_id(1) AND conversation_id = p_chat
$$;

SELECT pg_temp.cnr_assert(
  NOT has_function_privilege('service_role', 'platform_private.ai_agent_inbound_run_open(uuid,text,uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)', 'EXECUTE'),
  'the predicate is internal and the tool keeps its grants');

SELECT pg_temp.cnr_assert(pg_temp.cnr_send(:'cnr_chat_a', 'Черновик без запусков') ->> 'status' = 'draft_created',
  'with no run open Closer drafts as before');

-- An incoming message of chat A: Closer does not write to it, chat B is not touched.
SELECT pg_temp.cnr_run('sales', 'whatsapp_inbound', :'cnr_chat_a') AS cnr_event \gset
SELECT pg_temp.cnr_drafts(:'cnr_chat_a') AS cnr_before \gset
SELECT pg_temp.cnr_send(:'cnr_chat_a', 'Ответ из запуска по сообщению') AS cnr_refused \gset
SELECT pg_temp.cnr_assert(
  (:'cnr_refused')::JSONB ->> 'status' = 'not_created' AND (:'cnr_refused')::JSONB ->> 'reason' = 'reply_by_assistant'
  AND (:'cnr_refused')::JSONB ->> 'error' IS NULL AND pg_temp.cnr_drafts(:'cnr_chat_a') = (:'cnr_before')::BIGINT,
  'the reply is refused as a plain result and no draft is written: ' || :'cnr_refused');
SELECT pg_temp.cnr_assert(
  pg_temp.cnr_send(:'cnr_chat_b', 'Ответ в другой чат') ->> 'status' = 'draft_created'
  AND pg_temp.cnr_send(:'cnr_chat_a', 'Куратор пишет') ->> 'status' = 'not_created',
  'only the chat of the message, whoever drafts for Closer');
SELECT pg_temp.cnr_portal(1, 'Тот же клиент, но в портал') AS cnr_portal_own \gset
SELECT pg_temp.cnr_portal(2, 'Другому клиенту в портал') AS cnr_portal_other \gset
SELECT pg_temp.cnr_assert((:'cnr_portal_own')::JSONB ->> 'status' = 'not_created'
  AND (:'cnr_portal_other')::JSONB ->> 'status' = 'draft_created',
  'the portal of the same client is closed too: ' || :'cnr_portal_own' || ' / ' || :'cnr_portal_other');
SELECT pg_temp.cnr_run('director', 'whatsapp_inbound', :'cnr_chat_a') \g /dev/null
SELECT pg_temp.cnr_assert(pg_temp.cnr_send(:'cnr_chat_a', 'Черновик другого агента', 'director') ->> 'status' = 'draft_created',
  'another agent is not affected');

-- A person's direct order with its code still works; a wrong code does not.
SELECT pg_temp.cnr_run('sales', 'command', NULL, 'cnr-code-1') AS cnr_order \gset
SELECT pg_temp.cnr_assert(pg_temp.cnr_send(:'cnr_chat_a', 'По поручению с кодом', 'sales', 'cnr-code-1') ->> 'status' <> 'not_created'
  AND pg_temp.cnr_send(:'cnr_chat_a', 'С чужим кодом', 'sales', 'cnr-code-2') ->> 'status' = 'not_created',
  'an order with its code is not refused');
SELECT pg_temp.cnr_close(:'cnr_order');

-- (One agent may keep at most three pending drafts per chat: start over.)
DELETE FROM platform_private.ai_agent_drafts WHERE organization_id = pg_temp.cnr_id(1);
-- A lost or unconfirmed start may still be working; a finished or refused one is over.
UPDATE platform_private.ai_agent_runs SET status = 'failed', error_code = 'start_lost' WHERE id = :'cnr_event'::UUID;
SELECT pg_temp.cnr_assert(pg_temp.cnr_send(:'cnr_chat_a', 'Потерянный старт') ->> 'status' = 'not_created', 'a lost start counts');
UPDATE platform_private.ai_agent_runs SET error_code = 'anthropic_error' WHERE id = :'cnr_event'::UUID;
SELECT pg_temp.cnr_assert(pg_temp.cnr_send(:'cnr_chat_a', 'Запуск не начался') ->> 'status' = 'draft_created', 'a refused start does not');
SELECT pg_temp.cnr_run('sales', 'whatsapp_inbound', :'cnr_chat_a') AS cnr_old \gset
UPDATE platform_private.ai_agent_runs SET started_at = clock_timestamp() - INTERVAL '2 hours' WHERE id = :'cnr_old'::UUID;
SELECT pg_temp.cnr_assert(pg_temp.cnr_send(:'cnr_chat_a', 'Старый запуск') ->> 'status' = 'draft_created', 'a stale row does not');
SELECT pg_temp.cnr_run('sales', 'whatsapp_inbound') AS cnr_blind \gset
SELECT pg_temp.cnr_assert(pg_temp.cnr_send(:'cnr_chat_b', 'Обход без чата') ->> 'status' = 'not_created',
  'a run with no recorded chat may be about any chat');
SELECT pg_temp.cnr_close(:'cnr_blind');

-- A website request is not an incoming message.
SELECT pg_temp.cnr_run('sales', 'website_lead') \g /dev/null
SELECT pg_temp.cnr_assert(pg_temp.cnr_send(:'cnr_chat_b', 'Ответ на заявку с сайта') ->> 'status' = 'draft_created',
  'a website request run drafts as before');

ROLLBACK;
\echo CNR_CLOSER_NO_REPLY_SUITE_PASSED
