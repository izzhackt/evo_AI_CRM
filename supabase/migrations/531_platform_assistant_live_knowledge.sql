-- 531: «База знаний» и помощник в чате ОП - одни и те же тексты (задание владельца 01.01.2027: «живая база знаний вместо копии»,
-- «нужна отметка "для клиентов" у материалов и синхронизация при каждом изменении»).
--
-- Было: страницы «Базы знаний» скопированы помощнику один раз, 08.10.2026. Правка страницы до него не доходила, новая страница не
-- появлялась, убранная продолжала отвечать.
--
-- Стало.
--  1) Отметка страницы `platform_private.ai_kb_marks`: `client` - можно цитировать клиенту, `internal` - только сотрудникам,
--     `none` - помощник не читает. Ставит администратор; «для клиентов» - только с подтверждением.
--  2) Без отметки действует прежнее правило первого наполнения: страницы трёх корневых папок по их классу (согласованное для
--     клиентов - `client`, согласованное внутреннее - `internal`). К внутренним добавлены 48 страниц класса
--     `owner_approved_internal_knowledge`: их владелец согласовал 23.10.2026, уже после копирования. Новая страница без класса
--     сама к клиенту не попадает, её надо отметить.
--  3) Синхронизация - триггером на каждое изменение страницы или папки, кнопки «синхронизировать» нет. Редактор сохраняет сам по
--     ходу печати, поэтому ждущая копия обновляется на месте, а в работу уходит через 30 секунд.
--  4) Сбой синхронизации не мешает сохранить страницу: состояние «не обновлено» видно в редакторе, следующая правка повторит.
--  5) Копия, удалённая сотрудником из материалов помощника, не возвращается сама: страница получает отметку `none`, остальные её
--     копии тоже перестают отвечать. То же - для копий, удалённых до этой миграции: их находит журнал.
--  6) «Для клиентов» действует на живую копию сразу, только если её текст равен тексту страницы. Иначе клиентам уходит новая
--     копия, а прежняя до её готовности остаётся внутренней: из неё могли что-то убрать. Сужение действует сразу.
--
-- Аудиторию, которую сотрудник раньше поменял у копии в материалах, синхронизация сохраняет.
BEGIN;

DO $assistant_kb_guard$
BEGIN
  IF to_regclass('platform_private.ai_kb_marks') IS NOT NULL THEN
    RAISE EXCEPTION 'assistant_kb_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure('platform_ai_agent.document_index_v1(uuid,text,jsonb)'))
    IS DISTINCT FROM '610c3bdaba767552a914e72a747cdef5' THEN
    RAISE EXCEPTION 'assistant_kb_anchor_drift: document_index_v1 is not the definition this migration was written against' USING ERRCODE = '55000';
  END IF;
END
$assistant_kb_guard$;

CREATE TABLE platform_private.ai_kb_marks (
  node_id UUID PRIMARY KEY REFERENCES platform_private.kb_nodes(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  audience TEXT NOT NULL CHECK (audience IN ('client', 'internal', 'none')),
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE platform_private.ai_kb_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.ai_kb_marks FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Кому страница видна через помощника: 'client', 'internal' или NULL (не читает).
CREATE FUNCTION platform_private.ai_kb_page_audience(p_node platform_private.kb_nodes) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN p_node.area <> 'internal' OR p_node.kind <> 'page' OR p_node.deleted_at IS NOT NULL OR p_node.archived_at IS NOT NULL
      OR btrim(p_node.body) = '' OR char_length(p_node.body) > 2000000 THEN NULL
    WHEN m.audience IS NOT NULL THEN NULLIF(m.audience, 'none')
    WHEN (WITH RECURSIVE up AS (
        SELECT n.id, n.parent_id, n.title, n.deleted_at, n.archived_at FROM platform_private.kb_nodes n WHERE n.id = p_node.parent_id
        UNION ALL
        SELECT n.id, n.parent_id, n.title, n.deleted_at, n.archived_at FROM platform_private.kb_nodes n JOIN up ON n.id = up.parent_id)
      SELECT bool_and(up.deleted_at IS NULL AND up.archived_at IS NULL)
        AND bool_or(up.parent_id IS NULL AND up.title IN ('ИИ-ассистент', 'Компания', 'Страны и поступление')) FROM up)
      THEN CASE p_node.source ->> 'classification'
        WHEN 'historically_approved_general_client_knowledge' THEN 'client'
        WHEN 'historically_approved_internal_knowledge' THEN 'internal'
        WHEN 'owner_approved_internal_knowledge' THEN 'internal' END
  END
  FROM (SELECT 1) one LEFT JOIN platform_private.ai_kb_marks m ON m.node_id = p_node.id
$$;

-- Привести копию страницы у помощника к странице. Повторный вызов без изменений ничего не делает.
CREATE FUNCTION platform_private.ai_kb_sync_page(p_node_id UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n platform_private.kb_nodes; v_live platform_private.ai_documents; v_pending platform_private.ai_documents;
  v_audience TEXT; v_title TEXT; v_ref JSONB; v_id UUID; v_same BOOLEAN; v_widen BOOLEAN; v_count BIGINT;
BEGIN
  SELECT * INTO n FROM platform_private.kb_nodes k WHERE k.id = p_node_id;
  -- Организация, где помощника не настраивали, копий не заводит.
  IF NOT FOUND OR n.kind <> 'page' OR n.area <> 'internal'
    OR NOT EXISTS (SELECT 1 FROM platform_private.ai_settings s WHERE s.organization_id = n.organization_id) THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_kb_sync:' || n.id::TEXT, 0));
  v_audience := platform_private.ai_kb_page_audience(n);
  SELECT * INTO v_live FROM platform_private.ai_documents d
  WHERE d.organization_id = n.organization_id AND d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' = n.id::TEXT
    AND d.status IN ('ready', 'review') ORDER BY d.created_at DESC, d.id DESC LIMIT 1 FOR UPDATE;

  IF v_audience IS NULL THEN
    UPDATE platform_private.ai_documents d SET status = 'superseded', autosend_allowed = FALSE, lease_owner = NULL, lease_expires_at = NULL,
      reindex_lease_owner = NULL, reindex_lease_expires_at = NULL, row_version = d.row_version + 1, updated_at = statement_timestamp()
    WHERE d.organization_id = n.organization_id AND d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' = n.id::TEXT
      AND d.status <> 'superseded';
    DELETE FROM platform_private.ai_chunks c USING platform_private.ai_documents d
    WHERE d.id = c.document_id AND d.organization_id = n.organization_id AND d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' = n.id::TEXT;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count > 0 OR v_live.id IS NOT NULL THEN
      PERFORM platform_private.ai_bump_knowledge(n.organization_id);
    END IF;
    RETURN;
  END IF;

  -- Отметка сильнее всего; без неё остаётся аудитория, которую копии уже поставил сотрудник.
  IF v_live.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM platform_private.ai_kb_marks m WHERE m.node_id = n.id) THEN
    v_audience := v_live.audience;
  END IF;
  v_title := left(btrim(regexp_replace(n.title, '[\x01-\x1F\x7F]', ' ', 'g')), 240);
  -- Та же версия страницы - та же копия, даже если копию переименовали. Переезд в другую папку или решённый вопрос меняют версию
  -- страницы, а не текст: заново читать нечего.
  v_same := v_live.id IS NOT NULL AND (v_live.source_ref ->> 'nodeVersion' = n.version::TEXT OR (v_live.title = v_title AND EXISTS (
    SELECT 1 FROM platform_private.kb_versions v WHERE v.node_id = n.id AND v.version::TEXT = v_live.source_ref ->> 'nodeVersion'
      AND v.snapshot ->> 'body' = n.body)));
  v_widen := v_live.id IS NOT NULL AND v_live.audience = 'internal' AND v_audience = 'client';
  IF v_widen AND v_same AND v_live.content_md IS DISTINCT FROM n.body THEN
    -- Копию правили в «Лаборатории»: администратор открыл клиентам текст страницы, а не её. Читаем страницу заново.
    UPDATE platform_private.ai_documents d SET status = 'superseded', autosend_allowed = FALSE, reindex_lease_owner = NULL,
      reindex_lease_expires_at = NULL, row_version = d.row_version + 1, updated_at = statement_timestamp()
    WHERE d.id = v_live.id;
    DELETE FROM platform_private.ai_chunks c WHERE c.document_id = v_live.id;
    PERFORM platform_private.ai_bump_knowledge(n.organization_id);
    v_live := NULL; v_same := FALSE;
  END IF;
  IF v_live.id IS NOT NULL AND v_live.audience <> v_audience AND (v_same OR NOT v_widen) THEN
    UPDATE platform_private.ai_documents d SET audience = v_audience, autosend_allowed = d.autosend_allowed AND v_audience = 'client',
      row_version = d.row_version + 1, updated_at = statement_timestamp()
    WHERE d.id = v_live.id;
    PERFORM platform_private.ai_bump_knowledge(n.organization_id);
  END IF;
  v_ref := jsonb_build_object('kind', 'knowledge_base', 'nodeId', n.id, 'nodeVersion', n.version::TEXT,
    'classification', n.source ->> 'classification');

  IF v_same THEN
    UPDATE platform_private.ai_documents d SET status = 'superseded', superseded_by_id = v_live.id, lease_owner = NULL, lease_expires_at = NULL,
      row_version = d.row_version + 1, updated_at = statement_timestamp()
    WHERE d.organization_id = n.organization_id AND d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' = n.id::TEXT
      AND d.status IN ('queued', 'processing', 'failed');
    UPDATE platform_private.ai_documents d SET source_ref = v_live.source_ref || v_ref
    WHERE d.id = v_live.id AND d.source_ref ->> 'nodeVersion' <> n.version::TEXT;
    RETURN;
  END IF;

  SELECT * INTO v_pending FROM platform_private.ai_documents d
  WHERE d.organization_id = n.organization_id AND d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' = n.id::TEXT AND d.status = 'queued'
  ORDER BY d.created_at DESC, d.id DESC LIMIT 1 FOR UPDATE;
  IF v_pending.id IS NOT NULL THEN
    UPDATE platform_private.ai_documents d SET title = v_title, content_md = n.body, audience = v_audience, source_ref = v_ref,
      replaces_id = v_live.id, row_version = d.row_version + 1, updated_at = statement_timestamp(), updated_by = n.updated_by
    WHERE d.id = v_pending.id;
    RETURN;
  END IF;
  -- Копия в работе или с ошибкой уступает новой: работник теряет её аренду и ничего не запишет.
  UPDATE platform_private.ai_documents d SET status = 'superseded', lease_owner = NULL, lease_expires_at = NULL,
    row_version = d.row_version + 1, updated_at = statement_timestamp()
  WHERE d.organization_id = n.organization_id AND d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' = n.id::TEXT
    AND d.status IN ('processing', 'failed');
  INSERT INTO platform_private.ai_documents (organization_id, title, kind, audience, status, source, source_ref, content_md, replaces_id,
    created_by, updated_by)
  VALUES (n.organization_id, v_title, 'knowledge', v_audience, 'queued', 'seed_kb', v_ref, n.body, v_live.id, n.updated_by, n.updated_by)
  RETURNING id INTO v_id;
  PERFORM pgmq.send('ai_agent_work_v1', jsonb_build_object('v', 1, 'kind', 'seed', 'ref_id', v_id), 30);
END
$$;

CREATE FUNCTION platform_private.ai_kb_sync_node() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id UUID;
BEGIN
  IF NEW.area <> 'internal' OR NEW.kind NOT IN ('page', 'folder') OR (TG_OP = 'UPDATE' AND NEW.title = OLD.title AND NEW.body = OLD.body
    AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id AND NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at
    AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at AND NEW.version = OLD.version AND NEW.source = OLD.source) THEN
    RETURN NULL;
  END IF;
  BEGIN
    IF NEW.kind = 'page' THEN
      PERFORM platform_private.ai_kb_sync_page(NEW.id);
    ELSIF TG_OP = 'UPDATE' THEN
      FOR v_id IN WITH RECURSIVE down AS (
          SELECT k.id, k.kind FROM platform_private.kb_nodes k WHERE k.parent_id = NEW.id
          UNION ALL SELECT k.id, k.kind FROM platform_private.kb_nodes k JOIN down ON k.parent_id = down.id)
        SELECT down.id FROM down WHERE down.kind = 'page' ORDER BY down.id LOOP
        PERFORM platform_private.ai_kb_sync_page(v_id);
      END LOOP;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Страница важнее копии: правка сохраняется, а состояние копии покажет ai_agent_kb_pages_v1.
    RAISE WARNING 'ai_kb_sync failed for %: % %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END
$$;
CREATE TRIGGER kb_nodes_assistant_sync AFTER INSERT OR UPDATE ON platform_private.kb_nodes
  FOR EACH ROW EXECUTE FUNCTION platform_private.ai_kb_sync_node();

CREATE FUNCTION platform_private.ai_kb_document_deleted() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO platform_private.ai_kb_marks (node_id, organization_id, audience, updated_by)
  SELECT n.id, n.organization_id, 'none', OLD.updated_by FROM platform_private.kb_nodes n
  WHERE n.id::TEXT = OLD.source_ref ->> 'nodeId' AND n.organization_id = OLD.organization_id
  ON CONFLICT (node_id) DO UPDATE SET audience = 'none', updated_by = EXCLUDED.updated_by, updated_at = clock_timestamp();
  -- Удалить могли и ждущую копию, и прежнюю: отвечать не должна ни одна.
  PERFORM platform_private.ai_kb_sync_page(n.id) FROM platform_private.kb_nodes n
  WHERE n.id::TEXT = OLD.source_ref ->> 'nodeId' AND n.organization_id = OLD.organization_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER ai_documents_kb_deleted AFTER DELETE ON platform_private.ai_documents
  FOR EACH ROW WHEN (OLD.source = 'seed_kb' AND OLD.status <> 'superseded') EXECUTE FUNCTION platform_private.ai_kb_document_deleted();

-- Состояние страниц у помощника: кому видна и дошла ли последняя правка. Страниц - до 200 за раз.
CREATE FUNCTION platform_private.ai_kb_page_json(p_node platform_private.kb_nodes) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('nodeId', p_node.id, 'marked', m.node_id IS NOT NULL,
    'audience', CASE WHEN x.audience IS NULL THEN 'none' WHEN m.node_id IS NULL AND l.audience IS NOT NULL THEN l.audience ELSE x.audience END,
    'sync', CASE
      WHEN x.audience IS NULL THEN 'off'
      WHEN l.source_ref ->> 'nodeVersion' = p_node.version::TEXT THEN 'ready'
      WHEN EXISTS (SELECT 1 FROM platform_private.ai_documents d WHERE d.organization_id = p_node.organization_id AND d.source = 'seed_kb'
        AND d.source_ref ->> 'nodeId' = p_node.id::TEXT AND d.source_ref ->> 'nodeVersion' = p_node.version::TEXT
        AND d.status IN ('queued', 'processing')) THEN 'pending'
      ELSE 'stale' END,
    'syncedAt', l.indexed_at)
  FROM (SELECT platform_private.ai_kb_page_audience(p_node) AS audience) x
  LEFT JOIN platform_private.ai_kb_marks m ON m.node_id = p_node.id
  LEFT JOIN LATERAL (SELECT d.audience, d.source_ref, d.indexed_at FROM platform_private.ai_documents d
    WHERE d.organization_id = p_node.organization_id AND d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' = p_node.id::TEXT
      AND d.status IN ('ready', 'review') ORDER BY d.created_at DESC, d.id DESC LIMIT 1) l ON TRUE
$$;

CREATE FUNCTION platform.ai_agent_kb_pages_v1(p_organization_id UUID, p_node_ids UUID[]) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.ai_admin_actor(p_organization_id);
  IF p_node_ids IS NULL OR cardinality(p_node_ids) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'ai_kb_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('pages', COALESCE((SELECT jsonb_agg(platform_private.ai_kb_page_json(n) ORDER BY n.id)
    FROM platform_private.kb_nodes n WHERE n.organization_id = p_organization_id AND n.id = ANY (p_node_ids)
      AND n.kind = 'page' AND n.area = 'internal'), '[]'::JSONB));
END
$$;

CREATE FUNCTION platform.ai_agent_kb_mark_v1(p_organization_id UUID, p_node_id UUID, p_audience TEXT, p_confirm_client BOOLEAN, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD; v_fp TEXT; v_replay JSONB; n platform_private.kb_nodes; v_before JSONB;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_admin_actor(p_organization_id);
  IF p_audience IS NULL OR p_audience NOT IN ('client', 'internal', 'none') OR p_node_id IS NULL THEN
    RAISE EXCEPTION 'ai_kb_invalid' USING ERRCODE = '22023';
  END IF;
  v_fp := platform_private.ai_fingerprint(jsonb_build_object('nodeId', p_node_id, 'audience', p_audience));
  v_replay := platform_private.ai_request_replay(p_organization_id, p_request_id, v_actor.membership_id, 'kb.mark', v_fp);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
  SELECT * INTO n FROM platform_private.kb_nodes k WHERE k.organization_id = p_organization_id AND k.id = p_node_id
    AND k.kind = 'page' AND k.area = 'internal' AND k.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_kb_page_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_before := platform_private.ai_kb_page_json(n);
  IF p_audience = 'client' AND v_before ->> 'audience' <> 'client' AND p_confirm_client IS NOT TRUE THEN
    RAISE EXCEPTION 'ai_kb_client_confirmation_required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform_private.ai_kb_marks (node_id, organization_id, audience, updated_by)
  VALUES (n.id, n.organization_id, p_audience, v_actor.membership_id)
  ON CONFLICT (node_id) DO UPDATE SET audience = EXCLUDED.audience, updated_by = EXCLUDED.updated_by, updated_at = clock_timestamp();
  PERFORM platform_private.ai_kb_sync_page(n.id);
  RETURN platform_private.ai_request_finish(p_organization_id, p_request_id, v_actor.membership_id, v_actor.profile_id, v_actor.auth_user_id,
    'kb.mark', v_fp, jsonb_build_object('status', 'applied', 'page', platform_private.ai_kb_page_json(n)),
    'ai.agent.document.update', 'kb_node', n.id, v_before, 'ИИ-агент: отметка страницы «Базы знаний» для помощника');
END
$$;

-- Замена копии (271) берёт более строгую аудиторию из прежней и новой. Отметка «для клиентов» на странице сильнее прежней копии,
-- иначе страница, которую только что открыли клиентам, снова стала бы внутренней. Новая копия, переведённая в «внутренние», остаётся такой.
DO $assistant_kb_index$
DECLARE v_old CONSTANT TEXT := $a$CASE WHEN v_audience = 'internal' OR v_doc.audience = 'internal' THEN 'internal'$a$;
  v_new CONSTANT TEXT := $a$CASE WHEN v_doc.audience = 'internal' OR (v_audience = 'internal' AND NOT (v_doc.source = 'seed_kb' AND EXISTS (
        SELECT 1 FROM platform_private.ai_kb_marks m WHERE m.organization_id = v_doc.organization_id
          AND m.node_id::TEXT = v_doc.source_ref ->> 'nodeId' AND m.audience = 'client'))) THEN 'internal'$a$;
  v_def TEXT := pg_get_functiondef('platform_ai_agent.document_index_v1(uuid,text,jsonb)'::REGPROCEDURE);
BEGIN
  IF (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'assistant_kb_anchor_drift: the audience rule of document_index_v1' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$assistant_kb_index$;

-- Догнать то, что разошлось с 08.10.2026: та же функция, что и у триггера. Копию, которую сотрудник удалил раньше, не возвращаем:
-- удаление записано в журнале, живой копии нет - значит, отметка `none`. Страница, с которой копия не сошлась, остальным не мешает:
-- в редакторе у неё «не обновлено».
CREATE FUNCTION platform_private.ai_kb_catch_up() RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id UUID;
BEGIN
  INSERT INTO platform_private.ai_kb_marks (node_id, organization_id, audience, updated_by)
  SELECT DISTINCT ON (n.id) n.id, n.organization_id, 'none', e.actor_membership_id
  FROM platform.audit_events e
  JOIN platform_private.kb_nodes n ON n.organization_id = e.organization_id AND n.id::TEXT = e.before_state #>> '{sourceRef,nodeId}'
  WHERE e.action = 'ai.agent.document.delete' AND e.before_state ->> 'source' = 'seed_kb' AND e.before_state ->> 'status' <> 'superseded'
    AND n.area = 'internal' AND n.kind = 'page'
    AND NOT EXISTS (SELECT 1 FROM platform_private.ai_documents d WHERE d.organization_id = n.organization_id AND d.source = 'seed_kb'
      AND d.source_ref ->> 'nodeId' = n.id::TEXT AND d.status <> 'superseded')
  ORDER BY n.id, e.created_at DESC
  ON CONFLICT (node_id) DO NOTHING;
  FOR v_id IN SELECT n.id FROM platform_private.kb_nodes n WHERE n.area = 'internal' AND n.kind = 'page' ORDER BY n.id LOOP
    BEGIN
      PERFORM platform_private.ai_kb_sync_page(v_id);
    EXCEPTION WHEN unique_violation OR check_violation THEN
      RAISE WARNING 'ai_kb_sync failed for %: % %', v_id, SQLSTATE, SQLERRM;
    END;
  END LOOP;
END
$$;

DO $assistant_kb_acl$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['platform_private.ai_kb_page_audience(platform_private.kb_nodes)', 'platform_private.ai_kb_sync_page(uuid)',
    'platform_private.ai_kb_sync_node()', 'platform_private.ai_kb_document_deleted()', 'platform_private.ai_kb_catch_up()',
    'platform_private.ai_kb_page_json(platform_private.kb_nodes)', 'platform.ai_agent_kb_pages_v1(uuid,uuid[])',
    'platform.ai_agent_kb_mark_v1(uuid,uuid,text,boolean,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent', f);
    IF f LIKE 'platform.%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
    END IF;
  END LOOP;
END
$assistant_kb_acl$;

SELECT platform_private.ai_kb_catch_up();

COMMIT;
