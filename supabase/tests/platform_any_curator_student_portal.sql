\set ON_ERROR_STOP on
-- Boundary suite for migration 453 «Портал студенту открывает любой куратор, который видит дело целиком». Runs on the real
-- chain right after 453 inside one transaction that is rolled back. Synthetic data only; no provider, no real person, no
-- production action. Fixture as in the 374 suite, plus case 406: curated by 103, no cabinet, read by 102.
--
-- Proves:
--  1. the card: a curator who reads a case he does not curate sees its cabinet and login; a curator who cannot read the
--     case, a seller without full access, anon and the service do not;
--  2. opening the portal: that curator gets a permission for the case without a cabinet and the server completes it;
--     the others are refused and nothing is stored;
--  3. password reset: that curator gets a permission, the server completes it, one journal row in his name; the others are
--     refused; the System Admin keeps both;
--  4. catalog: both rules no longer name the assigned curator, stay SECURITY DEFINER with an empty search_path and closed
--     to every API role.
BEGIN;

SET LOCAL TIME ZONE 'UTC';
-- The disposable chain's stand-in for auth.users has no last_sign_in_at (as in the 388 suite); Supabase has it.
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;

DO $a453_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a453_auth_role$;

\echo A453_CURATOR_STUDENT_PASSWORD_RESETS_SUITE_START

CREATE FUNCTION pg_temp.a453_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('45300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a453_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A453: %', message; END IF;
END
$$;
-- A signed-in account (claims from the real token hook): {"ok": result} or {"error": SQLSTATE, "message": text}.
CREATE FUNCTION pg_temp.a453_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.a453_id(p_who), 'claims', jsonb_build_object('sub', pg_temp.a453_id(p_who), 'role', 'authenticated',
        'email', 'a453-' || p_who || '@example.invalid'))) -> 'claims')::TEXT, TRUE);
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
-- A bare role (service_role, anon).
CREATE FUNCTION pg_temp.a453_as(p_role TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', jsonb_build_object('role', p_role)::TEXT, TRUE);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
CREATE FUNCTION pg_temp.a453_authorize_sql(p_request INTEGER, p_case INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT format('platform.authorize_student_password_reset_v1(%L::UUID, %L::UUID, %L::UUID)',
    pg_temp.a453_id(1), pg_temp.a453_id(p_request), pg_temp.a453_id(p_case))
$$;
CREATE FUNCTION pg_temp.a453_reset(p_who INTEGER, p_request INTEGER, p_case INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a453_call(p_who, pg_temp.a453_authorize_sql(p_request, p_case))
$$;
CREATE FUNCTION pg_temp.a453_complete(p_reset TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a453_as('service_role', format('platform.complete_student_password_reset_v1(%L::UUID)', p_reset))
$$;
CREATE FUNCTION pg_temp.a453_cabinet(p_who INTEGER, p_case INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a453_call(p_who, format('platform.staff_student_case_cabinet_v1(%L::UUID, %L::UUID)',
    pg_temp.a453_id(1), pg_temp.a453_id(p_case)))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a453_id(INTEGER) TO authenticated, anon, service_role;

-- Fixture, members modelled like production (as in the 363 suite): 101 the System Admin (coarse admin, organization
-- scope); 102 and 103 curators without a coarse role, with the production «Admissions» role on their own cases; 102 also
-- reads the whole admissions department («Case reader»); 104 a seller. 111..114 the Auth users of four students.
-- Cases: 401 curated by 102; 402 curated by 103 (102 reads it); 403 curated by 102, reassigned to 103 in section 3;
-- 405 curated by the seller 104, who has no full access to cases — each gets its cabinet through 343 from the Admin;
-- 404 curated by 102 without a cabinet. All five are active.
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a453_id(1), 'A453 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a453_id(100 + n), 'a453-' || (100 + n) || '@example.invalid', '{}'::JSONB
  FROM unnest(ARRAY[1, 2, 3, 4, 11, 12, 13, 14, 15]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a453_id(200 + n), pg_temp.a453_id(100 + n), 'A453 Person ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 3, 4]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a453_id(300 + n), pg_temp.a453_id(1), pg_temp.a453_id(200 + n), 'active',
    CASE WHEN n = 1 THEN 'admin'::platform.business_role END,
    CASE WHEN n = 1 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published'
      ORDER BY version DESC LIMIT 1) END,
    n = 1
  FROM unnest(ARRAY[1, 2, 3, 4]) AS n;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a453_id(501), pg_temp.a453_id(1), 'organization', pg_temp.a453_id(1), 1);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a453_id(1000 + n), pg_temp.a453_id(1), 'student_case', pg_temp.a453_id(n), 1
  FROM unnest(ARRAY[401, 402, 403, 404, 405, 406]) AS n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a453_id(1), pg_temp.a453_id(301), pg_temp.a453_id(501), 1, 1, TRUE, 'system',
    'A453 synthetic organization scope', pg_temp.a453_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.a453_id(901), pg_temp.a453_id(1), 'A453 Sales'),
  (pg_temp.a453_id(902), pg_temp.a453_id(1), 'A453 Admissions');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.a453_id(1), pg_temp.a453_id(302), pg_temp.a453_id(902)),
  (pg_temp.a453_id(1), pg_temp.a453_id(303), pg_temp.a453_id(902)),
  (pg_temp.a453_id(1), pg_temp.a453_id(304), pg_temp.a453_id(901));
-- Cases normally come from the sale handoff; here only the insert-time transition trigger is bypassed, every table
-- constraint still holds.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
  state, handoff_at, current_scope_id, current_scope_version)
SELECT pg_temp.a453_id(c.n), pg_temp.a453_id(1), NULL, pg_temp.a453_id(304), pg_temp.a453_id(c.curator),
  'synthetic:a453:' || c.n, 'A453 Student ' || c.n, 'Malaysia', 'Bachelor', 'Engineering', 'active',
  statement_timestamp(), pg_temp.a453_id(1000 + c.n), 1
FROM (VALUES (401, 302), (402, 303), (403, 302), (404, 302), (405, 304), (406, 303)) AS c(n, curator);
SET LOCAL session_replication_role = origin;

-- Roles with the production permission keys of the curator (the same lists as the 363 suite).
CREATE TEMP TABLE a453_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a453_roles VALUES
 (pg_temp.a453_id(1101), 'Admissions', '["ai.draft.request","ai.draft.review","application.manage","case.lifecycle.change","case.read.full","case.read.summary","case.route.manage","case.update.append","case.workflow.read","client.read","communication.manual.send","communication.read.full","decision.manage","decision.read","document.download","document.extract","document.manage","document.read.full","document.review","document.upload","finance.read.summary","finance.stop.create","lead.read","notification.create","post.contract.manage","profile.manage","profile.read.full","staff.task.complete","staff.task.edit","staff.task.read","task.assign","task.create","task.manage","task.visibility.manage","visa.manage"]', 1110),
 (pg_temp.a453_id(1103), 'Sales Manager', '["ai.draft.request","ai.draft.review","case.read.summary","case.workflow.read","client.read","communication.manual.send","communication.read.full","communication.read.summary","contract.draft.manage","contract.evidence.confirm","document.read.sales","finance.event.confirm","finance.first.payment.confirm","finance.read.summary","lead.read","lead.sales.owner.assign","lead.sales.workflow.manage","sales.register.manage","sales.register.read","staff.task.complete","staff.task.edit","staff.task.read","task.create"]', 1130),
 (pg_temp.a453_id(1106), 'Case reader', '["case.read.full","profile.read.full"]', 1160);
CREATE TEMP TABLE a453_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a453_grants VALUES
 (302, pg_temp.a453_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (302, pg_temp.a453_id(1106), jsonb_build_object('kind', 'department', 'key', pg_temp.a453_id(902), 'resourceKind', NULL)),
 (303, pg_temp.a453_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (304, pg_temp.a453_id(1103), jsonb_build_object('kind', 'department', 'key', pg_temp.a453_id(901), 'resourceKind', NULL));
CREATE TEMP TABLE a453_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a453_id(1);
GRANT SELECT ON a453_roles, a453_grants, a453_versions TO authenticated;
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a453_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a453_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a453_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a453_admin_setup';
SET LOCAL ROLE authenticated;
DO $a453_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a453_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a453_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A453 ' || r.label, 'description', 'Curator password reset synthetic role',
        'permissionKeys', r.keys), 'A453 create role', pg_temp.a453_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a453_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a453_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A453 publish role', pg_temp.a453_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a453_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a453_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a453_id(1), pg_temp.a453_id(m),
      (SELECT access_version FROM a453_versions WHERE membership_id = pg_temp.a453_id(m)), items, bindings,
      'A453 grant roles', pg_temp.a453_id(2000 + m));
  END LOOP;
END
$a453_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';

SELECT pg_temp.a453_assert(platform_private.staff_can_access(pg_temp.a453_id(1), pg_temp.a453_id(302), 'case.read.full',
    'student_case', pg_temp.a453_id(401))
  AND platform_private.staff_can_access(pg_temp.a453_id(1), pg_temp.a453_id(302), 'case.read.full',
    'student_case', pg_temp.a453_id(402))
  AND platform_private.staff_can_access(pg_temp.a453_id(1), pg_temp.a453_id(302), 'case.read.full',
    'student_case', pg_temp.a453_id(406))
  AND NOT platform_private.staff_can_access(pg_temp.a453_id(1), pg_temp.a453_id(303), 'case.read.full',
    'student_case', pg_temp.a453_id(401))
  AND NOT platform_private.staff_can_access(pg_temp.a453_id(1), pg_temp.a453_id(303), 'case.read.full',
    'student_case', pg_temp.a453_id(404)),
  'fixture: curator 102 reads his case 401 and cases 402 and 406 of curator 103; curator 103 does not read 401 or 404');

-- Cases 401..403 and 405 get their cabinets through 343 from the Admin, one statement each.
SELECT pg_temp.a453_call(101, format('platform.authorize_student_case_account_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.a453_id(1), pg_temp.a453_id(801), pg_temp.a453_id(401))) #>> '{ok,provisioning_id}' AS a453_open_401 \gset
SELECT pg_temp.a453_as('service_role', format('platform.complete_student_case_account_v1(%L::UUID, %L::UUID, %L)',
  :'a453_open_401', pg_temp.a453_id(111), 'nurai.asanova')) AS a453_cabinet_401 \gset
SELECT pg_temp.a453_call(101, format('platform.authorize_student_case_account_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.a453_id(1), pg_temp.a453_id(802), pg_temp.a453_id(402))) #>> '{ok,provisioning_id}' AS a453_open_402 \gset
SELECT pg_temp.a453_as('service_role', format('platform.complete_student_case_account_v1(%L::UUID, %L::UUID, %L)',
  :'a453_open_402', pg_temp.a453_id(112), 'temir.bekov')) AS a453_cabinet_402 \gset
SELECT pg_temp.a453_call(101, format('platform.authorize_student_case_account_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.a453_id(1), pg_temp.a453_id(803), pg_temp.a453_id(403))) #>> '{ok,provisioning_id}' AS a453_open_403 \gset
SELECT pg_temp.a453_as('service_role', format('platform.complete_student_case_account_v1(%L::UUID, %L::UUID, %L)',
  :'a453_open_403', pg_temp.a453_id(113), 'aliya.sydykova')) AS a453_cabinet_403 \gset
SELECT pg_temp.a453_call(101, format('platform.authorize_student_case_account_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.a453_id(1), pg_temp.a453_id(804), pg_temp.a453_id(405))) #>> '{ok,provisioning_id}' AS a453_open_405 \gset
SELECT pg_temp.a453_as('service_role', format('platform.complete_student_case_account_v1(%L::UUID, %L::UUID, %L)',
  :'a453_open_405', pg_temp.a453_id(114), 'bermet.alieva')) AS a453_cabinet_405 \gset
SELECT pg_temp.a453_assert(:'a453_cabinet_401'::JSONB #>> '{ok,login}' = 'nurai.asanova'
    AND :'a453_cabinet_402'::JSONB #>> '{ok,login}' = 'temir.bekov'
    AND :'a453_cabinet_403'::JSONB #>> '{ok,login}' = 'aliya.sydykova'
    AND :'a453_cabinet_405'::JSONB #>> '{ok,login}' = 'bermet.alieva'
    AND (SELECT count(*) = 4 FROM platform.student_cases c
      WHERE c.organization_id = pg_temp.a453_id(1) AND c.student_membership_id IS NOT NULL AND c.portal_activated_at IS NOT NULL)
    AND NOT platform_private.staff_can_access(pg_temp.a453_id(1), pg_temp.a453_id(304), 'case.read.full',
      'student_case', pg_temp.a453_id(405)),
  'fixture: cases 401..403 and 405 have their cabinets, 404 has none; the seller curating 405 has no full access to it');

-- ---------------------------------------------------------------------------
-- 1. The card.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a453_cabinet(102, 402) AS a453_card_402 \gset
SELECT pg_temp.a453_cabinet(102, 406) AS a453_card_406 \gset
SELECT pg_temp.a453_cabinet(102, 401) AS a453_card_401 \gset
SELECT pg_temp.a453_cabinet(101, 406) AS a453_card_admin \gset
SELECT pg_temp.a453_assert(:'a453_card_402'::JSONB #>> '{ok,state}' = 'open'
    AND :'a453_card_402'::JSONB #>> '{ok,login}' = 'temir.bekov',
  'a curator who reads case 402 he does not curate sees its cabinet: ' || :'a453_card_402');
SELECT pg_temp.a453_assert(:'a453_card_406'::JSONB #>> '{ok,state}' = 'none',
  'and case 406 without a cabinet: ' || :'a453_card_406');
SELECT pg_temp.a453_assert(:'a453_card_401'::JSONB #>> '{ok,login}' = 'nurai.asanova'
    AND :'a453_card_admin'::JSONB #>> '{ok,state}' = 'none',
  'his own case and the Admin as before: ' || :'a453_card_401' || ' ' || :'a453_card_admin');
SELECT pg_temp.a453_assert(pg_temp.a453_cabinet(103, 401) ->> 'error' = '42501'
    AND pg_temp.a453_cabinet(103, 404) ->> 'error' = '42501'
    AND pg_temp.a453_cabinet(104, 401) ->> 'error' = '42501'
    AND pg_temp.a453_cabinet(104, 405) ->> 'error' = '42501'
    AND pg_temp.a453_as('anon', format('platform.staff_student_case_cabinet_v1(%L::UUID, %L::UUID)',
      pg_temp.a453_id(1), pg_temp.a453_id(401))) ->> 'error' = '42501',
  'a curator who cannot read the case, a seller (also the seller curating 405 without full access) and anon see nothing');

-- ---------------------------------------------------------------------------
-- 2. Opening the portal.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a453_open(p_who INTEGER, p_request INTEGER, p_case INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a453_call(p_who, format('platform.authorize_student_case_account_v1(%L::UUID, %L::UUID, %L::UUID)',
    pg_temp.a453_id(1), pg_temp.a453_id(p_request), pg_temp.a453_id(p_case)))
$$;
SELECT pg_temp.a453_open(102, 811, 406) AS a453_open_406 \gset
SELECT pg_temp.a453_assert(:'a453_open_406'::JSONB #>> '{ok,provisioning_id}' IS NOT NULL,
  'a curator who reads case 406 of another curator gets the permission to open its portal: ' || :'a453_open_406');
SELECT pg_temp.a453_as('service_role', format('platform.complete_student_case_account_v1(%L::UUID, %L::UUID, %L)',
  :'a453_open_406'::JSONB #>> '{ok,provisioning_id}', pg_temp.a453_id(115), 'dana.omurova')) AS a453_done_406 \gset
SELECT pg_temp.a453_assert(:'a453_done_406'::JSONB #>> '{ok,login}' = 'dana.omurova'
    AND (SELECT c.student_membership_id IS NOT NULL AND c.portal_activated_at IS NOT NULL FROM platform.student_cases c
      WHERE c.id = pg_temp.a453_id(406))
    AND pg_temp.a453_cabinet(102, 406) #>> '{ok,login}' = 'dana.omurova',
  'the server completes it: case 406 has its portal and the card shows the login: ' || :'a453_done_406');
SELECT pg_temp.a453_assert(pg_temp.a453_open(103, 812, 404) ->> 'error' = '42501'
    AND pg_temp.a453_open(104, 812, 404) ->> 'error' = '42501'
    AND pg_temp.a453_as('anon', format('platform.authorize_student_case_account_v1(%L::UUID, %L::UUID, %L::UUID)',
      pg_temp.a453_id(1), pg_temp.a453_id(812), pg_temp.a453_id(404))) ->> 'error' = '42501'
    AND (SELECT c.student_membership_id IS NULL FROM platform.student_cases c WHERE c.id = pg_temp.a453_id(404)),
  'a curator who cannot read case 404, a seller and anon cannot open its portal, and it stays without one');

-- ---------------------------------------------------------------------------
-- 3. Password reset.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a453_reset(102, 951, 402) AS a453_reset_402 \gset
SELECT pg_temp.a453_assert(:'a453_reset_402'::JSONB #>> '{ok,state}' = 'authorized'
    AND :'a453_reset_402'::JSONB #>> '{ok,auth_user_id}' = pg_temp.a453_id(112)::TEXT,
  'a curator who reads case 402 of another curator gets a reset permission: ' || :'a453_reset_402');
SELECT pg_temp.a453_complete(:'a453_reset_402'::JSONB #>> '{ok,reset_id}') AS a453_reset_done \gset
SELECT pg_temp.a453_assert(:'a453_reset_done'::JSONB #>> '{ok,state}' = 'completed'
    AND (SELECT count(*) = 1 AND bool_and(e.resource_id = pg_temp.a453_id(402) AND e.actor_profile_id = pg_temp.a453_id(202))
      FROM platform.audit_events e WHERE e.organization_id = pg_temp.a453_id(1) AND e.action = 'student.password.reset'
        AND e.request_id = pg_temp.a453_id(951)),
  'the server completes it, one journal row in his name: ' || :'a453_reset_done');
SELECT pg_temp.a453_assert(pg_temp.a453_reset(103, 952, 401) ->> 'error' = '42501'
    AND pg_temp.a453_reset(104, 952, 401) ->> 'error' = '42501'
    AND pg_temp.a453_reset(104, 952, 405) ->> 'error' = '42501'
    AND pg_temp.a453_as('anon', pg_temp.a453_authorize_sql(952, 401)) ->> 'error' = '42501'
    AND pg_temp.a453_as('service_role', pg_temp.a453_authorize_sql(952, 401)) ->> 'error' = '42501'
    AND NOT EXISTS (SELECT 1 FROM platform_private.student_password_resets r WHERE r.request_id = pg_temp.a453_id(952)),
  'a curator who cannot read the case, a seller, anon and the service get no permission and nothing is stored');
SELECT pg_temp.a453_assert(pg_temp.a453_reset(101, 953, 401) #>> '{ok,state}' = 'authorized',
  'the System Admin keeps the reset permission');

-- ---------------------------------------------------------------------------
-- 4. Catalog.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a453_assert((SELECT count(*) = 2
      AND bool_and(position('current_curator_membership_id' IN pg_get_functiondef(p.oid)) = 0
        AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']
        AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
        AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
        AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_proc p WHERE p.oid IN ('platform_private.student_case_account_allowed(uuid,uuid,uuid)'::regprocedure,
      'platform_private.student_password_reset_allowed(uuid,uuid,uuid)'::regprocedure)),
  'both rules no longer name the assigned curator, stay SECURITY DEFINER with an empty search_path and closed');

\echo A453_ANY_CURATOR_STUDENT_PORTAL_SUITE_PASSED

ROLLBACK;
