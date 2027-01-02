\set ON_ERROR_STOP on
-- Boundary suite for quick-reply packages in the night mode. Runs right after its migration, matched by
-- name, in one transaction that is rolled back; synthetic organization, people, numbers and usernames, nothing is sent.
-- Proves: nothing is allowed by default; only an admin allows only a sendable shared package; the agent sees only those,
-- once per chat per night; a changed package loses the permission; the chosen package becomes ordered parts (files to
-- 10 MB, larger as links, Instagram only images as files); a cancelled decision and shadow mode send nothing.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo AUTOSEND_PACKAGES_SUITE_START

DO $pk_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$pk_auth_role$;

CREATE FUNCTION pg_temp.k_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('7b000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.k_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'PK: %', message; END IF;
END
$$;
-- The JSONB result of a call as a role, or {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.k_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.k_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.k_agent(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_call('evo_ai_agent', NULL, p_sql)
$$;
GRANT evo_ai_agent TO postgres WITH INHERIT FALSE, SET TRUE;

-- Fixture: a system admin (answers and manages) and a sales employee.
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.k_id(1), 'PK Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  (pg_temp.k_id(101), 'pk-admin@example.invalid', '{}'::JSONB), (pg_temp.k_id(102), 'pk-sales@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.k_id(201), pg_temp.k_id(101), 'PK Admin', 'active', 1),
  (pg_temp.k_id(202), pg_temp.k_id(102), 'PK Seller', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
VALUES
  (pg_temp.k_id(301), pg_temp.k_id(1), pg_temp.k_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00'),
  (pg_temp.k_id(302), pg_temp.k_id(1), pg_temp.k_id(202), 'active', 'sales',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'sales' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00');
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.k_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.k_id(401), pg_temp.k_id(1), 'organization', pg_temp.k_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
VALUES (pg_temp.k_id(1), pg_temp.k_id(301), pg_temp.k_id(401), 1, 1, TRUE, 'system', 'PK synthetic scope', pg_temp.k_id(601)),
  (pg_temp.k_id(1), pg_temp.k_id(302), pg_temp.k_id(401), 1, 1, TRUE, 'system', 'PK synthetic scope', pg_temp.k_id(602));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.k_id(101),
  'claims', jsonb_build_object('sub', pg_temp.k_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS pk_admin \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.k_id(102),
  'claims', jsonb_build_object('sub', pg_temp.k_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS pk_sales \gset
CREATE TEMP TABLE pk_claims(who TEXT PRIMARY KEY, claims TEXT NOT NULL);
INSERT INTO pk_claims VALUES ('admin', :'pk_admin'), ('sales', :'pk_sales');
CREATE FUNCTION pg_temp.k_as(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_call('authenticated', (SELECT c.claims FROM pk_claims c WHERE c.who = p_who), p_sql)
$$;

-- Wazzup: a WhatsApp and an Instagram channel, both live; replies from the CRM are on.
CREATE FUNCTION pg_temp.k_wa() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.k_id(9001) $$;
CREATE FUNCTION pg_temp.k_ig() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.k_id(9002) $$;
CREATE FUNCTION pg_temp.k_observe(p_channel UUID, p_state TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, %L, %L)', pg_temp.k_id(1), p_channel,
    p_state, clock_timestamp()))
$$;
CREATE FUNCTION pg_temp.k_configure() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', TRUE, TRUE, %L)',
    pg_temp.k_id(1), gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.k_send_switch(p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, %L, %L)', pg_temp.k_id(1), p_on,
    gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.k_autosend_switch(p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.whatsapp_transport_ai_autosend_v1(%L, %L, %L)', pg_temp.k_id(1), p_on,
    gen_random_uuid()))
$$;
SELECT pg_temp.k_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0071'', %L, %L)',
  pg_temp.k_id(1), pg_temp.k_wa(), repeat('b', 64), gen_random_uuid())) AS pk_bind \gset
SELECT pg_temp.k_observe(pg_temp.k_wa(), 'active') AS pk_obs \gset
SELECT pg_temp.k_configure() AS pk_cfg \gset
SELECT pg_temp.k_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)', pg_temp.k_id(1), pg_temp.k_ig(),
  gen_random_uuid())) AS pk_ig \gset
SELECT pg_temp.k_observe(pg_temp.k_ig(), 'active') AS pk_obs_ig \gset
SELECT pg_temp.k_assert(:'pk_cfg'::JSONB ->> 'transport' = 'wazzup' AND NOT (:'pk_ig'::JSONB ? 'error'),
  'fixture: channels: ' || :'pk_cfg' || :'pk_ig');
SELECT pg_temp.k_send_switch(TRUE) AS pk_send \gset
SELECT pg_temp.k_assert(:'pk_send'::JSONB ->> 'sendEnabled' = 'true', 'fixture: send on: ' || :'pk_send');

-- Incoming Wazzup messages: one second apart, the newest a few seconds old.
CREATE TEMP SEQUENCE pk_msg_seq;
CREATE TEMP TABLE pk_clock AS SELECT date_trunc('second', clock_timestamp()) - INTERVAL '70 seconds' AS t0;
CREATE FUNCTION pg_temp.k_ingest(p_msg JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_msg));
  r JSONB; v_event UUID;
BEGIN
  r := pg_temp.k_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.k_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'PK persist: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.k_id(1) AND e.provider = 'wazzup' AND e.payload_id = p_msg ->> 'messageId';
  r := pg_temp.k_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.k_id(1), v_event,
    pg_temp.k_id(301), gen_random_uuid()));
  IF r ? 'error' THEN RAISE EXCEPTION 'PK project: %', r; END IF;
  RETURN (SELECT b.communication_message_id FROM platform_private.wazzup_message_bindings b
    WHERE b.organization_id = pg_temp.k_id(1) AND b.wazzup_message_id = p_msg ->> 'messageId');
END
$$;
-- p_chat: WhatsApp digits or an Instagram username; p_echo: our own message seen by Wazzup.
CREATE FUNCTION pg_temp.k_message(p_id TEXT, p_chat TEXT, p_text TEXT, p_ig BOOLEAN DEFAULT FALSE,
  p_echo BOOLEAN DEFAULT FALSE, p_extra JSONB DEFAULT '{}'::JSONB) RETURNS UUID LANGUAGE SQL AS $$
  SELECT pg_temp.k_ingest(jsonb_build_object('messageId', p_id,
    'channelId', CASE WHEN p_ig THEN pg_temp.k_ig() ELSE pg_temp.k_wa() END,
    'chatType', CASE WHEN p_ig THEN 'instagram' ELSE 'whatsapp' END, 'chatId', p_chat,
    'dateTime', to_char((SELECT t0 FROM pk_clock) + nextval('pk_msg_seq') * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'type', 'text', 'isEcho', p_echo, 'text', p_text, 'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END,
    'contact', jsonb_build_object('name', 'Айдана Тестова')) || p_extra)
$$;
CREATE FUNCTION pg_temp.k_conv(p_key TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.k_id(1) AND b.chat_digits = p_key
$$;
-- A fresh client message in a fresh chat: {c: conversation, m: message}.
CREATE FUNCTION pg_temp.k_inbound(p_id TEXT, p_chat TEXT, p_ig BOOLEAN DEFAULT FALSE,
  p_text TEXT DEFAULT 'Здравствуйте! Сколько стоит учёба?', p_extra JSONB DEFAULT '{}'::JSONB) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE v_message UUID;
BEGIN
  v_message := pg_temp.k_message(p_id, p_chat, p_text, p_ig, FALSE, p_extra);
  IF v_message IS NULL THEN RAISE EXCEPTION 'PK: message % was not stored', p_id; END IF;
  RETURN jsonb_build_object('c', pg_temp.k_conv(CASE WHEN p_ig THEN 'ig:' || lower(p_chat) ELSE p_chat END), 'm', v_message);
END
$$;

-- The assistant: consent, autosend on, live (not shadow), the schedule covers now.
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_consent_record_v1(%L, ''grant'', ''gemini-v1-2026-10-06'', %L)',
  pg_temp.k_id(1), gen_random_uuid())) AS pk_consent \gset
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_v1(%L)', pg_temp.k_id(1))) ->> 'version' AS pk_v0 \gset
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_enable_v1(%L, TRUE, %s, %L)', pg_temp.k_id(1), :pk_v0,
  gen_random_uuid())) AS pk_enable \gset
SELECT pg_temp.k_assert(:'pk_consent'::JSONB ->> 'status' = 'granted' AND :'pk_enable'::JSONB ->> 'enabled' = 'true',
  'fixture: assistant on: ' || :'pk_consent' || :'pk_enable');
UPDATE platform_private.ai_autosend_settings s SET shadow_mode = FALSE, disclosure_enabled = FALSE,
  schedule = (SELECT jsonb_object_agg(d, jsonb_build_array(jsonb_build_object(
    'from', to_char((clock_timestamp() AT TIME ZONE 'Asia/Bishkek') - INTERVAL '3 hours', 'HH24:MI'),
    'to', to_char((clock_timestamp() AT TIME ZONE 'Asia/Bishkek') + INTERVAL '2 hours', 'HH24:MI'))))
    FROM unnest(ARRAY['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) d)
WHERE s.organization_id = pg_temp.k_id(1);

-- The night pipeline, step by step.
CREATE FUNCTION pg_temp.k_due(p JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.k_agent(format('SELECT platform_ai_agent.autosend_due_v1(%L::jsonb)',
    jsonb_build_array(jsonb_build_object('conversationId', p ->> 'c', 'messageId', p ->> 'm'))));
  RETURN CASE WHEN r ? 'error' THEN r ELSE r -> 'items' -> 0 END;
END
$$;
CREATE FUNCTION pg_temp.k_commit(p_decision UUID) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE c JSONB;
BEGIN
  c := pg_temp.k_agent(format('SELECT platform_ai_agent.autosend_context_v1(%L, ''pk-worker'', 120)', p_decision));
  IF c ->> 'action' IS DISTINCT FROM 'decide' THEN RAISE EXCEPTION 'PK context: %', c; END IF;
  RETURN pg_temp.k_agent(format('SELECT platform_ai_agent.autosend_commit_v1(%L, ''pk-worker'', ''answer'', ''ru'', %L,
    NULL, NULL, NULL, ''claude-haiku-5-5'')', p_decision, 'Здравствуйте! Какой уровень обучения вас интересует?'));
END
$$;
-- due → context → commit; the send time is moved to now. Returns the decision id.
CREATE FUNCTION pg_temp.k_scheduled(p JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE d JSONB; c JSONB;
BEGIN
  d := pg_temp.k_due(p);
  IF d ->> 'status' IS DISTINCT FROM 'considering' THEN RAISE EXCEPTION 'PK due: %', d; END IF;
  c := pg_temp.k_commit((d ->> 'decisionId')::UUID);
  IF c ->> 'status' IS DISTINCT FROM 'scheduled' THEN RAISE EXCEPTION 'PK commit: %', c; END IF;
  UPDATE platform_private.ai_autosend_log SET send_at = clock_timestamp() - INTERVAL '1 second'
  WHERE id = (d ->> 'decisionId')::UUID;
  RETURN (d ->> 'decisionId')::UUID;
END
$$;
CREATE FUNCTION pg_temp.k_authorize(p_decision UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.ai_autosend_authorize_v1(%L, %L, ''WAZZUP'', %L)', pg_temp.k_id(1),
    p_decision, gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.k_claim(p_work UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 120, ''pk-worker'', %L)',
    pg_temp.k_id(1), p_work, gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.k_finish(p_claim JSONB, p_provider_id TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, ''succeeded'', NULL, %L, %L, %L)',
    pg_temp.k_id(1), p_claim ->> 'work_item_id', p_claim ->> 'attempt_id', p_claim ->> 'manual_send_authorization_id',
    p_provider_id, clock_timestamp()::TEXT, gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.k_record(p_decision UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.ai_autosend_record_v1(%L, %L, ''sent'', NULL, %L)', pg_temp.k_id(1),
    p_decision, gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.k_row(p_decision UUID) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT l.status || ':' || COALESCE(l.reason_code, '') FROM platform_private.ai_autosend_log l WHERE l.id = p_decision
$$;
-- No attempt and no provider binding for this decision's work: nothing could have left.
CREATE FUNCTION pg_temp.k_untouched(p_decision UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
  SELECT NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log l
      JOIN platform_private.durable_work_attempts a ON a.organization_id = l.organization_id AND a.work_item_id = l.work_item_id
      WHERE l.id = p_decision)
    AND NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log l
      JOIN platform_private.wazzup_send_bindings w ON w.organization_id = l.organization_id
        AND w.durable_work_item_id = l.work_item_id
      WHERE l.id = p_decision)
$$;
-- Authorize now, then flip something, then try to claim: nothing may leave and the journal keeps the reason.
CREATE FUNCTION pg_temp.k_flip_blocks(p_decision UUID, p_flip TEXT, p_reason TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE a JSONB; c JSONB;
BEGIN
  a := pg_temp.k_authorize(p_decision);
  PERFORM pg_temp.k_assert(a ->> 'authorized' = 'true', p_reason || ': authorize before the flip: ' || a);
  EXECUTE p_flip;
  c := pg_temp.k_claim((a ->> 'work_item_id')::UUID);
  PERFORM pg_temp.k_assert(c ->> 'claimed' = 'false' AND pg_temp.k_untouched(p_decision)
    AND pg_temp.k_row(p_decision) = 'cancelled:' || p_reason,
    p_reason || ': claim after the flip: ' || c || ' row ' || pg_temp.k_row(p_decision));
END
$$;

\echo PK_FIXTURE_READY

-- ---------------------------------------------------------------------------
-- Shared packages. Synthetic blobs (no bytes): pdf 1 MB, jpg 2 MB, pdf 15 MB, pdf 1 MB.
SELECT platform_private.inbox_quick_replies_seed_v1() AS pk_seeded \gset
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
  SELECT pg_temp.k_id(v.n), pg_temp.k_id(1), 'internal', encode(sha256(convert_to('pk-' || v.n, 'UTF8')), 'hex'), v.size,
    pg_temp.k_id(301), 'ready', 'clean'
  FROM (VALUES (901, 1000000), (902, 2000000), (903, 15000000), (904, 1000000), (905, 500000)) v(n, size);
INSERT INTO platform_private.quick_reply_uploads(organization_id, membership_id, blob_id)
  SELECT pg_temp.k_id(1), pg_temp.k_id(m), pg_temp.k_id(n) FROM unnest(ARRAY[301, 302]) m, unnest(ARRAY[901, 902, 903, 904, 905]) n;

CREATE FUNCTION pg_temp.k_save(p_member INTEGER, p_command JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.quick_reply_package_save_v1(%L, %L, %L, %L)', pg_temp.k_id(1),
    pg_temp.k_id(p_member), gen_random_uuid(), p_command))
$$;
CREATE FUNCTION pg_temp.k_file(p_n INTEGER, p_name TEXT, p_mime TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object('blobId', pg_temp.k_id(p_n), 'name', p_name, 'mime', p_mime)
$$;
-- P1: text and three files (one is over the 10 MB attachment limit). P2: a payment word. P3: one file. Own: the seller's.
SELECT pg_temp.k_save(301, jsonb_build_object('title', 'Китай документы', 'body', E'Отправляю список документов.\n',
  'files', jsonb_build_array(pg_temp.k_file(901, 'passport.pdf', 'application/pdf'),
    pg_temp.k_file(902, 'photo.jpg', 'image/jpeg'), pg_temp.k_file(903, 'catalog.pdf', 'application/pdf')))) ->> 'id' AS pk_p1 \gset
SELECT pg_temp.k_save(301, jsonb_build_object('title', 'Цены', 'body', 'Оплата по реквизитам.', 'files', '[]'::JSONB))
  ->> 'id' AS pk_p2 \gset
SELECT pg_temp.k_save(301, jsonb_build_object('title', 'Памятка', 'body', '',
  'files', jsonb_build_array(pg_temp.k_file(904, 'memo.pdf', 'application/pdf')))) ->> 'id' AS pk_p3 \gset
-- The seller's own package (a personal quick reply is never offered at night).
INSERT INTO platform_private.quick_reply_own_sets(organization_id, membership_id) VALUES (pg_temp.k_id(1), pg_temp.k_id(302));
INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, kind, title, body)
VALUES (pg_temp.k_id(1), pg_temp.k_id(302), 'text', 'Личный пакет', 'Мой текст.') RETURNING id AS pk_own \gset
CREATE FUNCTION pg_temp.k_items() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_auto_packages_v1(%L)', pg_temp.k_id(1)))
$$;
CREATE FUNCTION pg_temp.k_item(p_id TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT e FROM jsonb_array_elements(pg_temp.k_items() -> 'items') e WHERE e ->> 'id' = p_id
$$;
-- The admin allows what is on screen: the version the list shows is sent back.
CREATE FUNCTION pg_temp.k_set(p_who TEXT, p_id TEXT, p_on BOOLEAN, p_version TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_as(p_who, format('SELECT platform.ai_agent_auto_package_set_v1(%L, %L, %L, %L)', pg_temp.k_id(1), p_id,
    p_on, p_version))
$$;
CREATE FUNCTION pg_temp.k_allow(p_who TEXT, p_id TEXT, p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_set(p_who, p_id, p_on, pg_temp.k_item(p_id) ->> 'version')
$$;

-- The operator allows night auto replies through Wazzup for this synthetic organization.
SELECT pg_temp.k_autosend_switch(TRUE) AS pk_auto \gset
SELECT pg_temp.k_assert(:'pk_auto'::JSONB ->> 'aiAutosendEnabled' = 'true', 'fixture: night sending on: ' || :'pk_auto');

-- 1. Nothing is allowed after the migration; the admin sees why a package cannot be allowed.
SELECT pg_temp.k_items() AS pk_list \gset
SELECT pg_temp.k_assert(:'pk_list'::JSONB ->> 'canManage' = 'true'
  AND pg_temp.k_item(:'pk_p1') @> '{"state": "off", "problem": null, "files": 3}'::JSONB
  AND pg_temp.k_item(:'pk_p2') ->> 'problem' = 'text_stop_word'
  AND pg_temp.k_item(:'pk_own') IS NULL
  AND NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_packages), 'defaults: ' || :'pk_list');
SELECT pg_temp.k_assert(pg_temp.k_allow('admin', :'pk_p2', TRUE) ->> 'message' = 'ai_auto_package_text_stop_word'
  AND pg_temp.k_allow('admin', :'pk_own', TRUE) ->> 'message' = 'ai_auto_package_not_found'
  AND pg_temp.k_allow('sales', :'pk_p1', TRUE) ->> 'message' = 'ai_admin_required'
  AND pg_temp.k_as('sales', format('SELECT platform.ai_agent_auto_packages_v1(%L)', pg_temp.k_id(1))) ->> 'message' = 'ai_agent_forbidden'
  AND NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_packages), 'only a sendable shared package, only the admin');
SELECT pg_temp.k_allow('admin', :'pk_p1', TRUE) AS pk_a1 \gset
SELECT pg_temp.k_allow('admin', :'pk_p3', TRUE) AS pk_a3 \gset
SELECT pg_temp.k_assert(pg_temp.k_item(:'pk_p1') ->> 'state' = 'allowed' AND pg_temp.k_item(:'pk_p3') ->> 'state' = 'allowed'
  AND EXISTS (SELECT 1 FROM platform.audit_events a WHERE a.organization_id = pg_temp.k_id(1)
    AND a.action = 'ai.agent.config.change' AND a.after_state ->> 'packageId' = :'pk_p1'
    AND a.after_state ->> 'allowed' = 'true'), 'allowed and audited: ' || :'pk_a1' || :'pk_a3');
-- A file that is no longer clean makes the package unsendable.
UPDATE platform_private.kb_blobs SET scan_status = 'pending' WHERE id = pg_temp.k_id(904);
SELECT pg_temp.k_assert(pg_temp.k_item(:'pk_p3') ->> 'problem' = 'file_not_ready', 'unscanned file');
-- A file name is shown to the client too: the same words are refused there. Unsendable files have no way out.
SELECT pg_temp.k_save(301, jsonb_build_object('title', 'Акция', 'body', '',
  'files', jsonb_build_array(pg_temp.k_file(905, 'Гарантия поступления 100%.pdf', 'application/pdf')))) ->> 'id' AS pk_p4 \gset
SELECT pg_temp.k_assert(pg_temp.k_item(:'pk_p4') ->> 'problem' = 'file_name'
  AND pg_temp.k_allow('admin', :'pk_p4', TRUE) ->> 'message' = 'ai_auto_package_file_name'
  AND platform_private.ai_autosend_file_delivery('whatsapp', 'application/pdf', 40000000, 'code') IS NULL
  AND platform_private.ai_autosend_file_delivery('whatsapp', 'application/zip', 100, 'code') IS NULL
  AND platform_private.ai_autosend_file_delivery('instagram', 'application/pdf', 100, 'code') = 'link'
  AND platform_private.ai_autosend_file_delivery('whatsapp', 'application/pdf', 20000000, NULL) IS NULL,
  'file names and unsupported files: ' || pg_temp.k_item(:'pk_p4')::TEXT);

-- The agent's path: due, lease, packages, commit with a package.
CREATE FUNCTION pg_temp.k_lease(p JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE d JSONB; c JSONB;
BEGIN
  d := pg_temp.k_due(p);
  IF d ->> 'status' IS DISTINCT FROM 'considering' THEN RAISE EXCEPTION 'PK due: %', d; END IF;
  c := pg_temp.k_agent(format('SELECT platform_ai_agent.autosend_context_v1(%L, ''pk-worker'', 120)', d ->> 'decisionId'));
  IF c ->> 'action' IS DISTINCT FROM 'decide' THEN RAISE EXCEPTION 'PK context: %', c; END IF;
  RETURN (d ->> 'decisionId')::UUID;
END
$$;
CREATE FUNCTION pg_temp.k_packages(p_decision UUID, p_worker TEXT DEFAULT 'pk-worker') RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_agent(format('SELECT platform_ai_agent.autosend_packages_v1(%L, %L)', p_decision, p_worker))
$$;
CREATE FUNCTION pg_temp.k_commit2(p_decision UUID, p_extra JSONB, p_kind TEXT DEFAULT 'answer') RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_agent(format('SELECT platform_ai_agent.autosend_commit_v2(%L, ''pk-worker'', %L, ''ru'', %L, NULL, NULL,
    NULL, ''claude-haiku-5-5'', %L)', p_decision, p_kind, 'Отправляю вам файлы по документам.', p_extra))
$$;
CREATE FUNCTION pg_temp.k_parts(p_decision UUID) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT COALESCE(string_agg(p.part_index || ':' || p.kind || ':' || p.body || ':' || p.status
    || COALESCE(':' || p.reason_code, ''), ' | ' ORDER BY p.part_index), '')
  FROM platform_private.ai_autosend_parts p WHERE p.decision_id = p_decision
$$;

-- 2. The agent sees only allowed shared packages that can be sent; a personal one and an unsendable one are not there.
SELECT pg_temp.k_inbound('pk-1', '996000008001') AS c1 \gset
SELECT pg_temp.k_lease(:'c1'::JSONB) AS d1 \gset
SELECT pg_temp.k_packages(:'d1') AS d1_packages \gset
SELECT pg_temp.k_assert(:'d1_packages'::JSONB = jsonb_build_object('packages', jsonb_build_array(jsonb_build_object(
    'id', :'pk_p1', 'title', 'Китай документы', 'body', 'Отправляю список документов.', 'files', 3))), 'offered: ' || :'d1_packages');
SELECT pg_temp.k_assert(pg_temp.k_packages(:'d1', 'someone-else') ->> 'message' = 'ai_autosend_not_leased'
  AND pg_temp.k_commit2(:'d1', '{"packageId": "not-a-uuid"}'::JSONB) ->> 'error' = '22023'
  AND pg_temp.k_commit2(:'d1', '{"files": []}'::JSONB) ->> 'error' = '22023'
  AND pg_temp.k_commit2(:'d1', '{"promptVersion": "a b"}'::JSONB) ->> 'error' = '22023'
  AND pg_temp.k_commit2(:'d1', jsonb_build_object('packageId', :'pk_p1'), 'final_phrase') ->> 'error' = '22023',
  'strict input and lease');

-- 3. The chosen package becomes ordered parts: text, files to 10 MB, the big one as a link.
SELECT pg_temp.k_commit2(:'d1', jsonb_build_object('packageId', :'pk_p1', 'promptVersion', 'rules:3;auto:0')) AS d1_commit \gset
SELECT pg_temp.k_assert(:'d1_commit'::JSONB ->> 'status' = 'scheduled' AND :'d1_commit'::JSONB ->> 'packageId' = :'pk_p1'
  AND :'d1_commit'::JSONB ->> 'parts' = '4' AND pg_temp.k_parts(:'d1') =
    '1:text:Отправляю список документов.:pending | 2:file:📎 Китай документы · passport.pdf:pending'
    || ' | 3:file:📎 Китай документы · photo.jpg:pending | 4:link:Файл:pending',
  'parts: ' || :'d1_commit' || pg_temp.k_parts(:'d1'));
SELECT pg_temp.k_commit2(:'d1', jsonb_build_object('packageId', :'pk_p1')) AS d1_again \gset
SELECT pg_temp.k_assert(:'d1_again'::JSONB ->> 'replayed' = 'true' AND :'d1_again'::JSONB ->> 'parts' = '4'
  AND (SELECT count(*) = 4 FROM platform_private.ai_autosend_parts p WHERE p.decision_id = :'d1')
  AND (SELECT l.prompt_version = 'rules:3;auto:0' FROM platform_private.ai_autosend_log l WHERE l.id = :'d1'),
  'a repeated commit adds nothing: ' || :'d1_again');
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_log_v1(%L)', pg_temp.k_id(1))) AS pk_log \gset
SELECT pg_temp.k_assert((SELECT e ->> 'channel' = 'whatsapp' AND e ->> 'model' = 'claude-haiku-5-5'
    AND e ->> 'promptVersion' = 'rules:3;auto:0' AND jsonb_array_length(e -> 'parts') = 4
    AND e -> 'parts' -> 3 @> '{"kind": "link", "name": "catalog.pdf", "bytes": 15000000, "status": "pending"}'::JSONB
  FROM jsonb_array_elements(:'pk_log'::JSONB -> 'items') e WHERE e ->> 'id' = :'d1'), 'journal: ' || :'pk_log');

-- 4. Once per chat per night.
SELECT pg_temp.k_inbound('pk-2', '996000008001', FALSE, 'А пришлите ещё раз?') AS c2 \gset
SELECT pg_temp.k_lease(:'c2'::JSONB) AS d2 \gset
SELECT pg_temp.k_packages(:'d2') AS d2_packages \gset
SELECT pg_temp.k_commit2(:'d2', jsonb_build_object('packageId', :'pk_p1')) AS d2_commit \gset
SELECT pg_temp.k_assert(:'d2_packages'::JSONB = '{"packages": []}'::JSONB AND :'d2_commit'::JSONB ->> 'status' = 'skipped'
  AND :'d2_commit'::JSONB ->> 'reasonCode' = 'package_unavailable' AND :'d2_commit'::JSONB ->> 'parts' = '0'
  AND (SELECT l.reason_ru = 'Пакет для автоответа недоступен' FROM platform_private.ai_autosend_log l WHERE l.id = :'d2'),
  'once a night: ' || :'d2_packages' || :'d2_commit');

-- 5. Changing the package takes the permission away until the admin allows it again.
SELECT a.id AS pk_a901 FROM platform_private.ai_autosend_parts p
  JOIN platform_private.quick_reply_attachments a ON a.id = p.attachment_id WHERE p.decision_id = :'d1' AND p.part_index = 2 \gset
SELECT k.version AS pk_v1 FROM platform_private.kb_nodes k WHERE k.id = :'pk_p1' \gset
SELECT pg_temp.k_item(:'pk_p1') ->> 'version' AS pk_seen \gset
SELECT pg_temp.k_save(301, jsonb_build_object('id', :'pk_p1', 'expectedVersion', :pk_v1, 'title', 'Китай документы',
  'body', 'Новый список документов.', 'files', (SELECT jsonb_agg(jsonb_build_object('id', a.id) ORDER BY a.position)
    FROM platform_private.quick_reply_attachments a WHERE a.node_id = :'pk_p1'))) AS pk_resave \gset
SELECT pg_temp.k_inbound('pk-3', '996000008002') AS c3 \gset
SELECT pg_temp.k_lease(:'c3'::JSONB) AS d3 \gset
SELECT pg_temp.k_packages(:'d3') AS d3_packages \gset
SELECT pg_temp.k_commit2(:'d3', jsonb_build_object('packageId', :'pk_p1')) AS d3_commit \gset
SELECT pg_temp.k_assert(pg_temp.k_item(:'pk_p1') ->> 'state' = 'changed' AND :'d3_packages'::JSONB = '{"packages": []}'::JSONB
  AND :'d3_commit'::JSONB ->> 'reasonCode' = 'package_unavailable' AND :'d3_commit'::JSONB ->> 'parts' = '0',
  'changed: ' || :'pk_resave' || :'d3_commit');
-- The old screen cannot allow the new text.
SELECT pg_temp.k_set('admin', :'pk_p1', TRUE, :'pk_seen') AS pk_stale \gset
SELECT pg_temp.k_assert(:'pk_stale'::JSONB ->> 'message' = 'ai_auto_package_changed'
  AND pg_temp.k_item(:'pk_p1') ->> 'state' = 'changed', 'stale screen: ' || :'pk_stale');
SELECT pg_temp.k_allow('admin', :'pk_p1', TRUE) AS pk_a1b \gset

-- 6. A cancelled decision takes its unsent parts with it.
SELECT pg_temp.k_inbound('pk-4', '996000008003') AS c4 \gset
SELECT pg_temp.k_lease(:'c4'::JSONB) AS d4 \gset
SELECT pg_temp.k_commit2(:'d4', jsonb_build_object('packageId', :'pk_p1')) AS d4_commit \gset
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_v1(%L)', pg_temp.k_id(1))) ->> 'version' AS pk_v2 \gset
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_enable_v1(%L, FALSE, %s, %L)', pg_temp.k_id(1),
  :pk_v2, gen_random_uuid())) AS pk_off \gset
SELECT pg_temp.k_assert(:'d4_commit'::JSONB ->> 'parts' = '4'
  AND (SELECT l.status = 'cancelled' FROM platform_private.ai_autosend_log l WHERE l.id = :'d4')
  AND (SELECT bool_and(p.status = 'skipped' AND p.finished_at IS NOT NULL) FROM platform_private.ai_autosend_parts p
    WHERE p.decision_id = :'d4'), 'cancelled: ' || :'d4_commit' || pg_temp.k_parts(:'d4'));
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_v1(%L)', pg_temp.k_id(1))) ->> 'version' AS pk_v3 \gset
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_enable_v1(%L, TRUE, %s, %L)', pg_temp.k_id(1),
  :pk_v3, gen_random_uuid())) AS pk_on \gset

-- 7. Shadow mode records what would be sent and counts nothing as sent.
UPDATE platform_private.ai_autosend_settings SET shadow_mode = TRUE WHERE organization_id = pg_temp.k_id(1);
SELECT pg_temp.k_inbound('pk-5', '996000008004') AS c5 \gset
SELECT pg_temp.k_lease(:'c5'::JSONB) AS d5 \gset
SELECT pg_temp.k_commit2(:'d5', jsonb_build_object('packageId', :'pk_p1')) AS d5_commit \gset
SELECT pg_temp.k_assert(:'d5_commit'::JSONB ->> 'status' = 'shadow' AND :'d5_commit'::JSONB ->> 'parts' = '4'
  AND (SELECT bool_and(p.status = 'skipped' AND p.reason_code = 'shadow_mode') FROM platform_private.ai_autosend_parts p
    WHERE p.decision_id = :'d5'), 'shadow: ' || :'d5_commit' || pg_temp.k_parts(:'d5'));
UPDATE platform_private.ai_autosend_settings SET shadow_mode = FALSE WHERE organization_id = pg_temp.k_id(1);

-- 8. Instagram takes only images as files; the rest goes as numbered links.
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''instagram'', TRUE)', pg_temp.k_id(1)));
SELECT pg_temp.k_inbound('pk-6', 'aidana.packages_01', TRUE) AS c6 \gset
SELECT pg_temp.k_lease(:'c6'::JSONB) AS d6 \gset
SELECT pg_temp.k_commit2(:'d6', jsonb_build_object('packageId', :'pk_p1')) AS d6_commit \gset
SELECT pg_temp.k_assert(pg_temp.k_parts(:'d6') = '1:text:Новый список документов.:pending | 2:link:Файл 1:pending'
    || ' | 3:file:📎 Китай документы · photo.jpg:pending | 4:link:Файл 2:pending', 'Instagram: ' || :'d6_commit' || pg_temp.k_parts(:'d6'));

-- The answer that failed takes its parts with its own reason.
SELECT pg_temp.k_inbound('pk-8', '996000008006') AS c8 \gset
SELECT pg_temp.k_lease(:'c8'::JSONB) AS d8 \gset
SELECT pg_temp.k_commit2(:'d8', jsonb_build_object('packageId', :'pk_p1')) AS d8_commit \gset
UPDATE platform_private.ai_autosend_log SET send_at = clock_timestamp() - INTERVAL '1 second' WHERE id = :'d8';
SELECT pg_temp.k_authorize(:'d8') AS d8_auth \gset
UPDATE platform_private.ai_autosend_log SET status = 'failed', outcome_code = 'send_failed' WHERE id = :'d8';
SELECT pg_temp.k_assert((SELECT bool_and(p.status = 'skipped' AND p.reason_code = 'answer_not_sent')
    AND count(*) = 4 FROM platform_private.ai_autosend_parts p WHERE p.decision_id = :'d8'),
  'parts of a failed answer: ' || :'d8_commit' || :'d8_auth' || pg_temp.k_parts(:'d8'));

-- 9. The morning summary counts the package parts of sent answers only; the journal names why a part stayed.
-- The answer really goes (authorise, claim, finish, record); the parts' outcomes are then set as delivery would leave them.
SELECT pg_temp.k_inbound('pk-7', '996000008005') AS c7 \gset
SELECT pg_temp.k_lease(:'c7'::JSONB) AS d7 \gset
SELECT pg_temp.k_commit2(:'d7', jsonb_build_object('packageId', :'pk_p1')) AS d7_commit \gset
UPDATE platform_private.ai_autosend_log SET send_at = clock_timestamp() - INTERVAL '1 second' WHERE id = :'d7';
SELECT pg_temp.k_authorize(:'d7') AS d7_auth \gset
SELECT pg_temp.k_claim((:'d7_auth'::JSONB ->> 'work_item_id')::UUID) AS d7_claim \gset
SELECT pg_temp.k_finish(:'d7_claim'::JSONB, 'wz-pk-7') AS d7_finish \gset
SELECT pg_temp.k_record(:'d7') AS d7_record \gset
SELECT pg_temp.k_assert((SELECT l.status = 'sent' FROM platform_private.ai_autosend_log l WHERE l.id = :'d7'),
  'the answer of d7 is sent: ' || :'d7_commit' || :'d7_auth' || :'d7_claim' || :'d7_finish' || :'d7_record');
UPDATE platform_private.ai_autosend_parts SET status = CASE WHEN part_index < 3 THEN 'sent' ELSE 'skipped' END,
  reason_code = CASE WHEN part_index >= 3 THEN 'previous_part' END, finished_at = clock_timestamp()
WHERE decision_id = :'d7';
UPDATE platform_private.ai_autosend_log SET interval_start = statement_timestamp() - INTERVAL '10 hours',
  interval_end = statement_timestamp() - INTERVAL '1 hour' WHERE organization_id = pg_temp.k_id(1);
SELECT pg_temp.k_agent('SELECT platform_ai_agent.autosend_summary_due_v1()') AS summary_due \gset
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_summary_v1(%L)', pg_temp.k_id(1))) AS pk_summary \gset
SELECT pg_temp.k_assert(
  (SELECT count(*) FILTER (WHERE e -> 'package' = '{"sent": 2, "total": 4}'::JSONB) = 1
      AND count(*) FILTER (WHERE e -> 'package' <> 'null'::JSONB AND e -> 'package' <> '{"sent": 2, "total": 4}'::JSONB) = 0
    FROM jsonb_array_elements(:'pk_summary'::JSONB -> 'summary' -> 'items') e),
  'summary: ' || :'pk_summary');
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_autosend_log_v1(%L)', pg_temp.k_id(1))) AS pk_log2 \gset
SELECT pg_temp.k_assert((SELECT e -> 'parts' -> 2 ->> 'reasonRu' = 'Предыдущая часть пакета не ушла'
    AND e -> 'parts' -> 0 ->> 'reasonRu' IS NULL
  FROM jsonb_array_elements(:'pk_log2'::JSONB -> 'items') e WHERE e ->> 'id' = :'d7'), 'journal reasons: ' || :'pk_log2');

-- 10. Only the agent reaches the agent functions; nobody reads the tables.
SELECT pg_temp.k_assert(has_function_privilege('evo_ai_agent',
    'platform_ai_agent.autosend_commit_v2(uuid,text,text,text,text,bigint[],text,jsonb,text,jsonb)', 'EXECUTE')
  AND has_function_privilege('evo_ai_agent', 'platform_ai_agent.autosend_packages_v1(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_ai_agent.autosend_packages_v1(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.ai_agent_auto_package_set_v1(uuid,uuid,boolean,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.ai_agent_auto_packages_v1(uuid)', 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['authenticated', 'anon', 'service_role', 'evo_ai_agent']) r,
    unnest(ARRAY['platform_private.ai_autosend_packages', 'platform_private.ai_autosend_parts']) t
    WHERE has_table_privilege(r, t, 'SELECT, INSERT, UPDATE, DELETE')), 'grants');

\echo AUTOSEND_PACKAGES_SUITE_PASSED
ROLLBACK;
