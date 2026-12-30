\set ON_ERROR_STOP on
-- Boundary suite for migration 509: фото лида на карточке воронки. Runs on the real chain right after 509 inside one
-- transaction that is rolled back, with its own synthetic organizations, members and Wazzup elements: no Wazzup, no
-- WhatsApp, no network, no real person, number or picture. Staff sessions are real custom_access_token_hook claims.
--
-- Proves:
--  1. posture: a stable definer in private behind an invoker wrapper, EXECUTE for authenticated only; bad arguments 22023;
--  2. what comes back: one row per lead that has a chat with a stored copy (the newest such chat), only for requested leads,
--     only when the chat belongs to the lead's client; a chat without a copy gives nothing; Instagram counts;
--  3. access: as in Inbox — a sales employee reads every chat of the sales queue (492), even with the own scope; a member
--     who does not work in sales sees only the own chat; no chat right, another organization, anon and service_role: nothing.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $a509_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a509_auth_role$;

\echo A509_LEAD_AVATARS_SUITE_START

CREATE FUNCTION pg_temp.a509_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('50700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a509_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A509: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a509_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a509_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a509_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a509_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT p_result ->> 'error'
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a509_id(INTEGER), pg_temp.a509_assert(BOOLEAN, TEXT) TO authenticated, anon, service_role;

-- Fixture: org 1 - actor 1 system admin (intake), 2 staff outside sales who reads the own chats, 3 sales with the whole
-- organization, 4 staff who reads leads but no chats, 6 sales with own scope. Org 2 - actor 5 system admin.
CREATE TEMP TABLE a509_actors(n INTEGER, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO a509_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (3, 1, NULL), (4, 1, NULL), (5, 2, 'admin'), (6, 1, NULL);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a509_id(1), 'A509 Fictional organization', 'active'),
  (pg_temp.a509_id(2), 'A509 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a509_id(100 + n), 'a509-' || n || '@example.invalid', '{}'::JSONB FROM a509_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a509_id(200 + n), pg_temp.a509_id(100 + n), 'A509 Actor ' || n, 'active', 1 FROM a509_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a509_id(300 + a.n), pg_temp.a509_id(a.org), pg_temp.a509_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a509_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.a509_id(301), pg_temp.a509_id(305));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a509_id(401), pg_temp.a509_id(1), 'organization', pg_temp.a509_id(1), 1),
  (pg_temp.a509_id(402), pg_temp.a509_id(2), 'organization', pg_temp.a509_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a509_id(1), pg_temp.a509_id(301), pg_temp.a509_id(401), 1, 1, TRUE, 'system', 'A509 synthetic scope', pg_temp.a509_id(601)),
  (pg_temp.a509_id(2), pg_temp.a509_id(305), pg_temp.a509_id(402), 1, 1, TRUE, 'system', 'A509 synthetic scope', pg_temp.a509_id(602));

CREATE TEMP TABLE a509_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a509_roles VALUES
  (pg_temp.a509_id(1101), 'Sales', '["client.read","communication.read.full","communication.read.summary","lead.read","lead.sales.workflow.manage","staff.task.read"]', 1110),
  (pg_temp.a509_id(1102), 'Own chats', '["client.read","communication.read.full","communication.read.summary","lead.read","staff.task.read"]', 1120),
  (pg_temp.a509_id(1103), 'No chats', '["client.read","lead.read","staff.task.read"]', 1130);
CREATE TEMP TABLE a509_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a509_grants VALUES
  (302, pg_temp.a509_id(1102), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
  (306, pg_temp.a509_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
  (303, pg_temp.a509_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a509_id(1), 'resourceKind', NULL)),
  (304, pg_temp.a509_id(1103), jsonb_build_object('kind', 'organization', 'key', pg_temp.a509_id(1), 'resourceKind', NULL));
CREATE TEMP TABLE a509_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a509_id(1);
GRANT SELECT ON a509_roles, a509_grants, a509_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a509_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a509_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a509_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a509_admin_setup';
SET LOCAL ROLE authenticated;
DO $a509_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a509_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a509_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A509 ' || r.label, 'description', 'Migration 509 synthetic role',
        'permissionKeys', r.keys), 'A509 create role', pg_temp.a509_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a509_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a509_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A509 publish role', pg_temp.a509_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a509_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a509_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a509_id(1), pg_temp.a509_id(m),
      (SELECT access_version FROM a509_versions WHERE membership_id = pg_temp.a509_id(m)), items, bindings,
      'A509 grant roles', pg_temp.a509_id(2000 + m));
  END LOOP;
END
$a509_roles$;
RESET ROLE;
UPDATE a509_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a509_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a509_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
CREATE TEMP TABLE a509_claims AS SELECT n, claims FROM a509_actors;
GRANT SELECT ON a509_claims TO authenticated;
CREATE FUNCTION pg_temp.a509_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a509_call('authenticated', (SELECT claims FROM a509_claims WHERE n = p_actor), p_sql)
$$;

-- The Wazzup path: five chats arrive, each new one gets its own client and lead (no rotation, so nobody owns them).
CREATE TEMP TABLE a509_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a509_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a509_msg(p_id TEXT, p_channel UUID, p_type TEXT, p_chat TEXT, p_n INTEGER) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object('messageId', p_id, 'channelId', p_channel::TEXT, 'chatType', p_type, 'chatId', p_chat,
    'dateTime', to_char((SELECT t0 FROM a509_clock) + p_n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'type', 'text', 'isEcho', FALSE, 'text', 'Здравствуйте', 'status', 'inbound')
$$;
CREATE FUNCTION pg_temp.a509_ingest(p_message JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID; v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message));
BEGIN
  r := pg_temp.a509_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a509_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'A509 persist: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a509_id(1) AND e.provider = 'wazzup' AND e.payload_id = p_message ->> 'messageId';
  r := pg_temp.a509_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a509_id(1), v_event,
    pg_temp.a509_id(301), gen_random_uuid()));
  IF r ->> 'outcome' IS DISTINCT FROM 'projected' THEN RAISE EXCEPTION 'A509 project: %', r; END IF;
END
$$;
CREATE FUNCTION pg_temp.a509_conv(p_message_id TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT pr.conversation_id FROM platform_private.wazzup_event_projections pr
  JOIN platform_private.provider_webhook_events e ON e.organization_id = pr.organization_id AND e.id = pr.event_id
  WHERE e.organization_id = pg_temp.a509_id(1) AND e.payload_id = p_message_id
$$;
CREATE FUNCTION pg_temp.a509_lead(p_message_id TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT c.canonical_lead_id FROM platform.communication_conversations c WHERE c.id = pg_temp.a509_conv(p_message_id)
$$;

SELECT pg_temp.a509_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0507'', %L, %L)',
  pg_temp.a509_id(1), pg_temp.a509_id(9001), repeat('d', 64), pg_temp.a509_id(801))) AS a509_bind \gset
SELECT pg_temp.a509_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a509_id(1), pg_temp.a509_id(9001), clock_timestamp())) AS a509_obs \gset
SELECT pg_temp.a509_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a509_id(1), pg_temp.a509_id(802))) AS a509_cfg \gset
SELECT pg_temp.a509_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.a509_id(1), pg_temp.a509_id(9002), pg_temp.a509_id(803))) AS a509_ig \gset
SELECT pg_temp.a509_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a509_id(1), pg_temp.a509_id(9002), clock_timestamp())) AS a509_obs_ig \gset
SELECT pg_temp.a509_assert(:'a509_cfg'::JSONB ->> 'transport' = 'wazzup', 'fixture: transport wazzup: ' || :'a509_cfg');

SELECT pg_temp.a509_ingest(pg_temp.a509_msg('a-1', pg_temp.a509_id(9001), 'whatsapp', '996000005071', 1));
SELECT pg_temp.a509_ingest(pg_temp.a509_msg('b-1', pg_temp.a509_id(9001), 'whatsapp', '996000005072', 2));
SELECT pg_temp.a509_ingest(pg_temp.a509_msg('c-1', pg_temp.a509_id(9001), 'whatsapp', '996000005073', 3));
SELECT pg_temp.a509_ingest(pg_temp.a509_msg('d-1', pg_temp.a509_id(9002), 'instagram', 'a509.synthetic', 4));
SELECT pg_temp.a509_ingest(pg_temp.a509_msg('e-1', pg_temp.a509_id(9001), 'whatsapp', '996000005075', 5));
SELECT pg_temp.a509_assert((SELECT count(DISTINCT pg_temp.a509_lead(m)) = 5 AND bool_and(pg_temp.a509_lead(m) IS NOT NULL)
  FROM unnest(ARRAY['a-1', 'b-1', 'c-1', 'd-1', 'e-1']) AS m), 'fixture: five chats, five leads');

-- Chat A is member 2's, chat B is member 3's, the rest stay with the admin. Chat C has no photo. Chats A, B, D, E have one.
SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations SET responsible_sales_membership_id = pg_temp.a509_id(302)
  WHERE id = pg_temp.a509_conv('a-1');
UPDATE platform.communication_conversations SET responsible_sales_membership_id = pg_temp.a509_id(303)
  WHERE id = pg_temp.a509_conv('b-1');
SET LOCAL session_replication_role = origin;
INSERT INTO platform_private.wazzup_contact_avatars (organization_id, conversation_id, source_event_id, source_sha256,
  source_at, stored_sha256, object_name, mime_type)
SELECT pg_temp.a509_id(1), pg_temp.a509_conv(m), e.id, encode(sha256(convert_to(m, 'UTF8')), 'hex'), clock_timestamp(),
  encode(sha256(convert_to(m, 'UTF8')), 'hex'), 'ab/' || substr(encode(sha256(convert_to(m, 'UTF8')), 'hex'), 1, 62), 'image/jpeg'
FROM unnest(ARRAY['a-1', 'b-1', 'd-1', 'e-1']) AS m
JOIN platform_private.provider_webhook_events e ON e.organization_id = pg_temp.a509_id(1) AND e.payload_id = m;
CREATE FUNCTION pg_temp.a509_version(p_message_id TEXT) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT left(a.stored_sha256, 16) FROM platform_private.wazzup_contact_avatars a
  WHERE a.organization_id = pg_temp.a509_id(1) AND a.conversation_id = pg_temp.a509_conv(p_message_id)
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a509_assert(
  (SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']::TEXT[]
   FROM pg_proc p WHERE p.oid = 'private.staff_lead_avatars_v1(uuid,uuid[])'::REGPROCEDURE)
  AND (SELECT NOT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'sql')
   FROM pg_proc p WHERE p.oid = 'platform.staff_lead_avatars_v1(uuid,uuid[])'::REGPROCEDURE)
  AND (SELECT count(*) = 2 AND bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))
   FROM pg_proc p WHERE p.oid IN ('private.staff_lead_avatars_v1(uuid,uuid[])'::REGPROCEDURE,
     'platform.staff_lead_avatars_v1(uuid,uuid[])'::REGPROCEDURE)),
  'posture: a stable definer behind an invoker wrapper, EXECUTE for authenticated only');

CREATE FUNCTION pg_temp.a509_reader(p_org UUID, p_ids UUID[]) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT format('SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.lead_id), ''[]''::JSONB) FROM platform.staff_lead_avatars_v1(%L, %L::uuid[]) r',
    p_org, p_ids)
$$;
-- Every lead of the fixture plus a stranger: {a, b, c, d, e, unknown}.
CREATE TEMP TABLE a509_ids(ids UUID[]);
INSERT INTO a509_ids SELECT array_agg(pg_temp.a509_lead(m)) || pg_temp.a509_id(7777)
  FROM unnest(ARRAY['a-1', 'b-1', 'c-1', 'd-1', 'e-1']) AS m;
GRANT SELECT ON a509_ids TO authenticated;
-- What a reader should get for the named chats: one row per lead, sorted by lead id like the reader.
CREATE FUNCTION pg_temp.a509_expected(p_messages TEXT[]) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('lead_id', pg_temp.a509_lead(m), 'conversation_id', pg_temp.a509_conv(m),
    'version', pg_temp.a509_version(m)) ORDER BY pg_temp.a509_lead(m)), '[]'::JSONB) FROM unnest(p_messages) AS m
$$;

-- ---------------------------------------------------------------------------
-- 2. What comes back and 3. who gets it.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a509_as(3, pg_temp.a509_reader(pg_temp.a509_id(1), (SELECT ids FROM a509_ids))) AS a509_all \gset
SELECT pg_temp.a509_assert(:'a509_all'::JSONB = pg_temp.a509_expected(ARRAY['a-1', 'b-1', 'd-1', 'e-1']),
  'organization scope: every chat with a photo, Instagram too, none for the chat without a copy or an unknown lead: ' || :'a509_all');
SELECT pg_temp.a509_as(2, pg_temp.a509_reader(pg_temp.a509_id(1), (SELECT ids FROM a509_ids))) AS a509_own \gset
SELECT pg_temp.a509_assert(:'a509_own'::JSONB = pg_temp.a509_expected(ARRAY['a-1']),
  'outside sales, own scope: only the photo of the own chat: ' || :'a509_own');
SELECT pg_temp.a509_as(6, pg_temp.a509_reader(pg_temp.a509_id(1), (SELECT ids FROM a509_ids))) AS a509_seller \gset
SELECT pg_temp.a509_assert(:'a509_seller'::JSONB = pg_temp.a509_expected(ARRAY['a-1', 'b-1', 'd-1', 'e-1']),
  'sales, own scope: every chat of the sales queue, as in Inbox (492): ' || :'a509_seller');
SELECT pg_temp.a509_as(3, pg_temp.a509_reader(pg_temp.a509_id(1), ARRAY[pg_temp.a509_lead('b-1')])) AS a509_one \gset
SELECT pg_temp.a509_assert(:'a509_one'::JSONB = pg_temp.a509_expected(ARRAY['b-1']),
  'only the leads that were asked for: ' || :'a509_one');

SELECT pg_temp.a509_assert(
  pg_temp.a509_err(pg_temp.a509_as(4, pg_temp.a509_reader(pg_temp.a509_id(1), (SELECT ids FROM a509_ids)))) = '42501'
  AND pg_temp.a509_as(5, pg_temp.a509_reader(pg_temp.a509_id(2), (SELECT ids FROM a509_ids))) = '[]'::JSONB
  AND pg_temp.a509_err(pg_temp.a509_as(5, pg_temp.a509_reader(pg_temp.a509_id(1), (SELECT ids FROM a509_ids)))) = '42501'
  AND pg_temp.a509_err(pg_temp.a509_call('anon', '{"role":"anon"}', pg_temp.a509_reader(pg_temp.a509_id(1), (SELECT ids FROM a509_ids)))) = '42501'
  AND pg_temp.a509_err(pg_temp.a509_svc(pg_temp.a509_reader(pg_temp.a509_id(1), (SELECT ids FROM a509_ids)))) = '42501',
  'no chat right, another organization, anon and service_role get nothing');
SELECT pg_temp.a509_assert(
  pg_temp.a509_err(pg_temp.a509_as(3, pg_temp.a509_reader(pg_temp.a509_id(1), ARRAY[]::UUID[]))) = '22023'
  AND pg_temp.a509_err(pg_temp.a509_as(3, pg_temp.a509_reader(pg_temp.a509_id(1), ARRAY[NULL]::UUID[]))) = '22023'
  AND pg_temp.a509_err(pg_temp.a509_as(3, pg_temp.a509_reader(pg_temp.a509_id(1),
    ARRAY(SELECT pg_temp.a509_id(n) FROM generate_series(1, 501) AS n)))) = '22023'
  AND pg_temp.a509_as(3, pg_temp.a509_reader(pg_temp.a509_id(1),
    ARRAY(SELECT pg_temp.a509_id(n) FROM generate_series(1, 500) AS n))) = '[]'::JSONB,
  '0, NULL and 501 ids are refused, 500 are read');

-- A chat linked to a lead of another client must not give that lead a face.
SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations SET canonical_lead_id = pg_temp.a509_lead('c-1') WHERE id = pg_temp.a509_conv('b-1');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a509_as(3, pg_temp.a509_reader(pg_temp.a509_id(1),
  ARRAY(SELECT l.id FROM platform.leads l WHERE l.organization_id = pg_temp.a509_id(1)))) AS a509_wrong \gset
SELECT pg_temp.a509_assert(NOT (:'a509_wrong'::JSONB @> jsonb_build_array(jsonb_build_object('conversation_id', pg_temp.a509_conv('b-1')))),
  'a chat of another client gives no photo to the lead: ' || :'a509_wrong');

-- One lead, two chats of its client: the chat updated last wins; if the member may not read it, the older one is used.
SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations c SET canonical_lead_id = pg_temp.a509_lead('a-1'),
  canonical_client_id = (SELECT l.client_id FROM platform.leads l WHERE l.id = pg_temp.a509_lead('a-1')),
  updated_at = clock_timestamp() + INTERVAL '1 hour'
WHERE c.id = pg_temp.a509_conv('e-1');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a509_as(3, pg_temp.a509_reader(pg_temp.a509_id(1), ARRAY[pg_temp.a509_lead('a-1')])) AS a509_two \gset
SELECT pg_temp.a509_assert((:'a509_two'::JSONB #>> '{0,conversation_id}')::UUID = pg_temp.a509_conv('e-1'),
  'the newest chat of the lead wins: ' || :'a509_two');
SELECT pg_temp.a509_as(2, pg_temp.a509_reader(pg_temp.a509_id(1), ARRAY[pg_temp.a509_lead('a-1')])) AS a509_older \gset
SELECT pg_temp.a509_assert((:'a509_older'::JSONB #>> '{0,conversation_id}')::UUID = pg_temp.a509_conv('a-1'),
  'a chat the member may not read is skipped for the older one: ' || :'a509_older');

SELECT 'A509_LEAD_AVATARS_SUITE_PASSED' AS a509_result;
ROLLBACK;
