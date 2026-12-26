-- 461_platform_quick_replies_editing: отдел продаж сам правит «Быстрые ответы» (решение владельца 26.12.2026).
-- Доступ только к ОДНОЙ папке «Базы знаний» с кодом source_key = 'inbox.quick_replies' (433): тексты-страницы и файлы PDF прямо
-- в ней. Право: lead.sales.workflow.manage (администратор проходит). kb_require_admin (201) не меняется: остальная «База знаний»,
-- её чтения и команды по-прежнему только у администратора.
-- Загрузка PDF идёт через сервер: блоб заводит и файл привязывает только service_role (сервер сам считает sha256 по принятым
-- байтам), поэтому из браузера нельзя прицепить чужой блоб по известному хешу.
-- Forward-only: повтор - a461_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
BEGIN;

DO $a461_guard$
BEGIN
  IF to_regprocedure('platform.quick_replies_manage_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a461_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.kb_nodes') IS NULL
     OR to_regprocedure('platform_private.staff_has_permission(uuid,uuid,text)') IS NULL
     OR to_regprocedure('platform.inbox_quick_replies_v1(uuid)') IS NULL
     OR to_regprocedure('platform_private.require_p2g_service()') IS NULL THEN
    RAISE EXCEPTION 'a461_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a461_guard$;

-- Кто может править: участник этой организации с правом вести лиды. Возвращает membership вызывающего или отказ.
CREATE FUNCTION platform_private.quick_replies_editor(p_organization_id UUID)
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT platform_private.staff_has_permission(p_organization_id, a.membership_id, 'lead.sales.workflow.manage') THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN a.membership_id;
END;
$$;

CREATE FUNCTION platform_private.quick_replies_folder(p_organization_id UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT n.id FROM platform_private.kb_nodes n
  WHERE n.organization_id = p_organization_id AND n.source_key = 'inbox.quick_replies'
    AND n.area = 'internal' AND n.kind = 'folder' AND n.deleted_at IS NULL AND n.archived_at IS NULL
$$;

-- PDF в папке: по типу или по расширению названия (импортированные файлы приходят с application/octet-stream).
CREATE FUNCTION platform_private.quick_reply_is_pdf(p_mime TEXT, p_title TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_mime = 'application/pdf' OR lower(p_title) LIKE '%.pdf'
$$;

-- Один предел для загрузки и отправки: Wazzup принимает по API файл до 10 МБ.
CREATE FUNCTION platform_private.quick_reply_pdf_max_bytes()
RETURNS BIGINT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 10000000::BIGINT $$;

-- Новый ответ не создаётся сверх того, что показывают читатели: «/» берёт 100 текстов (433, 442), экран раздела - 200 ответов.
-- Вызывается только под замком 'knowledge:<организация>', поэтому два создания разом предел не перейдут.
CREATE FUNCTION platform_private.quick_replies_assert_room(p_organization_id UUID, p_folder UUID, p_text BOOLEAN)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE texts BIGINT; total BIGINT;
BEGIN
  SELECT count(*) FILTER (WHERE k.kind = 'page' AND btrim(k.body) <> ''), count(*) INTO texts, total
  FROM platform_private.kb_nodes k
  WHERE k.organization_id = p_organization_id AND k.parent_id = p_folder AND k.area = 'internal'
    AND k.deleted_at IS NULL AND k.archived_at IS NULL
    AND ((k.kind = 'page' AND length(k.body) <= 3000)
      OR (k.kind = 'file' AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)));
  IF total >= 200 OR (p_text AND texts >= 100) THEN
    RAISE EXCEPTION 'quick_replies_limit' USING ERRCODE = '54000';
  END IF;
END;
$$;

CREATE FUNCTION platform.quick_replies_manage_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE folder UUID;
BEGIN
  PERFORM platform_private.quick_replies_editor(p_organization_id);
  folder := platform_private.quick_replies_folder(p_organization_id);
  IF folder IS NULL THEN RETURN '[]'::JSONB; END IF;
  -- Только прямые дети папки: страницы с коротким текстом и PDF. Вложенные папки, прочие файлы и архив не читаются.
  RETURN coalesce((
    SELECT jsonb_agg(item ORDER BY item ->> 'title', item ->> 'id')
    FROM (
      SELECT jsonb_build_object('id', k.id, 'kind', CASE WHEN k.kind = 'page' THEN 'text' ELSE 'pdf' END,
        'title', k.title, 'body', k.body, 'version', k.version, 'byteSize', b.byte_size,
        'sendable', coalesce(b.state = 'ready' AND b.scan_status = 'clean'
          AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes(), FALSE)) AS item
      FROM platform_private.kb_nodes k
      LEFT JOIN platform_private.kb_blobs b ON b.id = k.blob_id AND b.organization_id = k.organization_id
      WHERE k.organization_id = p_organization_id AND k.parent_id = folder AND k.area = 'internal'
        AND k.deleted_at IS NULL AND k.archived_at IS NULL
        AND ((k.kind = 'page' AND length(k.body) <= 3000)
          OR (k.kind = 'file' AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)))
      ORDER BY k.title, k.id LIMIT 200
    ) listed
  ), '[]'::JSONB);
END;
$$;

-- Файл PDF этой папки для просмотра сотрудником: метаданные и части (байты сервер читает из закрытого хранилища).
CREATE FUNCTION platform.quick_replies_file_v1(p_organization_id UUID, p_node_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE folder UUID; n platform_private.kb_nodes; b platform_private.kb_blobs;
BEGIN
  PERFORM platform_private.quick_replies_editor(p_organization_id);
  folder := platform_private.quick_replies_folder(p_organization_id);
  SELECT * INTO n FROM platform_private.kb_nodes k
  WHERE k.organization_id = p_organization_id AND k.id = p_node_id AND k.parent_id = folder AND k.area = 'internal'
    AND k.kind = 'file' AND k.deleted_at IS NULL AND k.archived_at IS NULL
    AND platform_private.quick_reply_is_pdf(k.mime_type, k.title);
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO b FROM platform_private.kb_blobs x WHERE x.id = n.blob_id AND x.organization_id = p_organization_id AND x.state = 'ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('title', n.title, 'blob', to_jsonb(b) || jsonb_build_object('parts', (
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.part_index), '[]'::JSONB)
    FROM platform_private.kb_blob_parts x WHERE x.blob_id = b.id)));
END;
$$;

-- Тексты и переименование/архив: команда самого сотрудника. Повтор того же request_id возвращает тот же ответ.
CREATE FUNCTION platform.quick_replies_command_v1(p_organization_id UUID, p_request_id UUID, p_command JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor UUID; folder UUID; n platform_private.kb_nodes; prior platform_private.kb_requests;
  op TEXT; v_title TEXT; v_body TEXT; fingerprint TEXT; result JSONB;
BEGIN
  actor := platform_private.quick_replies_editor(p_organization_id);
  IF p_request_id IS NULL OR jsonb_typeof(p_command) IS DISTINCT FROM 'object' OR octet_length(p_command::TEXT) > 32768 THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  op := p_command ->> 'op';
  -- Строгая запись: неизвестные поля не принимаются.
  IF op IS NULL OR op NOT IN ('create_text', 'update', 'archive') OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_command) AS k(key)
    WHERE k.key <> ALL (CASE op
      WHEN 'create_text' THEN ARRAY['op', 'title', 'body']
      WHEN 'update' THEN ARRAY['op', 'id', 'expectedVersion', 'title', 'body']
      ELSE ARRAY['op', 'id', 'expectedVersion'] END)) THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  -- Тот же замок, что у команд «Базы знаний»: структура папок не меняется под ногами.
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge:' || p_organization_id::TEXT, 0));
  fingerprint := md5('quick_replies:' || p_command::TEXT);
  SELECT * INTO prior FROM platform_private.kb_requests r WHERE r.organization_id = p_organization_id AND r.request_id = p_request_id;
  IF FOUND THEN
    IF prior.actor_membership_id <> actor OR prior.fingerprint <> fingerprint THEN
      RAISE EXCEPTION 'quick_replies_request_conflict' USING ERRCODE = 'PT409';
    END IF;
    RETURN prior.receipt;
  END IF;
  folder := platform_private.quick_replies_folder(p_organization_id);
  IF folder IS NULL THEN RAISE EXCEPTION 'quick_replies_folder_missing' USING ERRCODE = '55000'; END IF;
  v_title := btrim(coalesce(p_command ->> 'title', ''));
  v_body := p_command ->> 'body';
  IF op <> 'archive' AND (length(v_title) NOT BETWEEN 1 AND 240 OR v_title ~ '[\x00-\x1F\x7F]') THEN
    RAISE EXCEPTION 'quick_replies_invalid_title' USING ERRCODE = '22023';
  END IF;

  IF op = 'create_text' THEN
    IF v_body IS NULL OR btrim(v_body) = '' OR length(v_body) > 3000 THEN
      RAISE EXCEPTION 'quick_replies_invalid_body' USING ERRCODE = '22023';
    END IF;
    PERFORM platform_private.quick_replies_assert_room(p_organization_id, folder, TRUE);
    INSERT INTO platform_private.kb_nodes(organization_id, area, parent_id, kind, title, body, updated_by)
    VALUES (p_organization_id, 'internal', folder, 'page', v_title, v_body, actor)
    RETURNING * INTO n;
  ELSE
    -- Правится только прямой ребёнок папки: всё остальное «не найдено», даже если такой узел есть.
    SELECT * INTO n FROM platform_private.kb_nodes k
    WHERE k.organization_id = p_organization_id AND k.id = (p_command ->> 'id')::UUID AND k.parent_id = folder
      AND k.area = 'internal' AND k.deleted_at IS NULL AND k.archived_at IS NULL
      AND (k.kind = 'page' OR (k.kind = 'file' AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)))
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
    IF n.version IS DISTINCT FROM (p_command ->> 'expectedVersion')::INTEGER THEN
      RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
    END IF;
    IF op = 'archive' THEN
      UPDATE platform_private.kb_nodes k SET archived_at = now(), archive_batch = p_request_id, version = k.version + 1,
        updated_at = now(), updated_by = actor WHERE k.id = n.id RETURNING * INTO n;
    ELSE
      IF n.kind = 'file' THEN
        IF v_body IS NOT NULL THEN RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023'; END IF;
        -- Файл остаётся PDF и после переименования, даже если он узнавался только по расширению.
        UPDATE platform_private.kb_nodes k SET title = v_title, mime_type = 'application/pdf', version = k.version + 1,
          updated_at = now(), updated_by = actor WHERE k.id = n.id RETURNING * INTO n;
      ELSE
        IF v_body IS NULL OR btrim(v_body) = '' OR length(v_body) > 3000 THEN
          RAISE EXCEPTION 'quick_replies_invalid_body' USING ERRCODE = '22023';
        END IF;
        UPDATE platform_private.kb_nodes k SET title = v_title, body = v_body, version = k.version + 1,
          updated_at = now(), updated_by = actor WHERE k.id = n.id RETURNING * INTO n;
      END IF;
    END IF;
  END IF;

  result := jsonb_build_object('id', n.id, 'version', n.version);
  INSERT INTO platform_private.kb_requests(organization_id, request_id, actor_membership_id, fingerprint, receipt)
  VALUES (p_organization_id, p_request_id, actor, fingerprint, result);
  RETURN result;
END;
$$;

-- Сервер приложения: место под PDF. sha256 и размер посчитаны по принятым байтам; сотрудник проверяется снова.
CREATE FUNCTION platform.quick_replies_blob_reserve_v1(p_organization_id UUID, p_membership_id UUID, p_sha256 TEXT, p_byte_size BIGINT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE b platform_private.kb_blobs;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF NOT platform_private.staff_has_permission(p_organization_id, p_membership_id, 'lead.sales.workflow.manage') THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$' OR p_byte_size IS NULL
    OR p_byte_size NOT BETWEEN 1 AND platform_private.quick_reply_pdf_max_bytes() THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform_private.kb_blobs(organization_id, area, sha256, byte_size, owner_membership_id)
  VALUES (p_organization_id, 'internal', p_sha256, p_byte_size, p_membership_id)
  ON CONFLICT (organization_id, area, sha256, byte_size) DO NOTHING;
  SELECT * INTO b FROM platform_private.kb_blobs x
  WHERE x.organization_id = p_organization_id AND x.area = 'internal' AND x.sha256 = p_sha256 AND x.byte_size = p_byte_size;
  RETURN to_jsonb(b) || jsonb_build_object('parts', (
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.part_index), '[]'::JSONB)
    FROM platform_private.kb_blob_parts x WHERE x.blob_id = b.id));
END;
$$;

-- Сервер приложения: новый PDF в папке или замена файла у существующего.
CREATE FUNCTION platform.quick_replies_file_save_v1(p_organization_id UUID, p_membership_id UUID, p_request_id UUID, p_command JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  folder UUID; n platform_private.kb_nodes; prior platform_private.kb_requests; b platform_private.kb_blobs;
  v_title TEXT; fingerprint TEXT; result JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF NOT platform_private.staff_has_permission(p_organization_id, p_membership_id, 'lead.sales.workflow.manage') THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_command) IS DISTINCT FROM 'object' OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_command) AS k(key) WHERE k.key <> ALL (ARRAY['id', 'expectedVersion', 'title', 'blobId'])) THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  v_title := btrim(coalesce(p_command ->> 'title', ''));
  IF length(v_title) NOT BETWEEN 1 AND 240 OR v_title ~ '[\x00-\x1F\x7F]' THEN
    RAISE EXCEPTION 'quick_replies_invalid_title' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge:' || p_organization_id::TEXT, 0));
  fingerprint := md5('quick_replies_file:' || p_command::TEXT);
  SELECT * INTO prior FROM platform_private.kb_requests r WHERE r.organization_id = p_organization_id AND r.request_id = p_request_id;
  IF FOUND THEN
    IF prior.actor_membership_id <> p_membership_id OR prior.fingerprint <> fingerprint THEN
      RAISE EXCEPTION 'quick_replies_request_conflict' USING ERRCODE = 'PT409';
    END IF;
    RETURN prior.receipt;
  END IF;
  folder := platform_private.quick_replies_folder(p_organization_id);
  IF folder IS NULL THEN RAISE EXCEPTION 'quick_replies_folder_missing' USING ERRCODE = '55000'; END IF;
  SELECT * INTO b FROM platform_private.kb_blobs x
  WHERE x.id = (p_command ->> 'blobId')::UUID AND x.organization_id = p_organization_id AND x.area = 'internal'
    AND x.state = 'ready' AND x.scan_status = 'clean' AND x.byte_size <= platform_private.quick_reply_pdf_max_bytes();
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_blob_not_ready' USING ERRCODE = 'PT409'; END IF;

  IF p_command ? 'id' THEN
    SELECT * INTO n FROM platform_private.kb_nodes k
    WHERE k.organization_id = p_organization_id AND k.id = (p_command ->> 'id')::UUID AND k.parent_id = folder
      AND k.area = 'internal' AND k.kind = 'file' AND k.deleted_at IS NULL AND k.archived_at IS NULL
      AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
    IF n.version IS DISTINCT FROM (p_command ->> 'expectedVersion')::INTEGER THEN
      RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
    END IF;
    UPDATE platform_private.kb_nodes k SET title = v_title, blob_id = b.id, source_blob_id = NULL, mime_type = 'application/pdf',
      version = k.version + 1, updated_at = now(), updated_by = p_membership_id WHERE k.id = n.id RETURNING * INTO n;
  ELSE
    PERFORM platform_private.quick_replies_assert_room(p_organization_id, folder, FALSE);
    INSERT INTO platform_private.kb_nodes(organization_id, area, parent_id, kind, title, blob_id, mime_type, updated_by)
    VALUES (p_organization_id, 'internal', folder, 'file', v_title, b.id, 'application/pdf', p_membership_id)
    RETURNING * INTO n;
  END IF;

  result := jsonb_build_object('id', n.id, 'version', n.version);
  INSERT INTO platform_private.kb_requests(organization_id, request_id, actor_membership_id, fingerprint, receipt)
  VALUES (p_organization_id, p_request_id, p_membership_id, fingerprint, result);
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION platform_private.quick_replies_editor(UUID), platform_private.quick_replies_folder(UUID),
  platform_private.quick_reply_is_pdf(TEXT, TEXT), platform_private.quick_reply_pdf_max_bytes(),
  platform_private.quick_replies_assert_room(UUID, UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform.quick_replies_manage_v1(UUID), platform.quick_replies_file_v1(UUID, UUID),
  platform.quick_replies_command_v1(UUID, UUID, JSONB), platform.quick_replies_blob_reserve_v1(UUID, UUID, TEXT, BIGINT),
  platform.quick_replies_file_save_v1(UUID, UUID, UUID, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.quick_replies_manage_v1(UUID), platform.quick_replies_file_v1(UUID, UUID),
  platform.quick_replies_command_v1(UUID, UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION platform.quick_replies_blob_reserve_v1(UUID, UUID, TEXT, BIGINT),
  platform.quick_replies_file_save_v1(UUID, UUID, UUID, JSONB) TO service_role;

COMMIT;
