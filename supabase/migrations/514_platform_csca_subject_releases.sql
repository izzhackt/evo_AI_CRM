-- «Подготовка к CSCA»: новые предметы выходят закрытыми (владелец 31.12.2026: физика и химия не
-- показываются студентам, пока он не скажет). Предмет открыт студентам, только когда в
-- platform_private.learning_track_releases есть его строка; сейчас открыта одна математика.
--
-- Открыть предмет по слову владельца: новая миграция с одной строкой, например
--   INSERT INTO platform_private.learning_track_releases (track, note)
--   VALUES ('csca-physics', 'Открыта по слову владельца <дата>.');
--   NOTIFY pgrst, 'reload schema';
--
-- Закрытый предмет не виден нигде: списки модулей, тем, форм и повторения для него пусты
-- (learning_track_modules / learning_track_item), а урок (обе версии чтения), тест, их записи по id,
-- прежний банк ошибок модуля (learning_review_v1 и его проверка) и выбор даты экзамена для него отвечают 42501 (id задаются из открытых ключей контента, их можно
-- вычислить). Если открытый предмет снова закрыть, прежние результаты ученика остаются в его счётчиках,
-- а уроки и тесты не читаются и не пишутся.
-- Задания, переделанные из учебников с CC BY 4.0, получают provenance adapted_cc_by.
BEGIN;

DO $csca_releases_anchors$
BEGIN
  IF to_regprocedure('platform_private.learning_track_modules(text)') IS NULL
    OR to_regprocedure('platform_private.learning_track_item(text,text)') IS NULL
    OR to_regprocedure('platform_private.learning_lesson_track(uuid)') IS NULL
    OR to_regprocedure('platform.learning_lesson_v2(uuid)') IS NULL
    OR to_regprocedure('platform.learning_lesson_v1(uuid)') IS NULL
    OR to_regprocedure('platform.set_learning_target_session_v1(text,text)') IS NULL
    OR to_regprocedure('platform_private.write_learning_lesson(text,uuid,uuid,bigint,uuid,jsonb,uuid)') IS NULL
    OR to_regprocedure('platform_private.write_learning_test(text,uuid,uuid,bigint,jsonb,jsonb,jsonb,uuid)') IS NULL
    OR to_regprocedure('platform.learning_test_attempt_v1(uuid)') IS NULL
    OR to_regprocedure('platform.learning_review_v1(uuid)') IS NULL
    OR to_regprocedure('platform.learning_review_check_v1(uuid,jsonb)') IS NULL
    OR to_regclass('platform_private.learning_track_releases') IS NOT NULL
  THEN
    RAISE EXCEPTION 'csca_releases_anchor_drift';
  END IF;
END
$csca_releases_anchors$;

CREATE FUNCTION pg_temp.csca_releases_replace(p_signature TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'csca_releases_replace_drift: % found %', p_signature, matches;
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

CREATE TABLE platform_private.learning_track_releases (
  track TEXT PRIMARY KEY CHECK (track IN ('csca-math', 'csca-physics', 'csca-chemistry')),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  note TEXT NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 500)
);
ALTER TABLE platform_private.learning_track_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.learning_track_releases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.learning_track_releases FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO platform_private.learning_track_releases (track, note)
VALUES ('csca-math', 'Математика открыта с выпуска миграции 286.');

-- Треки «Английского» не закрываются; закрытыми бывают только предметы CSCA без строки выше.
CREATE FUNCTION platform_private.learning_track_open(p_track TEXT)
RETURNS BOOLEAN LANGUAGE SQL STABLE SET search_path = '' AS $$
  SELECT COALESCE(p_track NOT LIKE 'csca-%' OR EXISTS (
    SELECT 1 FROM platform_private.learning_track_releases release WHERE release.track = p_track), FALSE)
$$;
REVOKE ALL ON FUNCTION platform_private.learning_track_open(TEXT) FROM PUBLIC, anon, authenticated, service_role;

-- Текущие модули трека: последний выпуск каждого module_key, только у открытого трека.
CREATE OR REPLACE FUNCTION platform_private.learning_track_modules(p_track TEXT)
RETURNS SETOF platform_private.learning_modules LANGUAGE SQL STABLE SET search_path = '' AS $$
  SELECT DISTINCT ON (module.module_key) module.*
  FROM platform_private.learning_modules module
  WHERE module.track = p_track AND platform_private.learning_track_open(p_track)
  ORDER BY module.module_key, module.published_at DESC, module.id DESC
$$;

-- Задание по ключу в треке: самый новый выпуск, где оно есть; только у открытого трека.
CREATE OR REPLACE FUNCTION platform_private.learning_track_item(p_track TEXT, p_item_key TEXT)
RETURNS platform_private.learning_items LANGUAGE SQL STABLE SET search_path = '' AS $$
  SELECT item.* FROM platform_private.learning_items item
  JOIN platform_private.learning_modules module ON module.id = item.module_id
  WHERE module.track = p_track AND item.item_key = p_item_key AND platform_private.learning_track_open(p_track)
  ORDER BY module.published_at DESC, module.id DESC
  LIMIT 1
$$;

-- Урок по id.
SELECT pg_temp.csca_releases_replace('platform.learning_lesson_v2(uuid)',
$old$  SELECT * INTO module FROM platform_private.learning_modules WHERE id = lesson.module_id;
$old$,
$new$  SELECT * INTO module FROM platform_private.learning_modules WHERE id = lesson.module_id;
  -- Урок закрытого предмета студенту недоступен, как и несуществующий.
  IF NOT platform_private.learning_track_open(module.track) THEN
    RAISE EXCEPTION 'Learning is unavailable' USING ERRCODE = '42501';
  END IF;
$new$);

-- Прежнее чтение урока (198, «Английский») тоже отдаёт урок по id.
SELECT pg_temp.csca_releases_replace('platform.learning_lesson_v1(uuid)',
$old$  SELECT * INTO module FROM platform_private.learning_modules WHERE id = lesson.module_id;
$old$,
$new$  SELECT * INTO module FROM platform_private.learning_modules WHERE id = lesson.module_id;
  -- Урок закрытого предмета студенту недоступен, как и несуществующий.
  IF NOT platform_private.learning_track_open(module.track) THEN
    RAISE EXCEPTION 'Learning is unavailable' USING ERRCODE = '42501';
  END IF;
$new$);

-- Прежний банк ошибок модуля (198) отдаёт упражнения и разбор по id: у закрытого предмета тоже отказ.
SELECT pg_temp.csca_releases_replace('platform.learning_review_v1(uuid)',
$old$  IF NOT EXISTS (SELECT 1 FROM platform_private.learning_modules WHERE id = p_module_id) THEN$old$,
$new$  IF NOT EXISTS (SELECT 1 FROM platform_private.learning_modules WHERE id = p_module_id
      AND platform_private.learning_track_open(track)) THEN$new$);

SELECT pg_temp.csca_releases_replace('platform.learning_review_check_v1(uuid,jsonb)',
$old$  grade := platform_private.grade_learning_answer(exercise, p_answer);$old$,
$new$  -- Упражнение закрытого предмета не проверяется и не разбирается.
  IF NOT platform_private.learning_track_open((SELECT module.track FROM platform_private.learning_lessons own_lesson
    JOIN platform_private.learning_modules module ON module.id = own_lesson.module_id
    WHERE own_lesson.id = exercise.lesson_id))
  THEN
    RAISE EXCEPTION 'Learning is unavailable' USING ERRCODE = '42501';
  END IF;
  grade := platform_private.grade_learning_answer(exercise, p_answer);$new$);

-- Выбранная дата экзамена хранится по предмету: у закрытого не записывается.
SELECT pg_temp.csca_releases_replace('platform.set_learning_target_session_v1(text,text)',
$old$  PERFORM platform_private.require_csca_track(p_track);
$old$,
$new$  PERFORM platform_private.require_csca_track(p_track);
  -- Закрытый предмет студенту недоступен.
  IF NOT platform_private.learning_track_open(p_track) THEN
    RAISE EXCEPTION 'Learning is unavailable' USING ERRCODE = '42501';
  END IF;
$new$);

-- Запись урока: старт, ответ, завершение.
SELECT pg_temp.csca_releases_replace('platform_private.write_learning_lesson(text,uuid,uuid,bigint,uuid,jsonb,uuid)',
$old$  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'learning:' || actor.membership_id::TEXT$old$,
$new$  -- Все операции с уроком закрытого предмета отклоняются.
  IF NOT platform_private.learning_track_open(platform_private.learning_lesson_track(COALESCE(p_lesson_id,
    (SELECT own.lesson_id FROM platform.learning_lesson_attempts own WHERE own.id = p_attempt_id
      AND own.organization_id = actor.organization_id AND own.student_membership_id = actor.membership_id))))
  THEN
    RAISE EXCEPTION 'Learning is unavailable' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'learning:' || actor.membership_id::TEXT$new$);

-- Запись теста: старт, сохранение, завершение.
SELECT pg_temp.csca_releases_replace('platform_private.write_learning_test(text,uuid,uuid,bigint,jsonb,jsonb,jsonb,uuid)',
$old$  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'learning-test:' || actor.membership_id::TEXT$old$,
$new$  -- Все операции с тестом закрытого предмета отклоняются.
  IF NOT platform_private.learning_track_open((SELECT module.track FROM platform_private.learning_test_forms own_form
    JOIN platform_private.learning_modules module ON module.id = own_form.module_id
    WHERE own_form.id = COALESCE(p_form_id, (SELECT own.form_id FROM platform.learning_test_attempts own
      WHERE own.id = p_attempt_id AND own.organization_id = actor.organization_id
        AND own.student_membership_id = actor.membership_id))))
  THEN
    RAISE EXCEPTION 'Learning is unavailable' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'learning-test:' || actor.membership_id::TEXT$new$);

-- Чтение попытки теста по id.
SELECT pg_temp.csca_releases_replace('platform.learning_test_attempt_v1(uuid)',
$old$  PERFORM platform_private.learning_tests_settle(actor.organization_id, actor.membership_id);
$old$,
$new$  -- Попытка закрытого предмета не читается.
  IF NOT platform_private.learning_track_open((SELECT module.track FROM platform.learning_test_attempts own
    JOIN platform_private.learning_test_forms own_form ON own_form.id = own.form_id
    JOIN platform_private.learning_modules module ON module.id = own_form.module_id
    WHERE own.id = p_attempt_id))
  THEN
    RAISE EXCEPTION 'Learning is unavailable' USING ERRCODE = '42501';
  END IF;
  PERFORM platform_private.learning_tests_settle(actor.organization_id, actor.membership_id);
$new$);

-- Предметы, которые есть у студента: открытые и с опубликованным модулем (веб и приложение).
CREATE FUNCTION platform.learning_csca_tracks_v1()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.require_learning_actor_read();
  RETURN jsonb_build_object('tracks', COALESCE((
    SELECT jsonb_agg(subject.track ORDER BY subject.position)
    FROM (VALUES ('csca-math', 1), ('csca-physics', 2), ('csca-chemistry', 3)) AS subject(track, position)
    WHERE EXISTS (SELECT 1 FROM platform_private.learning_track_modules(subject.track))), '[]'::JSONB));
END $$;
REVOKE ALL ON FUNCTION platform.learning_csca_tracks_v1() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION platform.learning_csca_tracks_v1() TO authenticated;

-- Задания по учебникам с открытой лицензией (CC BY 4.0) отмечаются отдельно от своих.
ALTER TABLE platform_private.learning_items DROP CONSTRAINT learning_items_provenance_check;
ALTER TABLE platform_private.learning_items ADD CONSTRAINT learning_items_provenance_check
  CHECK (provenance IN ('evo_authored', 'adapted_cc_by'));

DO $csca_releases_applied$
DECLARE routine REGPROCEDURE;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'platform.learning_csca_tracks_v1()'::REGPROCEDURE,
    'platform.learning_lesson_v2(uuid)'::REGPROCEDURE,
    'platform.learning_lesson_v1(uuid)'::REGPROCEDURE,
    'platform.set_learning_target_session_v1(text,text)'::REGPROCEDURE,
    'platform.learning_test_attempt_v1(uuid)'::REGPROCEDURE,
    'platform.learning_review_v1(uuid)'::REGPROCEDURE,
    'platform.learning_review_check_v1(uuid,jsonb)'::REGPROCEDURE,
    'platform_private.write_learning_lesson(text,uuid,uuid,bigint,uuid,jsonb,uuid)'::REGPROCEDURE,
    'platform_private.write_learning_test(text,uuid,uuid,bigint,jsonb,jsonb,jsonb,uuid)'::REGPROCEDURE
  ] LOOP
    IF NOT (SELECT prosecdef AND proconfig @> ARRAY['search_path=""']
        AND prosrc LIKE '%learning_track_%' FROM pg_catalog.pg_proc WHERE oid = routine)
      OR has_function_privilege('anon', routine, 'EXECUTE')
      OR has_function_privilege('service_role', routine, 'EXECUTE')
    THEN
      RAISE EXCEPTION 'csca_releases_routine_hygiene: %', routine;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated', 'platform.learning_csca_tracks_v1()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'platform_private.learning_track_open(text)', 'EXECUTE')
    OR NOT platform_private.learning_track_open('csca-math')
    OR platform_private.learning_track_open('csca-physics')
    OR platform_private.learning_track_open('csca-chemistry')
    OR NOT platform_private.learning_track_open('english')
  THEN
    RAISE EXCEPTION 'csca_releases_drift';
  END IF;
END
$csca_releases_applied$;

NOTIFY pgrst, 'reload schema';
COMMIT;
