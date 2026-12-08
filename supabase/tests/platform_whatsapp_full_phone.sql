\set ON_ERROR_STOP on
-- Boundary suite for migration 415 («Продажи → WhatsApp»: the whole number for a member who may read the chat's client,
-- owner decision 09.12.2026). Runs right after 415 with its own synthetic organizations; every number, name and message
-- is invented. The fixture and the live WAHA chain are the 278 suite's (members whose claims come from the real
-- access-token hook, chats from verified event -> enqueue -> claim -> project -> finish).
--
-- Proves:
--  1. contract: the new formatter is a definer with an empty search_path nobody may execute; the contact helper keeps
--     its signature and stays closed to client roles; the reader is unchanged;
--  2. format: «+996 700 12 46 64» (country code as in the 278 mask), short and long numbers, garbage gives NULL;
--  3. the reader: the Admin (client.read) gets the whole number for every chat with a client; a member who reads sales
--     chats without client.read (261) still gets the 278 mask; refusals are unchanged.
BEGIN;

DO $n415_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$n415_auth_role$;

CREATE FUNCTION pg_temp.n415_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('41500000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n415_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N415: %', message; END IF;
END
$$;


-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 Admin (system; the intake owner), 2 a member
-- without any permission, 3 a member with only communication.read.full and
-- communication.manual.send at the `own` scope (reads every sales chat since
-- 261, no client.read). Organization 2: 5 Admin.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n415_actors(n INTEGER, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO n415_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (3, 1, NULL), (5, 2, 'admin');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n415_id(1), 'N415 Fictional organization'),
  (pg_temp.n415_id(2), 'N415 Other fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n415_id(100 + n), 'n415-' || n || '@example.invalid', '{}'::JSONB FROM n415_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n415_id(200 + n), pg_temp.n415_id(100 + n), 'N415 Actor ' || n, 'active', 1 FROM n415_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n415_id(300 + a.n), pg_temp.n415_id(a.org), pg_temp.n415_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM n415_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.n415_id(301), pg_temp.n415_id(305));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.n415_id(401), pg_temp.n415_id(1), 'organization', pg_temp.n415_id(1), 1),
  (pg_temp.n415_id(402), pg_temp.n415_id(2), 'organization', pg_temp.n415_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.n415_id(1), pg_temp.n415_id(301), pg_temp.n415_id(401), 1, 1, TRUE, 'system',
    'N415 synthetic organization scope', pg_temp.n415_id(601)),
  (pg_temp.n415_id(2), pg_temp.n415_id(305), pg_temp.n415_id(402), 1, 1, TRUE, 'system',
    'N415 synthetic other-organization scope', pg_temp.n415_id(602));
UPDATE n415_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n415_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n415_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- Member 3's role, created, published and assigned by the Admin through the
-- real role commands (as the 261 suite), then fresh claims for everyone.
CREATE TEMP TABLE n415_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.n415_id(1);
GRANT SELECT ON n415_versions TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.n415_id(INTEGER) TO authenticated;
SELECT claims AS n415_admin_setup FROM n415_actors WHERE n = 1 \gset
SET LOCAL request.jwt.claims TO :'n415_admin_setup';
SET LOCAL ROLE authenticated;
DO $n415_roles$
DECLARE published JSONB;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.n415_id(1), pg_temp.n415_id(5101), 0, 'create',
    jsonb_build_object('label', 'N415 WhatsApp only', 'description', 'Migration 278 synthetic role',
      'permissionKeys', '["communication.manual.send","communication.read.full"]'::JSONB),
    'N415 create role', pg_temp.n415_id(5111));
  published := platform.staff_role_publish(pg_temp.n415_id(1), pg_temp.n415_id(5101), 1,
    platform.staff_role_impact(pg_temp.n415_id(1), pg_temp.n415_id(5101), 1) ->> 'impactFingerprint',
    'N415 publish role', pg_temp.n415_id(5112));
  PERFORM platform.staff_role_assignments_save(pg_temp.n415_id(1), pg_temp.n415_id(303),
    (SELECT access_version FROM n415_versions WHERE membership_id = pg_temp.n415_id(303)),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.n415_id(5101),
      'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.n415_id(5101), 'roleVersion', 2,
      'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
    'N415 grant role', pg_temp.n415_id(5113));
END
$n415_roles$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE) AS n415_setup_reset \gset
UPDATE n415_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n415_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n415_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- The reader as one actor: its rows as JSON, or the SQLSTATE of the refusal.
CREATE FUNCTION pg_temp.n415_read(p_role TEXT, p_claims TEXT, p_org UUID, p_ids UUID[]) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE result TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.conversation_id), '[]'::JSONB)::TEXT INTO result
    FROM platform.staff_whatsapp_contacts(p_org, p_ids) AS c;
  EXCEPTION WHEN OTHERS THEN
    result := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.n415_admin(p_ids UUID[]) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.n415_read('authenticated', (SELECT claims FROM n415_actors WHERE n = 1), pg_temp.n415_id(1), p_ids)::JSONB
$$;

-- The live chain (as in the 259/260/266 suites): one verified event through enqueue, claim, project, finish.
UPDATE pgmq.q_platform_work_v1 SET vt = pg_catalog.clock_timestamp() + INTERVAL '1 day'
  WHERE vt <= pg_catalog.clock_timestamp();
CREATE FUNCTION pg_temp.n415_live(p_n INTEGER, p_payload JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  org CONSTANT UUID := pg_temp.n415_id(1);
  event_id CONSTANT UUID := pg_temp.n415_id(1000 + p_n);
  enq JSONB; claim JSONB; proj JSONB; fin JSONB; work UUID; attempt UUID;
BEGIN
  INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref,
    provider_conversation_ref, provider_event_variant_ref, provider_request_id, waha_session_name, payload_id,
    event_type, provider_occurred_at, verification_status, raw_payload, verification_headers,
    verification_evidence_ref, payload_sha256, request_id)
  VALUES (event_id, org, 'waha', 'waha:crm_primary', NULL, NULL, 'n415-' || p_n, 'crm_primary',
    p_payload ->> 'id', 'message.any', current_setting('n415.w_to')::TIMESTAMPTZ + p_n * INTERVAL '1 second',
    'verified', jsonb_build_object('event', 'message.any', 'session', 'crm_primary', 'payload', p_payload),
    '{"hmac_verified":true}', 'synthetic:n415:' || p_n, lpad(to_hex(p_n + 8192), 64, '0'), pg_temp.n415_id(1500 + p_n));
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  enq := platform.enqueue_verified_webhook_work(org, event_id,
    encode(sha256(convert_to('n415-message.any-' || (p_payload ->> 'id'), 'UTF8')), 'hex'), 8, pg_temp.n415_id(2000 + p_n * 10 + 1));
  work := (enq ->> 'work_item_id')::UUID;
  claim := platform.claim_waha_webhook_work_item(org, work, 60, 'n415', pg_temp.n415_id(2000 + p_n * 10 + 2));
  attempt := (claim ->> 'attempt_id')::UUID;
  proj := platform.project_claimed_waha_event(org, work, attempt, pg_temp.n415_id(301), pg_temp.n415_id(2000 + p_n * 10 + 3));
  fin := platform.finish_waha_webhook_work(org, work, attempt, (proj ->> 'disposition')::platform.durable_work_finish_outcome,
    proj ->> 'error_code', proj ->> 'evidence_ref', NULL, pg_temp.n415_id(2000 + p_n * 10 + 4));
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN proj || jsonb_build_object('finish_state', fin ->> 'state');
END
$$;
-- A customer message: from = the chat, `_data` engine-specific (push name, alternative phone).
CREATE FUNCTION pg_temp.n415_in(p_id TEXT, p_chat TEXT, p_data JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object('id', p_id, 'timestamp', 1788343200, 'from', p_chat, 'fromMe', false, 'source', 'app',
    'body', 'Здравствуйте', '_data', p_data)
$$;
-- A message sent from the sales phone (WEBJS shape: from = own, to = customer), carrying the OWN profile name.
CREATE FUNCTION pg_temp.n415_out(p_id TEXT, p_chat TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object('id', p_id, 'timestamp', 1788343200, 'from', '996700000000@c.us', 'to', p_chat,
    'fromMe', true, 'source', 'app', 'body', 'Ответ с телефона', '_data', '{"notifyName":"EVO Sales Own","Info":{"PushName":"EVO Sales Own"}}'::JSONB)
$$;
CREATE FUNCTION pg_temp.n415_conv(p_chat TEXT) RETURNS UUID LANGUAGE SQL AS $$
  SELECT b.conversation_id FROM platform_private.waha_direct_chat_bindings b
  WHERE b.organization_id = pg_temp.n415_id(1) AND b.normalized_chat_id = p_chat
$$;
CREATE FUNCTION pg_temp.n415_client(p_chat TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT cl.display_name FROM platform.communication_conversations c
  JOIN platform.clients cl ON cl.organization_id = c.organization_id AND cl.id = c.canonical_client_id
  WHERE c.id = pg_temp.n415_conv(p_chat)
$$;
CREATE FUNCTION pg_temp.n415_ok(p_result JSONB) RETURNS BOOLEAN LANGUAGE SQL AS $$
  SELECT p_result ->> 'disposition' = 'succeeded' AND p_result ->> 'finish_state' = 'succeeded'
$$;
SELECT set_config('n415.w_to', date_trunc('second', statement_timestamp())::TEXT, FALSE) AS cfg_to \gset

-- ---------------------------------------------------------------------------
-- 3. Capture on the live chain.
-- ---------------------------------------------------------------------------
-- A: GOWS, phone chat, profile name «Айгуль».
SELECT pg_temp.n415_live(1, pg_temp.n415_in('n415-a-1', '996700124664@c.us',
  '{"Info":{"PushName":"Айгуль","IsFromMe":false}}')) AS r \gset
SELECT pg_temp.n415_assert(pg_temp.n415_ok(:'r'::JSONB)
  AND pg_temp.n415_client('996700124664@c.us') = 'Айгуль'
  AND (SELECT c.subject = 'WhatsApp ••••4664' FROM platform.communication_conversations c WHERE c.id = pg_temp.n415_conv('996700124664@c.us'))
  AND (SELECT cl.normalized_name = 'айгуль' AND cl.phone = '+996700124664' FROM platform.clients cl
       JOIN platform.communication_conversations c ON c.canonical_client_id = cl.id WHERE c.id = pg_temp.n415_conv('996700124664@c.us')),
  'A: the new client is named by the GOWS profile name (normalized name follows), the chat subject is untouched');
-- B: another customer whose number ends in the same four digits, profile name «.».
SELECT pg_temp.n415_live(2, pg_temp.n415_in('n415-b-1', '996555904664@c.us',
  '{"Info":{"PushName":" . ","IsFromMe":false}}')) AS r \gset
SELECT pg_temp.n415_assert(pg_temp.n415_ok(:'r'::JSONB)
  AND pg_temp.n415_client('996555904664@c.us') = 'WhatsApp +996 ••• 90 46 64'
  AND (SELECT c.subject = 'WhatsApp ••••4664' FROM platform.communication_conversations c WHERE c.id = pg_temp.n415_conv('996555904664@c.us')),
  'B: a punctuation-only profile name is no name: «WhatsApp» with six digits, distinct from A');
-- The sales phone answers B: its own profile name never names the customer.
SELECT pg_temp.n415_live(3, pg_temp.n415_out('n415-b-2', '996555904664@c.us')) AS r \gset
SELECT pg_temp.n415_assert(pg_temp.n415_ok(:'r'::JSONB)
  AND (SELECT count(*) = 1 FROM platform.communication_messages m
       WHERE m.conversation_id = pg_temp.n415_conv('996555904664@c.us') AND m.direction = 'outbound')
  AND pg_temp.n415_client('996555904664@c.us') = 'WhatsApp +996 ••• 90 46 64'
  AND platform_private.waha_conversation_push_name(pg_temp.n415_id(1), pg_temp.n415_conv('996555904664@c.us')) IS NULL,
  'B: a phone-sent message (own profile name) is projected and names nobody');
-- C: a LID chat; WAHA gives the phone in SenderAlt and the profile name.
SELECT pg_temp.n415_live(4, pg_temp.n415_in('n415-c-1', '100000000000003@lid',
  '{"Info":{"PushName":"Бакыт","SenderAlt":"996777334455:3@s.whatsapp.net","IsFromMe":false}}')) AS r \gset
SELECT pg_temp.n415_assert(pg_temp.n415_ok(:'r'::JSONB)
  AND pg_temp.n415_client('100000000000003@lid') = 'Бакыт'
  AND (SELECT cl.phone = '+996777334455' FROM platform.clients cl JOIN platform.communication_conversations c
       ON c.canonical_client_id = cl.id WHERE c.id = pg_temp.n415_conv('100000000000003@lid')),
  'C: a LID chat with its phone in SenderAlt is named by its profile name');
-- D: WEBJS notifyName, then a member types a name, then a new profile name arrives.
SELECT pg_temp.n415_live(5, pg_temp.n415_in('n415-d-1', '79991234567@c.us', '{"notifyName":"Тимур"}')) AS r \gset
SELECT pg_temp.n415_assert(pg_temp.n415_ok(:'r'::JSONB) AND pg_temp.n415_client('79991234567@c.us') = 'Тимур',
  'D: the WEBJS notifyName is the profile name');
UPDATE platform.clients cl SET display_name = 'Тимур Тестов', normalized_name = platform_private.normalize_person_name('Тимур Тестов')
FROM platform.communication_conversations c WHERE c.id = pg_temp.n415_conv('79991234567@c.us') AND cl.id = c.canonical_client_id;
SELECT pg_temp.n415_live(6, pg_temp.n415_in('n415-d-2', '79991234567@c.us', '{"notifyName":"Timur NEW"}')) AS r \gset
SELECT pg_temp.n415_assert(pg_temp.n415_ok(:'r'::JSONB) AND pg_temp.n415_client('79991234567@c.us') = 'Тимур Тестов',
  'D: a typed name is never replaced by a profile name');
-- A writes again under a changed profile name: the captured name stays (documented limitation).
SELECT pg_temp.n415_live(7, pg_temp.n415_in('n415-a-2', '996700124664@c.us',
  '{"Info":{"PushName":"Айгуль К.","IsFromMe":false}}')) AS r \gset
SELECT pg_temp.n415_assert(pg_temp.n415_ok(:'r'::JSONB) AND pg_temp.n415_client('996700124664@c.us') = 'Айгуль'
  AND platform_private.waha_conversation_push_name(pg_temp.n415_id(1), pg_temp.n415_conv('996700124664@c.us')) = 'Айгуль К.',
  'A: a captured profile name is the client''s name from then on; the latest profile name is still readable');


-- ---------------------------------------------------------------------------
-- 415. Contract.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n415_assert((SELECT r.prosecdef AND r.provolatile = 'i' AND r.proconfig @> ARRAY['search_path=""']::TEXT[]
    AND NOT has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM aclexplode(r.proacl) a WHERE a.grantee = 0)
  FROM pg_proc r WHERE r.oid = 'platform_private.whatsapp_full_phone(text)'::regprocedure),
  'the formatter: an immutable definer with an empty search_path no client role may execute');
SELECT pg_temp.n415_assert((SELECT r.prosecdef AND r.proconfig @> ARRAY['search_path=""']::TEXT[]
    AND NOT has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
    AND pg_get_function_result(r.oid) = 'TABLE(contact_name text, contact_phone text)'
  FROM pg_proc r WHERE r.oid = 'platform_private.waha_conversation_contact(uuid,uuid)'::regprocedure),
  'the contact helper keeps its signature and stays closed to client roles');
SELECT pg_temp.n415_assert((SELECT has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
  FROM pg_proc r WHERE r.oid = 'platform.staff_whatsapp_contacts(uuid,uuid[])'::regprocedure),
  'the reader is still open to authenticated only');

-- ---------------------------------------------------------------------------
-- 415. Format.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n415_assert(
  platform_private.whatsapp_full_phone('996700124664') = '+996 700 12 46 64'
  AND platform_private.whatsapp_full_phone('79991234567') = '+7 9991 23 45 67'
  AND platform_private.whatsapp_full_phone('14155550123') = '+1 4155 55 01 23'
  AND platform_private.whatsapp_full_phone('971501234567') = '+971 501 23 45 67'
  AND platform_private.whatsapp_full_phone('4930123456') = '+49 30 12 34 56'
  AND platform_private.whatsapp_full_phone('9967001') = '+996 70 01'
  AND platform_private.whatsapp_full_phone('996') IS NULL
  AND platform_private.whatsapp_full_phone('0996700124664') IS NULL
  AND platform_private.whatsapp_full_phone('+996700124664') IS NULL
  AND platform_private.whatsapp_full_phone(NULL) IS NULL
  AND regexp_replace(platform_private.whatsapp_full_phone('996700124664'), '[^0-9]', '', 'g') = '996700124664',
  'format: country code, the rest, the last six digits in pairs; every digit kept; garbage gives NULL');

-- ---------------------------------------------------------------------------
-- 415. The reader.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n415_admin(ARRAY[pg_temp.n415_conv('996700124664@c.us'), pg_temp.n415_conv('996555904664@c.us'),
  pg_temp.n415_conv('100000000000003@lid'), pg_temp.n415_conv('79991234567@c.us')]) AS rows \gset
SELECT pg_temp.n415_assert(
  (SELECT jsonb_object_agg(r.value ->> 'conversation_id', jsonb_build_array(r.value -> 'contact_name', r.value -> 'contact_phone'))
   FROM jsonb_array_elements(:'rows'::JSONB) r(value))
  = jsonb_build_object(
      pg_temp.n415_conv('996700124664@c.us'), jsonb_build_array('Айгуль', '+996 700 12 46 64'),
      pg_temp.n415_conv('996555904664@c.us'), jsonb_build_array(NULL, '+996 555 90 46 64'),
      pg_temp.n415_conv('100000000000003@lid'), jsonb_build_array('Бакыт', '+996 777 33 44 55'),
      pg_temp.n415_conv('79991234567@c.us'), jsonb_build_array('Тимур Тестов', '+7 9991 23 45 67')),
  'the Admin, who may read the clients, gets the whole number (a LID chat too, from its client)');
SELECT pg_temp.n415_read('authenticated', (SELECT claims FROM n415_actors WHERE n = 3), pg_temp.n415_id(1),
  ARRAY[pg_temp.n415_conv('996700124664@c.us'), pg_temp.n415_conv('996555904664@c.us'),
    pg_temp.n415_conv('79991234567@c.us')]) AS member_rows \gset
SELECT pg_temp.n415_assert(
  (SELECT jsonb_object_agg(r.value ->> 'conversation_id', jsonb_build_array(r.value -> 'contact_name', r.value -> 'contact_phone'))
   FROM jsonb_array_elements(:'member_rows'::JSONB) r(value))
  = jsonb_build_object(
      pg_temp.n415_conv('996700124664@c.us'), jsonb_build_array('Айгуль К.', '+996 ••• 12 46 64'),
      pg_temp.n415_conv('996555904664@c.us'), jsonb_build_array(NULL, '+996 ••• 90 46 64'),
      pg_temp.n415_conv('79991234567@c.us'), jsonb_build_array('Timur NEW', '+7 ••• 23 45 67'))
  AND :'member_rows' NOT LIKE '%700 12%' AND :'member_rows' NOT LIKE '%9991%',
  'a member who reads sales chats without client.read still gets the 278 mask, never the whole number');
SELECT pg_temp.n415_assert(
  pg_temp.n415_read('authenticated', (SELECT claims FROM n415_actors WHERE n = 2), pg_temp.n415_id(1),
    ARRAY[pg_temp.n415_conv('996700124664@c.us')]) = '42501'
  AND pg_temp.n415_read('authenticated', (SELECT claims FROM n415_actors WHERE n = 5), pg_temp.n415_id(1),
    ARRAY[pg_temp.n415_conv('996700124664@c.us')]) = '42501'
  AND pg_temp.n415_read('anon', '{"role":"anon"}', pg_temp.n415_id(1), ARRAY[pg_temp.n415_conv('996700124664@c.us')]) = '42501',
  'refusals are unchanged: a keyless member, another organization''s Admin and anon get no number');

SELECT 'A415_WHATSAPP_FULL_PHONE_SUITE_PASSED' AS n415_suite_result;

ROLLBACK;
