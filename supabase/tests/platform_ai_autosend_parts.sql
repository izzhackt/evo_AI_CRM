\set ON_ERROR_STOP on
-- Boundary suite for sending package parts in the night mode. Runs right after its migration, matched by
-- name, in one transaction that is rolled back; synthetic organization, people, numbers and usernames, nothing is sent.
-- Proves: parts go only after the answer, in order, each as its own authorization through the same claim and finish; every
-- switch, a new client message, a staff reply or a revoked permission stops the rest; a failed or unknown part is never
-- repeated; cleanup retires abandoned parts; the database refuses a forged part authorization.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo AUTOSEND_PARTS_SUITE_START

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
  FROM (VALUES (901, 1000000), (902, 2000000), (903, 15000000), (904, 1000000)) v(n, size);
INSERT INTO platform_private.quick_reply_uploads(organization_id, membership_id, blob_id)
  SELECT pg_temp.k_id(1), pg_temp.k_id(m), pg_temp.k_id(n) FROM unnest(ARRAY[301, 302]) m, unnest(ARRAY[901, 902, 903, 904]) n;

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
CREATE FUNCTION pg_temp.k_allow(p_who TEXT, p_id TEXT, p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_as(p_who, format('SELECT platform.ai_agent_auto_package_set_v1(%L, %L, %L, %L)', pg_temp.k_id(1), p_id,
    p_on, pg_temp.k_item(p_id) ->> 'version'))
$$;

-- The operator allows night auto replies through Wazzup for this synthetic organization.
SELECT pg_temp.k_autosend_switch(TRUE) AS pk_auto \gset
SELECT pg_temp.k_assert(:'pk_auto'::JSONB ->> 'aiAutosendEnabled' = 'true', 'fixture: night sending on: ' || :'pk_auto');


-- ---------------------------------------------------------------------------
-- Delivery of the parts. Both packages are allowed; the answer goes first, then the parts through the same send chain.
SELECT pg_temp.k_allow('admin', :'pk_p1', TRUE) AS pk_a1 \gset
SELECT pg_temp.k_allow('admin', :'pk_p3', TRUE) AS pk_a3 \gset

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
CREATE FUNCTION pg_temp.k_commit2(p_decision UUID, p_extra JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_agent(format('SELECT platform_ai_agent.autosend_commit_v2(%L, ''pk-worker'', ''answer'', ''ru'', %L, NULL,
    NULL, NULL, ''claude-haiku-5-5'', %L)', p_decision, 'Отправляю вам файлы по документам.', p_extra))
$$;
-- due → commit with the package → the answer itself sent. Returns the decision id.
CREATE FUNCTION pg_temp.k_answered(p JSONB, p_package TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_decision UUID; c JSONB; a JSONB; cl JSONB;
BEGIN
  v_decision := pg_temp.k_lease(p);
  c := pg_temp.k_commit2(v_decision, jsonb_build_object('packageId', p_package));
  IF c ->> 'status' IS DISTINCT FROM 'scheduled' THEN RAISE EXCEPTION 'PK commit: %', c; END IF;
  UPDATE platform_private.ai_autosend_log SET send_at = clock_timestamp() - INTERVAL '1 second' WHERE id = v_decision;
  a := pg_temp.k_authorize(v_decision);
  cl := pg_temp.k_claim((a ->> 'work_item_id')::UUID);
  IF cl ->> 'claimed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PK claim: % %', a, cl; END IF;
  PERFORM pg_temp.k_finish(cl, 'pk-answer-' || v_decision);
  PERFORM pg_temp.k_record(v_decision);
  IF pg_temp.k_row(v_decision) NOT LIKE 'sent:%' THEN RAISE EXCEPTION 'PK answer: %', pg_temp.k_row(v_decision); END IF;
  RETURN v_decision;
END
$$;
CREATE FUNCTION pg_temp.k_part_auth(p_decision UUID, p_index INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.ai_autosend_part_authorize_v1(%L, %L, %s, ''WAZZUP'', %L, %L)',
    pg_temp.k_id(1), p_decision, p_index, 'https://portal.example.test', gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.k_part_record(p_decision UUID, p_index INTEGER, p_outcome TEXT, p_code TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_svc(format('SELECT platform.ai_autosend_part_record_v1(%L, %L, %s, %L, %L, %L)', pg_temp.k_id(1),
    p_decision, p_index, p_outcome, p_code, gen_random_uuid()))
$$;
-- authorize → claim → one provider call (pretended) → finish → record 'sent'.
CREATE FUNCTION pg_temp.k_part_send(p_decision UUID, p_index INTEGER) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE a JSONB; cl JSONB; f JSONB; r JSONB;
BEGIN
  a := pg_temp.k_part_auth(p_decision, p_index);
  IF a ->> 'authorized' IS DISTINCT FROM 'true' THEN RETURN a; END IF;
  cl := pg_temp.k_claim((a ->> 'work_item_id')::UUID);
  IF cl ->> 'claimed' IS DISTINCT FROM 'true' THEN RETURN cl; END IF;
  f := pg_temp.k_svc(format('SELECT platform.ai_autosend_part_file_v1(%L, %L)', pg_temp.k_id(1),
    a ->> 'manual_send_authorization_id'));
  PERFORM pg_temp.k_finish(cl, 'pk-part-' || p_decision || '-' || p_index);
  r := pg_temp.k_part_record(p_decision, p_index, 'sent');
  RETURN jsonb_build_object('record', r, 'text', a ->> 'final_text', 'file', f, 'chat', cl ->> 'raw_chat_id',
    'authorization', a ->> 'manual_send_authorization_id', 'keys', (SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(a) k));
END
$$;
CREATE FUNCTION pg_temp.k_parts(p_decision UUID) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT COALESCE(string_agg(p.part_index || ':' || p.status || COALESCE(':' || p.reason_code, ''), ' ' ORDER BY p.part_index), '')
  FROM platform_private.ai_autosend_parts p WHERE p.decision_id = p_decision
$$;
CREATE FUNCTION pg_temp.k_attempts(p_decision UUID) RETURNS BIGINT LANGUAGE SQL STABLE AS $$
  SELECT count(*) FROM platform_private.ai_autosend_parts p
  JOIN platform_private.durable_work_attempts a ON a.organization_id = p.organization_id AND a.work_item_id = p.work_item_id
  WHERE p.decision_id = p_decision
$$;

-- 1. Parts wait for the answer; then each goes once, in order, as its own authorization.
SELECT pg_temp.k_inbound('pk-1', '996000009001') AS c1 \gset
SELECT pg_temp.k_lease(:'c1'::JSONB) AS d1 \gset
SELECT pg_temp.k_commit2(:'d1', jsonb_build_object('packageId', :'pk_p1')) AS d1_commit \gset
SELECT pg_temp.k_part_auth(:'d1', 1) AS d1_early \gset
SELECT pg_temp.k_assert(:'d1_early'::JSONB ->> 'authorized' = 'false' AND :'d1_early'::JSONB ->> 'reason' = 'decision_not_sent',
  'no part before the answer: ' || :'d1_early');
UPDATE platform_private.ai_autosend_log SET send_at = clock_timestamp() - INTERVAL '1 second' WHERE id = :'d1';
SELECT pg_temp.k_authorize(:'d1') AS d1_auth \gset
SELECT pg_temp.k_claim((:'d1_auth'::JSONB ->> 'work_item_id')::UUID) AS d1_claim \gset
SELECT pg_temp.k_finish(:'d1_claim'::JSONB, 'pk-answer-1');
SELECT pg_temp.k_record(:'d1');
SELECT pg_temp.k_part_auth(:'d1', 2) AS d1_out_of_order \gset
SELECT pg_temp.k_assert(:'d1_out_of_order'::JSONB ->> 'reason' = 'previous_part', 'order: ' || :'d1_out_of_order');
SELECT pg_temp.k_svc(format('SELECT platform.ai_autosend_parts_v1(%L, %L)', pg_temp.k_id(1), :'d1')) AS d1_list \gset
SELECT pg_temp.k_assert(:'d1_list'::JSONB = '{"parts": [{"index": 1, "kind": "text", "status": "pending"},
  {"index": 2, "kind": "file", "status": "pending"}, {"index": 3, "kind": "file", "status": "pending"},
  {"index": 4, "kind": "link", "status": "pending"}]}'::JSONB, 'queue: ' || :'d1_list');
SELECT pg_temp.k_part_send(:'d1', 1) AS p1 \gset
SELECT pg_temp.k_part_send(:'d1', 2) AS p2 \gset
SELECT pg_temp.k_part_send(:'d1', 3) AS p3 \gset
SELECT pg_temp.k_part_send(:'d1', 4) AS p4 \gset
SELECT pg_temp.k_assert(:'p1'::JSONB -> 'record' ->> 'status' = 'sent' AND :'p1'::JSONB ->> 'text' = 'Отправляю список документов.'
  AND :'p1'::JSONB -> 'file' = 'null'::JSONB AND :'p1'::JSONB ->> 'chat' = '996000009001'
  AND :'p2'::JSONB ->> 'text' = '📎 Китай документы · passport.pdf' AND :'p2'::JSONB -> 'file' ->> 'fileName' = 'passport.pdf'
  AND :'p2'::JSONB -> 'file' -> 'blob' ->> 'id' = pg_temp.k_id(901)::TEXT
  AND :'p3'::JSONB -> 'file' ->> 'mime' = 'image/jpeg'
  AND :'p4'::JSONB ->> 'text' ~ '^Файл: https://portal\.example\.test/f/[A-Za-z0-9_-]{16,}$'
  AND :'p4'::JSONB -> 'file' = 'null'::JSONB
  AND pg_temp.k_parts(:'d1') = '1:sent 2:sent 3:sent 4:sent', 'delivered: ' || :'p1' || :'p2' || :'p4' || pg_temp.k_parts(:'d1'));
SELECT pg_temp.k_assert((SELECT count(*) = 5 AND count(DISTINCT a.request_id) = 5 AND count(*) FILTER (WHERE a.ai_autosend_part_index IS NULL) = 1
    FROM platform.manual_send_authorizations a WHERE a.ai_autosend_decision_id = :'d1')
  AND :'p1'::JSONB -> 'keys' = '["ai_autosend_decision_id", "ai_draft_id", "authorized", "authorized_by_membership_id",
    "business_key_sha256", "communication_conversation_id", "final_text", "final_text_sha256",
    "manual_send_authorization_id", "organization_id", "queue_message_id", "replayed", "requested_by_membership_id",
    "source_message_id", "state", "waha_readiness", "waha_readiness_evidence_kind", "waha_readiness_fresh",
    "waha_readiness_observed_at", "work_item_id", "work_state"]'::JSONB, 'one authorization per part: ' || :'p1');
-- Repeats send nothing again.
SELECT pg_temp.k_part_auth(:'d1', 2) AS d1_repeat \gset
SELECT pg_temp.k_part_record(:'d1', 2, 'sent') AS d1_repeat_record \gset
SELECT pg_temp.k_assert(:'d1_repeat'::JSONB ->> 'authorized' = 'false' AND :'d1_repeat'::JSONB ->> 'reason' = 'already_claimed'
  AND :'d1_repeat_record'::JSONB ->> 'replayed' = 'true' AND pg_temp.k_attempts(:'d1') = 4, 'repeat: ' || :'d1_repeat');

-- 1b. The call passed and the outcome was never recorded (CRM crashed): the next authorization says the work
-- succeeded, CRM records it without a second send and goes on with the rest.
SELECT pg_temp.k_inbound('pk-lost', '996000009091') AS cl0 \gset
SELECT pg_temp.k_answered(:'cl0'::JSONB, :'pk_p1') AS dl \gset
SELECT pg_temp.k_part_auth(:'dl', 1) AS dl_a \gset
SELECT pg_temp.k_claim((:'dl_a'::JSONB ->> 'work_item_id')::UUID) AS dl_claim \gset
SELECT pg_temp.k_finish(:'dl_claim'::JSONB, 'pk-lost-1');
SELECT pg_temp.k_part_auth(:'dl', 1) AS dl_again \gset
SELECT pg_temp.k_assert(:'dl_again'::JSONB ->> 'authorized' = 'true' AND :'dl_again'::JSONB ->> 'replayed' = 'true'
  AND :'dl_again'::JSONB ->> 'work_state' = 'succeeded' AND :'dl_again'::JSONB ->> 'decision_status' = 'authorized'
  AND :'dl_again'::JSONB ->> 'manual_send_authorization_id' = :'dl_a'::JSONB ->> 'manual_send_authorization_id'
  AND pg_temp.k_attempts(:'dl') = 1, 'lost record: ' || :'dl_again');
SELECT pg_temp.k_part_record(:'dl', 1, 'sent') AS dl_record \gset
SELECT pg_temp.k_part_send(:'dl', 2) AS dl_p2 \gset
SELECT pg_temp.k_part_send(:'dl', 3) AS dl_p3 \gset
SELECT pg_temp.k_part_send(:'dl', 4) AS dl_p4 \gset
SELECT pg_temp.k_assert(:'dl_record'::JSONB ->> 'status' = 'sent' AND :'dl_p2'::JSONB -> 'record' ->> 'status' = 'sent'
  AND pg_temp.k_parts(:'dl') = '1:sent 2:sent 3:sent 4:sent' AND pg_temp.k_attempts(:'dl') = 4,
  'rest after a lost record: ' || pg_temp.k_parts(:'dl'));

-- 2. A replayed authorization before the claim returns the same send; a switched-off channel then stops it at the claim.
SELECT pg_temp.k_inbound('pk-2', '996000009002') AS c2 \gset
SELECT pg_temp.k_answered(:'c2'::JSONB, :'pk_p1') AS d2 \gset
SELECT pg_temp.k_part_auth(:'d2', 1) AS d2_a \gset
SELECT pg_temp.k_part_auth(:'d2', 1) AS d2_b \gset
SELECT pg_temp.k_assert(:'d2_b'::JSONB ->> 'replayed' = 'true' AND :'d2_b'::JSONB ->> 'decision_status' = 'authorized'
  AND :'d2_b'::JSONB ->> 'manual_send_authorization_id' = :'d2_a'::JSONB ->> 'manual_send_authorization_id',
  'replay: ' || :'d2_b');
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', FALSE)', pg_temp.k_id(1)));
SELECT pg_temp.k_claim((:'d2_a'::JSONB ->> 'work_item_id')::UUID) AS d2_claim \gset
SELECT pg_temp.k_assert(:'d2_claim'::JSONB ->> 'claimed' = 'false' AND pg_temp.k_attempts(:'d2') = 0
  AND pg_temp.k_parts(:'d2') = '1:skipped:channel_off 2:skipped:channel_off 3:skipped:channel_off 4:skipped:channel_off'
  AND NOT EXISTS (SELECT 1 FROM platform_private.durable_work_items i
    JOIN platform_private.ai_autosend_parts p ON p.work_item_id = i.id WHERE p.decision_id = :'d2' AND i.state = 'queued'),
  'channel off at claim: ' || :'d2_claim' || pg_temp.k_parts(:'d2'));
SELECT pg_temp.k_as('admin', format('SELECT platform.ai_agent_channel_set_v1(%L, ''whatsapp'', TRUE)', pg_temp.k_id(1)));

-- 3. Every other stop: night sending off, the client writes again, a seller answers, the permission is revoked.
SELECT pg_temp.k_inbound('pk-3', '996000009003') AS c3 \gset
SELECT pg_temp.k_answered(:'c3'::JSONB, :'pk_p1') AS d3 \gset
SELECT pg_temp.k_autosend_switch(FALSE);
SELECT pg_temp.k_part_auth(:'d3', 1) AS d3_a \gset
SELECT pg_temp.k_autosend_switch(TRUE);
SELECT pg_temp.k_assert(:'d3_a'::JSONB ->> 'reason' = 'auto_send_off' AND pg_temp.k_parts(:'d3') LIKE '1:skipped:auto_send_off %'
  AND NOT EXISTS (SELECT 1 FROM platform.manual_send_authorizations a WHERE a.ai_autosend_decision_id = :'d3'
    AND a.ai_autosend_part_index IS NOT NULL), 'night sending off: ' || :'d3_a');
SELECT pg_temp.k_inbound('pk-4', '996000009004') AS c4 \gset
SELECT pg_temp.k_answered(:'c4'::JSONB, :'pk_p1') AS d4 \gset
SELECT pg_temp.k_part_send(:'d4', 1) AS d4_first \gset
SELECT pg_temp.k_message('pk-4b', '996000009004', 'И ещё вопрос') AS d4_again \gset
SELECT pg_temp.k_part_auth(:'d4', 2) AS d4_a \gset
SELECT pg_temp.k_assert(:'d4_a'::JSONB ->> 'reason' = 'client_wrote_again'
  AND pg_temp.k_parts(:'d4') = '1:sent 2:skipped:client_wrote_again 3:skipped:client_wrote_again 4:skipped:client_wrote_again',
  'client wrote: ' || :'d4_a' || pg_temp.k_parts(:'d4'));
SELECT pg_temp.k_inbound('pk-5', '996000009005') AS c5 \gset
SELECT pg_temp.k_answered(:'c5'::JSONB, :'pk_p1') AS d5 \gset
SELECT pg_temp.k_message('pk-5-phone', '996000009005', 'Пишу сам с телефона', FALSE, TRUE) AS d5_echo \gset
SELECT pg_temp.k_part_auth(:'d5', 1) AS d5_a \gset
SELECT pg_temp.k_assert(:'d5_a'::JSONB ->> 'reason' = 'staff_active', 'staff replied: ' || :'d5_a');
SELECT pg_temp.k_inbound('pk-6', '996000009006') AS c6 \gset
SELECT pg_temp.k_answered(:'c6'::JSONB, :'pk_p1') AS d6 \gset
SELECT pg_temp.k_allow('admin', :'pk_p1', FALSE) AS pk_off \gset
SELECT pg_temp.k_part_auth(:'d6', 1) AS d6_a \gset
SELECT pg_temp.k_allow('admin', :'pk_p1', TRUE) AS pk_on \gset
SELECT pg_temp.k_assert(:'d6_a'::JSONB ->> 'reason' = 'package_unavailable', 'revoked: ' || :'d6_a');

-- 4. A failed part stops the rest and counts as a send error; an unknown one is never retried.
SELECT pg_temp.k_inbound('pk-7', '996000009007') AS c7 \gset
SELECT pg_temp.k_answered(:'c7'::JSONB, :'pk_p1') AS d7 \gset
SELECT pg_temp.k_part_auth(:'d7', 1) AS d7_a \gset
SELECT pg_temp.k_claim((:'d7_a'::JSONB ->> 'work_item_id')::UUID) AS d7_claim \gset
SELECT pg_temp.k_part_record(:'d7', 1, 'unknown', 'provider_timeout') AS d7_r \gset
SELECT pg_temp.k_part_auth(:'d7', 1) AS d7_retry \gset
SELECT pg_temp.k_part_auth(:'d7', 2) AS d7_next \gset
SELECT pg_temp.k_assert(:'d7_r'::JSONB ->> 'status' = 'unknown' AND :'d7_retry'::JSONB ->> 'authorized' = 'false'
  AND :'d7_next'::JSONB ->> 'authorized' = 'false'
  AND pg_temp.k_parts(:'d7') = '1:unknown:provider_timeout 2:skipped:previous_part 3:skipped:previous_part 4:skipped:previous_part'
  AND pg_temp.k_attempts(:'d7') = 1, 'unknown: ' || :'d7_r' || pg_temp.k_parts(:'d7'));
SELECT pg_temp.k_assert(pg_temp.k_part_record(:'d7', 1, 'sent') ->> 'message' = 'ai_autosend_not_sent', 'no binding, not sent');

-- 5. Cleanup: an authorized part nobody claimed, and parts the app never started, do not go out later.
SELECT pg_temp.k_inbound('pk-8', '996000009008') AS c8 \gset
SELECT pg_temp.k_answered(:'c8'::JSONB, :'pk_p1') AS d8 \gset
SELECT pg_temp.k_part_auth(:'d8', 1) AS d8_a \gset
UPDATE platform_private.ai_autosend_parts SET authorized_at = clock_timestamp() - INTERVAL '3 minutes'
WHERE decision_id = :'d8' AND part_index = 1;
SELECT pg_temp.k_inbound('pk-9', '996000009009') AS c9 \gset
SELECT pg_temp.k_answered(:'c9'::JSONB, :'pk_p1') AS d9 \gset
UPDATE platform_private.ai_autosend_log SET finished_at = clock_timestamp() - INTERVAL '11 minutes' WHERE id = :'d9';
SELECT pg_temp.k_agent('SELECT platform_ai_agent.maintenance_v1()') AS pk_maintenance \gset
SELECT pg_temp.k_assert(NOT (:'pk_maintenance'::JSONB ? 'error')
  AND pg_temp.k_parts(:'d8') = '1:skipped:send_expired 2:skipped:send_expired 3:skipped:send_expired 4:skipped:send_expired'
  AND pg_temp.k_parts(:'d9') = '1:skipped:send_expired 2:skipped:send_expired 3:skipped:send_expired 4:skipped:send_expired'
  AND pg_temp.k_attempts(:'d8') = 0, 'cleanup: ' || :'pk_maintenance' || pg_temp.k_parts(:'d8') || pg_temp.k_parts(:'d9'));

-- 6. The database refuses a part authorization it did not make itself, and any other text.
SELECT pg_temp.k_inbound('pk-10', '996000009010') AS c10 \gset
SELECT pg_temp.k_answered(:'c10'::JSONB, :'pk_p1') AS d10 \gset
CREATE FUNCTION pg_temp.k_forge(p_decision UUID, p_text TEXT, p_guc BOOLEAN) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v platform_private.ai_autosend_log; s platform_private.ai_autosend_settings;
BEGIN
  SELECT * INTO v FROM platform_private.ai_autosend_log WHERE id = p_decision;
  SELECT * INTO s FROM platform_private.ai_autosend_settings WHERE organization_id = v.organization_id;
  IF p_guc THEN PERFORM set_config('evo.ai_autosend_authorize', 'on', TRUE); END IF;
  BEGIN
    INSERT INTO platform.manual_send_authorizations (id, organization_id, conversation_id, source_message_id, final_text,
      final_text_sha256, authorized_by_profile_id, authorized_by_membership_id, reason, request_id, kind,
      ai_autosend_decision_id, ai_autosend_part_index)
    SELECT gen_random_uuid(), v.organization_id, v.conversation_id, v.client_message_id, p_text,
      encode(sha256(convert_to(p_text, 'UTF8')), 'hex'), m.profile_id, m.id, 'ai_autosend', gen_random_uuid(),
      'ai_autosend', v.id, 1
    FROM platform.organization_memberships m WHERE m.id = s.responsible_membership_id;
    RETURN 'inserted';
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN 'refused';
  END;
END
$$;
SELECT pg_temp.k_assert(pg_temp.k_forge(:'d10', 'Отправляю список документов.', FALSE) = 'refused'
  AND pg_temp.k_forge(:'d10', 'Другой текст', TRUE) = 'refused', 'forged part authorization');
SELECT set_config('evo.ai_autosend_authorize', '', TRUE);

-- 7. The morning summary counts the packages and the part errors.
UPDATE platform_private.ai_autosend_log SET interval_end = clock_timestamp() - INTERVAL '1 second'
WHERE organization_id = pg_temp.k_id(1);
SELECT pg_temp.k_agent('SELECT platform_ai_agent.autosend_summary_due_v1()') AS pk_summary \gset
SELECT pg_temp.k_assert((SELECT s.counts ->> 'packages' = '3' AND s.counts ->> 'packageErrors' = '1'
    FROM platform_private.ai_autosend_summaries s WHERE s.organization_id = pg_temp.k_id(1)),
  'summary: ' || :'pk_summary' || (SELECT s.counts::TEXT FROM platform_private.ai_autosend_summaries s
    WHERE s.organization_id = pg_temp.k_id(1)));

-- 7b. Whatever is switched off between the answer and the files stops them; the night ending does too.
CREATE FUNCTION pg_temp.k_part_stops(p_chat TEXT, p_flip TEXT, p_revert TEXT, p_reason TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE v_in JSONB; v_decision UUID; a JSONB;
BEGIN
  v_in := pg_temp.k_inbound('pk-flip-' || p_chat, p_chat);
  v_decision := pg_temp.k_answered(v_in, pg_temp.k_pk());
  EXECUTE replace(p_flip, '{c}', v_in ->> 'c');
  a := pg_temp.k_part_auth(v_decision, 1);
  EXECUTE replace(p_revert, '{c}', v_in ->> 'c');
  PERFORM pg_temp.k_assert(a ->> 'reason' = p_reason, p_reason || ': ' || a || ' ' || pg_temp.k_parts(v_decision));
END
$$;
CREATE TEMP TABLE pk_flip_package AS SELECT :'pk_p1'::TEXT AS id;
CREATE FUNCTION pg_temp.k_pk() RETURNS TEXT LANGUAGE SQL STABLE AS $$ SELECT id FROM pk_flip_package $$;
SELECT pg_temp.k_part_stops('996000009101',
  format('SELECT pg_temp.k_as(''admin'', %L)', format('SELECT platform.ai_agents_power_set_v1(%L, TRUE)', pg_temp.k_id(1))),
  format('SELECT pg_temp.k_as(''admin'', %L)', format('SELECT platform.ai_agents_power_set_v1(%L, FALSE)', pg_temp.k_id(1))),
  'agents_off');
SELECT pg_temp.k_part_stops('996000009102',
  format('INSERT INTO platform_private.ai_autosend_exclusions (conversation_id, organization_id, created_by)
    VALUES (''{c}'', %L, %L)', pg_temp.k_id(1), pg_temp.k_id(301)),
  'DELETE FROM platform_private.ai_autosend_exclusions WHERE conversation_id = ''{c}''', 'excluded');
SELECT pg_temp.k_part_stops('996000009103',
  format('UPDATE platform_private.ai_autosend_settings SET shadow_mode = TRUE WHERE organization_id = %L', pg_temp.k_id(1)),
  format('UPDATE platform_private.ai_autosend_settings SET shadow_mode = FALSE WHERE organization_id = %L', pg_temp.k_id(1)),
  'shadow_mode');
SELECT schedule::TEXT AS pk_schedule FROM platform_private.ai_autosend_settings
  WHERE organization_id = pg_temp.k_id(1) \gset
SELECT pg_temp.k_part_stops('996000009104',
  format('UPDATE platform_private.ai_autosend_settings SET schedule = ''{}'' WHERE organization_id = %L', pg_temp.k_id(1)),
  format('UPDATE platform_private.ai_autosend_settings SET schedule = %L WHERE organization_id = %L', :'pk_schedule',
    pg_temp.k_id(1)), 'outside_interval');
-- The person becomes a client while the files wait: the common inbound route (539) stops them.
SELECT pg_temp.k_part_stops('996000009108',
  'SET LOCAL session_replication_role = replica; UPDATE platform.leads SET lifecycle_state = ''converted''
    WHERE id = (SELECT c.canonical_lead_id FROM platform.communication_conversations c WHERE c.id = ''{c}'');
    SET LOCAL session_replication_role = origin',
  'SELECT 1', 'student_chat');
-- The chat's number turns out to be a parent phone in the anketa of a student in work, while the files wait.
SELECT pg_temp.k_part_stops('996000009109',
  'SET LOCAL session_replication_role = replica; INSERT INTO platform.student_cases (id, organization_id, source_key,
      student_display_name, current_scope_id, current_scope_version, responsible_sales_membership_id, canonical_client_id,
      state) VALUES (pg_temp.k_id(9201), pg_temp.k_id(1), ''pk-parent-case'', ''Студент Выдуманный'', pg_temp.k_id(401), 1,
      pg_temp.k_id(302), gen_random_uuid(), ''pending''); INSERT INTO platform.student_profile_fields (organization_id,
      student_case_id, student_profile_id, field_key, value, review_state, profile_revision) VALUES (pg_temp.k_id(1),
      pg_temp.k_id(9201), pg_temp.k_id(9401), ''father_mobile_phone'', ''000 009 109'', ''needs_review'', 1);
    SET LOCAL session_replication_role = origin',
  'SET LOCAL session_replication_role = replica; DELETE FROM platform.student_profile_fields
      WHERE student_case_id = pg_temp.k_id(9201); DELETE FROM platform.student_cases WHERE id = pg_temp.k_id(9201);
    SET LOCAL session_replication_role = origin', 'student_chat');
-- The package is edited and allowed again before the files go: the old copy does not leave.
SELECT pg_temp.k_inbound('pk-edit', '996000009105') AS ce \gset
SELECT pg_temp.k_answered(:'ce'::JSONB, :'pk_p1') AS de \gset
SELECT k.version AS pk_edit_v FROM platform_private.kb_nodes k WHERE k.id = :'pk_p1' \gset
SELECT pg_temp.k_save(301, jsonb_build_object('id', :'pk_p1', 'expectedVersion', :pk_edit_v, 'title', 'Китай документы',
  'body', 'Новый список документов.', 'files', (SELECT jsonb_agg(jsonb_build_object('id', a.id) ORDER BY a.position)
    FROM platform_private.quick_reply_attachments a WHERE a.node_id = :'pk_p1'))) AS pk_edit \gset
SELECT pg_temp.k_allow('admin', :'pk_p1', TRUE) AS pk_re \gset
SELECT pg_temp.k_part_auth(:'de', 1) AS de_a \gset
SELECT pg_temp.k_assert(pg_temp.k_item(:'pk_p1') ->> 'state' = 'allowed' AND :'de_a'::JSONB ->> 'reason' = 'package_unavailable',
  'edited and allowed again: ' || :'pk_edit' || :'de_a' || pg_temp.k_parts(:'de'));

-- 7c. The CRM answered 503 parts_pending: the agent does not POST again, it goes back to its queue pointer and asks
-- autosend_context_v1 first. That must say «send» while parts can still go, and «none» when there is nothing to resume.
CREATE FUNCTION pg_temp.k_context(p_decision UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.k_agent(format('SELECT platform_ai_agent.autosend_context_v1(%L, ''pk-worker'', 120)', p_decision))
$$;
SELECT pg_temp.k_inbound('pk-resume', '996000009106') AS cr \gset
SELECT pg_temp.k_answered(:'cr'::JSONB, :'pk_p1') AS dr \gset
SELECT pg_temp.k_context(:'dr') AS dr_ctx \gset
SELECT pg_temp.k_assert(:'dr_ctx'::JSONB ->> 'action' = 'send' AND :'dr_ctx'::JSONB ->> 'decisionId' = :'dr'
  AND :'dr_ctx'::JSONB ->> 'organizationId' = pg_temp.k_id(1)::TEXT AND :'dr_ctx'::JSONB ->> 'status' = 'sent'
  AND (:'dr_ctx'::JSONB ->> 'sendAt')::TIMESTAMPTZ < clock_timestamp(), 'resume: ' || :'dr_ctx');
SELECT pg_temp.k_part_send(:'dr', 1) AS dr_p1 \gset
SELECT pg_temp.k_part_send(:'dr', 2) AS dr_p2 \gset
SELECT pg_temp.k_part_send(:'dr', 3) AS dr_p3 \gset
SELECT pg_temp.k_assert(pg_temp.k_context(:'dr') ->> 'action' = 'send', 'one part left: ' || pg_temp.k_parts(:'dr'));
-- Authorized and never claimed is still to be sent; claimed belongs to the request that holds it.
SELECT pg_temp.k_part_auth(:'dr', 4) AS dr_a4 \gset
SELECT pg_temp.k_assert(pg_temp.k_context(:'dr') ->> 'action' = 'send', 'not claimed: ' || pg_temp.k_parts(:'dr'));
SELECT pg_temp.k_claim((:'dr_a4'::JSONB ->> 'work_item_id')::UUID) AS dr_c4 \gset
SELECT pg_temp.k_assert(pg_temp.k_context(:'dr') ->> 'action' = 'none', 'in flight: ' || pg_temp.k_parts(:'dr'));
SELECT pg_temp.k_finish(:'dr_c4'::JSONB, 'pk-resume-4');
SELECT pg_temp.k_part_record(:'dr', 4, 'sent') AS dr_r4 \gset
SELECT pg_temp.k_assert(pg_temp.k_context(:'dr') ->> 'action' = 'none'
  AND pg_temp.k_parts(:'dr') = '1:sent 2:sent 3:sent 4:sent', 'all sent: ' || pg_temp.k_parts(:'dr'));
-- Ten minutes after the answer the parts may not go any more, so there is nothing to resume.
SELECT pg_temp.k_inbound('pk-late', '996000009107') AS cx \gset
SELECT pg_temp.k_answered(:'cx'::JSONB, :'pk_p1') AS dx \gset
UPDATE platform_private.ai_autosend_log SET finished_at = clock_timestamp() - INTERVAL '11 minutes' WHERE id = :'dx';
SELECT pg_temp.k_assert(pg_temp.k_context(:'dx') ->> 'action' = 'none', 'too late: ' || pg_temp.k_parts(:'dx'));

-- 8. Only the app server reaches the delivery functions.
SELECT pg_temp.k_assert(has_function_privilege('service_role', 'platform.ai_autosend_part_authorize_v1(uuid,uuid,integer,text,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_autosend_part_authorize_v1(uuid,uuid,integer,text,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('evo_ai_agent', 'platform.ai_autosend_part_authorize_v1(uuid,uuid,integer,text,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_autosend_part_file_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_autosend_part_record_v1(uuid,uuid,integer,text,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_autosend_parts_v1(uuid,uuid)', 'EXECUTE'), 'grants');

\echo AUTOSEND_PARTS_SUITE_PASSED
ROLLBACK;
