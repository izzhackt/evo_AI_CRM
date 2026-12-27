-- ============================================================
-- 482_platform_wazzup_avatars.sql
--
-- Фото профиля собеседника в списке чатов CRM и в шапке открытого чата (владелец 27.12.2026).
--
-- Wazzup присылает ссылку на фото в самом событии (`contact.avatarUri`), а миграция 325 хранит событие целиком, поэтому
-- настроек Wazzup менять не нужно. Ссылка остаётся ТОЛЬКО в событии: браузер получает не её и не имя объекта, а
-- адрес своего сервера. Фото - не вложение сообщения, поэтому очередь вложений (423) не годится: своя таблица, по
-- одной строке на чат, и тот же путь, что у вложений - сервер берёт работу, проверяет файл и кладёт копию в закрытую
-- корзину `platform-whatsapp-media`.
--
--  a) platform_private.wazzup_contact_avatars: из какого события взята ссылка (и хеш самой ссылки), сохранённая копия,
--     аренда и повторы. Закрыта для всех ролей: читают и пишут только функции ниже.
--  b) platform_private.wazzup_avatar_enqueue(org, since): по каждому чату - самая новая ссылка из спроецированных (и
--     ожидающих проверки, как в 425) событий Wazzup, включая эхо; новая ссылка обнуляет попытки, та же - нет.
--     Разовый добор старых чатов - тем же вызовом с since = '-infinity' (только по слову владельца, после выпуска).
--  c) platform.claim_wazzup_avatar_fetch_v1 / finish_wazzup_avatar_fetch_v1: только service_role. claim сам дозаводит
--     последние 2 суток; finish 'stored' требует ровно этот объект хранилища с тем же размером и типом (как 423).
--  d) platform.wazzup_avatar_object_v1: только service_role - какой объект отдать по чату.
--  e) platform.staff_conversation_avatars_v1: сотрудник узнаёт лишь, у каких из видимых ему чатов есть копия и какая у
--     неё версия (для адреса картинки). Права и видимость - как у строки списка чатов (438).
--
-- Forward-only: повтор - a482_already_applied. Набор supabase/tests/platform_wazzup_avatars.sql привязан к имени файла
-- в scripts/test-runners/test-postgres-authorization.sh.
-- ============================================================

BEGIN;

DO $a482_guard$
BEGIN
  IF to_regclass('platform_private.wazzup_contact_avatars') IS NOT NULL THEN
    RAISE EXCEPTION 'a482_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.wazzup_event_projections') IS NULL
    OR to_regclass('platform_private.provider_webhook_events') IS NULL
    OR to_regclass('platform.communication_conversations') IS NULL
    OR to_regprocedure('platform_private.require_p2g_service()') IS NULL
    OR to_regprocedure('platform_private.require_domain_actor_read(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.staff_visible_ids_for_actor_v1(uuid,text,text,uuid[])') IS NULL
  THEN
    RAISE EXCEPTION 'a482_anchor_drift: the 048 / 310 / 325 objects this migration builds on are missing'
      USING ERRCODE = '55000';
  END IF;
END
$a482_guard$;

-- ---------------------------------------------------------------------------
-- a) Строка на чат
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.wazzup_contact_avatars (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  conversation_id UUID NOT NULL,
  source_event_id UUID NOT NULL,
  source_sha256 TEXT NOT NULL,
  source_at TIMESTAMPTZ NOT NULL,
  stored_sha256 TEXT,
  object_name TEXT,
  mime_type TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  lease_id UUID,
  lease_sha256 TEXT,
  lease_expires_at TIMESTAMPTZ,
  last_code TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT wazzup_contact_avatars_pkey PRIMARY KEY (organization_id, conversation_id),
  CONSTRAINT wazzup_contact_avatars_conversation_fkey FOREIGN KEY (organization_id, conversation_id)
    REFERENCES platform.communication_conversations(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT wazzup_contact_avatars_event_fkey FOREIGN KEY (organization_id, source_event_id)
    REFERENCES platform_private.provider_webhook_events(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT wazzup_contact_avatars_source_check CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT wazzup_contact_avatars_stored_check CHECK (
    (stored_sha256 IS NULL AND object_name IS NULL AND mime_type IS NULL)
    OR (stored_sha256 IS NOT NULL AND object_name IS NOT NULL AND mime_type IS NOT NULL
      AND stored_sha256 ~ '^[0-9a-f]{64}$' AND object_name ~ '^[0-9a-f]{2}/[0-9a-f]{62}$'
      AND mime_type IN ('image/gif', 'image/jpeg', 'image/png', 'image/webp'))),
  CONSTRAINT wazzup_contact_avatars_attempts_check CHECK (attempts BETWEEN 0 AND 5),
  CONSTRAINT wazzup_contact_avatars_lease_check CHECK (
    (lease_id IS NULL AND lease_sha256 IS NULL AND lease_expires_at IS NULL)
    OR (lease_id IS NOT NULL AND lease_sha256 IS NOT NULL AND lease_expires_at IS NOT NULL
      AND lease_sha256 ~ '^[0-9a-f]{64}$')),
  CONSTRAINT wazzup_contact_avatars_code_check CHECK (last_code IS NULL OR last_code ~ '^[a-z0-9][a-z0-9._-]{0,99}$')
);
ALTER TABLE platform_private.wazzup_contact_avatars ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.wazzup_contact_avatars FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.wazzup_contact_avatars
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON TABLE platform_private.wazzup_contact_avatars IS
  '482: one row per chat: the event with the newest profile photo link (contact.avatarUri) and the private copy made of it.';

-- Имя объекта по чату и хешу ссылки: той же формы, что у вложений (2 / 62 hex), повторная загрузка пишет тот же объект.
CREATE FUNCTION platform_private.wazzup_avatar_object_name(p_conversation_id UUID, p_source_sha256 TEXT)
RETURNS TEXT LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT substr(named.value, 1, 2) || '/' || substr(named.value, 3)
  FROM (SELECT encode(sha256(convert_to(p_conversation_id::TEXT || ':' || p_source_sha256, 'UTF8')), 'hex') AS value) AS named
$$;

-- ---------------------------------------------------------------------------
-- b) Дозавод: самая новая ссылка каждого чата
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.wazzup_avatar_enqueue(p_organization_id UUID, p_since TIMESTAMPTZ)
RETURNS INTEGER LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_done INTEGER;
BEGIN
  IF p_organization_id IS NULL OR p_since IS NULL THEN
    RAISE EXCEPTION 'Organization and a start time are required' USING ERRCODE = '22023';
  END IF;

  -- Порядок по чату: два одновременных вызова берут строки в одном порядке и не ждут друг друга по кругу. Строки, где
  -- известная ссылка не старше найденной, не трогаются вовсе.
  INSERT INTO platform_private.wazzup_contact_avatars AS avatar
    (organization_id, conversation_id, source_event_id, source_sha256, source_at)
  SELECT p_organization_id, newest.conversation_id, newest.event_id, newest.source_sha256, newest.source_at
  FROM (
    SELECT DISTINCT ON (pr.conversation_id)
      pr.conversation_id,
      e.id AS event_id,
      encode(sha256(convert_to(e.raw_payload #>> '{contact,avatarUri}', 'UTF8')), 'hex') AS source_sha256,
      e.provider_occurred_at AS source_at
    FROM platform_private.wazzup_event_projections AS pr
    JOIN platform_private.provider_webhook_events AS e
      ON e.organization_id = pr.organization_id AND e.id = pr.event_id
    WHERE pr.organization_id = p_organization_id
      AND pr.state IN ('projected', 'needs_review') AND pr.message_id IS NOT NULL AND pr.conversation_id IS NOT NULL
      AND pr.updated_at >= p_since
      AND e.provider = 'wazzup'
      AND jsonb_typeof(e.raw_payload #> '{contact,avatarUri}') = 'string'
      AND char_length(e.raw_payload #>> '{contact,avatarUri}') BETWEEN 12 AND 2048
    ORDER BY pr.conversation_id, e.provider_occurred_at DESC, e.id DESC
  ) AS newest
  WHERE NOT EXISTS (
    SELECT 1 FROM platform_private.wazzup_contact_avatars AS known
    WHERE known.organization_id = p_organization_id AND known.conversation_id = newest.conversation_id
      AND known.source_at >= newest.source_at)
  ORDER BY newest.conversation_id
  ON CONFLICT (organization_id, conversation_id) DO UPDATE SET
    source_event_id = EXCLUDED.source_event_id,
    source_sha256 = EXCLUDED.source_sha256,
    source_at = EXCLUDED.source_at,
    attempts = CASE WHEN avatar.source_sha256 = EXCLUDED.source_sha256 THEN avatar.attempts ELSE 0 END,
    available_at = CASE WHEN avatar.source_sha256 = EXCLUDED.source_sha256 THEN avatar.available_at ELSE clock_timestamp() END,
    last_code = CASE WHEN avatar.source_sha256 = EXCLUDED.source_sha256 THEN avatar.last_code END,
    updated_at = clock_timestamp()
  WHERE EXCLUDED.source_at > avatar.source_at;
  GET DIAGNOSTICS v_done = ROW_COUNT;
  RETURN v_done;
END
$$;

-- ---------------------------------------------------------------------------
-- c) Взять одну работу и закончить её
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.claim_wazzup_avatar_fetch_v1(p_organization_id UUID, p_lease_seconds INTEGER)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  w RECORD;
  v_lease UUID := gen_random_uuid();
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 1 AND 900 THEN
    RAISE EXCEPTION 'Valid organization and lease seconds are required' USING ERRCODE = '22023';
  END IF;

  PERFORM platform_private.wazzup_avatar_enqueue(p_organization_id, clock_timestamp() - INTERVAL '2 days');

  -- Сначала то, что ещё не пробовали, и самые свежие чаты: их фото сотрудник увидит первыми.
  SELECT avatar.conversation_id, avatar.source_sha256, e.raw_payload #>> '{contact,avatarUri}' AS content_uri
  INTO w
  FROM platform_private.wazzup_contact_avatars AS avatar
  JOIN platform_private.provider_webhook_events AS e
    ON e.organization_id = avatar.organization_id AND e.id = avatar.source_event_id
  WHERE avatar.organization_id = p_organization_id
    AND avatar.stored_sha256 IS DISTINCT FROM avatar.source_sha256
    AND avatar.attempts < 5
    AND avatar.available_at <= clock_timestamp()
    AND (avatar.lease_expires_at IS NULL OR avatar.lease_expires_at <= clock_timestamp())
  ORDER BY avatar.attempts, avatar.source_at DESC, avatar.conversation_id
  FOR UPDATE OF avatar SKIP LOCKED
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', FALSE);
  END IF;

  UPDATE platform_private.wazzup_contact_avatars
  SET attempts = attempts + 1, lease_id = v_lease, lease_sha256 = w.source_sha256,
    lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds), updated_at = clock_timestamp()
  WHERE organization_id = p_organization_id AND conversation_id = w.conversation_id;

  RETURN jsonb_build_object('claimed', TRUE, 'conversationId', w.conversation_id, 'leaseId', v_lease,
    'objectName', platform_private.wazzup_avatar_object_name(w.conversation_id, w.source_sha256),
    'contentUri', w.content_uri);
END
$$;

CREATE FUNCTION platform.finish_wazzup_avatar_fetch_v1(p_organization_id UUID, p_conversation_id UUID, p_lease_id UUID,
  p_outcome TEXT, p_error_code TEXT, p_mime_type TEXT, p_size_bytes BIGINT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  avatar_row RECORD;
  stored RECORD;
  v_code TEXT := NULLIF(lower(btrim(p_error_code)), '');
  v_mime TEXT := NULLIF(lower(btrim(p_mime_type)), '');
  v_object TEXT;
  v_previous TEXT;
  v_same_link BOOLEAN;
  v_state TEXT := p_outcome;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_conversation_id IS NULL OR p_lease_id IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('stored', 'retry', 'refused') THEN
    RAISE EXCEPTION 'Valid avatar finish identity and outcome are required' USING ERRCODE = '22023';
  END IF;
  IF p_outcome = 'stored' THEN
    IF v_code IS NOT NULL OR v_mime IS NULL OR v_mime NOT IN ('image/gif', 'image/jpeg', 'image/png', 'image/webp')
      OR p_size_bytes IS NULL OR p_size_bytes NOT BETWEEN 1 AND 1048576 THEN
      RAISE EXCEPTION 'A stored avatar requires one image type and at most 1 MiB' USING ERRCODE = '22023';
    END IF;
  ELSIF v_code IS NULL OR v_code !~ '^[a-z0-9][a-z0-9._-]{0,99}$' OR v_mime IS NOT NULL OR p_size_bytes IS NOT NULL THEN
    RAISE EXCEPTION 'A failed avatar finish requires only one bounded safe error code' USING ERRCODE = '22023';
  END IF;

  SELECT a.source_sha256, a.object_name, a.attempts, a.lease_id, a.lease_sha256, a.lease_expires_at
  INTO avatar_row
  FROM platform_private.wazzup_contact_avatars AS a
  WHERE a.organization_id = p_organization_id AND a.conversation_id = p_conversation_id
  FOR UPDATE;
  IF NOT FOUND OR avatar_row.lease_id IS DISTINCT FROM p_lease_id OR avatar_row.lease_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Avatar lease is unavailable or no longer valid' USING ERRCODE = '55000';
  END IF;

  IF p_outcome = 'stored' THEN
    v_object := platform_private.wazzup_avatar_object_name(p_conversation_id, avatar_row.lease_sha256);
    SELECT o.metadata INTO stored FROM storage.objects AS o
    WHERE o.bucket_id = 'platform-whatsapp-media' AND o.name = v_object;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Exact private avatar Storage object is missing' USING ERRCODE = '55000';
    END IF;
    IF stored.metadata ->> 'size' IS NULL OR stored.metadata ->> 'size' !~ '^[0-9]+$' OR (stored.metadata ->> 'size')::BIGINT <> p_size_bytes THEN
      RAISE EXCEPTION 'Exact private avatar Storage object size attestation is unavailable' USING ERRCODE = '55000';
    END IF;
    IF lower(COALESCE(stored.metadata ->> 'mimetype', '')) <> v_mime THEN
      RAISE EXCEPTION 'Exact private avatar Storage object MIME attestation is unavailable' USING ERRCODE = '55000';
    END IF;
    v_previous := CASE WHEN avatar_row.object_name IS DISTINCT FROM v_object THEN avatar_row.object_name END;
    UPDATE platform_private.wazzup_contact_avatars
    SET stored_sha256 = avatar_row.lease_sha256, object_name = v_object, mime_type = v_mime, lease_id = NULL,
      lease_sha256 = NULL, lease_expires_at = NULL, last_code = NULL, updated_at = clock_timestamp()
    WHERE organization_id = p_organization_id AND conversation_id = p_conversation_id;
  ELSE
    -- Ссылка сменилась, пока шла работа: ошибка старой ссылки на новую не переносится.
    v_same_link := avatar_row.source_sha256 = avatar_row.lease_sha256;
    IF v_same_link AND p_outcome = 'retry' AND avatar_row.attempts >= 5 THEN
      v_state := 'refused';
    END IF;
    UPDATE platform_private.wazzup_contact_avatars
    SET attempts = CASE WHEN v_same_link AND p_outcome = 'refused' THEN 5 ELSE attempts END,
      available_at = CASE WHEN v_same_link THEN clock_timestamp() + make_interval(mins => 5 * attempts) ELSE available_at END,
      last_code = CASE WHEN v_same_link THEN v_code ELSE last_code END,
      lease_id = NULL, lease_sha256 = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
    WHERE organization_id = p_organization_id AND conversation_id = p_conversation_id;
  END IF;

  RETURN jsonb_build_object('state', v_state, 'previousObjectName', v_previous);
END
$$;

-- ---------------------------------------------------------------------------
-- d) Сохранённая копия чата для сервера
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.wazzup_avatar_object_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_conversation_id IS NULL THEN
    RAISE EXCEPTION 'Organization and conversation are required' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT jsonb_build_object('objectName', a.object_name, 'mimeType', a.mime_type, 'version', left(a.stored_sha256, 16))
    FROM platform_private.wazzup_contact_avatars AS a
    WHERE a.organization_id = p_organization_id AND a.conversation_id = p_conversation_id AND a.stored_sha256 IS NOT NULL
  );
END
$$;

-- ---------------------------------------------------------------------------
-- e) Что видит сотрудник (приём 438: закрытый definer и invoker-обёртка)
-- ---------------------------------------------------------------------------
CREATE FUNCTION private.staff_conversation_avatars_v1(p_organization_id UUID, p_conversation_ids UUID[])
RETURNS TABLE (conversation_id UUID, version TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_organization_id IS NULL
    OR p_conversation_ids IS NULL
    OR pg_catalog.cardinality(p_conversation_ids) < 1
    OR pg_catalog.cardinality(p_conversation_ids) > 101
    OR pg_catalog.array_position(p_conversation_ids, NULL) IS NOT NULL
  THEN
    RAISE EXCEPTION 'Organization and 1..101 conversation ids are required' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM platform_private.require_domain_actor_read(p_organization_id, 'communication.read.full');

  RETURN QUERY
  WITH visible AS MATERIALIZED (
    SELECT visible_id.id
    FROM platform_private.staff_visible_ids_for_actor_v1(
      p_organization_id, 'communication.read.full', 'conversation', p_conversation_ids) AS visible_id(id)
  )
  SELECT avatar.conversation_id, pg_catalog.left(avatar.stored_sha256, 16)
  FROM platform_private.wazzup_contact_avatars AS avatar
  WHERE avatar.organization_id = p_organization_id
    AND avatar.conversation_id = ANY (p_conversation_ids)
    AND avatar.stored_sha256 IS NOT NULL
    AND avatar.conversation_id IN (SELECT visible.id FROM visible AS visible)
  ORDER BY avatar.conversation_id;
END
$$;

CREATE FUNCTION platform.staff_conversation_avatars_v1(p_organization_id UUID, p_conversation_ids UUID[])
RETURNS TABLE (conversation_id UUID, version TEXT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT photo.*
  FROM private.staff_conversation_avatars_v1(p_organization_id, p_conversation_ids) AS photo
$$;

-- ---------------------------------------------------------------------------
-- Права: всё закрыто; серверу - claim, finish и объект, сотруднику - только список версий
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.wazzup_avatar_object_name(UUID, TEXT),
  platform_private.wazzup_avatar_enqueue(UUID, TIMESTAMPTZ),
  platform.claim_wazzup_avatar_fetch_v1(UUID, INTEGER),
  platform.finish_wazzup_avatar_fetch_v1(UUID, UUID, UUID, TEXT, TEXT, TEXT, BIGINT),
  platform.wazzup_avatar_object_v1(UUID, UUID),
  private.staff_conversation_avatars_v1(UUID, UUID[]),
  platform.staff_conversation_avatars_v1(UUID, UUID[])
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.claim_wazzup_avatar_fetch_v1(UUID, INTEGER),
  platform.finish_wazzup_avatar_fetch_v1(UUID, UUID, UUID, TEXT, TEXT, TEXT, BIGINT),
  platform.wazzup_avatar_object_v1(UUID, UUID)
TO service_role;
GRANT EXECUTE ON FUNCTION
  private.staff_conversation_avatars_v1(UUID, UUID[]),
  platform.staff_conversation_avatars_v1(UUID, UUID[])
TO authenticated;

COMMENT ON FUNCTION platform_private.wazzup_avatar_enqueue(UUID, TIMESTAMPTZ) IS
  '482: remembers the newest profile photo link of each Wazzup chat whose projected events are not older than p_since.';
COMMENT ON FUNCTION platform.claim_wazzup_avatar_fetch_v1(UUID, INTEGER) IS
  '482: service-only lease of one profile photo download; returns the provider link to the server fetcher only.';
COMMENT ON FUNCTION platform.finish_wazzup_avatar_fetch_v1(UUID, UUID, UUID, TEXT, TEXT, TEXT, BIGINT) IS
  '482: service-only finish; stored requires the exact Storage object with the same size and type.';
COMMENT ON FUNCTION platform.wazzup_avatar_object_v1(UUID, UUID) IS
  '482: service-only, the private object of a chat''s stored profile photo and its version.';
COMMENT ON FUNCTION platform.staff_conversation_avatars_v1(UUID, UUID[]) IS
  '482: for up to 101 chats the member reads in full (communication.read.full, the queue reader''s visibility), the ones that have a stored profile photo and its version.';

NOTIFY pgrst, 'reload schema';
COMMIT;
