-- Пакеты быстрых ответов в ночном режиме (план правок агентов 01.01.2027, §4.2 п. 5), часть 1: разрешение администратора,
-- список для агента и снимок файлов в решении. Сама доставка — следующая миграция. Номер временный: окончательный даёт
-- ведущая сессия при слиянии.
--
-- Что добавляет:
--   * разрешение «этот общий пакет можно слать в ночном автоответе» (по умолчанию нет), привязанное к содержимому пакета:
--     изменили текст или файлы — разрешение не действует, пока администратор не разрешит снова. Личные пакеты не слать;
--   * агент видит только разрешённые пакеты и называет выбранный в решении; база сама проверяет его и записывает снимок
--     файлов (имя, размер, как уйдёт) частями решения. Этот чат за одну ночь получает пакет не больше одного раза;
--   * журнал показывает канал, модель, версию правил и части; утренняя сводка — сколько частей пакета ушло.
--
-- Пока доставки нет, ничего не отправляется: части только записываются. Forward-only.

BEGIN;

DO $a530_guard$
BEGIN
  IF to_regclass('platform_private.ai_autosend_parts') IS NOT NULL THEN
    RAISE EXCEPTION 'a530_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.ai_channel_enabled(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.quick_reply_package_files(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.quick_reply_shared_node(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_autosend_text_reason(text)') IS NULL
    OR to_regprocedure('platform_ai_agent.autosend_commit_v1(uuid,text,text,text,text,bigint[],text,jsonb,text)') IS NULL
    OR to_regprocedure('platform_private.ai_assistant_actor(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'a530_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a530_guard$;

-- Подстановка в живое определение: ровно p_count совпадений, иначе откат всей миграции.
CREATE FUNCTION pg_temp.a530_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a530_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- 1. Разрешение пакета и части решения.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.ai_autosend_packages (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  node_id UUID NOT NULL REFERENCES platform_private.kb_nodes(id) ON DELETE CASCADE,
  content_sha256 TEXT NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  allowed_by UUID NOT NULL REFERENCES platform.organization_memberships(id),
  allowed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, node_id)
);
ALTER TABLE platform_private.ai_autosend_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_autosend_packages FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.ai_autosend_packages
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Текст части — то, что уйдёт клиенту: текст пакета, подпись файла «📎 …» или подпись ссылки (адрес добавит CRM).
CREATE TABLE platform_private.ai_autosend_parts (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  decision_id UUID NOT NULL REFERENCES platform_private.ai_autosend_log(id) ON DELETE CASCADE,
  part_index SMALLINT NOT NULL CHECK (part_index BETWEEN 1 AND 21),
  kind TEXT NOT NULL CHECK (kind IN ('text', 'file', 'link')),
  package_id UUID NOT NULL,
  attachment_id UUID,
  blob_id UUID,
  file_name TEXT,
  mime_type TEXT,
  byte_size BIGINT,
  link_token TEXT,
  body TEXT NOT NULL CHECK (body <> '' AND body !~ '^\s|\s$' AND char_length(body) <= 1000),
  -- Из какого содержимого пакета снята часть: изменили пакет и разрешили снова — старый снимок не уходит.
  content_sha256 TEXT NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'authorized', 'sent', 'failed', 'unknown', 'skipped')),
  reason_code TEXT CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  manual_send_authorization_id UUID,
  work_item_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  authorized_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  PRIMARY KEY (decision_id, part_index),
  CHECK ((kind = 'text') = (attachment_id IS NULL)),
  CHECK (kind = 'text'
    OR (blob_id IS NOT NULL AND file_name IS NOT NULL AND mime_type IS NOT NULL AND byte_size IS NOT NULL)),
  CHECK (kind <> 'link' OR link_token IS NOT NULL)
);
CREATE INDEX ai_autosend_parts_open ON platform_private.ai_autosend_parts (organization_id, status)
  WHERE status IN ('pending', 'authorized');
ALTER TABLE platform_private.ai_autosend_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_autosend_parts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.ai_autosend_parts
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Версия правил, по которой агент писал ответ (его слово, только для журнала).
ALTER TABLE platform_private.ai_autosend_log ADD COLUMN prompt_version TEXT
  CONSTRAINT ai_autosend_log_prompt_version_check
  CHECK (prompt_version IS NULL OR prompt_version ~ '^[A-Za-z0-9][A-Za-z0-9:;._|-]{0,63}$');

-- ---------------------------------------------------------------------------
-- 2. Что лежит в пакете, как уйдёт каждый файл и почему пакет нельзя отправить.
-- ---------------------------------------------------------------------------
-- Содержимое общего пакета — то, что разрешает администратор. NULL — такого живого общего пакета нет.
CREATE FUNCTION platform_private.ai_autosend_package_content(p_organization_id UUID, p_node_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('id', n.id, 'title', regexp_replace(n.title, '[[:cntrl:]]+', ' ', 'g'),
    'body', regexp_replace(n.body, '^\s+|\s+$', '', 'g'),
    'files', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type,
        'blobId', f.blob_id, 'bytes', b.byte_size, 'link', f.link_token) ORDER BY f."position", f.id)
      FROM platform_private.quick_reply_package_files(p_organization_id, n.id) f
      JOIN platform_private.kb_blobs b ON b.id = f.blob_id AND b.organization_id = p_organization_id), '[]'::JSONB))
  FROM platform_private.quick_reply_shared_node(p_organization_id, p_node_id) n
$$;

CREATE FUNCTION platform_private.ai_autosend_content_sha(p_content JSONB)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT encode(sha256(convert_to(p_content::TEXT, 'UTF8')), 'hex')
$$;

-- Как уйдёт файл: вложением ('file'), ссылкой ('link') или никак (NULL). WhatsApp: вложением до 10 МБ. Instagram через
-- Wazzup принимает из файлов только картинки (берём до 8 МБ). Остальное до 30 МБ — ссылкой, если у файла есть код ссылки.
CREATE FUNCTION platform_private.ai_autosend_file_delivery(p_channel TEXT, p_mime TEXT, p_bytes BIGINT, p_link TEXT)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN p_bytes IS NULL OR p_bytes > platform_private.quick_reply_file_max_bytes()
      OR p_mime IS NULL OR p_mime NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'video/mp4') THEN NULL
    WHEN p_channel = 'instagram' AND p_mime IN ('image/jpeg', 'image/png') AND p_bytes <= 8000000 THEN 'file'
    WHEN p_channel = 'whatsapp' AND p_bytes <= platform_private.quick_reply_pdf_max_bytes() THEN 'file'
    WHEN p_link IS NOT NULL THEN 'link'
  END
$$;

-- Почему пакет нельзя отправить автоматически в этот канал (NULL — можно). Текст проходит то же правило, что ответ.
CREATE FUNCTION platform_private.ai_autosend_package_problem(p_organization_id UUID, p_content JSONB, p_channel TEXT)
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_reason TEXT;
BEGIN
  IF p_content IS NULL THEN
    RETURN 'missing';
  END IF;
  IF p_content ->> 'body' = '' AND jsonb_array_length(p_content -> 'files') = 0 THEN
    RETURN 'empty';
  END IF;
  IF p_content ->> 'body' <> '' THEN
    v_reason := platform_private.ai_autosend_text_reason(p_content ->> 'body');
    IF v_reason IS NOT NULL THEN
      RETURN 'text_' || v_reason;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_content -> 'files') f
    WHERE NOT EXISTS (SELECT 1 FROM platform_private.kb_blobs b WHERE b.organization_id = p_organization_id
      AND b.id = (f ->> 'blobId')::UUID AND b.state = 'ready' AND b.scan_status = 'clean')) THEN
    RETURN 'file_not_ready';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_content -> 'files') f
    WHERE platform_private.ai_autosend_file_delivery(p_channel, f ->> 'mime', (f ->> 'bytes')::BIGINT, f ->> 'link') IS NULL) THEN
    RETURN 'file_unsupported';
  END IF;
  -- Имя файла клиент видит при скачивании: то же правило, что для текста (без расширения, «_» как пробел).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_content -> 'files') f
    WHERE platform_private.ai_autosend_text_reason(
        btrim(translate(regexp_replace(f ->> 'name', '\.(pdf|jpe?g|png|mp4)$', '', 'i'), '_', ' '))) IN ('link', 'marker', 'stop_word')) THEN
    RETURN 'file_name';
  END IF;
  RETURN NULL;
END
$$;

-- Этот пакет в этом чате этой ночью уже уходил или стоит в отправке.
CREATE FUNCTION platform_private.ai_autosend_package_used(p_log platform_private.ai_autosend_log, p_package_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.ai_autosend_parts p
    JOIN platform_private.ai_autosend_log l ON l.organization_id = p.organization_id AND l.id = p.decision_id
    WHERE l.organization_id = p_log.organization_id AND l.conversation_id = p_log.conversation_id
      AND l.interval_start = p_log.interval_start AND l.id <> p_log.id AND p.package_id = p_package_id
      AND (p.status IN ('authorized', 'sent', 'unknown')
        OR (p.status = 'pending' AND l.status IN ('scheduled', 'authorized', 'sent'))))
$$;

-- Части пакета по порядку: сначала текст пакета, потом файлы.
CREATE FUNCTION platform_private.ai_autosend_package_parts(p_content JSONB, p_channel TEXT)
RETURNS TABLE (ord INTEGER, kind TEXT, attachment_id UUID, blob_id UUID, file_name TEXT, mime_type TEXT,
  byte_size BIGINT, link_token TEXT, body TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH files AS (
    SELECT f.o::INTEGER AS o, f.v, platform_private.ai_autosend_file_delivery(p_channel, f.v ->> 'mime',
        (f.v ->> 'bytes')::BIGINT, f.v ->> 'link') AS delivery,
      CASE f.v ->> 'mime' WHEN 'video/mp4' THEN 'Видео' WHEN 'application/pdf' THEN 'Файл' ELSE 'Фото' END AS label
    FROM jsonb_array_elements(p_content -> 'files') WITH ORDINALITY AS f(v, o)
  ), numbered AS (
    SELECT files.*, count(*) OVER (PARTITION BY files.delivery, files.label) AS same,
      row_number() OVER (PARTITION BY files.delivery, files.label ORDER BY files.o) AS n
    FROM files
  )
  SELECT 0, 'text', NULL::UUID, NULL::UUID, NULL::TEXT, NULL::TEXT, NULL::BIGINT, NULL::TEXT, p_content ->> 'body'
  WHERE p_content ->> 'body' <> ''
  UNION ALL
  SELECT x.o, x.delivery, (x.v ->> 'id')::UUID, (x.v ->> 'blobId')::UUID, x.v ->> 'name', x.v ->> 'mime',
    (x.v ->> 'bytes')::BIGINT, CASE WHEN x.delivery = 'link' THEN x.v ->> 'link' END,
    CASE WHEN x.delivery = 'file' THEN '📎 ' || CASE
        WHEN starts_with(lower(x.v ->> 'name'), lower(p_content ->> 'title')) THEN x.v ->> 'name'
        ELSE left(p_content ->> 'title', 80) || ' · ' || (x.v ->> 'name') END
      ELSE x.label || CASE WHEN x.same > 1 THEN ' ' || x.n ELSE '' END END
  FROM numbered x
  WHERE x.delivery IS NOT NULL
  ORDER BY 1
$$;

-- ---------------------------------------------------------------------------
-- 3. Администратор: какие общие пакеты можно слать в автоответе.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_auto_packages_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_assistant_actor(p_organization_id, 'ai.agent.use');
  RETURN jsonb_build_object('canManage', v_actor.is_admin, 'items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title,
        'files', jsonb_array_length(x.content -> 'files'),
        'version', platform_private.ai_autosend_content_sha(x.content),
        'state', CASE WHEN a.node_id IS NULL THEN 'off'
          WHEN a.content_sha256 = platform_private.ai_autosend_content_sha(x.content) THEN 'allowed' ELSE 'changed' END,
        'problem', platform_private.ai_autosend_package_problem(p_organization_id, x.content, 'whatsapp'))
      ORDER BY x.title, x.id)
    FROM (SELECT i.id, i.title, platform_private.ai_autosend_package_content(p_organization_id, i.id) AS content
      FROM platform_private.quick_reply_items(p_organization_id, NULL) i ORDER BY i.title, i.id LIMIT 200) x
    LEFT JOIN platform_private.ai_autosend_packages a
      ON a.organization_id = p_organization_id AND a.node_id = x.id), '[]'::JSONB));
END
$$;

CREATE FUNCTION platform.ai_agent_auto_package_set_v1(p_organization_id UUID, p_node_id UUID, p_allowed BOOLEAN,
  p_seen_version TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD; v_content JSONB; v_problem TEXT; v_sha TEXT; v_before platform_private.ai_autosend_packages;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_admin_actor(p_organization_id);
  IF p_node_id IS NULL OR p_allowed IS NULL THEN
    RAISE EXCEPTION 'ai_auto_package_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM platform_private.ai_autosend_claim_lock(p_organization_id);
  SELECT * INTO v_before FROM platform_private.ai_autosend_packages a
  WHERE a.organization_id = p_organization_id AND a.node_id = p_node_id;
  IF p_allowed THEN
    v_content := platform_private.ai_autosend_package_content(p_organization_id, p_node_id);
    IF v_content IS NULL THEN
      RAISE EXCEPTION 'ai_auto_package_not_found' USING ERRCODE = 'P0002';
    END IF;
    v_problem := platform_private.ai_autosend_package_problem(p_organization_id, v_content, 'whatsapp');
    IF v_problem IS NOT NULL THEN
      RAISE EXCEPTION 'ai_auto_package_%', v_problem USING ERRCODE = '22023';
    END IF;
    v_sha := platform_private.ai_autosend_content_sha(v_content);
    -- Разрешают то, что видели: пакет изменили после открытия списка — пусть посмотрят ещё раз.
    IF p_seen_version IS DISTINCT FROM v_sha THEN
      RAISE EXCEPTION 'ai_auto_package_changed' USING ERRCODE = 'PT409';
    END IF;
    INSERT INTO platform_private.ai_autosend_packages (organization_id, node_id, content_sha256, allowed_by)
    VALUES (p_organization_id, p_node_id, v_sha, v_actor.membership_id)
    ON CONFLICT (organization_id, node_id) DO UPDATE
      SET content_sha256 = excluded.content_sha256, allowed_by = excluded.allowed_by, allowed_at = clock_timestamp();
  ELSE
    DELETE FROM platform_private.ai_autosend_packages a
    WHERE a.organization_id = p_organization_id AND a.node_id = p_node_id;
  END IF;
  IF v_before.content_sha256 IS DISTINCT FROM v_sha THEN
    PERFORM platform_private.ai_agent_audit(p_organization_id, v_actor.membership_id, NULL, 'ai.agent.config.change',
      'ai_agent', p_organization_id, jsonb_build_object('packageId', p_node_id, 'allowed', v_before.node_id IS NOT NULL),
      jsonb_build_object('packageId', p_node_id, 'allowed', p_allowed),
      'Помощник в чате: пакет ' || CASE WHEN p_allowed THEN 'разрешён для автоответа' ELSE 'запрещён для автоответа' END);
  END IF;
  RETURN platform.ai_agent_auto_packages_v1(p_organization_id);
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Агент: разрешённые пакеты и выбранный пакет в решении.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_ai_agent.autosend_packages_v1(p_decision_id UUID, p_worker_ref TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row platform_private.ai_autosend_log;
BEGIN
  SELECT * INTO v_row FROM platform_private.ai_autosend_log l WHERE l.id = p_decision_id;
  IF NOT FOUND OR v_row.status <> 'considering' OR v_row.lease_owner IS DISTINCT FROM btrim(p_worker_ref)
    OR v_row.lease_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ai_autosend_not_leased' USING ERRCODE = '42501';
  END IF;
  IF NOT platform_private.ai_autosend_gate(v_row.organization_id) THEN
    RAISE EXCEPTION 'ai_autosend_disabled' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('packages', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', x.node_id, 'title', x.content ->> 'title',
        'body', left(x.content ->> 'body', 300), 'files', jsonb_array_length(x.content -> 'files'))
      ORDER BY x.content ->> 'title', x.node_id)
    FROM (SELECT a.node_id, a.content_sha256,
        platform_private.ai_autosend_package_content(a.organization_id, a.node_id) AS content
      FROM platform_private.ai_autosend_packages a WHERE a.organization_id = v_row.organization_id
      ORDER BY a.node_id LIMIT 50) x
    WHERE x.content IS NOT NULL AND platform_private.ai_autosend_content_sha(x.content) = x.content_sha256
      AND platform_private.ai_autosend_package_problem(v_row.organization_id, x.content,
        COALESCE(v_row.channel, 'whatsapp')) IS NULL
      AND NOT platform_private.ai_autosend_package_used(v_row, x.node_id)), '[]'::JSONB));
END
$$;

-- commit_v1 плюс выбранный пакет и версия правил. Пакет, который нельзя отправить, отменяет весь ответ (финальной
-- фразы вместо него агент не подменяет): продавец увидит причину в журнале.
CREATE FUNCTION platform_ai_agent.autosend_commit_v2(p_decision_id UUID, p_worker_ref TEXT, p_kind TEXT,
  p_language TEXT, p_body TEXT, p_cited_chunk_ids BIGINT[], p_reason_code TEXT, p_qualification JSONB, p_model TEXT,
  p_extra JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_package UUID; v_version TEXT; v_row platform_private.ai_autosend_log; v_content JSONB; v_result JSONB;
  v_problem BOOLEAN := FALSE;
BEGIN
  IF p_extra IS NOT NULL AND (jsonb_typeof(p_extra) <> 'object'
    OR (p_extra - ARRAY['packageId', 'promptVersion']) <> '{}'::JSONB
    OR (p_extra ? 'packageId' AND (p_kind IS DISTINCT FROM 'answer' OR jsonb_typeof(p_extra -> 'packageId') <> 'string'
      OR (p_extra ->> 'packageId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
    OR (p_extra ? 'promptVersion' AND (jsonb_typeof(p_extra -> 'promptVersion') <> 'string'
      OR (p_extra ->> 'promptVersion') !~ '^[A-Za-z0-9][A-Za-z0-9:;._|-]{0,63}$'))) THEN
    RAISE EXCEPTION 'ai_autosend_commit_invalid' USING ERRCODE = '22023';
  END IF;
  v_package := (p_extra ->> 'packageId')::UUID;
  v_version := p_extra ->> 'promptVersion';
  IF v_package IS NOT NULL THEN
    -- Тот же замок чата, что берёт commit_v1: пакет проверяется и записывается вместе с решением.
    PERFORM pg_advisory_xact_lock(hashtextextended('ai_autosend:' || l.conversation_id::TEXT, 275))
    FROM platform_private.ai_autosend_log l WHERE l.id = p_decision_id;
    SELECT * INTO v_row FROM platform_private.ai_autosend_log l WHERE l.id = p_decision_id FOR UPDATE;
    IF FOUND AND v_row.status = 'considering' THEN
      IF v_row.lease_owner IS DISTINCT FROM btrim(p_worker_ref) OR v_row.lease_expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'ai_autosend_not_leased' USING ERRCODE = '42501';
      END IF;
      v_content := platform_private.ai_autosend_package_content(v_row.organization_id, v_package);
      v_problem := NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_packages a
          WHERE a.organization_id = v_row.organization_id AND a.node_id = v_package
            AND a.content_sha256 = platform_private.ai_autosend_content_sha(v_content))
        OR platform_private.ai_autosend_package_problem(v_row.organization_id, v_content,
          COALESCE(v_row.channel, 'whatsapp')) IS NOT NULL
        OR platform_private.ai_autosend_package_used(v_row, v_package);
    END IF;
  END IF;
  v_result := platform_ai_agent.autosend_commit_v1(p_decision_id, p_worker_ref,
    CASE WHEN v_problem THEN 'skip' ELSE p_kind END, p_language, p_body,
    CASE WHEN v_problem THEN NULL ELSE p_cited_chunk_ids END,
    CASE WHEN v_problem THEN 'package_unavailable' ELSE p_reason_code END, p_qualification, p_model);
  IF NOT COALESCE((v_result ->> 'replayed')::BOOLEAN, FALSE) THEN
    IF v_version IS NOT NULL THEN
      UPDATE platform_private.ai_autosend_log l SET prompt_version = v_version WHERE l.id = p_decision_id;
    END IF;
    IF v_content IS NOT NULL AND NOT v_problem AND v_result ->> 'status' IN ('scheduled', 'shadow') THEN
      INSERT INTO platform_private.ai_autosend_parts (organization_id, decision_id, part_index, kind, package_id,
        attachment_id, blob_id, file_name, mime_type, byte_size, link_token, body, content_sha256, status, reason_code,
        finished_at)
      SELECT v_row.organization_id, v_row.id, row_number() OVER (ORDER BY q.ord), q.kind, v_package, q.attachment_id,
        q.blob_id, q.file_name, q.mime_type, q.byte_size, q.link_token, q.body,
        platform_private.ai_autosend_content_sha(v_content),
        CASE WHEN v_result ->> 'status' = 'shadow' THEN 'skipped' ELSE 'pending' END,
        CASE WHEN v_result ->> 'status' = 'shadow' THEN 'shadow_mode' END,
        CASE WHEN v_result ->> 'status' = 'shadow' THEN clock_timestamp() END
      FROM platform_private.ai_autosend_package_parts(v_content, COALESCE(v_row.channel, 'whatsapp')) q;
    END IF;
  END IF;
  RETURN v_result || jsonb_build_object(
    'packageId', (SELECT p.package_id FROM platform_private.ai_autosend_parts p
      WHERE p.decision_id = p_decision_id ORDER BY p.part_index LIMIT 1),
    'parts', (SELECT count(*) FROM platform_private.ai_autosend_parts p WHERE p.decision_id = p_decision_id));
END
$$;

-- Решение отменено, пропущено или не отправилось — его неотправленные части тоже не уйдут.
CREATE FUNCTION platform_private.ai_autosend_close_parts()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE platform_private.ai_autosend_parts p SET status = 'skipped',
    reason_code = CASE WHEN NEW.status IN ('failed', 'unknown') THEN 'answer_not_sent'
      ELSE COALESCE(NEW.reason_code, 'previous_part') END,
    finished_at = clock_timestamp()
  WHERE p.decision_id = NEW.id AND p.status = 'pending';
  RETURN NULL;
END
$$;

CREATE TRIGGER ai_autosend_log_close_parts AFTER UPDATE OF status ON platform_private.ai_autosend_log
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('skipped', 'cancelled', 'failed', 'unknown'))
  EXECUTE FUNCTION platform_private.ai_autosend_close_parts();

-- ---------------------------------------------------------------------------
-- 5. Журнал и причины словами.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_autosend_parts_json(p_decision_id UUID, p_with_text BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('index', p.part_index, 'kind', p.kind, 'name', p.file_name,
      'bytes', p.byte_size, 'body', CASE WHEN p_with_text AND p.kind = 'text' THEN p.body END, 'status', p.status,
      'reasonCode', p.reason_code,
      'reasonRu', CASE WHEN p.reason_code IS NOT NULL THEN platform_private.ai_autosend_reason_ru(p.reason_code) END)
      ORDER BY p.part_index), '[]'::JSONB)
  FROM platform_private.ai_autosend_parts p WHERE p.decision_id = p_decision_id
$$;

SELECT pg_temp.a530_replace('platform_private.ai_autosend_log_json(platform_private.ai_autosend_log,boolean)',
  $old$'qualification', CASE WHEN p_with_text THEN p_log.qualification END)$old$,
  $new$'qualification', CASE WHEN p_with_text THEN p_log.qualification END, 'channel', p_log.channel,
    'model', p_log.model, 'promptVersion', p_log.prompt_version,
    'parts', platform_private.ai_autosend_parts_json(p_log.id, p_with_text))$new$);

SELECT pg_temp.a530_replace('platform_private.ai_autosend_reason_ru(text)',
  $old$    ELSE 'Пропущено агентом'$old$,
  $new$    WHEN 'package_unavailable' THEN 'Пакет для автоответа недоступен'
    WHEN 'previous_part' THEN 'Предыдущая часть пакета не ушла'
    WHEN 'answer_not_sent' THEN 'Ответ не отправился или не подтверждён'
    ELSE 'Пропущено агентом'$new$);

-- Утренняя сводка: сколько частей пакета ушло к отправленным ответам этого чата за ночь. NULL — пакета не было.
CREATE FUNCTION platform_private.ai_autosend_summary_package(p_organization_id UUID, p_conversation_id UUID,
  p_interval_start TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN count(*) > 0 THEN jsonb_build_object('total', count(*),
    'sent', count(*) FILTER (WHERE p.status = 'sent')) END
  FROM platform_private.ai_autosend_log l
  JOIN platform_private.ai_autosend_parts p ON p.decision_id = l.id
  WHERE l.organization_id = p_organization_id AND l.conversation_id = p_conversation_id
    AND l.interval_start = p_interval_start AND l.status = 'sent'
$$;

SELECT pg_temp.a530_replace('platform_ai_agent.autosend_summary_due_v1()',
  $old$'taskId', NULL, 'taskSkipped', FALSE)$old$,
  $new$'taskId', NULL, 'taskSkipped', FALSE, 'package', platform_private.ai_autosend_summary_package(
          v_interval.organization_id, c.conversation_id, v_interval.interval_start))$new$);

SELECT pg_temp.a530_replace('platform.ai_agent_autosend_summary_v1(uuid,uuid)',
  $old$'statuses', e -> 'statuses', 'reasons', e -> 'reasons')$old$,
  $new$'statuses', e -> 'statuses', 'reasons', e -> 'reasons', 'package', e -> 'package')$new$);

-- ---------------------------------------------------------------------------
-- 6. Права.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.ai_autosend_package_content(UUID, UUID),
  platform_private.ai_autosend_content_sha(JSONB),
  platform_private.ai_autosend_file_delivery(TEXT, TEXT, BIGINT, TEXT),
  platform_private.ai_autosend_package_problem(UUID, JSONB, TEXT),
  platform_private.ai_autosend_package_used(platform_private.ai_autosend_log, UUID),
  platform_private.ai_autosend_package_parts(JSONB, TEXT),
  platform_private.ai_autosend_close_parts(),
  platform_private.ai_autosend_parts_json(UUID, BOOLEAN),
  platform_private.ai_autosend_summary_package(UUID, UUID, TIMESTAMPTZ),
  platform.ai_agent_auto_packages_v1(UUID),
  platform.ai_agent_auto_package_set_v1(UUID, UUID, BOOLEAN, TEXT),
  platform_ai_agent.autosend_packages_v1(UUID, TEXT),
  platform_ai_agent.autosend_commit_v2(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT[], TEXT, JSONB, TEXT, JSONB)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_auto_packages_v1(UUID), platform.ai_agent_auto_package_set_v1(UUID, UUID, BOOLEAN, TEXT)
  TO authenticated;
GRANT EXECUTE ON FUNCTION platform_ai_agent.autosend_packages_v1(UUID, TEXT),
  platform_ai_agent.autosend_commit_v2(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT[], TEXT, JSONB, TEXT, JSONB)
  TO evo_ai_agent;
COMMENT ON FUNCTION platform_ai_agent.autosend_commit_v2(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT[], TEXT, JSONB, TEXT, JSONB) IS
  'autosend_commit_v1 plus an approved shared quick-reply package (stored as ordered parts) and the prompt version. Sends nothing.';

DO $a530_verify$
BEGIN
  IF EXISTS (SELECT 1 FROM platform_private.ai_autosend_packages) THEN
    RAISE EXCEPTION 'a530_package_allowed';
  END IF;
END
$a530_verify$;

COMMIT;
