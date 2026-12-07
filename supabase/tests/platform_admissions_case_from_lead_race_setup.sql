\set ON_ERROR_STOP on
-- Migration 410, two-session race (setup, committed): one organization, its system Admin and one open lead.
-- Two sessions pick the same lead with different requests; the runner proves one case and a named refusal.
-- Isolated synthetic data only.
BEGIN;
INSERT INTO platform.organizations(id, name) VALUES ('41100000-0000-4000-8000-000000000001', 'N410 Race organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  VALUES ('41100000-0000-4000-8000-000000000101', 'n410-race-admin@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES ('41100000-0000-4000-8000-000000000201', '41100000-0000-4000-8000-000000000101', 'N410 Race Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id,
  is_system_admin)
  VALUES ('41100000-0000-4000-8000-000000000301', '41100000-0000-4000-8000-000000000001',
    '41100000-0000-4000-8000-000000000201', 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES ('41100000-0000-4000-8000-000000000401', '41100000-0000-4000-8000-000000000001', 'organization',
    '41100000-0000-4000-8000-000000000001', 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES ('41100000-0000-4000-8000-000000000001', '41100000-0000-4000-8000-000000000301',
    '41100000-0000-4000-8000-000000000401', 1, 1, TRUE, 'system', 'N410 race organization scope',
    '41100000-0000-4000-8000-000000000601');
CREATE TABLE public.a410_race_state(claims TEXT NOT NULL, lead_id UUID NOT NULL);
INSERT INTO public.a410_race_state(claims, lead_id)
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', '41100000-0000-4000-8000-000000000101',
    'claims', jsonb_build_object('sub', '41100000-0000-4000-8000-000000000101', 'role', 'authenticated'))) -> 'claims')::TEXT,
  platform_private.create_or_link_lead('41100000-0000-4000-8000-000000000001',
    platform_private.create_or_link_client('41100000-0000-4000-8000-000000000001', 'N410 Race Lead', NULL,
      '+996 555 411 001', 'n410-race', 'client', 'race', 'staff_recorded', statement_timestamp()),
    NULL, 'new', 'office', 'n410-race', 'lead', 'race', 'staff_recorded', statement_timestamp());
GRANT SELECT ON public.a410_race_state TO authenticated;
COMMIT;
SELECT 'A410_RACE_SETUP_DONE';
