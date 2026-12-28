-- 493: «Университеты» — язык обучения в лёгком чтении каталога и фото стран для сотрудников (28.12.2026).
--
-- 1. Язык обучения (фильтр «Язык обучения»). Было: `platform.staff_university_catalog_rows_v1` (364) отдаёт строку вуза без программ, только их число по уровням, поэтому
-- отобрать вузы по языку обучения было нечем.
--
-- Стало: в строке появляется ключ `languages`: сколько программ какого уровня на каком языке, словами карточки
-- (`{"level", "language", "count"}`). Программ без указанного языка в списке нет. Остальное то же: право `catalog.read`,
-- фильтры, порядок, предел 1200 строк и прежние ключи.
--
-- Как: текущее тело функции самопроверяемой заменой (как 377, 419, 489) — кусок должен найтись ровно один раз, иначе миграция
-- падает и ничего не меняет. Права функции и владелец не меняются. Приложение прежней версии лишний ключ не читает, а новая
-- версия без ключа просто не показывает фильтр, поэтому порядок выпуска любой.
--
-- 2. Фото стран («Университеты по странам»). Фото страны лежит в `platform.study_countries` (283) и видно студенту в портале, а
-- сотруднику его отдавала только редакторская `staff_catalog_geography_v1` (`catalog.import.manage`). Новая
-- `platform.staff_catalog_country_photos_v1` только читает: код страны и её фото, право `catalog.read`, как у чтения городов
-- (354). Ответ 354 не меняем: выпущенное приложение разбирает его точно по ключам.

DO $languages$
DECLARE
  target CONSTANT REGPROCEDURE := 'platform.staff_university_catalog_rows_v1(uuid,text,text,text)'::REGPROCEDURE;
  was CONSTANT TEXT := $x$
        FROM (SELECT pr ->> 'level' AS level, count(*) AS n FROM jsonb_array_elements(f.programs) pr GROUP BY 1) x),
$x$;
  becomes CONSTANT TEXT := was || $x$      -- 493: сколько программ какого уровня на каком языке, словами карточки; без языка — нет в списке.
      'languages', (SELECT COALESCE(jsonb_agg(jsonb_build_object('level', x.level, 'language', x.language, 'count', x.n)
          ORDER BY x.level, x.language), '[]'::JSONB)
        FROM (SELECT pr ->> 'level' AS level, pr ->> 'language' AS language, count(*) AS n
          FROM jsonb_array_elements(f.programs) pr WHERE pr ->> 'language' IS NOT NULL GROUP BY 1, 2) x),
$x$;
  body TEXT := pg_get_functiondef(target);
BEGIN
  IF strpos(body, $x$'languages', (SELECT$x$) > 0 THEN
    RAISE EXCEPTION 'university_catalog_languages_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (length(body) - length(replace(body, was, ''))) / length(was) <> 1 THEN
    RAISE EXCEPTION 'university_catalog_languages_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, was, becomes);
END
$languages$;

CREATE FUNCTION platform.staff_catalog_country_photos_v1(p_organization_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
BEGIN
  SELECT a.* INTO actor
  FROM platform.current_actor_authority() AS a
  WHERE a.organization_id = p_organization_id
    AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR platform_private.staff_can_access(
    p_organization_id, actor.membership_id,
    'catalog.read', 'organization', p_organization_id
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Catalogue unavailable' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'organizationId', p_organization_id,
    'countries', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('code', s.country_code, 'photo', s.photo) ORDER BY s.sort_order)
      FROM platform.study_countries s
      WHERE s.photo IS NOT NULL
    ), '[]'::JSONB));
END
$$;

REVOKE ALL ON FUNCTION platform.staff_catalog_country_photos_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.staff_catalog_country_photos_v1(UUID) TO authenticated;

COMMENT ON FUNCTION platform.staff_catalog_country_photos_v1(UUID) IS
  'Migration 493: photos of the study countries for the staff «Университеты по странам» page, read-only, catalog.read.';

NOTIFY pgrst, 'reload schema';
