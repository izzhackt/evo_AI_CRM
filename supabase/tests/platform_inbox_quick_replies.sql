\set ON_ERROR_STOP on
-- Boundary suite for migration 433 «Быстрые ответы» («/» в поле ответа WhatsApp, владелец 11.12.2026). The runner invokes it
-- right after 433, matched by name so a renumbering keeps the hook. Proven here:
--   (a) the empty folder with the code inbox.quick_replies is seeded once per organization that has an active admin; running
--       the seed again creates nothing; an organization without an admin gets none;
--   (b) the RPC returns only DIRECT child PAGES of that folder with a non-empty body of at most 3000 characters, sorted by title,
--       as {id, title, body}; deleted and archived pages, files, subfolders and their pages, over-long and blank pages are skipped;
--   (c) a rep whose role has communication.read.full (the right behind the /inbox capability messaging.read) and a system admin
--       get the list; a member without that right, another organization's admin, a wrong or NULL organization, anon and
--       service_role are refused with 42501;
--   (d) the folder is found by its code, not its title: renaming it keeps the list working; a deleted or archived folder gives [];
--   (e) another organization's texts never reach this organization.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $a433_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a433_auth_role$;

CREATE FUNCTION pg_temp.a433_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('43200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a433_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A433: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a433_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_who IN ('anon', 'service_role') THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', p_who)::TEXT, TRUE);
      EXECUTE format('SET LOCAL ROLE %I', p_who);
    ELSE
      PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
        'user_id', p_who::UUID, 'claims', jsonb_build_object('sub', p_who::UUID, 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
      SET LOCAL ROLE authenticated;
    END IF;
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
-- user 0 = anon, -1 = service_role, otherwise the auth user number; org = organization number.
CREATE FUNCTION pg_temp.a433_read(p_user INTEGER, p_org INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a433_call(
    CASE p_user WHEN 0 THEN 'anon' WHEN -1 THEN 'service_role' ELSE pg_temp.a433_id(p_user)::TEXT END,
    format('platform.inbox_quick_replies_v1(%L::UUID)', pg_temp.a433_id(p_org)))
$$;
CREATE FUNCTION pg_temp.a433_titles(p_result JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT coalesce(string_agg(t ->> 'title', '|' ORDER BY ord), '<none>')
  FROM jsonb_array_elements(p_result -> 'ok') WITH ORDINALITY AS e(t, ord)
$$;
CREATE FUNCTION pg_temp.a433_node(p_n INTEGER, p_org INTEGER, p_area TEXT, p_parent INTEGER, p_kind TEXT, p_title TEXT, p_body TEXT)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, updated_by)
  VALUES (pg_temp.a433_id(p_n), pg_temp.a433_id(p_org), p_area,
    CASE WHEN p_parent IS NULL THEN NULL ELSE pg_temp.a433_id(p_parent) END, p_kind, p_title, p_body,
    CASE p_org WHEN 1 THEN pg_temp.a433_id(301) ELSE pg_temp.a433_id(304) END)
$$;

SELECT 'A433_INBOX_QUICK_REPLIES_SUITE_START' AS a433_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: system admin 101, rep 102 (a role with communication.read.full), member 103 (no role).
-- Organization 2: admin 104. Organization 3: no admin at all (only a sales member 105).
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES
  (pg_temp.a433_id(1), 'A433 Fictional organization one'),
  (pg_temp.a433_id(2), 'A433 Fictional organization two'),
  (pg_temp.a433_id(3), 'A433 Fictional organization three');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a433_id(10 + n), pg_temp.a433_id(n), 'organization', pg_temp.a433_id(n), 1 FROM generate_series(1, 3) AS n;
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.a433_id(100 + n), 'a433-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 3, 4, 5]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a433_id(200 + n), pg_temp.a433_id(100 + n), 'A433 Person ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 3, 4, 5]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a433_id(300 + a.n), pg_temp.a433_id(a.org), pg_temp.a433_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 1, 'admin'), (2, 1, 'sales'), (3, 1, 'finance'), (4, 2, 'admin'), (5, 3, 'sales')) AS a(n, org, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a433_id(a.org), pg_temp.a433_id(300 + a.n), pg_temp.a433_id(10 + a.org), 1, 1, TRUE, 'system',
    'A433 synthetic organization scope', pg_temp.a433_id(600 + a.n)
  FROM (VALUES (1, 1), (2, 1), (3, 1), (4, 2), (5, 3)) AS a(n, org);
-- Staff roles through the real role commands (as the migration 431 suite does), so the suite does not depend on what the
-- seeded sales bundle holds: the admin 101 creates and publishes a role with communication.read.full and gives it to rep 102
-- organization-wide. Member 103 gets no role at all; member 105 neither.
GRANT EXECUTE ON FUNCTION pg_temp.a433_id(INTEGER) TO authenticated;
SELECT set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a433_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a433_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
SET LOCAL ROLE authenticated;
DO $a433_role$
DECLARE published JSONB; bundle UUID;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.a433_id(1), pg_temp.a433_id(702), 0, 'create',
    jsonb_build_object('label', 'A433 WhatsApp rep', 'description', 'Migration 433 synthetic role',
      'permissionKeys', '["communication.read.full"]'::JSONB), 'A433 create role', pg_temp.a433_id(781));
  published := platform.staff_role_publish(pg_temp.a433_id(1), pg_temp.a433_id(702), 1,
    platform.staff_role_impact(pg_temp.a433_id(1), pg_temp.a433_id(702), 1) ->> 'impactFingerprint',
    'A433 publish role', pg_temp.a433_id(782));
  bundle := (published ->> 'bundleId')::UUID;
  PERFORM platform.staff_role_assignments_save(pg_temp.a433_id(1), pg_temp.a433_id(302), 1,
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.a433_id(702), 'scope',
      jsonb_build_object('kind', 'organization', 'key', pg_temp.a433_id(1), 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.a433_id(702), 'roleVersion', 2, 'bundleId', bundle, 'bundleVersion', 1)),
    'A433 grant the rep', pg_temp.a433_id(783));
END
$a433_role$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);

-- ---------------------------------------------------------------------------
-- (a) the seed
-- ---------------------------------------------------------------------------
SELECT pg_temp.a433_assert(platform_private.inbox_quick_replies_seed_v1() >= 2, 'the seed creates the folders of organizations with an admin');
SELECT pg_temp.a433_assert((SELECT count(*) FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies'
    AND organization_id IN (pg_temp.a433_id(1), pg_temp.a433_id(2))) = 2, 'one folder for each of the two organizations with an admin');
SELECT pg_temp.a433_assert(NOT EXISTS (SELECT 1 FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies'
    AND organization_id = pg_temp.a433_id(3)), 'an organization without an admin gets no folder');
SELECT pg_temp.a433_assert((SELECT bool_and(area = 'internal' AND kind = 'folder' AND parent_id IS NULL AND body = ''
      AND deleted_at IS NULL AND archived_at IS NULL AND blob_id IS NULL) FROM platform_private.kb_nodes
    WHERE source_key = 'inbox.quick_replies' AND organization_id IN (pg_temp.a433_id(1), pg_temp.a433_id(2))),
  'the folder is an empty live folder in the internal area');
SELECT pg_temp.a433_assert((SELECT updated_by FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies'
    AND organization_id = pg_temp.a433_id(1)) = pg_temp.a433_id(301), 'the folder belongs to the organization admin');
SELECT pg_temp.a433_assert(platform_private.inbox_quick_replies_seed_v1() = 0, 'running the seed again creates nothing');
SELECT pg_temp.a433_assert((SELECT count(*) FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies'
    AND organization_id IN (pg_temp.a433_id(1), pg_temp.a433_id(2))) = 2, 'still one folder per organization');

-- ---------------------------------------------------------------------------
-- Content. The folder ids are looked up by code.
-- ---------------------------------------------------------------------------
SELECT id AS a433_folder1 FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a433_id(1) \gset
SELECT id AS a433_folder2 FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a433_id(2) \gset
SELECT pg_temp.a433_assert(pg_temp.a433_read(101, 1) = '{"ok": []}'::JSONB, 'an empty folder reads as []');

SELECT pg_temp.a433_node(401, 1, 'internal', NULL, 'page', 'Цены на обучение', 'От 3000 долларов в год.');
SELECT pg_temp.a433_node(402, 1, 'internal', NULL, 'page', 'Реквизиты для оплаты', 'Оплата на счёт 0000 0000.');
SELECT pg_temp.a433_node(403, 1, 'internal', NULL, 'page', 'Ровно три тысячи', repeat('я', 3000));
SELECT pg_temp.a433_node(404, 1, 'internal', NULL, 'page', 'Слишком длинный', repeat('я', 3001));
SELECT pg_temp.a433_node(405, 1, 'internal', NULL, 'page', 'Пустой текст', '   ');
SELECT pg_temp.a433_node(406, 1, 'internal', NULL, 'page', 'Удалённый', 'удалён');
SELECT pg_temp.a433_node(407, 1, 'internal', NULL, 'page', 'В архиве', 'архив');
SELECT pg_temp.a433_node(408, 1, 'internal', NULL, 'file', 'Файл без текста', '');
SELECT pg_temp.a433_node(409, 1, 'internal', NULL, 'folder', 'Вложенная папка', '');
SELECT pg_temp.a433_node(410, 1, 'internal', NULL, 'page', 'Страница во вложенной папке', 'вложено');
SELECT pg_temp.a433_node(411, 1, 'internal', NULL, 'page', 'Страница вне папки', 'в корне базы');
SELECT pg_temp.a433_node(412, 2, 'internal', NULL, 'page', 'Чужие реквизиты', 'другая организация');
UPDATE platform_private.kb_nodes SET version = version + 1, parent_id = :'a433_folder1'
  WHERE id IN (SELECT pg_temp.a433_id(n) FROM generate_series(401, 409) AS n);
UPDATE platform_private.kb_nodes SET version = version + 1, parent_id = pg_temp.a433_id(409) WHERE id = pg_temp.a433_id(410);
UPDATE platform_private.kb_nodes SET version = version + 1, parent_id = :'a433_folder2' WHERE id = pg_temp.a433_id(412);
UPDATE platform_private.kb_nodes SET version = version + 1, deleted_at = now() WHERE id = pg_temp.a433_id(406);
UPDATE platform_private.kb_nodes SET version = version + 1, archived_at = now() WHERE id = pg_temp.a433_id(407);

-- (b)/(c) who reads what
SELECT pg_temp.a433_read(102, 1) AS a433_rep \gset
SELECT pg_temp.a433_assert(:'a433_rep'::JSONB ? 'ok',
  'a rep with communication.read.full gets the list: ' || :'a433_rep');
SELECT pg_temp.a433_assert(pg_temp.a433_titles(:'a433_rep'::JSONB) = 'Реквизиты для оплаты|Ровно три тысячи|Цены на обучение',
  'only direct non-empty pages up to 3000 characters, sorted by title: ' || pg_temp.a433_titles(:'a433_rep'::JSONB));
SELECT pg_temp.a433_assert((SELECT bool_and(ARRAY(SELECT jsonb_object_keys(e)) @> ARRAY['id', 'title', 'body']
      AND (SELECT count(*) FROM jsonb_object_keys(e)) = 3) FROM jsonb_array_elements(:'a433_rep'::JSONB -> 'ok') AS e),
  'each item is exactly {id, title, body}');
SELECT pg_temp.a433_assert((:'a433_rep'::JSONB #>> '{ok,0,id}')::UUID = pg_temp.a433_id(402) AND (:'a433_rep'::JSONB #>> '{ok,0,body}') = 'Оплата на счёт 0000 0000.',
  'the item carries the page id and the full text');
SELECT pg_temp.a433_assert(pg_temp.a433_read(101, 1) = :'a433_rep'::JSONB, 'the system admin reads the same list');
SELECT pg_temp.a433_assert(pg_temp.a433_read(103, 1) ->> 'error' = '42501', 'a member without communication.read.full is refused: ' || pg_temp.a433_read(103, 1)::TEXT);
SELECT pg_temp.a433_assert(pg_temp.a433_read(104, 1) ->> 'error' = '42501', 'another organization''s admin is refused');
SELECT pg_temp.a433_assert(pg_temp.a433_read(102, 2) ->> 'error' = '42501', 'a rep asking for another organization is refused');
SELECT pg_temp.a433_assert(pg_temp.a433_read(105, 1) ->> 'error' = '42501', 'a member of a third organization is refused');
SELECT pg_temp.a433_assert(pg_temp.a433_read(0, 1) ->> 'error' = '42501', 'anon is refused');
SELECT pg_temp.a433_assert(pg_temp.a433_read(-1, 1) ->> 'error' = '42501', 'service_role is refused');
SELECT pg_temp.a433_assert(pg_temp.a433_call(pg_temp.a433_id(102)::TEXT, 'platform.inbox_quick_replies_v1(NULL::UUID)') ->> 'error' = '42501', 'a NULL organization is refused');
SELECT pg_temp.a433_assert(pg_temp.a433_call(pg_temp.a433_id(102)::TEXT, 'platform_private.inbox_quick_replies_seed_v1()') ->> 'error' = '42501',
  'the seed helper is closed to clients');

-- (e) the other organization
SELECT pg_temp.a433_assert(pg_temp.a433_titles(pg_temp.a433_read(104, 2)) = 'Чужие реквизиты', 'organization 2 sees only its own page');

-- (d) the code is the key
UPDATE platform_private.kb_nodes SET version = version + 1, title = 'Скрипты менеджеров' WHERE id = :'a433_folder1';
SELECT pg_temp.a433_assert(pg_temp.a433_read(102, 1) = :'a433_rep'::JSONB, 'renaming the folder keeps the list working');
UPDATE platform_private.kb_nodes SET version = version + 1, archived_at = now() WHERE id = :'a433_folder1';
SELECT pg_temp.a433_assert(pg_temp.a433_read(102, 1) = '{"ok": []}'::JSONB, 'an archived folder gives []');
UPDATE platform_private.kb_nodes SET version = version + 1, archived_at = NULL, deleted_at = now() WHERE id = :'a433_folder1';
SELECT pg_temp.a433_assert(pg_temp.a433_read(102, 1) = '{"ok": []}'::JSONB, 'a deleted folder gives []');
UPDATE platform_private.kb_nodes SET version = version + 1, deleted_at = NULL WHERE id = :'a433_folder1';
SELECT pg_temp.a433_assert(pg_temp.a433_read(102, 1) = :'a433_rep'::JSONB, 'a restored folder works again');
-- A page moved out of the folder disappears from the list.
UPDATE platform_private.kb_nodes SET version = version + 1, parent_id = NULL WHERE id = pg_temp.a433_id(401);
SELECT pg_temp.a433_assert(pg_temp.a433_titles(pg_temp.a433_read(102, 1)) = 'Реквизиты для оплаты|Ровно три тысячи', 'a page moved out of the folder leaves the list');

-- Posture: the new function is a definer with a fixed search_path and no PUBLIC/anon/service_role grant.
SELECT pg_temp.a433_assert((SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] FROM pg_proc p
    WHERE p.oid = 'platform.inbox_quick_replies_v1(uuid)'::regprocedure), 'security definer with search_path = ''''');
SELECT pg_temp.a433_assert(has_function_privilege('authenticated', 'platform.inbox_quick_replies_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.inbox_quick_replies_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.inbox_quick_replies_v1(uuid)', 'EXECUTE'),
  'only authenticated may execute the read');

SELECT 'A433_INBOX_QUICK_REPLIES_SUITE_PASSED' AS a433_suite_marker;
ROLLBACK;
