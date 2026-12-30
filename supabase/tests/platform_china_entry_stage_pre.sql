\set ON_ERROR_STOP on
-- Seed for the China entry stage migration, run by the chain right BEFORE it and committed: a synthetic organization whose
-- China cases stand in «Новые» and «Подбор вузов», as the database allowed until then, next to cases that must not move.
-- The suite after the migration proves only the China cases left the two steps. No real person, number or file.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.ces_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('c4e70000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;

INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.ces_id(1), 'CES Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.ces_id(101), 'ces-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.ces_id(201), pg_temp.ces_id(101), 'CES Actor 1', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.ces_id(301), pg_temp.ces_id(1), pg_temp.ces_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.ces_id(401), pg_temp.ces_id(1), 'organization', pg_temp.ces_id(1), 1);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.ces_id(4500 + k), pg_temp.ces_id(1), 'student_case', pg_temp.ces_id(500 + k), 1
  FROM generate_series(1, 7) AS k;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.ces_id(1), pg_temp.ces_id(301), pg_temp.ces_id(401), 1, 1, TRUE, 'system', 'CES admin organization scope',
    pg_temp.ces_id(601));

-- Cases 501–507 are inserted past the guards, exactly as old code paths left them:
--  501 China «Новые» (active), 502 «Китай» «Подбор вузов» (pending), 503 «China» «Новые» (closed, hidden),
--  504 Malaysia «Новые» (active), 505 China «Оформление визы» (active), 506 Turkey «Подбор вузов» (pending),
--  507 no country «Новые» (pending).
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, operational_stage, state, handoff_at,
  closed_at, pipeline_hidden_at, current_scope_id, current_scope_version, pipeline_stage)
SELECT pg_temp.ces_id(500 + f.k), pg_temp.ces_id(1), pg_temp.ces_id(301),
  CASE WHEN f.state <> 'pending' THEN pg_temp.ces_id(301) END,
  'synthetic:ces:' || f.k, 'CES Student ' || f.k, f.country, 'Bachelor', 'intake', f.state::platform.student_case_state,
  CASE WHEN f.state <> 'pending' THEN clock_timestamp() END,
  CASE WHEN f.state = 'closed' THEN clock_timestamp() END,
  CASE WHEN f.state = 'closed' THEN clock_timestamp() END,
  pg_temp.ces_id(4500 + f.k), 1, f.stage
FROM (VALUES
  (1, 'CN', 'new', 'active'), (2, 'Китай', 'shortlist', 'pending'), (3, 'China', 'new', 'closed'),
  (4, 'MY', 'new', 'active'), (5, 'CN', 'visa', 'active'), (6, 'TR', 'shortlist', 'pending'), (7, NULL, 'new', 'pending'))
  AS f(k, country, stage, state);
SET LOCAL session_replication_role = origin;

COMMIT;
