\set ON_ERROR_STOP on
-- Boundary suite for migration 386 «Доска — единственная правда о прогрессе дела». Runs on the real chain right after 386
-- inside one transaction that is rolled back. Synthetic data only; no provider, no real person, no production action.
--
-- Proves:
--  1. platform_private.case_portal_stage: every board column of each path stage maps to its portal stage whatever the path
--     stage was; lifecycle stages and a custom text pass through; NULL stays NULL; no API role can execute it;
--  2. the Student's portal reads (overview_v2, cases, profile) return the board-derived operational_stage, follow a moved
--     column, keep a lifecycle stage as is, and the overview column is still `operational_stage text`;
--  3. set_student_case_closed_v1: «Поступил» moves the card to `arrived` (journal before/after), reopening puts it back;
--     other outcomes and an already-arrived card write no pipeline_stage key; the answer keeps its keys; exact replay;
--  4. the case dossier: portal_stage from the board, raw operational_stage kept, mismatch only before the board.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A386_CASE_STAGE_FROM_BOARD_SUITE_START

CREATE FUNCTION pg_temp.n386_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('38600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n386_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N386: %', message; END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. The mapping function.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n386_assert((
  SELECT bool_and(platform_private.case_portal_stage(o, b.board) = b.stage)
  FROM unnest(ARRAY['intake', 'profile_and_route', 'documents', 'applications', 'decisions', 'visa_and_predeparture',
    'arrival_and_adaptation']) AS o
  CROSS JOIN (VALUES ('new', 'intake'), ('shortlist', 'profile_and_route'), ('documents', 'documents'),
    ('ready_to_submit', 'applications'), ('awaiting_decision', 'decisions'), ('confirmed', 'visa_and_predeparture'),
    ('visa', 'visa_and_predeparture'), ('predeparture', 'visa_and_predeparture'),
    ('arrived', 'arrival_and_adaptation')) AS b(board, stage)
), 'every board column maps to its portal stage for each of the seven path stages');
SELECT pg_temp.n386_assert((
  SELECT bool_and(platform_private.case_portal_stage(o, b) = o)
  FROM unnest(ARRAY['contract_confirmed', 'admissions_handoff', 'intake_review', 'qa_setup', 'completed', 'closed',
    'n386_custom_stage']) AS o
  CROSS JOIN unnest(ARRAY['new', 'documents', 'visa', 'arrived']) AS b
), 'lifecycle and custom stages are returned unchanged whatever the board');
SELECT pg_temp.n386_assert(platform_private.case_portal_stage(NULL, 'documents') IS NULL, 'NULL operational stage gives NULL');
SELECT pg_temp.n386_assert(
  NOT has_function_privilege('authenticated', 'platform_private.case_portal_stage(text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform_private.case_portal_stage(text,text)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.case_portal_stage(text,text)', 'EXECUTE'),
  'no API role executes the mapping function');

-- ---------------------------------------------------------------------------
-- Fixture: org, Admin (system admin, acts as the curator), Student with an activated portal case.
-- Cases: 501 Student's (intake / documents), 503 (documents-op, board visa), 504 (board documents), 505 (board arrived).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n386_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO n386_actors VALUES (1, 'admin', TRUE), (2, 'student', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.n386_id(1), 'N386 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n386_id(100 + n), 'n386-' || n || '@example.invalid', '{}'::JSONB FROM n386_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n386_id(200 + n), pg_temp.n386_id(100 + n), 'N386 Actor ' || n, 'active', 1 FROM n386_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.n386_id(300 + a.n), pg_temp.n386_id(1), pg_temp.n386_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.sysadmin
  FROM n386_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.n386_id(401), pg_temp.n386_id(1), 'organization', pg_temp.n386_id(1), 1),
  (pg_temp.n386_id(421), pg_temp.n386_id(1), 'student_case', pg_temp.n386_id(501), 1),
  (pg_temp.n386_id(423), pg_temp.n386_id(1), 'student_case', pg_temp.n386_id(503), 1),
  (pg_temp.n386_id(424), pg_temp.n386_id(1), 'student_case', pg_temp.n386_id(504), 1),
  (pg_temp.n386_id(425), pg_temp.n386_id(1), 'student_case', pg_temp.n386_id(505), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.n386_id(1), pg_temp.n386_id(301), pg_temp.n386_id(401), 1, 1, TRUE, 'system', 'N386 admin organization scope',
    pg_temp.n386_id(601)),
  (pg_temp.n386_id(1), pg_temp.n386_id(302), pg_temp.n386_id(401), 1, 1, TRUE, 'system', 'N386 student organization scope',
    pg_temp.n386_id(602)),
  (pg_temp.n386_id(1), pg_temp.n386_id(302), pg_temp.n386_id(421), 1, 1, TRUE, 'system', 'N386 student case scope',
    pg_temp.n386_id(603));
INSERT INTO platform_private.student_ai_consents (organization_id, auth_user_id, status, policy_version, source)
  VALUES (pg_temp.n386_id(1), pg_temp.n386_id(102), 'granted', platform_private.student_ai_consent_policy_version(), 'portal_web');

SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
  operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage,
  portal_activated_at)
SELECT pg_temp.n386_id(f.k), pg_temp.n386_id(1), CASE WHEN f.k = 501 THEN pg_temp.n386_id(302) END, pg_temp.n386_id(301),
  pg_temp.n386_id(301), 'synthetic:n386:' || f.k, 'N386 Student ' || f.k, 'MY', 'Bachelor', 'MY', f.op, 'active',
  clock_timestamp(), pg_temp.n386_id(420 + f.k - 500), 1, 'MY', f.board,
  CASE WHEN f.k = 501 THEN clock_timestamp() END
FROM (VALUES (501, 'intake', 'documents'), (503, 'intake', 'visa'), (504, 'intake', 'documents'), (505, 'intake', 'arrived'))
  AS f(k, op, board);
INSERT INTO platform.student_profiles (organization_id, student_case_id, revision, decision_participant_labels, consent_status,
  created_by_membership_id, updated_by_membership_id)
VALUES (pg_temp.n386_id(1), pg_temp.n386_id(501), 1, ARRAY[]::TEXT[], 'not_recorded', pg_temp.n386_id(301), pg_temp.n386_id(301));
SET LOCAL session_replication_role = origin;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n386_id(101),
  'claims', jsonb_build_object('sub', pg_temp.n386_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS n386_admin \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n386_id(102),
  'claims', jsonb_build_object('sub', pg_temp.n386_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS n386_student \gset

-- ---------------------------------------------------------------------------
-- 2. The Student's portal reads.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.n386_portal() RETURNS TEXT[] LANGUAGE SQL AS $$
  SELECT ARRAY[
    (SELECT string_agg(DISTINCT operational_stage, ',') FROM platform.student_portal_overview_v2()),
    (SELECT string_agg(DISTINCT operational_stage, ',') FROM platform.student_portal_cases()),
    (SELECT string_agg(DISTINCT operational_stage, ',') FROM platform.student_portal_profile())]
$$;
GRANT EXECUTE ON FUNCTION pg_temp.n386_id(INTEGER), pg_temp.n386_assert(BOOLEAN, TEXT), pg_temp.n386_portal()
  TO authenticated;

SET LOCAL request.jwt.claims TO :'n386_student';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n386_portal() AS n386_p1 \gset
RESET ROLE;
SELECT pg_temp.n386_assert(:'n386_p1'::TEXT[] = ARRAY['documents', 'documents', 'documents'],
  'portal reads show the board stage (op intake, board documents): ' || :'n386_p1');

UPDATE platform.student_cases SET pipeline_stage = 'visa' WHERE id = pg_temp.n386_id(501);
SET LOCAL request.jwt.claims TO :'n386_student';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n386_portal() AS n386_p2 \gset
RESET ROLE;
SELECT pg_temp.n386_assert(:'n386_p2'::TEXT[] = ARRAY['visa_and_predeparture', 'visa_and_predeparture', 'visa_and_predeparture'],
  'portal reads follow the moved column: ' || :'n386_p2');

UPDATE platform.student_cases SET operational_stage = 'admissions_handoff', pipeline_stage = 'documents'
  WHERE id = pg_temp.n386_id(501);
SET LOCAL request.jwt.claims TO :'n386_student';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n386_portal() AS n386_p3 \gset
RESET ROLE;
SELECT pg_temp.n386_assert(:'n386_p3'::TEXT[] = ARRAY['admissions_handoff', 'admissions_handoff', 'admissions_handoff'],
  'a lifecycle stage is returned as is: ' || :'n386_p3');
UPDATE platform.student_cases SET operational_stage = 'intake' WHERE id = pg_temp.n386_id(501);

SELECT pg_temp.n386_assert(pg_get_function_result('platform.student_portal_overview_v2()'::REGPROCEDURE) ~ 'operational_stage text',
  'the overview still has the operational_stage text column');

-- ---------------------------------------------------------------------------
-- 3. Closing and reopening move the card.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n386_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_student_case_closed_v1(pg_temp.n386_id(1), pg_temp.n386_id(503), 0, TRUE, 'enrolled', NULL,
  pg_temp.n386_id(7001)) AS n386_c503 \gset
SELECT platform.set_student_case_closed_v1(pg_temp.n386_id(1), pg_temp.n386_id(503), 0, TRUE, 'enrolled', NULL,
  pg_temp.n386_id(7001)) AS n386_c503_replay \gset
SELECT platform.set_student_case_closed_v1(pg_temp.n386_id(1), pg_temp.n386_id(504), 0, TRUE, 'declined', NULL,
  pg_temp.n386_id(7002)) AS n386_c504 \gset
SELECT platform.set_student_case_closed_v1(pg_temp.n386_id(1), pg_temp.n386_id(505), 0, TRUE, 'enrolled', NULL,
  pg_temp.n386_id(7003)) AS n386_c505 \gset
RESET ROLE;

SELECT pg_temp.n386_assert((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'n386_c503'::JSONB) k)
  = ARRAY['admissions_version', 'changed_at', 'closed_at', 'note', 'organization_id', 'outcome', 'request_id',
    'state', 'student_case_id'], 'the closure answer keeps its keys');
SELECT pg_temp.n386_assert(:'n386_c503_replay'::JSONB = :'n386_c503'::JSONB, 'an exact replay returns the first answer');
SELECT pg_temp.n386_assert((SELECT pipeline_stage = 'arrived' AND admissions_version = 1 AND state = 'closed'
  FROM platform.student_cases WHERE id = pg_temp.n386_id(503)), '«Поступил» moves the card to arrived and bumps the version');
SELECT pg_temp.n386_assert((SELECT before_state ->> 'pipeline_stage' = 'visa' AND after_state ->> 'pipeline_stage' = 'arrived'
  FROM platform.audit_events WHERE action = 'case.lifecycle.change' AND resource_id = pg_temp.n386_id(503)
    AND request_id = pg_temp.n386_id(7001)), 'the closure journal keeps visa before and arrived after');
SELECT pg_temp.n386_assert((SELECT pipeline_stage = 'documents' FROM platform.student_cases WHERE id = pg_temp.n386_id(504))
  AND (SELECT NOT (before_state ? 'pipeline_stage') AND NOT (after_state ? 'pipeline_stage')
    FROM platform.audit_events WHERE action = 'case.lifecycle.change' AND resource_id = pg_temp.n386_id(504)
      AND request_id = pg_temp.n386_id(7002)), '«Отказ» leaves the column and writes no pipeline_stage key');
SELECT pg_temp.n386_assert((SELECT pipeline_stage = 'arrived' FROM platform.student_cases WHERE id = pg_temp.n386_id(505))
  AND (SELECT NOT (before_state ? 'pipeline_stage') AND NOT (after_state ? 'pipeline_stage')
    FROM platform.audit_events WHERE action = 'case.lifecycle.change' AND resource_id = pg_temp.n386_id(505)
      AND request_id = pg_temp.n386_id(7003)), 'an already arrived card writes no pipeline_stage key');

SET LOCAL request.jwt.claims TO :'n386_admin';
SET LOCAL ROLE authenticated;
SELECT platform.set_student_case_closed_v1(pg_temp.n386_id(1), pg_temp.n386_id(503), 1, FALSE, NULL, NULL,
  pg_temp.n386_id(7011)) AS n386_o503 \gset
SELECT platform.set_student_case_closed_v1(pg_temp.n386_id(1), pg_temp.n386_id(505), 1, FALSE, NULL, NULL,
  pg_temp.n386_id(7013)) AS n386_o505 \gset
RESET ROLE;
SELECT pg_temp.n386_assert((SELECT pipeline_stage = 'visa' AND state = 'active' AND admissions_version = 2
  FROM platform.student_cases WHERE id = pg_temp.n386_id(503)), 'reopening puts the card back to visa');
SELECT pg_temp.n386_assert((SELECT pipeline_stage = 'arrived' AND state = 'active'
  FROM platform.student_cases WHERE id = pg_temp.n386_id(505)), 'reopening an always-arrived card leaves it at arrived');

-- ---------------------------------------------------------------------------
-- 4. The case dossier.
-- ---------------------------------------------------------------------------
SELECT platform_private.ai_agent_case_dossier_build(pg_temp.n386_id(1), pg_temp.n386_id(501), 0) AS n386_d1 \gset
SELECT pg_temp.n386_assert(:'n386_d1'::JSONB #>> '{keys,portal_stage}' = 'documents'
  AND :'n386_d1'::JSONB #>> '{keys,operational_stage}' = 'intake'
  AND (:'n386_d1'::JSONB ->> 'stage_mismatch')::BOOLEAN = FALSE
  AND :'n386_d1'::JSONB #>> '{process_stage,word}' = platform_private.ai_agent_dossier_word('process_stage', 'documents'),
  'dossier: portal_stage from the board, raw stage kept, no mismatch, the word of the board stage');
UPDATE platform.student_cases SET operational_stage = 'admissions_handoff' WHERE id = pg_temp.n386_id(501);
SELECT platform_private.ai_agent_case_dossier_build(pg_temp.n386_id(1), pg_temp.n386_id(501), 0) AS n386_d2 \gset
SELECT pg_temp.n386_assert((:'n386_d2'::JSONB ->> 'stage_mismatch')::BOOLEAN = TRUE
  AND :'n386_d2'::JSONB #>> '{keys,portal_stage}' = 'admissions_handoff', 'dossier: a case still before the board with a moved card is a mismatch');

\echo A386_CASE_STAGE_FROM_BOARD_SUITE_PASSED
SELECT 'A386_CASE_STAGE_FROM_BOARD_SUITE_PASSED' AS a386_marker;
ROLLBACK;
