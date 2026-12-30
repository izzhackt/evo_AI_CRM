\set ON_ERROR_STOP on
-- Boundary suite for the China entry stage (owner, 29.12: «новые и подбор вуза - с воронки поступления Китая убрать»).
-- Runs on the real chain right after the migration, inside one transaction that is rolled back; the seed it reads was
-- committed right before the migration (platform_china_entry_stage_pre.sql). Synthetic data only.
--
-- Proves:
--  1. the migration moved China cases in «Новые»/«Подбор вузов» to «Сбор документов» (documents) in every state, and
--     nothing else moved;
--  2. a new China case starts at documents, whatever step the code asked for; other countries keep their step;
--  3. a China country set later takes the case off the two steps; another country does not send it back;
--  4. move_case_pipeline_v2 cannot put a China case into the two steps: the receipt and the row say documents;
--  5. the agent dossier: a China case before the board on «Сбор документов» is not a stage mismatch; other countries still are;
--  6. the trigger function is not callable by API roles.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo CHINA_ENTRY_STAGE_SUITE_START

CREATE FUNCTION pg_temp.ces_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('c4e70000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.ces_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'CES: %', message; END IF;
END
$$;
-- Шаг и версия колонки дела 500 + n.
CREATE FUNCTION pg_temp.ces_stage(n INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pipeline_stage || ':' || pipeline_version FROM platform.student_cases WHERE id = pg_temp.ces_id(500 + n)
$$;

-- ---------------------------------------------------------------------------
-- 1. The data step.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ces_assert(
  (SELECT array_agg(pg_temp.ces_stage(n) ORDER BY n) FROM generate_series(1, 7) AS n)
    = ARRAY['documents:2', 'documents:2', 'documents:2', 'new:1', 'visa:1', 'shortlist:1', 'new:1'],
  'only the China cases left the two steps: ' || (SELECT array_agg(pg_temp.ces_stage(n) ORDER BY n)::TEXT FROM generate_series(1, 7) AS n));

-- ---------------------------------------------------------------------------
-- 2. New cases, with every guard active.
-- ---------------------------------------------------------------------------
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.ces_id(4500 + k), pg_temp.ces_id(1), 'student_case', pg_temp.ces_id(500 + k), 1 FROM generate_series(21, 25) AS k;
INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  target_country, operational_stage, state, current_scope_id, current_scope_version)
  VALUES (pg_temp.ces_id(521), pg_temp.ces_id(1), pg_temp.ces_id(301), 'synthetic:ces:21', 'CES Student 21', 'CN',
    'intake', 'pending', pg_temp.ces_id(4521), 1);
INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  target_country, operational_stage, state, current_scope_id, current_scope_version, pipeline_stage)
  SELECT pg_temp.ces_id(500 + f.k), pg_temp.ces_id(1), pg_temp.ces_id(301), 'synthetic:ces:' || f.k, 'CES Student ' || f.k,
    f.country, 'intake', 'pending', pg_temp.ces_id(4500 + f.k), 1, f.stage
  FROM (VALUES (22, 'Китай', 'shortlist'), (23, 'MY', 'new'), (24, 'CN', 'ready_to_submit'), (25, NULL, 'new'))
    AS f(k, country, stage);
SELECT pg_temp.ces_assert(
  (SELECT array_agg(pg_temp.ces_stage(n) ORDER BY n) FROM generate_series(21, 25) AS n)
    = ARRAY['documents:1', 'documents:1', 'new:1', 'ready_to_submit:1', 'new:1'],
  'a new China case starts at documents: ' || (SELECT array_agg(pg_temp.ces_stage(n) ORDER BY n)::TEXT FROM generate_series(21, 25) AS n));

-- ---------------------------------------------------------------------------
-- 3. The country is set, or written over, later.
-- ---------------------------------------------------------------------------
UPDATE platform.student_cases SET target_country = 'CN' WHERE id = pg_temp.ces_id(525);
SELECT pg_temp.ces_assert(pg_temp.ces_stage(25) = 'documents:2', 'a China country set later moves the case: ' || pg_temp.ces_stage(25));
UPDATE platform.student_cases SET target_country = 'MY' WHERE id = pg_temp.ces_id(525);
SELECT pg_temp.ces_assert(pg_temp.ces_stage(25) = 'documents:2', 'another country keeps the step it has: ' || pg_temp.ces_stage(25));
UPDATE platform.student_cases SET target_country = 'CN' WHERE id = pg_temp.ces_id(505);
SELECT pg_temp.ces_assert(pg_temp.ces_stage(5) = 'visa:1', 'writing China again does not touch a later step: ' || pg_temp.ces_stage(5));
UPDATE platform.student_cases SET pipeline_stage = 'new' WHERE id = pg_temp.ces_id(501);
SELECT pg_temp.ces_assert(pg_temp.ces_stage(1) = 'documents:2', 'a direct write of «Новые» changes nothing: ' || pg_temp.ces_stage(1));
UPDATE platform.student_cases SET pipeline_stage = 'shortlist' WHERE id = pg_temp.ces_id(504);
SELECT pg_temp.ces_assert(pg_temp.ces_stage(4) = 'shortlist:2', 'Malaysia keeps both steps: ' || pg_temp.ces_stage(4));

-- ---------------------------------------------------------------------------
-- 4. The staff move command.
-- ---------------------------------------------------------------------------
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.ces_id(101),
  'claims', jsonb_build_object('sub', pg_temp.ces_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS ces_admin \gset
GRANT EXECUTE ON FUNCTION pg_temp.ces_id(INTEGER) TO authenticated;
SET LOCAL request.jwt.claims TO :'ces_admin';
SET LOCAL ROLE authenticated;
SELECT platform.move_case_pipeline_v2(pg_temp.ces_id(1), pg_temp.ces_id(505), 'shortlist', FALSE, pg_temp.ces_id(3001))
  ->> 'pipeline_stage' AS ces_move_china \gset
SELECT platform.move_case_pipeline_v2(pg_temp.ces_id(1), pg_temp.ces_id(504), 'new', FALSE, pg_temp.ces_id(3002))
  ->> 'pipeline_stage' AS ces_move_malaysia \gset
RESET ROLE;
SELECT pg_temp.ces_assert(ARRAY[:'ces_move_china', :'ces_move_malaysia'] = ARRAY['documents', 'new'],
  'the receipts: China lands in documents, Malaysia in «Новые»: ' || :'ces_move_china' || ',' || :'ces_move_malaysia');
SELECT pg_temp.ces_assert(pg_temp.ces_stage(5) = 'documents:2' AND pg_temp.ces_stage(4) = 'new:3',
  'the rows follow the receipts: ' || pg_temp.ces_stage(5) || ' ' || pg_temp.ces_stage(4));

-- ---------------------------------------------------------------------------
-- 5. The agent dossier (382/386): before the board a China case stands on its board's first step, «Сбор документов».
-- ---------------------------------------------------------------------------
UPDATE platform.student_cases SET operational_stage = 'admissions_handoff'
  WHERE id IN (pg_temp.ces_id(521), pg_temp.ces_id(524));
UPDATE platform.student_cases SET operational_stage = 'admissions_handoff', pipeline_stage = 'documents'
  WHERE id = pg_temp.ces_id(523);
SELECT pg_temp.ces_assert(
  (SELECT array_agg(platform_private.ai_agent_case_dossier_build(pg_temp.ces_id(1), pg_temp.ces_id(500 + n), 0) ->> 'stage_mismatch' ORDER BY n)
     FROM unnest(ARRAY[21, 23, 24]) AS n)
    = ARRAY['false', 'true', 'true'],
  'the dossier: China on documents is consistent; Malaysia on documents and a moved China card are still a mismatch');

-- ---------------------------------------------------------------------------
-- 6. No API role calls the trigger function.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ces_assert(NOT bool_or(has_function_privilege(r, 'platform_private.student_case_china_entry_stage()', 'EXECUTE')),
  'the trigger function is closed to API roles')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r;

\echo CHINA_ENTRY_STAGE_SUITE_PASSED

ROLLBACK;
