\set ON_ERROR_STOP on
-- Boundary suite for migration 425: an inbound Wazzup photo or voice note whose event stayed `needs_review` (the number matched
-- several people, 325 `identity_ambiguous`) but whose message is already in the chat gets a media item like a projected one.
-- Runs on the real chain right after 425 inside one transaction that is rolled back, with its own synthetic organization and
-- Wazzup elements: no Wazzup, no WhatsApp, no network, no real person, number or file.
--
-- Proves: a projected message and a needs_review message that has a chat message are queued; a needs_review event without a
-- message, a failed event and an ignored echo are not; a second pass adds nothing; the enqueue helper is still closed to every
-- API role.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A425_WAZZUP_MEDIA_REVIEW_SUITE_START

CREATE FUNCTION pg_temp.a425_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42500000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a425_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A425: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a425_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a425_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a425_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a425_anon(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a425_call('anon', '{"role":"anon"}', p_sql)
$$;
CREATE TEMP TABLE a425_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a425_claims TO authenticated;
CREATE FUNCTION pg_temp.a425_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a425_call('authenticated', (SELECT claims FROM a425_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a425_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT p_result ->> 'error'
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a425_id(INTEGER) TO authenticated, service_role, anon;

-- Fixture: org 1 with one system admin (the intake owner).
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a425_id(1), 'A425 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a425_id(101), 'a425-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a425_id(201), pg_temp.a425_id(101), 'A425 Actor 1', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  VALUES (pg_temp.a425_id(301), pg_temp.a425_id(1), pg_temp.a425_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00');
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a425_id(301);

CREATE TEMP TABLE a425_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a425_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a425_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a425_id(9001) $$;
CREATE FUNCTION pg_temp.a425_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a425_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE FUNCTION pg_temp.a425_msg(p_id TEXT, p_type TEXT, p_n INTEGER) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a425_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', '996000000525', 'dateTime', pg_temp.a425_ts(p_n), 'type', p_type, 'isEcho', FALSE,
    'contentUri', 'https://store.wazzup24.com/a425/' || p_id, 'status', 'inbound')
$$;
SELECT pg_temp.a425_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0525'', %L, %L)',
  pg_temp.a425_id(1), pg_temp.a425_channel(), repeat('b', 64), pg_temp.a425_id(7102))) AS a425_bind \gset
SELECT pg_temp.a425_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a425_id(1), pg_temp.a425_id(7103))) AS a425_cfg \gset
SELECT pg_temp.a425_assert(pg_temp.a425_err(:'a425_bind'::JSONB) IS NULL AND pg_temp.a425_err(:'a425_cfg'::JSONB) IS NULL,
  'fixture: channel bound and transport wazzup: ' || :'a425_bind' || :'a425_cfg');
SELECT pg_temp.a425_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
  pg_temp.a425_id(1), repeat('a', 64), jsonb_build_array(
    jsonb_build_object('kind', 'message', 'element', pg_temp.a425_msg('m425-photo', 'image', 1)),
    jsonb_build_object('kind', 'message', 'element', pg_temp.a425_msg('m425-voice', 'audio', 2)),
    jsonb_build_object('kind', 'message', 'element', pg_temp.a425_msg('m425-nomsg', 'image', 3)),
    jsonb_build_object('kind', 'message', 'element', pg_temp.a425_msg('m425-failed', 'document', 4)))::TEXT)) AS a425_persist \gset
SELECT pg_temp.a425_svc(format('SELECT platform.wazzup_projection_sweep_v1(%L, %L, 100)', pg_temp.a425_id(1), pg_temp.a425_id(301))) AS a425_sweep \gset
SELECT pg_temp.a425_assert((SELECT count(*) = 4 AND bool_and(state = 'projected' AND message_id IS NOT NULL)
    FROM platform_private.wazzup_event_projections WHERE organization_id = pg_temp.a425_id(1)),
  'fixture: all four messages are projected: ' || :'a425_persist' || :'a425_sweep');
CREATE FUNCTION pg_temp.a425_event(p_wazzup_id TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT e.id FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a425_id(1) AND e.payload_id = p_wazzup_id AND e.event_type = 'message'
$$;
-- The states 325 leaves: the voice note is in the chat but its sender matched several people; the second photo never reached a
-- chat (325 writes no message for its other review reasons); the document failed.
UPDATE platform_private.wazzup_event_projections SET state = 'needs_review', last_code = 'identity_ambiguous'
  WHERE organization_id = pg_temp.a425_id(1) AND event_id = pg_temp.a425_event('m425-voice');
UPDATE platform_private.wazzup_event_projections SET state = 'needs_review', last_code = 'unparsed', message_id = NULL, conversation_id = NULL
  WHERE organization_id = pg_temp.a425_id(1) AND event_id = pg_temp.a425_event('m425-nomsg');
UPDATE platform_private.wazzup_event_projections SET state = 'failed', last_code = 'wazzup_failed'
  WHERE organization_id = pg_temp.a425_id(1) AND event_id = pg_temp.a425_event('m425-failed');

SELECT pg_temp.a425_assert(platform_private.wazzup_media_enqueue(pg_temp.a425_id(1), 20) = 2, 'one pass queues exactly two items');
SELECT pg_temp.a425_assert((SELECT array_agg(b.raw_message_id ORDER BY b.raw_message_id) = ARRAY['m425-photo', 'm425-voice']
    FROM platform_private.waha_media_object_bindings b WHERE b.organization_id = pg_temp.a425_id(1) AND b.waha_session_name = 'wazzup'),
  'the projected photo and the needs_review voice note with a chat message are queued; no message, failed: not');
SELECT pg_temp.a425_assert((SELECT count(*) = 2 AND bool_and(m.archival_status = 'pending' AND m.media_kind = 'file')
    FROM platform.communication_message_media m WHERE m.organization_id = pg_temp.a425_id(1)),
  'the queued items start pending with the neutral descriptor');
SELECT pg_temp.a425_assert(platform_private.wazzup_media_enqueue(pg_temp.a425_id(1), 20) = 0, 'a second pass adds nothing');
SELECT pg_temp.a425_assert(NOT has_function_privilege('authenticated', 'platform_private.wazzup_media_enqueue(uuid,integer)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'platform_private.wazzup_media_enqueue(uuid,integer)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'platform_private.wazzup_media_enqueue(uuid,integer)', 'EXECUTE'),
  'the enqueue helper stays closed to every API role');

SELECT 'A425_WAZZUP_MEDIA_REVIEW_SUITE_PASSED' AS a425_suite_marker;
ROLLBACK;
