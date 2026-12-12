-- 437: «Командный чат» - вложения и голосовые (решение владельца 11.12.2026: отправка файлов и голосовых между
-- сотрудниками, PDF и фото в окне).
--
-- Что делает (всё аддитивно, 141/223/225/227 не меняются кроме двух мест, названных ниже):
--   1. Приватная корзина `platform-team-chat-files` (25 МиБ, список типов ниже) + RESTRICTIVE-политика «пишет только сервер»
--      (как 271 и 390): браузер в Storage не пишет и не читает, байты кладёт наш серверный обработчик после проверки ClamAV
--      (тот же clamd, что у документов, чеков и WhatsApp), а читает по короткой подписанной ссылке.
--   2. Таблица `platform.team_chat_attachments`: строка на вложение - вид (file | image | pdf | voice), имя, тип, размер,
--      длительность голосового, ключ объекта, отпечаток SHA-256 и след проверки антивирусом. RLS включён и принудителен,
--      прямых грантов нет: читают и пишут только функции ниже.
--   3. Загрузка в три шага (шаблон «Файлов компании»): `team_chat_attachment_reserve_v1` (сотрудник канала; база сама
--      называет объект) -> сервер сканирует и кладёт байты -> `team_chat_attachment_confirm_v1` (только service_role;
--      ставит «готово» и отпечаток). Готовое вложение прикрепляется к сообщению ОДИН раз, и только его автором.
--   4. `team_chat_post_v3`: то же сообщение, что `post_v2` (цитата, упоминания, чековый приём по request_id), плюс
--      `attachmentIds` (до 5 готовых вложений того же канала) и пустой текст, если вложение есть. `post_v2` остаётся.
--   5. `team_chat_attachment_download_v1`: проверка «этот человек читает этот канал, сообщение не удалено» в самой базе;
--      подписывает ссылку серверный маршрут `/api/v3/team-chat-attachments/<id>`.
--   6. `platform_private.team_chat_message_json` отдаёт `attachments` (пустой список без вложений), поэтому их видят
--      прежние читатели (v1 страница и changes, flat-лента v2) без правок; у удалённого сообщения вложений нет.
--   7. У сообщения появляется `has_attachments`; проверка «текст не пустой» разрешает пустой текст только с ним.
--
-- Предел 26214400 байт, список типов и 5 минут голосового - одна константа src/lib/team-chat-attachment-limits.ts;
-- равенство SQL, config.toml и модуля проверяет tests/team-chat-attachment-limits.test.mjs.
--
-- Безопасно для production: только новые объекты; у `team_chat_messages` один новый столбец с постоянным значением по
-- умолчанию и замена одной проверки (таблица мала). Применение в production - отдельный gate владельца. Повторный запуск
-- отказывает: a437_already_applied (55000).
BEGIN;

DO $a437_anchor$
BEGIN
  IF to_regclass('platform.team_chat_messages') IS NULL
    OR to_regclass('platform_private.team_chat_receipts') IS NULL
    OR to_regclass('platform_private.team_chat_quotes') IS NULL
    OR to_regclass('storage.buckets') IS NULL
    OR to_regclass('storage.objects') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL
    OR to_regprocedure('platform_private.team_chat_can_access(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.team_chat_message_json(platform.team_chat_messages)') IS NULL
    OR to_regprocedure('platform.team_chat_post_v2(uuid,text,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'a437_anchor_drift: the objects this migration builds on are missing' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform.team_chat_attachments') IS NOT NULL
    OR to_regprocedure('platform.team_chat_post_v3(uuid,text,uuid,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'a437_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a437_anchor$;

-- ---------------------------------------------------------------------------
-- 1. Корзина и политика. Список и порядок - TEAM_CHAT_ATTACHMENT_MIME_TYPES.
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('platform-team-chat-files', 'platform-team-chat-files', FALSE, 26214400, ARRAY[
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav'])
ON CONFLICT (id) DO NOTHING;
DO $a437_bucket$
BEGIN
  -- Корзина могла существовать до миграции с другими настройками: тогда не чиним молча, а падаем.
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'platform-team-chat-files' AND b.name = 'platform-team-chat-files'
    AND NOT b.public AND b.file_size_limit = 26214400 AND cardinality(b.allowed_mime_types) = 18
    AND b.allowed_mime_types @> ARRAY['application/pdf', 'image/png', 'audio/webm', 'audio/mp4']) THEN
    RAISE EXCEPTION 'a437_team_chat_bucket_drift' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
    AND p.policyname = 'team_chat_files_server_only') THEN
    -- Даже более широкая политика объектов не даст браузеру положить, прочитать или перечислить вложения чата.
    CREATE POLICY team_chat_files_server_only ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated
      USING (bucket_id <> 'platform-team-chat-files') WITH CHECK (bucket_id <> 'platform-team-chat-files');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
    AND p.policyname = 'team_chat_files_server_only' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL'
    AND p.roles @> ARRAY['anon', 'authenticated']::NAME[]) THEN
    RAISE EXCEPTION 'a437_team_chat_bucket_policy_drift' USING ERRCODE = '55000';
  END IF;
END
$a437_bucket$;

-- ---------------------------------------------------------------------------
-- 2. Сообщение без текста допустимо только с вложением.
-- ---------------------------------------------------------------------------
ALTER TABLE platform.team_chat_messages ADD COLUMN has_attachments BOOLEAN NOT NULL DEFAULT FALSE;
DO $a437_check$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT conname FROM pg_catalog.pg_constraint
    WHERE conrelid = 'platform.team_chat_messages'::REGCLASS AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%btrim(body)%' LOOP
    EXECUTE format('ALTER TABLE platform.team_chat_messages DROP CONSTRAINT %I', c.conname);
  END LOOP;
END
$a437_check$;
ALTER TABLE platform.team_chat_messages ADD CONSTRAINT team_chat_messages_body_or_attachment_check CHECK (
  (deleted_at IS NULL AND (btrim(body) <> '' OR has_attachments))
  OR (deleted_at IS NOT NULL AND body = '' AND cardinality(mentioned_membership_ids) = 0));

-- ---------------------------------------------------------------------------
-- 3. Таблица вложений.
-- ---------------------------------------------------------------------------
CREATE TABLE platform.team_chat_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  channel_key TEXT NOT NULL CHECK (channel_key IN ('general', 'sales', 'admissions')),
  uploader_membership_id UUID NOT NULL,
  request_id UUID NOT NULL,
  message_id UUID,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'ready', 'attached')),
  kind TEXT NOT NULL CHECK (kind IN ('file', 'image', 'pdf', 'voice')),
  file_name TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200 AND file_name !~ '[[:cntrl:]]'),
  mime_type TEXT NOT NULL CHECK (mime_type IN (
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'text/plain', 'text/csv',
    'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav')),
  byte_size BIGINT NOT NULL CHECK (byte_size BETWEEN 1 AND 26214400),
  duration_ms INTEGER,
  object_name TEXT NOT NULL UNIQUE CHECK (object_name ~ '^[0-9a-f]{2}/[0-9a-f]{62}$'),
  sha256_hex TEXT CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
  scan_engine TEXT,
  scan_engine_version TEXT,
  scan_signature_version TEXT,
  scanned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  ready_at TIMESTAMPTZ,
  attached_at TIMESTAMPTZ,
  UNIQUE (organization_id, uploader_membership_id, request_id),
  FOREIGN KEY (organization_id, uploader_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id),
  FOREIGN KEY (organization_id, channel_key, message_id)
    REFERENCES platform.team_chat_messages(organization_id, channel_key, id),
  CHECK ((kind = 'pdf') = (mime_type = 'application/pdf')),
  CHECK ((kind = 'image') = (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif'))),
  CHECK (kind <> 'voice' OR mime_type LIKE 'audio/%'),
  CHECK ((kind = 'voice' AND duration_ms BETWEEN 1 AND 300000) OR (kind <> 'voice' AND duration_ms IS NULL)),
  CHECK ((status = 'reserved' AND sha256_hex IS NULL AND ready_at IS NULL AND message_id IS NULL AND attached_at IS NULL)
    OR (status = 'ready' AND sha256_hex IS NOT NULL AND scan_engine = 'ClamAV' AND scanned_at IS NOT NULL
      AND ready_at IS NOT NULL AND message_id IS NULL AND attached_at IS NULL)
    OR (status = 'attached' AND sha256_hex IS NOT NULL AND ready_at IS NOT NULL AND message_id IS NOT NULL AND attached_at IS NOT NULL))
);
CREATE INDEX team_chat_attachments_message_idx ON platform.team_chat_attachments (organization_id, channel_key, message_id)
  WHERE message_id IS NOT NULL;
CREATE INDEX team_chat_attachments_open_idx ON platform.team_chat_attachments (organization_id, uploader_membership_id, created_at)
  WHERE status <> 'attached';
ALTER TABLE platform.team_chat_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.team_chat_attachments FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform.team_chat_attachments FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
COMMENT ON TABLE platform.team_chat_attachments IS
  'Staff chat attachments: bytes live only in the private bucket platform-team-chat-files; rows are read and written by validated functions only.';

CREATE FUNCTION platform_private.team_chat_attachment_json(p_attachment platform.team_chat_attachments)
RETURNS JSONB LANGUAGE SQL IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', p_attachment.id, 'kind', p_attachment.kind, 'fileName', p_attachment.file_name,
    'mimeType', p_attachment.mime_type, 'byteSize', p_attachment.byte_size, 'durationMs', p_attachment.duration_ms)
$$;

-- ---------------------------------------------------------------------------
-- 4. Прежние читатели получают `attachments` (v1 страница и changes, flat-лента v2 строят строки этой функцией).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.team_chat_message_json(p_message platform.team_chat_messages)
RETURNS JSONB LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', p_message.id, 'channelKey', p_message.channel_key,
    'sequence', p_message.sequence_id::TEXT,
    'authorMembershipId', p_message.author_membership_id,
    'authorName', p.display_name, 'body', p_message.body,
    'parentMessageId', p_message.parent_message_id,
    'mentionedMembershipIds', p_message.mentioned_membership_ids,
    'version', p_message.version::TEXT, 'createdAt', p_message.created_at,
    'editedAt', p_message.edited_at, 'deletedAt', p_message.deleted_at,
    'replyCount', (SELECT count(*) FROM platform.team_chat_messages r
      WHERE r.organization_id = p_message.organization_id
        AND r.channel_key = p_message.channel_key AND r.parent_message_id = p_message.id),
    'attachments', CASE WHEN p_message.deleted_at IS NOT NULL OR NOT p_message.has_attachments THEN '[]'::JSONB
      ELSE coalesce((SELECT jsonb_agg(platform_private.team_chat_attachment_json(a) ORDER BY a.created_at, a.id)
        FROM platform.team_chat_attachments a
        WHERE a.organization_id = p_message.organization_id AND a.channel_key = p_message.channel_key
          AND a.message_id = p_message.id AND a.status = 'attached'), '[]'::JSONB) END
  ) FROM platform.organization_memberships m
    JOIN platform.profiles p ON p.id = m.profile_id
    WHERE m.id = p_message.author_membership_id AND m.organization_id = p_message.organization_id
$$;

-- ---------------------------------------------------------------------------
-- 5. Шаг 1: резерв. Только сотрудник, который читает этот канал; объект называет база.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.team_chat_attachment_reserve_v1(
  p_organization_id UUID, p_channel_key TEXT, p_request_id UUID, p_input JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  existing platform.team_chat_attachments;
  created platform.team_chat_attachments;
  v_kind TEXT;
  v_mime TEXT;
  v_name TEXT;
  v_size BIGINT;
  v_duration INTEGER;
  v_hex TEXT;
BEGIN
  SELECT * INTO actor FROM platform.current_actor_authority();
  IF actor.membership_id IS NULL
    OR actor.organization_id IS DISTINCT FROM p_organization_id
    OR platform_private.team_chat_can_access(p_organization_id, p_channel_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'team_chat_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_channel_key IS NULL OR p_input IS NULL OR jsonb_typeof(p_input) <> 'object'
    OR NOT (p_input ?& ARRAY['fileName', 'mimeType', 'byteSize', 'kind', 'durationMs'])
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_input) k
      WHERE k NOT IN ('fileName', 'mimeType', 'byteSize', 'kind', 'durationMs')) THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_input -> 'fileName') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_input -> 'mimeType') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_input -> 'kind') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_input -> 'byteSize') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_input -> 'durationMs') NOT IN ('number', 'null') THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  v_name := btrim(p_input ->> 'fileName');
  v_mime := p_input ->> 'mimeType';
  v_kind := p_input ->> 'kind';
  IF char_length(v_name) NOT BETWEEN 1 AND 200 OR v_name ~ '[[:cntrl:]]' OR (p_input ->> 'byteSize') !~ '^[1-9][0-9]{0,9}$'
    OR v_mime NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'text/plain', 'text/csv',
      'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav')
    OR v_kind NOT IN ('file', 'image', 'pdf', 'voice') THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  v_size := (p_input ->> 'byteSize')::BIGINT;
  IF v_size NOT BETWEEN 1 AND 26214400 THEN RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023'; END IF;
  -- Вид обязан совпасть с типом: PDF только как pdf, фото только как image, голосовое - только звук.
  IF (v_kind = 'pdf') <> (v_mime = 'application/pdf')
    OR (v_kind = 'image') <> (v_mime IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif'))
    OR (v_kind = 'voice' AND v_mime NOT LIKE 'audio/%') THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'voice' THEN
    IF jsonb_typeof(p_input -> 'durationMs') <> 'number' OR (p_input ->> 'durationMs') !~ '^[1-9][0-9]{0,5}$' THEN
      RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
    END IF;
    v_duration := (p_input ->> 'durationMs')::INTEGER;
    IF v_duration > 300000 THEN RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023'; END IF;
  ELSIF jsonb_typeof(p_input -> 'durationMs') <> 'null' THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    'team-chat-attachment:' || actor.membership_id::TEXT || ':' || p_request_id::TEXT, 0));
  SELECT * INTO existing FROM platform.team_chat_attachments a
    WHERE a.organization_id = p_organization_id AND a.uploader_membership_id = actor.membership_id
      AND a.request_id = p_request_id;
  IF FOUND THEN
    IF existing.channel_key <> p_channel_key OR existing.file_name <> v_name OR existing.mime_type <> v_mime
      OR existing.byte_size <> v_size OR existing.kind <> v_kind OR existing.duration_ms IS DISTINCT FROM v_duration THEN
      RAISE EXCEPTION 'team_chat_request_conflict' USING ERRCODE = '40001';
    END IF;
    RETURN platform_private.team_chat_attachment_json(existing)
      || jsonb_build_object('status', existing.status, 'objectName', existing.object_name,
        'bucketId', 'platform-team-chat-files', 'channelKey', existing.channel_key);
  END IF;
  -- Неприкреплённые загрузки одного человека за час ограничены: нельзя забить корзину ненужными файлами.
  IF (SELECT count(*) FROM platform.team_chat_attachments a
    WHERE a.organization_id = p_organization_id AND a.uploader_membership_id = actor.membership_id
      AND a.status <> 'attached' AND a.created_at > clock_timestamp() - INTERVAL '1 hour') >= 40 THEN
    RAISE EXCEPTION 'team_chat_attachment_quota' USING ERRCODE = '53400';
  END IF;
  v_hex := replace(gen_random_uuid()::TEXT || gen_random_uuid()::TEXT, '-', '');
  INSERT INTO platform.team_chat_attachments (organization_id, channel_key, uploader_membership_id, request_id,
    kind, file_name, mime_type, byte_size, duration_ms, object_name)
  VALUES (p_organization_id, p_channel_key, actor.membership_id, p_request_id,
    v_kind, v_name, v_mime, v_size, v_duration, substr(v_hex, 1, 2) || '/' || substr(v_hex, 3, 62))
  RETURNING * INTO created;
  RETURN platform_private.team_chat_attachment_json(created)
    || jsonb_build_object('status', created.status, 'objectName', created.object_name,
      'bucketId', 'platform-team-chat-files', 'channelKey', created.channel_key);
END $$;

-- ---------------------------------------------------------------------------
-- 6. Шаг 3: «готово». Только доверенный сервер, после проверки ClamAV и загрузки байтов.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.team_chat_attachment_confirm_v1(
  p_attachment_id UUID, p_sha256 TEXT, p_scan JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE row platform.team_chat_attachments;
BEGIN
  -- Доверенная служебная личность проверяется до любого чтения строки: вложение не становится оракулом.
  IF (SELECT auth.jwt() ->> 'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'team_chat_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_attachment_id IS NULL OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$'
    OR p_scan IS NULL OR jsonb_typeof(p_scan) <> 'object'
    OR NOT (p_scan ?& ARRAY['engine', 'engineVersion', 'signatureVersion', 'scannedAt'])
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_scan) k
      WHERE k NOT IN ('engine', 'engineVersion', 'signatureVersion', 'scannedAt'))
    OR p_scan ->> 'engine' IS DISTINCT FROM 'ClamAV'
    OR coalesce(p_scan ->> 'engineVersion', '') !~ '^[0-9][0-9A-Za-z.+~-]{0,63}$'
    OR coalesce(p_scan ->> 'signatureVersion', '') !~ '^[1-9][0-9]{0,18}$'
    OR coalesce(p_scan ->> 'scannedAt', '') !~ '^\d{4}-\d{2}-\d{2}T' THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO row FROM platform.team_chat_attachments a WHERE a.id = p_attachment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'team_chat_not_found' USING ERRCODE = 'P0002'; END IF;
  IF row.status = 'reserved' THEN
    UPDATE platform.team_chat_attachments SET status = 'ready', sha256_hex = p_sha256, scan_engine = 'ClamAV',
      scan_engine_version = p_scan ->> 'engineVersion', scan_signature_version = p_scan ->> 'signatureVersion',
      scanned_at = (p_scan ->> 'scannedAt')::TIMESTAMPTZ, ready_at = clock_timestamp()
    WHERE id = row.id RETURNING * INTO row;
  ELSIF row.sha256_hex IS DISTINCT FROM p_sha256 THEN
    -- Повтор того же шага допустим, другой файл под тем же вложением - нет.
    RAISE EXCEPTION 'team_chat_request_conflict' USING ERRCODE = '40001';
  END IF;
  RETURN platform_private.team_chat_attachment_json(row) || jsonb_build_object('status', row.status);
END $$;

-- ---------------------------------------------------------------------------
-- 7. Публикация сообщения с вложениями. Копия логики post_v2 с двумя отличиями: `attachmentIds` и пустой текст
--    при наличии вложения. Квитанция без вложений совпадает с квитанцией post_v2.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.team_chat_post_v3(
  p_organization_id UUID, p_channel_key TEXT, p_request_id UUID, p_input JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  msg platform.team_chat_messages;
  target platform.team_chat_messages;
  receipt platform_private.team_chat_receipts;
  root_id UUID;
  quote_id UUID;
  mentions UUID[] := '{}';
  attachment_ids UUID[] := '{}';
  recipient UUID;
  text_body TEXT;
  canonical_input JSONB;
  result JSONB;
BEGIN
  SELECT * INTO actor FROM platform.current_actor_authority();
  IF actor.membership_id IS NULL
    OR actor.organization_id IS DISTINCT FROM p_organization_id
    OR platform_private.team_chat_can_access(p_organization_id, p_channel_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'team_chat_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_channel_key IS NULL
    OR p_channel_key NOT IN ('general', 'sales', 'admissions')
    OR p_input IS NULL OR jsonb_typeof(p_input) <> 'object' THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT (p_input ?& ARRAY['body', 'quoteMessageId', 'mentionedMembershipIds'])
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_input) k
      WHERE k NOT IN ('body', 'quoteMessageId', 'mentionedMembershipIds', 'attachmentIds')) THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  -- Те же пространства замков и порядок, что у v1 и v2.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'team-chat-request:' || actor.membership_id::TEXT || ':' || p_request_id::TEXT, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'team-chat:' || p_organization_id::TEXT || ':' || p_channel_key, 0));
  IF platform_private.team_chat_can_access(p_organization_id, p_channel_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'team_chat_forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_input ? 'attachmentIds' THEN
    IF jsonb_typeof(p_input -> 'attachmentIds') <> 'array'
      OR jsonb_array_length(p_input -> 'attachmentIds') > 5
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_input -> 'attachmentIds') v
        WHERE jsonb_typeof(v) <> 'string'
          OR (v #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') THEN
      RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(array_agg(DISTINCT v::UUID ORDER BY v::UUID), '{}') INTO attachment_ids
      FROM jsonb_array_elements_text(p_input -> 'attachmentIds') v;
    IF cardinality(attachment_ids) <> jsonb_array_length(p_input -> 'attachmentIds') THEN
      RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
    END IF;
  END IF;
  canonical_input := (p_input - 'attachmentIds') || jsonb_build_object(
    'schemaVersion', 2, 'operation', 'post', 'channelKey', p_channel_key);
  IF cardinality(attachment_ids) > 0 THEN
    canonical_input := canonical_input || jsonb_build_object('attachmentIds', to_jsonb(attachment_ids));
  END IF;
  SELECT * INTO receipt FROM platform_private.team_chat_receipts r
    WHERE r.organization_id = p_organization_id AND r.actor_membership_id = actor.membership_id
      AND r.request_id = p_request_id;
  IF FOUND THEN
    IF receipt.input IS DISTINCT FROM canonical_input THEN
      RAISE EXCEPTION 'team_chat_request_conflict' USING ERRCODE = '40001';
    END IF;
    RETURN receipt.result;
  END IF;

  text_body := btrim(p_input ->> 'body');
  IF jsonb_typeof(p_input -> 'body') IS DISTINCT FROM 'string'
    OR char_length(text_body) NOT BETWEEN (CASE WHEN cardinality(attachment_ids) > 0 THEN 0 ELSE 1 END) AND 8000
    OR char_length(p_input ->> 'body') > 8000
    OR (p_input ->> 'body') ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_input -> 'mentionedMembershipIds') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_input -> 'mentionedMembershipIds') > 20
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_input -> 'mentionedMembershipIds') v
      WHERE jsonb_typeof(v) <> 'string'
        OR (v #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(array_agg(DISTINCT v::UUID), '{}') INTO mentions
    FROM jsonb_array_elements_text(p_input -> 'mentionedMembershipIds') v;
  FOREACH recipient IN ARRAY mentions LOOP
    IF NOT EXISTS (
      SELECT 1 FROM platform.organization_memberships m
      JOIN platform.profiles p ON p.id = m.profile_id
      WHERE m.organization_id = p_organization_id AND m.id = recipient
        AND platform_private.staff_can_access(p_organization_id, m.id,
          'team.chat.' || p_channel_key, 'organization', p_organization_id)
    ) THEN RAISE EXCEPTION 'team_chat_recipient_forbidden' USING ERRCODE = '42501'; END IF;
  END LOOP;

  IF p_input -> 'quoteMessageId' <> 'null'::JSONB THEN
    IF jsonb_typeof(p_input -> 'quoteMessageId') <> 'string'
      OR (p_input ->> 'quoteMessageId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'team_chat_invalid' USING ERRCODE = '22023';
    END IF;
    quote_id := (p_input ->> 'quoteMessageId')::UUID;
    SELECT * INTO target FROM platform.team_chat_messages m
      WHERE m.organization_id = p_organization_id AND m.channel_key = p_channel_key AND m.id = quote_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'team_chat_not_found' USING ERRCODE = 'P0002'; END IF;
    root_id := coalesce(target.parent_message_id, target.id);
    IF NOT EXISTS (SELECT 1 FROM platform.team_chat_messages m
      WHERE m.organization_id = p_organization_id AND m.channel_key = p_channel_key
        AND m.id = root_id AND m.parent_message_id IS NULL) THEN
      RAISE EXCEPTION 'team_chat_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  -- Вложения: готовые, этого канала, свои, ещё не прикреплённые. Строки блокируются до вставки сообщения.
  IF cardinality(attachment_ids) > 0 THEN
    IF (SELECT count(*) FROM (
      SELECT a.id FROM platform.team_chat_attachments a
      WHERE a.id = ANY(attachment_ids) AND a.organization_id = p_organization_id AND a.channel_key = p_channel_key
        AND a.uploader_membership_id = actor.membership_id AND a.status = 'ready' AND a.message_id IS NULL
      ORDER BY a.id FOR UPDATE) locked) <> cardinality(attachment_ids) THEN
      RAISE EXCEPTION 'team_chat_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  INSERT INTO platform.team_chat_messages
    (organization_id, channel_key, author_membership_id, body, parent_message_id, mentioned_membership_ids, has_attachments)
  VALUES (p_organization_id, p_channel_key, actor.membership_id, text_body, root_id, mentions, cardinality(attachment_ids) > 0)
    RETURNING * INTO msg;
  IF cardinality(attachment_ids) > 0 THEN
    UPDATE platform.team_chat_attachments a SET status = 'attached', message_id = msg.id, attached_at = clock_timestamp()
      WHERE a.id = ANY(attachment_ids);
  END IF;
  IF quote_id IS NOT NULL THEN
    INSERT INTO platform_private.team_chat_quotes VALUES (p_organization_id, p_channel_key, msg.id, quote_id);
  END IF;
  result := jsonb_build_object(
    'schemaVersion', 2, 'requestId', p_request_id, 'channelKey', p_channel_key,
    'operation', 'post', 'messageId', msg.id, 'version', msg.version::TEXT,
    'quoteMessageId', quote_id, 'rootParentMessageId', root_id);
  INSERT INTO platform_private.team_chat_changes (organization_id, channel_key, message_id)
    VALUES (p_organization_id, p_channel_key, msg.id);
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal,
    action, resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT,
    'team.chat.post', 'team_chat_message', msg.id,
    jsonb_build_object('version', NULL::BIGINT), result, 'Staff chat post', p_request_id);
  PERFORM realtime.send(jsonb_build_object('refresh', true), 'invalidate',
    'team-chat:' || p_organization_id::TEXT || ':' || p_channel_key, true);
  INSERT INTO platform_private.team_chat_receipts
    VALUES (p_organization_id, actor.membership_id, p_request_id, canonical_input, result);
  RETURN result;
END $$;

-- ---------------------------------------------------------------------------
-- 8. Чтение: «этот человек читает этот канал, сообщение живо». Подписывает ссылку серверный маршрут.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.team_chat_attachment_download_v1(p_organization_id UUID, p_attachment_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; row platform.team_chat_attachments;
BEGIN
  SELECT * INTO actor FROM platform.current_actor_authority();
  IF actor.membership_id IS NULL OR actor.organization_id IS DISTINCT FROM p_organization_id OR p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'team_chat_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO row FROM platform.team_chat_attachments a
    WHERE a.id = p_attachment_id AND a.organization_id = p_organization_id;
  -- Чужой канал и несуществующее вложение отвечают одинаково: по ответу нельзя угадать чужие идентификаторы.
  IF NOT FOUND OR platform_private.team_chat_can_access(p_organization_id, row.channel_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'team_chat_forbidden' USING ERRCODE = '42501';
  END IF;
  IF row.status <> 'attached' OR NOT EXISTS (SELECT 1 FROM platform.team_chat_messages m
    WHERE m.organization_id = row.organization_id AND m.channel_key = row.channel_key
      AND m.id = row.message_id AND m.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'team_chat_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('bucketId', 'platform-team-chat-files', 'objectName', row.object_name,
    'fileName', row.file_name, 'mimeType', row.mime_type, 'expiresInSeconds', 60);
END $$;

-- ---------------------------------------------------------------------------
-- 9. Доступ.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION platform_private.team_chat_attachment_json(platform.team_chat_attachments),
  platform.team_chat_attachment_reserve_v1(UUID, TEXT, UUID, JSONB),
  platform.team_chat_attachment_confirm_v1(UUID, TEXT, JSONB),
  platform.team_chat_post_v3(UUID, TEXT, UUID, JSONB),
  platform.team_chat_attachment_download_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.team_chat_attachment_reserve_v1(UUID, TEXT, UUID, JSONB),
  platform.team_chat_post_v3(UUID, TEXT, UUID, JSONB),
  platform.team_chat_attachment_download_v1(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION platform.team_chat_attachment_confirm_v1(UUID, TEXT, JSONB) TO service_role;

COMMENT ON FUNCTION platform.team_chat_post_v3(UUID, TEXT, UUID, JSONB) IS
  'team_chat_post_v2 plus attachmentIds (up to 5 ready attachments of the same channel, own, unattached); empty body only with attachments.';
COMMIT;
