-- 395: наборы уходят из каталога вузов (решение владельца 04.12.2026; план — docs/PLAN_CHANGES.md, запись «2026-12-04 ·
-- Выбор «вуз + программа» без набора», срез 3). Выбор уже не связан с наборами (392); здесь закрывается запись наборов.
--
-- Что делает:
--   1. `platform_private.university_content_without_intakes(jsonb)`: у каждой программы карточки `intakes` — пустой массив.
--      Ключ `intakes` остаётся: строгий разборщик уже выпущенного приложения требует его у каждой программы.
--   2. Строгая запись: постановка черновика (`platform_private.stage_university_catalog_publication`) и публикация черновика
--      (`platform.review_university_catalog_publication`, решение `publish`) отказывают карточке с наборами тем же
--      'Invalid reviewed catalogue content' (22023), что и прежняя проверка; технические черновики «номеров наборов»
--      (review_kind `intake_ids`) больше не ставятся. Отклонить старый черновик по-прежнему можно.
--   3. Команда «Номера наборов» `platform.stage_university_intake_identity_publication` удалена: интерфейса больше нет (срез 2),
--      ссылок в коде нет.
--
-- Почему не в валидаторе карточки `platform_private.valid_university_content`: он стоит в CHECK таблицы публикаций.
-- Прежние опубликованные версии неизменяемы и содержат наборы; ужесточённый CHECK сделал бы их «неверными» строками,
-- и восстановление дампа (CHECK проверяется при загрузке данных) упало бы. Поэтому история не трогается, а запрет стоит на
-- записи. Новые версии без наборов публикует скрипт `scripts/catalog/strip-catalog-intakes-sql.mjs` теми же командами
-- от имени системного Admin (отдельный шаг владельца/ведущей сессии, сухой прогон по умолчанию).
--
-- Не меняется: чтения карточек (старые версии читаются как есть, у новых `intakes: []`), старые команды выбора набора 214
-- (выпущенное приложение их ещё вызывает; без наборов они отказывают), права. Повторный запуск: a395_already_applied (55000).
BEGIN;

DO $a395_guard$
BEGIN
  IF to_regprocedure('platform_private.university_content_without_intakes(jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'a395_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a395_guard$;

CREATE FUNCTION platform_private.university_content_without_intakes(p_content JSONB)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_typeof(p_content->'programs') = 'array' AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_content->'programs') program(value)
    WHERE jsonb_typeof(program.value->'intakes') IS DISTINCT FROM 'array'
      OR jsonb_array_length(program.value->'intakes') > 0)
$$;
REVOKE ALL ON FUNCTION platform_private.university_content_without_intakes(JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

DO $a395_write$
DECLARE definition TEXT; old_fragment TEXT; new_fragment TEXT;
BEGIN
  SELECT pg_get_functiondef(
    'platform_private.stage_university_catalog_publication(uuid,uuid,bigint,jsonb,text,uuid,text)'::REGPROCEDURE)
    INTO definition;
  old_fragment := $old$IF p_review_kind IS NULL OR p_review_kind NOT IN ('content','intake_ids')$old$;
  new_fragment := $new$IF p_review_kind IS NULL OR p_review_kind <> 'content'$new$;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a395_stage_anchor_drift' USING ERRCODE = '55000';
  END IF;
  definition := replace(definition, old_fragment, new_fragment);
  old_fragment := $old$OR NOT COALESCE(platform_private.valid_university_content(p_content),FALSE) THEN$old$;
  new_fragment := $new$OR NOT COALESCE(platform_private.valid_university_content(p_content),FALSE)
  OR NOT COALESCE(platform_private.university_content_without_intakes(p_content),FALSE) THEN$new$;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a395_stage_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, old_fragment, new_fragment);

  SELECT pg_get_functiondef('platform.review_university_catalog_publication(uuid,uuid,text,uuid)'::REGPROCEDURE)
    INTO definition;
  old_fragment := $old$IF NOT COALESCE(platform_private.valid_university_content(d.content),FALSE) THEN RAISE EXCEPTION 'Invalid reviewed catalogue content' USING ERRCODE='22023'; END IF;$old$;
  new_fragment := $new$IF NOT COALESCE(platform_private.valid_university_content(d.content),FALSE)
    OR NOT COALESCE(platform_private.university_content_without_intakes(d.content),FALSE)
  THEN RAISE EXCEPTION 'Invalid reviewed catalogue content' USING ERRCODE='22023'; END IF;$new$;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a395_review_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, old_fragment, new_fragment);
END
$a395_write$;

DROP FUNCTION platform.stage_university_intake_identity_publication(UUID,UUID,BIGINT,JSONB,TEXT,UUID);

NOTIFY pgrst, 'reload schema';
COMMIT;
