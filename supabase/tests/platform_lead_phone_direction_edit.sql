\set ON_ERROR_STOP on
-- Boundary suite for migration 439 (platform.set_lead_phone_v1 / set_lead_direction_v1, the phone and the
-- interest direction of a lead edited after creation). Proves, on the real create_manual_sales_lead path:
--  * the access gate: the Admin may edit; a Student, a member without the lead sales permission, a user without
--    a membership, anon and service_role are refused (42501) and nothing changes;
--  * the phone: stored in the canonical +country form (a Kyrgyz «0…» spelling, spaces and brackets read as +996…),
--    a number without a country code or with letters refused (22023), clearing refused, the stale expected phone
--    (PT409), a number of ANOTHER active client refused whatever its spelling (23505) while the same client's own
--    number or an inactive client's number is no conflict; the client of another lead is untouched; conversation
--    links are untouched;
--  * the direction: the five codes and clearing (NULL), anything else refused by the column CHECK (22023), the
--    stale expected value (PT409);
--  * idempotency: the same request id and payload replays the stored answer (one audit event), another payload
--    under the id is a conflict (22023), another actor under the id is a conflict;
--  * the audit event keeps only the last four digits of a number;
--  * the posture of the new objects (definer / invoker, search_path, grants, forced RLS on the receipts).
-- Isolated synthetic SQL fixtures only.
BEGIN;

CREATE FUNCTION pg_temp.n439_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n439_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N439: %', message; END IF;
END
$$;
-- SQLSTATE and message of a failing statement, or 'ok'.
CREATE FUNCTION pg_temp.n439_error(sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql; RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ':' || SQLERRM;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.n439_id(INTEGER), pg_temp.n439_assert(BOOLEAN, TEXT), pg_temp.n439_error(TEXT)
  TO authenticated, anon, service_role;

-- Actors: 1 Admin (system), 2 Student, 3 coarse curator (no lead sales permission), 4 user without a membership.
CREATE TEMP TABLE n439_actors(n INTEGER, coarse platform.business_role);
INSERT INTO n439_actors VALUES (1, 'admin'), (2, 'student'), (3, 'curator');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n439_id(1), 'N439 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n439_id(100 + n), 'n439-' || n || '@example.invalid', '{}'::JSONB FROM n439_actors;
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.n439_id(199), 'n439-none@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n439_id(200 + n), pg_temp.n439_id(100 + n), 'N439 Actor ' || n, 'active', 1 FROM n439_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n439_id(300 + a.n), pg_temp.n439_id(1), pg_temp.n439_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1)
  FROM n439_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.n439_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.n439_id(401), pg_temp.n439_id(1), 'organization', pg_temp.n439_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.n439_id(1), pg_temp.n439_id(301), pg_temp.n439_id(401), 1, 1, TRUE, 'system',
    'N439 synthetic organization scope', pg_temp.n439_id(601));

CREATE FUNCTION pg_temp.n439_claims(n INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n439_id(100 + n),
    'claims', jsonb_build_object('sub', pg_temp.n439_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT
$$;
SELECT pg_temp.n439_claims(1) AS n439_admin \gset
SELECT pg_temp.n439_claims(2) AS n439_student \gset
SELECT pg_temp.n439_claims(3) AS n439_curator \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n439_id(199),
  'claims', jsonb_build_object('sub', pg_temp.n439_id(199), 'role', 'authenticated'))) -> 'claims')::TEXT AS n439_none \gset
SELECT '{"role":"service_role"}' AS n439_service \gset
SELECT '{"role":"anon"}' AS n439_anon \gset

-- Two leads of two different people, created through the real manual path as the Admin.
SET LOCAL request.jwt.claims TO :'n439_admin';
SET LOCAL ROLE authenticated;
SELECT platform.create_manual_sales_lead(pg_temp.n439_id(1), pg_temp.n439_id(1001), 'N439 Aruzhan Primerova', '+996 555 000 001',
  NULL, 'office', pg_temp.n439_id(301), 'CN') ->> 'lead_id' AS n439_lead_a \gset
SELECT platform.create_manual_sales_lead(pg_temp.n439_id(1), pg_temp.n439_id(1002), 'N439 Bekzat Primerov', '+996 555 000 002',
  NULL, 'office', pg_temp.n439_id(301), NULL) ->> 'lead_id' AS n439_lead_b \gset
RESET ROLE;
SELECT pg_temp.n439_assert(:'n439_lead_a' <> '' AND :'n439_lead_b' <> '' AND :'n439_lead_a' <> :'n439_lead_b', 'two leads created');
SELECT l.client_id AS n439_client_a FROM platform.leads l WHERE l.id = :'n439_lead_a' \gset
SELECT l.client_id AS n439_client_b FROM platform.leads l WHERE l.id = :'n439_lead_b' \gset

-- A conversation bound to client A: the edit must not move it.
INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref,
  provider_conversation_ref, provider_event_variant_ref, provider_request_id, waha_session_name, payload_id, event_type,
  provider_occurred_at, verification_status, raw_payload, verification_headers, verification_evidence_ref, payload_sha256,
  received_at, request_id)
VALUES (pg_temp.n439_id(2050), pg_temp.n439_id(1), 'waha', 'waha:crm_primary', NULL, NULL, 'n439-event', 'crm_primary',
  'n439-event', 'session.status', TIMESTAMPTZ '2026-10-01 08:00:00+00', 'verified',
  '{"event":"session.status","session":"crm_primary","payload":{"name":"crm_primary","status":"WORKING"}}'::JSONB,
  '{"hmac_verified":true}'::JSONB, 'synthetic:n439', repeat('3', 64), TIMESTAMPTZ '2026-10-01 08:00:01+00', pg_temp.n439_id(2051));
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, sales_authority_source, queue,
  status, subject, waha_session_name, canonical_client_id, current_scope_id, current_scope_version, created_from_webhook_event_id)
VALUES (pg_temp.n439_id(2001), pg_temp.n439_id(1), pg_temp.n439_id(301), 'platform_intake', 'sales', 'open', 'N439 chat',
  'crm_primary', :'n439_client_a', pg_temp.n439_id(401), 1, pg_temp.n439_id(2050));
SELECT count(*) AS n439_conversations_before FROM platform.communication_conversations
  WHERE canonical_client_id = :'n439_client_a' \gset

-- ---------------------------------------------------------------------------
-- 1. Access gate.
-- ---------------------------------------------------------------------------
SELECT format('SELECT platform.set_lead_phone_v1(%L, %L, NULL, %L)', :'n439_lead_a', pg_temp.n439_id(3001), '+996555000101') AS n439_call_phone \gset
SELECT format('SELECT platform.set_lead_direction_v1(%L, %L, NULL, %L)', :'n439_lead_a', pg_temp.n439_id(3002), 'MY') AS n439_call_dir \gset
SET LOCAL request.jwt.claims TO :'n439_student';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n439_assert(pg_temp.n439_error(:'n439_call_phone') LIKE '42501:%'
  AND pg_temp.n439_error(:'n439_call_dir') LIKE '42501:%', 'a Student is refused');
SET LOCAL request.jwt.claims TO :'n439_curator';
SELECT pg_temp.n439_assert(pg_temp.n439_error(:'n439_call_phone') LIKE '42501:%'
  AND pg_temp.n439_error(:'n439_call_dir') LIKE '42501:%', 'a member without the lead sales permission is refused');
SET LOCAL request.jwt.claims TO :'n439_none';
SELECT pg_temp.n439_assert(pg_temp.n439_error(:'n439_call_phone') LIKE '42501:%'
  AND pg_temp.n439_error(:'n439_call_dir') LIKE '42501:%', 'a user without a membership is refused');
RESET ROLE;
SET LOCAL request.jwt.claims TO :'n439_anon';
SET LOCAL ROLE anon;
SELECT pg_temp.n439_assert(pg_temp.n439_error(:'n439_call_phone') LIKE '42501:%', 'anon is refused');
RESET ROLE;
SET LOCAL request.jwt.claims TO :'n439_service';
SET LOCAL ROLE service_role;
SELECT pg_temp.n439_assert(pg_temp.n439_error(:'n439_call_phone') LIKE '42501:%', 'service_role is refused');
RESET ROLE;
SELECT pg_temp.n439_assert((SELECT normalized_phone FROM platform.clients WHERE id = :'n439_client_a') = '+996555000001'
  AND (SELECT interest_direction FROM platform.leads WHERE id = :'n439_lead_a') = 'CN'
  AND NOT EXISTS (SELECT 1 FROM platform_private.lead_contact_edit_receipts),
  'refused calls change nothing and leave no receipt');
-- An unknown lead looks the same as one without access.
SET LOCAL request.jwt.claims TO :'n439_admin';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n439_assert(pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, NULL, %L)',
  pg_temp.n439_id(9999), pg_temp.n439_id(3003), '+996555000103')) LIKE '42501:%', 'an unknown lead is refused as no access');

-- ---------------------------------------------------------------------------
-- 2. Phone.
-- ---------------------------------------------------------------------------
-- Typed the way a person writes it: Kyrgyz national form with spaces and brackets.
SELECT platform.set_lead_phone_v1(:'n439_lead_a', pg_temp.n439_id(3010), '+996 555 000 001', '0 (555) 000-101') AS n439_phone_ok \gset
SELECT pg_temp.n439_assert((:'n439_phone_ok'::JSONB ->> 'status') = 'saved' AND (:'n439_phone_ok'::JSONB ->> 'phone') = '+996555000101'
  AND (:'n439_phone_ok'::JSONB ->> 'changed')::BOOLEAN, 'the phone is saved in the canonical form');
RESET ROLE;
SELECT pg_temp.n439_assert((SELECT phone = '+996555000101' AND normalized_phone = '+996555000101' FROM platform.clients WHERE id = :'n439_client_a')
  AND (SELECT normalized_phone = '+996555000002' FROM platform.clients WHERE id = :'n439_client_b'),
  'only the lead''s client changed');
SET LOCAL ROLE authenticated;
-- Invalid input.
SELECT pg_temp.n439_assert(
  pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3011), '+996555000101', 'call me')) LIKE '22023:%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3012), '+996555000101', '12345')) LIKE '22023:%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3013), '+996555000101', '555 123 456')) LIKE '22023:%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, NULL)', :'n439_lead_a', pg_temp.n439_id(3014), '+996555000101')) LIKE '22023:%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, NULL, %L, %L)', :'n439_lead_a', '+996555000101', '+996555000102')) LIKE '22023:%',
  'text, too few digits, no country code, no value and no request id are refused as invalid');
-- Stale expected phone.
SELECT pg_temp.n439_assert(pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, %L)',
  :'n439_lead_a', pg_temp.n439_id(3015), '+996555000001', '+996555000102')) LIKE 'PT409:%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, NULL, %L)',
  :'n439_lead_a', pg_temp.n439_id(3016), '+996555000102')) LIKE 'PT409:%', 'a stale expected phone is PT409');
-- The number of another active client, in any spelling, is refused.
SELECT pg_temp.n439_assert(
  pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3017), '+996555000101', '+996555000002')) LIKE '23505:%lead_contact_phone_taken%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3018), '+996555000101', '0555 000 002')) LIKE '23505:%lead_contact_phone_taken%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3019), '+996555000101', '996555000002')) LIKE '23505:%lead_contact_phone_taken%',
  'a number of another active client is refused whatever its spelling');
RESET ROLE;
SELECT pg_temp.n439_assert((SELECT normalized_phone = '+996555000101' FROM platform.clients WHERE id = :'n439_client_a')
  AND NOT EXISTS (SELECT 1 FROM platform_private.lead_contact_edit_receipts WHERE request_id IN (pg_temp.n439_id(3017), pg_temp.n439_id(3018), pg_temp.n439_id(3019))),
  'a refused phone changes nothing and leaves no receipt');
SET LOCAL ROLE authenticated;
-- The same number again is no conflict with itself (a no-op).
SELECT platform.set_lead_phone_v1(:'n439_lead_a', pg_temp.n439_id(3020), '+996555000101', '+996 555 000 101') ->> 'changed' AS n439_noop \gset
SELECT pg_temp.n439_assert(:'n439_noop' = 'false', 'the same number is a no-op, not a conflict with itself');
-- The number of an inactive client is no conflict (only active clients are matched by number).
RESET ROLE;
UPDATE platform.clients SET lifecycle_state = 'inactive' WHERE id = :'n439_client_b';
SET LOCAL request.jwt.claims TO :'n439_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_lead_phone_v1(:'n439_lead_a', pg_temp.n439_id(3021), '+996555000101', '+996555000002') ->> 'phone' AS n439_free \gset
SELECT pg_temp.n439_assert(:'n439_free' = '+996555000002', 'the number of an inactive client is free');
RESET ROLE;
UPDATE platform.clients SET lifecycle_state = 'active' WHERE id = :'n439_client_b';
-- Conversation links untouched.
SELECT pg_temp.n439_assert((SELECT count(*) FROM platform.communication_conversations WHERE canonical_client_id = :'n439_client_a')
  = :n439_conversations_before, 'conversation links are not touched');

-- ---------------------------------------------------------------------------
-- 3. Direction.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n439_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_lead_direction_v1(:'n439_lead_a', pg_temp.n439_id(3030), 'CN', 'MY') AS n439_dir_ok \gset
RESET ROLE;
SELECT pg_temp.n439_assert((:'n439_dir_ok'::JSONB ->> 'direction') = 'MY' AND (:'n439_dir_ok'::JSONB ->> 'changed')::BOOLEAN
  AND (SELECT interest_direction = 'MY' FROM platform.leads WHERE id = :'n439_lead_a'), 'the direction is saved');
SET LOCAL ROLE authenticated;
SELECT pg_temp.n439_assert((SELECT bool_and(platform.set_lead_direction_v1(:'n439_lead_a', pg_temp.n439_id(3040 + i::INTEGER), prev, code) ->> 'direction' = code)
  FROM (SELECT code, i, lag(code, 1, 'MY') OVER (ORDER BY i) AS prev FROM unnest(ARRAY['CN','MY','EU','AE','TR']) WITH ORDINALITY AS t(code, i)) s),
  'the five codes are accepted');
SELECT pg_temp.n439_assert(pg_temp.n439_error(format('SELECT platform.set_lead_direction_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3050), 'TR', 'XX')) LIKE '22023:%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_direction_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3051), 'TR', 'cn')) LIKE '22023:%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_direction_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3052), 'TR', '')) LIKE '22023:%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_direction_v1(%L, NULL, %L, %L)', :'n439_lead_a', 'TR', 'CN')) LIKE '22023:%',
  'a code outside the CHECK, a lower-case code, an empty one and no request id are refused as invalid');
SELECT pg_temp.n439_assert(pg_temp.n439_error(format('SELECT platform.set_lead_direction_v1(%L, %L, %L, %L)', :'n439_lead_a', pg_temp.n439_id(3053), 'CN', 'MY')) LIKE 'PT409:%',
  'a stale expected direction is PT409');
SELECT platform.set_lead_direction_v1(:'n439_lead_a', pg_temp.n439_id(3054), 'TR', NULL) ->> 'direction' IS NULL AS n439_cleared \gset
SELECT pg_temp.n439_assert(:'n439_cleared'::BOOLEAN AND (SELECT interest_direction IS NULL FROM platform.leads WHERE id = :'n439_lead_a'),
  'NULL clears the direction');
RESET ROLE;
SELECT pg_temp.n439_assert((SELECT interest_direction IS NULL FROM platform.leads WHERE id = :'n439_lead_b'),
  'the other lead is untouched');
SET LOCAL ROLE authenticated;

-- ---------------------------------------------------------------------------
-- 4. Idempotency and the audit event.
-- ---------------------------------------------------------------------------
RESET ROLE;
SELECT count(*) AS n439_audit_before FROM platform.audit_events WHERE action = 'lead.contact.update' \gset
SELECT platform.set_lead_direction_v1(:'n439_lead_b', pg_temp.n439_id(3060), NULL, 'EU') AS n439_first \gset
SELECT platform.set_lead_direction_v1(:'n439_lead_b', pg_temp.n439_id(3060), NULL, 'EU') AS n439_replay \gset
RESET ROLE;
SELECT pg_temp.n439_assert(:'n439_first'::JSONB = :'n439_replay'::JSONB
  AND (SELECT count(*) FROM platform.audit_events WHERE action = 'lead.contact.update') = :n439_audit_before + 1,
  'a replay returns the stored answer and writes one audit event');
SET LOCAL ROLE authenticated;
SET LOCAL ROLE authenticated;
SELECT pg_temp.n439_assert(pg_temp.n439_error(format('SELECT platform.set_lead_direction_v1(%L, %L, NULL, %L)', :'n439_lead_b', pg_temp.n439_id(3060), 'AE')) LIKE '22023:%request_conflict%'
  AND pg_temp.n439_error(format('SELECT platform.set_lead_direction_v1(%L, %L, NULL, %L)', :'n439_lead_a', pg_temp.n439_id(3060), 'EU')) LIKE '22023:%request_conflict%',
  'another payload under the same request id is a conflict');
SELECT pg_temp.n439_assert(pg_temp.n439_error(format('SELECT platform.set_lead_phone_v1(%L, %L, %L, %L)', :'n439_lead_b', pg_temp.n439_id(3060), '+996555000002', '+996555000202')) LIKE '22023:%request_conflict%',
  'a phone call cannot reuse a direction request id');
RESET ROLE;
SELECT pg_temp.n439_assert((SELECT count(*) FROM platform.audit_events WHERE action = 'lead.contact.update' AND resource_id = :'n439_lead_a'::UUID
    AND after_state ->> 'field' = 'phone') >= 2
  AND NOT EXISTS (SELECT 1 FROM platform.audit_events WHERE action = 'lead.contact.update'
    AND (before_state::TEXT ~ '[0-9]{5,}' OR after_state::TEXT ~ '[0-9]{5,}')),
  'the audit event keeps only the last four digits of a number');

-- ---------------------------------------------------------------------------
-- 5. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n439_assert(
  (SELECT bool_and(proconfig = ARRAY['search_path=""']) FROM pg_proc WHERE oid IN (
    'private.lead_contact_actor(uuid)'::REGPROCEDURE, 'private.set_lead_phone_v1(uuid,uuid,text,text)'::REGPROCEDURE,
    'private.set_lead_direction_v1(uuid,uuid,text,text)'::REGPROCEDURE, 'platform.set_lead_phone_v1(uuid,uuid,text,text)'::REGPROCEDURE,
    'platform.set_lead_direction_v1(uuid,uuid,text,text)'::REGPROCEDURE))
  AND (SELECT bool_and(prosecdef) FROM pg_proc WHERE oid IN ('private.set_lead_phone_v1(uuid,uuid,text,text)'::REGPROCEDURE,
    'private.set_lead_direction_v1(uuid,uuid,text,text)'::REGPROCEDURE, 'private.lead_contact_actor(uuid)'::REGPROCEDURE))
  AND NOT (SELECT bool_or(prosecdef) FROM pg_proc WHERE oid IN ('platform.set_lead_phone_v1(uuid,uuid,text,text)'::REGPROCEDURE,
    'platform.set_lead_direction_v1(uuid,uuid,text,text)'::REGPROCEDURE))
  AND has_function_privilege('authenticated', 'platform.set_lead_phone_v1(uuid,uuid,text,text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.set_lead_direction_v1(uuid,uuid,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.set_lead_phone_v1(uuid,uuid,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.set_lead_direction_v1(uuid,uuid,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.lead_contact_actor(uuid)', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'platform_private.lead_contact_edit_receipts', 'SELECT')
  AND (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'platform_private.lead_contact_edit_receipts'::REGCLASS),
  'function posture and forced RLS on the receipts');

SELECT 'N439_LEAD_PHONE_DIRECTION_EDIT_SUITE_PASSED' AS n439_suite_marker;
ROLLBACK;
