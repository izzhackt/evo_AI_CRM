\set ON_ERROR_STOP on
-- Boundary suite for migration 392 «Выбор «вуз + программа» без набора» (docs/PLAN_CHANGES.md 2026-12-04). The runner
-- invokes it right after 392, matched by name. Proves:
--  (a) a Student with an active case and an opened cabinet selects a programme with no intake: one application in
--      `preparation` (catalogue name, programme, country, degree, catalog institution, NO deadline), one binding with
--      no intake, one event, one journal row; the receipt has exactly the programme keys;
--  (b) the same request replays the same receipt; a new request for the same programme opens the same application; a
--      reused request ID for another programme is a conflict; stale version, unknown programme, an ineligible case,
--      another Student's case, a Student on the staff command and a staff member without case authority are refused
--      with the named reasons, and nothing is written;
--  (c) staff with application.manage select for the case; a programme already chosen through the old intake command
--      is reopened (not duplicated) by the programme command;
--  (d) v2 readers return every binding in the programme shape; v1 readers (and so the shipped app) still return ONLY
--      intake-bound rows in the unchanged shape;
--  (e) the insert guard refuses a binding that disagrees with its application or pairs intake and deadline state badly;
--  (f) the package programme snapshot and the staff requirements editor accept a programme binding (no intake keys)
--      and keep the old shape for an intake binding; the old intake command refuses a programme already chosen
--      without an intake; the AI dossier labels a programme choice with the case «Набор»;
--  (g) the new private helpers are callable by no client role; the public commands by authenticated only;
--  (h) the cabinet light poll (309) changes the «Поступление» version when a programme is chosen;
--  (i) the application «Набор» and university deadline (owner refinement 04.12): staff set and clear both, a catalogue
--      choice's deadline is editable, replay/conflict/version/unchanged/invalid are refused, a Student and a member
--      without case authority are refused; the staff intake read and the v2 readers show them; the dossier prefers the
--      application «Набор».
-- Isolated synthetic fixtures only, rolled back: no real person, provider or production action.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $n392_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$n392_auth_role$;

CREATE FUNCTION pg_temp.n392_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('39200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n392_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N392: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.n392_error(sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql; RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ':' || SQLERRM;
END
$$;
CREATE FUNCTION pg_temp.n392_keys(value JSONB) RETURNS TEXT[] LANGUAGE SQL IMMUTABLE AS $$
  SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::TEXT[]) FROM jsonb_object_keys(value) AS k
$$;
GRANT EXECUTE ON FUNCTION pg_temp.n392_id(INTEGER), pg_temp.n392_assert(BOOLEAN, TEXT), pg_temp.n392_error(TEXT),
  pg_temp.n392_keys(JSONB) TO authenticated, anon;

SELECT 'N392_CATALOG_PROGRAM_SELECTION_SUITE_START' AS n392_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture. 1 Admin (system), 2 Student (case 501: active, cabinet opened), 3 Student B (case 502: closed, cabinet
-- opened), 4 a sales member with no staff role assignment (so no case authority). University 801 (MY), publication v1
-- (811) with programmes `cs` and `math` (one intake each WITH an id, the old shape) and `law` (no intakes).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n392_actors(n INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO n392_actors(n, coarse) VALUES (1, 'admin'), (2, 'student'), (3, 'student'), (4, 'sales');
GRANT SELECT ON n392_actors TO authenticated, anon;

INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n392_id(1), 'N392 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n392_id(100 + n), 'n392-' || n || '@example.invalid', '{}'::JSONB FROM n392_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n392_id(200 + n), pg_temp.n392_id(100 + n), 'N392 Actor ' || n, 'active', 1 FROM n392_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n392_id(300 + n), pg_temp.n392_id(1), pg_temp.n392_id(200 + n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1)
  FROM n392_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.n392_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.n392_id(401), pg_temp.n392_id(1), 'organization', pg_temp.n392_id(1), 1);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.n392_id(420 + k), pg_temp.n392_id(1), 'student_case', pg_temp.n392_id(500 + k), 1
  FROM generate_series(1, 2) AS k;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
VALUES
  (pg_temp.n392_id(1), pg_temp.n392_id(301), pg_temp.n392_id(401), 1, 1, TRUE, 'system', 'N392 admin scope', pg_temp.n392_id(601)),
  (pg_temp.n392_id(1), pg_temp.n392_id(304), pg_temp.n392_id(401), 1, 1, TRUE, 'system', 'N392 sales scope', pg_temp.n392_id(602)),
  (pg_temp.n392_id(1), pg_temp.n392_id(302), pg_temp.n392_id(401), 1, 1, TRUE, 'system', 'N392 student org', pg_temp.n392_id(603)),
  (pg_temp.n392_id(1), pg_temp.n392_id(302), pg_temp.n392_id(421), 1, 1, TRUE, 'system', 'N392 student case', pg_temp.n392_id(604)),
  (pg_temp.n392_id(1), pg_temp.n392_id(303), pg_temp.n392_id(401), 1, 1, TRUE, 'system', 'N392 student B org', pg_temp.n392_id(605)),
  (pg_temp.n392_id(1), pg_temp.n392_id(303), pg_temp.n392_id(422), 1, 1, TRUE, 'system', 'N392 student B case', pg_temp.n392_id(606));

SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, operational_stage, state, handoff_at,
  current_scope_id, current_scope_version, pipeline_stage, student_membership_id, portal_activated_at, intake, closed_at)
SELECT pg_temp.n392_id(500 + f.k), pg_temp.n392_id(1), pg_temp.n392_id(304), pg_temp.n392_id(301),
  'synthetic:n392:' || f.k, 'N392 Student ' || (500 + f.k), 'MY', 'Bachelor', 'contract_confirmed',
  f.state::platform.student_case_state, clock_timestamp(), pg_temp.n392_id(420 + f.k), 1, 'new',
  pg_temp.n392_id(300 + f.student), clock_timestamp(), 'сентябрь 2027',
  CASE WHEN f.state = 'closed' THEN clock_timestamp() END
FROM (VALUES (1, 2, 'active'), (2, 3, 'closed')) AS f(k, student, state);
INSERT INTO platform.catalog_institutions(id, organization_id, institution_kind, institution_name, country_code,
  city, source_registry_id, source_revision, import_batch_id, source_record_key, approved_by_membership_id)
VALUES (pg_temp.n392_id(801), pg_temp.n392_id(1), 'university', 'N392 University', 'MY', NULL,
  pg_temp.n392_id(821), 'synthetic-n392-rev', pg_temp.n392_id(831), 'rec_' || repeat('e', 32), pg_temp.n392_id(301));
INSERT INTO platform_private.university_catalog_publications(id, organization_id, institution_id, base_version, version,
  content, source_registry_id, status, reason, created_by_membership_id, reviewed_by_membership_id, reviewed_at)
VALUES (pg_temp.n392_id(811), pg_temp.n392_id(1), pg_temp.n392_id(801), 0, 1, jsonb_build_object(
    'name', 'N392 University', 'country', 'MY', 'city', NULL, 'overview', 'N392 synthetic overview',
    'websiteUrl', 'https://university.example-n392.edu', 'sourceUrl', 'https://university.example-n392.edu/admissions',
    'verifiedOn', '2026-12-04', 'notes', '', 'photoKey', NULL,
    'programs', jsonb_build_array(
      jsonb_build_object('id', 'cs', 'title', 'N392 computer science', 'level', 'bachelor', 'duration', NULL,
        'language', NULL, 'summary', 'N392 programme', 'sourceUrl', 'https://university.example-n392.edu/cs',
        'intakes', jsonb_build_array(jsonb_build_object(
          'id', pg_temp.n392_id(842)::TEXT, 'label', 'N392 CS intake', 'startDate', NULL,
          'startMonth', NULL, 'applicationDeadline', NULL, 'deadlineTime', NULL, 'timezone', NULL,
          'status', 'open', 'note', '', 'sourceUrl', 'https://university.example-n392.edu/admissions',
          'verifiedOn', '2026-12-04'))),
      jsonb_build_object('id', 'law', 'title', 'N392 law', 'level', 'doctorate', 'duration', NULL,
        'language', NULL, 'summary', 'N392 programme', 'sourceUrl', 'https://university.example-n392.edu/law',
        'intakes', '[]'::JSONB),
      jsonb_build_object('id', 'math', 'title', 'N392 mathematics', 'level', 'master', 'duration', NULL,
        'language', NULL, 'summary', 'N392 programme', 'sourceUrl', 'https://university.example-n392.edu/math',
        'intakes', jsonb_build_array(jsonb_build_object(
          'id', pg_temp.n392_id(841)::TEXT, 'label', 'N392 September intake', 'startDate', '2027-09-01',
          'startMonth', '2027-09', 'applicationDeadline', '2027-06-30', 'deadlineTime', NULL, 'timezone', NULL,
          'status', 'open', 'note', '', 'sourceUrl', 'https://university.example-n392.edu/admissions',
          'verifiedOn', '2026-12-04'))))),
  pg_temp.n392_id(821), 'published', 'N392 synthetic review', pg_temp.n392_id(301), pg_temp.n392_id(301), clock_timestamp());
SET LOCAL session_replication_role = origin;

UPDATE n392_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n392_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n392_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS n392_admin FROM n392_actors WHERE n = 1 \gset
SELECT claims AS n392_student FROM n392_actors WHERE n = 2 \gset
SELECT claims AS n392_student_b FROM n392_actors WHERE n = 3 \gset
SELECT claims AS n392_sales FROM n392_actors WHERE n = 4 \gset

-- ---------------------------------------------------------------------------
-- Schema shape.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n392_assert((SELECT bool_and(NOT attnotnull) FROM pg_attribute
  WHERE attrelid = 'platform_private.catalog_preparation_bindings'::REGCLASS
    AND attname IN ('intake_id', 'deadline_state_at_selection')), 'intake columns are optional');
SELECT pg_temp.n392_assert(to_regclass('platform_private.catalog_preparation_program_binding_uidx') IS NOT NULL,
  'one programme binding per case, university and programme');

-- ---------------------------------------------------------------------------
-- (a) Student selects a programme without an intake.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n392_receipts(label TEXT PRIMARY KEY, receipt JSONB);
GRANT SELECT, INSERT ON n392_receipts TO authenticated;

SET LOCAL request.jwt.claims TO :'n392_student';
SET LOCAL ROLE authenticated;
INSERT INTO n392_receipts VALUES ('poll_before', platform.student_portal_poll_v1('admission'));
INSERT INTO n392_receipts VALUES ('student_cs', platform.student_select_catalog_program_v1(
  pg_temp.n392_id(501), pg_temp.n392_id(801), 'cs', 1, pg_temp.n392_id(901)));
SELECT pg_temp.n392_assert(pg_temp.n392_keys(receipt) = ARRAY['applicationDegree', 'applicationId', 'catalogLevel',
    'institutionId', 'programId', 'publicationId', 'publicationVersion', 'requestId', 'selectedAt', 'studentCaseId'],
  'the receipt carries exactly the programme keys (no intake keys)') FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(receipt ->> 'programId' = 'cs' AND receipt ->> 'catalogLevel' = 'bachelor'
    AND receipt ->> 'applicationDegree' = 'bachelor' AND (receipt ->> 'publicationVersion')::INT = 1
    AND receipt ->> 'requestId' = pg_temp.n392_id(901)::TEXT AND receipt ->> 'studentCaseId' = pg_temp.n392_id(501)::TEXT,
  'the receipt names the chosen programme') FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert((receipt ->> 'access')::BOOLEAN AND receipt ->> 'version' IS DISTINCT FROM
    (platform.student_portal_poll_v1('admission') ->> 'version'),
  'the cabinet poll sees a programme choice (the admission version changes)') FROM n392_receipts WHERE label = 'poll_before';
-- Replay and a new request for the same programme.
SELECT pg_temp.n392_assert(platform.student_select_catalog_program_v1(
    pg_temp.n392_id(501), pg_temp.n392_id(801), 'cs', 1, pg_temp.n392_id(901)) = receipt,
  'the same request replays the same receipt') FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(platform.student_select_catalog_program_v1(
    pg_temp.n392_id(501), pg_temp.n392_id(801), 'cs', 1, pg_temp.n392_id(902)) ->> 'applicationId' = receipt ->> 'applicationId',
  'a new request for the same programme opens the same application') FROM n392_receipts WHERE label = 'student_cs';
-- Refusals (nothing written).
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.student_select_catalog_program_v1(%L, %L, %L, 1, %L)',
    pg_temp.n392_id(501), pg_temp.n392_id(801), 'law', pg_temp.n392_id(901)))
  = '22023:catalog_preparation_request_conflict', 'a reused request ID for another programme is a conflict');
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.student_select_catalog_program_v1(%L, %L, %L, 2, %L)',
    pg_temp.n392_id(501), pg_temp.n392_id(801), 'law', pg_temp.n392_id(903)))
  = 'PT409:catalog_preparation_stale_publication', 'a stale card version is refused');
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.student_select_catalog_program_v1(%L, %L, %L, 1, %L)',
    pg_temp.n392_id(501), pg_temp.n392_id(801), 'nope', pg_temp.n392_id(904)))
  = 'PT409:catalog_preparation_program_unavailable', 'an unknown programme is refused');
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.student_select_catalog_program_v1(%L, %L, %L, 1, %L)',
    pg_temp.n392_id(501), pg_temp.n392_id(801), 'Bad Id', pg_temp.n392_id(905)))
  = '22023:catalog_preparation_invalid_intent', 'a malformed programme id is invalid');
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.student_select_catalog_program_v1(%L, %L, %L, 1, %L)',
    pg_temp.n392_id(502), pg_temp.n392_id(801), 'cs', pg_temp.n392_id(906))) LIKE '42501:%',
  'another Student''s case is refused');
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.staff_select_catalog_program_v1(%L, %L, %L, %L, 1, %L)',
    pg_temp.n392_id(1), pg_temp.n392_id(501), pg_temp.n392_id(801), 'law', pg_temp.n392_id(907))) LIKE '42501:%',
  'a Student cannot use the staff command');
SELECT pg_temp.n392_assert(pg_temp.n392_error(format('SELECT platform.staff_case_catalog_preparations_v2(%L)',
    pg_temp.n392_id(501))) LIKE '42501:%', 'a Student cannot use the staff reader');
RESET ROLE;

SET LOCAL request.jwt.claims TO :'n392_student_b';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.student_select_catalog_program_v1(%L, %L, %L, 1, %L)',
    pg_temp.n392_id(502), pg_temp.n392_id(801), 'cs', pg_temp.n392_id(908)))
  = 'PT409:catalog_preparation_case_ineligible', 'a closed case cannot choose a new programme');
RESET ROLE;

SET LOCAL request.jwt.claims TO :'n392_sales';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.staff_select_catalog_program_v1(%L, %L, %L, %L, 1, %L)',
    pg_temp.n392_id(1), pg_temp.n392_id(501), pg_temp.n392_id(801), 'law', pg_temp.n392_id(909))) LIKE '42501:%',
  'a staff member without a role assignment for the case cannot choose');
RESET ROLE;

-- What the Student's choice wrote.
SELECT pg_temp.n392_assert((SELECT count(*) = 1 FROM platform.university_applications
  WHERE organization_id = pg_temp.n392_id(1) AND student_case_id = pg_temp.n392_id(501)),
  'one application after replays, a reopen and six refusals');
SELECT pg_temp.n392_assert((SELECT count(*) = 1 FROM platform.university_applications a
  WHERE a.id = (r.receipt ->> 'applicationId')::UUID AND a.status = 'preparation' AND a.version = 1 AND NOT a.is_primary
    AND a.institution_name = 'N392 University' AND a.program_name = 'N392 computer science' AND a.country = 'MY'
    AND a.degree = 'bachelor' AND a.catalog_institution_id = pg_temp.n392_id(801) AND a.university_deadline_on IS NULL),
  'the application carries the catalogue names, country and degree and no deadline')
FROM n392_receipts r WHERE r.label = 'student_cs';
SELECT pg_temp.n392_assert((SELECT count(*) = 1 FROM platform_private.catalog_preparation_bindings b
  WHERE b.application_id = (r.receipt ->> 'applicationId')::UUID AND b.intake_id IS NULL
    AND b.deadline_state_at_selection IS NULL AND b.publication_id = pg_temp.n392_id(811) AND b.program_id = 'cs'),
  'the binding has no intake') FROM n392_receipts r WHERE r.label = 'student_cs';
SELECT pg_temp.n392_assert((SELECT count(*) = 1 FROM platform.university_application_events e
  WHERE e.application_id = (r.receipt ->> 'applicationId')::UUID AND e.new_status = 'preparation'),
  'one preparation event') FROM n392_receipts r WHERE r.label = 'student_cs';
SELECT pg_temp.n392_assert((SELECT count(*) = 2 FROM platform.audit_events
  WHERE organization_id = pg_temp.n392_id(1) AND action = 'application.catalog.select'
    AND reason = 'Catalogue programme preparation selected'),
  'one journal row per accepted request (the first and the reopen), none for refusals or the replay');

-- ---------------------------------------------------------------------------
-- (c) Staff choose; an intake choice made by the old command is reopened, not duplicated.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n392_admin';
SET LOCAL ROLE authenticated;
INSERT INTO n392_receipts VALUES ('staff_law', platform.staff_select_catalog_program_v1(
  pg_temp.n392_id(1), pg_temp.n392_id(501), pg_temp.n392_id(801), 'law', 1, pg_temp.n392_id(910)));
SELECT pg_temp.n392_assert(receipt ->> 'catalogLevel' = 'doctorate' AND receipt ->> 'applicationDegree' = 'phd',
  'doctorate maps to the phd degree') FROM n392_receipts WHERE label = 'staff_law';
INSERT INTO n392_receipts VALUES ('old_math', platform.staff_select_catalog_intake_v1(
  pg_temp.n392_id(1), pg_temp.n392_id(501), pg_temp.n392_id(801), 'math', pg_temp.n392_id(841), 1, pg_temp.n392_id(911)));
SELECT pg_temp.n392_assert(receipt ->> 'intakeId' = pg_temp.n392_id(841)::TEXT, 'the old intake command still works')
FROM n392_receipts WHERE label = 'old_math';
SELECT pg_temp.n392_assert(platform.staff_select_catalog_program_v1(
    pg_temp.n392_id(1), pg_temp.n392_id(501), pg_temp.n392_id(801), 'math', 1, pg_temp.n392_id(912)) ->> 'applicationId'
    = receipt ->> 'applicationId',
  'the programme command reopens the earlier intake choice') FROM n392_receipts WHERE label = 'old_math';
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.staff_select_catalog_intake_v1(%L, %L, %L, %L, %L, 1, %L)',
    pg_temp.n392_id(1), pg_temp.n392_id(501), pg_temp.n392_id(801), 'cs', pg_temp.n392_id(842), pg_temp.n392_id(913)))
  = 'PT409:catalog_preparation_intake_unavailable',
  'the old intake command does not add a second application next to a programme choice');
RESET ROLE;
SELECT pg_temp.n392_assert((SELECT count(*) = 3 FROM platform.university_applications
  WHERE organization_id = pg_temp.n392_id(1) AND student_case_id = pg_temp.n392_id(501)),
  'three programmes, three applications');

-- ---------------------------------------------------------------------------
-- (d) Readers.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n392_student';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n392_assert(jsonb_array_length(platform.student_catalog_preparations_v2(pg_temp.n392_id(501))) = 3,
  'v2 lists every choice of the case');
SELECT pg_temp.n392_assert(bool_and(pg_temp.n392_keys(item) = ARRAY['applicationDegree', 'applicationId',
    'applicationStatus', 'applicationVersion', 'catalogLevel', 'content', 'institutionId', 'intakeLabel', 'programId',
    'publicationId', 'publicationVersion', 'selectedAt', 'studentCaseId', 'universityDeadlineOn']),
  'v2 rows have the programme shape, the intake choice included')
FROM jsonb_array_elements(platform.student_catalog_preparations_v2(pg_temp.n392_id(501))) AS item;
SELECT pg_temp.n392_assert((SELECT array_agg(item ->> 'programId' ORDER BY item ->> 'programId')
    FROM jsonb_array_elements(platform.student_catalog_preparations_v2(pg_temp.n392_id(501))) AS item)
  = ARRAY['cs', 'law', 'math'], 'v2 names the three programmes');
SELECT pg_temp.n392_assert(jsonb_array_length(platform.student_catalog_preparations_v1(pg_temp.n392_id(501))) = 1
    AND platform.student_catalog_preparations_v1(pg_temp.n392_id(501)) -> 0 ->> 'intakeId' = pg_temp.n392_id(841)::TEXT
    AND pg_temp.n392_keys(platform.student_catalog_preparations_v1(pg_temp.n392_id(501)) -> 0) = ARRAY[
      'applicationDegree', 'applicationId', 'applicationStatus', 'applicationVersion', 'catalogLevel', 'content',
      'deadlineStateAtSelection', 'institutionId', 'intakeId', 'programId', 'publicationId', 'publicationVersion',
      'selectedAt', 'studentCaseId'],
  'v1 (the shipped app) keeps only intake rows in the unchanged shape');
SELECT pg_temp.n392_assert(jsonb_array_length(platform.student_university_detail_v1(pg_temp.n392_id(801))
    -> 'preparations' -> 'items') = 1, 'the university detail (v1) lists only the intake row too');
RESET ROLE;
SET LOCAL request.jwt.claims TO :'n392_admin';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n392_assert(jsonb_array_length(platform.staff_case_catalog_preparations_v2(pg_temp.n392_id(501))) = 3
    AND jsonb_array_length(platform.staff_case_catalog_preparations_v1(pg_temp.n392_id(501))) = 1,
  'staff readers: v2 every choice, v1 only intake rows');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- (e) Insert guard.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'INSERT INTO platform_private.catalog_preparation_bindings(organization_id, student_case_id, application_id,
       institution_id, publication_id, program_id, intake_id, selected_at, deadline_state_at_selection)
     VALUES (%L, %L, %L, %L, %L, %L, NULL, clock_timestamp(), %L)',
    pg_temp.n392_id(1), pg_temp.n392_id(501), (r.receipt ->> 'applicationId'), pg_temp.n392_id(801),
    pg_temp.n392_id(811), 'cs', 'confirmed')) = '55000:catalog_preparation_binding_immutable',
  'a programme binding cannot carry a deadline state') FROM n392_receipts r WHERE r.label = 'student_cs';
SET LOCAL session_replication_role = replica;
INSERT INTO platform.university_applications(id, organization_id, student_case_id, institution_name, program_name,
  status, created_by_membership_id, catalog_institution_id, version, is_primary, university_deadline_on, country, degree)
VALUES (pg_temp.n392_id(951), pg_temp.n392_id(1), pg_temp.n392_id(502), 'N392 University', 'N392 computer science',
  'preparation', pg_temp.n392_id(301), pg_temp.n392_id(801), 1, FALSE, DATE '2027-06-30', 'MY', 'bachelor');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'INSERT INTO platform_private.catalog_preparation_bindings(organization_id, student_case_id, application_id,
       institution_id, publication_id, program_id, intake_id, selected_at, deadline_state_at_selection)
     VALUES (%L, %L, %L, %L, %L, %L, NULL, clock_timestamp(), NULL)',
    pg_temp.n392_id(1), pg_temp.n392_id(502), pg_temp.n392_id(951), pg_temp.n392_id(801), pg_temp.n392_id(811), 'cs'))
  = '55000:catalog_preparation_binding_immutable', 'a programme binding refuses an application with a catalogue deadline');
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'INSERT INTO platform_private.catalog_preparation_bindings(organization_id, student_case_id, application_id,
       institution_id, publication_id, program_id, intake_id, selected_at, deadline_state_at_selection)
     VALUES (%L, %L, %L, %L, %L, %L, NULL, clock_timestamp(), NULL)',
    pg_temp.n392_id(1), pg_temp.n392_id(502), pg_temp.n392_id(951), pg_temp.n392_id(801), pg_temp.n392_id(811), 'law'))
  = '55000:catalog_preparation_binding_immutable', 'a programme binding refuses an application of another programme');

-- ---------------------------------------------------------------------------
-- (f) Package snapshot and the staff requirements editor.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n392_assert(pg_temp.n392_keys(platform_private.application_package_program(pg_temp.n392_id(1),
    (r.receipt ->> 'applicationId')::UUID)) = ARRAY['institutionId', 'programId', 'programTitle', 'publicationId',
    'universityTitle'],
  'the package snapshot of a programme choice has no intake keys') FROM n392_receipts r WHERE r.label = 'student_cs';
SELECT pg_temp.n392_assert(platform_private.application_package_program(pg_temp.n392_id(1),
    (r.receipt ->> 'applicationId')::UUID) ->> 'intakeLabel' = 'N392 September intake'
    AND pg_temp.n392_keys(platform_private.application_package_program(pg_temp.n392_id(1),
      (r.receipt ->> 'applicationId')::UUID)) = ARRAY['institutionId', 'intakeId', 'intakeLabel', 'programId',
      'programTitle', 'publicationId', 'universityTitle'],
  'the package snapshot of an intake choice is unchanged') FROM n392_receipts r WHERE r.label = 'old_math';

SET LOCAL request.jwt.claims TO :'n392_admin';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n392_assert(pg_temp.n392_keys(platform.staff_application_requirements_editor_v1(pg_temp.n392_id(501),
    (r.receipt ->> 'applicationId')::UUID) -> 'binding') = ARRAY['institutionId', 'institutionName', 'programId',
    'programTitle', 'publicationId', 'publicationVersion', 'selectedAt'],
  'the requirements editor opens a programme choice; its binding has no intake keys')
FROM n392_receipts r WHERE r.label = 'student_cs';
SELECT pg_temp.n392_assert(platform.staff_application_requirements_editor_v1(pg_temp.n392_id(501),
    (r.receipt ->> 'applicationId')::UUID) -> 'binding' ->> 'intakeLabel' = 'N392 September intake',
  'the requirements editor keeps the intake keys of an intake choice') FROM n392_receipts r WHERE r.label = 'old_math';
RESET ROLE;

-- The AI agent's case dossier: a programme choice takes the intake label from the case «Набор» field.
SELECT pg_temp.n392_assert(
    jsonb_path_query_first(platform_private.ai_agent_case_dossier_build(pg_temp.n392_id(1), pg_temp.n392_id(501), 0),
      '$.** ? (exists (@.application_id) && @.program == "N392 computer science")')
    @> '{"intake_identity": "missing", "intake_label": "сентябрь 2027"}'::JSONB
  AND jsonb_path_query_first(platform_private.ai_agent_case_dossier_build(pg_temp.n392_id(1), pg_temp.n392_id(501), 0),
      '$.** ? (exists (@.application_id) && @.program == "N392 mathematics")')
    @> '{"intake_identity": "stable", "intake_label": "N392 September intake"}'::JSONB,
  'the dossier labels a programme choice with the case intake and an intake choice as before');

-- ---------------------------------------------------------------------------
-- (i) «Набор» and the university deadline of the application.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n392_admin';
SET LOCAL ROLE authenticated;
INSERT INTO n392_receipts SELECT 'intake_set', platform.update_university_application_intake_v1(pg_temp.n392_id(1),
  (receipt ->> 'applicationId')::UUID, '  сентябрь 2027 ', DATE '2027-05-31', 1, pg_temp.n392_id(920))
FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(receipt ->> 'intake_label' = 'сентябрь 2027' AND receipt ->> 'university_deadline_on' = '2027-05-31'
    AND receipt ->> 'version' = '2', 'staff set the trimmed «Набор» and the deadline of a catalogue choice')
FROM n392_receipts WHERE label = 'intake_set';
SELECT pg_temp.n392_assert(platform.update_university_application_intake_v1(pg_temp.n392_id(1),
    (r.receipt ->> 'applicationId')::UUID, '  сентябрь 2027 ', DATE '2027-05-31', 1, pg_temp.n392_id(920)) = i.receipt,
  'the same request replays the same receipt')
FROM n392_receipts r, n392_receipts i WHERE r.label = 'student_cs' AND i.label = 'intake_set';
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.update_university_application_intake_v1(%L, %L, %L, NULL, 1, %L)',
    pg_temp.n392_id(1), receipt ->> 'applicationId', 'весна 2028', pg_temp.n392_id(921)))
  = 'PT409:admissions_version_conflict', 'a stale version is refused') FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.update_university_application_intake_v1(%L, %L, %L, %L, 2, %L)',
    pg_temp.n392_id(1), receipt ->> 'applicationId', 'сентябрь 2027', '2027-05-31', pg_temp.n392_id(922)))
  = '22023:application_intake_unchanged', 'nothing to change is refused') FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.update_university_application_intake_v1(%L, %L, %L, NULL, 2, %L)',
    pg_temp.n392_id(1), receipt ->> 'applicationId', repeat('я', 121), pg_temp.n392_id(923)))
  = '22023:application_intake_invalid', 'an over-long «Набор» is refused') FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.update_university_application_intake_v1(%L, %L, %L, NULL, 2, %L)',
    pg_temp.n392_id(1), receipt ->> 'applicationId', E'a\nb', pg_temp.n392_id(924)))
  = '22023:application_intake_invalid', 'a control character is refused') FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.update_university_application_intake_v1(%L, %L, %L, NULL, 2, %L)',
    pg_temp.n392_id(1), receipt ->> 'applicationId', 'весна 2028', pg_temp.n392_id(920)))
  = '22023:catalog_preparation_request_conflict' OR pg_temp.n392_error(format(
    'SELECT platform.update_university_application_intake_v1(%L, %L, %L, NULL, 2, %L)',
    pg_temp.n392_id(1), receipt ->> 'applicationId', 'весна 2028', pg_temp.n392_id(920))) LIKE '22023:request_id %',
  'a reused request ID for other values is refused') FROM n392_receipts WHERE label = 'student_cs';
INSERT INTO n392_receipts SELECT 'intake_clear', platform.update_university_application_intake_v1(pg_temp.n392_id(1),
  (receipt ->> 'applicationId')::UUID, '', NULL, 2, pg_temp.n392_id(925))
FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(receipt -> 'intake_label' = 'null'::JSONB AND receipt -> 'university_deadline_on' = 'null'::JSONB,
  'an empty «Набор» and no date clear both fields') FROM n392_receipts WHERE label = 'intake_clear';
SELECT platform.update_university_application_intake_v1(pg_temp.n392_id(1), (receipt ->> 'applicationId')::UUID,
  'октябрь 2027', DATE '2027-05-31', 3, pg_temp.n392_id(926)) FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert((SELECT item ->> 'intakeLabel' FROM jsonb_array_elements(
    platform.staff_case_application_intakes_v1(pg_temp.n392_id(501))) item
    WHERE item ->> 'applicationId' = r.receipt ->> 'applicationId') = 'октябрь 2027'
  AND jsonb_array_length(platform.staff_case_application_intakes_v1(pg_temp.n392_id(501))) = 3,
  'the staff intake read lists every application of the case') FROM n392_receipts r WHERE r.label = 'student_cs';
RESET ROLE;
SELECT pg_temp.n392_assert((SELECT count(*) = 3 FROM platform.audit_events
  WHERE organization_id = pg_temp.n392_id(1) AND action = 'application.details.update'
    AND reason = 'University application intake and deadline updated'), 'one journal row per accepted change');

SET LOCAL request.jwt.claims TO :'n392_student';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n392_assert((SELECT item ->> 'intakeLabel' = 'октябрь 2027' AND item ->> 'universityDeadlineOn' = '2027-05-31'
    FROM jsonb_array_elements(platform.student_catalog_preparations_v2(pg_temp.n392_id(501))) item
    WHERE item ->> 'programId' = 'cs'), 'the Student reads the «Набор» and the deadline');
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.update_university_application_intake_v1(%L, %L, %L, NULL, 4, %L)',
    pg_temp.n392_id(1), receipt ->> 'applicationId', 'весна 2028', pg_temp.n392_id(927))) LIKE '42501:%',
  'a Student cannot change it') FROM n392_receipts WHERE label = 'student_cs';
SELECT pg_temp.n392_assert(pg_temp.n392_error(format('SELECT platform.staff_case_application_intakes_v1(%L)',
    pg_temp.n392_id(501))) LIKE '42501:%', 'a Student cannot use the staff intake read');
RESET ROLE;
SET LOCAL request.jwt.claims TO :'n392_sales';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n392_assert(pg_temp.n392_error(format(
    'SELECT platform.update_university_application_intake_v1(%L, %L, %L, NULL, 4, %L)',
    pg_temp.n392_id(1), receipt ->> 'applicationId', 'весна 2028', pg_temp.n392_id(928))) LIKE '42501:%',
  'a member without case authority cannot change it') FROM n392_receipts WHERE label = 'student_cs';
RESET ROLE;
SELECT pg_temp.n392_assert(
    jsonb_path_query_first(platform_private.ai_agent_case_dossier_build(pg_temp.n392_id(1), pg_temp.n392_id(501), 0),
      '$.** ? (exists (@.application_id) && @.program == "N392 computer science")')
    @> '{"intake_label": "октябрь 2027", "deadline": "2027-05-31"}'::JSONB,
  'the dossier shows the application «Набор» and deadline');

-- ---------------------------------------------------------------------------
-- (g) Grants.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n392_assert(bool_and(has_function_privilege('authenticated', f, 'EXECUTE')
    AND NOT has_function_privilege('anon', f, 'EXECUTE') AND NOT has_function_privilege('service_role', f, 'EXECUTE')),
  'public commands and readers: authenticated only')
FROM unnest(ARRAY[
  'platform.student_select_catalog_program_v1(uuid,uuid,text,bigint,uuid)'::REGPROCEDURE,
  'platform.staff_select_catalog_program_v1(uuid,uuid,uuid,text,bigint,uuid)'::REGPROCEDURE,
  'platform.student_catalog_preparations_v2(uuid)'::REGPROCEDURE,
  'platform.staff_case_catalog_preparations_v2(uuid)'::REGPROCEDURE,
  'platform.update_university_application_intake_v1(uuid,uuid,text,date,bigint,uuid)'::REGPROCEDURE,
  'platform.staff_case_application_intakes_v1(uuid)'::REGPROCEDURE]) AS f;
SELECT pg_temp.n392_assert(bool_and(NOT has_function_privilege(r, f, 'EXECUTE')),
  'private helpers: no client role')
FROM unnest(ARRAY[
  'platform_private.catalog_program_binding_json(uuid)'::REGPROCEDURE,
  'platform_private.select_catalog_program(uuid,uuid,uuid,text,bigint,uuid,boolean)'::REGPROCEDURE,
  'platform_private.catalog_program_preparations_for_case(uuid,uuid,boolean)'::REGPROCEDURE]) AS f,
  unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r;
SELECT pg_temp.n392_assert(bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']),
  'definer functions with an empty search_path')
FROM pg_proc p WHERE p.oid = ANY (ARRAY[
  'platform.student_select_catalog_program_v1(uuid,uuid,text,bigint,uuid)'::REGPROCEDURE,
  'platform.staff_select_catalog_program_v1(uuid,uuid,uuid,text,bigint,uuid)'::REGPROCEDURE,
  'platform.student_catalog_preparations_v2(uuid)'::REGPROCEDURE,
  'platform.staff_case_catalog_preparations_v2(uuid)'::REGPROCEDURE,
  'platform_private.select_catalog_program(uuid,uuid,uuid,text,bigint,uuid,boolean)'::REGPROCEDURE]::OID[]);

SELECT 'A392_CATALOG_PROGRAM_SELECTION_SUITE_PASSED' AS n392_suite_marker;
ROLLBACK;
