\set ON_ERROR_STOP on

-- Acceptance for migration 433: Realtime Presence on `inbox:<organization>:<conversation>` is authorized by the database.
-- Only staff who can read that conversation in full may write (and so receive) presence; a colleague without access to it,
-- another organization, a malformed topic and every non-presence extension are refused. Synthetic rows, rolled back.
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.p433_assert(p_condition BOOLEAN, p_message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Migration 433 assertion failed: %', p_message; END IF;
END
$$;
-- One presence write as the signed-in role, the way Realtime checks it: 'ok' or the SQLSTATE that refused it.
CREATE OR REPLACE FUNCTION pg_temp.p433_write(p_topic TEXT, p_extension TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('realtime.topic', p_topic, TRUE);
  BEGIN
    INSERT INTO realtime.messages (topic, extension, payload, event, private) VALUES (p_topic, p_extension, '{}', 'presence', TRUE);
    RETURN 'ok';
  EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE;
  END;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.p433_assert(BOOLEAN, TEXT), pg_temp.p433_write(TEXT, TEXT) TO authenticated, anon;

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

-- Admin of the organization: allowed on presence; broadcast and a malformed or missing topic are refused.
SET request.jwt.claims TO :'admin_a_claims';
SET ROLE authenticated;
SELECT pg_temp.p433_write(:'p433_topic', 'presence') AS admin_ok, pg_temp.p433_write(:'p433_topic', 'broadcast') AS admin_broadcast,
  pg_temp.p433_write(:'p433_topic_missing', 'presence') AS admin_missing, pg_temp.p433_write(:'p433_topic_malformed', 'presence') AS admin_malformed,
  pg_temp.p433_write(:'p433_topic_foreign_org', 'presence') AS admin_foreign_topic
\gset
RESET ROLE;
SELECT pg_temp.p433_assert(:'admin_ok' = 'ok', 'staff with full access to the conversation could not join its presence channel');
SELECT pg_temp.p433_assert(:'admin_broadcast' = '42501', 'a client broadcast insert must stay closed');
SELECT pg_temp.p433_assert(:'admin_missing' = '42501', 'a conversation that does not exist must not be joinable');
SELECT pg_temp.p433_assert(:'admin_malformed' = '42501', 'a malformed topic must not be joinable');
SELECT pg_temp.p433_assert(:'admin_foreign_topic' = '42501', 'a topic of another organization must not be joinable');

-- A sales colleague with no grant on the conversation is refused (per-conversation grants themselves are proven by
-- platform_whatsapp_team_inbox.sql; this channel asks the same helper).
SET request.jwt.claims TO :'other_claims';
SET ROLE authenticated;
SELECT pg_temp.p433_write(:'p433_topic', 'presence') AS other_denied
\gset
RESET ROLE;
SELECT pg_temp.p433_assert(:'other_denied' = '42501', 'a member without access to the conversation joined its presence channel');

-- Another organization's admin cannot join this organization's conversation.
SET request.jwt.claims TO :'admin_b_claims';
SET ROLE authenticated;
SELECT pg_temp.p433_write(:'p433_topic', 'presence') AS foreign_org_denied
\gset
RESET ROLE;
SELECT pg_temp.p433_assert(:'foreign_org_denied' = '42501', 'another organization joined the presence channel');

-- No sign-in, no presence.
SET ROLE anon;
SELECT pg_temp.p433_write(:'p433_topic', 'presence') AS anon_state
\gset
RESET ROLE;
SELECT pg_temp.p433_assert(:'anon_state' <> 'ok', 'anon wrote presence');

SELECT pg_temp.p433_assert(
  has_function_privilege('authenticated', 'platform_private.inbox_presence_can_join(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform_private.inbox_presence_can_join(text)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.inbox_presence_can_join(text)', 'EXECUTE'),
  'presence helper grants drifted');

SELECT 'P433_INBOX_PRESENCE_SUITE_PASSED' AS p433_suite_marker;
ROLLBACK;
