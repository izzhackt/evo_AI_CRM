\set ON_ERROR_STOP on
-- Seed for the company expenses migration, run by the chain right BEFORE it and committed: a synthetic organization with
-- «Маркетинг» spend of migration 265: a month-long USD entry, a one-day KGS entry that was cancelled, an old «SOM» code, a
-- currency without an EVO rate and an entry for a future period. The suite after the migration proves they moved into the
-- journal once. No real person, number or amount.
BEGIN;

CREATE FUNCTION pg_temp.ceps_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('ce5eed00-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;

INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.ceps_id(1), 'CEPS Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.ceps_id(101), 'ceps-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.ceps_id(201), pg_temp.ceps_id(101), 'CEPS Actor 1', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id,
  is_system_admin)
  VALUES (pg_temp.ceps_id(301), pg_temp.ceps_id(1), pg_temp.ceps_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.ceps_id(401), pg_temp.ceps_id(1), 'organization', pg_temp.ceps_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.ceps_id(1), pg_temp.ceps_id(301), pg_temp.ceps_id(401), 1, 1, TRUE, 'system', 'CEPS scope', pg_temp.ceps_id(601));
INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id)
  VALUES (pg_temp.ceps_id(1), 'USD', 87.5, pg_temp.ceps_id(301));

INSERT INTO platform_private.marketing_manual_spend(id, organization_id, request_id, period_start, period_end, amount_minor,
  currency, campaign, note, cancels_spend_id, created_by, created_at) VALUES
  (pg_temp.ceps_id(701), pg_temp.ceps_id(1), pg_temp.ceps_id(801), DATE '2026-12-01', DATE '2026-12-31', 31000, 'USD',
    'ceps-winter', 'CEPS monthly ads', NULL, pg_temp.ceps_id(301), TIMESTAMPTZ '2026-12-05 12:00+06'),
  (pg_temp.ceps_id(702), pg_temp.ceps_id(1), pg_temp.ceps_id(802), DATE '2026-12-10', DATE '2026-12-10', 5000, 'KGS',
    NULL, NULL, NULL, pg_temp.ceps_id(301), TIMESTAMPTZ '2026-12-10 12:00+06'),
  (pg_temp.ceps_id(703), pg_temp.ceps_id(1), pg_temp.ceps_id(803), DATE '2026-12-10', DATE '2026-12-10', 5000, 'KGS',
    NULL, NULL, pg_temp.ceps_id(702), pg_temp.ceps_id(301), TIMESTAMPTZ '2026-12-11 12:00+06'),
  (pg_temp.ceps_id(704), pg_temp.ceps_id(1), pg_temp.ceps_id(804), DATE '2026-10-01', DATE '2026-10-31', 700000, 'SOM',
    NULL, NULL, NULL, pg_temp.ceps_id(301), TIMESTAMPTZ '2026-10-02 12:00+06'),
  (pg_temp.ceps_id(705), pg_temp.ceps_id(1), pg_temp.ceps_id(805), DATE '2026-09-01', DATE '2026-09-30', 900, 'CNY',
    NULL, NULL, NULL, pg_temp.ceps_id(301), TIMESTAMPTZ '2026-09-02 12:00+06'),
  (pg_temp.ceps_id(706), pg_temp.ceps_id(1), pg_temp.ceps_id(806), DATE '2030-03-01', DATE '2030-03-31', 100, 'KGS',
    NULL, NULL, NULL, pg_temp.ceps_id(301), TIMESTAMPTZ '2026-12-20 12:00+06');

COMMIT;
