\set ON_ERROR_STOP on

-- Acceptance for migration 433: presence goes through the database (platform.inbox_presence_ping_v1 -> private broadcast on
-- inbox:<organization>:<conversation>). Only staff who can read that conversation in full may ping and receive; the browser role
-- has no write path to Realtime. Synthetic rows, rolled back.
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.p433_assert(p_condition BOOLEAN, p_message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Migration 433 assertion failed: %', p_message; END IF;
END
$$;
-- One ping as the signed-in role: 'true' / 'false' (throttled) or the SQLSTATE that refused it.
CREATE OR REPLACE FUNCTION pg_temp.p433_ping(p_conversation UUID, p_state TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE sent BOOLEAN;
BEGIN
  BEGIN
    SELECT platform.inbox_presence_ping_v1(p_conversation, p_state) INTO sent;
    RETURN sent::TEXT;
  EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE;
  END;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.p433_assert(BOOLEAN, TEXT), pg_temp.p433_ping(UUID, TEXT) TO authenticated, anon, service_role;

SELECT bundle.id AS p433_admin_bundle, bundle.version AS p433_admin_version FROM platform.role_bundle_versions AS bundle
WHERE bundle.role = 'admin' AND bundle.status = 'published' ORDER BY bundle.version DESC LIMIT 1
\gset
SELECT bundle.id AS p433_sales_bundle, bundle.version AS p433_sales_version FROM platform.role_bundle_versions AS bundle
WHERE bundle.role = 'sales' AND bundle.status = 'published' ORDER BY bundle.version DESC LIMIT 1
\gset

\set p433_org_a 59943300-0000-4000-8000-000000000001
\set p433_org_b 59943300-0000-4000-8000-000000000002
\set p433_scope_a 59943300-0000-4000-8000-000000000003
\set p433_scope_b 59943300-0000-4000-8000-000000000004
\set p433_event 59943300-0000-4000-8000-000000000005
\set p433_conv 59943300-0000-4000-8000-000000000201
\set p433_conv_missing 59943300-0000-4000-8000-000000000299

INSERT INTO platform.organizations (id, name) VALUES (:'p433_org_a', 'P433 Organization A'), (:'p433_org_b', 'P433 Organization B');
INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (:'p433_scope_a', :'p433_org_a', 'organization', :'p433_org_a', 1), (:'p433_scope_b', :'p433_org_b', 'organization', :'p433_org_b', 1);

-- n: 1 admin A, 2 responsible sales member, 3 sales colleague without a grant on the conversation, 4 admin of organization B.
CREATE TEMP TABLE p433_actor (n INTEGER PRIMARY KEY, org UUID, role platform.business_role, bundle UUID, bundle_version INTEGER);
INSERT INTO p433_actor VALUES
  (1, :'p433_org_a', 'admin', :'p433_admin_bundle', :'p433_admin_version'), (2, :'p433_org_a', 'sales', :'p433_sales_bundle', :'p433_sales_version'),
  (3, :'p433_org_a', 'sales', :'p433_sales_bundle', :'p433_sales_version'), (4, :'p433_org_b', 'admin', :'p433_admin_bundle', :'p433_admin_version');
INSERT INTO auth.users (id, email, raw_user_meta_data)
  SELECT ('59943300-0000-4000-8000-0000000001' || lpad(n::TEXT, 2, '0'))::UUID, 'p433-' || n || '@example.invalid', '{}'::JSONB FROM p433_actor;
INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version)
  SELECT ('59943300-0000-4000-8000-0000000002' || lpad(n::TEXT, 2, '0'))::UUID, ('59943300-0000-4000-8000-0000000001' || lpad(n::TEXT, 2, '0'))::UUID,
    'P433 Actor ' || n, 'active', 1 FROM p433_actor;
INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT ('59943300-0000-4000-8000-0000000003' || lpad(n::TEXT, 2, '0'))::UUID, org,
    ('59943300-0000-4000-8000-0000000002' || lpad(n::TEXT, 2, '0'))::UUID, 'active', role, bundle FROM p433_actor;
-- Scoped-role model (as the case chat suite): the administrators are system admins of their organization.
UPDATE platform.organization_memberships SET is_system_admin = TRUE
WHERE id IN ('59943300-0000-4000-8000-000000000301', '59943300-0000-4000-8000-000000000304');
INSERT INTO platform.membership_scope_assignments (id, organization_id, membership_id, scope_id, scope_version, assignment_version, granted,
  actor_kind, actor_profile_id, reason, request_id)
VALUES
  ('59943300-0000-4000-8000-000000000041', :'p433_org_a', '59943300-0000-4000-8000-000000000301', :'p433_scope_a', 1, 1, TRUE, 'system', NULL,
    'P433 admin A scope', '59943300-0000-4000-8000-000000000051'),
  ('59943300-0000-4000-8000-000000000042', :'p433_org_b', '59943300-0000-4000-8000-000000000304', :'p433_scope_b', 1, 1, TRUE, 'system', NULL,
    'P433 admin B scope', '59943300-0000-4000-8000-000000000052');

INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref, provider_conversation_ref,
  provider_event_variant_ref, provider_request_id, waha_session_name, payload_id, event_type, provider_occurred_at, verification_status,
  raw_payload, verification_headers, verification_evidence_ref, payload_sha256, request_id)
VALUES (:'p433_event', :'p433_org_a', 'waha', 'waha:crm_primary', NULL, NULL, 'synthetic:p433:event', 'crm_primary', 'p433-event', 'message.any',
  '2026-12-01 08:00:00+00', 'verified', '{"payload":{"fromMe":false}}'::JSONB, '{"synthetic":true}'::JSONB, 'p433:verified-fixture',
  repeat('43', 32), '59943300-0000-4000-8000-000000000053');
INSERT INTO platform.communication_conversations (id, organization_id, responsible_sales_membership_id, queue, status, subject,
  waha_session_name, current_scope_id, current_scope_version, created_from_webhook_event_id, sales_authority_source,
  amocrm_account_id, amocrm_lead_id, amocrm_contact_id)
VALUES (:'p433_conv', :'p433_org_a', '59943300-0000-4000-8000-000000000302', 'sales', 'open', 'P433 chat', 'crm_primary',
  :'p433_scope_a', 1, :'p433_event', 'provider_linked', 4331, 4332, 4333);

SELECT 'inbox:' || :'p433_org_a' || ':' || :'p433_conv' AS p433_topic,
       'inbox:' || :'p433_org_b' || ':' || :'p433_conv' AS p433_topic_foreign_org,
       'inbox:' || :'p433_org_a' || ':' || :'p433_conv_missing' AS p433_topic_missing,
       'inbox:' || :'p433_org_a' || ':not-a-uuid' AS p433_topic_malformed
\gset
SELECT jsonb_build_object('sub', u.id, 'role', 'authenticated', 'platform_role', a.role, 'platform_access_version', 1,
  'platform_organization_id', a.org, 'platform_membership_id', ('59943300-0000-4000-8000-0000000003' || lpad(a.n::TEXT, 2, '0'))::UUID,
  'platform_bundle_id', a.bundle, 'platform_bundle_version', a.bundle_version)::TEXT AS claims
FROM p433_actor a JOIN auth.users u ON u.id = ('59943300-0000-4000-8000-0000000001' || lpad(a.n::TEXT, 2, '0'))::UUID WHERE a.n = 1
\gset admin_a_
SELECT jsonb_build_object('sub', u.id, 'role', 'authenticated', 'platform_role', a.role, 'platform_access_version', 1,
  'platform_organization_id', a.org, 'platform_membership_id', ('59943300-0000-4000-8000-0000000003' || lpad(a.n::TEXT, 2, '0'))::UUID,
  'platform_bundle_id', a.bundle, 'platform_bundle_version', a.bundle_version)::TEXT AS claims
FROM p433_actor a JOIN auth.users u ON u.id = ('59943300-0000-4000-8000-0000000001' || lpad(a.n::TEXT, 2, '0'))::UUID WHERE a.n = 2
\gset owner_
SELECT jsonb_build_object('sub', u.id, 'role', 'authenticated', 'platform_role', a.role, 'platform_access_version', 1,
  'platform_organization_id', a.org, 'platform_membership_id', ('59943300-0000-4000-8000-0000000003' || lpad(a.n::TEXT, 2, '0'))::UUID,
  'platform_bundle_id', a.bundle, 'platform_bundle_version', a.bundle_version)::TEXT AS claims
FROM p433_actor a JOIN auth.users u ON u.id = ('59943300-0000-4000-8000-0000000001' || lpad(a.n::TEXT, 2, '0'))::UUID WHERE a.n = 3
\gset other_
SELECT jsonb_build_object('sub', u.id, 'role', 'authenticated', 'platform_role', a.role, 'platform_access_version', 1,
  'platform_organization_id', a.org, 'platform_membership_id', ('59943300-0000-4000-8000-0000000003' || lpad(a.n::TEXT, 2, '0'))::UUID,
  'platform_bundle_id', a.bundle, 'platform_bundle_version', a.bundle_version)::TEXT AS claims
FROM p433_actor a JOIN auth.users u ON u.id = ('59943300-0000-4000-8000-0000000001' || lpad(a.n::TEXT, 2, '0'))::UUID WHERE a.n = 4
\gset admin_b_

-- The reader: first ping is sent, the same state right after is throttled, a change always goes out, left removes the row.
SET request.jwt.claims TO :'admin_a_claims';
SET ROLE authenticated;
SELECT pg_temp.p433_ping(:'p433_conv', 'viewing') AS first_ping, pg_temp.p433_ping(:'p433_conv', 'viewing') AS repeat_ping,
  pg_temp.p433_ping(:'p433_conv', 'typing') AS typing_ping, pg_temp.p433_ping(:'p433_conv', 'typing') AS typing_repeat,
  pg_temp.p433_ping(:'p433_conv', 'dancing') AS bad_state, pg_temp.p433_ping(:'p433_conv_missing', 'viewing') AS missing_conversation,
  pg_temp.p433_ping(NULL, 'viewing') AS null_conversation
\gset
-- Receiving: the reader sees the broadcasts of this conversation's topic.
SELECT set_config('realtime.topic', :'p433_topic', TRUE);
SELECT count(*)::TEXT AS reader_sees FROM realtime.messages WHERE topic = :'p433_topic' AND event = 'presence'
\gset
RESET ROLE;
SELECT pg_temp.p433_assert(:'first_ping' = 'true', 'a reader could not announce presence');
SELECT pg_temp.p433_assert(:'repeat_ping' = 'false', 'the same state inside 3 seconds was not throttled');
SELECT pg_temp.p433_assert(:'typing_ping' = 'true', 'a state change was throttled');
SELECT pg_temp.p433_assert(:'typing_repeat' = 'false', 'a repeated typing ping was not throttled');
SELECT pg_temp.p433_assert(:'bad_state' = '22023', 'an unknown state was accepted');
SELECT pg_temp.p433_assert(:'missing_conversation' = '42501', 'a missing conversation was accepted');
SELECT pg_temp.p433_assert(:'null_conversation' = '22023', 'a null conversation was accepted');
SELECT pg_temp.p433_assert(:'reader_sees' = '2', 'the reader did not receive exactly the two sent broadcasts');

-- The broadcast is private, carries the name from the database (never an argument) and no text.
SELECT count(*)::TEXT AS sent_total, bool_and(private)::TEXT AS all_private,
  bool_and(payload ->> 'membershipId' = '59943300-0000-4000-8000-000000000301')::TEXT AS own_membership,
  bool_and(payload ->> 'fullName' = 'P433 Actor 1' AND payload ->> 'shortName' = 'P433 A.')::TEXT AS name_from_db,
  bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(payload) AS k) = ARRAY['at', 'fullName', 'membershipId', 'shortName', 'state'])::TEXT AS only_known_keys
FROM realtime.messages WHERE topic = :'p433_topic' AND event = 'presence' AND extension = 'broadcast'
\gset
SELECT pg_temp.p433_assert(:'sent_total' = '2' AND :'all_private' = 'true', 'presence broadcasts are missing or not private');
SELECT pg_temp.p433_assert(:'own_membership' = 'true' AND :'name_from_db' = 'true', 'the sender identity did not come from the database');
SELECT pg_temp.p433_assert(:'only_known_keys' = 'true', 'the presence payload carries unexpected fields');

-- After the interval the same state goes out again; left always goes out and clears the throttle row.
UPDATE platform_private.inbox_presence_throttle SET last_sent_at = last_sent_at - interval '5 seconds';
SET request.jwt.claims TO :'admin_a_claims';
SET ROLE authenticated;
SELECT pg_temp.p433_ping(:'p433_conv', 'typing') AS typing_later, pg_temp.p433_ping(:'p433_conv', 'left') AS left_ping
\gset
RESET ROLE;
SELECT pg_temp.p433_assert(:'typing_later' = 'true' AND :'left_ping' = 'true', 'the throttle did not release after 3 seconds, or left was refused');
SELECT pg_temp.p433_assert(NOT EXISTS (SELECT 1 FROM platform_private.inbox_presence_throttle), 'left left a throttle row behind');

-- A sales colleague with no grant on the conversation, another organization's admin, anon and service_role are refused;
-- they also receive nothing from the topic.
SET request.jwt.claims TO :'other_claims';
SET ROLE authenticated;
SELECT set_config('realtime.topic', :'p433_topic', TRUE);
SELECT count(*)::TEXT AS other_sees FROM realtime.messages WHERE topic = :'p433_topic'
\gset
RESET ROLE;
SET request.jwt.claims TO :'admin_b_claims';
SET ROLE authenticated;
SELECT pg_temp.p433_ping(:'p433_conv', 'viewing') AS foreign_ping
\gset
SELECT set_config('realtime.topic', :'p433_topic', TRUE);
SELECT count(*)::TEXT AS foreign_sees FROM realtime.messages WHERE topic = :'p433_topic'
\gset
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.p433_ping(:'p433_conv', 'viewing') AS anon_ping
\gset
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.p433_ping(:'p433_conv', 'viewing') AS service_ping
\gset
RESET ROLE;
SET request.jwt.claims TO :'other_claims';
SET ROLE authenticated;
SELECT pg_temp.p433_ping(:'p433_conv', 'viewing') AS other_ping
\gset
RESET ROLE;
SELECT pg_temp.p433_assert(:'other_ping' = '42501', 'a member without access to the conversation could announce presence');
SELECT pg_temp.p433_assert(:'foreign_ping' = '42501', 'another organization could announce presence');
SELECT pg_temp.p433_assert(:'anon_ping' = '42501' AND :'service_ping' = '42501', 'anon or service_role could announce presence');
SELECT pg_temp.p433_assert(:'other_sees' = '0' AND :'foreign_sees' = '0', 'someone without access received the topic');
SELECT pg_temp.p433_assert((SELECT count(*) FROM realtime.messages WHERE topic = :'p433_topic') = 4,
  'refused pings must not broadcast (only the four accepted ones exist)');

-- 063's receive-only posture stays: the browser role cannot write realtime.messages, nor read the throttle table.
SELECT pg_temp.p433_assert(
  NOT has_table_privilege('authenticated', 'realtime.messages', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'platform_private.inbox_presence_throttle', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform_private.inbox_presence_throttle', 'INSERT')
  AND (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'platform_private.inbox_presence_throttle'::regclass)
  AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages' AND cmd IN ('INSERT', 'ALL')
    AND 'authenticated' = ANY (roles)),
  'the browser role gained a write path to Realtime or the throttle table');
SELECT pg_temp.p433_assert(
  has_function_privilege('authenticated', 'platform.inbox_presence_ping_v1(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.inbox_presence_ping_v1(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.inbox_presence_ping_v1(uuid,text)', 'EXECUTE'),
  'presence ping grants drifted');

SELECT 'P433_INBOX_PRESENCE_SUITE_PASSED' AS p433_suite_marker;
ROLLBACK;
