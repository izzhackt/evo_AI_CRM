-- 462_platform_quick_replies_files: PDF из папки «Быстрые ответы» уходит клиенту в WhatsApp через Wazzup (владелец 26.12.2026).
-- Цепочка отправки та же, что у текста (424): права, ворота отправки, очередь, захват и запись результата не меняются — их
-- функции закреплены и здесь не трогаются. Добавлено только «какой файл стоит за этой отправкой»:
--   1) сотрудник готовит отправку тем же requestId, что получит авторизация: строка хранит файл и подпись «📎 имя.pdf»;
--   2) сервер, захватив работу, спрашивает файл по авторизации и отдаёт Wazzup ссылку на копию вместо текста.
-- Копия лежит в отдельной закрытой корзине под путём от блоба; ссылка подписанная и короткая. Нового входа без логина нет.
-- Forward-only: повтор - a462_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
BEGIN;

DO $a462_guard$
BEGIN
  IF to_regclass('platform_private.quick_reply_file_sends') IS NOT NULL THEN
    RAISE EXCEPTION 'a462_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.quick_replies_folder(uuid)') IS NULL
     OR to_regprocedure('platform_private.require_communication_actor(uuid,uuid,text)') IS NULL
     OR to_regprocedure('platform_private.whatsapp_wazzup_send_allowed(uuid,uuid)') IS NULL
     OR to_regprocedure('platform_private.p3c_request_child_id(uuid,text)') IS NULL
     OR to_regclass('platform.manual_send_authorizations') IS NULL
     OR to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION 'a462_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a462_guard$;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('platform-quick-reply-outbound', 'platform-quick-reply-outbound', FALSE, 10000000, ARRAY['application/pdf']);
CREATE POLICY quick_reply_outbound_server_only ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (bucket_id <> 'platform-quick-reply-outbound') WITH CHECK (bucket_id <> 'platform-quick-reply-outbound');

CREATE TABLE platform_private.quick_reply_file_sends (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  request_id UUID NOT NULL,
  -- request_id авторизации, которую создаст 424 из того же клика.
  authorization_request_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  node_id UUID NOT NULL REFERENCES platform_private.kb_nodes(id),
  blob_id UUID NOT NULL REFERENCES platform_private.kb_blobs(id),
  file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 5 AND 130),
  final_text TEXT NOT NULL CHECK (length(final_text) BETWEEN 1 AND 3000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, request_id),
  UNIQUE (organization_id, authorization_request_id)
);
ALTER TABLE platform_private.quick_reply_file_sends ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.quick_reply_file_sends FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.quick_reply_file_sends FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Блоб файла, который можно отправить сейчас: живой прямой PDF папки, проверенный и не больше предела; иначе NULL.
CREATE FUNCTION platform_private.quick_reply_sendable_blob(p_organization_id UUID, p_node_id UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT k.blob_id FROM platform_private.kb_nodes k
  JOIN platform_private.kb_blobs b ON b.id = k.blob_id AND b.organization_id = k.organization_id
  WHERE k.organization_id = p_organization_id AND k.id = p_node_id AND k.area = 'internal' AND k.kind = 'file'
    AND k.parent_id = platform_private.quick_replies_folder(p_organization_id)
    AND k.deleted_at IS NULL AND k.archived_at IS NULL AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)
    AND b.state = 'ready' AND b.scan_status = 'clean' AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes()
$$;
REVOKE ALL ON FUNCTION platform_private.quick_reply_sendable_blob(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Список PDF для «/» в WhatsApp: только название и id, только тем, кто вправе отправлять.
CREATE FUNCTION platform.quick_reply_files_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; folder UUID;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.manual.send') THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  folder := platform_private.quick_replies_folder(p_organization_id);
  IF folder IS NULL THEN RETURN '[]'::JSONB; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title) ORDER BY f.title, f.id)
    FROM (
      SELECT k.id, k.title FROM platform_private.kb_nodes k
      JOIN platform_private.kb_blobs b ON b.id = k.blob_id AND b.organization_id = k.organization_id
      WHERE k.organization_id = p_organization_id AND k.parent_id = folder AND k.area = 'internal' AND k.kind = 'file'
        AND k.deleted_at IS NULL AND k.archived_at IS NULL AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)
        AND b.state = 'ready' AND b.scan_status = 'clean' AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes()
      ORDER BY k.title, k.id LIMIT 200
    ) f
  ), '[]'::JSONB);
END;
$$;

-- Шаг перед авторизацией: тот же сотрудник, тот же чат, те же ворота. Повтор того же requestId возвращает то же самое.
CREATE FUNCTION platform.quick_reply_file_send_prepare_v1(
  p_organization_id UUID, p_conversation_id UUID, p_node_id UUID, p_request_id UUID
) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD; s platform_private.quick_reply_file_sends; v_blob UUID; v_name TEXT;
BEGIN
  IF p_organization_id IS NULL OR p_conversation_id IS NULL OR p_node_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM platform_private.require_communication_actor(
    p_organization_id, p_conversation_id, 'communication.manual.send');
  PERFORM pg_advisory_xact_lock(hashtextextended('quick-reply-send:' || p_request_id::TEXT, 0));
  SELECT * INTO s FROM platform_private.quick_reply_file_sends x
  WHERE x.organization_id = p_organization_id AND x.request_id = p_request_id;
  IF FOUND THEN
    IF s.conversation_id <> p_conversation_id OR s.node_id <> p_node_id OR s.membership_id <> actor.actor_membership_id THEN
      RAISE EXCEPTION 'quick_replies_request_conflict' USING ERRCODE = 'PT409';
    END IF;
    -- Повтор отправляет только тот же файл: убранный, перенесённый или заменённый больше не уходит.
    IF platform_private.quick_reply_sendable_blob(p_organization_id, s.node_id) IS DISTINCT FROM s.blob_id THEN
      RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002';
    END IF;
    RETURN jsonb_build_object('finalText', s.final_text);
  END IF;
  -- Файл уходит только через Wazzup: при другом транспорте или выключенной отправке отказ до всякой записи.
  IF NOT platform_private.whatsapp_wazzup_send_allowed(p_organization_id, p_conversation_id) THEN
    RAISE EXCEPTION 'receive_only: files are sent only through Wazzup with sending enabled' USING ERRCODE = '55000';
  END IF;
  v_blob := platform_private.quick_reply_sendable_blob(p_organization_id, p_node_id);
  IF v_blob IS NULL THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  -- Имя, которое увидит клиент: название без «.pdf» и без знаков, недопустимых в имени файла.
  SELECT btrim(regexp_replace(regexp_replace(k.title, '\.pdf$', '', 'i'), '[/\\:*?"<>|[:space:][:cntrl:]]+', ' ', 'g')) INTO v_name
  FROM platform_private.kb_nodes k WHERE k.organization_id = p_organization_id AND k.id = p_node_id;
  v_name := coalesce(nullif(btrim(left(v_name, 120)), ''), 'document') || '.pdf';
  INSERT INTO platform_private.quick_reply_file_sends(organization_id, request_id, authorization_request_id,
    conversation_id, membership_id, node_id, blob_id, file_name, final_text)
  VALUES (p_organization_id, p_request_id, platform_private.p3c_request_child_id(p_request_id, 'authorize-manual-send'),
    p_conversation_id, actor.actor_membership_id, p_node_id, v_blob, v_name, '📎 ' || v_name);
  RETURN jsonb_build_object('finalText', '📎 ' || v_name);
END;
$$;

-- Сервер после захвата работы: стоит ли за этой авторизацией файл. NULL — это обычный текст.
CREATE FUNCTION platform.quick_reply_file_send_v1(p_organization_id UUID, p_authorization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a platform.manual_send_authorizations; s platform_private.quick_reply_file_sends; b platform_private.kb_blobs;
BEGIN
  PERFORM platform_private.require_p2g_service();
  SELECT * INTO a FROM platform.manual_send_authorizations x
  WHERE x.organization_id = p_organization_id AND x.id = p_authorization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO s FROM platform_private.quick_reply_file_sends x
  WHERE x.organization_id = p_organization_id AND x.authorization_request_id = a.request_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Отправить можно только ровно то, что сотрудник подготовил: тот же чат, тот же человек, та же подпись.
  IF a.conversation_id <> s.conversation_id OR a.authorized_by_membership_id <> s.membership_id OR a.final_text <> s.final_text THEN
    RAISE EXCEPTION 'quick_replies_send_mismatch' USING ERRCODE = '22023';
  END IF;
  -- Между подготовкой и этим вызовом (в том числе при повторе) файл могли убрать, перенести или заменить: тогда он не уходит.
  IF platform_private.quick_reply_sendable_blob(p_organization_id, s.node_id) IS DISTINCT FROM s.blob_id THEN
    RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM platform_private.kb_blobs x
  WHERE x.id = s.blob_id AND x.organization_id = p_organization_id AND x.area = 'internal' AND x.state = 'ready' AND x.scan_status = 'clean';
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('fileName', s.file_name, 'blob', to_jsonb(b) || jsonb_build_object('parts', (
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.part_index), '[]'::JSONB)
    FROM platform_private.kb_blob_parts x WHERE x.blob_id = b.id)));
END;
$$;

REVOKE ALL ON FUNCTION platform.quick_reply_files_v1(UUID), platform.quick_reply_file_send_prepare_v1(UUID, UUID, UUID, UUID),
  platform.quick_reply_file_send_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.quick_reply_files_v1(UUID), platform.quick_reply_file_send_prepare_v1(UUID, UUID, UUID, UUID)
  TO authenticated;
GRANT EXECUTE ON FUNCTION platform.quick_reply_file_send_v1(UUID, UUID) TO service_role;

COMMIT;
