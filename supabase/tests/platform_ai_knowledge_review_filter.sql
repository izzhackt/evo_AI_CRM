\set ON_ERROR_STOP on
-- «На уточнении»: поиск знаний ИИ не отдаёт такие страницы и их копии (миграция platform_ai_knowledge_review_filter).
-- Один откатываемый прогон на настоящей цепочке: своя вымышленная организация, тексты и единичные векторы; без провайдера.
-- Proves: the two helpers are closed to every role; a page with an open question and its copy are not found by the catalogue
-- agents' search_knowledge (by words and by vector) nor by the chat assistant's ranking; an upload and a page without a
-- question stay; clearing the question brings the page back at once, writing it again hides it again. A confirmed answer
-- built on such a copy is not valid meanwhile, and a question appearing or being answered raises the knowledge version.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo AKR_KNOWLEDGE_REVIEW_FILTER_SUITE_START

CREATE FUNCTION pg_temp.akr_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('a7b00000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.akr_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'AKR: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.akr_vec(p_i INTEGER) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT '[' || string_agg(CASE WHEN g = p_i THEN '1' ELSE '0' END, ',' ORDER BY g) || ']' FROM generate_series(1, 1536) g
$$;
-- What the sales agent finds (titles, sorted), through the function the MCP server calls.
CREATE FUNCTION pg_temp.akr_agent(p_query TEXT, p_vec INTEGER DEFAULT NULL) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  v := platform.ai_agent_tool_search_knowledge_v1(pg_temp.akr_id(1), 'sales', jsonb_build_object('query', p_query),
    CASE WHEN p_vec IS NOT NULL THEN pg_temp.akr_vec(p_vec)::public.halfvec END);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN COALESCE((SELECT string_agg(t, ' | ' ORDER BY t COLLATE "C") FROM (SELECT DISTINCT e ->> 'document_title' AS t
    FROM jsonb_array_elements(v -> 'results') e) q), '');
END
$$;
-- What the chat assistant ranks for the same question.
CREATE FUNCTION pg_temp.akr_assistant(p_query TEXT, p_vec INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE((SELECT string_agg(t, ' | ' ORDER BY t COLLATE "C") FROM (SELECT DISTINCT d.title AS t
    FROM platform_private.ai_search_rank(pg_temp.akr_id(1), 'client', ARRAY[pg_temp.akr_vec(p_vec)::public.halfvec], ARRAY[p_query]) s
    JOIN platform_private.ai_chunks c ON c.id = s.chunk_id
    JOIN platform_private.ai_documents d ON d.id = c.document_id) q), '')
$$;

GRANT EXECUTE ON FUNCTION pg_temp.akr_id(INTEGER), pg_temp.akr_vec(INTEGER) TO service_role;

INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.akr_id(1), 'AKR Fictional organization', 'active');
SELECT platform_private.ai_agents_ensure_rows(pg_temp.akr_id(1));
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE key = 'sales' AND organization_id = pg_temp.akr_id(1);
INSERT INTO platform_private.kb_nodes (id, organization_id, area, kind, title, body, review_question, updated_by) VALUES
  (pg_temp.akr_id(11), pg_temp.akr_id(1), 'clients', 'page', 'Visa guide', 'The invitation letter is needed for the student visa', '', pg_temp.akr_id(9)),
  (pg_temp.akr_id(12), pg_temp.akr_id(1), 'clients', 'page', 'Visa fees', 'The invitation letter fee is three hundred dollars', 'Сумма устарела?', pg_temp.akr_id(9)),
  (pg_temp.akr_id(13), pg_temp.akr_id(1), 'internal', 'file', 'Old prices.csv', '', 'Это ещё действует?', pg_temp.akr_id(9));
INSERT INTO platform_private.ai_documents (id, organization_id, title, kind, audience, status, source, source_ref) VALUES
  (pg_temp.akr_id(21), pg_temp.akr_id(1), 'Копия: visa guide', 'knowledge', 'client', 'ready', 'seed_kb', jsonb_build_object('nodeId', pg_temp.akr_id(11))),
  (pg_temp.akr_id(22), pg_temp.akr_id(1), 'Копия: visa fees', 'knowledge', 'client', 'ready', 'seed_kb', jsonb_build_object('nodeId', pg_temp.akr_id(12))),
  (pg_temp.akr_id(23), pg_temp.akr_id(1), 'Загруженный файл', 'text', 'client', 'ready', 'upload', '{}'),
  (pg_temp.akr_id(24), pg_temp.akr_id(1), 'Копия: marked file', 'knowledge', 'client', 'ready', 'seed_kb', jsonb_build_object('nodeId', pg_temp.akr_id(13)));
INSERT INTO platform_private.ai_chunks (organization_id, document_id, position, section_path, content, context, lang, embedding) VALUES
  (pg_temp.akr_id(1), pg_temp.akr_id(21), 1, 'Visa', 'The invitation letter is needed for the student visa', '', 'en', pg_temp.akr_vec(1)::public.halfvec),
  (pg_temp.akr_id(1), pg_temp.akr_id(22), 1, 'Fees', 'The invitation letter fee is three hundred dollars', '', 'en', pg_temp.akr_vec(2)::public.halfvec),
  (pg_temp.akr_id(1), pg_temp.akr_id(23), 1, 'Samples', 'Invitation letter samples are attached', '', 'en', pg_temp.akr_vec(3)::public.halfvec),
  (pg_temp.akr_id(1), pg_temp.akr_id(24), 1, 'Prices', 'Old invitation letter prices from a marked file', '', 'en', pg_temp.akr_vec(4)::public.halfvec);
-- The assistant's settings and one confirmed answer built on the copy of the page under question.
INSERT INTO platform_private.ai_settings (organization_id) VALUES (pg_temp.akr_id(1));
INSERT INTO platform_private.ai_golden_examples (organization_id, question_key, question, answer, knowledge_version,
    confirmed_by, answer_model, source_doc_versions)
  SELECT s.organization_id, 'akr-fee', 'How much is the invitation letter?', 'Three hundred dollars', s.knowledge_version,
    pg_temp.akr_id(9), s.answer_model, jsonb_build_object(pg_temp.akr_id(22)::TEXT, jsonb_build_object('v', 1, 'a', 'client'))
  FROM platform_private.ai_settings s WHERE s.organization_id = pg_temp.akr_id(1);
SET LOCAL session_replication_role = origin;
CREATE FUNCTION pg_temp.akr_example() RETURNS BOOLEAN LANGUAGE SQL AS $$
  SELECT platform_private.ai_example_valid(g, s) FROM platform_private.ai_golden_examples g
  JOIN platform_private.ai_settings s ON s.organization_id = g.organization_id WHERE g.organization_id = pg_temp.akr_id(1)
$$;
CREATE FUNCTION pg_temp.akr_version() RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT knowledge_version FROM platform_private.ai_settings WHERE organization_id = pg_temp.akr_id(1)
$$;
SELECT pg_temp.akr_assert(pg_temp.akr_example() IS FALSE, 'a confirmed answer built on the page under question is not served');

SELECT pg_temp.akr_assert(NOT EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(name)
  WHERE p.pronamespace = 'platform_private'::REGNAMESPACE AND p.proname IN ('kb_nodes_under_review', 'kb_documents_under_review')
    AND has_function_privilege(r.name, p.oid, 'EXECUTE')), 'the helpers are closed to every API role');

SELECT pg_temp.akr_assert(pg_temp.akr_agent('invitation letter') = 'Visa guide | Загруженный файл | Копия: visa guide',
  'agent, words: the page under question and its copy are absent: ' || pg_temp.akr_agent('invitation letter'));
SELECT pg_temp.akr_assert(pg_temp.akr_agent('zzzz', 2) = '', 'agent, vector: the copy under question is absent: ' || pg_temp.akr_agent('zzzz', 2));
SELECT pg_temp.akr_assert(pg_temp.akr_assistant('invitation letter', 2) = 'Загруженный файл | Копия: visa guide',
  'assistant: the copy under question is absent by words and by vector: ' || pg_temp.akr_assistant('invitation letter', 2));

-- The question is answered: found again at once, nothing is reindexed.
SET LOCAL session_replication_role = replica;
UPDATE platform_private.kb_nodes SET review_question = '' WHERE id = pg_temp.akr_id(12);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.akr_assert(pg_temp.akr_agent('invitation letter') = 'Visa fees | Visa guide | Загруженный файл | Копия: visa fees | Копия: visa guide'
  AND pg_temp.akr_assistant('invitation letter', 2) = 'Загруженный файл | Копия: visa fees | Копия: visa guide',
  'without a question both the page and the copy are back');
SELECT pg_temp.akr_assert(pg_temp.akr_example() IS TRUE, 'the confirmed answer is back as well');

-- A real edit: a question appearing or being answered is a knowledge change, another wording of the same question is not.
SELECT pg_temp.akr_version() AS akr_v0 \gset
UPDATE platform_private.kb_nodes SET review_question = 'Сумма точна?', version = version + 1 WHERE id = pg_temp.akr_id(12);
SELECT pg_temp.akr_assert(pg_temp.akr_version() = :akr_v0 + 1 AND pg_temp.akr_example() IS FALSE,
  'a new question raises the knowledge version');
UPDATE platform_private.kb_nodes SET review_question = 'Сумма за какой год?', version = version + 1 WHERE id = pg_temp.akr_id(12);
UPDATE platform_private.kb_nodes SET title = 'Visa fees', version = version + 1 WHERE id = pg_temp.akr_id(12);
SELECT pg_temp.akr_assert(pg_temp.akr_version() = :akr_v0 + 1, 'another wording or another edit does not');
UPDATE platform_private.kb_nodes SET review_question = '', version = version + 1 WHERE id = pg_temp.akr_id(12);
SELECT pg_temp.akr_assert(pg_temp.akr_version() = :akr_v0 + 2, 'the answered question raises it again');

SET LOCAL session_replication_role = replica;
UPDATE platform_private.kb_nodes SET review_question = 'Проверить снова' WHERE id = pg_temp.akr_id(11);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.akr_assert(pg_temp.akr_agent('invitation letter') = 'Visa fees | Загруженный файл | Копия: visa fees'
  AND pg_temp.akr_assistant('invitation letter', 1) = 'Загруженный файл | Копия: visa fees',
  'a new question hides the page and its copy again');

\echo AKR_KNOWLEDGE_REVIEW_FILTER_SUITE_PASSED
ROLLBACK;
