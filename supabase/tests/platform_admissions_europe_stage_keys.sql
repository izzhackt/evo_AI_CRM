\set ON_ERROR_STOP on
-- Boundary suite for migration 401 «Шаги досок Европы»: Стипендия (`scholarship`), DDV (`ddv`), Мед. страховка (`insurance`).
-- Runs on the real chain right after 401 inside one transaction that is rolled back. Synthetic data only.
--
-- Proves:
--  1. the CHECK takes the twelve keys and still refuses an unknown one;
--  2. move_case_pipeline_v2: staff move an Italy case into each new column and back; an unknown key is refused;
--  3. case_portal_stage: the three new columns are «visa_and_predeparture» for every path stage (the Student sees the
--     same stage as for confirmed / visa / predeparture), and the Student's overview follows the moved column;
--  4. the «Студенты» queue and its counts accept the new keys as a filter and order them between the old ones;
--  5. AI-agent dossiers: words of the new columns and the board columns of «visa_and_predeparture».
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A401_EUROPE_STAGE_KEYS_SUITE_START

CREATE FUNCTION pg_temp.n401_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40100000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n401_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N401: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.n401_error(p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ':' || SQLERRM;
END
$$;

-- ---------------------------------------------------------------------------
-- Fixture: org, Admin (system admin, acts as the curator), Student with an activated portal case.
-- Cases: 501 Student's (intake / documents), 503 (documents-op, board visa), 504 (board documents), 505 (board arrived).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n401_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO n401_actors VALUES (1, 'admin', TRUE), (2, 'student', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.n401_id(1), 'N401 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n401_id(100 + n), 'n401-' || n || '@example.invalid', '{}'::JSONB FROM n401_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n401_id(200 + n), pg_temp.n401_id(100 + n), 'N401 Actor ' || n, 'active', 1 FROM n401_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.n401_id(300 + a.n), pg_temp.n401_id(1), pg_temp.n401_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.sysadmin
  FROM n401_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.n401_id(401), pg_temp.n401_id(1), 'organization', pg_temp.n401_id(1), 1),
  (pg_temp.n401_id(421), pg_temp.n401_id(1), 'student_case', pg_temp.n401_id(501), 1),
  (pg_temp.n401_id(423), pg_temp.n401_id(1), 'student_case', pg_temp.n401_id(503), 1),
  (pg_temp.n401_id(424), pg_temp.n401_id(1), 'student_case', pg_temp.n401_id(504), 1),
  (pg_temp.n401_id(425), pg_temp.n401_id(1), 'student_case', pg_temp.n401_id(505), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.n401_id(1), pg_temp.n401_id(301), pg_temp.n401_id(401), 1, 1, TRUE, 'system', 'N401 admin organization scope',
    pg_temp.n401_id(601)),
  (pg_temp.n401_id(1), pg_temp.n401_id(302), pg_temp.n401_id(401), 1, 1, TRUE, 'system', 'N401 student organization scope',
    pg_temp.n401_id(602)),
  (pg_temp.n401_id(1), pg_temp.n401_id(302), pg_temp.n401_id(421), 1, 1, TRUE, 'system', 'N401 student case scope',
    pg_temp.n401_id(603));
INSERT INTO platform_private.student_ai_consents (organization_id, auth_user_id, status, policy_version, source)
  VALUES (pg_temp.n401_id(1), pg_temp.n401_id(102), 'granted', platform_private.student_ai_consent_policy_version(), 'portal_web');

SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
  operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage,
  portal_activated_at)
SELECT pg_temp.n401_id(f.k), pg_temp.n401_id(1), CASE WHEN f.k = 501 THEN pg_temp.n401_id(302) END, pg_temp.n401_id(301),
  pg_temp.n401_id(301), 'synthetic:n401:' || f.k, 'N401 Student ' || f.k, 'MY', 'Bachelor', 'IT', f.op, 'active',
  clock_timestamp(), pg_temp.n401_id(420 + f.k - 500), 1, 'EUROPE', f.board,
  CASE WHEN f.k = 501 THEN clock_timestamp() END
FROM (VALUES (501, 'intake', 'documents'), (503, 'intake', 'visa'), (504, 'intake', 'documents'), (505, 'intake', 'arrived'))
  AS f(k, op, board);
INSERT INTO platform.student_profiles (organization_id, student_case_id, revision, decision_participant_labels, consent_status,
  created_by_membership_id, updated_by_membership_id)
VALUES (pg_temp.n401_id(1), pg_temp.n401_id(501), 1, ARRAY[]::TEXT[], 'not_recorded', pg_temp.n401_id(301), pg_temp.n401_id(301));
SET LOCAL session_replication_role = origin;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n401_id(101),
  'claims', jsonb_build_object('sub', pg_temp.n401_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS n401_admin \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n401_id(102),
  'claims', jsonb_build_object('sub', pg_temp.n401_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS n401_student \gset


GRANT EXECUTE ON FUNCTION pg_temp.n401_id(INTEGER), pg_temp.n401_assert(BOOLEAN, TEXT), pg_temp.n401_error(TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 1. The CHECK.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n401_assert(pg_temp.n401_error(format(
  'UPDATE platform.student_cases SET pipeline_stage = %L WHERE id = %L', 'n401_unknown', pg_temp.n401_id(504))) LIKE '23514:%',
  'an unknown key is refused by the CHECK');

-- ---------------------------------------------------------------------------
-- 2. Staff move an Italy case through the new columns.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n401_admin';
SET LOCAL ROLE authenticated;
SELECT platform.move_case_pipeline_v2(pg_temp.n401_id(1), pg_temp.n401_id(501), 'scholarship', FALSE, pg_temp.n401_id(3001))
  ->> 'pipeline_stage' AS n401_m1 \gset
SELECT platform.move_case_pipeline_v2(pg_temp.n401_id(1), pg_temp.n401_id(504), 'ddv', FALSE, pg_temp.n401_id(3002))
  ->> 'pipeline_stage' AS n401_m2 \gset
SELECT platform.move_case_pipeline_v2(pg_temp.n401_id(1), pg_temp.n401_id(505), 'insurance', FALSE, pg_temp.n401_id(3003))
  ->> 'pipeline_stage' AS n401_m3 \gset
SELECT pg_temp.n401_error(format('SELECT platform.move_case_pipeline_v2(%L, %L, %L, FALSE, %L)', pg_temp.n401_id(1),
  pg_temp.n401_id(503), 'n401_unknown', pg_temp.n401_id(3004))) AS n401_m4 \gset
RESET ROLE;
SELECT pg_temp.n401_assert(ARRAY[:'n401_m1', :'n401_m2', :'n401_m3'] = ARRAY['scholarship', 'ddv', 'insurance'],
  'the receipts name the new columns');
SELECT pg_temp.n401_assert((SELECT array_agg(pipeline_stage ORDER BY id) FROM platform.student_cases
  WHERE id IN (pg_temp.n401_id(501), pg_temp.n401_id(504), pg_temp.n401_id(505))) = ARRAY['scholarship', 'ddv', 'insurance'],
  'the cases stand in the new columns');
SELECT pg_temp.n401_assert(:'n401_m4' = '22023:case_pipeline_invalid_command', 'an unknown key is refused: ' || :'n401_m4');

-- ---------------------------------------------------------------------------
-- 3. The Student's portal stage.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n401_assert((
  SELECT bool_and(platform_private.case_portal_stage(o, b) = 'visa_and_predeparture')
  FROM unnest(ARRAY['intake', 'profile_and_route', 'documents', 'applications', 'decisions', 'visa_and_predeparture',
    'arrival_and_adaptation']) AS o
  CROSS JOIN unnest(ARRAY['scholarship', 'ddv', 'insurance']) AS b
), 'the new columns are «visa_and_predeparture» for each path stage');
SELECT pg_temp.n401_assert(platform_private.case_portal_stage('completed', 'ddv') = 'completed',
  'a lifecycle stage passes through');
SET LOCAL request.jwt.claims TO :'n401_student';
SET LOCAL ROLE authenticated;
SELECT (SELECT string_agg(DISTINCT operational_stage, ',') FROM platform.student_portal_overview_v2()) AS n401_portal \gset
RESET ROLE;
SELECT pg_temp.n401_assert(:'n401_portal' = 'visa_and_predeparture', 'the overview follows the Стипендия column: ' || :'n401_portal');

-- ---------------------------------------------------------------------------
-- 4. «Студенты»: filter and order.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n401_admin';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n401_error(format('SELECT platform.staff_student_case_queue_v1(%L, 50, %L, NULL, NULL, NULL, %L, NULL)',
  'active', 'updated', 'insurance')) AS n401_q1 \gset
SELECT platform.staff_student_case_queue_counts_v1('active', NULL, NULL, NULL, NULL) AS n401_counts \gset
SELECT pg_temp.n401_error(format('SELECT platform.staff_student_case_queue_counts_v1(%L, NULL, NULL, %L, NULL)',
  'active', 'n401_unknown')) AS n401_q2 \gset
RESET ROLE;
SELECT pg_temp.n401_assert(:'n401_q1' = 'ok', 'the queue takes «insurance» as the stage filter: ' || :'n401_q1');
SELECT pg_temp.n401_assert(:'n401_q2' LIKE '22023:%', 'the counts still refuse an unknown stage: ' || :'n401_q2');
SELECT pg_temp.n401_assert((SELECT array_agg(s ->> 'pipeline_stage' ORDER BY o)
  FROM jsonb_array_elements(:'n401_counts'::JSONB -> 'stages') WITH ORDINALITY AS x(s, o))
  = ARRAY['scholarship', 'ddv', 'visa', 'insurance'],
  'the counts order the columns by the board: ' || (:'n401_counts'::JSONB -> 'stages')::TEXT);

-- ---------------------------------------------------------------------------
-- 5. Dossier words.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n401_assert(
  platform_private.ai_agent_dossier_word('board_column', 'scholarship') = 'Стипендия'
  AND platform_private.ai_agent_dossier_word('board_column', 'ddv') = 'DDV'
  AND platform_private.ai_agent_dossier_word('board_column', 'insurance') = 'Мед. страховка'
  AND platform_private.ai_agent_dossier_word('board_column', 'visa') = 'Оформление визы',
  'dossier words of the new columns');
SELECT pg_temp.n401_assert(platform_private.ai_agent_dossier_expected_boards('visa_and_predeparture')
  = ARRAY['confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture'],
  'the dossier expects the new columns at «visa_and_predeparture»');

\echo A401_EUROPE_STAGE_KEYS_SUITE_PASSED

ROLLBACK;
