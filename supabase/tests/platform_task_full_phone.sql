\set ON_ERROR_STOP on
-- Boundary suite for migration 418 (the client's whole number in call-task rows, owner decision 09.12.2026). Runs right after
-- 418 with its own synthetic organizations; every number and name is invented.
--
-- Proves:
--  1. contract: both readers keep their signatures and grants (authenticated only), the lead context keeps every old key;
--  2. the Admin reads the client's phone through staff_task_lead_context and through staff_task_lead_refs_v1 (one batch, a
--     client with a phone and a client without one: null, not a placeholder); the stored mask in the name is untouched;
--  3. no new access: a member without any permission, an Admin of another organization, a student-less anonymous caller and a
--     task whose lead the member cannot read get no phone (errors or no entry, exactly as before).
BEGIN;

DO $n418_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$n418_auth_role$;

CREATE FUNCTION pg_temp.n418_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('41800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n418_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N418: %', message; END IF;
END
$$;
-- Answer (or 'ERR <sqlstate>') of one statement under the given claims and database role.
CREATE FUNCTION pg_temp.n418_run(p_claims TEXT, p_role TEXT, p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE answer TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO answer;
  EXCEPTION WHEN OTHERS THEN answer := 'ERR ' || SQLSTATE;
  END;
  RESET ROLE;
  RETURN answer;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.n418_id(INTEGER) TO authenticated;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 Admin (system), 2 a member without any permission. Organization 2: 5 Admin.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n418_actors(n INTEGER, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO n418_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (5, 2, 'admin');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n418_id(1), 'N418 Fictional organization'),
  (pg_temp.n418_id(2), 'N418 Other fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n418_id(100 + n), 'n418-' || n || '@example.invalid', '{}'::JSONB FROM n418_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n418_id(200 + n), pg_temp.n418_id(100 + n), 'N418 Actor ' || n, 'active', 1 FROM n418_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n418_id(300 + a.n), pg_temp.n418_id(a.org), pg_temp.n418_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM n418_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.n418_id(301), pg_temp.n418_id(305));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.n418_id(401), pg_temp.n418_id(1), 'organization', pg_temp.n418_id(1), 1),
  (pg_temp.n418_id(402), pg_temp.n418_id(2), 'organization', pg_temp.n418_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.n418_id(1), pg_temp.n418_id(301), pg_temp.n418_id(401), 1, 1, TRUE, 'system',
    'N418 synthetic organization scope', pg_temp.n418_id(601)),
  (pg_temp.n418_id(2), pg_temp.n418_id(305), pg_temp.n418_id(402), 1, 1, TRUE, 'system',
    'N418 synthetic other-organization scope', pg_temp.n418_id(602));
UPDATE n418_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n418_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n418_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS n418_admin FROM n418_actors WHERE n = 1 \gset
SELECT claims AS n418_keyless FROM n418_actors WHERE n = 2 \gset
SELECT claims AS n418_other_admin FROM n418_actors WHERE n = 5 \gset

-- Two clients: one the way a missed call from an unknown number leaves it (name with the mask, phone stored),
-- one without any phone. A lead each; two call tasks linked to the leads, a third task without a lead.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state) VALUES
  (pg_temp.n418_id(4001), pg_temp.n418_id(1), 'Звонок +996 ••• 12 46 64', platform_private.normalize_person_name('Звонок +996 ••• 12 46 64'),
    '+996700124664', platform_private.normalize_person_phone('+996700124664'), 'active'),
  (pg_temp.n418_id(4002), pg_temp.n418_id(1), 'N418 Клиент без номера', platform_private.normalize_person_name('N418 Клиент без номера'),
    NULL, NULL, 'active');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
VALUES
  (pg_temp.n418_id(4101), pg_temp.n418_id(1), pg_temp.n418_id(4001), pg_temp.n418_id(301), 'new', 'phone_call', 'open'),
  (pg_temp.n418_id(4102), pg_temp.n418_id(1), pg_temp.n418_id(4002), pg_temp.n418_id(301), 'new', 'other', 'open');
INSERT INTO platform.staff_tasks(id, organization_id, creator_membership_id, assignee_membership_id, title)
  SELECT pg_temp.n418_id(t), pg_temp.n418_id(1), pg_temp.n418_id(301), pg_temp.n418_id(301), 'Перезвонить клиенту'
  FROM unnest(ARRAY[4201, 4202, 4203]) AS t;
INSERT INTO platform_private.staff_lead_task_links(request_id, organization_id, actor_membership_id, staff_task_id, lead_id, input, result)
VALUES
  (pg_temp.n418_id(4301), pg_temp.n418_id(1), pg_temp.n418_id(301), pg_temp.n418_id(4201), pg_temp.n418_id(4101), '{}'::JSONB, '{}'::JSONB),
  (pg_temp.n418_id(4302), pg_temp.n418_id(1), pg_temp.n418_id(301), pg_temp.n418_id(4202), pg_temp.n418_id(4102), '{}'::JSONB, '{}'::JSONB);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. Contract.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n418_assert(
  has_function_privilege('authenticated', 'platform.staff_task_lead_context(uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.staff_task_lead_refs_v1(uuid,uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.staff_task_lead_context(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.staff_task_lead_refs_v1(uuid,uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.staff_task_lead_context(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.staff_task_lead_refs_v1(uuid,uuid[])', 'EXECUTE'),
  'both readers stay open to authenticated only');

-- ---------------------------------------------------------------------------
-- 2. The Admin reads the phone.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n418_run(:'n418_admin', 'authenticated', format(
  'SELECT platform.staff_task_lead_context(%L, %L)::TEXT', pg_temp.n418_id(1), pg_temp.n418_id(4101))) AS ctx_phone \gset
SELECT pg_temp.n418_run(:'n418_admin', 'authenticated', format(
  'SELECT platform.staff_task_lead_context(%L, %L)::TEXT', pg_temp.n418_id(1), pg_temp.n418_id(4102))) AS ctx_nophone \gset
SELECT pg_temp.n418_assert(
  (:'ctx_phone'::JSONB ->> 'client_phone') = '+996700124664'
  AND (:'ctx_phone'::JSONB ->> 'client_name') = 'Звонок +996 ••• 12 46 64'
  AND (:'ctx_phone'::JSONB ? 'next_action') AND (:'ctx_phone'::JSONB ? 'workflow_version')
  AND (:'ctx_phone'::JSONB ? 'can_open_pipeline') AND (:'ctx_phone'::JSONB ->> 'lead_id') = pg_temp.n418_id(4101)::TEXT,
  'the lead context carries the stored phone, the stored name stays and the old keys are kept: ' || :'ctx_phone');
SELECT pg_temp.n418_assert(
  (:'ctx_nophone'::JSONB ? 'client_phone') AND (:'ctx_nophone'::JSONB -> 'client_phone') = 'null'::JSONB,
  'a client without a phone gives null, not a placeholder: ' || :'ctx_nophone');

SELECT pg_temp.n418_run(:'n418_admin', 'authenticated', format(
  'SELECT (platform.staff_task_lead_refs_v1(%L, %L) -> ''refs'')::TEXT', pg_temp.n418_id(1),
  ARRAY[pg_temp.n418_id(4201), pg_temp.n418_id(4202), pg_temp.n418_id(4203)])) AS refs \gset
SELECT pg_temp.n418_assert(
  jsonb_array_length(:'refs'::JSONB) = 2
  AND (SELECT r ->> 'client_phone' FROM jsonb_array_elements(:'refs'::JSONB) r WHERE r ->> 'task_id' = pg_temp.n418_id(4201)::TEXT) = '+996700124664'
  AND (SELECT r -> 'client_phone' FROM jsonb_array_elements(:'refs'::JSONB) r WHERE r ->> 'task_id' = pg_temp.n418_id(4202)::TEXT) = 'null'::JSONB
  AND (SELECT r ->> 'client_name' FROM jsonb_array_elements(:'refs'::JSONB) r WHERE r ->> 'task_id' = pg_temp.n418_id(4201)::TEXT) = 'Звонок +996 ••• 12 46 64',
  'the batch names the phone for the call task, null for the client without one, nothing for the task without a lead: ' || :'refs');

-- ---------------------------------------------------------------------------
-- 3. No new access.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n418_assert(
  pg_temp.n418_run(:'n418_keyless', 'authenticated', format('SELECT platform.staff_task_lead_context(%L, %L)::TEXT',
    pg_temp.n418_id(1), pg_temp.n418_id(4101))) = 'ERR 42501'
  AND pg_temp.n418_run(:'n418_other_admin', 'authenticated', format('SELECT platform.staff_task_lead_context(%L, %L)::TEXT',
    pg_temp.n418_id(1), pg_temp.n418_id(4101))) = 'ERR 42501'
  AND pg_temp.n418_run(:'n418_other_admin', 'authenticated', format('SELECT platform.staff_task_lead_context(%L, %L)::TEXT',
    pg_temp.n418_id(2), pg_temp.n418_id(4101))) = 'ERR 42501',
  'a member without permissions and an Admin of another organization get no lead context, so no phone');
SELECT pg_temp.n418_assert(
  pg_temp.n418_run(:'n418_keyless', 'authenticated', format('SELECT (platform.staff_task_lead_refs_v1(%L, %L) -> ''refs'')::TEXT',
    pg_temp.n418_id(1), ARRAY[pg_temp.n418_id(4201), pg_temp.n418_id(4202)])) = '[]'
  AND pg_temp.n418_run(:'n418_other_admin', 'authenticated', format('SELECT (platform.staff_task_lead_refs_v1(%L, %L) -> ''refs'')::TEXT',
    pg_temp.n418_id(1), ARRAY[pg_temp.n418_id(4201), pg_temp.n418_id(4202)])) = '[]'
  AND pg_temp.n418_run(:'n418_other_admin', 'authenticated', format('SELECT (platform.staff_task_lead_refs_v1(%L, %L) -> ''refs'')::TEXT',
    pg_temp.n418_id(2), ARRAY[pg_temp.n418_id(4201), pg_temp.n418_id(4202)])) = '[]',
  'a member without permissions and an Admin of another organization get no entry for these tasks');
SELECT pg_temp.n418_assert(
  pg_temp.n418_run('{"role":"anon"}', 'anon', format('SELECT platform.staff_task_lead_context(%L, %L)::TEXT',
    pg_temp.n418_id(1), pg_temp.n418_id(4101))) = 'ERR 42501',
  'an anonymous caller gets nothing');

SELECT 'A418_TASK_FULL_PHONE_SUITE_PASSED' AS n418_suite_result;

ROLLBACK;
