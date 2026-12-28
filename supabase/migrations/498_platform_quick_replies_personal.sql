-- 498_platform_quick_replies_personal: у каждого сотрудника отдела продаж своя версия «Быстрых ответов» (владелец 28.12.2026).
--
-- Как. Общая версия остаётся там же: папка «Базы знаний» с кодом inbox.quick_replies (433), её команды (461) не меняются. Пока
-- человек ничего не менял, он читает общую. Первая же его правка своей версии копирует общую целиком в закрытые таблицы ниже;
-- дальше он читает и меняет только свою копию, а поздние правки общей в неё не попадают.
--   * Чья версия, решает quick_replies_owner: сотрудник, который ведёт продажи (staff_works_sales, 492). Администратор проходит
--     любое право, поэтому по праву его отдел не виден: он работает с общей. Куратор и остальные — тоже общая.
--   * Копии лежат не в «Базе знаний»: её читают администратор и поиск ИИ-агентов.
--   * Копия помнит, с какого общего ответа она снята: открытая до первой правки страница или меню «/» с прежним id попадает в неё.
--   * PDF не дублируется: копия ссылается на тот же блоб.
-- Чужую версию нельзя ни прочитать, ни изменить: владельца функции берут из сессии, параметра «чья» нет ни у одной из них
-- (загрузка файла с сервера называет сотрудника, как в 461, и проверяет его снова). Чтения ничего не пишут («Смотреть как»).
-- Forward-only: повтор — quick_replies_personal_already_applied. Хук набора привязан к имени файла.
BEGIN;

DO $quick_replies_personal_guard$
DECLARE r RECORD;
BEGIN
  IF to_regclass('platform_private.quick_reply_own_sets') IS NOT NULL THEN
    RAISE EXCEPTION 'quick_replies_personal_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.staff_works_sales(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.quick_replies_folder(uuid)') IS NULL
    OR to_regclass('platform_private.quick_reply_file_sends') IS NULL THEN
    RAISE EXCEPTION 'quick_replies_personal_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  -- Меняются только тела, на которые написана миграция: чужую правку она не затирает.
  FOR r IN SELECT * FROM (VALUES
('platform.inbox_quick_replies_v1(uuid)', 'f4f418c97e59aceb3afce4329b7f8888'),
('platform.case_chat_quick_replies_v1(uuid)', '3c30f54f03a1b1ba1585045f789a8d59'),
('platform.quick_reply_files_v1(uuid)', '94dee62709dae71d333eea6c6b986bbd'),
('platform.quick_replies_file_v1(uuid,uuid)', 'fe6fcad8633985c7f15d5e4b1e345e33'),
('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)', 'd3e1872fd40ac59842e300a84d1c0f86'),
('platform.quick_reply_file_send_v1(uuid,uuid)', '144eddbf5aa240123f103c1ea94b97ef')
  ) AS expected(signature, body_md5) LOOP
    IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(r.signature)) IS DISTINCT FROM r.body_md5 THEN
      RAISE EXCEPTION 'quick_replies_personal_body_drift: %', r.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$quick_replies_personal_guard$;

-- ---------------------------------------------------------------------------
-- 1. Свои версии. Строка набора отличает «ещё не менял» (читает общую) от «всё убрал» (список пуст).
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.quick_reply_own_sets (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  membership_id UUID NOT NULL REFERENCES platform.organization_memberships(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, membership_id)
);
CREATE TABLE platform_private.quick_reply_own_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  -- Общий ответ, с которого снята копия; без внешнего ключа: общий ответ живёт своей жизнью.
  origin_node_id UUID,
  kind TEXT NOT NULL CHECK (kind IN ('text', 'pdf')),
  title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 240 AND title !~ '[\x00-\x1F\x7F]'),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 3000),
  blob_id UUID REFERENCES platform_private.kb_blobs(id),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, membership_id) REFERENCES platform_private.quick_reply_own_sets(organization_id, membership_id),
  UNIQUE (organization_id, membership_id, origin_node_id),
  CHECK (CASE kind WHEN 'text' THEN blob_id IS NULL ELSE body = '' END)
);
CREATE INDEX quick_reply_own_items_live ON platform_private.quick_reply_own_items(organization_id, membership_id, title, id)
  WHERE archived_at IS NULL;
ALTER TABLE platform_private.quick_reply_own_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.quick_reply_own_sets FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.quick_reply_own_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.quick_reply_own_items FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.quick_reply_own_sets, platform_private.quick_reply_own_items
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- 2. Чья версия и что в ней.
-- ---------------------------------------------------------------------------
-- Сотрудник, у которого своя версия; NULL — работает с общей.
CREATE FUNCTION platform_private.quick_replies_owner(p_organization_id UUID, p_membership_id UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.membership_id FROM platform_private.staff_membership_identity(p_organization_id, p_membership_id) i
  WHERE i.system_role <> 'admin' AND platform_private.staff_works_sales(p_organization_id, i.membership_id)
$$;

-- Живые ответы версии: своей, если человек её завёл, иначе общей (p_owner NULL — всегда общей). У общего ответа origin_id —
-- он сам. Из общей папки — только прямые дети: короткие страницы и PDF, как у читателей 433 и 461.
CREATE FUNCTION platform_private.quick_reply_items(p_organization_id UUID, p_owner UUID)
RETURNS TABLE (id UUID, origin_id UUID, kind TEXT, title TEXT, body TEXT, version INTEGER, blob_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.id, o.origin_node_id, o.kind, o.title, o.body, o.version, o.blob_id
  FROM platform_private.quick_reply_own_items o
  WHERE o.organization_id = p_organization_id AND o.membership_id = p_owner AND o.archived_at IS NULL
  UNION ALL
  SELECT k.id, k.id, CASE WHEN k.kind = 'page' THEN 'text' ELSE 'pdf' END, k.title, k.body, k.version,
    CASE WHEN k.kind = 'file' THEN k.blob_id END
  FROM platform_private.kb_nodes k
  WHERE k.organization_id = p_organization_id AND k.parent_id = platform_private.quick_replies_folder(p_organization_id)
    AND k.area = 'internal' AND k.deleted_at IS NULL AND k.archived_at IS NULL
    AND ((k.kind = 'page' AND length(k.body) <= 3000)
      OR (k.kind = 'file' AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)))
    AND NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_own_sets s
      WHERE s.organization_id = p_organization_id AND s.membership_id = p_owner)
$$;

-- Файл, который этот сотрудник может отправить сейчас: PDF его версии, проверенный и не больше предела; иначе пусто.
CREATE FUNCTION platform_private.quick_reply_sendable_file(p_organization_id UUID, p_membership_id UUID, p_node_id UUID)
RETURNS TABLE (blob_id UUID, title TEXT) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.blob_id, i.title
  FROM platform_private.quick_reply_items(p_organization_id, platform_private.quick_replies_owner(p_organization_id, p_membership_id)) i
  JOIN platform_private.kb_blobs b ON b.id = i.blob_id AND b.organization_id = p_organization_id
  WHERE p_node_id IN (i.id, i.origin_id) AND i.kind = 'pdf'
    AND b.state = 'ready' AND b.scan_status = 'clean' AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes()
$$;

-- ---------------------------------------------------------------------------
-- 3. Чтения: меню «/» и просмотр файла. Права и форма ответа прежние, меняется только «чья версия».
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.quick_reply_menu_texts(p_organization_id UUID, p_membership_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'body', p.body) ORDER BY p.title, p.id), '[]'::JSONB)
  FROM (
    SELECT i.id, i.title, i.body
    FROM platform_private.quick_reply_items(p_organization_id, platform_private.quick_replies_owner(p_organization_id, p_membership_id)) i
    WHERE i.kind = 'text' AND btrim(i.body) <> ''
    ORDER BY i.title, i.id LIMIT 100
  ) p
$$;

CREATE OR REPLACE FUNCTION platform.inbox_quick_replies_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.read.full') THEN
    RAISE EXCEPTION 'inbox_quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN platform_private.quick_reply_menu_texts(p_organization_id, a.membership_id);
END;
$$;

CREATE OR REPLACE FUNCTION platform.case_chat_quick_replies_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT (
       platform_private.staff_has_permission(p_organization_id, a.membership_id, 'case.read.full')
    OR platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.read.full')) THEN
    RAISE EXCEPTION 'case_chat_quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN platform_private.quick_reply_menu_texts(p_organization_id, a.membership_id);
END;
$$;

CREATE OR REPLACE FUNCTION platform.quick_reply_files_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.manual.send') THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title) ORDER BY f.title, f.id)
    FROM (
      SELECT i.id, i.title
      FROM platform_private.quick_reply_items(p_organization_id, platform_private.quick_replies_owner(p_organization_id, a.membership_id)) i
      JOIN platform_private.kb_blobs b ON b.id = i.blob_id AND b.organization_id = p_organization_id
      WHERE i.kind = 'pdf' AND b.state = 'ready' AND b.scan_status = 'clean'
        AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes()
      ORDER BY i.title, i.id LIMIT 200
    ) f
  ), '[]'::JSONB);
END;
$$;

-- Просмотр PDF: из своей версии или из общей (её правят те же люди). Чужой файл — «не найден».
CREATE OR REPLACE FUNCTION platform.quick_replies_file_v1(p_organization_id UUID, p_node_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor UUID; n RECORD; b platform_private.kb_blobs;
BEGIN
  actor := platform_private.quick_replies_editor(p_organization_id);
  SELECT i.title, i.blob_id INTO n FROM (
    SELECT * FROM platform_private.quick_reply_items(p_organization_id, platform_private.quick_replies_owner(p_organization_id, actor))
    UNION ALL
    SELECT * FROM platform_private.quick_reply_items(p_organization_id, NULL)
  ) i WHERE i.id = p_node_id AND i.kind = 'pdf' LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO b FROM platform_private.kb_blobs x WHERE x.id = n.blob_id AND x.organization_id = p_organization_id AND x.state = 'ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('title', n.title, 'blob', to_jsonb(b) || jsonb_build_object('parts', (
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.part_index), '[]'::JSONB)
    FROM platform_private.kb_blob_parts x WHERE x.blob_id = b.id)));
END;
$$;

-- Своя версия для экрана «Быстрые ответы»: started — копия уже снята. NULL — своей версии не бывает (администратор).
CREATE FUNCTION platform.quick_replies_own_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE owner UUID;
BEGIN
  owner := platform_private.quick_replies_owner(p_organization_id, platform_private.quick_replies_editor(p_organization_id));
  IF owner IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'started', EXISTS (SELECT 1 FROM platform_private.quick_reply_own_sets s
      WHERE s.organization_id = p_organization_id AND s.membership_id = owner),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'title', l.title, 'body', l.body, 'version', l.version,
        'byteSize', l.byte_size, 'sendable', l.sendable) ORDER BY l.title, l.id)
      FROM (
        SELECT i.id, i.kind, i.title, i.body, i.version, b.byte_size,
          coalesce(b.state = 'ready' AND b.scan_status = 'clean'
            AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes(), FALSE) AS sendable
        FROM platform_private.quick_reply_items(p_organization_id, owner) i
        LEFT JOIN platform_private.kb_blobs b ON b.id = i.blob_id AND b.organization_id = p_organization_id
        ORDER BY i.title, i.id LIMIT 200
      ) l
    ), '[]'::JSONB));
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Запись своей версии. Общую по-прежнему меняют quick_replies_command_v1 и quick_replies_file_save_v1 (461).
-- ---------------------------------------------------------------------------
-- Одна команда над своей версией; поля и право уже проверены вызвавшей функцией. p_blob — новый файл.
CREATE FUNCTION platform_private.quick_replies_own_write(p_organization_id UUID, p_owner UUID, p_request_id UUID, p_command JSONB, p_blob UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  n platform_private.quick_reply_own_items; prior platform_private.kb_requests;
  v_title TEXT := btrim(coalesce(p_command ->> 'title', '')); v_body TEXT := p_command ->> 'body';
  v_archive BOOLEAN := p_command ->> 'op' IS NOT DISTINCT FROM 'archive'; v_kind TEXT;
  fingerprint TEXT := md5('quick_replies_own:' || p_command::TEXT); result JSONB; texts BIGINT; total BIGINT;
BEGIN
  IF p_owner IS NULL THEN RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501'; END IF;
  -- Тот же замок, что у команд общей папки: копия снимается с неё целиком, а не посреди чужой правки.
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge:' || p_organization_id::TEXT, 0));
  SELECT * INTO prior FROM platform_private.kb_requests r WHERE r.organization_id = p_organization_id AND r.request_id = p_request_id;
  IF FOUND THEN
    IF prior.actor_membership_id <> p_owner OR prior.fingerprint <> fingerprint THEN
      RAISE EXCEPTION 'quick_replies_request_conflict' USING ERRCODE = 'PT409';
    END IF;
    RETURN prior.receipt;
  END IF;
  IF NOT v_archive AND (length(v_title) NOT BETWEEN 1 AND 240 OR v_title ~ '[\x00-\x1F\x7F]') THEN
    RAISE EXCEPTION 'quick_replies_invalid_title' USING ERRCODE = '22023';
  END IF;

  -- Первая правка: копия общей версии. Номера версий те же, поэтому правка по устаревшей странице по-прежнему отклоняется.
  INSERT INTO platform_private.quick_reply_own_sets(organization_id, membership_id) VALUES (p_organization_id, p_owner)
  ON CONFLICT DO NOTHING;
  IF FOUND THEN
    IF platform_private.quick_replies_folder(p_organization_id) IS NULL THEN
      RAISE EXCEPTION 'quick_replies_folder_missing' USING ERRCODE = '55000';
    END IF;
    INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, origin_node_id, kind, title, body, version, blob_id)
    SELECT p_organization_id, p_owner, i.id, i.kind, i.title, i.body, i.version, i.blob_id
    FROM platform_private.quick_reply_items(p_organization_id, NULL) i;
  END IF;

  IF p_command ? 'id' THEN
    SELECT * INTO n FROM platform_private.quick_reply_own_items o
    WHERE o.organization_id = p_organization_id AND o.membership_id = p_owner AND o.archived_at IS NULL
      AND (p_command ->> 'id')::UUID IN (o.id, o.origin_node_id)
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
    IF n.version IS DISTINCT FROM (p_command ->> 'expectedVersion')::INTEGER THEN
      RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
    END IF;
    v_kind := n.kind;
  ELSE
    v_kind := CASE WHEN p_blob IS NULL THEN 'text' ELSE 'pdf' END;
  END IF;
  IF p_blob IS NOT NULL AND v_kind <> 'pdf' THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT v_archive THEN
    IF v_kind = 'pdf' AND v_body IS NOT NULL THEN RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023'; END IF;
    IF v_kind = 'text' AND (v_body IS NULL OR btrim(v_body) = '' OR length(v_body) > 3000) THEN
      RAISE EXCEPTION 'quick_replies_invalid_body' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_archive THEN
    UPDATE platform_private.quick_reply_own_items o SET archived_at = now(), version = o.version + 1, updated_at = now()
    WHERE o.id = n.id RETURNING * INTO n;
  ELSIF n.id IS NOT NULL THEN
    UPDATE platform_private.quick_reply_own_items o SET title = v_title, body = coalesce(v_body, ''),
      blob_id = coalesce(p_blob, o.blob_id), version = o.version + 1, updated_at = now()
    WHERE o.id = n.id RETURNING * INTO n;
  ELSE
    -- Не больше, чем показывают читатели: 100 текстов в «/», 200 ответов на экране (как у общей, 461).
    SELECT count(*) FILTER (WHERE i.kind = 'text' AND btrim(i.body) <> ''), count(*) INTO texts, total
    FROM platform_private.quick_reply_items(p_organization_id, p_owner) i;
    IF total >= 200 OR (v_kind = 'text' AND texts >= 100) THEN
      RAISE EXCEPTION 'quick_replies_limit' USING ERRCODE = '54000';
    END IF;
    INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, kind, title, body, blob_id)
    VALUES (p_organization_id, p_owner, v_kind, v_title, coalesce(v_body, ''), p_blob) RETURNING * INTO n;
  END IF;

  result := jsonb_build_object('id', n.id, 'version', n.version);
  INSERT INTO platform_private.kb_requests(organization_id, request_id, actor_membership_id, fingerprint, receipt)
  VALUES (p_organization_id, p_request_id, p_owner, fingerprint, result);
  RETURN result;
END;
$$;

-- Тексты, переименование и «Убрать» в своей версии: те же команды, что у quick_replies_command_v1.
CREATE FUNCTION platform.quick_replies_own_command_v1(p_organization_id UUID, p_request_id UUID, p_command JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor UUID; op TEXT;
BEGIN
  actor := platform_private.quick_replies_editor(p_organization_id);
  IF p_request_id IS NULL OR jsonb_typeof(p_command) IS DISTINCT FROM 'object' OR octet_length(p_command::TEXT) > 32768 THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  op := p_command ->> 'op';
  IF op IS NULL OR op NOT IN ('create_text', 'update', 'archive') OR (op <> 'create_text' AND p_command ->> 'id' IS NULL) OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_command) AS k(key)
    WHERE k.key <> ALL (CASE op
      WHEN 'create_text' THEN ARRAY['op', 'title', 'body']
      WHEN 'update' THEN ARRAY['op', 'id', 'expectedVersion', 'title', 'body']
      ELSE ARRAY['op', 'id', 'expectedVersion'] END)) THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN platform_private.quick_replies_own_write(p_organization_id,
    platform_private.quick_replies_owner(p_organization_id, actor), p_request_id, p_command, NULL);
END;
$$;

-- Сервер приложения: новый PDF в своей версии сотрудника или замена файла (как quick_replies_file_save_v1).
CREATE FUNCTION platform.quick_replies_own_file_save_v1(p_organization_id UUID, p_membership_id UUID, p_request_id UUID, p_command JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_blob UUID;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF NOT platform_private.staff_has_permission(p_organization_id, p_membership_id, 'lead.sales.workflow.manage') THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_command) IS DISTINCT FROM 'object' OR (p_command ? 'id' AND p_command ->> 'id' IS NULL) OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_command) AS k(key) WHERE k.key <> ALL (ARRAY['id', 'expectedVersion', 'title', 'blobId'])) THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT x.id INTO v_blob FROM platform_private.kb_blobs x
  WHERE x.id = (p_command ->> 'blobId')::UUID AND x.organization_id = p_organization_id AND x.area = 'internal'
    AND x.state = 'ready' AND x.scan_status = 'clean' AND x.byte_size <= platform_private.quick_reply_pdf_max_bytes();
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_blob_not_ready' USING ERRCODE = 'PT409'; END IF;
  RETURN platform_private.quick_replies_own_write(p_organization_id,
    platform_private.quick_replies_owner(p_organization_id, p_membership_id), p_request_id, p_command, v_blob);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Отправка PDF (462, 472): файл ищется в версии того, кто отправляет. Остальная цепочка не меняется.
-- ---------------------------------------------------------------------------
-- node_id теперь называет и ответ своей версии; жив ли файл, по-прежнему проверяется перед каждой отправкой.
ALTER TABLE platform_private.quick_reply_file_sends DROP CONSTRAINT quick_reply_file_sends_node_id_fkey;

CREATE FUNCTION pg_temp.quick_replies_personal_replace(p_signature TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_definition TEXT := pg_get_functiondef(to_regprocedure(p_signature));
BEGIN
  IF (length(v_definition) - length(replace(v_definition, p_old, ''))) / length(p_old) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'quick_replies_personal_replace_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_definition, p_old, p_new);
END
$$;
SELECT pg_temp.quick_replies_personal_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$IF platform_private.quick_reply_sendable_blob(p_organization_id, s.node_id) IS DISTINCT FROM s.blob_id THEN$old$,
  $new$IF (SELECT f.blob_id FROM platform_private.quick_reply_sendable_file(p_organization_id, s.membership_id, s.node_id) f)
      IS DISTINCT FROM s.blob_id THEN$new$);
SELECT pg_temp.quick_replies_personal_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$v_blob := platform_private.quick_reply_sendable_blob(p_organization_id, p_node_id);$old$,
  $new$SELECT f.blob_id, f.title INTO v_blob, v_name
  FROM platform_private.quick_reply_sendable_file(p_organization_id, actor.actor_membership_id, p_node_id) f;$new$);
SELECT pg_temp.quick_replies_personal_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$SELECT btrim(regexp_replace(regexp_replace(k.title, '\.pdf$', '', 'i'), '[/\\:*?"<>|[:space:][:cntrl:]]+', ' ', 'g')) INTO v_name
  FROM platform_private.kb_nodes k WHERE k.organization_id = p_organization_id AND k.id = p_node_id;$old$,
  $new$v_name := btrim(regexp_replace(regexp_replace(v_name, '\.pdf$', '', 'i'), '[/\\:*?"<>|[:space:][:cntrl:]]+', ' ', 'g'));$new$);
SELECT pg_temp.quick_replies_personal_replace('platform.quick_reply_file_send_v1(uuid,uuid)',
  $old$IF platform_private.quick_reply_sendable_blob(p_organization_id, s.node_id) IS DISTINCT FROM s.blob_id THEN$old$,
  $new$IF (SELECT f.blob_id FROM platform_private.quick_reply_sendable_file(p_organization_id, s.membership_id, s.node_id) f)
      IS DISTINCT FROM s.blob_id THEN$new$);
DROP FUNCTION platform_private.quick_reply_sendable_blob(UUID, UUID);

REVOKE ALL ON FUNCTION platform_private.quick_replies_owner(UUID, UUID), platform_private.quick_reply_items(UUID, UUID),
  platform_private.quick_reply_sendable_file(UUID, UUID, UUID), platform_private.quick_reply_menu_texts(UUID, UUID),
  platform_private.quick_replies_own_write(UUID, UUID, UUID, JSONB, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform.quick_replies_own_v1(UUID), platform.quick_replies_own_command_v1(UUID, UUID, JSONB),
  platform.quick_replies_own_file_save_v1(UUID, UUID, UUID, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.quick_replies_own_v1(UUID), platform.quick_replies_own_command_v1(UUID, UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION platform.quick_replies_own_file_save_v1(UUID, UUID, UUID, JSONB) TO service_role;

COMMIT;
