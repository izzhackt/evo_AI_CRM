\set ON_ERROR_STOP on

-- Acceptance for the closed CSCA subjects (migration *_platform_csca_subject_releases.sql,
-- owner 31.12.2026: physics and chemistry stay hidden from students until he says so).
-- Runs after the whole chain; every row it writes rolls back.
--
-- It publishes a tiny synthetic physics module of its own and proves, as a Student:
--   (i)   closed: the subject list holds mathematics only, the physics lists are empty,
--         a lesson (both reads), a test and their writes by id answer 42501, an error
--         report and the exam date of the subject too;
--   (ii)  opened by one release row: the same calls work end to end;
--   (iii) closed again: the started lesson and test cannot be read or written, and the older
--         module error bank refuses;
--   (iv)  mathematics is never affected, staff are refused, the release table has no grants.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.r_id(n INTEGER) RETURNS UUID
LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('c5ca0513-0000-4000-9000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;

CREATE FUNCTION pg_temp.r_assert(p_condition BOOLEAN, p_message TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'CSCA subject release assertion failed: %', p_message;
  END IF;
END
$$;

CREATE FUNCTION pg_temp.r_error(p_sql TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END
$$;

GRANT EXECUTE ON FUNCTION pg_temp.r_id(INTEGER), pg_temp.r_assert(BOOLEAN, TEXT), pg_temp.r_error(TEXT)
  TO authenticated, anon;

SELECT 'CSCA_SUBJECT_RELEASES_SUITE_START' AS r_suite_marker;

INSERT INTO platform.organizations (id, name) VALUES (pg_temp.r_id(1), 'CSCA subject release fixture');
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT pg_temp.r_id(100 + n), 'csca-release-actor-' || n || '@example.invalid', '{}'::JSONB FROM generate_series(1, 2) n;
INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version)
SELECT pg_temp.r_id(200 + n), pg_temp.r_id(100 + n), 'CSCA release actor ' || n, 'active', 1 FROM generate_series(1, 2) n;
INSERT INTO platform.organization_memberships (
  id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin
)
SELECT pg_temp.r_id(300 + actor.n), pg_temp.r_id(1), pg_temp.r_id(200 + actor.n), 'active',
  actor.role::platform.business_role,
  (SELECT id FROM platform.role_bundle_versions
    WHERE role = actor.role::platform.business_role AND status = 'published'
    ORDER BY version DESC LIMIT 1),
  actor.role = 'admin'
FROM (VALUES (1, 'admin'), (2, 'student')) AS actor(n, role);
INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
VALUES (pg_temp.r_id(11), pg_temp.r_id(1), 'organization', pg_temp.r_id(1), 1);
INSERT INTO platform.membership_scope_assignments (
  organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id
)
SELECT pg_temp.r_id(1), pg_temp.r_id(300 + n), pg_temp.r_id(11), 1, 1, TRUE, 'system',
  'CSCA release fixture scope', pg_temp.r_id(600 + n)
FROM generate_series(1, 2) n;

-- A synthetic physics module: one topic, three items, one lesson check and a diagnostic.
INSERT INTO platform_private.learning_modules (id, module_key, version, track, metadata)
VALUES (pg_temp.r_id(700), 'csca-physics-gatetest', '1.0.0', 'csca-physics', jsonb_build_object(
  'title_ru', 'Физика', 'title_ky', 'Физика', 'level_note_ru', 'Тест', 'level_note_ky', 'Тест',
  'syllabus_edition', '2025', 'syllabus_url', 'https://csca.cn/about/testprep',
  'sections', jsonb_build_array(jsonb_build_object('section', 1, 'title_ru', 'Механика', 'title_ky', 'Механика',
    'title_en', 'Mechanics', 'mock_items_estimate', 48, 'points', jsonb_build_array(jsonb_build_object(
      'point', '1.1', 'label_ru', 'Кинематика', 'label_ky', 'Кинематика', 'label_en', 'Kinematics'))))));
INSERT INTO platform_private.learning_topics (id, module_id, topic_key, order_index, metadata)
VALUES (pg_temp.r_id(701), pg_temp.r_id(700), 'm1-gatetest', 1, jsonb_build_object('title_ru', 'Тема', 'title_ky', 'Тема',
  'title_en', 'Topic', 'section', 1, 'syllabus_point', '1.1', 'syllabus_fit', 'explicit', 'mock_items_estimate', 0,
  'likely_gap', FALSE, 'prerequisites', '[]'::JSONB, 'lessons_planned', 1));
INSERT INTO platform_private.learning_items (id, module_id, item_key, topic_key, syllabus_point, difficulty, pool,
  provenance, body)
SELECT pg_temp.r_id(710 + n), pg_temp.r_id(700), 'csca-physics-gatetest-00' || n, 'm1-gatetest', '1.1', 1, pool,
  CASE WHEN n = 1 THEN 'adapted_cc_by' ELSE 'evo_authored' END,
  jsonb_build_object('stem_en', 'Stem ' || n, 'answer_index', 0, 'skill', 'gate', 'est_seconds', 60,
    'options', (SELECT jsonb_agg(jsonb_build_object('id', o, 'label', 'Option ' || o,
      'explain_ru', CASE WHEN o = 'a' THEN 'Верно: тест.' ELSE 'Неверно: тест.' END,
      'explain_ky', CASE WHEN o = 'a' THEN 'Туура: тест.' ELSE 'Туура эмес: тест.' END)
      ORDER BY o) FROM unnest(ARRAY['a', 'b', 'c', 'd']) o),
    'solution_ru', jsonb_build_array('Тест'), 'solution_ky', jsonb_build_array('Тест'),
    'terms', jsonb_build_array(jsonb_build_object('en', 'test', 'ru', 'тест', 'ky', 'тест')))
FROM (VALUES (1, 'lesson'), (2, 'practice'), (3, 'diagnostic')) AS item(n, pool);
INSERT INTO platform_private.learning_lessons (id, module_id, lesson_key, order_index, metadata, theory)
VALUES (pg_temp.r_id(720), pg_temp.r_id(700), 'csca-physics-m1-gatetest-l1', 1, jsonb_build_object(
  'title_ru', 'Урок', 'title_ky', 'Сабак', 'title_en', 'Lesson', 'goal_ru', 'Тест', 'goal_ky', 'Тест',
  'topic_key', 'm1-gatetest', 'kind', 'lesson', 'est_minutes', 5, 'syllabus_point', '1.1'),
  jsonb_build_array(jsonb_build_object('kind', 'idea', 'ru', 'Тест', 'ky', 'Тест')));
INSERT INTO platform_private.learning_exercises (id, lesson_id, exercise_key, order_index, exercise_type, body)
VALUES (pg_temp.r_id(721), pg_temp.r_id(720), 'csca-physics-gatetest-001', 1, 'item',
  '{"item_key": "csca-physics-gatetest-001"}');
INSERT INTO platform_private.learning_test_forms (id, module_id, form_key, kind, metadata, duration_seconds,
  allow_early_finish, item_keys)
VALUES (pg_temp.r_id(730), pg_temp.r_id(700), 'csca-physics-gatetest-diagnostic-1', 'diagnostic',
  '{"title_ru": "Диагностика", "title_ky": "Диагностика", "intro_ru": "1 задание", "intro_ky": "1 тапшырма"}',
  60, TRUE, '["csca-physics-gatetest-003"]');

SELECT
  (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.r_id(101),
    'claims', jsonb_build_object('sub', pg_temp.r_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS r_admin,
  (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.r_id(102),
    'claims', jsonb_build_object('sub', pg_temp.r_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS r_student
\gset

SELECT pg_temp.r_assert(
  NOT has_table_privilege('authenticated', 'platform_private.learning_track_releases', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'platform_private.learning_track_releases', 'INSERT')
    AND NOT has_table_privilege('anon', 'platform_private.learning_track_releases', 'SELECT')
    AND NOT has_function_privilege('anon', 'platform.learning_csca_tracks_v1()', 'EXECUTE'),
  'the release table has no client grants and anon cannot list subjects');

-- ===========================================================================
-- (i) Closed.
-- ===========================================================================
SET request.jwt.claims TO :'r_student';
SET ROLE authenticated;
SELECT pg_temp.r_assert(
  platform.learning_csca_tracks_v1() = '{"tracks": ["csca-math"]}'::JSONB,
  'a Student sees mathematics only');
SELECT pg_temp.r_assert(
  platform.learning_modules_v2('csca-physics') -> 'modules' = '[]'::JSONB,
  'closed physics has no modules');
SELECT platform.learning_track_home_v1('csca-physics')::TEXT AS r_home \gset
SELECT pg_temp.r_assert(
  :'r_home'::JSONB -> 'modules' = '[]'::JSONB AND :'r_home'::JSONB -> 'topics' = '[]'::JSONB
    AND :'r_home'::JSONB -> 'lessons' = '[]'::JSONB AND :'r_home'::JSONB -> 'tests' = '[]'::JSONB,
  'the closed physics home is empty');
SELECT pg_temp.r_assert(
  pg_temp.r_error(format('SELECT platform.learning_lesson_v2(%L)', pg_temp.r_id(720))) = '42501'
    AND pg_temp.r_error(format('SELECT platform.learning_lesson_v1(%L)', pg_temp.r_id(720))) = '42501'
    AND pg_temp.r_error(format('SELECT platform.set_learning_target_session_v1(%L, %L)', 'csca-physics', '2027-01')) = '42501'
    AND pg_temp.r_error(format('SELECT platform.start_learning_lesson_v1(%L, %L)', pg_temp.r_id(720), pg_temp.r_id(901))) = '42501'
    AND pg_temp.r_error(format('SELECT platform.start_learning_test_v1(%L, %L)', pg_temp.r_id(730), pg_temp.r_id(902))) = '42501'
    AND pg_temp.r_error(format('SELECT platform.report_learning_item_v1(%L, %L, %L, %L)',
      'csca-physics', 'csca-physics-gatetest-001', 'тест', pg_temp.r_id(903))) = '42501',
  'a closed lesson, its start, its test and an error report answer 42501 by id');
SELECT pg_temp.r_assert(
  platform.learning_track_home_v1('csca-math') -> 'modules' <> '[]'::JSONB,
  'mathematics stays open');
RESET ROLE;

-- ===========================================================================
-- (ii) Opened by one release row.
-- ===========================================================================
INSERT INTO platform_private.learning_track_releases (track, note) VALUES ('csca-physics', 'Test: opened.');
SET request.jwt.claims TO :'r_student';
SET ROLE authenticated;
SELECT pg_temp.r_assert(
  platform.learning_csca_tracks_v1() -> 'tracks' @> '["csca-math", "csca-physics"]'::JSONB
    AND NOT platform.learning_csca_tracks_v1() -> 'tracks' ? 'csca-chemistry',
  'physics appears, chemistry stays hidden');
SELECT pg_temp.r_assert(
  pg_temp.r_error(format('SELECT platform.learning_lesson_v1(%L)', pg_temp.r_id(720))) = 'ok',
  'the older lesson read works for the opened subject');
SELECT platform.learning_lesson_v2(pg_temp.r_id(720))::TEXT AS r_lesson \gset
SELECT pg_temp.r_assert(
  :'r_lesson'::JSONB #>> '{module,track}' = 'csca-physics'
    AND :'r_lesson'::JSONB #> '{lesson,exercises}' IS NOT NULL
    AND :'r_lesson' NOT LIKE '%answer_index%' AND :'r_lesson' NOT LIKE '%Верно:%',
  'the opened lesson is read without keys');
SELECT platform.start_learning_lesson_v1(pg_temp.r_id(720), pg_temp.r_id(911)) ->> 'attemptId' AS r_attempt \gset
SELECT pg_temp.r_assert(
  platform.save_learning_answer_v1(:'r_attempt', 1, pg_temp.r_id(721), '{"selected": "b"}', pg_temp.r_id(912))
    ->> 'correct' = 'false',
  'an answer is graded');
SELECT platform.start_learning_test_v1(pg_temp.r_id(730), pg_temp.r_id(913)) ->> 'attemptId' AS r_test \gset
SELECT pg_temp.r_assert(
  platform.learning_test_attempt_v1(:'r_test') ->> 'status' = 'draft', 'the diagnostic starts');
SELECT pg_temp.r_assert(
  jsonb_array_length(platform.learning_review_v2('csca-physics') -> 'items') = 0
    AND platform.learning_review_v2('csca-physics') ->> 'activeCount' = '1',
  'the wrong answer is banked (due tomorrow)');
SELECT pg_temp.r_assert(
  platform.complete_learning_lesson_v1(:'r_attempt', 2, pg_temp.r_id(914)) ->> 'status' = 'completed',
  'the lesson completes');
SELECT pg_temp.r_assert(
  jsonb_array_length(platform.learning_review_v1(pg_temp.r_id(700)) -> 'items') = 1
    AND platform.learning_review_check_v1(pg_temp.r_id(721), '{"selected": "b"}') ->> 'correct' = 'false',
  'the older module error bank serves the opened subject');
RESET ROLE;

-- ===========================================================================
-- (iii) Closed again.
-- ===========================================================================
DELETE FROM platform_private.learning_track_releases WHERE track = 'csca-physics';
SET request.jwt.claims TO :'r_student';
SET ROLE authenticated;
SELECT pg_temp.r_assert(
  platform.learning_csca_tracks_v1() = '{"tracks": ["csca-math"]}'::JSONB
    AND pg_temp.r_error(format('SELECT platform.learning_lesson_v2(%L)', pg_temp.r_id(720))) = '42501'
    AND pg_temp.r_error(format('SELECT platform.learning_lesson_v1(%L)', pg_temp.r_id(720))) = '42501'
    AND pg_temp.r_error(format('SELECT platform.complete_learning_lesson_v1(%L, 2, %L)', :'r_attempt', pg_temp.r_id(921))) = '42501'
    AND pg_temp.r_error(format('SELECT platform.learning_test_attempt_v1(%L)', :'r_test')) = '42501'
    AND pg_temp.r_error(format('SELECT platform.save_learning_test_v1(%L, 1, %L, %L, %L, %L)',
      :'r_test', '{}', '[]', '{}', pg_temp.r_id(922))) = '42501',
  'after closing, the started lesson and test can be neither read nor written');
SELECT pg_temp.r_assert(
  pg_temp.r_error(format('SELECT platform.learning_review_v1(%L)', pg_temp.r_id(700))) = '42501'
    AND pg_temp.r_error(format('SELECT platform.learning_review_check_v1(%L, %L)', pg_temp.r_id(721), '{"selected": "b"}')) = '42501',
  'after closing, the older module error bank answers 42501 too');
RESET ROLE;

-- ===========================================================================
-- (iv) Staff are refused as before.
-- ===========================================================================
SET request.jwt.claims TO :'r_admin';
SET ROLE authenticated;
SELECT pg_temp.r_assert(
  pg_temp.r_error('SELECT platform.learning_csca_tracks_v1()') = '42501',
  'the subject list is for Students only');
RESET ROLE;

ROLLBACK;

SELECT 'CSCA_SUBJECT_RELEASES_SUITE_PASSED' AS r_suite_marker;
