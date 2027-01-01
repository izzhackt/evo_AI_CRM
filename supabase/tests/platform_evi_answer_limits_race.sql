\set ON_ERROR_STOP on

-- Eight tabs of one student ask at the same moment for the one answer left in the 10-minute window; exactly one may
-- take it. Run by test-postgres-authorization.sh: -v setup=1, then eight -v worker=1 in parallel, then plain (check and
-- clean up). Committed rows, own fictional organisation.

\if :{?setup}
-- The organisation must keep an active Admin (checked at commit), so it gets one next to the student.
BEGIN;
INSERT INTO platform.organizations(id, name) VALUES ('e0200000-0000-4000-8000-000000000001', 'Evi race organisation');
-- Without the old sign-up trigger, which would open a CRM account for each user that the cleanup would not find.
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id, email, raw_user_meta_data)
VALUES ('e0200000-0000-4000-8000-000000000101', 'evi-race@example.invalid', '{}'::JSONB),
  ('e0200000-0000-4000-8000-000000000102', 'evi-race-admin@example.invalid', '{}'::JSONB);
SET LOCAL session_replication_role = origin;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
VALUES ('e0200000-0000-4000-8000-000000000201', 'e0200000-0000-4000-8000-000000000101', 'Evi race student', 'active', 1),
  ('e0200000-0000-4000-8000-000000000202', 'e0200000-0000-4000-8000-000000000102', 'Evi race admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
SELECT membership_id, 'e0200000-0000-4000-8000-000000000001', profile_id, 'active', role,
  (SELECT id FROM platform.role_bundle_versions v WHERE v.role = m.role AND v.status = 'published' ORDER BY version DESC LIMIT 1),
  role = 'admin'
FROM (VALUES ('e0200000-0000-4000-8000-000000000301'::UUID, 'e0200000-0000-4000-8000-000000000201'::UUID, 'student'::platform.business_role),
  ('e0200000-0000-4000-8000-000000000302'::UUID, 'e0200000-0000-4000-8000-000000000202'::UUID, 'admin'::platform.business_role)) m(membership_id, profile_id, role);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
VALUES ('e0200000-0000-4000-8000-000000000401', 'e0200000-0000-4000-8000-000000000001', 'organization',
  'e0200000-0000-4000-8000-000000000001', 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
VALUES ('e0200000-0000-4000-8000-000000000001', 'e0200000-0000-4000-8000-000000000301',
  'e0200000-0000-4000-8000-000000000401', 1, 1, TRUE, 'system', 'Evi race scope', 'e0200000-0000-4000-8000-000000000501'),
  ('e0200000-0000-4000-8000-000000000001', 'e0200000-0000-4000-8000-000000000302',
  'e0200000-0000-4000-8000-000000000401', 1, 1, TRUE, 'system', 'Evi race scope', 'e0200000-0000-4000-8000-000000000502');
INSERT INTO platform_private.evi_answer_reservations (organization_id, membership_id, reserved_at)
SELECT 'e0200000-0000-4000-8000-000000000001', 'e0200000-0000-4000-8000-000000000301', clock_timestamp()
FROM generate_series(1, 39);
COMMIT;

\elif :{?worker}
BEGIN;
SELECT set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', 'e0200000-0000-4000-8000-000000000101',
  'claims', jsonb_build_object('sub', 'e0200000-0000-4000-8000-000000000101', 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE) \g /dev/null
SET LOCAL ROLE authenticated;
SELECT platform.reserve_evi_answer_v1() ->> 'reserved';
-- the first caller keeps its transaction open, so the others really arrive while it holds the lock
SELECT pg_sleep(0.5) \g /dev/null
COMMIT;

\else
SELECT CASE WHEN count(*) = 40 THEN 'EVI_ANSWER_LIMITS_RACE_PASSED' ELSE 'EVI_ANSWER_LIMITS_RACE_FAILED ' || count(*) END
FROM platform_private.evi_answer_reservations WHERE membership_id = 'e0200000-0000-4000-8000-000000000301';
SET session_replication_role = replica;
DELETE FROM platform_private.evi_answer_reservations WHERE organization_id = 'e0200000-0000-4000-8000-000000000001';
DELETE FROM platform.membership_scope_assignments WHERE organization_id = 'e0200000-0000-4000-8000-000000000001';
DELETE FROM platform.record_scopes WHERE organization_id = 'e0200000-0000-4000-8000-000000000001';
DELETE FROM platform.organization_memberships WHERE organization_id = 'e0200000-0000-4000-8000-000000000001';
DELETE FROM platform.profiles WHERE id IN ('e0200000-0000-4000-8000-000000000201', 'e0200000-0000-4000-8000-000000000202');
DELETE FROM auth.users WHERE id IN ('e0200000-0000-4000-8000-000000000101', 'e0200000-0000-4000-8000-000000000102');
DELETE FROM platform.organizations WHERE id = 'e0200000-0000-4000-8000-000000000001';
SET session_replication_role = origin;
\endif
