\set ON_ERROR_STOP on
-- Boundary suite for migration 423: фото, голосовые, видео и файлы WhatsApp продаж из Wazzup в чате. Runs on the real chain right
-- after 423 inside one transaction that is rolled back, with its own synthetic organizations, members and Wazzup elements: no
-- Wazzup, no WhatsApp, no network, no real person, no real number or file, no production action. The service functions are
-- called through the same request.jwt.claims role gate the service path uses; the staff session is the real
-- custom_access_token_hook claim.
--
-- Proves:
--  1. posture: the claim and finish functions are definers with an empty search_path and EXECUTE for service_role only, the
--     enqueue helper for nobody; authenticated, anon, service_role without the claim and the AI agent role are refused (42501);
--     argument errors are 22023;
--  2. the queue: only a projected Wazzup message with a type image / audio / video / document and a file link becomes a pending
--     media item (text, a contact card, a link-less photo and a message older than two days do not); one item per message
--     (a second pass adds nothing); the claim returns the link only to the service, one item at a time, with a lease; a second
--     claim gets the next item, then nothing; the item is processing, an expired lease goes back to retry, the last attempt to
--     a terminal error;
--  3. the finish: a stale or foreign attempt is refused; "archived" needs the exact Storage object with the same size and type
--     (missing object, wrong size, wrong type are refused and change nothing); a retryable failure waits and comes back, the
--     last attempt becomes terminal; a failed item keeps the neutral descriptor;
--  4. the existing read path serves it, unchanged: the staff message page carries the media descriptor (kind, type, name, size,
--     status) and nothing of the link, the Storage name or the provider ids; the audited grant and the service signing
--     authorisation work for the archived item and refuse a pending one, another organization and a member without the right;
--  5. old rows: a message that was projected before 423 keeps only its text and gets no media row.
BEGIN;

SET LOCAL TIME ZONE 'UTC';
GRANT evo_ai_agent TO postgres WITH INHERIT FALSE, SET TRUE;

\echo A423_WAZZUP_MEDIA_SUITE_START

CREATE FUNCTION pg_temp.a423_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a423_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A423: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a423_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a423_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a423_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a423_anon(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a423_call('anon', '{"role":"anon"}', p_sql)
$$;
CREATE TEMP TABLE a423_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a423_claims TO authenticated;
CREATE FUNCTION pg_temp.a423_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a423_call('authenticated', (SELECT claims FROM a423_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a423_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT p_result ->> 'error'
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a423_id(INTEGER) TO authenticated, service_role, anon;

-- Fixture: org 1 (actor 1 system admin = the intake owner and reader, actor 2 a student-role member), org 2 (actor 3 admin).
CREATE TEMP TABLE a423_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a423_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'student', FALSE), (3, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a423_id(1), 'A423 Fictional organization', 'active'),
  (pg_temp.a423_id(2), 'A423 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a423_id(100 + n), 'a423-' || n || '@example.invalid', '{}'::JSONB FROM a423_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a423_id(200 + n), pg_temp.a423_id(100 + n), 'A423 Actor ' || n, 'active', 1 FROM a423_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a423_id(300 + a.n), pg_temp.a423_id(a.org), pg_temp.a423_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a423_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a423_id(300 + n) FROM a423_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a423_id(401), pg_temp.a423_id(1), 'organization', pg_temp.a423_id(1), 1),
  (pg_temp.a423_id(402), pg_temp.a423_id(2), 'organization', pg_temp.a423_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a423_id(1), pg_temp.a423_id(301), pg_temp.a423_id(401), 1, 1, TRUE, 'system', 'A423 synthetic scope', pg_temp.a423_id(601)),
  (pg_temp.a423_id(2), pg_temp.a423_id(303), pg_temp.a423_id(402), 1, 1, TRUE, 'system', 'A423 synthetic scope', pg_temp.a423_id(602));
INSERT INTO a423_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a423_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a423_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a423_actors a;
SELECT pg_temp.a423_assert((SELECT count(*) = 3 AND bool_and(claims IS NOT NULL AND claims::JSONB ? 'platform_membership_id') FROM a423_claims),
  'every fixture actor got real hook claims');

-- The Wazzup path: channel bound, transport switched, elements persisted and projected by the real functions.
CREATE TEMP TABLE a423_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a423_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a423_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a423_id(9001) $$;
CREATE FUNCTION pg_temp.a423_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a423_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE FUNCTION pg_temp.a423_msg(p_id TEXT, p_chat TEXT, p_type TEXT, p_uri TEXT, p_text TEXT, p_n INTEGER) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a423_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', pg_temp.a423_ts(p_n), 'type', p_type, 'isEcho', FALSE, 'text', p_text, 'contentUri', p_uri,
    'status', 'inbound'))
$$;
SELECT pg_temp.a423_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0425'', %L, %L)',
  pg_temp.a423_id(1), pg_temp.a423_channel(), repeat('b', 64), pg_temp.a423_id(7102))) AS a423_bind \gset
SELECT pg_temp.a423_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a423_id(1), pg_temp.a423_id(7103))) AS a423_cfg \gset
SELECT pg_temp.a423_assert(pg_temp.a423_err(:'a423_bind'::JSONB) IS NULL AND pg_temp.a423_err(:'a423_cfg'::JSONB) IS NULL,
  'fixture: channel bound and transport wazzup: ' || :'a423_bind' || :'a423_cfg');

CREATE TEMP TABLE a423_els(n INTEGER PRIMARY KEY, label TEXT, element JSONB);
INSERT INTO a423_els VALUES
  (1, 'photo', pg_temp.a423_msg('m423-photo', '996000000425', 'image', 'https://store.wazzup24.com/a423/photo', NULL, 1)),
  (2, 'voice', pg_temp.a423_msg('m423-voice', '996000000425', 'audio', 'https://store.wazzup24.com/a423/voice', NULL, 2)),
  (3, 'text', pg_temp.a423_msg('m423-text', '996000000425', 'text', NULL, 'Здравствуйте', 3)),
  (4, 'nolink', pg_temp.a423_msg('m423-nolink', '996000000425', 'image', NULL, NULL, 4)),
  (5, 'contact', pg_temp.a423_msg('m423-contact', '996000000425', 'vcard', 'https://store.wazzup24.com/a423/contact', NULL, 5)),
  (6, 'old', pg_temp.a423_msg('m423-old', '996000000425', 'image', 'https://store.wazzup24.com/a423/old', NULL, 6)),
  (7, 'doc', pg_temp.a423_msg('m423-doc', '996000000425', 'document', 'https://store.wazzup24.com/a423/doc', 'договор', 7));
SELECT pg_temp.a423_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
  pg_temp.a423_id(1), repeat('a', 64),
  (SELECT jsonb_agg(jsonb_build_object('kind', 'message', 'element', element) ORDER BY n) FROM a423_els))) AS a423_persist \gset
SELECT pg_temp.a423_assert((:'a423_persist'::JSONB ->> 'transportActive')::BOOLEAN AND pg_temp.a423_err(:'a423_persist'::JSONB) IS NULL,
  'fixture: the elements are stored: ' || :'a423_persist');
SELECT pg_temp.a423_svc(format('SELECT platform.wazzup_projection_sweep_v1(%L, %L, 100)', pg_temp.a423_id(1), pg_temp.a423_id(301))) AS a423_sweep \gset
SELECT pg_temp.a423_assert((SELECT count(*) = 7 AND bool_and(state = 'projected') FROM platform_private.wazzup_event_projections
    WHERE organization_id = pg_temp.a423_id(1)), 'fixture: all seven messages are projected: ' || :'a423_sweep');
CREATE FUNCTION pg_temp.a423_msg_id(p_wazzup_id TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT pr.message_id FROM platform_private.wazzup_event_projections pr
  JOIN platform_private.provider_webhook_events e ON e.organization_id = pr.organization_id AND e.id = pr.event_id
  WHERE e.organization_id = pg_temp.a423_id(1) AND e.payload_id = p_wazzup_id AND e.event_type = 'message'
$$;
-- Control for «old rows»: this message was projected "before 423" (more than two days ago) and the other rows are untouched.
UPDATE platform_private.wazzup_event_projections SET updated_at = clock_timestamp() - INTERVAL '3 days'
  WHERE organization_id = pg_temp.a423_id(1) AND message_id = pg_temp.a423_msg_id('m423-old');

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a423_assert(
  (SELECT count(*) = 2 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND p.provolatile = 'v'
      AND has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'platform' AND p.proname IN ('claim_wazzup_media_fetch_v1', 'finish_wazzup_media_fetch_v1')),
  'posture: the claim and finish functions are definers with an empty search_path and EXECUTE for service_role only');
SELECT pg_temp.a423_assert(
  (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
   FROM pg_proc p WHERE p.oid = 'platform_private.wazzup_media_enqueue(uuid,integer)'::REGPROCEDURE),
  'posture: the enqueue helper is closed to every role');
-- SQLSTATE of an insert of a binding with the given session word (rolled back either way); 'ok' when accepted.
CREATE FUNCTION pg_temp.a423_try_binding(p_session TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform_private.waha_media_object_bindings (organization_id, media_id, communication_message_id, source_webhook_event_id,
    waha_session_name, raw_chat_id, raw_message_id, bucket_id, object_name)
  VALUES (pg_temp.a423_id(1), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), p_session, '996000000425', 'x', 'platform-whatsapp-media',
    repeat('a', 2) || '/' || repeat('b', 62));
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END
$$;
CREATE FUNCTION pg_temp.a423_calls() RETURNS TABLE (label TEXT, sql TEXT) LANGUAGE SQL AS $$
  VALUES
    ('claim', format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''w'', 60)', pg_temp.a423_id(1))),
    ('finish', format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, ''terminal_error'', ''x'', NULL, NULL, NULL, NULL)',
      pg_temp.a423_id(1), pg_temp.a423_id(7777), pg_temp.a423_id(7778)))
$$;
SELECT pg_temp.a423_assert(
  (SELECT bool_and(pg_temp.a423_err(pg_temp.a423_call('authenticated', a.claims, c.sql)) = '42501'
      AND pg_temp.a423_err(pg_temp.a423_anon(c.sql)) = '42501'
      AND pg_temp.a423_err(pg_temp.a423_call('service_role', NULL, c.sql)) = '42501'
      AND pg_temp.a423_err(pg_temp.a423_call('service_role', '{"role":"authenticated"}', c.sql)) = '42501'
      AND pg_temp.a423_err(pg_temp.a423_call('evo_ai_agent', NULL, c.sql)) = '42501')
   FROM pg_temp.a423_calls() c CROSS JOIN (SELECT claims FROM a423_claims WHERE actor = 1) a),
  'both service functions refuse authenticated, anon, service_role without the service claim and the AI agent role (42501)');
SELECT pg_temp.a423_assert(
  pg_temp.a423_err(pg_temp.a423_svc('SELECT platform.claim_wazzup_media_fetch_v1(NULL, ''w'', 60)')) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, '' '', 60)', pg_temp.a423_id(1)))) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''w'', 0)', pg_temp.a423_id(1)))) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''w'', 901)', pg_temp.a423_id(1)))) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, ''bogus'', NULL, NULL, NULL, NULL, NULL)',
    pg_temp.a423_id(1), pg_temp.a423_id(7777), pg_temp.a423_id(7778)))) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, ''archived'', NULL, ''image'', ''application/pdf'', ''a.jpg'', 5)',
    pg_temp.a423_id(1), pg_temp.a423_id(7777), pg_temp.a423_id(7778)))) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, ''archived'', NULL, ''image'', ''image/jpeg'', ''a/b.jpg'', 5)',
    pg_temp.a423_id(1), pg_temp.a423_id(7777), pg_temp.a423_id(7778)))) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, ''retryable_error'', ''Bad Code!'', NULL, NULL, NULL, NULL)',
    pg_temp.a423_id(1), pg_temp.a423_id(7777), pg_temp.a423_id(7778)))) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, ''terminal_error'', ''x'', ''image'', NULL, NULL, NULL)',
    pg_temp.a423_id(1), pg_temp.a423_id(7777), pg_temp.a423_id(7778)))) = '22023'
  AND pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, ''terminal_error'', ''x'', NULL, NULL, NULL, NULL)',
    pg_temp.a423_id(1), pg_temp.a423_id(7777), pg_temp.a423_id(7778)))) = '55000',
  'argument errors are 22023 (organization, worker, lease, outcome, inconsistent descriptor, unsafe name, unsafe code, failed finish with a descriptor); an unknown lease is 55000');

SELECT pg_temp.a423_assert(
  (SELECT count(*) = 1 FROM pg_trigger WHERE tgrelid = 'platform_private.waha_media_object_bindings'::REGCLASS
      AND tgname = 'enforce_media_binding_session_write' AND NOT tgisinternal)
  AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'platform_private.waha_media_object_bindings'::REGCLASS
      AND tgname = 'enforce_crm_primary_waha_write')
  AND (SELECT count(*) >= 14 FROM pg_trigger WHERE tgname = 'enforce_crm_primary_waha_write' AND NOT tgisinternal),
  'the 102 session guard stays on the other fifteen WAHA tables; the media bindings have the narrowed one');
SELECT pg_temp.a423_assert(
  pg_temp.a423_err(pg_temp.a423_svc('SELECT 1')) IS NULL
  AND (SELECT pg_temp.a423_try_binding('evo-inbox') = '22023' AND pg_temp.a423_try_binding('other') = '22023'),
  'the narrowed guard still refuses any session word but crm_primary and wazzup');

-- ---------------------------------------------------------------------------
-- 2. The queue.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a423_assert(NOT EXISTS (SELECT 1 FROM platform.communication_message_media WHERE organization_id = pg_temp.a423_id(1)),
  'before the first claim there is no media row (the webhook and the projection add none)');
SELECT pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''suite-worker'', 60)', pg_temp.a423_id(1))) AS a423_c1 \gset
SELECT pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''suite-worker'', 60)', pg_temp.a423_id(1))) AS a423_c2 \gset
SELECT pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''suite-worker'', 60)', pg_temp.a423_id(1))) AS a423_c3 \gset
SELECT pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''suite-worker'', 60)', pg_temp.a423_id(1))) AS a423_c4 \gset
SELECT pg_temp.a423_assert(
  (SELECT count(*) = 3 AND count(*) FILTER (WHERE m.communication_message_id IN (pg_temp.a423_msg_id('m423-photo'),
      pg_temp.a423_msg_id('m423-voice'), pg_temp.a423_msg_id('m423-doc'))) = 3
   FROM platform.communication_message_media m WHERE m.organization_id = pg_temp.a423_id(1)),
  'exactly the photo, the voice note and the document became media: not the text, the contact card, the link-less photo, the old message');
SELECT pg_temp.a423_assert(
  (:'a423_c1'::JSONB ->> 'claimed') = 'true' AND (:'a423_c2'::JSONB ->> 'claimed') = 'true' AND (:'a423_c3'::JSONB ->> 'claimed') = 'true'
  AND (:'a423_c4'::JSONB) = '{"claimed": false}'::JSONB
  AND (:'a423_c1'::JSONB ->> 'workId') <> (:'a423_c2'::JSONB ->> 'workId')
  AND (SELECT array_agg(x ->> 'wazzupType' ORDER BY x ->> 'wazzupType') = ARRAY['audio', 'document', 'image']
      FROM (VALUES (:'a423_c1'::JSONB), (:'a423_c2'::JSONB), (:'a423_c3'::JSONB)) v(x))
  AND (:'a423_c1'::JSONB ->> 'contentUri') LIKE 'https://store.wazzup24.com/a423/%'
  AND (:'a423_c1'::JSONB ->> 'objectName') ~ '^[0-9a-f]{2}/[0-9a-f]{62}$' AND (:'a423_c1'::JSONB ->> 'attemptNumber') = '1',
  'three claims give three different items, each with link, type word and object name, the fourth finds nothing');
SELECT pg_temp.a423_assert(
  (SELECT count(*) = 3 AND bool_and(m.archival_status = 'processing' AND m.media_kind = 'file' AND m.mime_type IS NULL)
   FROM platform.communication_message_media m WHERE m.organization_id = pg_temp.a423_id(1)),
  'claimed items are processing with the neutral descriptor');
SELECT pg_temp.a423_assert(
  (SELECT count(*) = 3 AND count(DISTINCT b.object_name) = 3 AND bool_and(b.waha_session_name = 'wazzup' AND b.bucket_id = 'platform-whatsapp-media')
   FROM platform_private.waha_media_object_bindings b WHERE b.organization_id = pg_temp.a423_id(1)),
  'each item has its own private binding with the wazzup session');
-- A second pass adds nothing (one binding per message).
SELECT pg_temp.a423_assert(platform_private.wazzup_media_enqueue(pg_temp.a423_id(1), 50) = 0, 'a second enqueue pass adds nothing');
SELECT pg_temp.a423_assert(platform_private.wazzup_media_enqueue(pg_temp.a423_id(2), 50) = 0, 'another organization has nothing to add');

-- Leases: an expired one goes back to retry; on the last attempt it becomes terminal.
UPDATE platform_private.waha_media_archive_work SET lease_expires_at = clock_timestamp() - INTERVAL '1 second', leased_at = clock_timestamp() - INTERVAL '2 seconds'
  WHERE organization_id = pg_temp.a423_id(1) AND id = (:'a423_c3'::JSONB ->> 'workId')::UUID;
UPDATE platform_private.waha_media_archive_work SET attempt_count = max_attempts, lease_expires_at = clock_timestamp() - INTERVAL '1 second', leased_at = clock_timestamp() - INTERVAL '2 seconds'
  WHERE organization_id = pg_temp.a423_id(1) AND id = (:'a423_c2'::JSONB ->> 'workId')::UUID;
SELECT pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''suite-worker'', 60)', pg_temp.a423_id(1))) AS a423_c5 \gset
SELECT pg_temp.a423_assert((:'a423_c5'::JSONB ->> 'claimed') = 'true' AND (:'a423_c5'::JSONB ->> 'workId') = (:'a423_c3'::JSONB ->> 'workId')
    AND (:'a423_c5'::JSONB ->> 'attemptNumber') = '2' AND (:'a423_c5'::JSONB ->> 'attemptId') <> (:'a423_c3'::JSONB ->> 'attemptId'),
  'an expired lease goes back to the queue and the item is claimed again as attempt 2');
SELECT pg_temp.a423_assert(
  (SELECT w.state = 'terminal_error' AND w.last_error_code = 'lease_expired' FROM platform_private.waha_media_archive_work w
   WHERE w.organization_id = pg_temp.a423_id(1) AND w.id = (:'a423_c2'::JSONB ->> 'workId')::UUID)
  AND (SELECT m.archival_status = 'terminal_error' FROM platform.communication_message_media m
   WHERE m.organization_id = pg_temp.a423_id(1) AND m.id = (:'a423_c2'::JSONB ->> 'mediaId')::UUID),
  'an expired lease on the last attempt is a terminal error, in the work and in the descriptor');
-- The stale attempt of the re-claimed item can no longer finish it.
SELECT pg_temp.a423_assert(
  pg_temp.a423_err(pg_temp.a423_svc(format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, ''terminal_error'', ''late'', NULL, NULL, NULL, NULL)',
    pg_temp.a423_id(1), (:'a423_c3'::JSONB ->> 'workId')::UUID, (:'a423_c3'::JSONB ->> 'attemptId')::UUID))) = '55000',
  'a stale attempt cannot finish the item');

-- ---------------------------------------------------------------------------
-- 3. The finish.
-- ---------------------------------------------------------------------------
-- The runner seeds the bucket the way production holds it before 423; the migration widened it by audio/mp4 only.
SELECT pg_temp.a423_assert((SELECT b.allowed_mime_types = ARRAY['application/octet-stream', 'application/pdf', 'image/gif', 'image/jpeg',
    'image/png', 'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'video/mp4'] AND b.file_size_limit = 52428800 AND NOT b.public
    FROM storage.buckets b WHERE b.id = 'platform-whatsapp-media'),
  'the existing WhatsApp media bucket now takes audio/mp4 and nothing else changed');
-- c1 is the item we archive (photo or whichever was first); read its names.
SELECT (:'a423_c1'::JSONB ->> 'workId') AS a423_w1, (:'a423_c1'::JSONB ->> 'attemptId') AS a423_a1, (:'a423_c1'::JSONB ->> 'mediaId') AS a423_m1,
  (:'a423_c1'::JSONB ->> 'objectName') AS a423_o1 \gset
CREATE FUNCTION pg_temp.a423_fin(p_work TEXT, p_attempt TEXT, p_outcome TEXT, p_code TEXT, p_kind TEXT, p_mime TEXT, p_name TEXT, p_size TEXT)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a423_svc(format('SELECT platform.finish_wazzup_media_fetch_v1(%L, %L, %L, %L, %L, %L, %L, %L, %s)', pg_temp.a423_id(1),
    p_work, p_attempt, p_outcome, p_code, p_kind, p_mime, p_name, p_size))
$$;
SELECT pg_temp.a423_assert(pg_temp.a423_err(pg_temp.a423_fin(:'a423_w1', :'a423_a1', 'archived', NULL, 'image', 'image/jpeg', 'foto.jpg', '5')) = '55000'
    AND (SELECT archival_status = 'processing' FROM platform.communication_message_media WHERE id = :'a423_m1'::UUID),
  'archived without the Storage object is refused and changes nothing');
INSERT INTO storage.objects (bucket_id, name, metadata)
VALUES ('platform-whatsapp-media', :'a423_o1', jsonb_build_object('size', 5, 'mimetype', 'image/jpeg'));
SELECT pg_temp.a423_assert(pg_temp.a423_err(pg_temp.a423_fin(:'a423_w1', :'a423_a1', 'archived', NULL, 'image', 'image/jpeg', 'foto.jpg', '6')) = '55000'
    AND pg_temp.a423_err(pg_temp.a423_fin(:'a423_w1', :'a423_a1', 'archived', NULL, 'image', 'image/png', 'foto.png', '5')) = '55000'
    AND (SELECT archival_status = 'processing' FROM platform.communication_message_media WHERE id = :'a423_m1'::UUID),
  'a wrong size or a wrong type against the Storage object is refused');
SELECT pg_temp.a423_fin(:'a423_w1', :'a423_a1', 'archived', NULL, 'image', 'image/jpeg', 'foto.jpg', '5') AS a423_f1 \gset
SELECT pg_temp.a423_assert((:'a423_f1'::JSONB ->> 'state') = 'archived'
    AND (SELECT m.archival_status = 'archived' AND m.media_kind = 'image' AND m.mime_type = 'image/jpeg' AND m.file_name = 'foto.jpg'
      AND m.file_size_bytes = 5 AND m.archived_at IS NOT NULL FROM platform.communication_message_media m WHERE m.id = :'a423_m1'::UUID)
    AND (SELECT w.state = 'archived' AND w.current_attempt_id IS NULL AND w.lease_expires_at IS NULL FROM platform_private.waha_media_archive_work w
      WHERE w.id = :'a423_w1'::UUID)
    AND EXISTS (SELECT 1 FROM platform.audit_events WHERE organization_id = pg_temp.a423_id(1) AND action = 'media.archive.finish'
      AND resource_id = :'a423_m1'::UUID),
  'the archived finish fills the descriptor, closes the work and writes the audit event');
SELECT pg_temp.a423_assert(pg_temp.a423_err(pg_temp.a423_fin(:'a423_w1', :'a423_a1', 'archived', NULL, 'image', 'image/jpeg', 'foto.jpg', '5')) = '55000',
  'a finished item cannot be finished again');
-- m4a (audio/mp4) is a playable audio descriptor now; audio/mp4 is still not an image, and an unknown type stays refused.
SAVEPOINT a423_m4a;
UPDATE platform.communication_message_media SET media_kind = 'audio', mime_type = 'audio/mp4', file_name = 'golos.m4a'
  WHERE id = :'a423_m1'::UUID;
SELECT pg_temp.a423_assert((SELECT media_kind = 'audio' AND mime_type = 'audio/mp4' FROM platform.communication_message_media
    WHERE id = :'a423_m1'::UUID), 'an archived m4a is stored as audio/mp4 audio');
ROLLBACK TO SAVEPOINT a423_m4a;
SELECT set_config('a423.m1', :'a423_m1', TRUE) AS a423_m1_setting \gset
DO $a423_m4a_refusals$
BEGIN
  BEGIN
    UPDATE platform.communication_message_media SET mime_type = 'audio/mp4' WHERE id = current_setting('a423.m1')::UUID;
    RAISE EXCEPTION 'a423_m4a_image_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE platform.communication_message_media SET media_kind = 'audio', mime_type = 'audio/aac' WHERE id = current_setting('a423.m1')::UUID;
    RAISE EXCEPTION 'a423_unknown_audio_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$a423_m4a_refusals$;

-- The re-claimed item (c3 -> c5): a retryable failure waits, the descriptor stays neutral.
SELECT pg_temp.a423_fin(:'a423_c5'::JSONB ->> 'workId', :'a423_c5'::JSONB ->> 'attemptId', 'retryable_error', 'provider-busy', NULL, NULL, NULL, 'NULL') AS a423_f3 \gset
SELECT pg_temp.a423_assert((:'a423_f3'::JSONB ->> 'state') = 'retryable_error'
    AND (SELECT w.state = 'retryable_error' AND w.available_at > clock_timestamp() AND w.last_error_code = 'provider-busy'
      FROM platform_private.waha_media_archive_work w WHERE w.id = (:'a423_c5'::JSONB ->> 'workId')::UUID)
    AND (SELECT m.archival_status = 'retryable_error' AND m.media_kind = 'file' AND m.mime_type IS NULL AND m.file_name IS NULL
      FROM platform.communication_message_media m WHERE m.id = (:'a423_c5'::JSONB ->> 'mediaId')::UUID),
  'a retryable failure keeps the neutral descriptor and waits before the next attempt');
SELECT pg_temp.a423_assert((pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''suite-worker'', 60)', pg_temp.a423_id(1)))
    ->> 'claimed') = 'false', 'an item that waits is not claimed before its time');
-- The last attempt turns a retryable failure into a terminal one.
UPDATE platform_private.waha_media_archive_work SET available_at = clock_timestamp() - INTERVAL '1 second', attempt_count = max_attempts - 1
  WHERE id = (:'a423_c5'::JSONB ->> 'workId')::UUID;
SELECT pg_temp.a423_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''suite-worker'', 60)', pg_temp.a423_id(1))) AS a423_c6 \gset
SELECT pg_temp.a423_fin(:'a423_c6'::JSONB ->> 'workId', :'a423_c6'::JSONB ->> 'attemptId', 'retryable_error', 'network', NULL, NULL, NULL, 'NULL') AS a423_f6 \gset
SELECT pg_temp.a423_assert((:'a423_c6'::JSONB ->> 'attemptNumber')::INTEGER = (SELECT max_attempts FROM platform_private.waha_media_archive_work
    WHERE id = (:'a423_c6'::JSONB ->> 'workId')::UUID) AND (:'a423_f6'::JSONB ->> 'state') = 'terminal_error',
  'a retryable failure on the last attempt is terminal');

-- ---------------------------------------------------------------------------
-- 4. The existing read path serves the archived item, unchanged.
-- ---------------------------------------------------------------------------
SELECT conversation_id AS a423_conv FROM platform.communication_message_media WHERE id = :'a423_m1'::UUID \gset
SELECT pg_temp.a423_as(1, format('SELECT jsonb_agg(to_jsonb(p)) FROM platform.staff_conversation_message_page(%L, %L, 50) p',
  pg_temp.a423_id(1), :'a423_conv')) AS a423_page \gset
SELECT pg_temp.a423_assert(pg_temp.a423_err(:'a423_page'::JSONB) IS NULL
    AND jsonb_array_length(:'a423_page'::JSONB) >= 3
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(:'a423_page'::JSONB) r, jsonb_array_elements(r -> 'media') m
      WHERE m ->> 'id' = :'a423_m1' AND m ->> 'media_kind' = 'image' AND m ->> 'mime_type' = 'image/jpeg' AND m ->> 'file_name' = 'foto.jpg'
        AND m ->> 'archival_status' = 'archived')
    AND position('wazzup24' IN :'a423_page') = 0 AND position(:'a423_o1' IN :'a423_page') = 0 AND position('contentUri' IN :'a423_page') = 0,
  'the staff message page carries the descriptor of the archived photo and nothing of the link or the Storage name: ' || left(:'a423_page', 300));
SELECT pg_temp.a423_as(1, format('SELECT platform.grant_communication_media_download(%L, %L, %L)', pg_temp.a423_id(1), :'a423_m1', pg_temp.a423_id(8001))) AS a423_g1 \gset
SELECT pg_temp.a423_assert(pg_temp.a423_err(:'a423_g1'::JSONB) IS NULL AND (:'a423_g1'::JSONB ->> 'media_download_grant_id') IS NOT NULL,
  'a staff member who reads the chat gets the audited grant for the archived item: ' || :'a423_g1');
SELECT pg_temp.a423_svc(format('SELECT platform.consume_communication_media_download_grant(%L, %L)', :'a423_g1'::JSONB ->> 'media_download_grant_id',
  pg_temp.a423_id(8002))) AS a423_u1 \gset
SELECT pg_temp.a423_assert((:'a423_u1'::JSONB ->> 'object_name') = :'a423_o1' AND (:'a423_u1'::JSONB ->> 'bucket_id') = 'platform-whatsapp-media'
    AND (:'a423_u1'::JSONB ->> 'mime_type') = 'image/jpeg' AND (:'a423_u1'::JSONB ->> 'file_name') = 'foto.jpg',
  'the service signing authorisation names the object, type and file name: ' || :'a423_u1');
SELECT pg_temp.a423_assert(
  pg_temp.a423_err(pg_temp.a423_as(1, format('SELECT platform.grant_communication_media_download(%L, %L, %L)', pg_temp.a423_id(1),
    (:'a423_c5'::JSONB ->> 'mediaId'), pg_temp.a423_id(8003)))) = '42501'
  AND pg_temp.a423_err(pg_temp.a423_as(2, format('SELECT platform.grant_communication_media_download(%L, %L, %L)', pg_temp.a423_id(1), :'a423_m1', pg_temp.a423_id(8004)))) IS NOT NULL
  AND pg_temp.a423_err(pg_temp.a423_as(3, format('SELECT platform.grant_communication_media_download(%L, %L, %L)', pg_temp.a423_id(1), :'a423_m1', pg_temp.a423_id(8005)))) IS NOT NULL
  AND pg_temp.a423_err(pg_temp.a423_anon(format('SELECT platform.grant_communication_media_download(%L, %L, %L)', pg_temp.a423_id(1), :'a423_m1', pg_temp.a423_id(8006)))) IS NOT NULL,
  'a failed item, a member without the right, another organization''s admin and anon get no grant');

-- ---------------------------------------------------------------------------
-- 5. Old rows.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a423_assert(NOT EXISTS (SELECT 1 FROM platform.communication_message_media WHERE communication_message_id = pg_temp.a423_msg_id('m423-old'))
    AND (SELECT body_text LIKE '%откройте в WhatsApp продаж%' FROM platform.communication_messages WHERE id = pg_temp.a423_msg_id('m423-old')),
  'a message projected before the migration keeps its placeholder text and gets no media row');

SELECT 'A423_WAZZUP_MEDIA_SUITE_PASSED' AS a423_suite_marker;
ROLLBACK;
