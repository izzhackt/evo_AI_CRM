-- 390: «Видео в шагах пути» - схема (план «видео в шагах пути», §2; решения владельца 03.12.2026).
--
-- Зачем. В пути студента (Китай, шаги 7 и 8) нужны обучающие ролики: «как оплатить страховку», «как лечиться по страховке».
-- Ролик открывается по стабильному ключу из JSON пути (`video` у ссылки пункта, src/content/timelines/*.json) - это
-- ЕДИНСТВЕННЫЙ источник ключей; база хранит только то, что стоит за ключом: название ru/ky и источник.
--
-- Решения владельца, на которых стоит схема:
--   Р1 - ролики публичные (в обучающих роликах нет личных данных): публичный бакет `portal-videos` и страница плеера без входа;
--   Р2 - до 50 МиБ на файл, только video/mp4; байты идут через наш серверный обработчик (шаблон «Реквизитов»), браузер в
--        Storage не пишет. ClamAV для роликов не нужен: загружает только системный администратор (см. обработчик);
--   загружает и правит только системный администратор вне просмотра роли (просмотр роли отсекает приложение, база
--   отвечает 42501 всем, кто не системный администратор организации);
--   источник - файл ИЛИ ссылка: прямая https-ссылка на .mp4 или YouTube. От YouTube хранится только нормализованный
--   id из 11 знаков (вставленная ссылка в базу не попадает), плеер встраивает youtube-nocookie.com/embed/<id>.
--
-- Что делает:
--   1. публичный бакет `portal-videos` (52428800 байт = 50 МиБ, только video/mp4) с проверкой расхождения настроек и
--      RESTRICTIVE-политикой «пишет только сервер» (как 271). Публичная отдача (/storage/v1/object/public/...) RLS не
--      читает, поэтому политика закрывает браузерам только запись и список, а не просмотр ролика;
--   2. таблица `platform.timeline_videos`: одна строка на (организация, ключ), ключ неизменяем (триггер), RLS включён и
--      принудителен, политик и грантов API нет - читают и пишут только функции ниже;
--      состояния: published (есть источник) и retired (снят; источник очищен, файл удаляет сервер по ответу функции).
--      Черновика нет: строка появляется сразу опубликованной, когда у ключа есть источник;
--   3. функции сотрудника (authenticated, только системный администратор): `staff_timeline_videos_v1` (список),
--      `record_timeline_video_v1` (публикация и замена; повтор по request_id возвращает прежний итог), `retire_timeline_video_v1`;
--      файл публикуется только если объект уже лежит в бакете с тем же размером и типом; при замене ответ называет
--      прежний объект (`replaced_object_path`), его удаляет сервер - публичная отдача кэшируется 7 дней, поэтому новый
--      файл всегда кладётся под новым именем `timeline/<ключ>/<uuid>.mp4`;
--   4. `portal_timeline_videos_v1(организация)` - опубликованные ролики. EXECUTE у authenticated (студент и сотрудник - своя
--      организация) и service_role (страница плеера без входа читает серверным ключом с EVO_PLATFORM_ORGANIZATION_ID).
--      anon ее НЕ получает: у anon нет USAGE на схему platform, и это закреплено supabase/tests/platform_grants.sql;
--   5. журнал платформы: действие `timeline.video.change` и тип объекта `timeline_video` (rename-and-union, как 381 и 385).
--
-- Предел 52428800 и тип video/mp4 - одна константа src/lib/timeline-video-limits.ts; равенство SQL, config.toml и модуля
-- проверяет tests/upload-limits-single-source.test.mjs.
--
-- Безопасно для production: только новые объекты, горячие таблицы не трогаются. Применение в production - отдельный
-- gate владельца. Повторный запуск отказывает: a390_already_applied (55000).
BEGIN;

-- ---------------------------------------------------------------------------
-- Якоря и отказ при повторном применении.
-- ---------------------------------------------------------------------------
DO $a390_anchor$
BEGIN
  IF to_regclass('platform.organizations') IS NULL
    OR to_regclass('platform.organization_memberships') IS NULL
    OR to_regclass('platform.audit_events') IS NULL
    OR to_regclass('storage.buckets') IS NULL
    OR to_regclass('storage.objects') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL
    OR to_regprocedure('platform_private.staff_membership_identity(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.lock_p2d_request(uuid)') IS NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_actions()') IS NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_resource_types()') IS NULL THEN
    RAISE EXCEPTION 'a390_anchor_drift: the objects this migration builds on are missing' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform.timeline_videos') IS NOT NULL
    OR to_regprocedure('platform.record_timeline_video_v1(uuid,text,text,text,text,text,bigint,text,text,uuid)') IS NOT NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_actions_pre_timeline_videos()') IS NOT NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_resource_types_pre_timeline_videos()') IS NOT NULL
    OR 'timeline.video.change' = ANY (platform_private.p7a_safe_audit_actions())
    OR 'timeline_video' = ANY (platform_private.p7a_safe_audit_resource_types()) THEN
    RAISE EXCEPTION 'a390_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a390_anchor$;

-- ---------------------------------------------------------------------------
-- 1. Бакет и политика.
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('portal-videos', 'portal-videos', TRUE, 52428800, ARRAY['video/mp4'])
ON CONFLICT (id) DO NOTHING;
DO $a390_bucket$
BEGIN
  -- Бакет мог существовать до миграции с другими настройками: тогда не чиним молча, а падаем.
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'portal-videos' AND b.name = 'portal-videos'
    AND b.public AND b.file_size_limit = 52428800 AND b.allowed_mime_types = ARRAY['video/mp4']) THEN
    RAISE EXCEPTION 'portal_videos_bucket_drift' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
    AND p.policyname = 'portal_videos_server_only') THEN
    -- Даже более широкая политика объектов не даст браузеру положить, заменить, удалить или перечислить ролики.
    CREATE POLICY portal_videos_server_only ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated
      USING (bucket_id <> 'portal-videos') WITH CHECK (bucket_id <> 'portal-videos');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
    AND p.policyname = 'portal_videos_server_only' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL'
    AND p.roles @> ARRAY['anon', 'authenticated']::NAME[]) THEN
    RAISE EXCEPTION 'portal_videos_bucket_policy_drift' USING ERRCODE = '55000';
  END IF;
END
$a390_bucket$;

-- ---------------------------------------------------------------------------
-- 2. Таблица.
-- ---------------------------------------------------------------------------
CREATE TABLE platform.timeline_videos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  video_key TEXT NOT NULL CHECK (video_key ~ '^[a-z][a-z0-9-]{0,31}$'),
  title_ru TEXT NOT NULL CHECK (char_length(title_ru) BETWEEN 1 AND 200 AND title_ru = btrim(title_ru)
    AND title_ru !~ '[[:cntrl:]]'),
  title_ky TEXT NOT NULL CHECK (char_length(title_ky) BETWEEN 1 AND 200 AND title_ky = btrim(title_ky)
    AND title_ky !~ '[[:cntrl:]]'),
  state TEXT NOT NULL CHECK (state IN ('published', 'retired')),
  source_kind TEXT CHECK (source_kind IN ('file', 'mp4_url', 'youtube')),
  object_path TEXT,
  byte_size BIGINT,
  mime_type TEXT,
  external_url TEXT,
  youtube_id TEXT,
  created_by_membership_id UUID NOT NULL,
  updated_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT timeline_videos_key_unique UNIQUE (organization_id, video_key),
  FOREIGN KEY (organization_id, created_by_membership_id) REFERENCES platform.organization_memberships(organization_id, id),
  FOREIGN KEY (organization_id, updated_by_membership_id) REFERENCES platform.organization_memberships(organization_id, id),
  -- Ровно один источник у опубликованного ролика; у снятого источника нет.
  CONSTRAINT timeline_videos_source_check CHECK (
    (state = 'retired' AND source_kind IS NULL AND object_path IS NULL AND byte_size IS NULL AND mime_type IS NULL
      AND external_url IS NULL AND youtube_id IS NULL)
    -- COALESCE: пустое поле делает ветку FALSE, а не NULL (CHECK пропускает NULL, и ролик без источника прошёл бы).
    OR COALESCE(state = 'published' AND source_kind = 'file'
      AND object_path ~ '^timeline/[a-z][a-z0-9-]{0,31}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$'
      AND split_part(object_path, '/', 2) = video_key
      AND byte_size BETWEEN 1 AND 52428800 AND mime_type = 'video/mp4'
      AND external_url IS NULL AND youtube_id IS NULL, FALSE)
    OR COALESCE(state = 'published' AND source_kind = 'mp4_url'
      AND char_length(external_url) <= 2048
      AND external_url ~* '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?/[^[:space:][:cntrl:]#?]*\.mp4(\?[^[:space:][:cntrl:]#]*)?$'
      AND object_path IS NULL AND byte_size IS NULL AND mime_type IS NULL AND youtube_id IS NULL, FALSE)
    OR COALESCE(state = 'published' AND source_kind = 'youtube'
      AND youtube_id ~ '^[A-Za-z0-9_-]{11}$'
      AND object_path IS NULL AND byte_size IS NULL AND mime_type IS NULL AND external_url IS NULL, FALSE)
  )
);
CREATE UNIQUE INDEX timeline_videos_object_path_unique ON platform.timeline_videos (object_path) WHERE object_path IS NOT NULL;
ALTER TABLE platform.timeline_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.timeline_videos FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform.timeline_videos FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON TABLE platform.timeline_videos IS
  'Видео в шагах пути (390): что стоит за ключом из JSON пути. Читают и пишут только функции 390; ключ неизменяем.';

-- Ключ, организация и автор создания не меняются после вставки: ссылка из пути не может «переехать» на другой ролик.
CREATE FUNCTION platform_private.timeline_videos_guard_identity()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.video_key IS DISTINCT FROM OLD.video_key OR NEW.created_by_membership_id IS DISTINCT FROM OLD.created_by_membership_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'timeline_video_key_immutable' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER timeline_videos_guard_identity BEFORE UPDATE ON platform.timeline_videos
  FOR EACH ROW EXECUTE FUNCTION platform_private.timeline_videos_guard_identity();

-- ---------------------------------------------------------------------------
-- 3. Помощники (platform_private, без грантов).
-- ---------------------------------------------------------------------------
-- Системный администратор организации - текущий пользователь (не студент). Иначе 42501.
CREATE FUNCTION platform_private.timeline_video_admin(p_organization_id UUID)
RETURNS TABLE (organization_id UUID, membership_id UUID, profile_id UUID, auth_user_id UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
  SELECT a.organization_id, a.membership_id, a.profile_id, a.auth_user_id
  FROM platform.current_actor_authority() a
  WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student'
    AND EXISTS (SELECT 1 FROM platform_private.staff_membership_identity(a.organization_id, a.membership_id) i
      WHERE i.system_role = 'admin')
  LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'timeline_video_forbidden' USING ERRCODE = '42501'; END IF;
END
$$;

-- Строка для ответа (без авторов и служебных полей).
CREATE FUNCTION platform_private.timeline_video_public_json(v platform.timeline_videos)
RETURNS JSONB LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('video_key', v.video_key, 'title_ru', v.title_ru, 'title_ky', v.title_ky,
    'source_kind', v.source_kind, 'object_path', v.object_path, 'external_url', v.external_url, 'youtube_id', v.youtube_id)
$$;

-- ---------------------------------------------------------------------------
-- 4. Сотрудник: список, публикация и замена, снятие.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.staff_timeline_videos_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD;
BEGIN
  IF p_organization_id IS NULL THEN RAISE EXCEPTION 'timeline_video_forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO actor FROM platform_private.timeline_video_admin(p_organization_id);
  RETURN jsonb_build_object('organization_id', p_organization_id, 'videos', COALESCE((
    SELECT jsonb_agg(platform_private.timeline_video_public_json(v) || jsonb_build_object(
        'state', v.state, 'byte_size', v.byte_size, 'updated_at', v.updated_at,
        'updated_by_display_name', (SELECT i.display_name FROM platform_private.staff_membership_identity(v.organization_id,
          v.updated_by_membership_id) i))
      ORDER BY v.video_key)
    FROM platform.timeline_videos v WHERE v.organization_id = p_organization_id), '[]'::JSONB));
END
$$;

-- p_source_kind: 'file' (объект уже в бакете portal-videos), 'mp4_url', 'youtube' или 'keep' (поменять только названия).
CREATE FUNCTION platform.record_timeline_video_v1(
  p_organization_id UUID, p_video_key TEXT, p_title_ru TEXT, p_title_ky TEXT, p_source_kind TEXT,
  p_object_path TEXT, p_byte_size BIGINT, p_external_url TEXT, p_youtube_id TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD; prior platform.audit_events%ROWTYPE; prev platform.timeline_videos%ROWTYPE; saved platform.timeline_videos%ROWTYPE;
  t_ru TEXT := btrim(COALESCE(p_title_ru, '')); t_ky TEXT := btrim(COALESCE(p_title_ky, ''));
  kind TEXT; replaced TEXT; result JSONB;
BEGIN
  IF p_organization_id IS NULL OR p_request_id IS NULL OR p_video_key IS NULL OR p_video_key !~ '^[a-z][a-z0-9-]{0,31}$'
    OR char_length(t_ru) NOT BETWEEN 1 AND 200 OR char_length(t_ky) NOT BETWEEN 1 AND 200
    OR t_ru ~ '[[:cntrl:]]' OR t_ky ~ '[[:cntrl:]]'
    OR p_source_kind IS NULL OR p_source_kind NOT IN ('file', 'mp4_url', 'youtube', 'keep')
    OR (p_source_kind = 'file' AND (p_object_path IS NULL OR p_byte_size IS NULL OR p_byte_size NOT BETWEEN 1 AND 52428800
      OR p_object_path !~ ('^timeline/' || p_video_key || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$')
      OR p_external_url IS NOT NULL OR p_youtube_id IS NOT NULL))
    OR (p_source_kind = 'mp4_url' AND (p_external_url IS NULL OR char_length(p_external_url) > 2048
      OR p_external_url !~* '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?/[^[:space:][:cntrl:]#?]*\.mp4(\?[^[:space:][:cntrl:]#]*)?$'
      OR p_object_path IS NOT NULL OR p_byte_size IS NOT NULL OR p_youtube_id IS NOT NULL))
    OR (p_source_kind = 'youtube' AND (p_youtube_id IS NULL OR p_youtube_id !~ '^[A-Za-z0-9_-]{11}$'
      OR p_object_path IS NOT NULL OR p_byte_size IS NOT NULL OR p_external_url IS NOT NULL))
    OR (p_source_kind = 'keep' AND (p_object_path IS NOT NULL OR p_byte_size IS NOT NULL OR p_external_url IS NOT NULL
      OR p_youtube_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'timeline_video_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM platform_private.timeline_video_admin(p_organization_id);

  PERFORM platform_private.lock_p2d_request(p_request_id);
  SELECT * INTO prior FROM platform.audit_events e WHERE e.request_id = p_request_id;
  IF FOUND THEN
    IF prior.organization_id IS DISTINCT FROM p_organization_id OR prior.action IS DISTINCT FROM 'timeline.video.change'
      OR prior.resource_type IS DISTINCT FROM 'timeline_video' OR prior.actor_membership_id IS DISTINCT FROM actor.membership_id
      OR prior.after_state ->> 'operation' IS DISTINCT FROM 'record' OR prior.after_state ->> 'video_key' IS DISTINCT FROM p_video_key THEN
      RAISE EXCEPTION 'timeline_video_request_conflict' USING ERRCODE = '22023';
    END IF;
    RETURN (prior.after_state - 'operation') || jsonb_build_object('organization_id', p_organization_id, 'replayed', TRUE);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('evo:timeline-video:' || p_organization_id::TEXT || ':' || p_video_key, 0));
  SELECT * INTO prev FROM platform.timeline_videos v
    WHERE v.organization_id = p_organization_id AND v.video_key = p_video_key FOR UPDATE;

  IF p_source_kind = 'keep' THEN
    IF prev.id IS NULL OR prev.state <> 'published' THEN RAISE EXCEPTION 'timeline_video_nothing_to_keep' USING ERRCODE = '22023'; END IF;
    kind := prev.source_kind;
  ELSE
    kind := p_source_kind;
  END IF;
  -- Файл публикуется, только когда объект уже лежит в бакете с тем же размером и типом: иначе студент получил бы
  -- ссылку на пустоту.
  IF p_source_kind = 'file' AND NOT EXISTS (SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'portal-videos' AND o.name = p_object_path
        AND CASE WHEN o.metadata ->> 'size' ~ '^[0-9]{1,12}$' THEN (o.metadata ->> 'size')::BIGINT END = p_byte_size
        AND lower(o.metadata ->> 'mimetype') = 'video/mp4') THEN
    RAISE EXCEPTION 'timeline_video_object_missing' USING ERRCODE = '22023';
  END IF;
  IF p_source_kind <> 'keep' AND prev.object_path IS NOT NULL AND prev.object_path IS DISTINCT FROM p_object_path THEN
    replaced := prev.object_path;
  END IF;

  IF prev.id IS NULL THEN
    INSERT INTO platform.timeline_videos (organization_id, video_key, title_ru, title_ky, state, source_kind, object_path, byte_size,
      mime_type, external_url, youtube_id, created_by_membership_id, updated_by_membership_id)
    VALUES (p_organization_id, p_video_key, t_ru, t_ky, 'published', kind, p_object_path, p_byte_size,
      CASE WHEN kind = 'file' THEN 'video/mp4' END, p_external_url, p_youtube_id, actor.membership_id, actor.membership_id)
    RETURNING * INTO saved;
  ELSIF p_source_kind = 'keep' THEN
    UPDATE platform.timeline_videos v SET title_ru = t_ru, title_ky = t_ky, updated_by_membership_id = actor.membership_id,
      updated_at = statement_timestamp()
    WHERE v.id = prev.id RETURNING * INTO saved;
  ELSE
    UPDATE platform.timeline_videos v SET title_ru = t_ru, title_ky = t_ky, state = 'published', source_kind = kind,
      object_path = p_object_path, byte_size = p_byte_size, mime_type = CASE WHEN kind = 'file' THEN 'video/mp4' END,
      external_url = p_external_url, youtube_id = p_youtube_id, updated_by_membership_id = actor.membership_id,
      updated_at = statement_timestamp()
    WHERE v.id = prev.id RETURNING * INTO saved;
  END IF;

  result := jsonb_build_object('operation', 'record', 'video_key', saved.video_key, 'state', saved.state,
    'source_kind', saved.source_kind, 'object_path', saved.object_path, 'replaced_object_path', replaced);
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_membership_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.profile_id, actor.membership_id, 'auth:' || actor.auth_user_id::TEXT,
    'timeline.video.change', 'timeline_video', saved.id,
    CASE WHEN prev.id IS NULL THEN NULL ELSE jsonb_build_object('state', prev.state, 'source_kind', prev.source_kind) END,
    result, 'Timeline video published', p_request_id);
  RETURN (result - 'operation') || jsonb_build_object('organization_id', p_organization_id, 'replayed', FALSE);
END
$$;

CREATE FUNCTION platform.retire_timeline_video_v1(p_organization_id UUID, p_video_key TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; prior platform.audit_events%ROWTYPE; prev platform.timeline_videos%ROWTYPE; result JSONB;
BEGIN
  IF p_organization_id IS NULL OR p_request_id IS NULL OR p_video_key IS NULL OR p_video_key !~ '^[a-z][a-z0-9-]{0,31}$' THEN
    RAISE EXCEPTION 'timeline_video_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM platform_private.timeline_video_admin(p_organization_id);

  PERFORM platform_private.lock_p2d_request(p_request_id);
  SELECT * INTO prior FROM platform.audit_events e WHERE e.request_id = p_request_id;
  IF FOUND THEN
    IF prior.organization_id IS DISTINCT FROM p_organization_id OR prior.action IS DISTINCT FROM 'timeline.video.change'
      OR prior.resource_type IS DISTINCT FROM 'timeline_video' OR prior.actor_membership_id IS DISTINCT FROM actor.membership_id
      OR prior.after_state ->> 'operation' IS DISTINCT FROM 'retire' OR prior.after_state ->> 'video_key' IS DISTINCT FROM p_video_key THEN
      RAISE EXCEPTION 'timeline_video_request_conflict' USING ERRCODE = '22023';
    END IF;
    RETURN (prior.after_state - 'operation') || jsonb_build_object('organization_id', p_organization_id, 'changed', TRUE, 'replayed', TRUE);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('evo:timeline-video:' || p_organization_id::TEXT || ':' || p_video_key, 0));
  SELECT * INTO prev FROM platform.timeline_videos v
    WHERE v.organization_id = p_organization_id AND v.video_key = p_video_key FOR UPDATE;
  -- Нечего снимать: ничего не пишем, ответ честный - «без изменений».
  IF prev.id IS NULL OR prev.state = 'retired' THEN
    RETURN jsonb_build_object('organization_id', p_organization_id, 'video_key', p_video_key, 'state', prev.state,
      'released_object_path', NULL, 'changed', FALSE, 'replayed', FALSE);
  END IF;
  UPDATE platform.timeline_videos v SET state = 'retired', source_kind = NULL, object_path = NULL, byte_size = NULL, mime_type = NULL,
    external_url = NULL, youtube_id = NULL, updated_by_membership_id = actor.membership_id, updated_at = statement_timestamp()
  WHERE v.id = prev.id;
  result := jsonb_build_object('operation', 'retire', 'video_key', p_video_key, 'state', 'retired', 'released_object_path', prev.object_path);
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_membership_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.profile_id, actor.membership_id, 'auth:' || actor.auth_user_id::TEXT,
    'timeline.video.change', 'timeline_video', prev.id, jsonb_build_object('state', prev.state, 'source_kind', prev.source_kind),
    result, 'Timeline video retired', p_request_id);
  RETURN (result - 'operation') || jsonb_build_object('organization_id', p_organization_id, 'changed', TRUE, 'replayed', FALSE);
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Опубликованные ролики для пути и страницы плеера.
-- ---------------------------------------------------------------------------
-- service_role (страница плеера без входа): организация обязательна. authenticated: только своя организация; без
-- аргумента - единственная организация пользователя (у студента она одна).
CREATE FUNCTION platform.portal_timeline_videos_v1(p_organization_id UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE org UUID;
BEGIN
  IF (SELECT auth.jwt() ->> 'role') = 'service_role' THEN
    IF p_organization_id IS NULL THEN RAISE EXCEPTION 'timeline_video_invalid' USING ERRCODE = '22023'; END IF;
    org := p_organization_id;
  ELSE
    SELECT min(a.organization_id::TEXT)::UUID INTO org FROM platform.current_actor_authority() a
      WHERE p_organization_id IS NULL OR a.organization_id = p_organization_id
      HAVING count(DISTINCT a.organization_id) = 1;
    IF org IS NULL THEN RAISE EXCEPTION 'timeline_video_forbidden' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(platform_private.timeline_video_public_json(v) ORDER BY v.video_key)
    FROM platform.timeline_videos v WHERE v.organization_id = org AND v.state = 'published'), '[]'::JSONB);
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Журнал платформы: действие `timeline.video.change` и тип объекта `timeline_video` (rename-and-union, как 381).
-- ---------------------------------------------------------------------------
ALTER FUNCTION platform_private.p7a_safe_audit_actions()
  RENAME TO p7a_safe_audit_actions_pre_timeline_videos;
CREATE FUNCTION platform_private.p7a_safe_audit_actions()
RETURNS TEXT[]
LANGUAGE SQL
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.array_agg(DISTINCT allowed.action ORDER BY allowed.action)
  FROM pg_catalog.unnest(
    platform_private.p7a_safe_audit_actions_pre_timeline_videos()
      || ARRAY[
    'timeline.video.change'
      ]::TEXT[]
  ) AS allowed(action)
$$;

ALTER FUNCTION platform_private.p7a_safe_audit_resource_types()
  RENAME TO p7a_safe_audit_resource_types_pre_timeline_videos;
CREATE FUNCTION platform_private.p7a_safe_audit_resource_types()
RETURNS TEXT[]
LANGUAGE SQL
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.array_agg(DISTINCT allowed.resource_type ORDER BY allowed.resource_type)
  FROM pg_catalog.unnest(
    platform_private.p7a_safe_audit_resource_types_pre_timeline_videos()
      || ARRAY[
    'timeline_video'
      ]::TEXT[]
  ) AS allowed(resource_type)
$$;

-- ---------------------------------------------------------------------------
-- 7. Права: сотрудник - authenticated; чтение роликов - authenticated и service_role; помощники - никому.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.timeline_videos_guard_identity(),
  platform_private.timeline_video_admin(UUID),
  platform_private.timeline_video_public_json(platform.timeline_videos),
  platform_private.p7a_safe_audit_actions_pre_timeline_videos(),
  platform_private.p7a_safe_audit_actions(),
  platform_private.p7a_safe_audit_resource_types_pre_timeline_videos(),
  platform_private.p7a_safe_audit_resource_types()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION
  platform.staff_timeline_videos_v1(UUID),
  platform.record_timeline_video_v1(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, UUID),
  platform.retire_timeline_video_v1(UUID, TEXT, UUID),
  platform.portal_timeline_videos_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.staff_timeline_videos_v1(UUID),
  platform.record_timeline_video_v1(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, UUID),
  platform.retire_timeline_video_v1(UUID, TEXT, UUID)
  TO authenticated;
GRANT EXECUTE ON FUNCTION platform.portal_timeline_videos_v1(UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Проверка в конце: бакет, таблица, функции, права, журнал.
-- ---------------------------------------------------------------------------
DO $a390_verify$
DECLARE f RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'portal-videos' AND b.public AND b.file_size_limit = 52428800
      AND b.allowed_mime_types = ARRAY['video/mp4']) THEN
    RAISE EXCEPTION 'a390_verify_bucket' USING ERRCODE = '55000';
  END IF;
  IF NOT (SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_catalog.pg_class c
      WHERE c.oid = 'platform.timeline_videos'::REGCLASS)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies x WHERE x.schemaname = 'platform' AND x.tablename = 'timeline_videos')
    OR has_table_privilege('anon', 'platform.timeline_videos', 'SELECT')
    OR has_table_privilege('authenticated', 'platform.timeline_videos', 'SELECT')
    OR has_table_privilege('authenticated', 'platform.timeline_videos', 'INSERT')
    OR has_table_privilege('service_role', 'platform.timeline_videos', 'SELECT')
    OR has_table_privilege('service_role', 'platform.timeline_videos', 'INSERT') THEN
    RAISE EXCEPTION 'a390_verify_table' USING ERRCODE = '55000';
  END IF;
  FOR f IN SELECT p.oid, p.proname, p.prosecdef, p.proconfig, n.nspname FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'platform' AND p.proname IN ('staff_timeline_videos_v1', 'record_timeline_video_v1',
        'retire_timeline_video_v1', 'portal_timeline_videos_v1'))
      OR (n.nspname = 'platform_private' AND p.proname IN ('timeline_video_admin', 'timeline_video_public_json')) LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'a390_verify_function: %', f.proname USING ERRCODE = '55000';
    END IF;
    IF (f.nspname = 'platform_private' AND (has_function_privilege('authenticated', f.oid, 'EXECUTE')
        OR has_function_privilege('service_role', f.oid, 'EXECUTE')))
      OR (f.proname IN ('staff_timeline_videos_v1', 'record_timeline_video_v1', 'retire_timeline_video_v1')
        AND (NOT has_function_privilege('authenticated', f.oid, 'EXECUTE') OR has_function_privilege('service_role', f.oid, 'EXECUTE')))
      OR (f.proname = 'portal_timeline_videos_v1' AND (NOT has_function_privilege('authenticated', f.oid, 'EXECUTE')
        OR NOT has_function_privilege('service_role', f.oid, 'EXECUTE'))) THEN
      RAISE EXCEPTION 'a390_verify_grant: %', f.proname USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'platform' AND p.proname IN ('staff_timeline_videos_v1', 'record_timeline_video_v1',
        'retire_timeline_video_v1', 'portal_timeline_videos_v1')) <> 4
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid = 'platform.timeline_videos'::REGCLASS
      AND t.tgname = 'timeline_videos_guard_identity' AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'a390_verify_objects' USING ERRCODE = '55000';
  END IF;
  IF NOT ('timeline.video.change' = ANY (platform_private.p7a_safe_audit_actions()))
    OR 'timeline.video.change' = ANY (platform_private.p7a_safe_audit_actions_pre_timeline_videos())
    OR cardinality(platform_private.p7a_safe_audit_actions())
      <> cardinality(platform_private.p7a_safe_audit_actions_pre_timeline_videos()) + 1
    OR NOT ('timeline_video' = ANY (platform_private.p7a_safe_audit_resource_types()))
    OR cardinality(platform_private.p7a_safe_audit_resource_types())
      <> cardinality(platform_private.p7a_safe_audit_resource_types_pre_timeline_videos()) + 1
    OR has_function_privilege('authenticated', 'platform_private.p7a_safe_audit_actions()'::REGPROCEDURE, 'EXECUTE')
    OR has_function_privilege('service_role',
      'platform_private.p7a_safe_audit_actions_pre_timeline_videos()'::REGPROCEDURE, 'EXECUTE') THEN
    RAISE EXCEPTION 'a390_verify_allowlist' USING ERRCODE = '55000';
  END IF;
END
$a390_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
