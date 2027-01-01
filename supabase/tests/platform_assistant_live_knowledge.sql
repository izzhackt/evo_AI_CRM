\set ON_ERROR_STOP on
-- Boundary suite for the migration `*_platform_assistant_live_knowledge.sql`: «База знаний» and the sales chat assistant hold the same
-- texts (owner, 01.01.2027). Synthetic data only, one transaction that is rolled back.
--
-- Proves:
--  1. posture: the table and the helpers are closed, the two staff functions run for the signed-in administrator;
--  2. an approved page comes to the assistant by itself, an unmarked new page does not;
--  3. an edit waits in one copy, the old text answers until the new one is ready; a move or a repeated save makes no work;
--  4. a mark: «для клиентов» only with a confirmation, audited, repeatable; «не использовать» takes the page away at once;
--  5. an archived folder, a deleted page and a deleted copy stop answering; a deleted copy does not return with the next edit, and no
--     other copy of the page keeps answering;
--  6. an error in the copy never stops the page from being saved;
--  7. an organization without the assistant gets no copies;
--  8. «для клиентов» never shows clients the old text of a changed page, and the real document_index_v1 keeps the mark;
--  9. the catch-up of the migration does not return copies deleted before it and does not stop on a renamed copy.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo ASSISTANT_LIVE_KNOWLEDGE_SUITE_START

DO $t_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$t_auth_role$;

CREATE FUNCTION pg_temp.t_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52200000-0000-4000-a000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.t_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'ALIVEKB: %', message; END IF;
END
$$;
-- The JSONB result of a statement run as a role with the given JWT claims, or {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.t_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE t_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.t_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t_call('authenticated', (SELECT claims FROM t_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.t_agent(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t_call('evo_ai_agent', NULL, p_sql)
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 administrator, 2 staff member without a role. Organization 2: 3 administrator.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.t_id(1), 'ALIVEKB Fictional organization', 'active'), (pg_temp.t_id(2), 'ALIVEKB Other fictional organization', 'active');
CREATE TEMP TABLE t_actors(n INTEGER PRIMARY KEY, org INTEGER, admin BOOLEAN);
INSERT INTO t_actors VALUES (1, 1, TRUE), (2, 1, FALSE), (3, 2, TRUE);
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.t_id(100 + n), lower('ALIVEKB-') || n || '@example.invalid', '{}'::JSONB FROM t_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.t_id(200 + n), pg_temp.t_id(100 + n), 'ALIVEKB Actor ' || n, 'active', 1 FROM t_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.t_id(300 + a.n), pg_temp.t_id(a.org), pg_temp.t_id(200 + a.n), 'active',
    CASE WHEN a.admin THEN 'admin'::platform.business_role END,
    CASE WHEN a.admin THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM t_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.t_id(301), pg_temp.t_id(303));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.t_id(400 + n), pg_temp.t_id(n), 'organization', pg_temp.t_id(n), 1 FROM generate_series(1, 2) n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.t_id(a.org), pg_temp.t_id(300 + a.n), pg_temp.t_id(400 + a.org), 1, 1, TRUE, 'system', 'ALIVEKB synthetic scope', pg_temp.t_id(600 + a.n)
  FROM t_actors a WHERE a.admin;
INSERT INTO t_claims(actor, claims) SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.t_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM t_actors a;
GRANT EXECUTE ON FUNCTION pg_temp.t_id(INTEGER) TO authenticated, service_role, anon, evo_ai_agent;
SELECT pg_temp.t_assert((pg_temp.t_staff(a, format('SELECT platform.ai_agent_consent_record_v1(%L, ''grant'', ''synthetic'', %L)',
  pg_temp.t_id(o), pg_temp.t_id(3000 + o))) ->> 'status') = 'granted', 'fixture: consent of organization ' || o) FROM (VALUES (1, 1), (3, 2)) v(a, o);

INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.t_id(3), 'ALIVEKB Organization without the assistant', 'active');
CREATE FUNCTION pg_temp.t_page(p_n INTEGER, p_parent INTEGER, p_title TEXT, p_body TEXT, p_class TEXT DEFAULT NULL, p_org INTEGER DEFAULT 1, p_kind TEXT DEFAULT 'page') RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, source, updated_by)
  VALUES (pg_temp.t_id(p_n), pg_temp.t_id(p_org), 'internal', CASE WHEN p_parent IS NOT NULL THEN pg_temp.t_id(p_parent) END, p_kind, p_title, p_body,
    CASE WHEN p_class IS NULL THEN '{}'::JSONB ELSE jsonb_build_object('classification', p_class) END, pg_temp.t_id(301))
$$;
-- The live copies of a page: status/audience/body, oldest first.
CREATE FUNCTION pg_temp.t_copies(p_n INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(d.status || '/' || d.audience || '/' || COALESCE(d.content_md, ''), ' | ' ORDER BY d.created_at, d.id), '') FROM platform_private.ai_documents d
  WHERE d.source = 'seed_kb' AND d.source_ref ->> 'nodeId' = pg_temp.t_id(p_n)::TEXT AND d.status <> 'superseded'
$$;
-- The worker finished the waiting copy: what document_index_v1 leaves behind.
CREATE FUNCTION pg_temp.t_index(p_n INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE d platform_private.ai_documents;
BEGIN
  SELECT * INTO STRICT d FROM platform_private.ai_documents x WHERE x.source = 'seed_kb' AND x.source_ref ->> 'nodeId' = pg_temp.t_id(p_n)::TEXT AND x.status = 'queued';
  UPDATE platform_private.ai_documents SET status = 'superseded', superseded_by_id = d.id WHERE id = d.replaces_id;
  DELETE FROM platform_private.ai_chunks WHERE document_id = d.replaces_id;
  UPDATE platform_private.ai_documents SET status = 'ready', progress = 100, indexed_at = clock_timestamp() WHERE id = d.id;
  INSERT INTO platform_private.ai_chunks (organization_id, document_id, position, section_path, content, context, lang) VALUES (d.organization_id, d.id, 1, d.title, d.content_md, '', 'ru');
END
$$;
CREATE FUNCTION pg_temp.t_edit(p_n INTEGER, p_body TEXT) RETURNS VOID LANGUAGE SQL AS $$
  UPDATE platform_private.kb_nodes SET body = p_body, version = version + 1, updated_at = clock_timestamp() WHERE id = pg_temp.t_id(p_n)
$$;
CREATE FUNCTION pg_temp.t_state(p_n INTEGER, p_actor INTEGER DEFAULT 1) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE((r #>> '{pages,0,audience}') || ' ' || (r #>> '{pages,0,sync}') || ' ' || (r #>> '{pages,0,marked}'), r::TEXT)
  FROM pg_temp.t_staff(p_actor, format('SELECT platform.ai_agent_kb_pages_v1(%L, ARRAY[%L]::uuid[])', pg_temp.t_id(1), pg_temp.t_id(p_n))) r
$$;
CREATE FUNCTION pg_temp.t_mark(p_n INTEGER, p_audience TEXT, p_confirm BOOLEAN, p_request INTEGER, p_actor INTEGER DEFAULT 1, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t_staff(p_actor, format('SELECT platform.ai_agent_kb_mark_v1(%L, %L, %L, %L, %L)', pg_temp.t_id(p_org), pg_temp.t_id(p_n), p_audience, p_confirm, pg_temp.t_id(p_request)))
$$;
CREATE FUNCTION pg_temp.t_jobs() RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT count(*) FROM pgmq.q_ai_agent_work_v1 q JOIN platform_private.ai_documents d ON d.id::TEXT = q.message ->> 'ref_id' WHERE d.organization_id = pg_temp.t_id(1)
$$;
SELECT pg_temp.t_page(800, NULL, 'Компания', '', NULL, 1, 'folder');
SELECT pg_temp.t_page(801, 800, 'Раздел', '', NULL, 1, 'folder');
SELECT pg_temp.t_page(802, NULL, 'Черновики', '', NULL, 1, 'folder');

-- 1. Posture.
SELECT pg_temp.t_assert(NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'evo_ai_agent']) r(name)
    WHERE has_table_privilege(r.name, 'platform_private.ai_kb_marks', 'SELECT,INSERT,UPDATE,DELETE'))
  AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'platform_private.ai_kb_marks'::REGCLASS), 'the marks are closed to every role');
SELECT pg_temp.t_assert(NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['platform_private.ai_kb_page_audience(platform_private.kb_nodes)', 'platform_private.ai_kb_sync_page(uuid)', 'platform_private.ai_kb_sync_node()',
      'platform_private.ai_kb_document_deleted()', 'platform_private.ai_kb_catch_up()', 'platform_private.ai_kb_page_json(platform_private.kb_nodes)', 'platform.ai_agent_kb_pages_v1(uuid,uuid[])',
      'platform.ai_agent_kb_mark_v1(uuid,uuid,text,boolean,uuid)']) f(name) CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role', 'evo_ai_agent']) r(name)
  WHERE has_function_privilege(r.name, f.name::REGPROCEDURE, 'EXECUTE') <> (r.name = 'authenticated' AND f.name LIKE 'platform.%')), 'only signed-in staff call the two functions');

-- 2. What comes by itself.
SELECT pg_temp.t_page(811, 801, 'Оплата', 'Оплата частями', 'historically_approved_general_client_knowledge');
SELECT pg_temp.t_page(812, 801, 'Скидки', 'Скидка по согласованию', 'historically_approved_internal_knowledge');
SELECT pg_temp.t_page(813, 801, 'Решения', 'Решение владельца', 'owner_approved_internal_knowledge');
SELECT pg_temp.t_page(814, 801, 'Новая', 'Новый текст без отметки');
SELECT pg_temp.t_page(815, 802, 'Чужая папка', 'Согласованный текст не в той папке', 'historically_approved_general_client_knowledge');
SELECT pg_temp.t_assert(pg_temp.t_copies(811) = 'queued/client/Оплата частями' AND pg_temp.t_copies(812) = 'queued/internal/Скидка по согласованию'
  AND pg_temp.t_copies(813) = 'queued/internal/Решение владельца' AND pg_temp.t_copies(814) = '' AND pg_temp.t_copies(815) = '', 'approved pages by their class, the rest wait for a mark');
SELECT pg_temp.t_assert(pg_temp.t_jobs() = 3, 'one job for each copy');
SELECT pg_temp.t_assert(pg_temp.t_state(811) = 'client pending false' AND pg_temp.t_state(814) = 'none off false', 'the screen: ' || pg_temp.t_state(811) || ' / ' || pg_temp.t_state(814));

-- 3. Edits.
SELECT pg_temp.t_edit(811, 'Оплата в два этапа');
SELECT pg_temp.t_edit(811, 'Оплата в три этапа');
SELECT pg_temp.t_assert(pg_temp.t_copies(811) = 'queued/client/Оплата в три этапа' AND pg_temp.t_jobs() = 3, 'typing changes the waiting copy, no new work: ' || pg_temp.t_copies(811));
SELECT pg_temp.t_index(811);
SELECT pg_temp.t_assert(pg_temp.t_state(811) = 'client ready false', 'the copy has come: ' || pg_temp.t_state(811));
SELECT pg_temp.t_edit(811, 'Оплата в четыре этапа');
SELECT pg_temp.t_assert(pg_temp.t_copies(811) = 'ready/client/Оплата в три этапа | queued/client/Оплата в четыре этапа' AND pg_temp.t_jobs() = 4, 'the old text answers until the new one is ready: ' || pg_temp.t_copies(811));
SELECT pg_temp.t_index(811);
SELECT pg_temp.t_assert(pg_temp.t_copies(811) = 'ready/client/Оплата в четыре этапа', 'then it is replaced');
UPDATE platform_private.kb_nodes SET parent_id = pg_temp.t_id(800), version = version + 1 WHERE id = pg_temp.t_id(811);
SELECT pg_temp.t_assert(pg_temp.t_copies(811) = 'ready/client/Оплата в четыре этапа' AND pg_temp.t_jobs() = 4 AND pg_temp.t_state(811) = 'client ready false', 'a move reads nothing again: ' || pg_temp.t_state(811));

-- 4. Marks.
SELECT pg_temp.t_assert(pg_temp.t_mark(814, 'client', FALSE, 3201) ->> 'message' = 'ai_kb_client_confirmation_required', 'a client mark needs a confirmation');
SELECT pg_temp.t_assert(pg_temp.t_mark(814, 'client', TRUE, 3202, 2) ->> 'error' = '42501' AND pg_temp.t_state(814, 2) LIKE '%42501%', 'only the administrator');
SELECT pg_temp.t_assert(pg_temp.t_mark(814, 'client', TRUE, 3203, 3, 2) ->> 'message' = 'ai_kb_page_not_found', 'a page of another organization');
SELECT pg_temp.t_assert(pg_temp.t_mark(814, a, TRUE, 3204) ->> 'message' = 'ai_kb_invalid', 'mark ' || a) FROM unnest(ARRAY['public', '']) a;
SELECT pg_temp.t_assert(pg_temp.t_mark(814, 'client', TRUE, 3205) #>> '{page,audience}' = 'client' AND pg_temp.t_copies(814) = 'queued/client/Новый текст без отметки', 'the marked page comes');
SELECT pg_temp.t_assert(pg_temp.t_mark(814, 'client', TRUE, 3205) ->> 'status' IS NOT NULL AND pg_temp.t_mark(814, 'internal', TRUE, 3205) ? 'error'
  AND (SELECT count(*) = 1 FROM platform.audit_events WHERE request_id = pg_temp.t_id(3205)), 'a repeat is one change, the same id with another mark is a conflict');
SELECT pg_temp.t_index(814);
SELECT knowledge_version AS kv FROM platform_private.ai_settings WHERE organization_id = pg_temp.t_id(1) \gset
SELECT pg_temp.t_mark(814, 'internal', FALSE, 3206);
SELECT pg_temp.t_assert(pg_temp.t_copies(814) = 'ready/internal/Новый текст без отметки' AND pg_temp.t_state(814) = 'internal ready true'
  AND (SELECT knowledge_version > :kv FROM platform_private.ai_settings WHERE organization_id = pg_temp.t_id(1)), 'the audience changes at once, without reading again: ' || pg_temp.t_copies(814));
SELECT pg_temp.t_mark(814, 'none', FALSE, 3207);
SELECT pg_temp.t_assert(pg_temp.t_copies(814) = '' AND pg_temp.t_state(814) = 'none off true' AND NOT EXISTS (SELECT 1 FROM platform_private.ai_chunks c JOIN platform_private.ai_documents d ON d.id = c.document_id
  WHERE d.source_ref ->> 'nodeId' = pg_temp.t_id(814)::TEXT), 'the page is taken away at once');

-- An audience a colleague changed on the copy itself stays while the page has no mark.
UPDATE platform_private.ai_documents SET audience = 'internal' WHERE source_ref ->> 'nodeId' = pg_temp.t_id(811)::TEXT AND status = 'ready';
SELECT pg_temp.t_edit(811, 'Оплата в пять этапов');
SELECT pg_temp.t_assert(pg_temp.t_copies(811) = 'ready/internal/Оплата в четыре этапа | queued/internal/Оплата в пять этапов' AND pg_temp.t_state(811) = 'internal pending false', 'the audience of the copy is kept: ' || pg_temp.t_copies(811));
SELECT pg_temp.t_index(811);

-- 5. Taken away.
UPDATE platform_private.kb_nodes SET archived_at = clock_timestamp(), version = version + 1 WHERE id = pg_temp.t_id(801);
SELECT pg_temp.t_assert(pg_temp.t_copies(812) = '' AND pg_temp.t_copies(813) = '' AND pg_temp.t_copies(811) <> '', 'an archived folder takes its pages away');
UPDATE platform_private.kb_nodes SET archived_at = NULL, version = version + 1 WHERE id = pg_temp.t_id(801);
SELECT pg_temp.t_assert(pg_temp.t_copies(812) = 'queued/internal/Скидка по согласованию', 'a returned folder brings them back');
DELETE FROM platform_private.ai_documents WHERE source_ref ->> 'nodeId' = pg_temp.t_id(812)::TEXT AND status = 'queued';
SELECT pg_temp.t_edit(812, 'Скидка по согласованию с руководителем');
SELECT pg_temp.t_assert(pg_temp.t_copies(812) = '' AND pg_temp.t_state(812) = 'none off true', 'a deleted copy does not return by itself: ' || pg_temp.t_state(812));
UPDATE platform_private.kb_nodes SET deleted_at = clock_timestamp(), version = version + 1 WHERE id = pg_temp.t_id(811);
SELECT pg_temp.t_assert(pg_temp.t_copies(811) = '', 'a deleted page stops answering');

-- 6. A broken copy does not stop the page.
SAVEPOINT broken;
CREATE FUNCTION pg_temp.t_break() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$;
CREATE TRIGGER t_break BEFORE INSERT OR UPDATE ON platform_private.ai_documents FOR EACH ROW EXECUTE FUNCTION pg_temp.t_break();
SET LOCAL client_min_messages = error;
SELECT pg_temp.t_edit(813, 'Новое решение владельца');
RESET client_min_messages;
SELECT pg_temp.t_assert((SELECT body = 'Новое решение владельца' FROM platform_private.kb_nodes WHERE id = pg_temp.t_id(813)) AND pg_temp.t_state(813) = 'internal stale false',
  'the page is saved and the screen says it is behind: ' || pg_temp.t_state(813));
DROP TRIGGER t_break ON platform_private.ai_documents;
SELECT pg_temp.t_edit(813, 'Новое решение владельца, уточнённое');
SELECT pg_temp.t_assert(pg_temp.t_state(813) = 'internal pending false', 'the next edit repeats it');
ROLLBACK TO SAVEPOINT broken;

-- 7. No assistant - no copies.
SELECT pg_temp.t_page(830, NULL, 'Компания', '', NULL, 3, 'folder');
SELECT pg_temp.t_page(831, 830, 'Оплата', 'Чужая оплата', 'historically_approved_general_client_knowledge', 3);
SELECT pg_temp.t_assert(pg_temp.t_copies(831) = '', 'an organization that never set the assistant up');

-- 8. Opening a page to clients.
CREATE FUNCTION pg_temp.t_chunks(p_n INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(d.audience || '/' || c.content, ' | ' ORDER BY d.created_at, c.position), '') FROM platform_private.ai_chunks c
  JOIN platform_private.ai_documents d ON d.id = c.document_id WHERE d.source_ref ->> 'nodeId' = pg_temp.t_id(p_n)::TEXT
$$;
-- The worker of the service: claims the waiting copy and indexes it with the real function.
CREATE FUNCTION pg_temp.t_work(p_n INTEGER) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE d platform_private.ai_documents;
BEGIN
  SELECT * INTO STRICT d FROM platform_private.ai_documents x WHERE x.source_ref ->> 'nodeId' = pg_temp.t_id(p_n)::TEXT AND x.status = 'queued';
  PERFORM platform_ai_agent.document_claim_v1(d.id, 'alivekb-worker', 120);
  RETURN platform_ai_agent.document_index_v1(d.id, 'alivekb-worker', jsonb_build_array(jsonb_build_object('position', 0, 'content', d.content_md, 'lang', 'ru',
    'embedding', (SELECT jsonb_agg(CASE WHEN i = 1 THEN 1 ELSE 0 END ORDER BY i) FROM generate_series(1, 1536) i)))) ->> 'audience';
END
$$;
SELECT pg_temp.t_page(840, 801, 'Комиссия', 'Скидка до 30 % решает руководитель', 'historically_approved_internal_knowledge');
SELECT pg_temp.t_index(840);
SELECT pg_temp.t_edit(840, 'Скидку решает руководитель');
SELECT pg_temp.t_mark(840, 'client', TRUE, 3301);
SELECT pg_temp.t_assert(pg_temp.t_chunks(840) = 'internal/Скидка до 30 % решает руководитель' AND pg_temp.t_copies(840) =
  'ready/internal/Скидка до 30 % решает руководитель | queued/client/Скидку решает руководитель', 'clients do not get the old text of the opened page: ' || pg_temp.t_copies(840));
SELECT pg_temp.t_assert(pg_temp.t_work(840) = 'client' AND pg_temp.t_chunks(840) = 'client/Скидку решает руководитель' AND pg_temp.t_state(840) = 'client ready true', 'the new text is for clients: ' || pg_temp.t_chunks(840));
SELECT pg_temp.t_edit(840, 'Скидку решает руководитель, до 30 %');
SELECT pg_temp.t_mark(840, 'internal', FALSE, 3302);
SELECT pg_temp.t_assert(pg_temp.t_chunks(840) = 'internal/Скидку решает руководитель', 'closing works on the old text at once: ' || pg_temp.t_copies(840));
SELECT pg_temp.t_assert(pg_temp.t_work(840) = 'internal', 'and on the new one');
SELECT pg_temp.t_mark(840, 'client', TRUE, 3303);
SELECT pg_temp.t_assert(pg_temp.t_copies(840) = 'ready/client/Скидку решает руководитель, до 30 %', 'an unchanged page opens at once, without reading again: ' || pg_temp.t_copies(840));
SELECT pg_temp.t_mark(840, 'internal', FALSE, 3304);
UPDATE platform_private.ai_documents SET content_md = 'Правка в Лаборатории: до 50 %' WHERE source_ref ->> 'nodeId' = pg_temp.t_id(840)::TEXT AND status = 'ready';
SELECT pg_temp.t_mark(840, 'client', TRUE, 3305);
SELECT pg_temp.t_assert(pg_temp.t_chunks(840) = '' AND pg_temp.t_copies(840) = 'queued/client/Скидку решает руководитель, до 30 %', 'a copy corrected in «Лаборатория» is not what the administrator opened: ' || pg_temp.t_copies(840));
-- Without a mark the stricter of the two audiences still wins (271).
SELECT pg_temp.t_page(841, 801, 'Без отметки', 'Первый текст', 'historically_approved_general_client_knowledge');
SELECT pg_temp.t_index(841);
SELECT pg_temp.t_edit(841, 'Второй текст');
UPDATE platform_private.ai_documents SET audience = 'internal' WHERE source_ref ->> 'nodeId' = pg_temp.t_id(841)::TEXT AND status = 'ready';
SELECT pg_temp.t_assert(pg_temp.t_work(841) = 'internal', 'without a mark the stricter audience wins');

-- 5 again: a waiting copy is deleted while the old one answers.
SELECT pg_temp.t_edit(841, 'Третий текст');
SELECT pg_temp.t_assert(pg_temp.t_chunks(841) = 'internal/Второй текст', 'the old copy answers');
DELETE FROM platform_private.ai_documents WHERE source_ref ->> 'nodeId' = pg_temp.t_id(841)::TEXT AND status = 'queued';
SELECT pg_temp.t_assert(pg_temp.t_copies(841) = '' AND pg_temp.t_chunks(841) = '' AND pg_temp.t_state(841) = 'none off true', 'no copy of the page answers after the deletion: ' || pg_temp.t_copies(841));

-- 9. The catch-up: as before the migration, without the triggers.
SELECT pg_temp.t_page(842, 801, 'Удалённая раньше', 'Старая цена', 'historically_approved_general_client_knowledge');
SELECT pg_temp.t_page(843, 801, 'Переименованная', 'Текст страницы', 'historically_approved_general_client_knowledge');
SELECT pg_temp.t_index(842), pg_temp.t_index(843);
SET LOCAL session_replication_role = replica;
INSERT INTO platform.audit_events SELECT (jsonb_populate_record(e, jsonb_build_object('id', pg_temp.t_id(3401), 'request_id', pg_temp.t_id(3402), 'action', 'ai.agent.document.delete',
    'before_state', jsonb_build_object('source', 'seed_kb', 'status', 'ready', 'sourceRef', jsonb_build_object('nodeId', pg_temp.t_id(842)))))).*
  FROM platform.audit_events e WHERE e.request_id = pg_temp.t_id(3205);
DELETE FROM platform_private.ai_chunks c USING platform_private.ai_documents d WHERE d.id = c.document_id AND d.source_ref ->> 'nodeId' = pg_temp.t_id(842)::TEXT;
DELETE FROM platform_private.ai_documents WHERE source_ref ->> 'nodeId' = pg_temp.t_id(842)::TEXT;
UPDATE platform_private.ai_documents SET title = 'Другое название' WHERE source_ref ->> 'nodeId' = pg_temp.t_id(843)::TEXT;
SET LOCAL session_replication_role = origin;
SELECT platform_private.ai_kb_catch_up();
SELECT pg_temp.t_assert(pg_temp.t_copies(842) = '' AND pg_temp.t_state(842) = 'none off true', 'a copy deleted before the migration does not return: ' || pg_temp.t_copies(842));
SELECT pg_temp.t_assert(pg_temp.t_copies(843) = 'ready/client/Текст страницы', 'a renamed copy is the same copy: ' || pg_temp.t_copies(843));

\echo ASSISTANT_LIVE_KNOWLEDGE_SUITE_PASSED
ROLLBACK;
