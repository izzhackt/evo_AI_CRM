\set ON_ERROR_STOP on
-- Boundary suite for migration 416 (the whole client number wherever a member already reads the row, owner decision
-- 09.12.2026). Runs right after 416 with its own synthetic organizations; every number, name and message is invented.
-- The fixture is the 415 one (members whose claims come from the real access-token hook, a role created and assigned
-- through the real role commands).
--
-- Proves:
--  1. contract: the five replaced readers keep their signatures and grants (private helpers closed to client roles, the
--     staff readers open to authenticated only); the AI-agent mask is unchanged;
--  2. WhatsApp chats (WAHA and Wazzup): a member who reads sales chats WITHOUT client.read now gets the whole number
--     (415 gave the mask), a chat without a client too; the typed client name still stays hidden from that member; the
--     member who may not read the chat, a keyless member, another organization and anon still get nothing;
--  3. telephony: the lead's call feed, the «Заявки» batch and the sales report's missed list carry the whole number for
--     the Admin, and a reader who cannot read the lead still gets no call.
BEGIN;

DO $n416_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$n416_auth_role$;

CREATE FUNCTION pg_temp.n416_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('41600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n416_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N416: %', message; END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 Admin (system; the intake owner), 2 a member
-- without any permission, 3 a member with only communication.read.full and
-- communication.manual.send at the `own` scope (reads every sales chat since
-- 261, no client.read). Organization 2: 5 Admin.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n416_actors(n INTEGER, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO n416_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (3, 1, NULL), (5, 2, 'admin');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n416_id(1), 'N416 Fictional organization'),
  (pg_temp.n416_id(2), 'N416 Other fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n416_id(100 + n), 'n416-' || n || '@example.invalid', '{}'::JSONB FROM n416_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n416_id(200 + n), pg_temp.n416_id(100 + n), 'N416 Actor ' || n, 'active', 1 FROM n416_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n416_id(300 + a.n), pg_temp.n416_id(a.org), pg_temp.n416_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM n416_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.n416_id(301), pg_temp.n416_id(305));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.n416_id(401), pg_temp.n416_id(1), 'organization', pg_temp.n416_id(1), 1),
  (pg_temp.n416_id(402), pg_temp.n416_id(2), 'organization', pg_temp.n416_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.n416_id(1), pg_temp.n416_id(301), pg_temp.n416_id(401), 1, 1, TRUE, 'system',
    'N416 synthetic organization scope', pg_temp.n416_id(601)),
  (pg_temp.n416_id(2), pg_temp.n416_id(305), pg_temp.n416_id(402), 1, 1, TRUE, 'system',
    'N416 synthetic other-organization scope', pg_temp.n416_id(602));
UPDATE n416_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n416_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n416_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- Member 3's role, created, published and assigned by the Admin through the
-- real role commands (as the 261 suite), then fresh claims for everyone.
CREATE TEMP TABLE n416_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.n416_id(1);
GRANT SELECT ON n416_versions TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.n416_id(INTEGER) TO authenticated;
SELECT claims AS n416_admin_setup FROM n416_actors WHERE n = 1 \gset
SET LOCAL request.jwt.claims TO :'n416_admin_setup';
SET LOCAL ROLE authenticated;
DO $n416_roles$
DECLARE published JSONB;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.n416_id(1), pg_temp.n416_id(5101), 0, 'create',
    jsonb_build_object('label', 'N416 WhatsApp only', 'description', 'Migration 416 synthetic role',
      'permissionKeys', '["communication.manual.send","communication.read.full"]'::JSONB),
    'N416 create role', pg_temp.n416_id(5111));
  published := platform.staff_role_publish(pg_temp.n416_id(1), pg_temp.n416_id(5101), 1,
    platform.staff_role_impact(pg_temp.n416_id(1), pg_temp.n416_id(5101), 1) ->> 'impactFingerprint',
    'N416 publish role', pg_temp.n416_id(5112));
  PERFORM platform.staff_role_assignments_save(pg_temp.n416_id(1), pg_temp.n416_id(303),
    (SELECT access_version FROM n416_versions WHERE membership_id = pg_temp.n416_id(303)),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.n416_id(5101),
      'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.n416_id(5101), 'roleVersion', 2,
      'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
    'N416 grant role', pg_temp.n416_id(5113));
END
$n416_roles$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE) AS n416_setup_reset \gset
UPDATE n416_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n416_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n416_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- The reader as one actor: its rows as JSON, or the SQLSTATE of the refusal.
CREATE FUNCTION pg_temp.n416_read(p_role TEXT, p_claims TEXT, p_org UUID, p_ids UUID[]) RETURNS TEXT LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.n416_admin(p_ids UUID[]) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.n416_read('authenticated', (SELECT claims FROM n416_actors WHERE n = 1), pg_temp.n416_id(1), p_ids)::JSONB
$$;


-- ---------------------------------------------------------------------------
-- Chats. Client 1 has a typed name; client 2 has only a placeholder. Direct inserts: the chat chain itself is proved by
-- the 259/260/278/415 suites; here only what the readers do with a finished chat matters.
-- ---------------------------------------------------------------------------
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state) VALUES
  (pg_temp.n416_id(4001), pg_temp.n416_id(1), 'N416 Айгуль Тестова', platform_private.normalize_person_name('N416 Айгуль Тестова'),
    '+996700124664', platform_private.normalize_person_phone('+996700124664'), 'active'),
  (pg_temp.n416_id(4002), pg_temp.n416_id(1), 'WhatsApp ••••4664', platform_private.normalize_person_name('WhatsApp ••••4664'),
    '+996555904664', platform_private.normalize_person_phone('+996555904664'), 'active');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state) VALUES
  (pg_temp.n416_id(5001), pg_temp.n416_id(1), pg_temp.n416_id(4001), pg_temp.n416_id(301), 'new', 'website', 'open');

CREATE FUNCTION pg_temp.n416_event(p_n INTEGER, p_provider TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  event_id CONSTANT UUID := pg_temp.n416_id(1000 + p_n);
BEGIN
  INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref,
    provider_conversation_ref, provider_event_variant_ref, provider_request_id, waha_session_name, payload_id,
    event_type, provider_occurred_at, verification_status, raw_payload, verification_headers,
    verification_evidence_ref, payload_sha256, request_id)
  VALUES (event_id, pg_temp.n416_id(1), p_provider::platform.communication_provider,
    CASE WHEN p_provider = 'waha' THEN 'waha:crm_primary' ELSE 'wazzup:' || pg_temp.n416_id(3000) END,
    NULL, NULL, 'n416-' || p_n, CASE WHEN p_provider = 'waha' THEN 'crm_primary' END, 'n416-payload-' || p_n,
    CASE WHEN p_provider = 'waha' THEN 'message.any' ELSE 'message' END, clock_timestamp(), 'verified',
    '{}'::JSONB, '{"hmac_verified":true}', 'synthetic:n416:' || p_n, lpad(to_hex(p_n + 8192), 64, '0'), pg_temp.n416_id(1500 + p_n));
  RETURN event_id;
END
$$;
CREATE FUNCTION pg_temp.n416_chat(p_n INTEGER, p_client INTEGER, p_subject TEXT, p_wazzup BOOLEAN DEFAULT FALSE) RETURNS UUID
LANGUAGE plpgsql AS $$
DECLARE
  conv CONSTANT UUID := pg_temp.n416_id(2000 + p_n);
BEGIN
  INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, status, subject,
    waha_session_name, current_scope_id, current_scope_version, created_from_webhook_event_id, sales_authority_source,
    canonical_client_id, wazzup_channel_id)
  VALUES (conv, pg_temp.n416_id(1), pg_temp.n416_id(301), 'sales', 'open', p_subject,
    CASE WHEN p_wazzup THEN NULL ELSE 'crm_primary' END, pg_temp.n416_id(401), 1,
    pg_temp.n416_event(p_n, CASE WHEN p_wazzup THEN 'wazzup' ELSE 'waha' END), 'platform_intake',
    CASE WHEN p_client IS NULL THEN NULL ELSE pg_temp.n416_id(4000 + p_client) END,
    CASE WHEN p_wazzup THEN pg_temp.n416_id(3000) END);
  RETURN conv;
END
$$;
INSERT INTO platform_private.wazzup_channels(organization_id, channel_id, transport, phone_last4, phone_sha256, request_id)
  VALUES (pg_temp.n416_id(1), pg_temp.n416_id(3000), 'whatsapp', '0000', repeat('a', 64), pg_temp.n416_id(3001));

-- 1: WAHA, client 1 (typed name, the member cannot read clients). 2: WAHA, a placeholder client. 3: WAHA, no client, the
-- number known only from the chat binding. 4: Wazzup, no client, the number from the Wazzup binding.
SELECT pg_temp.n416_chat(1, 1, 'WhatsApp ••••4664') AS c1 \gset
SELECT pg_temp.n416_chat(2, 2, 'WhatsApp ••••4664') AS c2 \gset
SELECT pg_temp.n416_chat(3, NULL, 'WhatsApp ••••0123') AS c3 \gset
INSERT INTO platform_private.waha_direct_chat_bindings(organization_id, waha_session_name, normalized_chat_id, conversation_id,
  source_webhook_event_id) VALUES (pg_temp.n416_id(1), 'crm_primary', '996777330123@c.us', :'c3', pg_temp.n416_id(1003));
SELECT pg_temp.n416_chat(4, NULL, 'WhatsApp ••••0456', TRUE) AS c4 \gset
INSERT INTO platform_private.wazzup_chat_bindings(organization_id, channel_id, chat_digits, conversation_id, source_webhook_event_id,
  identity_state) VALUES (pg_temp.n416_id(1), pg_temp.n416_id(3000), '996777330456', :'c4', pg_temp.n416_id(1004), 'new_client');

-- ---------------------------------------------------------------------------
-- 416. Contract.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n416_assert((SELECT bool_and(r.prosecdef AND r.proconfig @> ARRAY['search_path=""']::TEXT[]
    AND NOT has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
    AND pg_get_function_result(r.oid) = 'TABLE(contact_name text, contact_phone text)')
  FROM pg_proc r WHERE r.oid IN ('platform_private.waha_conversation_contact(uuid,uuid)'::regprocedure,
    'platform_private.wazzup_conversation_contact(uuid,uuid)'::regprocedure)),
  'the two chat contact helpers keep their signature and stay closed to client roles');
SELECT pg_temp.n416_assert((SELECT bool_and(has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE') AND r.prosecdef)
  FROM pg_proc r WHERE r.oid IN ('platform.staff_whatsapp_contacts(uuid,uuid[])'::regprocedure,
    'platform.telephony_lead_calls_v1(uuid,uuid,integer,timestamptz,timestamptz)'::regprocedure,
    'platform.telephony_lead_calls_batch_v1(uuid,uuid[],integer)'::regprocedure,
    'platform.telephony_report_v1(uuid,date,date)'::regprocedure)),
  'the four staff readers are still open to authenticated only');
SELECT pg_temp.n416_assert(platform_private.ai_agent_mask_phone('+996700124664') = '+996*******64',
  'the AI-agent mask is unchanged: text that goes to a model never carries the whole number');

-- ---------------------------------------------------------------------------
-- 416. WhatsApp chats.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n416_read('authenticated', (SELECT claims FROM n416_actors WHERE n = 3), pg_temp.n416_id(1),
  ARRAY[:'c1'::UUID, :'c2'::UUID, :'c3'::UUID, :'c4'::UUID]) AS member_rows \gset
SELECT pg_temp.n416_assert(
  (SELECT jsonb_object_agg(r.value ->> 'conversation_id', r.value -> 'contact_phone')
   FROM jsonb_array_elements(:'member_rows'::JSONB) r(value))
  = jsonb_build_object(:'c1', '+996 700 12 46 64', :'c2', '+996 555 90 46 64', :'c3', '+996 777 33 01 23',
      :'c4', '+996 777 33 04 56'),
  'a member who reads sales chats without client.read gets the whole number: WAHA with or without a client, and Wazzup');
SELECT pg_temp.n416_assert(
  (SELECT (r.value -> 'contact_name') = 'null'::JSONB FROM jsonb_array_elements(:'member_rows'::JSONB) r(value)
   WHERE r.value ->> 'conversation_id' = :'c1')
  AND :'member_rows' NOT LIKE '%•%' AND :'member_rows' NOT LIKE '%Айгуль%',
  'the typed client name still stays hidden from that member, and no mask is left in the answer');
SELECT pg_temp.n416_admin(ARRAY[:'c1'::UUID, :'c2'::UUID, :'c3'::UUID, :'c4'::UUID]) AS admin_rows \gset
SELECT pg_temp.n416_assert(
  (SELECT jsonb_object_agg(r.value ->> 'conversation_id', jsonb_build_array(r.value -> 'contact_name', r.value -> 'contact_phone'))
   FROM jsonb_array_elements(:'admin_rows'::JSONB) r(value))
  = jsonb_build_object(:'c1', jsonb_build_array('N416 Айгуль Тестова', '+996 700 12 46 64'),
      :'c2', jsonb_build_array(NULL, '+996 555 90 46 64'), :'c3', jsonb_build_array(NULL, '+996 777 33 01 23'),
      :'c4', jsonb_build_array(NULL, '+996 777 33 04 56')),
  'the Admin: the typed name and the whole number (as before 416)');
SELECT pg_temp.n416_assert(
  pg_temp.n416_read('authenticated', (SELECT claims FROM n416_actors WHERE n = 2), pg_temp.n416_id(1), ARRAY[:'c1'::UUID]) = '42501'
  AND pg_temp.n416_read('authenticated', (SELECT claims FROM n416_actors WHERE n = 5), pg_temp.n416_id(1), ARRAY[:'c1'::UUID]) = '42501'
  AND pg_temp.n416_read('anon', '{"role":"anon"}', pg_temp.n416_id(1), ARRAY[:'c1'::UUID]) = '42501',
  'refusals are unchanged: a keyless member, another organization''s Admin and anon get no number');

-- ---------------------------------------------------------------------------
-- 416. Telephony: one answered call of lead 1, one missed call without a callback, for the Admin.
-- ---------------------------------------------------------------------------
-- A Bishkek moment five days back at the given hour: inside working hours, long past its callback deadline.
CREATE FUNCTION pg_temp.n416_at(p_hour INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL STABLE AS $$
  SELECT (((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE - 5) + make_time(p_hour, 0, 0)) AT TIME ZONE 'Asia/Bishkek'
$$;
INSERT INTO platform_private.telephony_settings(organization_id, ui_enabled, working_days, work_from, work_to, callback_work_minutes)
  VALUES (pg_temp.n416_id(1), TRUE, '{1,2,3,4,5,6,7}', '10:00', '20:00', 15);
INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, state, outcome, outcome_source,
  started_at, answered_at, ended_at, settled_at, talk_seconds, client_phone, client_id, lead_id, match_state, created_via)
VALUES
  (pg_temp.n416_id(7001), pg_temp.n416_id(1), 'n416-call-1', 'out', 'ended', 'answered', 'webhook',
    clock_timestamp() - INTERVAL '2 hours', clock_timestamp() - INTERVAL '2 hours' + INTERVAL '5 seconds',
    clock_timestamp() - INTERVAL '2 hours' + INTERVAL '3 minutes', clock_timestamp() - INTERVAL '2 hours' + INTERVAL '4 minutes',
    120, '+996700124664', pg_temp.n416_id(4001), pg_temp.n416_id(5001), 'matched', 'webhook'),
  (pg_temp.n416_id(7002), pg_temp.n416_id(1), 'n416-call-2', 'in', 'ended', 'missed', 'webhook',
    pg_temp.n416_at(12), NULL, pg_temp.n416_at(12) + INTERVAL '3 minutes', pg_temp.n416_at(12) + INTERVAL '4 minutes',
    NULL, '+996700124664', pg_temp.n416_id(4001), pg_temp.n416_id(5001), 'matched', 'webhook');

CREATE FUNCTION pg_temp.n416_as_admin(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT claims FROM n416_actors WHERE n = 1), TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    result := jsonb_build_object('error', SQLSTATE || ':' || SQLERRM);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
SELECT pg_temp.n416_as_admin(format('SELECT platform.telephony_lead_calls_v1(%L::UUID, %L::UUID)',
  pg_temp.n416_id(1), pg_temp.n416_id(5001))) AS feed \gset
SELECT pg_temp.n416_assert(
  (SELECT count(*) = 2 AND bool_and(c ->> 'phone' = '+996 700 12 46 64') FROM jsonb_array_elements(:'feed'::JSONB -> 'calls') c),
  'the lead''s call feed carries the whole number: ' || :'feed');
SELECT pg_temp.n416_as_admin(format('SELECT platform.telephony_lead_calls_batch_v1(%L::UUID, ARRAY[%L]::UUID[])',
  pg_temp.n416_id(1), pg_temp.n416_id(5001))) AS batch \gset
SELECT pg_temp.n416_assert(
  (SELECT count(*) >= 1 AND bool_and(c ->> 'phone' = '+996 700 12 46 64')
   FROM jsonb_each(:'batch'::JSONB) e, jsonb_array_elements(e.value -> 'calls') c),
  'the «Заявки» batch carries the whole number: ' || :'batch');
SELECT pg_temp.n416_as_admin(format('SELECT platform.telephony_report_v1(%L::UUID, %L::DATE, %L::DATE)',
  pg_temp.n416_id(1), (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE - 6, (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE)) AS report \gset
SELECT pg_temp.n416_assert(
  jsonb_array_length(:'report'::JSONB -> 'missedList') = 1
  AND (:'report'::JSONB -> 'missedList' -> 0 ->> 'phone') = '+996 700 12 46 64',
  'the report''s missed list carries the whole number: ' || :'report');
SELECT pg_temp.n416_assert(
  (SELECT bool_and(v.value ->> 'phone' NOT LIKE '%•%')
   FROM jsonb_array_elements(:'feed'::JSONB -> 'calls') v(value))
  AND :'batch' NOT LIKE '%•%' AND :'report' NOT LIKE '%•%',
  'no mask is left in any telephony answer');

SELECT 'A416_FULL_PHONE_EVERYWHERE_SUITE_PASSED' AS n416_suite_result;

ROLLBACK;
