-- 404: «Видео в шагах пути» - автор ролика (решение владельца 07.12.2026).
--
-- Зачем. Ролики Alipay и eSIM для пути Китая снял Кирилл Скидан (@s_kid_an в Instagram); владелец просит указать автора.
-- Автор принадлежит загруженному ролику, а не тексту пути, поэтому он хранится в строке `platform.timeline_videos` рядом с
-- названиями и показывается на странице плеера `/videos/<ключ>` строкой «Видео: <автор>».
--
-- Что делает (только добавляет, ничего не удаляет):
--   1. необязательный столбец `credit` (1-120 знаков без управляющих и без пробелов по краям; NULL - автора нет);
--   2. `platform_private.timeline_video_public_json` отдаёт `credit`: его получают список сотрудника
--      (`staff_timeline_videos_v1`) и опубликованные ролики (`portal_timeline_videos_v1`, путь и страница плеера). Новый
--      ключ в ответе выпущенным вебу и приложению не мешает: их разбор лишние ключи пропускает;
--   3. `platform.record_timeline_video_v2` - та же запись, что `record_timeline_video_v1` (право, повтор по id запроса, журнал
--      решает v1 внутри той же транзакции), плюс `p_credit`: пусто - автора нет. На повторе (`replayed`) автор не трогается:
--      повтор возвращает прежний итог. v1 остаётся для образа, который ещё работает во время выката, и автора не меняет.
--
-- Права как у v1: EXECUTE только у authenticated, база пускает только системного администратора организации (42501).
-- Безопасно для production: новый столбец с NULL у всех строк (без перезаписи таблицы), новая функция и замена помощника с
-- той же подписью. Применение в production - отдельный gate владельца. Повторный запуск: a404_already_applied (55000).
BEGIN;

DO $a404_anchor$
BEGIN
  IF to_regclass('platform.timeline_videos') IS NULL
    OR to_regprocedure('platform.record_timeline_video_v1(uuid,text,text,text,text,text,bigint,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.timeline_video_public_json(platform.timeline_videos)') IS NULL THEN
    RAISE EXCEPTION 'a404_anchor_drift: migration 390 objects are missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'platform' AND table_name = 'timeline_videos' AND column_name = 'credit')
    OR to_regprocedure('platform.record_timeline_video_v2(uuid,text,text,text,text,text,text,bigint,text,text,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a404_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a404_anchor$;

-- ---------------------------------------------------------------------------
-- 1. Столбец.
-- ---------------------------------------------------------------------------
ALTER TABLE platform.timeline_videos ADD COLUMN credit TEXT
  CONSTRAINT timeline_videos_credit_check CHECK (credit IS NULL OR (char_length(credit) BETWEEN 1 AND 120
    AND credit = btrim(credit) AND credit !~ '[[:cntrl:]]'));
COMMENT ON COLUMN platform.timeline_videos.credit IS
  'Автор ролика (404), страница плеера показывает «Видео: <автор>». NULL - автора нет.';

-- ---------------------------------------------------------------------------
-- 2. Строка для ответа: + credit.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.timeline_video_public_json(v platform.timeline_videos)
RETURNS JSONB LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('video_key', v.video_key, 'title_ru', v.title_ru, 'title_ky', v.title_ky,
    'source_kind', v.source_kind, 'object_path', v.object_path, 'external_url', v.external_url, 'youtube_id', v.youtube_id,
    'credit', v.credit)
$$;

-- ---------------------------------------------------------------------------
-- 3. Запись с автором.
-- ---------------------------------------------------------------------------
-- p_credit: NULL или пусто - автора нет; иначе 1-120 знаков без управляющих (пробелы по краям срезаются).
CREATE FUNCTION platform.record_timeline_video_v2(
  p_organization_id UUID, p_video_key TEXT, p_title_ru TEXT, p_title_ky TEXT, p_credit TEXT, p_source_kind TEXT,
  p_object_path TEXT, p_byte_size BIGINT, p_external_url TEXT, p_youtube_id TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c TEXT := NULLIF(btrim(COALESCE(p_credit, '')), '');
  result JSONB;
BEGIN
  IF c IS NOT NULL AND (char_length(c) > 120 OR c ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'timeline_video_invalid' USING ERRCODE = '22023';
  END IF;
  -- Право, проверка полей, повтор по id запроса, блокировка ключа и журнал - в v1, в этой же транзакции.
  result := platform.record_timeline_video_v1(p_organization_id, p_video_key, p_title_ru, p_title_ky, p_source_kind,
    p_object_path, p_byte_size, p_external_url, p_youtube_id, p_request_id);
  IF (result ->> 'replayed') IS DISTINCT FROM 'true' THEN
    UPDATE platform.timeline_videos v SET credit = c
    WHERE v.organization_id = p_organization_id AND v.video_key = p_video_key;
  END IF;
  RETURN result;
END
$$;

REVOKE ALL ON FUNCTION
  platform.record_timeline_video_v2(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.record_timeline_video_v2(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, UUID)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Проверка в конце.
-- ---------------------------------------------------------------------------
DO $a404_verify$
DECLARE f RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid = 'platform.timeline_videos'::REGCLASS
      AND k.conname = 'timeline_videos_credit_check')
    OR has_column_privilege('authenticated', 'platform.timeline_videos', 'credit', 'SELECT')
    OR has_column_privilege('service_role', 'platform.timeline_videos', 'credit', 'SELECT') THEN
    RAISE EXCEPTION 'a404_verify_column' USING ERRCODE = '55000';
  END IF;
  FOR f IN SELECT p.oid, p.proname, p.prosecdef, p.proconfig, n.nspname FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'platform' AND p.proname = 'record_timeline_video_v2')
      OR (n.nspname = 'platform_private' AND p.proname = 'timeline_video_public_json') LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('service_role', f.oid, 'EXECUTE')
      OR (f.nspname = 'platform' AND NOT has_function_privilege('authenticated', f.oid, 'EXECUTE'))
      OR (f.nspname = 'platform_private' AND has_function_privilege('authenticated', f.oid, 'EXECUTE')) THEN
      RAISE EXCEPTION 'a404_verify_function: %', f.proname USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.pronamespace = 'platform'::REGNAMESPACE
      AND p.proname = 'record_timeline_video_v2') <> 1 THEN
    RAISE EXCEPTION 'a404_verify_objects' USING ERRCODE = '55000';
  END IF;
END
$a404_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
