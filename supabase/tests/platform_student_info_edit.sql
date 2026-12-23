\set ON_ERROR_STOP on
-- Boundary suite for migration 458 «исправить любые сведения студента там, где они хранятся».
-- Runs on the real chain right after 458 inside one transaction that is rolled back. Synthetic people only.
--
-- Proves:
--  1. access: staff without profile.manage, the Student and an unknown case are refused (42501) and change nothing;
--  2. a whole section of the анкета is saved by one command: values are normalized by the 160 rules, an empty value clears the
--     field, every field gets its review row; the canonical columns (birth date, citizenship) follow;
--  3. all or nothing: one bad value refuses the whole section and names the field in DETAIL;
--  4. a case without an анкета gets one with the first save;
--  5. the case facts: education, languages, budget, language, people who decide; country, degree, program and intake only with
--     case.route.manage, the country only from the product list;
--  6. a stale revision is PT409, a replay returns the stored answer, another payload under the same id is refused;
--  7. the audit carries field names without values; the new objects are closed to anon and service_role.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A458_STUDENT_INFO_EDIT_SUITE_START

CREATE FUNCTION pg_temp.a458_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('45800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a458_id(INTEGER) TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.a458_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A458: %', message; END IF;
END
$$;
-- The DETAIL of a refusal: which field was wrong.
CREATE FUNCTION pg_temp.a458_save(p_who INTEGER, p_case INTEGER, p_request INTEGER, p_revision BIGINT, p_changes JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_detail TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.a458_id(p_who), 'claims', jsonb_build_object('sub', pg_temp.a458_id(p_who), 'role', 'authenticated',
        'email', 'a458-' || p_who || '@example.invalid'))) -> 'claims')::TEXT, TRUE);
    SET LOCAL ROLE authenticated;
    result := platform.save_student_info_v1(pg_temp.a458_id(p_case), pg_temp.a458_id(p_request), p_revision, p_changes);
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    RETURN jsonb_build_object('error', v_state, 'message', v_message, 'detail', v_detail);
  END;
END
$$;
CREATE FUNCTION pg_temp.a458_field(p_case INTEGER, p_key TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT f.value || '/' || f.review_state FROM platform.student_profile_fields f
  WHERE f.student_case_id = pg_temp.a458_id(p_case) AND f.field_key = p_key
$$;

-- ---------------------------------------------------------------------------
-- Fixture. People: 1 System Admin, 2 curator of both cases (profile.manage and case.route.manage), 3 staff who reads the China
-- cases, 4 staff who edits the profile of the China cases but not the route, 5 the Student of case 401. Case 402 has no анкета.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a458_id(1), 'A458 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a458_id(100 + n), 'a458-' || (100 + n) || '@example.invalid', '{}'::JSONB FROM unnest(ARRAY[1, 2, 3, 4, 5]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a458_id(200 + n), pg_temp.a458_id(100 + n), 'A458 Person ' || n, 'active', 1
  FROM unnest(ARRAY[1, 2, 3, 4, 5]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a458_id(300 + n), pg_temp.a458_id(1), pg_temp.a458_id(200 + n), 'active',
    CASE n WHEN 1 THEN 'admin'::platform.business_role WHEN 5 THEN 'student'::platform.business_role END,
    CASE n WHEN 1 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1)
      WHEN 5 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    n = 1
  FROM unnest(ARRAY[1, 2, 3, 4, 5]) AS n;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a458_id(501), pg_temp.a458_id(1), 'organization', pg_temp.a458_id(1), 1),
  (pg_temp.a458_id(1401), pg_temp.a458_id(1), 'student_case', pg_temp.a458_id(401), 1),
  (pg_temp.a458_id(1402), pg_temp.a458_id(1), 'student_case', pg_temp.a458_id(402), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a458_id(1), pg_temp.a458_id(301), pg_temp.a458_id(501), 1, 1, TRUE, 'system', 'A458 synthetic organization scope', pg_temp.a458_id(601)),
  (pg_temp.a458_id(1), pg_temp.a458_id(305), pg_temp.a458_id(1401), 1, 1, TRUE, 'system', 'A458 synthetic case scope', pg_temp.a458_id(602));

SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
  operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage,
  portal_activated_at, created_at, updated_at)
SELECT pg_temp.a458_id(400 + n), pg_temp.a458_id(1), CASE n WHEN 1 THEN pg_temp.a458_id(305) END, pg_temp.a458_id(302), pg_temp.a458_id(302),
  'synthetic:a458:' || n, 'A458 Student ' || n, 'China', 'bachelor', 'CN', 'documents', 'active',
  statement_timestamp(), pg_temp.a458_id(1400 + n), 1, 'CN', 'documents', CASE n WHEN 1 THEN statement_timestamp() END,
  statement_timestamp(), statement_timestamp()
FROM generate_series(1, 2) AS n;
INSERT INTO platform.student_profiles(id, organization_id, student_case_id, revision, preferred_display_name,
  communication_language, citizenship_country, residency_country, current_education_summary, academic_summary, language_summary,
  budget_band, decision_participant_labels, consent_status, next_step, created_by_membership_id, updated_by_membership_id)
VALUES (pg_temp.a458_id(701), pg_temp.a458_id(1), pg_temp.a458_id(401), 1, 'A458 Student 1', 'ru', 'KG', 'KG', 'School',
  '4 / 5', 'English', 'Unknown', ARRAY[]::TEXT[], 'not_recorded', 'Next step', pg_temp.a458_id(302), pg_temp.a458_id(302));
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE a458_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a458_roles VALUES
 (pg_temp.a458_id(1101), 'Curator', '["case.read.full","case.read.summary","profile.read.full","profile.manage","case.route.manage"]', 1110),
 (pg_temp.a458_id(1104), 'Profile editor', '["case.read.full","case.read.summary","profile.read.full","profile.manage"]', 1140),
 (pg_temp.a458_id(1106), 'Direction reader', '["case.read.full","case.read.summary","profile.read.full"]', 1160);
CREATE TEMP TABLE a458_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a458_grants VALUES
 (302, pg_temp.a458_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (304, pg_temp.a458_id(1104), jsonb_build_object('kind', 'direction', 'key', 'CN', 'resourceKind', NULL)),
 (303, pg_temp.a458_id(1106), jsonb_build_object('kind', 'direction', 'key', 'CN', 'resourceKind', NULL));
CREATE TEMP TABLE a458_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a458_id(1);
GRANT SELECT ON a458_roles, a458_grants, a458_versions TO authenticated;
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a458_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a458_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a458_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a458_admin_setup';
SET LOCAL ROLE authenticated;
DO $a458_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a458_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a458_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A458 ' || r.label, 'description', 'Student info edit synthetic role',
        'permissionKeys', r.keys), 'A458 create role', pg_temp.a458_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a458_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a458_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A458 publish role', pg_temp.a458_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a458_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a458_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a458_id(1), pg_temp.a458_id(m),
      (SELECT access_version FROM a458_versions WHERE membership_id = pg_temp.a458_id(m)), items, bindings,
      'A458 grant roles', pg_temp.a458_id(2000 + m));
  END LOOP;
END
$a458_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';

-- ---------------------------------------------------------------------------
-- 1. Access.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a458_assert(bool_and(answer ->> 'error' = '42501'), 'refused: ' || string_agg(answer::TEXT, ' ')) FROM (VALUES
  (pg_temp.a458_save(103, 401, 3001, 1, '{"student_first_name":"Айбек"}')),
  (pg_temp.a458_save(105, 401, 3002, 1, '{"student_first_name":"Айбек"}')),
  (pg_temp.a458_save(101, 9999, 3003, 1, '{"student_first_name":"Айбек"}'))
) AS refused(answer);
SELECT pg_temp.a458_assert(NOT EXISTS (SELECT 1 FROM platform.student_profile_fields WHERE student_case_id = pg_temp.a458_id(401))
  AND (SELECT revision FROM platform.student_profiles WHERE id = pg_temp.a458_id(701)) = 1, 'a refused call changes nothing');
SELECT pg_temp.a458_assert(bool_and(answer ->> 'message' = 'student_info_invalid'), 'a broken command: ' || string_agg(answer::TEXT, ' ')) FROM (VALUES
  (pg_temp.a458_save(102, 401, 3004, 1, '{}')), (pg_temp.a458_save(102, 401, 3005, 1, '[]')),
  (pg_temp.a458_save(102, 401, 3006, 1, '{"revision":"9"}')), (pg_temp.a458_save(102, 401, 3007, 1, '{"student_first_name":5}'))
) AS broken(answer);

-- ---------------------------------------------------------------------------
-- 2. One section at once.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a458_save(102, 401, 3010, 1, '{"student_first_name":"  Айбек  ","student_last_name":"Асанов","date_of_birth":"05.03.2008",
  "nationality":"Кыргызстан","student_email":"A458-Student@Example.invalid","passport_number":"AC1234567"}') AS a458_section \gset
SELECT pg_temp.a458_assert((:'a458_section'::JSONB) -> 'ok' ->> 'profile_revision' = '7'
  AND jsonb_array_length((:'a458_section'::JSONB) -> 'ok' -> 'updated_field_names') = 6, 'the section is saved: ' || :'a458_section');
SELECT pg_temp.a458_assert(pg_temp.a458_field(401, 'student_first_name') = 'Айбек/confirmed'
  AND pg_temp.a458_field(401, 'student_email') = 'a458-student@example.invalid/confirmed'
  AND (SELECT date_of_birth = '2008-03-05' AND citizenship_country = 'Кыргызстан' AND residency_country = 'KG' AND revision = 7
    FROM platform.student_profiles WHERE id = pg_temp.a458_id(701))
  AND (SELECT count(*) FROM platform.student_profile_field_reviews WHERE student_case_id = pg_temp.a458_id(401) AND decision = 'confirm') = 6,
  'values are normalized, the columns follow, every field has its review');
SELECT pg_temp.a458_assert(pg_temp.a458_save(102, 401, 3011, 7, '{"passport_number":"  "}') ? 'ok', 'an empty value is accepted');
SELECT pg_temp.a458_assert((SELECT value IS NULL AND review_state = 'confirmed' FROM platform.student_profile_fields
  WHERE student_case_id = pg_temp.a458_id(401) AND field_key = 'passport_number'), 'an empty value clears the field');

-- ---------------------------------------------------------------------------
-- 3. All or nothing.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a458_save(102, 401, 3020, 8, '{"student_first_name":"Другое","mobile_phone":"не номер"}') AS a458_bad \gset
SELECT pg_temp.a458_assert((:'a458_bad'::JSONB) ->> 'message' = 'student_info_value_invalid'
  AND (:'a458_bad'::JSONB) ->> 'detail' = 'mobile_phone', 'the wrong field is named: ' || :'a458_bad');
SELECT pg_temp.a458_assert(pg_temp.a458_field(401, 'student_first_name') = 'Айбек/confirmed'
  AND (SELECT revision FROM platform.student_profiles WHERE id = pg_temp.a458_id(701)) = 8, 'a good field of a refused section is not saved');

-- ---------------------------------------------------------------------------
-- 4. No анкета yet.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a458_assert(pg_temp.a458_save(102, 402, 3030, 0, '{"mother_first_name":"Бермет","academic_summary":"4.5 из 5"}')
  -> 'ok' ->> 'profile_revision' = '3', 'the first save creates the анкета');
SELECT pg_temp.a458_assert(pg_temp.a458_field(402, 'mother_first_name') = 'Бермет/confirmed'
  AND (SELECT academic_summary = '4.5 из 5' AND revision = 3 FROM platform.student_profiles WHERE student_case_id = pg_temp.a458_id(402)),
  'the created анкета holds the values');

-- ---------------------------------------------------------------------------
-- 5. The facts of the case.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a458_assert(pg_temp.a458_save(104, 401, 3040, 8, '{"communication_language":"en","decision_participants":"Мама, папа , Мама",
  "current_education_summary":"11 класс","budget_band":null}') -> 'ok' ->> 'profile_revision' = '9', 'the facts of the person are one revision');
SELECT pg_temp.a458_assert((SELECT communication_language = 'en' AND decision_participant_labels = ARRAY['Мама', 'папа']
  AND current_education_summary = '11 класс' AND budget_band IS NULL AND language_summary = 'English'
  FROM platform.student_profiles WHERE id = pg_temp.a458_id(701)), 'the facts of the person are saved, the others stay');
SELECT pg_temp.a458_assert(pg_temp.a458_save(104, 401, 3041, 9, '{"intake":"Осень 2027"}') ->> 'error' = '42501', 'the route needs its own permission');
SELECT pg_temp.a458_assert(pg_temp.a458_save(102, 401, 3042, 9, '{"target_country":"IT","target_degree":"master","program_direction":"Дизайн",
  "intake":"Осень 2027","language_summary":"IELTS 6.5"}') -> 'ok' ->> 'profile_revision' = '10', 'the curator saves the study facts');
SELECT pg_temp.a458_assert((SELECT target_country = 'IT' AND target_degree = 'master' AND program_direction = 'Дизайн' AND intake = 'Осень 2027'
  AND admissions_direction = 'CN' FROM platform.student_cases WHERE id = pg_temp.a458_id(401)), 'the route follows, the direction keeps its own command');
SELECT pg_temp.a458_assert(bool_and(answer ->> 'message' = 'student_info_value_invalid' AND answer ->> 'detail' = key), 'refused facts: ' || string_agg(answer::TEXT, ' '))
  FROM (VALUES ('target_country', pg_temp.a458_save(102, 401, 3043, 10, '{"target_country":"US"}')),
    ('target_country', pg_temp.a458_save(102, 401, 3044, 10, '{"target_country":null}')),
    ('target_degree', pg_temp.a458_save(102, 401, 3045, 10, '{"target_degree":""}')),
    ('communication_language', pg_temp.a458_save(102, 401, 3046, 10, '{"communication_language":"de"}')),
    ('budget_band', pg_temp.a458_save(102, 401, 3047, 10, jsonb_build_object('budget_band', repeat('9', 121))))) AS refused(key, answer);

-- ---------------------------------------------------------------------------
-- 6. Stale and replay.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a458_assert(pg_temp.a458_save(102, 401, 3050, 9, '{"student_first_name":"Поздно"}') ->> 'error' = 'PT409', 'a stale revision is PT409');
SELECT pg_temp.a458_assert(pg_temp.a458_save(102, 402, 3051, 0, '{"student_first_name":"Поздно"}') ->> 'error' = 'PT409', 'a second first save is PT409');
SELECT count(*) AS a458_audit_before FROM platform.audit_events WHERE organization_id = pg_temp.a458_id(1) \gset
SELECT pg_temp.a458_assert(pg_temp.a458_save(102, 401, 3010, 1, '{"student_first_name":"  Айбек  ","student_last_name":"Асанов","date_of_birth":"05.03.2008",
  "nationality":"Кыргызстан","student_email":"A458-Student@Example.invalid","passport_number":"AC1234567"}') = :'a458_section'::JSONB, 'a replay returns the stored answer');
SELECT pg_temp.a458_assert(pg_temp.a458_save(102, 401, 3010, 1, '{"student_first_name":"Иначе"}') ->> 'error' = '22023', 'another payload under the id is refused');
SELECT pg_temp.a458_assert((SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.a458_id(1)) = :a458_audit_before
  AND pg_temp.a458_field(401, 'student_first_name') = 'Айбек/confirmed', 'a replay writes nothing');

-- ---------------------------------------------------------------------------
-- 7. The audit and the posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a458_assert((SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.a458_id(1) AND action = 'case.route.change') = 1
  AND NOT EXISTS (SELECT 1 FROM platform.audit_events WHERE organization_id = pg_temp.a458_id(1)
    AND action IN ('student.profile.upsert', 'student.profile.field.review', 'student.profile.start')
    AND (COALESCE(before_state::TEXT, '') || after_state::TEXT) ~ '@|AC1234567|[А-Яа-я]'), 'the audit names the fields, not the values');
SELECT pg_temp.a458_assert(
  has_function_privilege('authenticated', 'platform.save_student_info_v1(uuid,uuid,bigint,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.save_student_info_v1(uuid,uuid,bigint,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.save_student_info_v1(uuid,uuid,bigint,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'private.save_student_info_v1(uuid,uuid,bigint,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.student_info_fact_registry()', 'EXECUTE')
  AND (SELECT bool_and(proconfig = ARRAY['search_path=""']) FROM pg_proc WHERE proname IN ('save_student_info_v1', 'student_info_fact_registry')),
  'closed to anon and service_role');

\echo A458_STUDENT_INFO_EDIT_SUITE_PASSED

ROLLBACK;
