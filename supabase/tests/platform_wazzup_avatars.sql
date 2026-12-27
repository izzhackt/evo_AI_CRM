\set ON_ERROR_STOP on
-- Boundary suite for migration 481: фото профиля собеседника в списке чатов CRM. Runs on the real chain right after 481
-- inside one transaction that is rolled back, with its own synthetic organizations, members and Wazzup elements: no Wazzup,
-- no WhatsApp, no network, no real person, number or picture. The service functions are called through the same
-- request.jwt.claims role gate the service path uses; the staff sessions are real custom_access_token_hook claims.
--
-- Proves:
--  1. posture: the table is closed to every API role under forced RLS; claim, finish and object are definers for
--     service_role only, the helpers for nobody; the staff reader is a definer in private with an invoker wrapper for
--     authenticated only; argument errors are 22023;
--  2. the queue: the webhook and the projection write nothing; claim remembers the newest link of each chat from projected
--     and needs_review events of the last 2 days (echoes and Instagram too, not a chat without a link, an older or a failed
--     event), gives the newest chat first, one lease at a time; the backfill call takes older chats and is idempotent;
--  3. the finish: a stale or foreign lease is refused; "stored" needs the exact Storage object with the same size and type;
--     a retry waits longer each time and stops at the fifth attempt; a refusal stops until a new link arrives; a new link
--     during a lease is not penalised; a replaced copy returns the previous object name; the same link changes nothing;
--  4. access: the staff reader names only stored chats of the member's organization that the member reads in full; another
--     organization, a member without the right, anon and service_role get nothing.
BEGIN;

SET LOCAL TIME ZONE 'UTC';
GRANT evo_ai_agent TO postgres WITH INHERIT FALSE, SET TRUE;

DO $a481_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a481_auth_role$;

\echo A481_WAZZUP_AVATARS_SUITE_START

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
CREATE FUNCTION pg_temp.a481_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT p_result ->> 'error'
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a481_id(INTEGER) TO authenticated, service_role, anon;

-- Fixture: org 1 (actor 1 system admin = the intake owner and reader, actor 2 a student-role member), org 2 (actor 3 admin).
CREATE TEMP TABLE a481_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a481_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'student', FALSE), (3, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a481_id(1), 'A481 Fictional organization', 'active'),
  (pg_temp.a481_id(2), 'A481 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a481_id(100 + n), 'a481-' || n || '@example.invalid', '{}'::JSONB FROM a481_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a481_id(200 + n), pg_temp.a481_id(100 + n), 'A481 Actor ' || n, 'active', 1 FROM a481_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a481_id(300 + a.n), pg_temp.a481_id(a.org), pg_temp.a481_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a481_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a481_id(300 + n) FROM a481_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a481_id(401), pg_temp.a481_id(1), 'organization', pg_temp.a481_id(1), 1),
  (pg_temp.a481_id(402), pg_temp.a481_id(2), 'organization', pg_temp.a481_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a481_id(1), pg_temp.a481_id(301), pg_temp.a481_id(401), 1, 1, TRUE, 'system', 'A481 synthetic scope', pg_temp.a481_id(601)),
  (pg_temp.a481_id(2), pg_temp.a481_id(303), pg_temp.a481_id(402), 1, 1, TRUE, 'system', 'A481 synthetic scope', pg_temp.a481_id(602));
INSERT INTO a481_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a481_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a481_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a481_actors a;
SELECT pg_temp.a481_assert((SELECT count(*) = 3 AND bool_and(claims IS NOT NULL AND claims::JSONB ? 'platform_membership_id') FROM a481_claims),
  'every fixture actor got real hook claims');

-- The Wazzup path: WhatsApp and Instagram bound, transport switched, elements persisted and projected by the real functions.
CREATE TEMP TABLE a481_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a481_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a481_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a481_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE FUNCTION pg_temp.a481_msg(p_id TEXT, p_chat TEXT, p_n INTEGER, p_avatar TEXT, p_extra JSONB DEFAULT '{}'::JSONB)
RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a481_id(9001)::TEXT, 'chatType', 'whatsapp', 'chatId', p_chat,
    'dateTime', pg_temp.a481_ts(p_n), 'type', 'text', 'isEcho', FALSE, 'text', 'Здравствуйте', 'status', 'inbound',
    'contact', jsonb_strip_nulls(jsonb_build_object('name', 'A481 Synthetic', 'avatarUri', p_avatar))) || p_extra
$$;
CREATE FUNCTION pg_temp.a481_ingest(p_elements JSONB[]) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_elements JSONB; v_result JSONB;
BEGIN
  SELECT jsonb_agg(jsonb_build_object('kind', 'message', 'element', item)) INTO v_elements FROM unnest(p_elements) AS item;
  v_result := pg_temp.a481_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a481_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF v_result ? 'error' THEN RAISE EXCEPTION 'A481 persist: %', v_result; END IF;
  v_result := pg_temp.a481_svc(format('SELECT platform.wazzup_projection_sweep_v1(%L, %L, 100)', pg_temp.a481_id(1), pg_temp.a481_id(301)));
  IF v_result ? 'error' THEN RAISE EXCEPTION 'A481 sweep: %', v_result; END IF;
  RETURN v_result;
END
$$;
SELECT pg_temp.a481_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0481'', %L, %L)',
  pg_temp.a481_id(1), pg_temp.a481_id(9001), repeat('b', 64), pg_temp.a481_id(7101))) AS a481_bind \gset
SELECT pg_temp.a481_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a481_id(1), pg_temp.a481_id(9001), clock_timestamp())) AS a481_obs \gset
SELECT pg_temp.a481_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', TRUE, TRUE, %L)',
  pg_temp.a481_id(1), pg_temp.a481_id(7102))) AS a481_cfg \gset
SELECT pg_temp.a481_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.a481_id(1), pg_temp.a481_id(9002), pg_temp.a481_id(7103))) AS a481_ig \gset
SELECT pg_temp.a481_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a481_id(1), pg_temp.a481_id(9002), clock_timestamp())) AS a481_obs_ig \gset
SELECT pg_temp.a481_assert(pg_temp.a481_err(:'a481_bind'::JSONB) IS NULL AND pg_temp.a481_err(:'a481_cfg'::JSONB) IS NULL
    AND pg_temp.a481_err(:'a481_ig'::JSONB) IS NULL,
  'fixture: channels bound and transport wazzup: ' || :'a481_bind' || :'a481_cfg' || :'a481_ig');

-- Chat A: an older and a newer link, then a message without one. Chat B: the link arrives on our own reply (echo). Chat C:
-- no link at all. Chat D: projected long ago. Chat E: waits for review. Chat F: failed. Chat G: Instagram.
SELECT pg_temp.a481_ingest(ARRAY[
  pg_temp.a481_msg('a-1', '996000000481', 1, 'https://store.wazzup24.com/a481/a-old'),
  pg_temp.a481_msg('a-2', '996000000481', 5, 'https://store.wazzup24.com/a481/a-new'),
  pg_temp.a481_msg('a-3', '996000000481', 6, NULL),
  pg_temp.a481_msg('b-1', '996000000482', 2, NULL),
  pg_temp.a481_msg('b-2', '996000000482', 7, 'https://store.wazzup24.com/a481/b',
    jsonb_build_object('isEcho', TRUE, 'status', 'sent')),
  pg_temp.a481_msg('c-1', '996000000483', 3, NULL),
  pg_temp.a481_msg('d-1', '996000000484', 4, 'https://store.wazzup24.com/a481/d'),
  pg_temp.a481_msg('e-1', '996000000485', 8, 'https://store.wazzup24.com/a481/e'),
  pg_temp.a481_msg('f-1', '996000000486', 9, 'https://store.wazzup24.com/a481/f'),
  pg_temp.a481_msg('g-1', 'a481.synthetic', 10, 'https://store.wazzup24.com/a481/g',
    jsonb_build_object('channelId', pg_temp.a481_id(9002)::TEXT, 'chatType', 'instagram'))
]) AS a481_ingested \gset

CREATE FUNCTION pg_temp.a481_conv(p_wazzup_id TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT pr.conversation_id FROM platform_private.wazzup_event_projections pr
  JOIN platform_private.provider_webhook_events e ON e.organization_id = pr.organization_id AND e.id = pr.event_id
  WHERE e.organization_id = pg_temp.a481_id(1) AND e.payload_id = p_wazzup_id AND e.event_type = 'message'
$$;
SELECT pg_temp.a481_assert((SELECT count(*) = 10 AND bool_and(state = 'projected' AND conversation_id IS NOT NULL)
    FROM platform_private.wazzup_event_projections WHERE organization_id = pg_temp.a481_id(1))
  AND pg_temp.a481_conv('a-1') = pg_temp.a481_conv('a-2') AND pg_temp.a481_conv('b-1') = pg_temp.a481_conv('b-2')
  AND (SELECT count(DISTINCT conversation_id) = 7 FROM platform_private.wazzup_event_projections
    WHERE organization_id = pg_temp.a481_id(1)),
  'fixture: ten messages of seven chats are projected: ' || :'a481_ingested');
UPDATE platform_private.wazzup_event_projections SET updated_at = clock_timestamp() - INTERVAL '3 days'
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('d-1');
UPDATE platform_private.wazzup_event_projections SET state = 'needs_review', last_code = 'identity_ambiguous'
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('e-1');
UPDATE platform_private.wazzup_event_projections SET state = 'failed'
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('f-1');

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a481_assert(
  (SELECT c.relrowsecurity AND c.relforcerowsecurity
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin', 'evo_ai_agent']) AS r(name)
        CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p(privilege)
        WHERE has_table_privilege(r.name, c.oid, p.privilege))
      AND NOT EXISTS (SELECT 1 FROM aclexplode(c.relacl) a WHERE a.grantee = 0)
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'platform_private' AND p.tablename = 'wazzup_contact_avatars')
   FROM pg_class c WHERE c.oid = 'platform_private.wazzup_contact_avatars'::REGCLASS),
  'posture: the avatar table is under forced RLS with no grant and no policy');
SELECT pg_temp.a481_assert(
  (SELECT count(*) = 3 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))
   FROM pg_proc p WHERE p.oid IN ('platform.claim_wazzup_avatar_fetch_v1(uuid,integer)'::REGPROCEDURE,
     'platform.finish_wazzup_avatar_fetch_v1(uuid,uuid,uuid,text,text,text,bigint)'::REGPROCEDURE,
     'platform.wazzup_avatar_object_v1(uuid,uuid)'::REGPROCEDURE)),
  'posture: claim, finish and object are definers with an empty search_path for service_role only');
SELECT pg_temp.a481_assert(
  (SELECT count(*) = 2 AND bool_and(p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))
   FROM pg_proc p WHERE p.oid IN ('platform_private.wazzup_avatar_enqueue(uuid,timestamptz)'::REGPROCEDURE,
     'platform_private.wazzup_avatar_object_name(uuid,text)'::REGPROCEDURE)),
  'posture: the enqueue and object name helpers are closed to every role');
SELECT pg_temp.a481_assert(
  (SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']::TEXT[]
   FROM pg_proc p WHERE p.oid = 'private.staff_conversation_avatars_v1(uuid,uuid[])'::REGPROCEDURE)
  AND (SELECT NOT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'sql')
   FROM pg_proc p WHERE p.oid = 'platform.staff_conversation_avatars_v1(uuid,uuid[])'::REGPROCEDURE)
  AND (SELECT count(*) = 2 AND bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))
   FROM pg_proc p WHERE p.oid IN ('private.staff_conversation_avatars_v1(uuid,uuid[])'::REGPROCEDURE,
     'platform.staff_conversation_avatars_v1(uuid,uuid[])'::REGPROCEDURE)),
  'posture: the staff reader is a stable definer behind an invoker wrapper, EXECUTE for authenticated only');

CREATE FUNCTION pg_temp.a481_calls() RETURNS TABLE (sql TEXT) LANGUAGE SQL AS $$
  VALUES
    (format('SELECT platform.claim_wazzup_avatar_fetch_v1(%L, 900)', pg_temp.a481_id(1))),
    (format('SELECT platform.finish_wazzup_avatar_fetch_v1(%L, %L, %L, ''refused'', ''x'', NULL, NULL)',
      pg_temp.a481_id(1), pg_temp.a481_id(7777), pg_temp.a481_id(7778))),
    (format('SELECT platform.wazzup_avatar_object_v1(%L, %L)', pg_temp.a481_id(1), pg_temp.a481_id(7777)))
$$;
SELECT pg_temp.a481_assert(
  (SELECT bool_and(pg_temp.a481_err(pg_temp.a481_call('authenticated', a.claims, c.sql)) = '42501'
      AND pg_temp.a481_err(pg_temp.a481_call('anon', '{"role":"anon"}', c.sql)) = '42501'
      AND pg_temp.a481_err(pg_temp.a481_call('service_role', NULL, c.sql)) = '42501'
      AND pg_temp.a481_err(pg_temp.a481_call('service_role', '{"role":"authenticated"}', c.sql)) = '42501'
      AND pg_temp.a481_err(pg_temp.a481_call('evo_ai_agent', NULL, c.sql)) = '42501')
   FROM pg_temp.a481_calls() c CROSS JOIN (SELECT claims FROM a481_claims WHERE actor = 1) a),
  'the service functions refuse authenticated, anon, service_role without the service claim and the AI agent role');
SELECT pg_temp.a481_assert(
  pg_temp.a481_err(pg_temp.a481_svc('SELECT platform.claim_wazzup_avatar_fetch_v1(NULL, 60)')) = '22023'
  AND pg_temp.a481_err(pg_temp.a481_svc(format('SELECT platform.claim_wazzup_avatar_fetch_v1(%L, 0)', pg_temp.a481_id(1)))) = '22023'
  AND pg_temp.a481_err(pg_temp.a481_svc(format('SELECT platform.claim_wazzup_avatar_fetch_v1(%L, 901)', pg_temp.a481_id(1)))) = '22023'
  AND pg_temp.a481_err(pg_temp.a481_svc(format('SELECT platform.wazzup_avatar_object_v1(%L, NULL)', pg_temp.a481_id(1)))) = '22023',
  'claim and object argument errors are 22023');
CREATE FUNCTION pg_temp.a481_fin(p_conversation UUID, p_lease TEXT, p_outcome TEXT, p_code TEXT, p_mime TEXT, p_size TEXT)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a481_svc(format('SELECT platform.finish_wazzup_avatar_fetch_v1(%L, %L, %L, %L, %L, %L, %L)', pg_temp.a481_id(1),
    p_conversation, p_lease, p_outcome, p_code, p_mime, p_size))
$$;
SELECT pg_temp.a481_assert(
  (SELECT bool_and(pg_temp.a481_err(pg_temp.a481_fin(pg_temp.a481_id(7777), pg_temp.a481_id(7778)::TEXT, f.outcome, f.code, f.mime, f.size)) = '22023')
   FROM (VALUES ('bogus', NULL, NULL, NULL), ('stored', NULL, NULL, '10'), ('stored', NULL, 'image/jpeg', NULL),
     ('stored', NULL, 'image/svg+xml', '10'), ('stored', NULL, 'image/jpeg', '0'), ('stored', NULL, 'image/jpeg', '1048577'),
     ('stored', 'x', 'image/jpeg', '10'), ('retry', NULL, NULL, NULL), ('retry', 'Bad Code!', NULL, NULL),
     ('refused', 'x', 'image/jpeg', NULL), ('refused', 'x', NULL, '10')) AS f(outcome, code, mime, size))
  AND pg_temp.a481_err(pg_temp.a481_fin(pg_temp.a481_id(7777), pg_temp.a481_id(7778)::TEXT, 'refused', 'x', NULL, NULL)) = '55000',
  'finish argument errors are 22023 and an unknown lease is 55000');

-- ---------------------------------------------------------------------------
-- 2. The queue.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a481_assert(NOT EXISTS (SELECT 1 FROM platform_private.wazzup_contact_avatars),
  'before the first claim there is no row: the webhook and the projection write none');
CREATE TEMP TABLE a481_claimed(i INTEGER PRIMARY KEY, c JSONB);
INSERT INTO a481_claimed
  SELECT i, pg_temp.a481_svc(format('SELECT platform.claim_wazzup_avatar_fetch_v1(%L, 900)', pg_temp.a481_id(1)))
  FROM generate_series(1, 5) AS i;
SELECT pg_temp.a481_assert(
  (SELECT array_agg(c ->> 'contentUri' ORDER BY i) FILTER (WHERE (c ->> 'claimed')::BOOLEAN) = ARRAY[
      'https://store.wazzup24.com/a481/g', 'https://store.wazzup24.com/a481/e', 'https://store.wazzup24.com/a481/b',
      'https://store.wazzup24.com/a481/a-new']
    AND (SELECT c FROM a481_claimed WHERE i = 5) = '{"claimed": false}'::JSONB FROM a481_claimed),
  'the newest link of each recent chat is claimed once, newest chat first (Instagram, review, echo, the newer link): '
    || (SELECT jsonb_agg(c ORDER BY i)::TEXT FROM a481_claimed));
SELECT pg_temp.a481_assert(
  (SELECT bool_and((c ->> 'conversationId')::UUID = pg_temp.a481_conv(expected.wazzup_id)
      AND c ->> 'leaseId' IS NOT NULL
      AND c ->> 'objectName' = substr(expected.hash, 1, 2) || '/' || substr(expected.hash, 3))
   FROM (VALUES (1, 'g-1'), (2, 'e-1'), (3, 'b-2'), (4, 'a-2')) AS wanted(i, wazzup_id)
   JOIN a481_claimed USING (i)
   CROSS JOIN LATERAL (SELECT wanted.wazzup_id, encode(sha256(convert_to((c ->> 'conversationId') || ':'
       || encode(sha256(convert_to(c ->> 'contentUri', 'UTF8')), 'hex'), 'UTF8')), 'hex') AS hash) AS expected),
  'a claim names the chat, a lease and the object name built from the chat and the link');
SELECT pg_temp.a481_assert(
  (SELECT count(*) = 4 AND bool_and(attempts = 1 AND lease_id IS NOT NULL AND lease_expires_at > clock_timestamp()
      AND stored_sha256 IS NULL) FROM platform_private.wazzup_contact_avatars WHERE organization_id = pg_temp.a481_id(1)),
  'four rows, leased once; no row for the chat without a link, the old and the failed event');
SELECT platform_private.wazzup_avatar_enqueue(pg_temp.a481_id(1), clock_timestamp() - INTERVAL '2 days') AS a481_again \gset
SELECT platform_private.wazzup_avatar_enqueue(pg_temp.a481_id(2), '-infinity') AS a481_other \gset
SELECT platform_private.wazzup_avatar_enqueue(pg_temp.a481_id(1), '-infinity') AS a481_backfill \gset
SELECT platform_private.wazzup_avatar_enqueue(pg_temp.a481_id(1), '-infinity') AS a481_backfill_again \gset
SELECT pg_temp.a481_assert(:a481_again = 0 AND :a481_other = 0 AND :a481_backfill = 1 AND :a481_backfill_again = 0,
  'the same window adds nothing, the backfill adds only the old chat, once');
SELECT pg_temp.a481_svc(format('SELECT platform.claim_wazzup_avatar_fetch_v1(%L, 900)', pg_temp.a481_id(1))) AS a481_d \gset
SELECT pg_temp.a481_assert((:'a481_d'::JSONB ->> 'contentUri') = 'https://store.wazzup24.com/a481/d',
  'the backfilled chat is claimed next: ' || :'a481_d');

-- The failed event has had its check. The later messages run the real sweep, which would retry and project it: keep it out.
UPDATE platform_private.wazzup_event_projections SET state = 'ignored'
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('f-1');

-- ---------------------------------------------------------------------------
-- 3. The finish.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a481_row(p_wazzup_id TEXT) RETURNS platform_private.wazzup_contact_avatars LANGUAGE SQL STABLE AS $$
  SELECT a FROM platform_private.wazzup_contact_avatars a
  WHERE a.organization_id = pg_temp.a481_id(1) AND a.conversation_id = pg_temp.a481_conv(p_wazzup_id)
$$;
CREATE FUNCTION pg_temp.a481_claim() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a481_svc(format('SELECT platform.claim_wazzup_avatar_fetch_v1(%L, 900)', pg_temp.a481_id(1)))
$$;
-- Chat A: stored only with the exact object.
SELECT c ->> 'leaseId' AS a481_a_lease, c ->> 'objectName' AS a481_a_object FROM a481_claimed WHERE i = 4 \gset
SELECT COALESCE(pg_temp.a481_err(pg_temp.a481_fin(pg_temp.a481_conv('a-1'), pg_temp.a481_id(7779)::TEXT, 'refused', 'x', NULL, NULL)), 'ok') AS a481_foreign \gset
SELECT COALESCE(pg_temp.a481_err(pg_temp.a481_fin(pg_temp.a481_conv('a-1'), :'a481_a_lease', 'stored', NULL, 'image/jpeg', '1234')), 'ok') AS a481_missing \gset
SELECT pg_temp.a481_assert(:'a481_foreign' = '55000' AND :'a481_missing' = '55000'
    AND (pg_temp.a481_row('a-1')).lease_id::TEXT = :'a481_a_lease' AND (pg_temp.a481_row('a-1')).attempts = 1
    AND (pg_temp.a481_row('a-1')).stored_sha256 IS NULL,
  'a foreign lease and "stored" without the object are refused and change nothing');
INSERT INTO storage.objects (bucket_id, name, metadata)
VALUES ('platform-whatsapp-media', :'a481_a_object', jsonb_build_object('size', 1234, 'mimetype', 'image/jpeg'));
SELECT COALESCE(pg_temp.a481_err(pg_temp.a481_fin(pg_temp.a481_conv('a-1'), :'a481_a_lease', 'stored', NULL, 'image/jpeg', '1235')), 'ok') AS a481_size \gset
SELECT COALESCE(pg_temp.a481_err(pg_temp.a481_fin(pg_temp.a481_conv('a-1'), :'a481_a_lease', 'stored', NULL, 'image/png', '1234')), 'ok') AS a481_type \gset
SELECT pg_temp.a481_assert(:'a481_size' = '55000' AND :'a481_type' = '55000' AND (pg_temp.a481_row('a-1')).stored_sha256 IS NULL,
  'a wrong size or type against the Storage object is refused');
SELECT pg_temp.a481_fin(pg_temp.a481_conv('a-1'), :'a481_a_lease', 'stored', NULL, 'image/jpeg', '1234') AS a481_a_stored \gset
SELECT pg_temp.a481_assert(:'a481_a_stored'::JSONB = '{"state": "stored", "previousObjectName": null}'::JSONB
    AND (pg_temp.a481_row('a-1')).object_name = :'a481_a_object' AND (pg_temp.a481_row('a-1')).mime_type = 'image/jpeg'
    AND (pg_temp.a481_row('a-1')).stored_sha256 = (pg_temp.a481_row('a-1')).source_sha256
    AND (pg_temp.a481_row('a-1')).lease_id IS NULL,
  'stored: the copy is remembered and the lease is closed: ' || :'a481_a_stored');
SELECT pg_temp.a481_assert(pg_temp.a481_err(pg_temp.a481_fin(pg_temp.a481_conv('a-1'), :'a481_a_lease', 'stored', NULL, 'image/jpeg', '1234')) = '55000',
  'a finished lease cannot be used again');
SELECT pg_temp.a481_assert(pg_temp.a481_svc(format('SELECT platform.wazzup_avatar_object_v1(%L, %L)', pg_temp.a481_id(1),
      pg_temp.a481_conv('a-1'))) = jsonb_build_object('objectName', :'a481_a_object', 'mimeType', 'image/jpeg',
      'version', left((pg_temp.a481_row('a-1')).stored_sha256, 16))
    AND pg_temp.a481_svc(format('SELECT platform.wazzup_avatar_object_v1(%L, %L)', pg_temp.a481_id(1), pg_temp.a481_conv('b-2'))) = 'null'::JSONB
    AND pg_temp.a481_svc(format('SELECT platform.wazzup_avatar_object_v1(%L, %L)', pg_temp.a481_id(2), pg_temp.a481_conv('a-1'))) = 'null'::JSONB,
  'the object reader gives the stored copy only, within its organization');

-- Chat E: retry waits, then counts attempts up to the fifth.
SELECT c ->> 'leaseId' AS a481_e_lease FROM a481_claimed WHERE i = 2 \gset
SELECT pg_temp.a481_fin(pg_temp.a481_conv('e-1'), :'a481_e_lease', 'retry', 'timeout', NULL, NULL) AS a481_e1 \gset
SELECT pg_temp.a481_assert((:'a481_e1'::JSONB ->> 'state') = 'retry' AND (pg_temp.a481_row('e-1')).attempts = 1
    AND (pg_temp.a481_row('e-1')).last_code = 'timeout' AND (pg_temp.a481_row('e-1')).lease_id IS NULL
    AND (pg_temp.a481_row('e-1')).available_at BETWEEN clock_timestamp() + INTERVAL '4 minutes' AND clock_timestamp() + INTERVAL '5 minutes'
    AND pg_temp.a481_claim() = '{"claimed": false}'::JSONB,
  'a retry waits 5 minutes: ' || :'a481_e1');
UPDATE platform_private.wazzup_contact_avatars SET available_at = clock_timestamp()
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('e-1');
SELECT pg_temp.a481_claim() AS a481_e2 \gset
SELECT pg_temp.a481_fin(pg_temp.a481_conv('e-1'), :'a481_e2'::JSONB ->> 'leaseId', 'retry', 'timeout', NULL, NULL) AS a481_e2f \gset
SELECT pg_temp.a481_assert((:'a481_e2'::JSONB ->> 'conversationId')::UUID = pg_temp.a481_conv('e-1')
    AND (pg_temp.a481_row('e-1')).attempts = 2
    AND (pg_temp.a481_row('e-1')).available_at BETWEEN clock_timestamp() + INTERVAL '9 minutes' AND clock_timestamp() + INTERVAL '10 minutes',
  'the second retry waits 10 minutes: ' || :'a481_e2' || :'a481_e2f');
UPDATE platform_private.wazzup_contact_avatars SET attempts = 4, available_at = clock_timestamp()
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('e-1');
SELECT pg_temp.a481_claim() AS a481_e5 \gset
SELECT pg_temp.a481_fin(pg_temp.a481_conv('e-1'), :'a481_e5'::JSONB ->> 'leaseId', 'retry', 'timeout', NULL, NULL) AS a481_e5f \gset
UPDATE platform_private.wazzup_contact_avatars SET available_at = clock_timestamp()
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('e-1');
SELECT pg_temp.a481_claim() AS a481_e_after \gset
SELECT pg_temp.a481_assert((:'a481_e5f'::JSONB ->> 'state') = 'refused' AND (pg_temp.a481_row('e-1')).attempts = 5
    AND :'a481_e_after'::JSONB = '{"claimed": false}'::JSONB,
  'the fifth failure stops: ' || :'a481_e5f' || :'a481_e_after');

-- Chat B: a refusal stops until a new link; the same link again changes nothing, a new one starts over.
SELECT c ->> 'leaseId' AS a481_b_lease FROM a481_claimed WHERE i = 3 \gset
SELECT pg_temp.a481_fin(pg_temp.a481_conv('b-2'), :'a481_b_lease', 'refused', 'unsupported-type', NULL, NULL) AS a481_bf \gset
UPDATE platform_private.wazzup_contact_avatars SET available_at = clock_timestamp()
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('b-2');
SELECT pg_temp.a481_claim() AS a481_b_after \gset
SELECT pg_temp.a481_assert((:'a481_bf'::JSONB ->> 'state') = 'refused' AND (pg_temp.a481_row('b-2')).attempts = 5
    AND :'a481_b_after'::JSONB = '{"claimed": false}'::JSONB, 'a refused link is not tried again: ' || :'a481_bf' || :'a481_b_after');
SELECT pg_temp.a481_ingest(ARRAY[pg_temp.a481_msg('b-3', '996000000482', 20, 'https://store.wazzup24.com/a481/b')]) AS a481_b3 \gset
SELECT pg_temp.a481_claim() AS a481_b_same \gset
SELECT pg_temp.a481_assert(:'a481_b_same'::JSONB = '{"claimed": false}'::JSONB AND (pg_temp.a481_row('b-2')).attempts = 5
    AND (SELECT e.payload_id = 'b-3' FROM platform_private.provider_webhook_events e
      WHERE e.id = (pg_temp.a481_row('b-2')).source_event_id),
  'the same link in a newer message keeps the attempts: ' || :'a481_b_same');
SELECT pg_temp.a481_ingest(ARRAY[pg_temp.a481_msg('b-4', '996000000482', 21, 'https://store.wazzup24.com/a481/b-new')]) AS a481_b4 \gset
SELECT pg_temp.a481_claim() AS a481_b_new \gset
SELECT pg_temp.a481_assert((:'a481_b_new'::JSONB ->> 'contentUri') = 'https://store.wazzup24.com/a481/b-new'
    AND (pg_temp.a481_row('b-2')).attempts = 1, 'a new link starts over: ' || :'a481_b_new');

-- Chat G: an expired lease is taken again and the old lease is dead.
SELECT c ->> 'leaseId' AS a481_g_lease FROM a481_claimed WHERE i = 1 \gset
UPDATE platform_private.wazzup_contact_avatars SET lease_expires_at = clock_timestamp() - INTERVAL '1 second'
  WHERE organization_id = pg_temp.a481_id(1) AND conversation_id = pg_temp.a481_conv('g-1');
SELECT pg_temp.a481_claim() AS a481_g2 \gset
SELECT pg_temp.a481_assert((:'a481_g2'::JSONB ->> 'conversationId')::UUID = pg_temp.a481_conv('g-1')
    AND (:'a481_g2'::JSONB ->> 'leaseId') <> :'a481_g_lease' AND (pg_temp.a481_row('g-1')).attempts = 2
    AND pg_temp.a481_err(pg_temp.a481_fin(pg_temp.a481_conv('g-1'), :'a481_g_lease', 'refused', 'late', NULL, NULL)) = '55000',
  'an expired lease is claimed again and can no longer finish: ' || :'a481_g2');

-- Chat A again: a new link during a lease is not penalised by the old lease, and the replaced copy is named.
SELECT pg_temp.a481_ingest(ARRAY[pg_temp.a481_msg('a-4', '996000000481', 30, 'https://store.wazzup24.com/a481/a-next')]) AS a481_a4 \gset
SELECT pg_temp.a481_claim() AS a481_next \gset
SELECT pg_temp.a481_ingest(ARRAY[pg_temp.a481_msg('a-5', '996000000481', 31, 'https://store.wazzup24.com/a481/a-last')]) AS a481_a5 \gset
SELECT platform_private.wazzup_avatar_enqueue(pg_temp.a481_id(1), '-infinity') AS a481_during \gset
SELECT pg_temp.a481_assert(:a481_during = 1 AND (pg_temp.a481_row('a-1')).lease_id IS NOT NULL AND (pg_temp.a481_row('a-1')).attempts = 0,
  'the newer link is remembered while the older one is leased');
SELECT pg_temp.a481_fin(pg_temp.a481_conv('a-1'), :'a481_next'::JSONB ->> 'leaseId', 'refused', 'link-unavailable', NULL, NULL) AS a481_nf \gset
SELECT pg_temp.a481_assert((pg_temp.a481_row('a-1')).attempts = 0 AND (pg_temp.a481_row('a-1')).last_code IS NULL,
  'the failure of the old link does not mark the new one: ' || :'a481_nf');
SELECT pg_temp.a481_claim() AS a481_last \gset
SELECT pg_temp.a481_assert((:'a481_last'::JSONB ->> 'contentUri') = 'https://store.wazzup24.com/a481/a-last',
  'the newest link is claimed at once: ' || :'a481_last');
INSERT INTO storage.objects (bucket_id, name, metadata)
VALUES ('platform-whatsapp-media', :'a481_last'::JSONB ->> 'objectName', jsonb_build_object('size', 99, 'mimetype', 'image/webp'));
SELECT pg_temp.a481_fin(pg_temp.a481_conv('a-1'), :'a481_last'::JSONB ->> 'leaseId', 'stored', NULL, 'image/webp', '99') AS a481_replaced \gset
SELECT pg_temp.a481_assert((:'a481_replaced'::JSONB ->> 'state') = 'stored'
    AND (:'a481_replaced'::JSONB ->> 'previousObjectName') = :'a481_a_object'
    AND (pg_temp.a481_row('a-1')).object_name = (:'a481_last'::JSONB ->> 'objectName'),
  'a replaced copy returns the previous object name: ' || :'a481_replaced');

-- ---------------------------------------------------------------------------
-- 4. What staff see.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a481_reader(p_org UUID, p_ids UUID[]) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT format('SELECT COALESCE(jsonb_agg(to_jsonb(r)), ''[]''::JSONB) FROM platform.staff_conversation_avatars_v1(%L, %L::uuid[]) r',
    p_org, p_ids)
$$;
CREATE TEMP TABLE a481_ids(ids UUID[]);
INSERT INTO a481_ids SELECT array_agg(DISTINCT conversation_id) || pg_temp.a481_id(7777)
  FROM platform_private.wazzup_event_projections WHERE organization_id = pg_temp.a481_id(1);
GRANT SELECT ON a481_ids TO authenticated;
SELECT pg_temp.a481_as(1, pg_temp.a481_reader(pg_temp.a481_id(1), (SELECT ids FROM a481_ids))) AS a481_seen \gset
SELECT pg_temp.a481_assert(:'a481_seen'::JSONB = jsonb_build_array(jsonb_build_object('conversation_id', pg_temp.a481_conv('a-1'),
      'version', left((pg_temp.a481_row('a-1')).stored_sha256, 16))),
  'only the chat with a stored copy, by id and version, nothing else: ' || :'a481_seen');
SELECT pg_temp.a481_assert(
  pg_temp.a481_as(3, pg_temp.a481_reader(pg_temp.a481_id(2), (SELECT ids FROM a481_ids))) = '[]'::JSONB
  AND pg_temp.a481_err(pg_temp.a481_as(3, pg_temp.a481_reader(pg_temp.a481_id(1), (SELECT ids FROM a481_ids)))) = '42501'
  AND pg_temp.a481_err(pg_temp.a481_as(2, pg_temp.a481_reader(pg_temp.a481_id(1), (SELECT ids FROM a481_ids)))) = '42501'
  AND pg_temp.a481_err(pg_temp.a481_call('anon', '{"role":"anon"}', pg_temp.a481_reader(pg_temp.a481_id(1), (SELECT ids FROM a481_ids)))) = '42501'
  AND pg_temp.a481_err(pg_temp.a481_svc(pg_temp.a481_reader(pg_temp.a481_id(1), (SELECT ids FROM a481_ids)))) = '42501',
  'another organization, a member without the right, anon and service_role get nothing');
SELECT pg_temp.a481_assert(
  pg_temp.a481_err(pg_temp.a481_as(1, pg_temp.a481_reader(pg_temp.a481_id(1), ARRAY[]::UUID[]))) = '22023'
  AND pg_temp.a481_err(pg_temp.a481_as(1, pg_temp.a481_reader(pg_temp.a481_id(1), ARRAY[NULL]::UUID[]))) = '22023'
  AND pg_temp.a481_err(pg_temp.a481_as(1, pg_temp.a481_reader(pg_temp.a481_id(1),
    ARRAY(SELECT pg_temp.a481_id(n) FROM generate_series(1, 102) AS n)))) = '22023',
  '0, NULL and 102 ids are refused');

SELECT 'A481_WAZZUP_AVATARS_SUITE_PASSED' AS a481_result;
ROLLBACK;
