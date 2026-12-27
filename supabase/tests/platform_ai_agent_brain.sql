\set ON_ERROR_STOP on
-- Boundary suite for migration 486: «Мозг агента» - the administrator sees what every AI agent knows as folders and decides what
-- each of them may use (owner, 27.12.2026).
-- Runs on the real chain inside one transaction that is rolled back, with its own synthetic organizations, people, texts and unit
-- vectors. No provider, no embedding call, no Claude / Anthropic call, no real person.
--
-- Proves:
--  1. posture: the table and the helpers are closed to every role, the three screen functions run for signed-in staff only;
--  2. an empty table changes nothing: every agent finds what it found before;
--  3. a closed file is not found by text or by vector, only by the agent it was closed for;
--  4. a closed folder closes the pages at any depth, their copies among the documents and the pages added to it later;
--  5. a closed section answers with a note, a closed group or fact is left out, a closed catalog returns nothing;
--  6. the sales chat assistant loses only the files closed for it, and nothing else can be closed for it;
--  7. a file uploaded for one agent is closed for all the others in the same transaction, a repeated upload keeps the switches,
--     a new version inherits them;
--  8. only the administrator reads and changes; unknown targets, other organizations and malformed input are refused; a repeated
--     request is one change, the same request id with another input is a conflict;
--  9. every change is one audit event with the state before and after.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A486_AI_AGENT_BRAIN_SUITE_START

DO $a486_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a486_auth_role$;

CREATE FUNCTION pg_temp.a486_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('48500000-0000-4000-a000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a486_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A486: %', message; END IF;
END
$$;
-- The JSONB result of a statement run as a role with the given JWT claims, or {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.a486_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE TEMP TABLE a486_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.a486_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_call('authenticated', (SELECT claims FROM a486_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a486_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_call('service_role', '{"role":"service_role"}', p_sql)
$$;
-- A unit vector of 1536 numbers: 1 at the place i, 0 elsewhere.
CREATE FUNCTION pg_temp.a486_vec(p_i INTEGER) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT '[' || string_agg(CASE WHEN g = p_i THEN '1' ELSE '0' END, ',' ORDER BY g) || ']' FROM generate_series(1, 1536) g
$$;
-- The three screen functions as the administrator (actor 1) of organization 1, unless told otherwise.
CREATE FUNCTION pg_temp.a486_read(p_key TEXT, p_folder TEXT DEFAULT '', p_actor INTEGER DEFAULT 1, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_staff(p_actor, format('SELECT platform.ai_agent_brain_v1(%L, %L, %L)', pg_temp.a486_id(p_org), p_key, p_folder))
$$;
CREATE FUNCTION pg_temp.a486_set(p_key TEXT, p_kind TEXT, p_ref TEXT, p_visible BOOLEAN, p_request INTEGER, p_actor INTEGER DEFAULT 1, p_org INTEGER DEFAULT 1)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_staff(p_actor, format('SELECT platform.ai_agent_brain_set_v1(%L, %L, %L, %L, %L, %L)',
    pg_temp.a486_id(p_org), p_key, p_kind, p_ref, p_visible, pg_temp.a486_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a486_upload(p_key TEXT, p_doc INTEGER, p_title TEXT, p_request INTEGER, p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_staff(p_actor, format(
    'SELECT platform.ai_agent_brain_upload_v1(%L, %L, %L, %L, ''pdf'', ''application/pdf'', 1024, %L, ''internal'', FALSE, TRUE, NULL, NULL, %L, %L)',
    pg_temp.a486_id(1), p_key, pg_temp.a486_id(p_doc), p_title, x.sha,
    jsonb_build_object('engine', 'ClamAV', 'engineVersion', '1.4.3', 'signatureVersion', '27800', 'protocol', 'clamd-zinstream-v1',
      'sha256Hex', x.sha, 'scannedAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    pg_temp.a486_id(p_request)))
  FROM (SELECT encode(sha256(convert_to('A486 synthetic bytes ' || p_doc, 'UTF8')), 'hex') AS sha) x
$$;
-- What an agent finds: titles in order; the vector is optional.
CREATE FUNCTION pg_temp.a486_search(p_key TEXT, p_query TEXT, p_vec INTEGER DEFAULT NULL) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_svc(format('SELECT platform.ai_agent_tool_search_knowledge_v1(%L, %L, %L::jsonb, %L::public.halfvec)',
    pg_temp.a486_id(1), p_key, jsonb_build_object('query', p_query), CASE WHEN p_vec IS NOT NULL THEN pg_temp.a486_vec(p_vec) END))
$$;
CREATE FUNCTION pg_temp.a486_found(p_key TEXT, p_query TEXT, p_vec INTEGER DEFAULT NULL) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT CASE WHEN r ? 'error' THEN 'ERROR ' || (r ->> 'error') || ' ' || (r ->> 'message')
    ELSE COALESCE((SELECT string_agg(DISTINCT e ->> 'document_title', ' | ' ORDER BY e ->> 'document_title') FROM jsonb_array_elements(r -> 'results') e), '') END
  FROM pg_temp.a486_search(p_key, p_query, p_vec) r
$$;
CREATE FUNCTION pg_temp.a486_facts(p_key TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_svc(format('SELECT platform.ai_agent_tool_get_company_facts_v1(%L, %L, ''{}''::jsonb)', pg_temp.a486_id(1), p_key))
$$;
CREATE FUNCTION pg_temp.a486_topics(p_key TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE((SELECT string_agg(e ->> 'topic', ' ' ORDER BY e ->> 'topic') FROM jsonb_array_elements(pg_temp.a486_facts(p_key) -> 'facts') e), '')
$$;
CREATE FUNCTION pg_temp.a486_catalog(p_key TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_svc(format('SELECT platform.ai_agent_tool_search_catalog_v1(%L, %L, ''{}''::jsonb)', pg_temp.a486_id(1), p_key))
$$;
-- One row of a folder, by its permanent code.
CREATE FUNCTION pg_temp.a486_row(p_folder JSONB, p_ref TEXT) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT e FROM jsonb_array_elements(p_folder -> 'items') e WHERE e ->> 'ref' = p_ref
$$;
CREATE FUNCTION pg_temp.a486_hidden_for(p_doc INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(h.agent_key, ' ' ORDER BY h.agent_key), '') FROM platform_private.ai_agent_brain_hidden h
  WHERE h.organization_id = pg_temp.a486_id(1) AND h.kind = 'document' AND h.ref = pg_temp.a486_id(p_doc)::TEXT
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 administrator, 2 staff member who manages AI agents but is not an administrator.
-- Organization 2: 3 administrator.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a486_id(1), 'A486 Fictional organization', 'active'),
  (pg_temp.a486_id(2), 'A486 Other fictional organization', 'active');
CREATE TEMP TABLE a486_actors(n INTEGER PRIMARY KEY, org INTEGER, admin BOOLEAN);
INSERT INTO a486_actors VALUES (1, 1, TRUE), (2, 1, FALSE), (3, 2, TRUE);
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a486_id(100 + n), 'a486-' || n || '@example.invalid', '{}'::JSONB FROM a486_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a486_id(200 + n), pg_temp.a486_id(100 + n), 'A486 Actor ' || n, 'active', 1 FROM a486_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a486_id(300 + a.n), pg_temp.a486_id(a.org), pg_temp.a486_id(200 + a.n), 'active',
    CASE WHEN a.admin THEN 'admin'::platform.business_role END,
    CASE WHEN a.admin THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a486_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.a486_id(301), pg_temp.a486_id(303));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a486_id(401), pg_temp.a486_id(1), 'organization', pg_temp.a486_id(1), 1),
  (pg_temp.a486_id(402), pg_temp.a486_id(2), 'organization', pg_temp.a486_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a486_id(1), pg_temp.a486_id(301), pg_temp.a486_id(401), 1, 1, TRUE, 'system', 'A486 synthetic scope', pg_temp.a486_id(601)),
  (pg_temp.a486_id(2), pg_temp.a486_id(303), pg_temp.a486_id(402), 1, 1, TRUE, 'system', 'A486 synthetic scope', pg_temp.a486_id(602));
CREATE FUNCTION pg_temp.a486_claims_for(p_n INTEGER) RETURNS TEXT LANGUAGE SQL VOLATILE AS $$
  SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a486_id(100 + p_n),
    'claims', jsonb_build_object('sub', pg_temp.a486_id(100 + p_n), 'role', 'authenticated'))) -> 'claims')::TEXT
$$;
INSERT INTO a486_claims(actor, claims) SELECT a.n, pg_temp.a486_claims_for(a.n) FROM a486_actors a;
-- Actor 2 gets a real published role with `ai.agent.manage`, given by the administrator.
GRANT EXECUTE ON FUNCTION pg_temp.a486_id(INTEGER) TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.a486_manager_role() RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE published JSONB;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.a486_id(1), pg_temp.a486_id(1101), 0, 'create',
    jsonb_build_object('label', 'A486 AI manager', 'description', 'Migration 486 synthetic role',
      'permissionKeys', '["ai.agent.manage","ai.agent.use","organization.read"]'::JSONB), 'A486 create role', pg_temp.a486_id(1121));
  published := platform.staff_role_publish(pg_temp.a486_id(1), pg_temp.a486_id(1101), 1,
    platform.staff_role_impact(pg_temp.a486_id(1), pg_temp.a486_id(1101), 1) ->> 'impactFingerprint', 'A486 publish role', pg_temp.a486_id(1122));
  PERFORM platform.staff_role_assignments_save(pg_temp.a486_id(1), pg_temp.a486_id(302),
    (SELECT p.access_version FROM platform.organization_memberships om JOIN platform.profiles p ON p.id = om.profile_id WHERE om.id = pg_temp.a486_id(302)),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.a486_id(1101),
      'scope', jsonb_build_object('kind', 'organization', 'key', pg_temp.a486_id(1), 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.a486_id(1101), 'roleVersion', 2, 'bundleId', published ->> 'bundleId', 'bundleVersion', 1)),
    'A486 grant role', pg_temp.a486_id(1123));
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a486_manager_role() TO authenticated;
SELECT claims AS a486_admin_claims FROM a486_claims WHERE actor = 1 \gset
SET LOCAL request.jwt.claims TO :'a486_admin_claims';
SET LOCAL ROLE authenticated;
SELECT pg_temp.a486_manager_role();
RESET ROLE;
SET LOCAL request.jwt.claims TO '';
UPDATE a486_claims c SET claims = pg_temp.a486_claims_for(c.actor);

SELECT platform_private.ai_agents_ensure_rows(pg_temp.a486_id(1));
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a486_id(2));
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.a486_id(1);
-- «Китай» / «Университеты» / «Пекин»: a page two folders deep, with its copy among the documents, as the runbook loader makes it.
INSERT INTO platform_private.kb_nodes (id, organization_id, area, parent_id, kind, title, body, updated_by) VALUES
  (pg_temp.a486_id(1321), pg_temp.a486_id(1), 'internal', NULL, 'folder', 'Китай', '', pg_temp.a486_id(301)),
  (pg_temp.a486_id(1322), pg_temp.a486_id(1), 'internal', pg_temp.a486_id(1321), 'folder', 'Университеты', '', pg_temp.a486_id(301)),
  (pg_temp.a486_id(1323), pg_temp.a486_id(1), 'internal', pg_temp.a486_id(1322), 'page', 'Пекин', 'Пекинский университет принимает документы весной', pg_temp.a486_id(301)),
  (pg_temp.a486_id(1324), pg_temp.a486_id(1), 'internal', NULL, 'page', 'Порядок звонков', 'Звонить клиенту нужно в течение часа после заявки', pg_temp.a486_id(301)),
  (pg_temp.a486_id(1325), pg_temp.a486_id(1), 'clients', NULL, 'page', 'Общежитие', 'Комнату студенту дают в первый день', pg_temp.a486_id(301)),
  (pg_temp.a486_id(1326), pg_temp.a486_id(1), 'internal', NULL, 'folder', 'Пустая папка', '', pg_temp.a486_id(301)),
  (pg_temp.a486_id(1329), pg_temp.a486_id(2), 'internal', NULL, 'page', 'Чужая страница', 'Чужой текст про университет', pg_temp.a486_id(303));
INSERT INTO platform_private.ai_documents (id, organization_id, title, kind, audience, status, progress, source, source_ref) VALUES
  (pg_temp.a486_id(1301), pg_temp.a486_id(1), 'Прайс курсов', 'pdf', 'client', 'ready', 100, 'upload', '{"kind":"upload"}'),
  (pg_temp.a486_id(1302), pg_temp.a486_id(1), 'Отчёт отдела', 'pdf', 'internal', 'ready', 100, 'upload', '{"kind":"upload"}'),
  (pg_temp.a486_id(1303), pg_temp.a486_id(1), 'Пекин, копия', 'knowledge', 'internal', 'ready', 100, 'seed_kb', jsonb_build_object('nodeId', pg_temp.a486_id(1323))),
  (pg_temp.a486_id(1309), pg_temp.a486_id(2), 'Чужой прайс', 'pdf', 'client', 'ready', 100, 'upload', '{"kind":"upload"}');
INSERT INTO platform_private.ai_chunks (organization_id, document_id, position, section_path, content, context, lang, embedding) VALUES
  (pg_temp.a486_id(1), pg_temp.a486_id(1301), 1, 'Цены', 'Курс английского языка можно оплатить помесячно', '', 'ru', pg_temp.a486_vec(1)::public.halfvec),
  (pg_temp.a486_id(1), pg_temp.a486_id(1302), 1, 'Итоги', 'Отчёт отдела продаж собирают каждый месяц', '', 'ru', pg_temp.a486_vec(2)::public.halfvec),
  (pg_temp.a486_id(1), pg_temp.a486_id(1303), 1, 'Пекин', 'Пекинский университет принимает документы весной', '', 'ru', pg_temp.a486_vec(3)::public.halfvec),
  (pg_temp.a486_id(2), pg_temp.a486_id(1309), 1, 'Цены', 'Чужой курс английского языка', '', 'ru', pg_temp.a486_vec(1)::public.halfvec);
INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, verified_at, status) VALUES
  (pg_temp.a486_id(1), 'course.english', 'Английский ведут в группах до восьми человек.', 'client', 'owner', CURRENT_DATE, 'active'),
  (pg_temp.a486_id(1), 'course.ielts', 'Подготовка к IELTS идёт три месяца.', 'client', 'owner', CURRENT_DATE, 'active'),
  (pg_temp.a486_id(1), 'visa.china', 'Визу в Китай оформляют после приглашения.', 'client', 'owner', CURRENT_DATE, 'active');
INSERT INTO platform.catalog_institutions(id, organization_id, institution_kind, institution_name, country_code, city, source_registry_id,
  source_revision, import_batch_id, source_record_key, approved_by_membership_id)
VALUES (pg_temp.a486_id(801), pg_temp.a486_id(1), 'university', 'A486 University', 'MY', NULL,
  pg_temp.a486_id(821), 'synthetic-a486-rev', pg_temp.a486_id(831), 'rec_' || repeat('e', 32), pg_temp.a486_id(301));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a486_assert(platform_private.staff_has_permission(pg_temp.a486_id(1), pg_temp.a486_id(302), 'ai.agent.manage'),
  'fixture: actor 2 manages AI agents without being an administrator');

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a486_assert(
  (SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_class c WHERE c.oid = 'platform_private.ai_agent_brain_hidden'::REGCLASS)
  AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r(name),
    unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p(right_name)
    WHERE has_table_privilege(r.name, 'platform_private.ai_agent_brain_hidden', p.right_name))
  AND (SELECT count(*) = 8 AND bool_and(p.proconfig @> ARRAY['search_path=""'])
      AND NOT bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE')
        OR has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_proc p WHERE p.pronamespace = 'platform_private'::REGNAMESPACE AND p.proname LIKE 'ai\_agent\_brain\_%')
  AND (SELECT count(*) = 3 AND bool_and(p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
        AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
        AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_proc p WHERE p.pronamespace = 'platform'::REGNAMESPACE AND p.proname LIKE 'ai\_agent\_brain\_%'),
  'posture: a closed table, eight closed helpers, three functions for signed-in staff only');

-- ---------------------------------------------------------------------------
-- 2. Nothing is closed: the agents find everything, the administrator sees it all.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a486_assert(NOT EXISTS (SELECT 1 FROM platform_private.ai_agent_brain_hidden WHERE organization_id = pg_temp.a486_id(1)),
  'an organization starts with nothing closed');
SELECT pg_temp.a486_assert(pg_temp.a486_found('sales', 'курс английского языка') = 'Прайс курсов'
  AND pg_temp.a486_found('director', 'курс английского языка', 1) = 'Прайс курсов'
  AND pg_temp.a486_found('sales', 'пекинский университет документы') = 'Пекин | Пекин, копия'
  AND pg_temp.a486_topics('sales') = 'course.english course.ielts visa.china' AND NOT pg_temp.a486_facts('sales') ? 'note'
  AND jsonb_array_length(pg_temp.a486_catalog('sales') -> 'institutions') = 1 AND NOT pg_temp.a486_catalog('sales') ? 'note',
  'with nothing closed the tools answer as before: ' || pg_temp.a486_found('sales', 'пекинский университет документы'));
SELECT pg_temp.a486_read('sales') AS a486_root \gset
SELECT pg_temp.a486_assert((SELECT string_agg(concat_ws(':', e ->> 'ref', e ->> 'count', e ->> 'hidden', e ->> 'visible'), ' ' ORDER BY o)
    FROM jsonb_array_elements((:'a486_root'::JSONB) -> 'items') WITH ORDINALITY t(e, o))
    = 'files:2:0:true knowledge:3:0:true facts:3:0:true catalog:1:0:true',
  'the root lists four sections with their counts; the copy of a page is not a second file: ' || :'a486_root');
SELECT pg_temp.a486_assert(
  (SELECT string_agg(e ->> 'title', ' | ' ORDER BY o) FROM jsonb_array_elements(pg_temp.a486_read('sales', 'knowledge.internal') -> 'items') WITH ORDINALITY t(e, o))
    = 'Китай | Порядок звонков'
  AND pg_temp.a486_read('sales', 'knowledge:' || pg_temp.a486_id(1322)) -> 'path' -> 0 ->> 'title' = 'Китай'
  AND pg_temp.a486_row(pg_temp.a486_read('sales', 'facts'), 'course') ->> 'count' = '2'
  AND pg_temp.a486_row(pg_temp.a486_read('sales', 'facts.course'), 'course.ielts') ->> 'statement' = 'Подготовка к IELTS идёт три месяца.',
  'folders open level by level; a folder without pages is not shown');

-- ---------------------------------------------------------------------------
-- 3. One file for one agent.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a486_assert(pg_temp.a486_set('sales', 'document', pg_temp.a486_id(1301)::TEXT, FALSE, 2001) = '{"status":"saved","visible":false}'::JSONB,
  'the administrator closes a file for one agent');
SELECT pg_temp.a486_assert(pg_temp.a486_found('sales', 'курс английского языка') = '' AND pg_temp.a486_found('sales', 'слово которого нигде нет', 1) = ''
  AND pg_temp.a486_found('director', 'курс английского языка') = 'Прайс курсов' AND pg_temp.a486_found('director', 'слово которого нигде нет', 1) = 'Прайс курсов',
  'a closed file is not found by text or by vector, other agents keep it');
SELECT pg_temp.a486_read('sales', 'files') AS a486_files \gset
SELECT pg_temp.a486_assert(pg_temp.a486_row(:'a486_files'::JSONB, pg_temp.a486_id(1301)::TEXT) @> '{"visible":false,"locked":false,"hiddenFor":["sales"]}'::JSONB
  AND pg_temp.a486_row(:'a486_files'::JSONB, pg_temp.a486_id(1302)::TEXT) @> '{"visible":true,"hiddenFor":[]}'::JSONB
  AND jsonb_array_length((:'a486_files'::JSONB) -> 'readers') = 8 AND (:'a486_files'::JSONB) -> 'readers' -> 7 ->> 'key' = 'assistant'
  AND pg_temp.a486_row(pg_temp.a486_read('sales'), 'files') ->> 'hidden' = '1' AND pg_temp.a486_row(pg_temp.a486_read('director'), 'files') ->> 'hidden' = '0',
  'the screen shows the closed file, its readers and the number of closed files');
SELECT pg_temp.a486_assert(pg_temp.a486_set('sales', 'document', pg_temp.a486_id(1301)::TEXT, TRUE, 2002) ->> 'visible' = 'true'
  AND pg_temp.a486_found('sales', 'курс английского языка') = 'Прайс курсов', 'an opened file is found again');

-- ---------------------------------------------------------------------------
-- 4. A folder closes everything inside, now and later.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a486_set('sales', 'node', pg_temp.a486_id(1321)::TEXT, FALSE, 2003);
SELECT pg_temp.a486_assert(pg_temp.a486_found('sales', 'пекинский университет документы', 3) = ''
  AND pg_temp.a486_found('director', 'пекинский университет документы') = 'Пекин | Пекин, копия'
  AND pg_temp.a486_found('sales', 'звонить клиенту час') = 'Порядок звонков',
  'a closed folder closes a page two levels down together with its copy among the documents');
SELECT pg_temp.a486_read('sales', 'knowledge:' || pg_temp.a486_id(1321)) AS a486_china \gset
SELECT pg_temp.a486_assert((:'a486_china'::JSONB) -> 'self' = jsonb_build_object('kind', 'node', 'ref', pg_temp.a486_id(1321), 'visible', FALSE, 'locked', FALSE)
  AND pg_temp.a486_read('sales', 'knowledge:' || pg_temp.a486_id(1322)) -> 'self' @> '{"visible":false,"locked":true}'::JSONB
  AND pg_temp.a486_row(:'a486_china'::JSONB, pg_temp.a486_id(1322)::TEXT) @> '{"visible":false,"locked":true,"count":1,"hidden":1}'::JSONB
  AND pg_temp.a486_row(pg_temp.a486_read('sales', 'knowledge'), 'knowledge.internal') @> '{"count":2,"hidden":1,"visible":true}'::JSONB,
  'inside a closed folder every row is locked, the folder keeps its own switch, the folders below it do not, the areas count what is closed');
INSERT INTO platform_private.kb_nodes (id, organization_id, area, parent_id, kind, title, body, updated_by) VALUES
  (pg_temp.a486_id(1327), pg_temp.a486_id(1), 'internal', pg_temp.a486_id(1322), 'page', 'Шанхай', 'Шанхайский университет отвечает летом', pg_temp.a486_id(301));
SELECT pg_temp.a486_assert(pg_temp.a486_found('sales', 'шанхайский отвечает') = '' AND pg_temp.a486_found('director', 'шанхайский отвечает') = 'Шанхай',
  'a page added to a closed folder later is closed too');
SELECT pg_temp.a486_set('sales', 'node', pg_temp.a486_id(1321)::TEXT, TRUE, 2004);
SELECT pg_temp.a486_assert(pg_temp.a486_found('sales', 'пекинский') = 'Пекин | Пекин, копия', 'an opened folder is found again');

-- ---------------------------------------------------------------------------
-- 5. Sections, groups and single facts.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a486_set('sales', 'section', 'files', FALSE, 2005);
SELECT pg_temp.a486_assert(pg_temp.a486_found('sales', 'курс английского языка') = '' AND pg_temp.a486_found('sales', 'звонить клиенту час') = 'Порядок звонков'
  AND NOT pg_temp.a486_search('sales', 'звонить клиенту час') ? 'note'
  AND pg_temp.a486_row(pg_temp.a486_read('sales', 'files'), pg_temp.a486_id(1301)::TEXT) @> '{"visible":false,"locked":true}'::JSONB,
  'the closed «Файлы» leave the wiki open');
SELECT pg_temp.a486_set('sales', 'section', 'knowledge', FALSE, 2006);
SELECT pg_temp.a486_assert(pg_temp.a486_search('sales', 'звонить клиенту час') -> 'results' = '[]'::JSONB AND pg_temp.a486_search('sales', 'звонить клиенту час') ? 'note'
  AND NOT pg_temp.a486_search('director', 'звонить клиенту час') ? 'note', 'with files and wiki closed the search says so in words');
SELECT pg_temp.a486_set('sales', 'section', 'files', TRUE, 2007), pg_temp.a486_set('sales', 'section', 'knowledge', TRUE, 2008),
  pg_temp.a486_set('sales', 'section', 'knowledge.clients', FALSE, 2009);
SELECT pg_temp.a486_assert(pg_temp.a486_found('sales', 'комнату студенту') = '' AND pg_temp.a486_found('sales', 'звонить клиенту час') = 'Порядок звонков',
  'one closed area leaves the other open');
SELECT pg_temp.a486_set('sales', 'fact', 'course', FALSE, 2010), pg_temp.a486_set('director', 'fact', 'course.ielts', FALSE, 2011),
  pg_temp.a486_set('curator-cn', 'section', 'facts', FALSE, 2012), pg_temp.a486_set('sales', 'section', 'catalog', FALSE, 2013);
SELECT pg_temp.a486_assert(pg_temp.a486_topics('sales') = 'visa.china' AND pg_temp.a486_topics('director') = 'course.english visa.china'
  AND pg_temp.a486_facts('curator-cn') -> 'facts' = '[]'::JSONB AND pg_temp.a486_facts('curator-cn') ? 'note'
  AND NOT pg_temp.a486_facts('sales') ? 'note' AND pg_temp.a486_topics('curator-my') = 'course.english course.ielts visa.china',
  'a group, a single fact and the whole section close independently for every agent');
SELECT pg_temp.a486_assert(pg_temp.a486_catalog('sales') -> 'institutions' = '[]'::JSONB AND pg_temp.a486_catalog('sales') ? 'note'
  AND jsonb_array_length(pg_temp.a486_catalog('curator-my') -> 'institutions') = 1, 'a closed catalog is empty with a note, only for that agent');
SELECT pg_temp.a486_assert(pg_temp.a486_read('sales', 'catalog') -> 'self' = '{"kind":"section","ref":"catalog","visible":false,"locked":false}'::JSONB
  AND pg_temp.a486_read('sales', 'catalog') #> '{items,0}' @> '{"kind":"institution","visible":false,"locked":true}'::JSONB
  AND pg_temp.a486_read('curator-my', 'catalog') #> '{items,0}' @> '{"visible":true,"locked":true}'::JSONB
  AND pg_temp.a486_read('director', 'facts') -> 'self' = '{"kind":"section","ref":"facts","visible":true,"locked":false}'::JSONB
  AND pg_temp.a486_read('sales', 'facts.course') -> 'self' = '{"kind":"fact","ref":"course","visible":false,"locked":false}'::JSONB
  AND pg_temp.a486_read('curator-cn', 'facts.course') -> 'self' = '{"kind":"fact","ref":"course","visible":false,"locked":true}'::JSONB
  AND pg_temp.a486_read('sales', 'knowledge.clients') -> 'self' = '{"kind":"section","ref":"knowledge.clients","visible":false,"locked":false}'::JSONB
  AND NOT pg_temp.a486_read('sales') ? 'self',
  'the catalog lists its universities and closes only as a whole, every open folder brings its own switch');

-- ---------------------------------------------------------------------------
-- 6. The sales chat assistant.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a486_assistant(p_vec INTEGER, p_text TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(DISTINCT d.title, ' | '), '') FROM platform_private.ai_search_rank(pg_temp.a486_id(1), 'client',
      ARRAY[pg_temp.a486_vec(p_vec)::public.halfvec], ARRAY[p_text]) r
    JOIN platform_private.ai_chunks c ON c.id = r.chunk_id JOIN platform_private.ai_documents d ON d.id = c.document_id
$$;
SELECT pg_temp.a486_assert(pg_temp.a486_assistant(1, 'курс английского языка') = 'Прайс курсов', 'the assistant finds an open client file');
-- A saved example answer made from the file, and the knowledge version its ready answers are kept for.
CREATE FUNCTION pg_temp.a486_example_stale(p_doc INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform_private.ai_example_stale(jsonb_populate_record(NULL::platform_private.ai_golden_examples, jsonb_build_object(
      'organization_id', d.organization_id,
      'source_doc_versions', jsonb_build_object(d.id::TEXT, jsonb_build_object('v', d.doc_version, 'a', d.audience)))),
    NULL::platform_private.ai_settings) -> 'documents'
  FROM platform_private.ai_documents d WHERE d.id = pg_temp.a486_id(p_doc)
$$;
CREATE FUNCTION pg_temp.a486_knowledge() RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT s.knowledge_version FROM platform_private.ai_settings s WHERE s.organization_id = pg_temp.a486_id(1)
$$;
INSERT INTO platform_private.ai_settings (organization_id) VALUES (pg_temp.a486_id(1)) ON CONFLICT (organization_id) DO NOTHING;
SELECT pg_temp.a486_assert(pg_temp.a486_example_stale(1301) = '[]'::JSONB, 'an example made from an open file is in use');
SELECT pg_temp.a486_knowledge() AS a486_knowledge \gset
SELECT pg_temp.a486_set('assistant', 'document', pg_temp.a486_id(1301)::TEXT, FALSE, 2014);
SELECT pg_temp.a486_assert(pg_temp.a486_assistant(1, 'курс английского языка') = '' AND pg_temp.a486_found('sales', 'курс английского языка') = 'Прайс курсов',
  'a file closed for the assistant is closed for it alone');
SELECT pg_temp.a486_assert(pg_temp.a486_example_stale(1301) = jsonb_build_array(pg_temp.a486_id(1301)) AND pg_temp.a486_knowledge() = :a486_knowledge + 1,
  'its saved example is out of use and its ready answers are made again');
SELECT pg_temp.a486_set('assistant', 'document', pg_temp.a486_id(1301)::TEXT, FALSE, 2081);
SELECT pg_temp.a486_set('sales', 'document', pg_temp.a486_id(1301)::TEXT, TRUE, 2082);
SELECT pg_temp.a486_assert(pg_temp.a486_knowledge() = :a486_knowledge + 1, 'nothing is made again when nothing changed for the assistant');
SELECT pg_temp.a486_assert(pg_temp.a486_set('assistant', 'section', 'files', FALSE, 2015) ->> 'error' = '22023'
  AND pg_temp.a486_read('assistant') ->> 'error' = 'P0002', 'only single files can be closed for the assistant');

-- ---------------------------------------------------------------------------
-- 7. A file for one agent.
-- ---------------------------------------------------------------------------
-- The server puts the scanned bytes into the closed bucket first; the row is written only for an existing object.
INSERT INTO storage.objects(bucket_id, name, metadata)
  SELECT 'platform-ai-agent-knowledge', pg_temp.a486_id(1)::TEXT || '/' || pg_temp.a486_id(n)::TEXT || '/original', '{"size":1024,"mimetype":"application/pdf"}'::JSONB
  FROM unnest(ARRAY[1331, 1333]) n;
SELECT pg_temp.a486_upload('curator-cn', 1331, 'Памятка куратора Китая', 2020) AS a486_up \gset
SELECT pg_temp.a486_assert((:'a486_up'::JSONB) #>> '{document,id}' = pg_temp.a486_id(1331)::TEXT
  AND pg_temp.a486_hidden_for(1331) = 'assistant curator-ae curator-eu curator-my curator-tr director sales',
  'a file uploaded for one agent is closed for the six others and for the assistant: ' || :'a486_up');
SELECT pg_temp.a486_set('director', 'document', pg_temp.a486_id(1331)::TEXT, TRUE, 2021);
SELECT pg_temp.a486_upload('curator-cn', 1331, 'Памятка куратора Китая', 2020) AS a486_again \gset
SELECT pg_temp.a486_assert(NOT (:'a486_again'::JSONB) ? 'error' AND pg_temp.a486_hidden_for(1331) = 'assistant curator-ae curator-eu curator-my curator-tr sales',
  'a repeated upload keeps the switches the administrator changed since: ' || :'a486_again');
INSERT INTO platform_private.ai_documents (id, organization_id, title, kind, audience, status, source, source_ref, replaces_id) VALUES
  (pg_temp.a486_id(1332), pg_temp.a486_id(1), 'Памятка куратора Китая', 'pdf', 'internal', 'queued', 'upload', '{"kind":"upload"}', pg_temp.a486_id(1331));
SELECT pg_temp.a486_assert(pg_temp.a486_hidden_for(1332) = pg_temp.a486_hidden_for(1331), 'a new version inherits the switches');
SELECT pg_temp.a486_set('sales', 'document', pg_temp.a486_id(1332)::TEXT, TRUE, 2022);
SELECT pg_temp.a486_assert(pg_temp.a486_hidden_for(1332) = 'assistant curator-ae curator-eu curator-my curator-tr' AND pg_temp.a486_hidden_for(1331) = pg_temp.a486_hidden_for(1332),
  'one switch covers every version of the file');
SELECT pg_temp.a486_assert(pg_temp.a486_upload('assistant', 1333, 'Файл помощнику', 2023) ->> 'error' = 'P0002'
  AND pg_temp.a486_upload('sales', 1333, 'Файл не администратора', 2024, 2) ->> 'error' = '42501'
  AND NOT EXISTS (SELECT 1 FROM platform_private.ai_documents WHERE id = pg_temp.a486_id(1333)), 'a refused upload leaves nothing');

-- ---------------------------------------------------------------------------
-- 8. Who may, and what is refused.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a486_assert(pg_temp.a486_read('sales', '', 2) ->> 'error' = '42501'
  AND pg_temp.a486_set('sales', 'section', 'files', FALSE, 2030, 2) ->> 'error' = '42501'
  AND pg_temp.a486_read('sales', '', 3, 1) ->> 'error' = '42501' AND pg_temp.a486_set('sales', 'section', 'files', FALSE, 2031, 3, 1) ->> 'error' = '42501'
  AND pg_temp.a486_call('anon', '{"role":"anon"}', format('SELECT platform.ai_agent_brain_v1(%L, ''sales'')', pg_temp.a486_id(1))) ->> 'error' = '42501'
  AND pg_temp.a486_svc(format('SELECT platform.ai_agent_brain_v1(%L, ''sales'')', pg_temp.a486_id(1))) ->> 'error' = '42501',
  'staff who manage agents without being administrators, another organization, anon and the service are refused');
SELECT pg_temp.a486_assert(pg_temp.a486_set('sales', 'document', pg_temp.a486_id(1309)::TEXT, FALSE, 2032) ->> 'message' = 'ai_agent_not_found'
  AND pg_temp.a486_set('sales', 'node', pg_temp.a486_id(1329)::TEXT, FALSE, 2033) ->> 'message' = 'ai_agent_not_found'
  AND pg_temp.a486_set('sales', 'fact', 'course.unknown', FALSE, 2034) ->> 'message' = 'ai_agent_not_found'
  AND pg_temp.a486_set('nobody', 'section', 'files', FALSE, 2035) ->> 'message' = 'ai_agent_not_found'
  AND pg_temp.a486_read('sales', 'knowledge:' || pg_temp.a486_id(1329)) ->> 'message' = 'ai_agent_not_found'
  AND pg_temp.a486_read('sales', 'secrets') ->> 'message' = 'ai_agent_not_found',
  'a target that does not exist here is not found, another organization included');
SELECT pg_temp.a486_assert(pg_temp.a486_set('sales', 'section', 'secrets', FALSE, 2036) ->> 'error' = '22023'
  AND pg_temp.a486_set('sales', 'document', 'not-an-id', FALSE, 2037) ->> 'error' = '22023'
  AND pg_temp.a486_set('sales', 'agent', 'sales', FALSE, 2038) ->> 'error' = '22023'
  AND pg_temp.a486_set('sales', 'section', 'files', NULL, 2039) ->> 'error' = '22023', 'malformed input is refused');
SELECT pg_temp.a486_assert(pg_temp.a486_set('director', 'section', 'facts', FALSE, 2040) ->> 'status' = 'saved'
  AND pg_temp.a486_set('director', 'section', 'facts', FALSE, 2040) = '{"status":"saved","visible":false}'::JSONB
  AND pg_temp.a486_set('director', 'section', 'facts', TRUE, 2040) ->> 'error' = '40001'
  AND pg_temp.a486_set('sales', 'section', 'facts', FALSE, 2040) ->> 'error' = '40001'
  AND pg_temp.a486_facts('director') ? 'note' AND NOT pg_temp.a486_facts('sales') ? 'note',
  'a repeated request is one change; the same id with another input is a conflict that changes nothing');
SELECT pg_temp.a486_assert(NOT EXISTS (SELECT 1 FROM platform_private.ai_agent_brain_hidden WHERE organization_id = pg_temp.a486_id(2)),
  'the other organization is untouched');

-- ---------------------------------------------------------------------------
-- 9. Journal.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a486_assert((SELECT count(*) = 1 AND bool_and(e.actor_membership_id = pg_temp.a486_id(301) AND e.action = 'ai.agent.config.change'
      AND e.before_state @> '{"visible":true,"kind":"section","ref":"facts","agentKey":"director"}'::JSONB AND e.after_state ->> 'visible' = 'false')
    FROM platform.audit_events e WHERE e.request_id = pg_temp.a486_id(2040))
  AND NOT EXISTS (SELECT 1 FROM platform.audit_events e WHERE e.request_id IN (SELECT pg_temp.a486_id(n) FROM generate_series(2030, 2039) n)),
  'a change is one event with the state before and after, a refusal is none');

\echo A486_AI_AGENT_BRAIN_SUITE_PASSED

ROLLBACK;
