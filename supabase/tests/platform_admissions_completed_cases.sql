\set ON_ERROR_STOP on
-- Suite for migration 463 (колонка «Успешно завершённые» в воронке поступления, 26.12.2026). Members are modelled
-- like production after 244 (the fixture of platform_lead_case_closure.sql): invited staff have coarse role NULL and
-- get the production «Admissions» keys with the own scope. Cases are finished with the real 246 command. Proves: the
-- read returns only cases whose current closure is «Поступил», not hidden from the board, within the reader's access,
-- country, curator and search filters, newest first; students and anon are refused. Synthetic fixtures only.
BEGIN;

DO $a463_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a463_auth_role$;

CREATE FUNCTION pg_temp.a463_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a463_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A463: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a463_error(sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql; RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ':' || SQLERRM;
END
$$;
CREATE FUNCTION pg_temp.a463_version(n INTEGER) RETURNS BIGINT LANGUAGE SQL SECURITY DEFINER AS $$
  SELECT admissions_version FROM platform.student_cases WHERE id = pg_temp.a463_id(n)
$$;
-- The real «Завершить дело» / «Вернуть в работу» command of 246.
CREATE FUNCTION pg_temp.a463_close(n INTEGER, closed BOOLEAN, outcome TEXT, request INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM platform.set_student_case_closed_v1(pg_temp.a463_id(1), pg_temp.a463_id(n), pg_temp.a463_version(n),
    closed, outcome, NULL, pg_temp.a463_id(request));
END
$$;
-- Case ids in the order the read returns them.
CREATE FUNCTION pg_temp.a463_list(curator INTEGER, country TEXT, query TEXT DEFAULT NULL) RETURNS UUID[] LANGUAGE SQL AS $$
  SELECT COALESCE(array_agg((r.value ->> 'student_case_id')::UUID ORDER BY r.ordinality), ARRAY[]::UUID[])
  FROM jsonb_array_elements(platform.staff_admissions_completed_cases_v1(
    CASE WHEN curator IS NULL THEN NULL ELSE pg_temp.a463_id(curator) END, NULL, country, query) -> 'rows')
    WITH ORDINALITY AS r(value, ordinality)
$$;
CREATE FUNCTION pg_temp.a463_ids(VARIADIC n INTEGER[]) RETURNS UUID[] LANGUAGE SQL IMMUTABLE AS $$
  SELECT array_agg(pg_temp.a463_id(x) ORDER BY position) FROM unnest(n) WITH ORDINALITY AS u(x, position)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a463_id(INTEGER), pg_temp.a463_assert(BOOLEAN, TEXT), pg_temp.a463_error(TEXT),
  pg_temp.a463_version(INTEGER), pg_temp.a463_close(INTEGER, BOOLEAN, TEXT, INTEGER),
  pg_temp.a463_list(INTEGER, TEXT, TEXT), pg_temp.a463_ids(INTEGER[]) TO authenticated, anon;

SELECT 'A463_COMPLETED_CASES_SUITE_START' AS a463_suite_marker;

-- 1 Admin (system); 4 the curator of the cases; 6 another curator; 5 a Student.
CREATE TEMP TABLE a463_actors(n INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO a463_actors(n, coarse) VALUES (1, 'admin'), (4, NULL), (5, 'student'), (6, NULL);
GRANT SELECT ON a463_actors TO authenticated, anon;

INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a463_id(1), 'A463 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a463_id(100 + n), 'a463-' || n || '@example.invalid', '{}'::JSONB FROM a463_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a463_id(200 + n), pg_temp.a463_id(100 + n), 'A463 Actor ' || n, 'active', 1 FROM a463_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a463_id(300 + n), pg_temp.a463_id(1), pg_temp.a463_id(200 + n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a463_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a463_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a463_id(401), pg_temp.a463_id(1), 'organization', pg_temp.a463_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a463_id(1), pg_temp.a463_id(301), pg_temp.a463_id(401), 1, 1, TRUE, 'system',
    'A463 synthetic organization scope', pg_temp.a463_id(601));

-- 501 finished «Поступил»; 502 «Отказался»; 503 in work; 504 Czech «Поступил»; 505 hidden from the board, then
-- «Поступил»; 506 «Поступил», returned, then «Отказался»; 507 finished «Поступил», curator is the Admin.
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a463_id(420 + k), pg_temp.a463_id(1), 'student_case', pg_temp.a463_id(500 + k), 1
  FROM generate_series(1, 7) AS k;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, operational_stage, state, handoff_at,
  current_scope_id, current_scope_version, pipeline_stage, pipeline_hidden_at)
SELECT pg_temp.a463_id(500 + f.k), pg_temp.a463_id(1), pg_temp.a463_id(301), pg_temp.a463_id(f.curator),
  'synthetic:a463:' || f.k, 'A463 Student ' || (500 + f.k), f.country, 'Bachelor', 'contract_confirmed', 'active',
  clock_timestamp(), pg_temp.a463_id(420 + f.k), 1, 'visa', CASE WHEN f.k = 5 THEN clock_timestamp() END
FROM (VALUES (1, 304, 'MY'), (2, 304, 'MY'), (3, 304, 'MY'), (4, 304, 'CZ'), (5, 304, 'MY'), (6, 304, 'MY'),
  (7, 301, 'MY')) AS f(k, curator, country);
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE a463_role(role_id UUID, keys JSONB);
INSERT INTO a463_role VALUES (pg_temp.a463_id(1101), '["ai.draft.request","ai.draft.review","application.manage","case.lifecycle.change","case.read.full","case.read.summary","case.route.manage","case.update.append","case.workflow.read","client.read","communication.manual.send","communication.read.full","decision.manage","decision.read","document.download","document.extract","document.manage","document.read.full","document.review","document.upload","finance.read.summary","finance.stop.create","lead.read","notification.create","post.contract.manage","profile.manage","profile.read.full","staff.task.complete","staff.task.edit","staff.task.read","task.assign","task.create","task.manage","task.visibility.manage","visa.manage"]');
CREATE TEMP TABLE a463_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a463_id(1);
GRANT SELECT ON a463_role, a463_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a463_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a463_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a463_setup \gset
SET LOCAL request.jwt.claims TO :'a463_setup';
SET LOCAL ROLE authenticated;
DO $a463_grants$
DECLARE r RECORD; published JSONB; m INTEGER;
BEGIN
  SELECT * INTO r FROM a463_role;
  PERFORM platform.staff_role_command(pg_temp.a463_id(1), r.role_id, 0, 'create',
    jsonb_build_object('label', 'A463 Admissions', 'description', 'Migration 463 synthetic role',
      'permissionKeys', r.keys), 'A463 create role', pg_temp.a463_id(1111));
  published := platform.staff_role_publish(pg_temp.a463_id(1), r.role_id, 1,
    platform.staff_role_impact(pg_temp.a463_id(1), r.role_id, 1) ->> 'impactFingerprint',
    'A463 publish role', pg_temp.a463_id(1112));
  FOREACH m IN ARRAY ARRAY[304, 306] LOOP
    PERFORM platform.staff_role_assignments_save(pg_temp.a463_id(1), pg_temp.a463_id(m),
      (SELECT access_version FROM a463_versions WHERE membership_id = pg_temp.a463_id(m)),
      jsonb_build_array(jsonb_build_object('roleId', r.role_id,
        'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', r.role_id, 'roleVersion', 2,
        'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'A463 grant role', pg_temp.a463_id(2000 + m));
  END LOOP;
END
$a463_grants$;
RESET ROLE;

UPDATE a463_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a463_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a463_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS a463_admin FROM a463_actors WHERE n = 1 \gset
SELECT claims AS a463_curator FROM a463_actors WHERE n = 4 \gset
SELECT claims AS a463_student FROM a463_actors WHERE n = 5 \gset
SELECT claims AS a463_other FROM a463_actors WHERE n = 6 \gset

-- The curator finishes the own cases; the Admin finishes 507 later (it is newer).
SET LOCAL request.jwt.claims TO :'a463_curator';
SET LOCAL ROLE authenticated;
SELECT pg_temp.a463_close(501, TRUE, 'enrolled', 701);
SELECT pg_temp.a463_close(502, TRUE, 'declined', 702);
SELECT pg_temp.a463_close(504, TRUE, 'enrolled', 704);
SELECT pg_temp.a463_close(505, TRUE, 'enrolled', 705);
SELECT pg_temp.a463_close(506, TRUE, 'enrolled', 706);
SELECT pg_temp.a463_close(506, FALSE, NULL, 716);
SELECT pg_temp.a463_close(506, TRUE, 'declined', 726);
RESET ROLE;
SET LOCAL request.jwt.claims TO :'a463_admin';
SET LOCAL ROLE authenticated;
SELECT pg_temp.a463_close(507, TRUE, 'enrolled', 707);

-- The Admin reads every «Поступил» of Malaysia, newest first; filters narrow it.
SELECT pg_temp.a463_assert(pg_temp.a463_list(NULL, 'MY') = pg_temp.a463_ids(507, 501), 'admin reads MY newest first');
SELECT pg_temp.a463_assert(pg_temp.a463_list(304, 'MY') = pg_temp.a463_ids(501), 'curator filter');
SELECT pg_temp.a463_assert(pg_temp.a463_list(NULL, 'MY', 'student 507') = pg_temp.a463_ids(507), 'search filter');
SELECT pg_temp.a463_assert(pg_temp.a463_list(NULL, NULL) = pg_temp.a463_ids(507, 504, 501), 'without a country');
SELECT pg_temp.a463_assert((SELECT r ->> 'pipeline_stage' = 'arrived' AND r -> 'awaiting_ack' = 'false'::JSONB
    AND r -> 'overdue' = 'false'::JSONB AND r -> 'needs_reply' = 'false'::JSONB AND r ->> 'student_display_name' = 'A463 Student 501'
  FROM jsonb_array_elements(platform.staff_admissions_completed_cases_v1(NULL, NULL, 'MY', NULL) -> 'rows') AS r
  WHERE r ->> 'student_case_id' = pg_temp.a463_id(501)::TEXT), 'row shape of the board');
SELECT pg_temp.a463_assert(pg_temp.a463_error(
  'SELECT platform.staff_admissions_completed_cases_v1(NULL, ''XX'', NULL, NULL)') LIKE '22023:%', 'unknown direction');
RESET ROLE;

-- The curator of the cases sees only the own ones; another curator sees none.
SET LOCAL request.jwt.claims TO :'a463_curator';
SET LOCAL ROLE authenticated;
SELECT pg_temp.a463_assert(pg_temp.a463_list(NULL, 'MY') = pg_temp.a463_ids(501), 'curator reads own cases only');
SELECT pg_temp.a463_assert(pg_temp.a463_list(NULL, NULL) = pg_temp.a463_ids(504, 501), 'curator reads own Czech case too');
RESET ROLE;
SET LOCAL request.jwt.claims TO :'a463_other';
SET LOCAL ROLE authenticated;
SELECT pg_temp.a463_assert(pg_temp.a463_list(NULL, NULL) = ARRAY[]::UUID[], 'another curator reads none');
RESET ROLE;

-- Students and anonymous callers are refused.
SET LOCAL request.jwt.claims TO :'a463_student';
SET LOCAL ROLE authenticated;
SELECT pg_temp.a463_assert(pg_temp.a463_error('SELECT platform.staff_admissions_completed_cases_v1()') LIKE '42501:%',
  'students are refused');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.a463_assert(pg_temp.a463_error('SELECT platform.staff_admissions_completed_cases_v1()') LIKE '42501:%',
  'anon is refused');
RESET ROLE;

SELECT pg_temp.a463_assert(p.prosecdef AND p.proconfig = ARRAY['search_path=""']
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'), 'definer, empty search_path, authenticated only')
  FROM pg_proc p WHERE p.oid = 'platform.staff_admissions_completed_cases_v1(uuid,text,text,text)'::regprocedure;

SELECT 'A463_COMPLETED_CASES_SUITE_PASSED' AS a463_suite_marker;
ROLLBACK;
