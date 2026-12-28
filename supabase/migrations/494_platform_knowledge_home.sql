-- 494: главная «Базы знаний» папками: сколько материалов в каждой папке и что меняли последним (вид выбран 28.12.2026).
--
-- Было. `platform.kb_query_v1` (201) отдаёт содержимое одной папки, поиск и состояния. Чтобы показать число у папки, браузеру
-- пришлось бы прочитать всю базу, а последних изменений функция не отдаёт совсем.
--
-- Стало. `platform.kb_home_v1(organization)` - одно чтение для папок:
--  1) `areas` - у каждого раздела: сколько в нём материалов, сколько «Неразобранного» и сколько «На уточнении». Условия те же, что у
--     режимов `inbox` и `review` функции `kb_query_v1`: число у ссылки равно длине списка, который она открывает;
--  2) `folders` - сколько материалов в папке вместе с вложенными папками. Пустой папки в ответе нет;
--  3) `recent` - шесть последних изменённых материалов. Раздел «Секреты и доступы» сюда не попадает: названия доступов видны,
--     только когда человек сам открыл раздел. Текста страниц и исходников в ответе нет, как и в списке `kb_query_v1`.
-- Материал - любая запись, кроме папки. Корзина и архив не считаются.
--
-- Читает только администратор: та же проверка `kb_require_admin`, что у остальных функций базы. Данные не меняются.
-- Повторное применение - a494_already_applied.

BEGIN;

DO $a494_guard$
BEGIN
  IF to_regprocedure('platform.kb_home_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a494_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.kb_nodes') IS NULL OR to_regprocedure('platform_private.kb_require_admin(uuid)') IS NULL THEN
    RAISE EXCEPTION 'a494_missing: the knowledge library of migration 201' USING ERRCODE = '55000';
  END IF;
END
$a494_guard$;

CREATE FUNCTION platform.kb_home_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.kb_require_admin(p_organization_id);
  RETURN (
    WITH RECURSIVE live AS MATERIALIZED (
      SELECT k.id, k.area, k.parent_id, k.kind,
        (k.parent_id IS NULL AND k.kind <> 'folder') OR k.source ->> 'classification' IN ('unapproved_candidate', 'unmatched_client_material') AS unsorted,
        k.review_question <> '' AS asked
      FROM platform_private.kb_nodes k
      WHERE k.organization_id = p_organization_id AND k.deleted_at IS NULL AND k.archived_at IS NULL
    ),
    -- Материал считается в своей папке и во всех папках над ней. UNION, а не UNION ALL: чтение кончится, даже если папки замкнутся.
    inside AS (
      SELECT m.parent_id AS folder_id, m.id FROM live m WHERE m.kind <> 'folder' AND m.parent_id IS NOT NULL
      UNION
      SELECT f.parent_id, i.id FROM inside i JOIN live f ON f.id = i.folder_id WHERE f.parent_id IS NOT NULL
    )
    SELECT jsonb_build_object(
      'areas', (SELECT coalesce(jsonb_object_agg(a.area, jsonb_build_object('materials', a.materials, 'inbox', a.inbox, 'review', a.review)), '{}'::JSONB)
        FROM (SELECT l.area, count(*) FILTER (WHERE l.kind <> 'folder') AS materials, count(*) FILTER (WHERE l.unsorted) AS inbox,
            count(*) FILTER (WHERE l.asked) AS review
          FROM live l GROUP BY l.area) a),
      'folders', (SELECT coalesce(jsonb_object_agg(c.folder_id, c.materials), '{}'::JSONB)
        FROM (SELECT i.folder_id, count(*) AS materials FROM inside i GROUP BY i.folder_id) c),
      'recent', (SELECT coalesce(jsonb_agg(to_jsonb(r) - 'body' - 'source' ORDER BY r.updated_at DESC, r.id), '[]'::JSONB)
        FROM (SELECT k.* FROM platform_private.kb_nodes k
          WHERE k.organization_id = p_organization_id AND k.deleted_at IS NULL AND k.archived_at IS NULL AND k.kind <> 'folder' AND k.area <> 'secrets'
          ORDER BY k.updated_at DESC, k.id LIMIT 6) r)
    )
  );
END
$$;

COMMENT ON FUNCTION platform.kb_home_v1(UUID) IS
  'Main screen of the knowledge library: materials per area and per folder (nested ones included) and the six materials changed last, secrets excluded. Administrators only.';

REVOKE ALL ON FUNCTION platform.kb_home_v1(UUID) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION platform.kb_home_v1(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
