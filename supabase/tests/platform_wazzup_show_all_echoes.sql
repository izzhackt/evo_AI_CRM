\set ON_ERROR_STOP on
-- Boundary suite for migration 429: every outgoing message of the sales number is shown in the CRM chat. Runs on the real
-- chain right after 429 inside one transaction that is rolled back, on the organization `platform_wazzup_show_all_echoes_pre429.sql`
-- seeded before it. No Wazzup, no WhatsApp, no network, no real person, number or file.
--
-- Proves: the replies 325 hid (sales phone, amoCRM with a file) are now outgoing messages of the chat, in message order, and the
-- chat is no longer waiting for an answer; the hidden reply into a chat without a conversation waits as `deferred` (no
-- conversation is created by our own reply); nothing is left `ignored_auto_echo`; the file of the amoCRM reply is queued for
-- download; a new untagged reply projects directly; the helper keeps its posture and stays closed to every API role.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A429_WAZZUP_SHOW_ALL_ECHOES_SUITE_START

CREATE FUNCTION pg_temp.a429_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a429_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A429: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a429_svc(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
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
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a429_id(INTEGER) TO service_role;
CREATE FUNCTION pg_temp.a429_state(p_wazzup_id TEXT) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT p.state FROM platform_private.wazzup_event_projections p
  JOIN platform_private.provider_webhook_events e ON e.organization_id = p.organization_id AND e.id = p.event_id
  WHERE p.organization_id = pg_temp.a429_id(1) AND e.payload_id = p_wazzup_id AND e.event_type = 'message'
$$;

SELECT pg_temp.a429_assert((SELECT count(*) FROM platform_private.wazzup_event_projections
    WHERE organization_id = pg_temp.a429_id(1)) = 5, 'the pre-429 seed is present');

-- 1) The hidden replies are projected; the one into a chat without a conversation waits; none stays hidden.
SELECT pg_temp.a429_assert(pg_temp.a429_state('m429-phone') = 'projected' AND pg_temp.a429_state('m429-amo-file') = 'projected'
    AND pg_temp.a429_state('m429-nochat') = 'deferred'
    AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_event_projections
      WHERE organization_id = pg_temp.a429_id(1) AND state = 'ignored_auto_echo'),
  'the sales-phone and amoCRM replies are projected, the reply without a conversation is deferred, nothing is hidden');

-- 2) The chat holds all four messages as one conversation, in message order, with our replies outgoing.
SELECT pg_temp.a429_assert((SELECT array_agg(m.direction::TEXT ORDER BY m.created_at, m.id)
    FROM platform.communication_messages m WHERE m.organization_id = pg_temp.a429_id(1))
  = ARRAY['inbound', 'outbound', 'outbound', 'outbound']
  AND (SELECT count(DISTINCT m.conversation_id) = 1 FROM platform.communication_messages m WHERE m.organization_id = pg_temp.a429_id(1)),
  'one conversation: the incoming message, then three outgoing replies in message order');
SELECT pg_temp.a429_assert((SELECT count(*) = 1 FROM platform.communication_conversations c WHERE c.organization_id = pg_temp.a429_id(1)),
  'our own reply into the second chat created no conversation');

-- 3) The chat is answered: its latest message is ours (the 279 «Ждёт ответа» rule reads exactly this).
SELECT pg_temp.a429_assert((SELECT m.direction::TEXT FROM platform.communication_messages m
    WHERE m.organization_id = pg_temp.a429_id(1) ORDER BY m.created_at DESC, m.id DESC LIMIT 1) = 'outbound',
  'the latest message of the chat is outgoing, so it no longer waits for an answer');

-- 4) The file of the amoCRM reply is queued for download like any other.
-- Two statements: a query does not see rows the function it calls inserted in the same statement.
SELECT pg_temp.a429_assert(platform_private.wazzup_media_enqueue(pg_temp.a429_id(1), 20) = 1, 'one pass queues exactly one item');
SELECT pg_temp.a429_assert((SELECT array_agg(b.raw_message_id) FROM platform_private.waha_media_object_bindings b
      WHERE b.organization_id = pg_temp.a429_id(1)) = ARRAY['m429-amo-file'],
  'the document sent from amoCRM is the queued item');

-- 5) From now on an untagged reply projects directly.
SELECT pg_temp.a429_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
  pg_temp.a429_id(1), repeat('e', 64), jsonb_build_array(jsonb_build_object('kind', 'message', 'element',
    jsonb_build_object('messageId', 'm429-later', 'channelId', pg_temp.a429_id(9001)::TEXT, 'chatType', 'whatsapp',
      'chatId', '996000000429', 'dateTime', to_char(date_trunc('second', clock_timestamp() - INTERVAL '1 hour'),
        'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'type', 'text', 'text', 'A429 synthetic later', 'isEcho', TRUE, 'status', 'sent', 'authorName', 'Phone')))::TEXT)) AS a429_persist \gset
SELECT pg_temp.a429_svc(format('SELECT platform.wazzup_projection_sweep_v1(%L, %L, 100)',
  pg_temp.a429_id(1), pg_temp.a429_id(301))) AS a429_sweep \gset
SELECT pg_temp.a429_assert(pg_temp.a429_state('m429-later') = 'projected'
    AND (SELECT count(*) = 5 FROM platform.communication_messages m WHERE m.organization_id = pg_temp.a429_id(1)),
  'a new reply from the sales phone is projected at once: ' || :'a429_persist' || :'a429_sweep');

-- 6) Posture: the helper is still IMMUTABLE, keeps an empty search_path and is closed to every API role.
SELECT pg_temp.a429_assert((SELECT p.provolatile = 'i' AND p.proconfig = ARRAY['search_path=""']
    FROM pg_catalog.pg_proc p WHERE p.oid = 'platform_private.wazzup_echo_is_staff_reply(jsonb)'::REGPROCEDURE)
  AND NOT has_function_privilege('authenticated', 'platform_private.wazzup_echo_is_staff_reply(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform_private.wazzup_echo_is_staff_reply(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.wazzup_echo_is_staff_reply(jsonb)', 'EXECUTE'),
  'the echo helper keeps its posture and stays closed to every API role');

SELECT 'A429_WAZZUP_SHOW_ALL_ECHOES_SUITE_PASSED' AS a429_suite_marker;
ROLLBACK;
