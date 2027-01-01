-- Поиск знаний для ИИ пропускает страницы «На уточнении» (план владельца 01.01.2027, раздел 8 п. 1). Номер временный: выдаст
-- ведущая сессия перед слиянием.
--
-- Было. Страница «Базы знаний» с нерешённым вопросом («На уточнении», `kb_nodes.review_question`) находилась как обычная:
-- агенты каталога читали её в `search_knowledge`, помощник в чате - по копии этой страницы в своих документах (`seed_kb`).
-- Стало. Пока вопрос записан, ни один поиск ИИ не отдаёт ни страницу, ни её копию; помеченный файл скрыт так же (на случай
-- копий файлов). Вопрос закрыли (поле очищено) - страница снова находится сразу, переиндексировать нечего. Сотрудники видят и
-- ищут эти страницы как раньше. Подтверждённый в «Лаборатории» ответ, построенный на такой странице, тоже не отдаётся, пока
-- вопрос открыт; появление и решение вопроса поднимают версию знаний, и готовые черновики помощника устаревают.
--
-- Три действующие функции меняются заменой проверенных фрагментов (приём 493): фрагмента нет или их стало больше - миграция
-- падает, а не затирает чужую правку. Владелец, права, сигнатуры и ответы прежние.
-- Повторное применение - knowledge_review_filter_already_applied.

BEGIN;

-- Настройку `hnsw.*` у функции можно сохранить, только когда библиотека векторов уже загружена в соединение (приём 269).
SELECT '[0]'::public.halfvec IS NOT NULL AS knowledge_review_vector_loaded;

DO $guard$
BEGIN
  IF to_regprocedure('platform_private.kb_nodes_under_review(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'knowledge_review_filter_already_applied' USING ERRCODE = '55000';
  END IF;
END
$guard$;

CREATE FUNCTION platform_private.kb_nodes_under_review(p_organization_id UUID)
RETURNS UUID[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(array_agg(n.id), '{}'::UUID[]) FROM platform_private.kb_nodes n
  WHERE n.organization_id = p_organization_id AND n.review_question <> ''
$$;

-- Копии этих записей среди документов помощника и агентов.
CREATE FUNCTION platform_private.kb_documents_under_review(p_organization_id UUID)
RETURNS UUID[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(array_agg(d.id), '{}'::UUID[]) FROM platform_private.ai_documents d
  WHERE d.organization_id = p_organization_id AND d.source = 'seed_kb'
    AND d.source_ref ->> 'nodeId' IN (SELECT q.id::TEXT FROM unnest(platform_private.kb_nodes_under_review(p_organization_id)) AS q(id))
$$;

REVOKE ALL ON FUNCTION platform_private.kb_nodes_under_review(UUID), platform_private.kb_documents_under_review(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

CREATE FUNCTION pg_temp.knowledge_review_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT := pg_get_functiondef(to_regprocedure(p_signature)); matches INTEGER;
BEGIN
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'knowledge_review_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END
$$;

-- Агенты каталога: к тому, что закрыл администратор, добавляется то, что ждёт уточнения.
SELECT pg_temp.knowledge_review_replace('platform.ai_agent_tool_search_knowledge_v1(uuid,text,jsonb,public.halfvec)',
  $old$v_hidden_docs := platform_private.ai_agent_brain_hidden_documents(p_organization_id, p_agent_key);$old$,
  $new$v_hidden_docs := platform_private.ai_agent_brain_hidden_documents(p_organization_id, p_agent_key)
    || platform_private.kb_documents_under_review(p_organization_id);$new$, 1);
SELECT pg_temp.knowledge_review_replace('platform.ai_agent_tool_search_knowledge_v1(uuid,text,jsonb,public.halfvec)',
  $old$v_hidden_nodes := platform_private.ai_agent_brain_hidden_nodes(p_organization_id, p_agent_key);$old$,
  $new$v_hidden_nodes := platform_private.ai_agent_brain_hidden_nodes(p_organization_id, p_agent_key)
    || platform_private.kb_nodes_under_review(p_organization_id);$new$, 1);

-- Помощник в чате (окно и ночной режим берут один ранжирующий поиск).
SELECT pg_temp.knowledge_review_replace('platform_private.ai_search_rank(uuid,text,public.halfvec[],text[])',
  $old$AND d.id <> ALL ((SELECT platform_private.ai_agent_brain_hidden_documents(p_organization_id, 'assistant'))::UUID[])$old$,
  $new$AND d.id <> ALL ((SELECT platform_private.ai_agent_brain_hidden_documents(p_organization_id, 'assistant'))::UUID[])
        AND d.id <> ALL ((SELECT platform_private.kb_documents_under_review(p_organization_id))::UUID[])$new$, 3);

-- Подтверждённый ответ по странице с открытым вопросом не действует (как по закрытому файлу, 493).
SELECT pg_temp.knowledge_review_replace('platform_private.ai_example_stale(platform_private.ai_golden_examples,platform_private.ai_settings)',
  $old$OR d.id = ANY ((SELECT platform_private.ai_agent_brain_hidden_documents(p_example.organization_id, 'assistant'))::UUID[])$old$,
  $new$OR d.id = ANY ((SELECT platform_private.ai_agent_brain_hidden_documents(p_example.organization_id, 'assistant'))::UUID[])
        OR d.id = ANY ((SELECT platform_private.kb_documents_under_review(p_example.organization_id))::UUID[])$new$, 1);

-- Вопрос появился или решён - знания помощника изменились.
CREATE FUNCTION platform_private.kb_review_changed() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.ai_bump_knowledge(NEW.organization_id);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION platform_private.kb_review_changed()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
CREATE TRIGGER kb_nodes_review_changed AFTER UPDATE ON platform_private.kb_nodes
  FOR EACH ROW WHEN ((OLD.review_question = '') IS DISTINCT FROM (NEW.review_question = ''))
  EXECUTE FUNCTION platform_private.kb_review_changed();

NOTIFY pgrst, 'reload schema';

COMMIT;
