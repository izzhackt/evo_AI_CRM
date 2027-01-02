\set ON_ERROR_STOP on
-- Boundary suite for migration 552 «список стоит по последнему сообщению» (бриф владельца 02.01.2027). Runs right after 552,
-- matched by name, in one transaction that is rolled back; synthetic organizations, members and numbers, no message to anyone.
-- The chats, messages and leads are made by the real commands: the Wazzup projection and «Карточка лида» (464). Proves:
--  1. linking or creating a lead for an old chat, reading it and the presence mark move neither its place nor its time, in
--     «Все» and «Мои», «Сначала новые» and «Неотвеченные», although updated_at of the chat did move;
--  2. a new inbound message and a reply raise the chat; a chat without messages stands by its creation;
--  3. paging by the returned cursor gives every chat once, in both orders; waiting_since is what it was;
--  4. a chat raised before the migration is back in its place without touching the data;
--  5. the reader kept its access: another organization, a member without the right and anon are refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A552_INBOX_ORDER_BY_MESSAGE_SUITE_START

CREATE FUNCTION pg_temp.a552_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('55200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a552_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A552: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a552_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a552_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a552_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a552_anon(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a552_call('anon', '{"role":"anon"}', p_sql)
$$;
CREATE TEMP TABLE a552_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a552_claims TO authenticated;
CREATE FUNCTION pg_temp.a552_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a552_call('authenticated', (SELECT claims FROM a552_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a552_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'error' $$;
CREATE FUNCTION pg_temp.a552_msg(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'message' $$;
GRANT EXECUTE ON FUNCTION pg_temp.a552_id(INTEGER) TO authenticated, service_role, anon;

-- Fixture: org 1 (actor 1 system admin and intake owner, actor 2 a student-role member), org 2 (actor 3 system admin).
CREATE TEMP TABLE a552_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a552_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'student', FALSE), (3, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a552_id(1), 'A552 Fictional organization', 'active'),
  (pg_temp.a552_id(2), 'A552 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a552_id(100 + n), 'a552-' || n || '@example.invalid', '{}'::JSONB FROM a552_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a552_id(200 + n), pg_temp.a552_id(100 + n), 'A552 Actor ' || n, 'active', 1 FROM a552_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a552_id(300 + a.n), pg_temp.a552_id(a.org), pg_temp.a552_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a552_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a552_id(300 + n) FROM a552_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a552_id(401), pg_temp.a552_id(1), 'organization', pg_temp.a552_id(1), 1),
  (pg_temp.a552_id(402), pg_temp.a552_id(2), 'organization', pg_temp.a552_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a552_id(1), pg_temp.a552_id(301), pg_temp.a552_id(401), 1, 1, TRUE, 'system', 'A552 synthetic scope', pg_temp.a552_id(601)),
  (pg_temp.a552_id(2), pg_temp.a552_id(303), pg_temp.a552_id(402), 1, 1, TRUE, 'system', 'A552 synthetic scope', pg_temp.a552_id(602));
INSERT INTO a552_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a552_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a552_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a552_actors a;

CREATE TEMP TABLE a552_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a552_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a552_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a552_id(9001) $$;
CREATE FUNCTION pg_temp.a552_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a552_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE FUNCTION pg_temp.a552_msg(p_id TEXT, p_chat TEXT, p_text TEXT, p_n INTEGER, p_echo BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a552_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', pg_temp.a552_ts(p_n), 'type', 'text', 'isEcho', p_echo, 'text', p_text,
    'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END,
    'authorId', CASE WHEN p_echo THEN 'a552-staff' END))
$$;
CREATE FUNCTION pg_temp.a552_persist(p_elements JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a552_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a552_id(1), encode(sha256(convert_to(p_elements::TEXT, 'UTF8')), 'hex'), p_elements))
$$;
-- Persist one message element and project it; the projection result.
CREATE FUNCTION pg_temp.a552_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID;
BEGIN
  r := pg_temp.a552_persist(jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message)));
  IF r ? 'error' THEN RAISE EXCEPTION 'A552 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a552_id(1) AND e.provider = 'wazzup' AND e.event_type = 'message'
    AND e.payload_id = p_message ->> 'messageId' ORDER BY e.received_at DESC LIMIT 1;
  RETURN pg_temp.a552_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a552_id(1), v_event,
    pg_temp.a552_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.a552_conv(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a552_id(1) AND b.chat_digits = p_digits
$$;
CREATE TEMP SEQUENCE a552_req START 8000;
CREATE FUNCTION pg_temp.a552_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.a552_id(nextval('a552_req')::INTEGER) $$;
CREATE FUNCTION pg_temp.a552_cfg(p_transport TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a552_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, %L, NULL, NULL, %L)',
    pg_temp.a552_id(1), p_transport, pg_temp.a552_rq()))
$$;
-- Channel, transport and the first inbound messages (three clients).
SELECT pg_temp.a552_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0552'', %L, %L)',
  pg_temp.a552_id(1), pg_temp.a552_channel(), repeat('b', 64), pg_temp.a552_rq())) AS a552_bind \gset
SELECT pg_temp.a552_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a552_id(1), pg_temp.a552_channel(), clock_timestamp())) AS a552_obs \gset
SELECT pg_temp.a552_cfg('wazzup') AS a552_c1 \gset
SELECT pg_temp.a552_assert((:'a552_c1'::JSONB ->> 'transport') = 'wazzup' AND (:'a552_c1'::JSONB ->> 'sendEnabled') = 'false',
  'fixture: transport wazzup, send flag off: ' || :'a552_c1');
-- Five chats, oldest message first: 1, 2 and 4 wait for a reply, 3 and 5 are answered.
SELECT pg_temp.a552_ingest(pg_temp.a552_msg('in-' || n, '99600000552' || n, 'Здравствуйте, ' || n, n * 10)) FROM generate_series(1, 5) n;
SELECT pg_temp.a552_ingest(pg_temp.a552_msg('out-' || n, '99600000552' || n, 'Ответ ' || n, n * 10 + 1, TRUE)) FROM unnest(ARRAY[3, 5]) n;
CREATE TEMP TABLE a552_chats(n INTEGER PRIMARY KEY, id UUID NOT NULL);
INSERT INTO a552_chats SELECT n, pg_temp.a552_conv('99600000552' || n) FROM generate_series(1, 5) n;
-- The old chats of production came before leads were made by themselves (467, 470): no lead yet, «Карточка лида» makes it.
SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations SET canonical_lead_id = NULL WHERE organization_id = pg_temp.a552_id(1);
DELETE FROM platform.leads WHERE organization_id = pg_temp.a552_id(1);
SET LOCAL session_replication_role = origin;
-- Chat 6 has no message: it was created between the messages of chats 2 and 3, and its record was changed just now.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.communication_conversations
  SELECT (jsonb_populate_record(c, jsonb_build_object('id', pg_temp.a552_id(5006), 'subject', 'A552 chat without messages',
    'created_from_webhook_event_id', pg_temp.a552_id(5106), 'canonical_client_id', NULL, 'canonical_lead_id', NULL,
    'created_at', pg_temp.a552_ts(25), 'updated_at', now()))).*
  FROM platform.communication_conversations c WHERE c.id = (SELECT id FROM a552_chats WHERE n = 1);
SET LOCAL session_replication_role = origin;
INSERT INTO a552_chats VALUES (6, pg_temp.a552_id(5006));
GRANT SELECT ON a552_chats TO authenticated;

-- The list as the browser asks for it: chat number, sort_at, waiting_since, in the returned order.
CREATE FUNCTION pg_temp.a552_list(p_mine BOOLEAN, p_unanswered BOOLEAN, p_args TEXT DEFAULT '100, NULL, NULL', p_waiting TEXT DEFAULT 'NULL')
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a552_as(1, format(
    'SELECT COALESCE(jsonb_agg(jsonb_build_array((SELECT n FROM a552_chats WHERE id = p.conversation_id), p.sort_at, p.waiting_since, p.conversation_id)), ''[]''::jsonb) FROM platform.%s AS p',
    CASE WHEN p_mine THEN format('staff_communication_mine_page(%L, %s, NULL, NULL, false, %s, %s)', pg_temp.a552_id(1), p_args, p_unanswered::TEXT, p_waiting)
      ELSE format('staff_communication_page(%L, %s, NULL, NULL, NULL, NULL, false, %s, %s)', pg_temp.a552_id(1), p_args, p_unanswered::TEXT, p_waiting) END))
$$;
CREATE FUNCTION pg_temp.a552_nums(p_list JSONB) RETURNS INTEGER[] LANGUAGE plpgsql AS $$
BEGIN
  IF jsonb_typeof(p_list) <> 'array' THEN RAISE EXCEPTION 'A552: the call failed: %', p_list; END IF;
  RETURN (SELECT COALESCE(array_agg((r ->> 0)::INTEGER ORDER BY ord), '{}') FROM jsonb_array_elements(p_list) WITH ORDINALITY t(r, ord));
END
$$;
CREATE FUNCTION pg_temp.a552_open(p_chat INTEGER, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a552_as(1, format('SELECT platform.open_conversation_lead_v1(%L, %L, %L)', pg_temp.a552_id(1),
    (SELECT id FROM a552_chats WHERE n = p_chat), pg_temp.a552_id(p_request)))
$$;
-- Every page of p_size in turn by the cursor of its last row, as «Ранее» does.
CREATE FUNCTION pg_temp.a552_walk(p_mine BOOLEAN, p_unanswered BOOLEAN, p_size INTEGER) RETURNS INTEGER[] LANGUAGE plpgsql AS $$
DECLARE seen INTEGER[] := '{}'; page JSONB; last JSONB; args TEXT := format('%s, NULL, NULL', p_size); waiting TEXT := 'NULL';
BEGIN
  FOR i IN 1..20 LOOP
    page := pg_temp.a552_list(p_mine, p_unanswered, args, waiting);
    EXIT WHEN cardinality(pg_temp.a552_nums(page)) = 0;
    seen := seen || pg_temp.a552_nums(page);
    last := page -> -1;
    args := format('%s, %L, %L', p_size, last ->> 1, last ->> 3);
    waiting := CASE WHEN p_unanswered THEN ((last ->> 2) IS NOT NULL)::TEXT ELSE 'NULL' END;
  END LOOP;
  RETURN seen;
END
$$;

-- 2 and 4. Chat 6 stands by its creation although its record changed a moment ago: no data was touched to put it there.
SELECT pg_temp.a552_list(FALSE, FALSE) AS a552_all, pg_temp.a552_list(FALSE, TRUE) AS a552_waiting \gset
SELECT pg_temp.a552_assert(pg_temp.a552_nums(:'a552_all') = ARRAY[5, 4, 3, 6, 2, 1],
  'the newest message first, the chat without messages by its creation: ' || :'a552_all');
SELECT pg_temp.a552_assert(pg_temp.a552_nums(:'a552_waiting') = ARRAY[4, 2, 1, 5, 3, 6], 'the waiting chats first: ' || :'a552_waiting');
SELECT pg_temp.a552_assert(NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(:'a552_all'::JSONB) r
    JOIN platform.communication_conversations c ON c.id = (r ->> 3)::UUID
    WHERE (r ->> 1)::TIMESTAMPTZ IS DISTINCT FROM COALESCE(
      (SELECT max(m.created_at) FROM platform.communication_messages m WHERE m.conversation_id = c.id), c.created_at)),
  'the time of every row is its last message');

-- 1. «Карточка лида» on the two oldest chats: a new lead for each, the record changes, the list does not.
SELECT pg_temp.a552_open(1, 7001) AS a552_o1, pg_temp.a552_open(3, 7002) AS a552_o3 \gset
SELECT pg_temp.a552_assert((:'a552_o1'::JSONB ->> 'status') = 'created' AND (:'a552_o3'::JSONB ->> 'status') = 'created',
  'two leads were created: ' || :'a552_o1' || ' ' || :'a552_o3');
SELECT pg_temp.a552_assert((SELECT bool_and(c.updated_at > now() - INTERVAL '1 hour') FROM platform.communication_conversations c
  JOIN a552_chats x ON x.id = c.id WHERE x.n IN (1, 3)), 'the button did change the record of both chats');
SELECT pg_temp.a552_assert(pg_temp.a552_list(FALSE, FALSE) = :'a552_all'::JSONB, 'a new lead moves neither the chat nor its time');
SELECT pg_temp.a552_assert(pg_temp.a552_list(FALSE, TRUE) = :'a552_waiting'::JSONB, 'nor in «Неотвеченные»');
SELECT pg_temp.a552_assert(pg_temp.a552_nums(pg_temp.a552_list(TRUE, FALSE)) = ARRAY[3, 1], '«Мои»: by the last message');
SELECT pg_temp.a552_assert(pg_temp.a552_nums(pg_temp.a552_list(TRUE, TRUE)) = ARRAY[1, 3], '«Мои», «Неотвеченные»: the waiting chat first');

-- The lead already exists: another chat's client gets it back by its chat, and the chat is linked again.
SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations SET canonical_lead_id = NULL, updated_at = pg_temp.a552_ts(10)::TIMESTAMPTZ
  WHERE id = (SELECT id FROM a552_chats WHERE n = 1);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a552_open(1, 7003) AS a552_o1b \gset
SELECT pg_temp.a552_assert((:'a552_o1b'::JSONB ->> 'status') = 'linked'
  AND (:'a552_o1b'::JSONB ->> 'lead_id') = (:'a552_o1'::JSONB ->> 'lead_id'), 'the existing lead was linked: ' || :'a552_o1b');
SELECT pg_temp.a552_assert(pg_temp.a552_list(FALSE, FALSE) = :'a552_all'::JSONB AND pg_temp.a552_list(FALSE, TRUE) = :'a552_waiting'::JSONB,
  'linking an existing lead moves nothing');

-- Opening the chat twice and the presence mark.
CREATE FUNCTION pg_temp.a552_look() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a552_as(1, format(
    'SELECT jsonb_build_object(''read'', (SELECT count(*) FROM platform.staff_communication_snapshot(%1$L, %2$L)), ''presence'', platform.inbox_presence_ping_v1(%2$L, ''viewing''))',
    pg_temp.a552_id(1), (SELECT id FROM a552_chats WHERE n = 2)))
$$;
SELECT pg_temp.a552_look() AS a552_look1, pg_temp.a552_look() AS a552_look2 \gset
SELECT pg_temp.a552_assert((:'a552_look1'::JSONB ->> 'read') = '1' AND (:'a552_look2'::JSONB ->> 'read') = '1',
  'the chat was read twice with the presence mark: ' || :'a552_look1' || ' ' || :'a552_look2');
SELECT pg_temp.a552_assert(pg_temp.a552_list(FALSE, FALSE) = :'a552_all'::JSONB, 'reading and presence move nothing');

-- 3. Pages add up, in both orders and both tabs.
SELECT pg_temp.a552_assert(pg_temp.a552_walk(FALSE, FALSE, s) = ARRAY[5, 4, 3, 6, 2, 1]
    AND pg_temp.a552_walk(FALSE, TRUE, s) = ARRAY[4, 2, 1, 5, 3, 6]
    AND pg_temp.a552_walk(TRUE, FALSE, s) = ARRAY[3, 1] AND pg_temp.a552_walk(TRUE, TRUE, s) = ARRAY[1, 3],
  'pages of ' || s || ' give every chat once') FROM generate_series(1, 4) s;

-- 2. A new message raises the chat: first the client's, then the reply, which also ends the wait.
SELECT pg_temp.a552_ingest(pg_temp.a552_msg('in-1b', '996000005521', 'Вы тут?', 100)) AS a552_new \gset
SELECT pg_temp.a552_assert(pg_temp.a552_nums(pg_temp.a552_list(FALSE, FALSE)) = ARRAY[1, 5, 4, 3, 6, 2], 'a new inbound message raises the chat');
SELECT pg_temp.a552_assert((SELECT (r ->> 2)::TIMESTAMPTZ = pg_temp.a552_ts(10)::TIMESTAMPTZ
    FROM jsonb_array_elements(pg_temp.a552_list(FALSE, FALSE)) r WHERE (r ->> 0) = '1'), 'the wait still counts from the first unanswered message');
SELECT pg_temp.a552_ingest(pg_temp.a552_msg('out-2b', '996000005522', 'Да, слушаю', 110, TRUE)) AS a552_reply \gset
SELECT pg_temp.a552_assert(pg_temp.a552_nums(pg_temp.a552_list(FALSE, FALSE)) = ARRAY[2, 1, 5, 4, 3, 6], 'a reply raises the chat');
SELECT pg_temp.a552_assert(pg_temp.a552_nums(pg_temp.a552_list(FALSE, TRUE)) = ARRAY[1, 4, 2, 5, 3, 6], 'an answered chat leaves the waiting group');

-- 5. Access is what it was.
CREATE FUNCTION pg_temp.a552_page_sql() RETURNS TEXT LANGUAGE SQL AS $$
  SELECT format('SELECT jsonb_agg(p.conversation_id) FROM platform.staff_communication_page(%L, 10) AS p', pg_temp.a552_id(1))
$$;
SELECT pg_temp.a552_assert(pg_temp.a552_err(pg_temp.a552_as(2, pg_temp.a552_page_sql())) = '42501'
    AND pg_temp.a552_err(pg_temp.a552_as(3, pg_temp.a552_page_sql())) = '42501'
    AND pg_temp.a552_err(pg_temp.a552_anon(pg_temp.a552_page_sql())) = '42501'
    AND pg_temp.a552_err(pg_temp.a552_svc(pg_temp.a552_page_sql())) = '42501',
  'a member without the right, another organization, anon and service_role are refused');

SELECT 'A552_INBOX_ORDER_BY_MESSAGE_SUITE_PASSED' AS a552_suite_marker;
ROLLBACK;
