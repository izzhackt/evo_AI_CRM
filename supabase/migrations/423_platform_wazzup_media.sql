-- ============================================================
-- 423_platform_wazzup_media.sql
--
-- Фото, голосовые, видео и файлы из WhatsApp продаж (Wazzup) - внутри чата «Продажи → WhatsApp» (владелец 10.12.2026).
-- До этой миграции вложение входящего сообщения Wazzup было только текстом «📎 Фото - откройте в WhatsApp продаж»
-- (migration 325, wazzup_message_content), а ссылка Wazzup на файл (`contentUri`) лежала лишь в сохранённом событии.
--
-- Берём готовое (CLAUDE.md, «сначала готовые решения»): весь путь чтения уже есть и общий для провайдеров -
-- `platform.communication_message_media` (безопасное описание вложения, его отдаёт staff_conversation_message_page),
-- закрытая корзина `platform-whatsapp-media`, аудируемая выдача `grant_communication_media_download` + одноразовое
-- `consume_communication_media_download_grant`, маршрут `/api/v3/communication-media/<id>` и компонент вложений чата. Ни одна из
-- этих функций не заменяется. Новое только то, чего не было у Wazzup:
--
--  a) Привязка вложения к объекту хранилища - та же таблица `platform_private.waha_media_object_bindings` (в ней и так лежат
--     «сообщение, провайдерский id, имя объекта»), её две проверки расширены формой Wazzup: сессия `wazzup`, чат - цифры номера.
--     Ссылка Wazzup на файл остаётся ТОЛЬКО в сохранённом событии (`source_webhook_event_id` привязки): ни в строку для
--     браузера, ни в ответ staff-функций она не попадает.
--  b) platform_private.wazzup_media_enqueue(org, limit): для спроецированных входящих и ответных сообщений Wazzup с типом
--     image / video / audio / document и ссылкой `contentUri`, за последние 2 суток, заводит строку вложения (`pending`),
--     привязку и работу очереди `waha_media_archive_work`. Старые сообщения (и вне окна) остаются прежним текстом.
--     Идемпотентна (одна привязка на сообщение). Вебхук её не вызывает: ответ Wazzup за 5 секунд не ждёт ничего.
--  c) platform.claim_wazzup_media_fetch_v1(org, worker, seconds): только service_role. Сама дозаводит очередь (b), закрывает
--     просроченные аренды (повторить / окончательная ошибка), берёт ОДНУ работу и отдаёт серверу ссылку, тип Wazzup и имя
--     объекта хранилища.
--  d) platform.finish_wazzup_media_fetch_v1(...): только service_role. archived - только если объект ровно этого имени уже есть в
--     хранилище с тем же размером и типом (свидетельство хранилища, а не слово сервера); ошибка - повтор с паузой или
--     окончательная. Аудит `media.archive.finish`.
--
-- Скан на вирусы (ClamAV), проверка типа по содержимому, предел 50 МБ (предел корзины и таблицы) и охрана адреса ссылки - в
-- одном серверном модуле src/lib/server/platform-wazzup-media.ts; база их не повторяет, а проверяет то, что может: форму
-- описания и наличие объекта.
-- Набор типов расширен ровно на audio/mp4 (аудио m4a с iPhone, чтобы его играл плеер в чате): в таблице вложений, в корзине
-- platform-whatsapp-media и в config.toml одновременно. Остальное неизвестное - application/octet-stream с именем файла.
--
-- Forward-only: повтор - a423_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- ============================================================

BEGIN;

DO $a423_guard$
BEGIN
  IF to_regprocedure('platform_private.wazzup_media_enqueue(uuid,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'a423_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.waha_media_object_bindings') IS NULL
    OR to_regclass('platform_private.waha_media_archive_work') IS NULL
    OR to_regclass('platform.communication_message_media') IS NULL
    OR to_regclass('platform_private.wazzup_event_projections') IS NULL
    OR to_regprocedure('platform_private.require_p2g_service()') IS NULL
    OR to_regprocedure('platform.grant_communication_media_download(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform.consume_communication_media_download_grant(uuid,uuid)') IS NULL
  THEN
    RAISE EXCEPTION 'a423_anchor_drift: the 062 / 325 objects this migration builds on are missing'
      USING ERRCODE = '55000';
  END IF;
END
$a423_guard$;

-- ---------------------------------------------------------------------------
-- a) Привязка: сессия `wazzup` и чат из цифр
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.waha_media_object_bindings
  DROP CONSTRAINT waha_media_object_bindings_waha_session_name_check,
  DROP CONSTRAINT waha_media_object_bindings_raw_chat_id_check,
  ADD CONSTRAINT waha_media_object_bindings_waha_session_name_check
    CHECK (waha_session_name IN ('evo-inbox', 'crm_primary', 'wazzup')),
  ADD CONSTRAINT waha_media_object_bindings_raw_chat_id_check
    CHECK (raw_chat_id ~ '^[0-9]+@c[.]us$' OR (waha_session_name = 'wazzup' AND raw_chat_id ~ '^[1-9][0-9]{6,14}$'));

-- Миграция 102 поставила на эту таблицу сторожа «пишется только crm_primary». Для привязок вложений он расширен ровно на одно
-- слово: crm_primary или wazzup; другие таблицы WAHA, их сторож и всё остальное не тронуты.
CREATE FUNCTION platform_private.enforce_media_binding_session_write()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.waha_session_name IS NOT NULL AND NEW.waha_session_name NOT IN ('crm_primary', 'wazzup') THEN
    RAISE EXCEPTION 'Only crm_primary or wazzup may be written as a media binding session' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION platform_private.enforce_media_binding_session_write()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
DROP TRIGGER enforce_crm_primary_waha_write ON platform_private.waha_media_object_bindings;
CREATE TRIGGER enforce_media_binding_session_write BEFORE INSERT OR UPDATE OF waha_session_name
  ON platform_private.waha_media_object_bindings
  FOR EACH ROW EXECUTE FUNCTION platform_private.enforce_media_binding_session_write();

-- Тип audio/mp4 (m4a): таблица вложений и корзина. Остальные виды и типы прежние (062).
ALTER TABLE platform.communication_message_media
  DROP CONSTRAINT communication_message_media_mime_type_check,
  DROP CONSTRAINT communication_message_media_archived_shape_check,
  ADD CONSTRAINT communication_message_media_mime_type_check CHECK (
    mime_type IS NULL
    OR mime_type IN ('application/octet-stream', 'application/pdf', 'image/gif', 'image/jpeg', 'image/png', 'image/webp',
      'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'video/mp4')),
  ADD CONSTRAINT communication_message_media_archived_shape_check CHECK (
    (
      archival_status = 'archived'
      AND mime_type IS NOT NULL AND file_name IS NOT NULL AND file_size_bytes IS NOT NULL AND archived_at IS NOT NULL
      AND (
        (media_kind = 'image' AND mime_type IN ('image/gif', 'image/jpeg', 'image/png', 'image/webp'))
        OR (media_kind = 'video' AND mime_type = 'video/mp4')
        OR (media_kind = 'audio' AND mime_type IN ('audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav'))
        OR (media_kind = 'pdf' AND mime_type = 'application/pdf')
        OR (media_kind = 'file' AND mime_type = 'application/octet-stream')
      )
    )
    OR (
      archival_status <> 'archived' AND media_kind = 'file'
      AND mime_type IS NULL AND file_name IS NULL AND file_size_bytes IS NULL AND archived_at IS NULL
    )
  );

DO $a423_bucket$
BEGIN
  -- Корзина, если она уже заведена, обязана быть ровно той, что описана в config.toml до этой миграции: иначе не чиним молча,
  -- а падаем. Если её нет (голый Postgres тестов), её заведёт config.toml уже с новым набором.
  IF to_regclass('storage.buckets') IS NOT NULL
    AND EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'platform-whatsapp-media') THEN
    IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'platform-whatsapp-media' AND NOT b.public
      AND b.file_size_limit = 52428800
      AND b.allowed_mime_types = ARRAY['application/octet-stream', 'application/pdf', 'image/gif', 'image/jpeg', 'image/png',
        'image/webp', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'video/mp4']) THEN
      RAISE EXCEPTION 'a423_whatsapp_media_bucket_drift' USING ERRCODE = '55000';
    END IF;
    UPDATE storage.buckets
    SET allowed_mime_types = ARRAY['application/octet-stream', 'application/pdf', 'image/gif', 'image/jpeg', 'image/png',
      'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'video/mp4']
    WHERE id = 'platform-whatsapp-media';
  END IF;
END
$a423_bucket$;

CREATE INDEX wazzup_event_projections_media_idx
  ON platform_private.wazzup_event_projections (organization_id, updated_at, event_id)
  WHERE state = 'projected' AND message_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- b) Дозавод очереди
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.wazzup_media_enqueue(p_organization_id UUID, p_limit INTEGER)
RETURNS INTEGER LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r RECORD;
  v_media UUID;
  v_binding UUID;
  v_hash TEXT;
  v_done INTEGER := 0;
BEGIN
  FOR r IN
    SELECT pr.event_id, pr.conversation_id, pr.message_id, e.raw_payload ->> 'chatId' AS chat_id,
      e.raw_payload ->> 'messageId' AS wazzup_message_id
    FROM platform_private.wazzup_event_projections AS pr
    JOIN platform_private.provider_webhook_events AS e
      ON e.organization_id = pr.organization_id AND e.id = pr.event_id
    WHERE pr.organization_id = p_organization_id
      AND pr.state = 'projected' AND pr.message_id IS NOT NULL AND pr.conversation_id IS NOT NULL
      AND pr.updated_at >= clock_timestamp() - INTERVAL '2 days'
      AND e.provider = 'wazzup' AND e.event_type = 'message'
      AND jsonb_typeof(e.raw_payload -> 'contentUri') = 'string'
      AND char_length(e.raw_payload ->> 'contentUri') BETWEEN 12 AND 2048
      AND lower(COALESCE(btrim(e.raw_payload ->> 'type'), '')) IN ('image', 'video', 'audio', 'document')
      AND jsonb_typeof(e.raw_payload -> 'chatId') = 'string' AND e.raw_payload ->> 'chatId' ~ '^[1-9][0-9]{6,14}$'
      AND jsonb_typeof(e.raw_payload -> 'messageId') = 'string'
      AND char_length(e.raw_payload ->> 'messageId') BETWEEN 1 AND 1000
      AND NOT EXISTS (
        SELECT 1 FROM platform_private.waha_media_object_bindings AS b
        WHERE b.organization_id = pr.organization_id AND b.communication_message_id = pr.message_id)
    ORDER BY pr.updated_at, pr.event_id
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 100))
    FOR UPDATE OF pr SKIP LOCKED
  LOOP
    v_media := gen_random_uuid();
    v_hash := encode(sha256(convert_to(gen_random_uuid()::TEXT || ':' || v_media::TEXT, 'UTF8')), 'hex');
    INSERT INTO platform.communication_message_media (id, organization_id, conversation_id, communication_message_id, ordinal,
      media_kind, archival_status)
    VALUES (v_media, p_organization_id, r.conversation_id, r.message_id, 0, 'file', 'pending');
    INSERT INTO platform_private.waha_media_object_bindings (organization_id, media_id, communication_message_id,
      source_webhook_event_id, waha_session_name, raw_chat_id, raw_message_id, bucket_id, object_name)
    VALUES (p_organization_id, v_media, r.message_id, r.event_id, 'wazzup', r.chat_id, r.wazzup_message_id,
      'platform-whatsapp-media', substr(v_hash, 1, 2) || '/' || substr(v_hash, 3))
    RETURNING id INTO v_binding;
    INSERT INTO platform_private.waha_media_archive_work (organization_id, media_id, object_binding_id, state)
    VALUES (p_organization_id, v_media, v_binding, 'pending');
    v_done := v_done + 1;
  END LOOP;
  RETURN v_done;
END
$$;

-- ---------------------------------------------------------------------------
-- c) Взять одну работу
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.claim_wazzup_media_fetch_v1(p_organization_id UUID, p_worker_ref TEXT, p_visibility_timeout_seconds INTEGER)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  w RECORD;
  v_attempt UUID := gen_random_uuid();
  v_lease TIMESTAMPTZ;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_worker_ref IS NULL OR btrim(p_worker_ref) = '' OR char_length(btrim(p_worker_ref)) > 200
    OR p_visibility_timeout_seconds IS NULL OR p_visibility_timeout_seconds NOT BETWEEN 1 AND 900 THEN
    RAISE EXCEPTION 'Valid organization, worker and visibility timeout are required' USING ERRCODE = '22023';
  END IF;

  PERFORM platform_private.wazzup_media_enqueue(p_organization_id, 20);

  -- Просроченные аренды Wazzup-вложений: повторить или (последняя попытка) окончательная ошибка.
  WITH expired AS (
    UPDATE platform_private.waha_media_archive_work AS work
    SET state = CASE WHEN work.attempt_count >= work.max_attempts THEN 'terminal_error' ELSE 'retryable_error' END::platform.communication_media_archival_status,
      available_at = statement_timestamp(), current_attempt_id = NULL, worker_ref = NULL, leased_at = NULL, lease_expires_at = NULL,
      last_error_code = 'lease_expired'
    FROM platform_private.waha_media_object_bindings AS b
    WHERE work.organization_id = p_organization_id AND work.state = 'processing' AND work.lease_expires_at <= clock_timestamp()
      AND b.organization_id = work.organization_id AND b.id = work.object_binding_id AND b.waha_session_name = 'wazzup'
    RETURNING work.media_id, work.state
  )
  UPDATE platform.communication_message_media AS media
  SET archival_status = expired.state
  FROM expired
  WHERE media.organization_id = p_organization_id AND media.id = expired.media_id;

  SELECT work.id AS work_id, work.media_id, work.attempt_count, work.max_attempts, b.object_name,
    e.raw_payload ->> 'contentUri' AS content_uri, lower(e.raw_payload ->> 'type') AS wazzup_type
  INTO w
  FROM platform_private.waha_media_archive_work AS work
  JOIN platform_private.waha_media_object_bindings AS b
    ON b.organization_id = work.organization_id AND b.id = work.object_binding_id AND b.media_id = work.media_id
  JOIN platform_private.provider_webhook_events AS e
    ON e.organization_id = b.organization_id AND e.id = b.source_webhook_event_id
  WHERE work.organization_id = p_organization_id AND b.waha_session_name = 'wazzup'
    AND work.state IN ('pending', 'retryable_error') AND work.available_at <= clock_timestamp()
    AND work.attempt_count < work.max_attempts
  ORDER BY work.available_at, work.created_at, work.id
  FOR UPDATE OF work SKIP LOCKED
  LIMIT 1;

  IF w.work_id IS NULL THEN
    RETURN jsonb_build_object('claimed', FALSE);
  END IF;

  v_lease := statement_timestamp() + make_interval(secs => p_visibility_timeout_seconds);
  UPDATE platform_private.waha_media_archive_work
  SET state = 'processing', attempt_count = attempt_count + 1, current_attempt_id = v_attempt, worker_ref = btrim(p_worker_ref),
    leased_at = statement_timestamp(), lease_expires_at = v_lease, last_error_code = NULL
  WHERE organization_id = p_organization_id AND id = w.work_id;
  UPDATE platform.communication_message_media SET archival_status = 'processing'
  WHERE organization_id = p_organization_id AND id = w.media_id;

  RETURN jsonb_build_object('claimed', TRUE, 'workId', w.work_id, 'attemptId', v_attempt, 'mediaId', w.media_id,
    'objectName', w.object_name, 'contentUri', w.content_uri, 'wazzupType', w.wazzup_type,
    'attemptNumber', w.attempt_count + 1, 'maxAttempts', w.max_attempts, 'leaseExpiresAt', v_lease);
END
$$;

-- ---------------------------------------------------------------------------
-- d) Закончить работу
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.finish_wazzup_media_fetch_v1(p_organization_id UUID, p_work_id UUID, p_attempt_id UUID, p_outcome TEXT,
  p_error_code TEXT, p_media_kind TEXT, p_mime_type TEXT, p_file_name TEXT, p_size_bytes BIGINT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  work_row RECORD;
  stored RECORD;
  v_code TEXT := NULLIF(lower(btrim(p_error_code)), '');
  v_kind TEXT := NULLIF(lower(btrim(p_media_kind)), '');
  v_mime TEXT := NULLIF(lower(btrim(p_mime_type)), '');
  v_name TEXT := NULLIF(btrim(p_file_name), '');
  v_outcome TEXT;
  result JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_work_id IS NULL OR p_attempt_id IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('archived', 'retryable_error', 'terminal_error') THEN
    RAISE EXCEPTION 'Valid media finish identity and outcome are required' USING ERRCODE = '22023';
  END IF;
  IF p_outcome = 'archived' THEN
    IF v_code IS NOT NULL OR v_kind IS NULL OR v_mime IS NULL OR v_name IS NULL OR char_length(v_name) > 255
      OR octet_length(v_name) > 1024 OR v_name ~ '[[:cntrl:]/\\]' OR p_size_bytes IS NULL OR p_size_bytes NOT BETWEEN 1 AND 52428800
      OR NOT (
        (v_kind = 'image' AND v_mime IN ('image/gif', 'image/jpeg', 'image/png', 'image/webp'))
        OR (v_kind = 'video' AND v_mime = 'video/mp4')
        OR (v_kind = 'audio' AND v_mime IN ('audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav'))
        OR (v_kind = 'pdf' AND v_mime = 'application/pdf')
        OR (v_kind = 'file' AND v_mime = 'application/octet-stream')
      ) THEN
      RAISE EXCEPTION 'Archived media requires one safe, internally consistent descriptor' USING ERRCODE = '22023';
    END IF;
  ELSIF v_code IS NULL OR v_code !~ '^[a-z0-9][a-z0-9._-]{0,99}$' OR v_kind IS NOT NULL OR v_mime IS NOT NULL OR v_name IS NOT NULL
    OR p_size_bytes IS NOT NULL THEN
    RAISE EXCEPTION 'Failed media finish requires only one bounded safe error code' USING ERRCODE = '22023';
  END IF;

  SELECT work.id, work.media_id, work.state, work.attempt_count, work.max_attempts, work.current_attempt_id, work.lease_expires_at,
    b.bucket_id, b.object_name
  INTO work_row
  FROM platform_private.waha_media_archive_work AS work
  JOIN platform_private.waha_media_object_bindings AS b
    ON b.organization_id = work.organization_id AND b.id = work.object_binding_id AND b.media_id = work.media_id
  WHERE work.organization_id = p_organization_id AND work.id = p_work_id AND b.waha_session_name = 'wazzup'
  FOR UPDATE OF work;
  IF NOT FOUND OR work_row.state <> 'processing' OR work_row.current_attempt_id <> p_attempt_id
    OR work_row.lease_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Media work lease is unavailable or no longer valid' USING ERRCODE = '55000';
  END IF;

  v_outcome := CASE WHEN p_outcome = 'retryable_error' AND work_row.attempt_count >= work_row.max_attempts
    THEN 'terminal_error' ELSE p_outcome END;

  IF v_outcome = 'archived' THEN
    SELECT o.metadata INTO stored FROM storage.objects AS o
    WHERE o.bucket_id = work_row.bucket_id AND o.name = work_row.object_name;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Exact private media Storage object is missing' USING ERRCODE = '55000';
    END IF;
    IF stored.metadata ->> 'size' IS NULL OR stored.metadata ->> 'size' !~ '^[0-9]+$' OR (stored.metadata ->> 'size')::BIGINT <> p_size_bytes THEN
      RAISE EXCEPTION 'Exact private media Storage object size attestation is unavailable' USING ERRCODE = '55000';
    END IF;
    IF lower(COALESCE(stored.metadata ->> 'mimetype', '')) <> v_mime THEN
      RAISE EXCEPTION 'Exact private media Storage object MIME attestation is unavailable' USING ERRCODE = '55000';
    END IF;
  END IF;

  result := jsonb_build_object('workId', p_work_id, 'mediaId', work_row.media_id, 'state', v_outcome);

  UPDATE platform_private.waha_media_archive_work
  SET state = v_outcome::platform.communication_media_archival_status,
    available_at = CASE WHEN v_outcome = 'retryable_error'
      THEN statement_timestamp() + make_interval(secs => LEAST(300, 60 * work_row.attempt_count)) ELSE available_at END,
    current_attempt_id = NULL, worker_ref = NULL, leased_at = NULL, lease_expires_at = NULL, last_error_code = v_code
  WHERE organization_id = p_organization_id AND id = p_work_id;

  UPDATE platform.communication_message_media
  SET media_kind = CASE WHEN v_outcome = 'archived' THEN v_kind::platform.communication_media_kind ELSE 'file'::platform.communication_media_kind END,
    mime_type = CASE WHEN v_outcome = 'archived' THEN v_mime END,
    file_name = CASE WHEN v_outcome = 'archived' THEN v_name END,
    file_size_bytes = CASE WHEN v_outcome = 'archived' THEN p_size_bytes END,
    archival_status = v_outcome::platform.communication_media_archival_status,
    archived_at = CASE WHEN v_outcome = 'archived' THEN statement_timestamp() END
  WHERE organization_id = p_organization_id AND id = work_row.media_id;

  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
    resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'service', NULL, 'service:platform-wazzup-media', 'media.archive.finish', 'communication_media',
    work_row.media_id, jsonb_build_object('state', 'processing'), result,
    'Finished one leased private Wazzup media archive attempt', gen_random_uuid());
  RETURN result;
END
$$;

-- ---------------------------------------------------------------------------
-- Права: закрыто для всех, кроме service_role (две функции platform.*)
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.wazzup_media_enqueue(UUID, INTEGER),
  platform.claim_wazzup_media_fetch_v1(UUID, TEXT, INTEGER),
  platform.finish_wazzup_media_fetch_v1(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  platform.claim_wazzup_media_fetch_v1(UUID, TEXT, INTEGER),
  platform.finish_wazzup_media_fetch_v1(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT)
TO service_role;

COMMENT ON FUNCTION platform_private.wazzup_media_enqueue(UUID, INTEGER) IS
  '423: creates the pending media row, private binding and work item for projected Wazzup media messages of the last 2 days.';
COMMENT ON FUNCTION platform.claim_wazzup_media_fetch_v1(UUID, TEXT, INTEGER) IS
  '423: service-only lease of one Wazzup media download; returns the provider link to the server fetcher only.';
COMMENT ON FUNCTION platform.finish_wazzup_media_fetch_v1(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT) IS
  '423: service-only finish; archived requires the exact Storage object with the same size and type.';

COMMIT;
