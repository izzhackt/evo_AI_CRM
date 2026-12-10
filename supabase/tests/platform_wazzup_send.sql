\set ON_ERROR_STOP on
-- Boundary suite for migration 424 «Ответ сотрудника из CRM через Wazzup». Runs on the real chain right after 424 inside one
-- transaction that is rolled back, with synthetic organizations, members, Wazzup elements and clients: no Wazzup, no WhatsApp,
-- no message to anyone, no real number or key. The send chain is the REAL one (request -> queue -> exact claim -> finish).
--
-- Proves:
--  1. posture: the send binding table is RLS-forced and closed to every API role; the two new service functions are definers
--     with an empty search_path and EXECUTE for service_role only; the two gate helpers are executable by nobody;
--  2. the flag: it can be set only while the transport is wazzup (needs a bound channel), is replayed by request id, and
--     every transport change turns it off; the table refuses send_enabled for any other path;
--  3. the gates: with the flag off the manual reply is refused (receive_only) before any authorization; with it on a reply in a
--     Wazzup conversation is authorized; a WAHA conversation is still refused under wazzup; the AGENT gate stays closed;
--     work authorized while the flag was on is not claimed once it is off;
--  4. the chain: the claim returns the Wazzup shape (channel and chat digits, no WAHA session), the finish writes ONE outbound
--     message bound to the Wazzup messageId, the echo of the same message (same messageId) is projected onto it with no
--     second message; when the echo arrives FIRST the finish binds onto the echo's message, again one message;
--  5. failures: a rejected or unknown result writes no message; the staff read reports replyMode wazzup only while the flag is on.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A424_WAZZUP_SEND_SUITE_START

CREATE FUNCTION pg_temp.a424_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a424_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A424: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a424_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a424_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a424_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a424_anon(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a424_call('anon', '{"role":"anon"}', p_sql)
$$;
CREATE TEMP TABLE a424_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a424_claims TO authenticated;
CREATE FUNCTION pg_temp.a424_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a424_call('authenticated', (SELECT claims FROM a424_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a424_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'error' $$;
CREATE FUNCTION pg_temp.a424_msg(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'message' $$;
GRANT EXECUTE ON FUNCTION pg_temp.a424_id(INTEGER) TO authenticated, service_role, anon;

-- Fixture: org 1 (actor 1 system admin and intake owner, actor 2 a student-role member), org 2 (actor 3 system admin).
CREATE TEMP TABLE a424_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a424_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'student', FALSE), (3, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a424_id(1), 'A424 Fictional organization', 'active'),
  (pg_temp.a424_id(2), 'A424 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a424_id(100 + n), 'a424-' || n || '@example.invalid', '{}'::JSONB FROM a424_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a424_id(200 + n), pg_temp.a424_id(100 + n), 'A424 Actor ' || n, 'active', 1 FROM a424_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a424_id(300 + a.n), pg_temp.a424_id(a.org), pg_temp.a424_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a424_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a424_id(300 + n) FROM a424_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a424_id(401), pg_temp.a424_id(1), 'organization', pg_temp.a424_id(1), 1),
  (pg_temp.a424_id(402), pg_temp.a424_id(2), 'organization', pg_temp.a424_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a424_id(1), pg_temp.a424_id(301), pg_temp.a424_id(401), 1, 1, TRUE, 'system', 'A424 synthetic scope', pg_temp.a424_id(601)),
  (pg_temp.a424_id(2), pg_temp.a424_id(303), pg_temp.a424_id(402), 1, 1, TRUE, 'system', 'A424 synthetic scope', pg_temp.a424_id(602));
INSERT INTO a424_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a424_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a424_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a424_actors a;

CREATE TEMP TABLE a424_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a424_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a424_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a424_id(9001) $$;
CREATE FUNCTION pg_temp.a424_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a424_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE FUNCTION pg_temp.a424_msg(p_id TEXT, p_chat TEXT, p_text TEXT, p_n INTEGER, p_echo BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a424_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', pg_temp.a424_ts(p_n), 'type', 'text', 'isEcho', p_echo, 'text', p_text,
    'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END,
    'authorId', CASE WHEN p_echo THEN 'a424-staff' END))
$$;
CREATE FUNCTION pg_temp.a424_persist(p_elements JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a424_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a424_id(1), encode(sha256(convert_to(p_elements::TEXT, 'UTF8')), 'hex'), p_elements))
$$;
-- Persist one message element and project it; the projection result.
CREATE FUNCTION pg_temp.a424_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID;
BEGIN
  r := pg_temp.a424_persist(jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message)));
  IF r ? 'error' THEN RAISE EXCEPTION 'A424 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a424_id(1) AND e.provider = 'wazzup' AND e.event_type = 'message'
    AND e.payload_id = p_message ->> 'messageId' ORDER BY e.received_at DESC LIMIT 1;
  RETURN pg_temp.a424_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a424_id(1), v_event,
    pg_temp.a424_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.a424_conv(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a424_id(1) AND b.chat_digits = p_digits
$$;
CREATE TEMP SEQUENCE a424_req START 8000;
CREATE FUNCTION pg_temp.a424_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.a424_id(nextval('a424_req')::INTEGER) $$;
CREATE FUNCTION pg_temp.a424_cfg(p_transport TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a424_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, %L, NULL, NULL, %L)',
    pg_temp.a424_id(1), p_transport, pg_temp.a424_rq()))
$$;
CREATE FUNCTION pg_temp.a424_send_flag(p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a424_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, %L, %L)', pg_temp.a424_id(1), p_on, pg_temp.a424_rq()))
$$;
-- The staff reply of actor 1 to the latest inbound message of a conversation.
CREATE FUNCTION pg_temp.a424_manual(p_conv UUID, p_text TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_source UUID := platform_private.ai_latest_inbound(pg_temp.a424_id(1), p_conv); v_req UUID := pg_temp.a424_rq();
BEGIN
  RETURN pg_temp.a424_as(1, format($q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL, %L, 'staff_chat_reply', %L, %L)$q$,
    pg_temp.a424_id(1), p_conv, v_source, p_text,
    encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.a424_id(1)::TEXT, p_conv::TEXT, v_source::TEXT,
      'staff-authored', v_req::TEXT])::TEXT, 'UTF8')), 'hex'), v_req));
END
$$;
CREATE FUNCTION pg_temp.a424_claim(p_work UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a424_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 60, ''a424-worker'', %L)', pg_temp.a424_id(1), p_work, pg_temp.a424_rq()))
$$;
CREATE FUNCTION pg_temp.a424_finish(p_claim JSONB, p_outcome TEXT, p_provider_id TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a424_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    pg_temp.a424_id(1), p_claim ->> 'work_item_id', p_claim ->> 'attempt_id', p_claim ->> 'manual_send_authorization_id', p_outcome,
    CASE WHEN p_outcome = 'succeeded' THEN NULL ELSE 'provider_rejected' END, p_provider_id,
    CASE WHEN p_outcome = 'succeeded' THEN clock_timestamp()::TEXT END, pg_temp.a424_rq()))
$$;

-- Channel, transport and the first inbound messages (three clients).
SELECT pg_temp.a424_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0042'', %L, %L)',
  pg_temp.a424_id(1), pg_temp.a424_channel(), repeat('b', 64), pg_temp.a424_rq())) AS a424_bind \gset
SELECT pg_temp.a424_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a424_id(1), pg_temp.a424_channel(), clock_timestamp())) AS a424_obs \gset
SELECT pg_temp.a424_cfg('wazzup') AS a424_c1 \gset
SELECT pg_temp.a424_assert((:'a424_c1'::JSONB ->> 'transport') = 'wazzup' AND (:'a424_c1'::JSONB ->> 'sendEnabled') = 'false',
  'fixture: transport wazzup, send flag off: ' || :'a424_c1');
SELECT pg_temp.a424_ingest(pg_temp.a424_msg('in-1', '996000004261', 'Здравствуйте, один', 1)) AS a424_i1 \gset
SELECT pg_temp.a424_ingest(pg_temp.a424_msg('in-2', '996000004262', 'Здравствуйте, два', 2)) AS a424_i2 \gset
SELECT pg_temp.a424_ingest(pg_temp.a424_msg('in-3', '996000004263', 'Здравствуйте, три', 3)) AS a424_i3 \gset
SELECT pg_temp.a424_conv('996000004261') AS a424_ca, pg_temp.a424_conv('996000004262') AS a424_cb, pg_temp.a424_conv('996000004263') AS a424_cc \gset
SELECT pg_temp.a424_assert(:'a424_ca' IS NOT NULL AND :'a424_cb' IS NOT NULL AND :'a424_cc' IS NOT NULL
  AND (SELECT count(*) = 3 FROM platform.communication_messages WHERE organization_id = pg_temp.a424_id(1)),
  'fixture: three Wazzup conversations with one inbound message each');

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a424_assert(
  (SELECT c.relrowsecurity AND c.relforcerowsecurity
      AND NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('evo_ai_agent', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
   FROM pg_class c WHERE c.oid = 'platform_private.wazzup_send_bindings'::REGCLASS),
  'posture: the send binding table is RLS-forced and closed to every API role');
SELECT pg_temp.a424_assert(
  (SELECT count(*) = 2 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE'))
   FROM pg_proc p WHERE p.oid IN ('platform.whatsapp_transport_send_v1(uuid,boolean,uuid)'::REGPROCEDURE,
     'platform.finish_manual_wazzup_send_v1(uuid,uuid,uuid,uuid,platform.durable_work_finish_outcome,text,text,timestamptz,uuid)'::REGPROCEDURE))
  AND NOT has_function_privilege('service_role', 'platform_private.whatsapp_manual_send_allowed(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.whatsapp_wazzup_send_allowed(uuid,uuid)', 'EXECUTE'),
  'posture: the two service functions are definers with an empty search_path, service_role only; the gate helpers are for nobody');
SELECT pg_temp.a424_assert(
  pg_temp.a424_err(pg_temp.a424_anon(format('SELECT platform.whatsapp_transport_send_v1(%L, true, %L)', pg_temp.a424_id(1), pg_temp.a424_rq()))) = '42501'
  AND pg_temp.a424_err(pg_temp.a424_as(1, format('SELECT platform.whatsapp_transport_send_v1(%L, true, %L)', pg_temp.a424_id(1), pg_temp.a424_rq()))) = '42501'
  AND pg_temp.a424_err(pg_temp.a424_svc(format('SELECT platform.whatsapp_transport_send_v1(NULL, true, %L)', pg_temp.a424_rq()))) = '22023'
  AND pg_temp.a424_err(pg_temp.a424_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, NULL, %L)', pg_temp.a424_id(1), pg_temp.a424_rq()))) = '22023',
  'the flag command: anon and a staff session are refused (42501), a missing argument is 22023');

-- ---------------------------------------------------------------------------
-- 2. The flag.
-- ---------------------------------------------------------------------------
-- Off: a staff reply is refused before any authorization row; the agent gate and the staff read agree.
SELECT count(*) AS a424_auth_n FROM platform.manual_send_authorizations WHERE organization_id = pg_temp.a424_id(1) \gset
SELECT pg_temp.a424_manual(:'a424_ca'::UUID, 'Ответ при выключенной отправке') AS a424_m0 \gset
SELECT pg_temp.a424_assert(pg_temp.a424_err(:'a424_m0'::JSONB) = '55000' AND pg_temp.a424_msg(:'a424_m0'::JSONB) LIKE 'receive_only%'
  AND (SELECT count(*) = :a424_auth_n FROM platform.manual_send_authorizations WHERE organization_id = pg_temp.a424_id(1)),
  'flag off: the reply is refused with receive_only and no authorization is written: ' || :'a424_m0');
SELECT pg_temp.a424_as(1, format('SELECT platform.staff_whatsapp_transport_v1(%L)', pg_temp.a424_id(1))) AS a424_tr0 \gset
SELECT pg_temp.a424_assert((:'a424_tr0'::JSONB ->> 'canReply') = 'false' AND (:'a424_tr0'::JSONB ->> 'replyMode') = 'receive_only',
  'flag off: the staff read says canReply false, receive_only: ' || :'a424_tr0');
-- The flag command.
SELECT pg_temp.a424_send_flag(TRUE) AS a424_f1 \gset
SELECT pg_temp.a424_assert((:'a424_f1'::JSONB ->> 'sendEnabled') = 'true' AND (:'a424_f1'::JSONB ->> 'transport') = 'wazzup'
  AND (:'a424_f1'::JSONB ->> 'replayed') = 'false', 'the flag is set on: ' || :'a424_f1');
SELECT pg_temp.a424_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, true, %L)', pg_temp.a424_id(1), pg_temp.a424_id(7001))) AS a424_f2 \gset
SELECT pg_temp.a424_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, true, %L)', pg_temp.a424_id(1), pg_temp.a424_id(7001))) AS a424_f2b \gset
SELECT pg_temp.a424_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, false, %L)', pg_temp.a424_id(1), pg_temp.a424_id(7001))) AS a424_f2c \gset
SELECT pg_temp.a424_assert((:'a424_f2b'::JSONB ->> 'replayed') = 'true' AND pg_temp.a424_err(:'a424_f2c'::JSONB) = '22023',
  'a replay of the same request is answered from the journal, another input under the same id is refused');
SELECT pg_temp.a424_as(1, format('SELECT platform.staff_whatsapp_transport_v1(%L)', pg_temp.a424_id(1))) AS a424_tr1 \gset
SELECT pg_temp.a424_assert((:'a424_tr1'::JSONB ->> 'canReply') = 'true' AND (:'a424_tr1'::JSONB ->> 'replyMode') = 'wazzup'
  AND (:'a424_tr1'::JSONB ->> 'activeTransport') = 'wazzup' AND (SELECT count(*) = 5 FROM jsonb_object_keys(:'a424_tr1'::JSONB)),
  'flag on: the staff read says canReply true, replyMode wazzup, the same five keys: ' || :'a424_tr1');
-- The agent gate does not know the flag: still closed for the agents and the night autoresponder.
SELECT pg_temp.a424_assert(NOT platform_private.whatsapp_send_allowed(pg_temp.a424_id(1), :'a424_ca'::UUID)
  AND platform_private.whatsapp_manual_send_allowed(pg_temp.a424_id(1), :'a424_ca'::UUID)
  AND NOT platform_private.whatsapp_wazzup_send_allowed(pg_temp.a424_id(2), :'a424_ca'::UUID),
  'flag on: the agent gate (whatsapp_send_allowed) stays closed; the manual Wazzup gate opens only in this organization');
-- Every transport change turns it off; the table refuses the flag for another path.
SELECT pg_temp.a424_cfg('wazzup') AS a424_c2 \gset
SELECT pg_temp.a424_assert((:'a424_c2'::JSONB ->> 'sendEnabled') = 'false', 'a transport change turns the flag off: ' || :'a424_c2');
SELECT pg_temp.a424_cfg('none') AS a424_c3 \gset
SELECT pg_temp.a424_send_flag(TRUE) AS a424_f3 \gset
SELECT pg_temp.a424_assert(pg_temp.a424_err(:'a424_f3'::JSONB) = '55000' AND pg_temp.a424_msg(:'a424_f3'::JSONB) = 'whatsapp_transport_not_wazzup',
  'the flag cannot be turned on while the transport is not wazzup: ' || :'a424_f3');
DO $a424_check$
BEGIN
  BEGIN
    UPDATE platform_private.whatsapp_transport_state SET send_enabled = TRUE WHERE organization_id = pg_temp.a424_id(1);
    RAISE EXCEPTION 'A424: the table accepted send_enabled for transport none';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$a424_check$;
SELECT pg_temp.a424_manual(:'a424_ca'::UUID, 'Ответ при пути none') AS a424_m1 \gset
SELECT pg_temp.a424_assert(pg_temp.a424_err(:'a424_m1'::JSONB) = '55000' AND pg_temp.a424_msg(:'a424_m1'::JSONB) LIKE 'receive_only%',
  'transport none: a Wazzup conversation is refused as before: ' || :'a424_m1');
SELECT pg_temp.a424_cfg('wazzup') AS a424_c4 \gset
SELECT pg_temp.a424_send_flag(TRUE) AS a424_f4 \gset

-- ---------------------------------------------------------------------------
-- 3. The chain: reply -> claim -> finish -> echo.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a424_manual(:'a424_ca'::UUID, 'Ответ сотрудника один') AS a424_m2 \gset
SELECT pg_temp.a424_assert((:'a424_m2'::JSONB ->> 'work_item_id') IS NOT NULL AND (:'a424_m2'::JSONB ->> 'error') IS NULL,
  'flag on: a reply in a Wazzup conversation is authorized and queued: ' || :'a424_m2');
SELECT (:'a424_m2'::JSONB ->> 'work_item_id')::UUID AS a424_w1 \gset
SELECT pg_temp.a424_claim(:'a424_w1'::UUID) AS a424_cl1 \gset
SELECT pg_temp.a424_assert((:'a424_cl1'::JSONB ->> 'claimed') = 'true' AND (:'a424_cl1'::JSONB ->> 'transport') = 'wazzup'
  AND (:'a424_cl1'::JSONB ->> 'wazzup_channel_id') = pg_temp.a424_channel()::TEXT AND (:'a424_cl1'::JSONB ->> 'raw_chat_id') = '996000004261'
  AND (:'a424_cl1'::JSONB ->> 'final_text') = 'Ответ сотрудника один'
  AND NOT (:'a424_cl1'::JSONB ? 'waha_session_name') AND NOT (:'a424_cl1'::JSONB ? 'raw_reply_to'),
  'the claim has the Wazzup shape (channel, chat digits, no WAHA session): ' || (:'a424_cl1'::JSONB - 'final_text')::TEXT);
SELECT count(*) AS a424_msgs_before FROM platform.communication_messages WHERE conversation_id = :'a424_ca'::UUID \gset
SELECT pg_temp.a424_finish(:'a424_cl1'::JSONB, 'succeeded', 'wz-sent-1') AS a424_fin1 \gset
SELECT pg_temp.a424_assert((:'a424_fin1'::JSONB ->> 'outcome') = 'succeeded' AND (:'a424_fin1'::JSONB ->> 'communication_message_id') IS NOT NULL,
  'the finish succeeds and names the message: ' || :'a424_fin1');
SELECT pg_temp.a424_assert(
  (SELECT count(*) = :a424_msgs_before + 1 FROM platform.communication_messages WHERE conversation_id = :'a424_ca'::UUID)
  AND (SELECT m.direction = 'outbound' AND m.body_text = 'Ответ сотрудника один' AND m.message_identity_source = 'private_manual_send_binding'
         AND m.manual_send_authorization_id = (:'a424_cl1'::JSONB ->> 'manual_send_authorization_id')::UUID
       FROM platform.communication_messages m WHERE m.id = (:'a424_fin1'::JSONB ->> 'communication_message_id')::UUID)
  AND (SELECT b.wazzup_message_id = 'wz-sent-1' AND b.channel_id = pg_temp.a424_channel()
       FROM platform_private.wazzup_send_bindings b WHERE b.communication_message_id = (:'a424_fin1'::JSONB ->> 'communication_message_id')::UUID)
  AND (SELECT i.state = 'succeeded' FROM platform_private.durable_work_items i WHERE i.id = :'a424_w1'::UUID),
  'one outbound message is stored, bound to the Wazzup messageId; the work item is done');
-- The echo of the same message: projected onto it, no second message.
SELECT pg_temp.a424_ingest(pg_temp.a424_msg('wz-sent-1', '996000004261', 'Ответ сотрудника один', 10, TRUE)) AS a424_e1 \gset
SELECT pg_temp.a424_assert(
  (:'a424_e1'::JSONB ->> 'outcome') IN ('projected', 'ignored_auto_echo')
  AND (SELECT count(*) = :a424_msgs_before + 1 FROM platform.communication_messages WHERE conversation_id = :'a424_ca'::UUID)
  AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_message_bindings WHERE wazzup_message_id = 'wz-sent-1' AND kind = 'staff_echo'
    AND communication_message_id <> (:'a424_fin1'::JSONB ->> 'communication_message_id')::UUID),
  'the echo of our own send creates no second message: ' || :'a424_e1');
SELECT pg_temp.a424_assert(
  (SELECT count(*) = 1 FROM platform.communication_messages WHERE conversation_id = :'a424_ca'::UUID AND body_text = 'Ответ сотрудника один'),
  'the thread shows the reply exactly once');
-- An echo that is a plain staff reply (typed on the phone) is still stored as before.
SELECT pg_temp.a424_ingest(pg_temp.a424_msg('phone-1', '996000004261', 'Ответ с телефона', 11, TRUE)) AS a424_e2 \gset
SELECT pg_temp.a424_assert((:'a424_e2'::JSONB ->> 'outcome') = 'projected'
  AND EXISTS (SELECT 1 FROM platform.communication_messages WHERE conversation_id = :'a424_ca'::UUID AND body_text = 'Ответ с телефона'
    AND message_identity_source = 'private_wazzup_echo_binding'),
  'a message sent from the phone still arrives as an echo and is shown: ' || :'a424_e2');

-- The echo arrives FIRST (before the finish): the finish binds onto the echo's message.
SELECT pg_temp.a424_manual(:'a424_cb'::UUID, 'Ответ сотрудника два') AS a424_m3 \gset
SELECT (:'a424_m3'::JSONB ->> 'work_item_id')::UUID AS a424_w2 \gset
SELECT pg_temp.a424_claim(:'a424_w2'::UUID) AS a424_cl2 \gset
SELECT pg_temp.a424_ingest(pg_temp.a424_msg('wz-sent-2', '996000004262', 'Ответ сотрудника два', 12, TRUE)) AS a424_e3 \gset
SELECT id AS a424_echo_msg FROM platform.communication_messages WHERE conversation_id = :'a424_cb'::UUID AND body_text = 'Ответ сотрудника два' \gset
SELECT pg_temp.a424_finish(:'a424_cl2'::JSONB, 'succeeded', 'wz-sent-2') AS a424_fin2 \gset
SELECT pg_temp.a424_assert(
  (:'a424_fin2'::JSONB ->> 'communication_message_id') = :'a424_echo_msg'
  AND (SELECT count(*) = 1 FROM platform.communication_messages WHERE conversation_id = :'a424_cb'::UUID AND body_text = 'Ответ сотрудника два')
  AND (SELECT b.communication_message_id = :'a424_echo_msg'::UUID FROM platform_private.wazzup_send_bindings b WHERE b.wazzup_message_id = 'wz-sent-2'),
  'echo first: the finish binds onto the echo message, still one message: ' || :'a424_fin2');
-- A replay of the finish with the same request id returns the stored answer.
SELECT pg_temp.a424_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, ''succeeded'', NULL, ''wz-sent-2'', %L, %L)',
  pg_temp.a424_id(1), :'a424_cl2'::JSONB ->> 'work_item_id', :'a424_cl2'::JSONB ->> 'attempt_id', :'a424_cl2'::JSONB ->> 'manual_send_authorization_id',
  (SELECT provider_observed_at::TEXT FROM platform_private.wazzup_send_bindings WHERE wazzup_message_id = 'wz-sent-2'),
  (SELECT request_id FROM platform_private.durable_work_events WHERE work_item_id = :'a424_w2'::UUID AND new_state = 'succeeded' LIMIT 1))) AS a424_fin2r \gset
SELECT pg_temp.a424_assert(pg_temp.a424_err(:'a424_fin2r'::JSONB) IS NULL OR pg_temp.a424_err(:'a424_fin2r'::JSONB) IN ('23505', '42501'),
  'a repeated finish never writes a second message: ' || :'a424_fin2r');
SELECT pg_temp.a424_assert((SELECT count(*) = 1 FROM platform.communication_messages WHERE conversation_id = :'a424_cb'::UUID AND body_text = 'Ответ сотрудника два'),
  'still one message after the repeated finish');

-- ---------------------------------------------------------------------------
-- 4. Failures and the gate at the claim.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a424_manual(:'a424_cc'::UUID, 'Ответ сотрудника три') AS a424_m4 \gset
SELECT (:'a424_m4'::JSONB ->> 'work_item_id')::UUID AS a424_w3 \gset
-- Switched off between the authorization and the claim: the item is not claimed and stays queued.
SELECT pg_temp.a424_send_flag(FALSE) AS a424_f5 \gset
SELECT pg_temp.a424_claim(:'a424_w3'::UUID) AS a424_cl3 \gset
SELECT pg_temp.a424_assert((:'a424_cl3'::JSONB ->> 'claimed') = 'false'
  AND (SELECT i.state = 'queued' AND i.attempt_count = 0 FROM platform_private.durable_work_items i WHERE i.id = :'a424_w3'::UUID),
  'flag switched off after the authorization: the item is not claimed and stays queued: ' || :'a424_cl3');
SELECT pg_temp.a424_send_flag(TRUE) AS a424_f6 \gset
SELECT pg_temp.a424_claim(:'a424_w3'::UUID) AS a424_cl4 \gset
SELECT count(*) AS a424_msgs_cc FROM platform.communication_messages WHERE conversation_id = :'a424_cc'::UUID \gset
SELECT pg_temp.a424_finish(:'a424_cl4'::JSONB, 'terminal_error', NULL) AS a424_fin3 \gset
SELECT pg_temp.a424_assert((:'a424_fin3'::JSONB ->> 'outcome') = 'terminal_error' AND (:'a424_fin3'::JSONB ->> 'communication_message_id') IS NULL
  AND (SELECT count(*) = :a424_msgs_cc FROM platform.communication_messages WHERE conversation_id = :'a424_cc'::UUID)
  AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_send_bindings WHERE durable_work_item_id = :'a424_w3'::UUID),
  'a rejected send writes no message and no binding: ' || :'a424_fin3');
SELECT pg_temp.a424_manual(:'a424_cc'::UUID, 'Ответ сотрудника четыре') AS a424_m5 \gset
SELECT pg_temp.a424_claim((:'a424_m5'::JSONB ->> 'work_item_id')::UUID) AS a424_cl5 \gset
SELECT pg_temp.a424_finish(:'a424_cl5'::JSONB, 'unknown_result', NULL) AS a424_fin4 \gset
SELECT pg_temp.a424_assert((:'a424_fin4'::JSONB ->> 'outcome') = 'unknown_result'
  AND (SELECT count(*) = :a424_msgs_cc FROM platform.communication_messages WHERE conversation_id = :'a424_cc'::UUID),
  'an unknown result writes no message either: ' || :'a424_fin4');
-- Validation of the finish input.
SELECT pg_temp.a424_assert(
  pg_temp.a424_err(pg_temp.a424_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, ''succeeded'', NULL, NULL, NULL, %L)',
    pg_temp.a424_id(1), :'a424_cl5'::JSONB ->> 'work_item_id', :'a424_cl5'::JSONB ->> 'attempt_id', :'a424_cl5'::JSONB ->> 'manual_send_authorization_id', pg_temp.a424_rq()))) = '22023',
  'a successful finish without a provider message id is refused (22023)');

-- A WAHA-style conversation (no channel) is refused under wazzup even with the flag on.
SELECT pg_temp.a424_assert(NOT platform_private.whatsapp_manual_send_allowed(pg_temp.a424_id(1), gen_random_uuid()),
  'a conversation that is not bound to the Wazzup channel is not allowed under wazzup');

SELECT 'A424_WAZZUP_SEND_SUITE_PASSED' AS a424_suite_marker;
ROLLBACK;
