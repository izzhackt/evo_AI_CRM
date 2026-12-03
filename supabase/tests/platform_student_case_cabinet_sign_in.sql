\set ON_ERROR_STOP on
-- Boundary suite for migration 388 «Карточка дела: когда студент последний раз входил в кабинет». Runs on the real chain
-- right after 388 inside one transaction that is rolled back. Synthetic data only; no provider, no real person, no
-- production action.
--
-- Proves:
--  1. the card of a case whose student never signed in, and the card of a case without a student, carry the key
--     last_sign_in_at with a JSON null (the key is always there; null means «never»);
--  2. once the Auth service has written auth.users.last_sign_in_at, the Admin reads exactly that instant as ISO 8601;
--     a later sign-in replaces it; the date of one student is never shown on another student's case;
--  3. the other keys of the card (state, refusal, login, email) are exactly as before;
--  4. nobody else reads it: a seller is refused (42501) even when a date is there; an unknown case reads null; a student whose
--     profile is blocked is not read as bound (no login and no date, as before);
--  5. catalog: still SECURITY DEFINER with an empty search_path, the grants did not move, the body names the new key once.
--
-- TRAP for later suites: the disposable chain's stand-in for auth.users has no last_sign_in_at (see the ALTER TABLE below).
-- Any suite numbered after 388 that calls staff_student_case_cabinet_v1 for a real case must repeat that ALTER TABLE, or the
-- stand-in must get the column in supabase/tests/bootstrap_supabase.sql (a separate small change: it forces one full chain).
BEGIN;

SET LOCAL TIME ZONE 'UTC';

-- The disposable chain's stand-in for auth.users (supabase/tests/bootstrap_supabase.sql) has no last_sign_in_at; the real
-- Auth table always does (GoTrue writes it at every sign-in). The suite adds the column to the stand-in inside its own
-- transaction, which is rolled back with everything else, so no other suite sees a changed table.
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;

DO $a388_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a388_auth_role$;

\echo A388_STUDENT_CASE_CABINET_SIGN_IN_SUITE_START

CREATE FUNCTION pg_temp.a388_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('38800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a388_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A388: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a388_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.a388_id(p_who), 'claims', jsonb_build_object('sub', pg_temp.a388_id(p_who), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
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
CREATE FUNCTION pg_temp.a388_as(p_role TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a388_card(p_who INTEGER, p_case INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a388_call(p_who, format('platform.staff_student_case_cabinet_v1(%L::UUID, %L::UUID)',
    pg_temp.a388_id(1), pg_temp.a388_id(p_case)))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a388_id(INTEGER) TO authenticated, anon, service_role;

-- Fixture: 101 the System Admin, 102 a curator, 103 a seller, 111 and 112 the students of cases 401 and 403 (their
-- cabinets are opened by 343 below). 402 is open without a student.
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a388_id(1), 'A388 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a388_id(100 + n), 'a388-' || (100 + n) || '@example.invalid', '{}'::JSONB FROM unnest(ARRAY[1, 2, 3, 11, 12]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a388_id(200 + n), pg_temp.a388_id(100 + n), 'A388 Person ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 3]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a388_id(300 + r.n), pg_temp.a388_id(1), pg_temp.a388_id(200 + r.n), 'active', r.role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = r.role AND status = 'published' ORDER BY version DESC LIMIT 1),
    r.role = 'admin'
  FROM (VALUES (1, 'admin'::platform.business_role), (2, 'curator'::platform.business_role), (3, 'sales'::platform.business_role))
    AS r(n, role);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a388_id(501), pg_temp.a388_id(1), 'organization', pg_temp.a388_id(1), 1);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a388_id(1000 + n), pg_temp.a388_id(1), 'student_case', pg_temp.a388_id(n), 1 FROM unnest(ARRAY[401, 402, 403]) AS n;
INSERT INTO platform.membership_scope_assignments(id, organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, actor_profile_id, reason, request_id)
  VALUES (pg_temp.a388_id(601), pg_temp.a388_id(1), pg_temp.a388_id(301), pg_temp.a388_id(501), 1, 1, TRUE, 'system', NULL,
    'A388 Admin organization scope', pg_temp.a388_id(701));
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
  state, handoff_at, current_scope_id, current_scope_version)
SELECT pg_temp.a388_id(c.n), pg_temp.a388_id(1), NULL, pg_temp.a388_id(303),
  pg_temp.a388_id(302), 'synthetic:a388:' || c.n, 'A388 Student ' || c.n, 'China', 'Bachelor', 'Engineering', 'active',
  statement_timestamp(), pg_temp.a388_id(1000 + c.n), 1
FROM (VALUES (401), (402), (403)) AS c(n);
SET LOCAL session_replication_role = origin;
-- Cases 401 and 403 get their cabinets through 343 itself (the Admin's permission, then the server completes it).
SELECT pg_temp.a388_call(101, format('platform.authorize_student_case_account_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.a388_id(1), pg_temp.a388_id(890), pg_temp.a388_id(401))) #>> '{ok,provisioning_id}' AS a388_permission_401 \gset
SELECT pg_temp.a388_as('service_role', format('platform.complete_student_case_account_v1(%L::UUID, %L::UUID, %L)',
  :'a388_permission_401', pg_temp.a388_id(111), 'aidai.chynarova')) AS a388_cabinet_401 \gset
SELECT pg_temp.a388_assert(:'a388_cabinet_401'::JSONB #>> '{ok,login}' = 'aidai.chynarova',
  'fixture: case 401 has its cabinet: ' || :'a388_cabinet_401');
SELECT pg_temp.a388_call(101, format('platform.authorize_student_case_account_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.a388_id(1), pg_temp.a388_id(891), pg_temp.a388_id(403))) #>> '{ok,provisioning_id}' AS a388_permission_403 \gset
SELECT pg_temp.a388_as('service_role', format('platform.complete_student_case_account_v1(%L::UUID, %L::UUID, %L)',
  :'a388_permission_403', pg_temp.a388_id(112), 'aigul.sadyrova')) AS a388_cabinet_403 \gset
SELECT pg_temp.a388_assert(:'a388_cabinet_403'::JSONB #>> '{ok,login}' = 'aigul.sadyrova',
  'fixture: case 403 has its cabinet: ' || :'a388_cabinet_403');

-- ---------------------------------------------------------------------------
-- 1. Nobody has signed in yet: the key is there and says «never».
-- ---------------------------------------------------------------------------
SELECT pg_temp.a388_assert((SELECT bool_and(auth_user.last_sign_in_at IS NULL) FROM auth.users AS auth_user
    WHERE auth_user.id IN (pg_temp.a388_id(111), pg_temp.a388_id(112))),
  'fixture: the two students have never signed in');
SELECT pg_temp.a388_assert((pg_temp.a388_card(101, 401) -> 'ok') ? 'last_sign_in_at'
    AND jsonb_typeof(pg_temp.a388_card(101, 401) -> 'ok' -> 'last_sign_in_at') = 'null'
    AND (pg_temp.a388_card(101, 402) -> 'ok') ? 'last_sign_in_at'
    AND jsonb_typeof(pg_temp.a388_card(101, 402) -> 'ok' -> 'last_sign_in_at') = 'null',
  'a cabinet nobody signed in to, and a case without a student, both read last_sign_in_at null');

-- ---------------------------------------------------------------------------
-- 2. The student signs in: the Auth service writes the instant, the card reads it.
-- ---------------------------------------------------------------------------
UPDATE auth.users SET last_sign_in_at = timestamptz '2026-12-01 10:22:33.123456+00' WHERE id = pg_temp.a388_id(111);
SELECT pg_temp.a388_assert(pg_temp.a388_card(101, 401) #>> '{ok,last_sign_in_at}' = '2026-12-01T10:22:33.123456+00:00'
    AND (pg_temp.a388_card(101, 401) #>> '{ok,last_sign_in_at}')::timestamptz = timestamptz '2026-12-01 10:22:33.123456+00',
  'the Admin reads the instant the student signed in, as ISO 8601: ' || (pg_temp.a388_card(101, 401))::TEXT);
SELECT pg_temp.a388_assert(jsonb_typeof(pg_temp.a388_card(101, 403) -> 'ok' -> 'last_sign_in_at') = 'null',
  'the sign-in of the student of 401 is not shown on the case of another student');
UPDATE auth.users SET last_sign_in_at = timestamptz '2026-12-02 08:00:00+00' WHERE id = pg_temp.a388_id(111);
UPDATE auth.users SET last_sign_in_at = timestamptz '2026-11-20 15:30:00+00' WHERE id = pg_temp.a388_id(112);
SELECT pg_temp.a388_assert(pg_temp.a388_card(101, 401) #>> '{ok,last_sign_in_at}' = '2026-12-02T08:00:00+00:00'
    AND pg_temp.a388_card(101, 403) #>> '{ok,last_sign_in_at}' = '2026-11-20T15:30:00+00:00',
  'a later sign-in replaces the earlier one, and each case shows its own student');
-- A student who is not the one of the case never leaks in: a staff Auth user with a date is not a student of 401.
UPDATE auth.users SET last_sign_in_at = timestamptz '2026-12-03 09:00:00+00' WHERE id = pg_temp.a388_id(101);
SELECT pg_temp.a388_assert(pg_temp.a388_card(101, 401) #>> '{ok,last_sign_in_at}' = '2026-12-02T08:00:00+00:00'
    AND jsonb_typeof(pg_temp.a388_card(101, 402) -> 'ok' -> 'last_sign_in_at') = 'null',
  'staff sign-ins are never read as a student''s: a case without a student stays null');

-- A student whose profile is blocked is not «bound» for the card (the same filters as for the login and the e-mail: active
-- profile, active membership, role student): no login and no date, although that Auth user did sign in on 2026-11-20.
-- Active again, the date is back.
UPDATE platform.profiles SET status = 'blocked' WHERE auth_user_id = pg_temp.a388_id(112);
SELECT pg_temp.a388_assert(jsonb_typeof(pg_temp.a388_card(101, 403) -> 'ok' -> 'last_sign_in_at') = 'null'
    AND jsonb_typeof(pg_temp.a388_card(101, 403) -> 'ok' -> 'login') = 'null',
  'a blocked student is not read: neither a login nor a sign-in date: ' || (pg_temp.a388_card(101, 403))::TEXT);
UPDATE platform.profiles SET status = 'active' WHERE auth_user_id = pg_temp.a388_id(112);
SELECT pg_temp.a388_assert(pg_temp.a388_card(101, 403) #>> '{ok,last_sign_in_at}' = '2026-11-20T15:30:00+00:00',
  'the date is back when the student is active again');
-- The other two filters of the binding hold too: a membership that is not active, and a membership whose role is not «student».
SET LOCAL session_replication_role = replica;
UPDATE platform.organization_memberships SET status = 'inactive'
  WHERE id = (SELECT student_membership_id FROM platform.student_cases WHERE id = pg_temp.a388_id(403));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a388_assert(jsonb_typeof(pg_temp.a388_card(101, 403) -> 'ok' -> 'last_sign_in_at') = 'null'
    AND jsonb_typeof(pg_temp.a388_card(101, 403) -> 'ok' -> 'login') = 'null',
  'a student whose membership is not active is not read: ' || (pg_temp.a388_card(101, 403))::TEXT);
SET LOCAL session_replication_role = replica;
UPDATE platform.organization_memberships SET status = 'active', "current_role" = 'sales'
  WHERE id = (SELECT student_membership_id FROM platform.student_cases WHERE id = pg_temp.a388_id(403));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a388_assert(jsonb_typeof(pg_temp.a388_card(101, 403) -> 'ok' -> 'last_sign_in_at') = 'null'
    AND jsonb_typeof(pg_temp.a388_card(101, 403) -> 'ok' -> 'login') = 'null',
  'a membership whose role is not student is not read: ' || (pg_temp.a388_card(101, 403))::TEXT);
SET LOCAL session_replication_role = replica;
UPDATE platform.organization_memberships SET "current_role" = 'student'
  WHERE id = (SELECT student_membership_id FROM platform.student_cases WHERE id = pg_temp.a388_id(403));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a388_assert(pg_temp.a388_card(101, 403) #>> '{ok,last_sign_in_at}' = '2026-11-20T15:30:00+00:00',
  'the date is back when the membership is the student''s again');

-- ---------------------------------------------------------------------------
-- 3. Nothing else in the card changed.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a388_assert((pg_temp.a388_card(101, 401) -> 'ok') - 'last_sign_in_at' = jsonb_build_object(
      'state', 'open', 'refusal', 'student_case_has_cabinet', 'login', 'aidai.chynarova', 'email', 'a388-111@example.invalid')
    AND (pg_temp.a388_card(101, 402) -> 'ok') - 'last_sign_in_at' = jsonb_build_object(
      'state', 'none', 'refusal', NULL, 'login', NULL, 'email', NULL),
  'state, refusal, login and e-mail are as before');
UPDATE auth.users SET email = 'student-1@students.evoadmissions.invalid' WHERE id = pg_temp.a388_id(111);
SELECT pg_temp.a388_assert(pg_temp.a388_card(101, 401) #>> '{ok,email}' IS NULL
    AND pg_temp.a388_card(101, 401) #>> '{ok,last_sign_in_at}' = '2026-12-02T08:00:00+00:00',
  'the technical placeholder e-mail is still never shown, and the date still is');

-- ---------------------------------------------------------------------------
-- 4. Who reads it.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a388_assert(pg_temp.a388_card(103, 401) ->> 'error' = '42501'
    AND pg_temp.a388_card(103, 401) -> 'ok' IS NULL,
  'a seller is refused although a sign-in date is there');
SELECT pg_temp.a388_assert(pg_temp.a388_card(101, 499) ->> 'ok' IS NULL
    AND pg_temp.a388_card(101, 499) ->> 'error' IS NULL,
  'an unknown case reads null, as before');

-- ---------------------------------------------------------------------------
-- 5. Catalog.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a388_assert((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']
      AND p.provolatile = 's' AND p.proowner = 'postgres'::regrole
    FROM pg_proc p WHERE p.oid = 'platform.staff_student_case_cabinet_v1(uuid,uuid)'::regprocedure),
  'the card function is still SECURITY DEFINER, STABLE, owned by postgres, with an empty search_path');
SELECT pg_temp.a388_assert(has_function_privilege('authenticated', 'platform.staff_student_case_cabinet_v1(uuid,uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'platform.staff_student_case_cabinet_v1(uuid,uuid)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'platform.staff_student_case_cabinet_v1(uuid,uuid)', 'EXECUTE'),
  'grants did not move: only a signed-in staff user can call the card');
SELECT pg_temp.a388_assert((length(pg_get_functiondef('platform.staff_student_case_cabinet_v1(uuid,uuid)'::regprocedure))
      - length(replace(pg_get_functiondef('platform.staff_student_case_cabinet_v1(uuid,uuid)'::regprocedure), '''last_sign_in_at''', '')))
      / length('''last_sign_in_at''') = 1
    AND pg_get_functiondef('platform.staff_student_case_cabinet_v1(uuid,uuid)'::regprocedure) LIKE '%require_student_case_account_actor%',
  'the body names the new key once and keeps the 363 check of who may read');

\echo A388_STUDENT_CASE_CABINET_SIGN_IN_SUITE_PASSED

ROLLBACK;
