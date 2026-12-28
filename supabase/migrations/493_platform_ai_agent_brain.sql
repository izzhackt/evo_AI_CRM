-- 493: «Мозг агента» - администратор видит папками всё, что знает каждый ИИ-агент, и сам решает, чем агент пользуется
-- (задание владельца 27.12.2026: «brain for every agent, make a folder interface with all info inside»).
--
-- Было. Три инструмента агентов (`search_knowledge`, `get_company_facts`, `search_catalog`) отдавали всем семи агентам одно и
-- то же: все загруженные файлы, все страницы «Базы знаний», все факты и весь каталог. Дать файл одному агенту или убрать у него
-- лишнее было нельзя, а посмотреть, что агент знает, - негде.
--
-- Стало.
--  1) `platform_private.ai_agent_brain_hidden` - что от какого агента закрыто. Пустая таблица = прежнее поведение: после выпуска
--     ни один агент ничего не теряет. Закрыть можно раздел, папку или страницу «Базы знаний», файл, факт или группу фактов.
--     Закрытая папка закрывает всё внутри, в том числе то, что появится в ней позже. Ссылка (`ref`) - постоянный код или id, не
--     подпись.
--  2) Запрет проверяют сами функции инструментов, а не интерфейс: закрытое агент не находит ни словами, ни по смыслу. Копия
--     страницы «Базы знаний» среди документов (`seed_kb`) закрывается вместе со страницей.
--  3) Файл, загруженный из «мозга» агента, видит только этот агент: от остальных агентов и от «Помощника в чате ОП»
--     (`assistant`) он закрывается в той же транзакции. Поэтому запрет знает и поиск помощника (`ai_search_rank`).
--  4) Новая версия файла наследует запреты прежней (триггер на вставку), иначе закрытый файл открылся бы сам.
--  5) Читать и менять «мозг» может только администратор; каждое изменение пишется в журнал (`ai.agent.config.change`).
--
-- Четыре действующие функции меняются заменой проверенных фрагментов (приём 282 и 320) и только если их тело ровно то, на
-- которое написана миграция (md5): иначе миграция падает, а не затирает чужую правку. Владелец, права, сигнатуры и ответы
-- прежние; у закрытого целиком источника в ответе есть `note`, чтобы агент не сказал клиенту «такого у нас нет».
-- Повторное применение - a493_already_applied.

BEGIN;

-- Настройку `hnsw.*` у функции можно поставить, только когда библиотека векторов уже загружена в соединение (приём 269).
SELECT '[0]'::public.halfvec IS NOT NULL AS a493_vector_loaded;

DO $a493_guard$
DECLARE f RECORD;
BEGIN
  IF to_regclass('platform_private.ai_agent_brain_hidden') IS NOT NULL THEN
    RAISE EXCEPTION 'a493_already_applied' USING ERRCODE = '55000';
  END IF;
  FOR f IN SELECT * FROM (VALUES
    ('platform.ai_agent_tool_search_knowledge_v1(uuid,text,jsonb,public.halfvec)', '2dc328b12a810c0fb2fec11099e8ace6'),
    ('platform.ai_agent_tool_get_company_facts_v1(uuid,text,jsonb)', 'c661ae510277c0a8554a22ab807987a9'),
    ('platform.ai_agent_tool_search_catalog_v1(uuid,text,jsonb)', '05e070fec0c78d1edb16b3c4125b6088'),
    ('platform_private.ai_search_rank(uuid,text,public.halfvec[],text[])', '13f0a07ed41b66761688c52b428678db'),
    ('platform_private.ai_example_stale(platform_private.ai_golden_examples,platform_private.ai_settings)', '5ac56c0f955786a6e7becba6dcbb05fe')
  ) AS x(signature, body_md5) LOOP
    IF to_regprocedure(f.signature) IS NULL THEN
      RAISE EXCEPTION 'a493_missing: %', f.signature USING ERRCODE = '55000';
    END IF;
    IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(f.signature)) IS DISTINCT FROM f.body_md5 THEN
      RAISE EXCEPTION 'a493_anchor_drift: % is not the definition 493 was written against', f.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$a493_guard$;

-- ---------------------------------------------------------------------------
-- 1. Что закрыто. Строка = «этот агент этого не видит».
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.ai_agent_brain_hidden (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  agent_key TEXT NOT NULL CHECK (agent_key = 'assistant' OR platform_private.ai_agent_key_known(agent_key)),
  kind TEXT NOT NULL CHECK (kind IN ('section', 'document', 'node', 'fact')),
  ref TEXT NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 160),
  hidden_by_membership_id UUID,
  hidden_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, agent_key, kind, ref)
);
-- Новая версия файла ищет запреты прежней по самому документу.
CREATE INDEX ai_agent_brain_hidden_ref_idx ON platform_private.ai_agent_brain_hidden (organization_id, kind, ref);
ALTER TABLE platform_private.ai_agent_brain_hidden ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_agent_brain_hidden FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.ai_agent_brain_hidden FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 2. Закрытые функции проверки.
-- ---------------------------------------------------------------------------
-- Раздел: files, knowledge (вся база) и её области knowledge.internal / knowledge.clients, facts, catalog.
CREATE FUNCTION platform_private.ai_agent_brain_section_hidden(p_organization_id UUID, p_agent_key TEXT, p_section TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.ai_agent_brain_hidden h
    WHERE h.organization_id = p_organization_id AND h.agent_key = p_agent_key AND h.kind = 'section'
      AND h.ref IN (p_section, split_part(p_section, '.', 1)))
$$;

-- Папки и страницы «Базы знаний»: закрытые сами, вместе с папкой на любой глубине или вместе с областью.
CREATE FUNCTION platform_private.ai_agent_brain_hidden_nodes(p_organization_id UUID, p_agent_key TEXT)
RETURNS UUID[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE closed_areas AS MATERIALIZED (
    SELECT x.area FROM unnest(ARRAY['internal', 'clients']) AS x(area)
    WHERE platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'knowledge.' || x.area)
  ), hidden AS (
    SELECT n.id FROM platform_private.kb_nodes n
    WHERE n.organization_id = p_organization_id AND n.area IN ('internal', 'clients')
      AND (n.area IN (SELECT c.area FROM closed_areas c)
        OR n.id::TEXT IN (SELECT h.ref FROM platform_private.ai_agent_brain_hidden h
          WHERE h.organization_id = p_organization_id AND h.agent_key = p_agent_key AND h.kind = 'node'))
    UNION
    SELECT n.id FROM platform_private.kb_nodes n JOIN hidden p ON n.parent_id = p.id
    WHERE n.organization_id = p_organization_id
  )
  SELECT COALESCE(array_agg(x.id), '{}'::UUID[]) FROM hidden x
$$;

-- «Файлы»: загруженное и записи Лаборатории. Копия живой страницы «Базы знаний» - это сама страница, второй раз её не показываем.
CREATE FUNCTION platform_private.ai_agent_brain_files(p_organization_id UUID)
RETURNS SETOF platform_private.ai_documents LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.* FROM platform_private.ai_documents d
  WHERE d.organization_id = p_organization_id AND d.status <> 'superseded'
    AND NOT (d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' IN (SELECT n.id::TEXT FROM platform_private.kb_nodes n
      WHERE n.organization_id = p_organization_id AND n.kind = 'page' AND n.area IN ('internal', 'clients')
        AND n.deleted_at IS NULL AND n.archived_at IS NULL))
$$;

-- Документы: закрытые сами, копии закрытых страниц и - при закрытых «Файлах» - всё, что лежит в «Файлах».
CREATE FUNCTION platform_private.ai_agent_brain_hidden_documents(p_organization_id UUID, p_agent_key TEXT)
RETURNS UUID[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH closed AS MATERIALIZED (
    SELECT platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'files') AS files,
      platform_private.ai_agent_brain_hidden_nodes(p_organization_id, p_agent_key)::TEXT[] AS nodes
  )
  SELECT COALESCE(array_agg(x.id), '{}'::UUID[]) FROM (
    SELECT d.id FROM platform_private.ai_documents d
    JOIN platform_private.ai_agent_brain_hidden h ON h.organization_id = d.organization_id AND h.agent_key = p_agent_key
      AND h.kind = 'document' AND h.ref = d.id::TEXT
    WHERE d.organization_id = p_organization_id
    UNION
    SELECT d.id FROM platform_private.ai_documents d
    WHERE d.organization_id = p_organization_id AND d.source = 'seed_kb'
      AND d.source_ref ->> 'nodeId' = ANY ((SELECT c.nodes FROM closed c)::TEXT[])
    UNION
    SELECT f.id FROM platform_private.ai_agent_brain_files(p_organization_id) f WHERE (SELECT c.files FROM closed c)
  ) x
$$;

-- Факт: закрыт сам, со своей группой (первая часть темы: course, visa) или со всем разделом. Правка факта создаёт новую строку с
-- той же темой, поэтому запрет держится за тему.
CREATE FUNCTION platform_private.ai_agent_brain_fact_hidden(p_organization_id UUID, p_agent_key TEXT, p_topic TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.ai_agent_brain_hidden h
    WHERE h.organization_id = p_organization_id AND h.agent_key = p_agent_key
      AND ((h.kind = 'section' AND h.ref = 'facts') OR (h.kind = 'fact' AND h.ref IN (p_topic, split_part(p_topic, '.', 1)))))
$$;

-- Источник закрыт целиком: агент узнаёт об этом словами и не выдаёт пустой ответ за «такого нет».
CREATE FUNCTION platform_private.ai_agent_brain_closed_note()
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT 'The administrator switched this source off for this agent. Администратор закрыл этот источник для агента.'
$$;

-- Администратор раздела «ИИ-агенты» и известный агент; возвращает членство для журнала.
CREATE FUNCTION platform_private.ai_agent_brain_admin(p_organization_id UUID, p_agent_key TEXT)
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_staff_actor(p_organization_id, 'ai.agent.manage');
  IF NOT v_actor.is_admin THEN
    RAISE EXCEPTION 'ai_agent_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_agent_key IS NULL OR NOT (p_agent_key = 'assistant' OR platform_private.ai_agent_key_known(p_agent_key)) THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_actor.membership_id;
END
$$;

-- Новая версия файла наследует запреты прежней.
CREATE FUNCTION platform_private.ai_agent_brain_carry_version()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO platform_private.ai_agent_brain_hidden (organization_id, agent_key, kind, ref, hidden_by_membership_id, hidden_at)
  SELECT h.organization_id, h.agent_key, 'document', NEW.id::TEXT, h.hidden_by_membership_id, h.hidden_at
  FROM platform_private.ai_agent_brain_hidden h
  WHERE h.organization_id = NEW.organization_id AND h.kind = 'document' AND h.ref = NEW.replaces_id::TEXT
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;
CREATE TRIGGER ai_agent_brain_carry_version AFTER INSERT ON platform_private.ai_documents
  FOR EACH ROW WHEN (NEW.replaces_id IS NOT NULL) EXECUTE FUNCTION platform_private.ai_agent_brain_carry_version();

-- ---------------------------------------------------------------------------
-- 3. Инструменты агентов и поиск помощника: закрытое не находится.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a493_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT := pg_get_functiondef(to_regprocedure(p_signature)); matches INTEGER;
BEGIN
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a493_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END
$$;

-- search_knowledge: списки закрытого считаются один раз на поиск и стоят в каждой выдаче (русская, простая, по смыслу).
SELECT pg_temp.a493_replace('platform.ai_agent_tool_search_knowledge_v1(uuid,text,jsonb,public.halfvec)',
  $old$  v_tq TSQUERY; v_sq TSQUERY; v_out JSONB;
$old$, $new$  v_tq TSQUERY; v_sq TSQUERY; v_out JSONB;
  v_hidden_docs UUID[]; v_hidden_nodes UUID[];  -- 493: что администратор закрыл от этого агента
$new$, 1);
SELECT pg_temp.a493_replace('platform.ai_agent_tool_search_knowledge_v1(uuid,text,jsonb,public.halfvec)',
  $old$  v_tq := pg_catalog.websearch_to_tsquery('pg_catalog.russian'::REGCONFIG, p_args ->> 'query');
$old$, $new$  IF platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'files')
    AND platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'knowledge.internal')
    AND platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'knowledge.clients') THEN
    RETURN pg_catalog.jsonb_build_object('results', '[]'::JSONB, 'note', platform_private.ai_agent_brain_closed_note());
  END IF;
  v_hidden_docs := platform_private.ai_agent_brain_hidden_documents(p_organization_id, p_agent_key);
  v_hidden_nodes := platform_private.ai_agent_brain_hidden_nodes(p_organization_id, p_agent_key);
  v_tq := pg_catalog.websearch_to_tsquery('pg_catalog.russian'::REGCONFIG, p_args ->> 'query');
$new$, 1);
SELECT pg_temp.a493_replace('platform.ai_agent_tool_search_knowledge_v1(uuid,text,jsonb,public.halfvec)',
  $old$d.status = 'ready' AND d.superseded_by_id IS NULL$old$,
  $new$d.status = 'ready' AND d.superseded_by_id IS NULL AND d.id <> ALL (v_hidden_docs)$new$, 3);
SELECT pg_temp.a493_replace('platform.ai_agent_tool_search_knowledge_v1(uuid,text,jsonb,public.halfvec)',
  $old$n.deleted_at IS NULL AND n.archived_at IS NULL$old$,
  $new$n.deleted_at IS NULL AND n.archived_at IS NULL AND n.id <> ALL (v_hidden_nodes)$new$, 2);
-- Если почти всё закрыто, ближайшие 40 фрагментов могут быть сплошь чужими: индекс продолжает поиск, пока не наберёт свои.
ALTER FUNCTION platform.ai_agent_tool_search_knowledge_v1(UUID, TEXT, JSONB, public.halfvec) SET hnsw.iterative_scan = strict_order;

SELECT pg_temp.a493_replace('platform.ai_agent_tool_get_company_facts_v1(uuid,text,jsonb)',
  $old$  v_today := platform_private.company_facts_today();
$old$, $new$  v_today := platform_private.company_facts_today();
  IF platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'facts') THEN
    RETURN jsonb_build_object('facts', '[]'::JSONB, 'today', v_today, 'truncated', FALSE,
      'note', platform_private.ai_agent_brain_closed_note());
  END IF;
$new$, 1);
SELECT pg_temp.a493_replace('platform.ai_agent_tool_get_company_facts_v1(uuid,text,jsonb)',
  $old$AND (v_prefix IS NULL OR left(f.topic, char_length(v_prefix)) = v_prefix)$old$,
  $new$AND (v_prefix IS NULL OR left(f.topic, char_length(v_prefix)) = v_prefix)
    AND NOT platform_private.ai_agent_brain_fact_hidden(p_organization_id, p_agent_key, f.topic)$new$, 2);

SELECT pg_temp.a493_replace('platform.ai_agent_tool_search_catalog_v1(uuid,text,jsonb)',
  $old$  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'search_catalog', p_args);
$old$, $new$  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'search_catalog', p_args);
  IF platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'catalog') THEN
    RETURN jsonb_build_object('institutions', '[]'::JSONB, 'note', platform_private.ai_agent_brain_closed_note());
  END IF;
$new$, 1);

-- «Помощник в чате ОП»: файл, загруженный одному агенту, в его подсказки не попадает.
SELECT pg_temp.a493_replace('platform_private.ai_search_rank(uuid,text,public.halfvec[],text[])',
  $old$d.superseded_by_id IS NULL AND d.audience = p_audience$old$,
  $new$d.superseded_by_id IS NULL AND d.audience = p_audience
        AND d.id <> ALL ((SELECT platform_private.ai_agent_brain_hidden_documents(p_organization_id, 'assistant'))::UUID[])$new$, 3);
-- Сохранённый пример ответа по закрытому от помощника файлу не подсказывается, пока файл не откроют снова.
SELECT pg_temp.a493_replace('platform_private.ai_example_stale(platform_private.ai_golden_examples,platform_private.ai_settings)',
  $old$OR d.audience IS DISTINCT FROM e.value ->> 'a')$old$,
  $new$OR d.audience IS DISTINCT FROM e.value ->> 'a'
        OR d.id = ANY ((SELECT platform_private.ai_agent_brain_hidden_documents(p_example.organization_id, 'assistant'))::UUID[]))$new$, 1);

-- ---------------------------------------------------------------------------
-- 4. «Мозг агента» для администратора: папка и что в ней.
--    '' - разделы; files; knowledge - области; knowledge.internal | knowledge.clients | knowledge:<id папки>; facts - группы;
--    facts.<группа>; catalog - университеты (закрываются только все вместе). `visible` - положение переключателя, `locked` -
--    закрыто выше (раздел или папка), `hidden` - сколько закрыто внутри, `self` - переключатель самой открытой папки.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_brain_v1(p_organization_id UUID, p_agent_key TEXT, p_folder TEXT DEFAULT '')
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_folder TEXT := COALESCE(p_folder, ''); v_nodes UUID[]; v_docs UUID[]; v_closed BOOLEAN; v_items JSONB; v_path JSONB := '[]'::JSONB;
  v_area TEXT; v_parent platform_private.kb_nodes; v_group TEXT; v_readers JSONB; v_self JSONB;
  v_limit CONSTANT INTEGER := 500;
BEGIN
  PERFORM platform_private.ai_agent_brain_admin(p_organization_id, p_agent_key);
  IF p_agent_key = 'assistant' THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_nodes := platform_private.ai_agent_brain_hidden_nodes(p_organization_id, p_agent_key);

  IF v_folder = '' THEN
    v_docs := platform_private.ai_agent_brain_hidden_documents(p_organization_id, p_agent_key);
    SELECT jsonb_agg(jsonb_build_object('kind', 'section', 'ref', s.ref, 'count', s.total, 'hidden', s.hidden, 'locked', FALSE,
        'visible', NOT platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, s.ref)) ORDER BY s.place)
    INTO v_items
    FROM (
      SELECT 1 AS place, 'files' AS ref, count(*) AS total, count(*) FILTER (WHERE f.id = ANY (v_docs)) AS hidden
      FROM platform_private.ai_agent_brain_files(p_organization_id) f
      UNION ALL
      SELECT 2, 'knowledge', count(*), count(*) FILTER (WHERE n.id = ANY (v_nodes))
      FROM platform_private.kb_nodes n
      WHERE n.organization_id = p_organization_id AND n.kind = 'page' AND n.area IN ('internal', 'clients')
        AND n.deleted_at IS NULL AND n.archived_at IS NULL
      UNION ALL
      SELECT 3, 'facts', count(*),
        count(*) FILTER (WHERE platform_private.ai_agent_brain_fact_hidden(p_organization_id, p_agent_key, f.topic))
      FROM platform_private.company_facts f WHERE f.organization_id = p_organization_id AND f.status = 'active'
      UNION ALL
      SELECT 4, 'catalog', count(*),
        count(*) FILTER (WHERE platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'catalog'))
      FROM platform.catalog_institutions c WHERE c.organization_id = p_organization_id
    ) s;

  ELSIF v_folder = 'files' THEN
    v_docs := platform_private.ai_agent_brain_hidden_documents(p_organization_id, p_agent_key);
    v_closed := platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'files');
    -- Кто ещё видит файл: все агенты и «Помощник в чате ОП»; у агента с закрытыми «Файлами» переключатель файла не решает.
    SELECT jsonb_agg(jsonb_build_object('key', r.key, 'title', r.title,
        'closed', platform_private.ai_agent_brain_section_hidden(p_organization_id, r.key, 'files')) ORDER BY r.place)
    INTO v_readers
    FROM (SELECT a.key, a.title, a.sort_order::INTEGER AS place FROM platform_private.ai_agents a WHERE a.organization_id = p_organization_id
      UNION ALL SELECT 'assistant', NULL, 1000) r;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', 'document', 'ref', d.id, 'visible', NOT d.id = ANY (v_docs),
        'locked', d.id = ANY (v_docs) AND (v_closed OR NOT EXISTS (SELECT 1 FROM platform_private.ai_agent_brain_hidden h
          WHERE h.organization_id = p_organization_id AND h.agent_key = p_agent_key AND h.kind = 'document' AND h.ref = d.id::TEXT)),
        'hiddenFor', (SELECT COALESCE(jsonb_agg(h.agent_key), '[]'::JSONB) FROM platform_private.ai_agent_brain_hidden h
          WHERE h.organization_id = p_organization_id AND h.kind = 'document' AND h.ref = d.id::TEXT),
        'document', platform_private.ai_document_json(d)) ORDER BY d.updated_at DESC, d.id DESC), '[]'::JSONB)
    INTO v_items
    FROM (SELECT f.* FROM platform_private.ai_agent_brain_files(p_organization_id) f ORDER BY f.updated_at DESC, f.id DESC LIMIT v_limit + 1) d;

  ELSIF v_folder = 'knowledge' THEN
    v_closed := platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'knowledge');
    SELECT jsonb_agg(jsonb_build_object('kind', 'section', 'ref', 'knowledge.' || x.area, 'count', x.total, 'hidden', x.hidden,
        'locked', v_closed,
        'visible', NOT platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'knowledge.' || x.area)) ORDER BY x.place)
    INTO v_items
    FROM (SELECT z.place, z.area, count(n.id) AS total, count(n.id) FILTER (WHERE n.id = ANY (v_nodes)) AS hidden
      FROM (VALUES (1, 'internal'), (2, 'clients')) AS z(place, area)
      LEFT JOIN platform_private.kb_nodes n ON n.organization_id = p_organization_id AND n.area = z.area AND n.kind = 'page'
        AND n.deleted_at IS NULL AND n.archived_at IS NULL
      GROUP BY z.place, z.area) x;

  ELSIF v_folder IN ('knowledge.internal', 'knowledge.clients')
    OR v_folder ~ '^knowledge:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    IF v_folder LIKE 'knowledge:%' THEN
      SELECT * INTO v_parent FROM platform_private.kb_nodes n WHERE n.organization_id = p_organization_id
        AND n.id = split_part(v_folder, ':', 2)::UUID AND n.kind = 'folder' AND n.area IN ('internal', 'clients')
        AND n.deleted_at IS NULL AND n.archived_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
      END IF;
      v_area := v_parent.area;
      WITH RECURSIVE up AS (
        SELECT n.id, n.parent_id, n.title, 0 AS depth FROM platform_private.kb_nodes n WHERE n.id = v_parent.id
        UNION ALL
        SELECT n.id, n.parent_id, n.title, u.depth + 1 FROM platform_private.kb_nodes n JOIN up u ON n.id = u.parent_id
        WHERE n.organization_id = p_organization_id AND u.depth < 50
      )
      SELECT jsonb_agg(jsonb_build_object('ref', u.id, 'title', u.title) ORDER BY u.depth DESC) INTO v_path FROM up u;
    ELSE
      v_area := split_part(v_folder, '.', 2);
    END IF;
    v_closed := platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'knowledge.' || v_area)
      OR COALESCE(v_parent.id = ANY (v_nodes), FALSE);
    -- Только то, что агент умеет читать: страницы и папки, где они есть. Файлы самой «Базы знаний» агент не открывает.
    WITH RECURSIVE inside AS (
      SELECT n.id, n.kind, n.title, n.updated_at FROM platform_private.kb_nodes n
      WHERE n.organization_id = p_organization_id AND n.area = v_area AND n.parent_id IS NOT DISTINCT FROM v_parent.id
        AND n.kind IN ('folder', 'page') AND n.deleted_at IS NULL AND n.archived_at IS NULL
    ), tree AS (
      SELECT i.id AS top, i.id, i.kind FROM inside i WHERE i.kind = 'folder'
      UNION
      SELECT t.top, n.id, n.kind FROM tree t JOIN platform_private.kb_nodes n ON n.parent_id = t.id
      WHERE n.organization_id = p_organization_id AND n.kind IN ('folder', 'page') AND n.deleted_at IS NULL AND n.archived_at IS NULL
    ), counted AS (
      SELECT t.top, count(*) AS total, count(*) FILTER (WHERE t.id = ANY (v_nodes)) AS hidden
      FROM tree t WHERE t.kind = 'page' GROUP BY t.top
    ), listed AS (
      SELECT i.*, c.total, c.hidden FROM inside i LEFT JOIN counted c ON c.top = i.id
      WHERE i.kind = 'page' OR c.total > 0
      ORDER BY i.kind, i.title, i.id LIMIT v_limit + 1
    )
    SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind', 'node', 'ref', l.id, 'node', l.kind, 'title', l.title,
        'count', l.total, 'hidden', l.hidden, 'updatedAt', l.updated_at, 'visible', NOT l.id = ANY (v_nodes), 'locked', v_closed))
      ORDER BY l.kind, l.title, l.id), '[]'::JSONB)
    INTO v_items FROM listed l;

  ELSIF v_folder = 'facts' THEN
    v_closed := platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'facts');
    SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', 'fact', 'ref', g.ref, 'count', g.total, 'hidden', g.hidden, 'locked', v_closed,
        'visible', NOT platform_private.ai_agent_brain_fact_hidden(p_organization_id, p_agent_key, g.ref)) ORDER BY g.ref), '[]'::JSONB)
    INTO v_items
    FROM (SELECT split_part(f.topic, '.', 1) AS ref, count(*) AS total,
        count(*) FILTER (WHERE platform_private.ai_agent_brain_fact_hidden(p_organization_id, p_agent_key, f.topic)) AS hidden
      FROM platform_private.company_facts f WHERE f.organization_id = p_organization_id AND f.status = 'active'
      GROUP BY 1) g;

  ELSIF v_folder ~ '^facts\.[a-z0-9]{1,80}$' THEN
    v_group := split_part(v_folder, '.', 2);
    v_closed := platform_private.ai_agent_brain_fact_hidden(p_organization_id, p_agent_key, v_group);
    SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', 'fact', 'ref', f.topic, 'id', f.id, 'audience', f.audience,
        'statement', f.statement_ru, 'locked', v_closed,
        'visible', NOT platform_private.ai_agent_brain_fact_hidden(p_organization_id, p_agent_key, f.topic))
      ORDER BY f.topic, f.audience), '[]'::JSONB)
    INTO v_items
    FROM (SELECT x.* FROM platform_private.company_facts x WHERE x.organization_id = p_organization_id AND x.status = 'active'
        AND split_part(x.topic, '.', 1) = v_group
      ORDER BY x.topic, x.audience LIMIT v_limit + 1) f;
    IF jsonb_array_length(v_items) = 0 THEN
      RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
    END IF;

  ELSIF v_folder = 'catalog' THEN
    v_closed := platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'catalog');
    SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', 'institution', 'ref', c.id, 'title', c.institution_name, 'country', c.country_code,
        'city', c.city, 'visible', NOT v_closed, 'locked', TRUE) ORDER BY c.institution_name, c.id), '[]'::JSONB)
    INTO v_items
    FROM (SELECT x.* FROM platform.catalog_institutions x WHERE x.organization_id = p_organization_id
      ORDER BY x.institution_name, x.id LIMIT v_limit + 1) c;

  ELSE
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_folder <> '' THEN
    v_self := jsonb_build_object('visible', NOT v_closed) || CASE
      WHEN v_parent.id IS NOT NULL THEN jsonb_build_object('kind', 'node', 'ref', v_parent.id,
        'locked', platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'knowledge.' || v_area)
          OR COALESCE(v_parent.parent_id = ANY (v_nodes), FALSE))
      WHEN v_group IS NOT NULL THEN jsonb_build_object('kind', 'fact', 'ref', v_group,
        'locked', platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'facts'))
      ELSE jsonb_build_object('kind', 'section', 'ref', v_folder,
        'locked', v_area IS NOT NULL AND platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'knowledge')) END;
  END IF;

  RETURN jsonb_strip_nulls(jsonb_build_object('folder', v_folder, 'area', v_area, 'path', v_path, 'readers', v_readers,
    'self', v_self, 'truncated', jsonb_array_length(v_items) > v_limit,
    'items', (SELECT COALESCE(jsonb_agg(e ORDER BY o), '[]'::JSONB) FROM jsonb_array_elements(v_items) WITH ORDINALITY AS i(e, o) WHERE o <= v_limit)));
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Закрыть или открыть. Повтор того же запроса возвращает прежний итог, другой ввод с тем же id - конфликт.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_brain_set_v1(p_organization_id UUID, p_agent_key TEXT, p_kind TEXT, p_ref TEXT, p_visible BOOLEAN,
  p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member UUID; v_prior platform.audit_events; v_after JSONB; v_refs TEXT[] := ARRAY[p_ref]; v_was BOOLEAN; v_agent UUID;
  v_uuid CONSTANT TEXT := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  v_member := platform_private.ai_agent_brain_admin(p_organization_id, p_agent_key);
  -- «Помощник в чате ОП» - не агент раздела: у него закрывается только отдельный файл.
  IF p_request_id IS NULL OR p_visible IS NULL OR p_kind IS NULL OR p_ref IS NULL OR (p_agent_key = 'assistant' AND p_kind <> 'document')
    OR (p_kind = 'section' AND p_ref NOT IN ('files', 'knowledge', 'knowledge.internal', 'knowledge.clients', 'facts', 'catalog'))
    OR (p_kind IN ('document', 'node') AND p_ref !~ v_uuid) OR p_kind NOT IN ('section', 'document', 'node', 'fact') THEN
    RAISE EXCEPTION 'ai_agent_invalid_patch' USING ERRCODE = '22023';
  END IF;
  v_after := jsonb_build_object('agentKey', p_agent_key, 'kind', p_kind, 'ref', p_ref, 'visible', p_visible);
  SELECT * INTO v_prior FROM platform.audit_events e WHERE e.request_id = p_request_id;
  IF FOUND THEN
    IF v_prior.organization_id = p_organization_id AND v_prior.actor_membership_id = v_member
      AND v_prior.action = 'ai.agent.config.change' AND v_prior.after_state = v_after THEN
      RETURN jsonb_build_object('status', 'saved', 'visible', p_visible);
    END IF;
    RAISE EXCEPTION 'ai_agent_request_conflict' USING ERRCODE = '40001';
  END IF;

  IF p_kind = 'document' THEN
    -- Файл - это все его версии: пока новая обрабатывается, агент ищет по прежней.
    WITH RECURSIVE versions AS (
      SELECT d.id, d.replaces_id FROM platform_private.ai_documents d WHERE d.organization_id = p_organization_id AND d.id = p_ref::UUID
      UNION
      SELECT d.id, d.replaces_id FROM platform_private.ai_documents d JOIN versions v ON d.replaces_id = v.id OR d.id = v.replaces_id
      WHERE d.organization_id = p_organization_id
    )
    SELECT array_agg(v.id::TEXT) INTO v_refs FROM versions v;
  ELSIF p_kind = 'node' AND NOT EXISTS (SELECT 1 FROM platform_private.kb_nodes n WHERE n.organization_id = p_organization_id
      AND n.id = p_ref::UUID AND n.kind IN ('folder', 'page') AND n.area IN ('internal', 'clients')
      AND n.deleted_at IS NULL AND n.archived_at IS NULL) THEN
    v_refs := NULL;
  ELSIF p_kind = 'fact' AND NOT EXISTS (SELECT 1 FROM platform_private.company_facts f WHERE f.organization_id = p_organization_id
      AND f.status = 'active' AND p_ref IN (f.topic, split_part(f.topic, '.', 1))) THEN
    v_refs := NULL;
  END IF;
  IF v_refs IS NULL THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_was := NOT EXISTS (SELECT 1 FROM platform_private.ai_agent_brain_hidden h WHERE h.organization_id = p_organization_id
    AND h.agent_key = p_agent_key AND h.kind = p_kind AND h.ref = p_ref);
  IF p_visible THEN
    DELETE FROM platform_private.ai_agent_brain_hidden h WHERE h.organization_id = p_organization_id AND h.agent_key = p_agent_key
      AND h.kind = p_kind AND h.ref = ANY (v_refs);
  ELSE
    INSERT INTO platform_private.ai_agent_brain_hidden (organization_id, agent_key, kind, ref, hidden_by_membership_id)
    SELECT p_organization_id, p_agent_key, p_kind, r.ref, v_member FROM unnest(v_refs) AS r(ref)
    ON CONFLICT DO NOTHING;
  END IF;
  -- Готовый ответ помощника действует, пока не сменились знания: после переключения он составляет ответ заново.
  IF p_agent_key = 'assistant' AND v_was IS DISTINCT FROM p_visible THEN
    PERFORM platform_private.ai_bump_knowledge(p_organization_id);
  END IF;
  SELECT a.id INTO v_agent FROM platform_private.ai_agents a WHERE a.organization_id = p_organization_id AND a.key = p_agent_key;
  PERFORM platform_private.ai_agent_audit(p_organization_id, v_member, p_agent_key, 'ai.agent.config.change',
    CASE WHEN v_agent IS NULL THEN 'ai_document' ELSE 'ai_agent' END, COALESCE(v_agent, CASE WHEN p_kind = 'document' THEN p_ref::UUID END),
    jsonb_build_object('agentKey', p_agent_key, 'kind', p_kind, 'ref', p_ref, 'visible', v_was), v_after,
    'ИИ-агенты: изменено, что знает агент', p_request_id);
  RETURN jsonb_build_object('status', 'saved', 'visible', p_visible);
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Файл одному агенту: прежняя загрузка со всеми её проверками, и в той же транзакции файл закрыт от остальных. Повтор
--    запроса и новая версия чужих переключателей не трогают.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_brain_upload_v1(p_organization_id UUID, p_agent_key TEXT, p_document_id UUID, p_title TEXT, p_kind TEXT,
  p_mime_type TEXT, p_byte_size BIGINT, p_byte_sha256 TEXT, p_audience TEXT, p_client_confirmed BOOLEAN, p_company_material BOOLEAN,
  p_replaces_id UUID, p_replaces_version BIGINT, p_scan_proof JSONB, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member UUID; v_known BOOLEAN; v_out JSONB;
BEGIN
  v_member := platform_private.ai_agent_brain_admin(p_organization_id, p_agent_key);
  IF p_agent_key = 'assistant' THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM platform_private.ai_agents_ensure_rows(p_organization_id);
  v_known := EXISTS (SELECT 1 FROM platform_private.ai_documents d WHERE d.id = p_document_id);
  v_out := platform.ai_agent_document_upload_v1(p_organization_id, p_document_id, p_title, p_kind, p_mime_type, p_byte_size, p_byte_sha256,
    p_audience, p_client_confirmed, p_company_material, p_replaces_id, p_replaces_version, p_scan_proof, p_request_id);
  IF NOT v_known AND p_replaces_id IS NULL AND v_out #>> '{document,id}' = p_document_id::TEXT THEN
    INSERT INTO platform_private.ai_agent_brain_hidden (organization_id, agent_key, kind, ref, hidden_by_membership_id)
    SELECT p_organization_id, r.key, 'document', p_document_id::TEXT, v_member
    FROM (SELECT a.key FROM platform_private.ai_agents a WHERE a.organization_id = p_organization_id UNION SELECT 'assistant') r
    WHERE r.key <> p_agent_key
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- 7. Права: закрытые функции - никому, три функции экрана - вошедшим сотрудникам (администратора проверяет сама функция).
-- ---------------------------------------------------------------------------
DO $a493_grants$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid::REGPROCEDURE AS signature, n.nspname FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('platform', 'platform_private') AND p.proname LIKE 'ai\_agent\_brain\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent', f.signature);
    IF f.nspname = 'platform' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.signature);
    END IF;
  END LOOP;
END
$a493_grants$;

NOTIFY pgrst, 'reload schema';

COMMIT;
