\set ON_ERROR_STOP on
-- Boundary suite for migration 461 «Отдел продаж правит быстрые ответы» (владелец 26.12.2026). The runner invokes it right
-- after 461, matched by name so a renumbering keeps the hook. Proven here:
--   (a) a staff member with lead.sales.workflow.manage and a system admin list, add, edit, rename and archive the texts and
--       PDFs that lie DIRECTLY in the folder inbox.quick_replies; a replay answers the same, a stale version is refused;
--   (b) nothing outside that folder can be read or written through these functions: a root page, a page in a subfolder, a
--       non-PDF file, a secrets record, another organization's text, a client file blob;
--   (c) the knowledge base itself is not loosened: kb_query_v1, kb_command_v1 and its tables stay closed to the sales member;
--   (e) no item is created beyond what the readers show (100 texts, 200 answers);
--   (d) a member without the right, another organization's admin, anon and service_role are refused; the two upload functions
--       are service_role only and check the member again.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $a461_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a461_auth_role$;

CREATE FUNCTION pg_temp.a461_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46100000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a461_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A461: %', message; END IF;
END
$$;
-- user 0 = anon, -1 = service_role, otherwise the auth user number. Returns {ok} or {error, message}.
CREATE FUNCTION pg_temp.a461_call(p_user INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_user IN (0, -1) THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', CASE p_user WHEN 0 THEN 'anon' ELSE 'service_role' END)::TEXT, TRUE);
      EXECUTE format('SET LOCAL ROLE %I', CASE p_user WHEN 0 THEN 'anon' ELSE 'service_role' END);
    ELSE
      PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
        'user_id', pg_temp.a461_id(p_user), 'claims', jsonb_build_object('sub', pg_temp.a461_id(p_user), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
      SET LOCAL ROLE authenticated;
    END IF;
    EXECUTE p_sql INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
CREATE FUNCTION pg_temp.a461_manage(p_user INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a461_call(p_user, format('SELECT platform.quick_replies_manage_v1(%L::UUID)', pg_temp.a461_id(p_org)))
$$;
CREATE FUNCTION pg_temp.a461_file(p_user INTEGER, p_node INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a461_call(p_user, format('SELECT platform.quick_replies_file_v1(%L::UUID, %L::UUID)', pg_temp.a461_id(1), pg_temp.a461_id(p_node)))
$$;
CREATE FUNCTION pg_temp.a461_cmd(p_user INTEGER, p_request INTEGER, p_command JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a461_call(p_user, format('SELECT platform.quick_replies_command_v1(%L::UUID, %L::UUID, %L::JSONB)',
    pg_temp.a461_id(1), pg_temp.a461_id(p_request), p_command))
$$;
CREATE FUNCTION pg_temp.a461_save(p_user INTEGER, p_member INTEGER, p_request INTEGER, p_command JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a461_call(p_user, format('SELECT platform.quick_replies_file_save_v1(%L::UUID, %L::UUID, %L::UUID, %L::JSONB)',
    pg_temp.a461_id(1), pg_temp.a461_id(p_member), pg_temp.a461_id(p_request), p_command))
$$;
CREATE FUNCTION pg_temp.a461_titles(p_result JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT coalesce(string_agg((t ->> 'kind') || ':' || (t ->> 'title'), '|' ORDER BY ord), '<none>')
  FROM jsonb_array_elements(p_result -> 'ok') WITH ORDINALITY AS e(t, ord)
$$;

SELECT 'A461_QUICK_REPLIES_EDITING_SUITE_START' AS a461_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: system admin 101, sales 102 (role with lead.sales.workflow.manage), reader 103 (role with
-- communication.read.full only), student 106. Organization 2: admin 104.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES
  (pg_temp.a461_id(1), 'A461 Fictional organization one'),
  (pg_temp.a461_id(2), 'A461 Fictional organization two');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a461_id(10 + n), pg_temp.a461_id(n), 'organization', pg_temp.a461_id(n), 1 FROM generate_series(1, 2) AS n;
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.a461_id(100 + n), 'a461-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 3, 4, 6]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a461_id(200 + n), pg_temp.a461_id(100 + n), 'A461 Person ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 3, 4, 6]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a461_id(300 + a.n), pg_temp.a461_id(a.org), pg_temp.a461_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 1, 'admin'), (2, 1, 'sales'), (3, 1, 'sales'), (4, 2, 'admin'), (6, 1, 'student')) AS a(n, org, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a461_id(a.org), pg_temp.a461_id(300 + a.n), pg_temp.a461_id(10 + a.org), 1, 1, TRUE, 'system',
    'A461 synthetic organization scope', pg_temp.a461_id(600 + a.n)
  FROM (VALUES (1, 1), (2, 1), (3, 1), (4, 2)) AS a(n, org);
GRANT EXECUTE ON FUNCTION pg_temp.a461_id(INTEGER) TO authenticated, service_role, anon;
SELECT set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a461_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a461_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
SET LOCAL ROLE authenticated;
DO $a461_roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (702, 302, 781, 'A461 sales', '["lead.sales.workflow.manage","communication.read.full"]'::JSONB),
    (703, 303, 791, 'A461 reader', '["communication.read.full"]'::JSONB)) AS v(role_id, member, rq, label, keys)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.a461_id(1), pg_temp.a461_id(r.role_id), 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'Migration 461 synthetic role', 'permissionKeys', r.keys),
      'A461 create role', pg_temp.a461_id(r.rq));
    published := platform.staff_role_publish(pg_temp.a461_id(1), pg_temp.a461_id(r.role_id), 1,
      platform.staff_role_impact(pg_temp.a461_id(1), pg_temp.a461_id(r.role_id), 1) ->> 'impactFingerprint',
      'A461 publish role', pg_temp.a461_id(r.rq + 1));
    PERFORM platform.staff_role_assignments_save(pg_temp.a461_id(1), pg_temp.a461_id(r.member), 1,
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a461_id(r.role_id), 'scope',
        jsonb_build_object('kind', 'organization', 'key', pg_temp.a461_id(1), 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a461_id(r.role_id), 'roleVersion', 2,
        'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'A461 grant', pg_temp.a461_id(r.rq + 2));
  END LOOP;
END
$a461_roles$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);

SELECT platform_private.inbox_quick_replies_seed_v1() AS a461_seeded \gset
SELECT id AS a461_folder FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a461_id(1) \gset
SELECT id AS a461_folder2 FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a461_id(2) \gset

-- Blobs: 901 internal PDF (ready, clean), 902 a client file, 903 a not yet scanned upload, 904 an over-limit file.
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
VALUES
  (pg_temp.a461_id(901), pg_temp.a461_id(1), 'internal', repeat('a', 64), 1000, pg_temp.a461_id(301), 'ready', 'clean'),
  (pg_temp.a461_id(902), pg_temp.a461_id(1), 'clients', repeat('b', 64), 1000, pg_temp.a461_id(301), 'ready', 'clean'),
  (pg_temp.a461_id(903), pg_temp.a461_id(1), 'internal', repeat('c', 64), 1000, pg_temp.a461_id(301), 'uploading', 'pending'),
  (pg_temp.a461_id(904), pg_temp.a461_id(1), 'internal', repeat('d', 64), 10000001, pg_temp.a461_id(301), 'ready', 'clean');

CREATE FUNCTION pg_temp.a461_node(p_n INTEGER, p_org INTEGER, p_area TEXT, p_parent UUID, p_kind TEXT, p_title TEXT, p_body TEXT,
  p_blob INTEGER DEFAULT NULL, p_mime TEXT DEFAULT 'application/octet-stream') RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, blob_id, mime_type, updated_by)
  VALUES (pg_temp.a461_id(p_n), pg_temp.a461_id(p_org), p_area, p_parent, p_kind, p_title, p_body,
    CASE WHEN p_blob IS NULL THEN NULL ELSE pg_temp.a461_id(p_blob) END, p_mime,
    CASE p_org WHEN 1 THEN pg_temp.a461_id(301) ELSE pg_temp.a461_id(304) END)
$$;
SELECT pg_temp.a461_node(401, 1, 'internal', :'a461_folder', 'page', 'Цены', 'Выдуманный текст о ценах.');
SELECT pg_temp.a461_node(402, 1, 'internal', :'a461_folder', 'file', 'Малайзия Пример.pdf', '', 901, 'application/pdf');
SELECT pg_temp.a461_node(403, 1, 'internal', :'a461_folder', 'file', 'Китай Пример.PDF', '', 901);
SELECT pg_temp.a461_node(404, 1, 'internal', :'a461_folder', 'file', 'Таблица.xlsx', '', 901);
SELECT pg_temp.a461_node(405, 1, 'internal', :'a461_folder', 'folder', 'Вложенная', '');
SELECT pg_temp.a461_node(406, 1, 'internal', pg_temp.a461_id(405), 'page', 'Во вложенной', 'вложено');
SELECT pg_temp.a461_node(407, 1, 'internal', pg_temp.a461_id(405), 'file', 'Во вложенной.pdf', '', 901, 'application/pdf');
SELECT pg_temp.a461_node(411, 1, 'internal', NULL, 'page', 'Внутренняя страница', 'не для продаж');
SELECT pg_temp.a461_node(412, 1, 'internal', NULL, 'file', 'Договор.pdf', '', 901, 'application/pdf');
SELECT pg_temp.a461_node(413, 1, 'clients', NULL, 'file', 'Паспорт клиента.pdf', '', 902, 'application/pdf');
SELECT pg_temp.a461_node(414, 1, 'secrets', NULL, 'secret', 'Пароль', '');
SELECT pg_temp.a461_node(421, 2, 'internal', :'a461_folder2', 'page', 'Чужой текст', 'другая организация');

-- ---------------------------------------------------------------------------
-- (a) read
-- ---------------------------------------------------------------------------
SELECT pg_temp.a461_manage(102) AS a461_list \gset
SELECT pg_temp.a461_assert(pg_temp.a461_titles(:'a461_list'::JSONB) = 'pdf:Китай Пример.PDF|pdf:Малайзия Пример.pdf|text:Цены',
  'sales sees only the direct texts and PDFs of the folder: ' || :'a461_list');
SELECT pg_temp.a461_assert(pg_temp.a461_manage(101) = :'a461_list'::JSONB, 'the system admin sees the same list');
SELECT pg_temp.a461_assert((SELECT bool_and((e ->> 'sendable')::BOOLEAN) FROM jsonb_array_elements(:'a461_list'::JSONB -> 'ok') e
  WHERE e ->> 'kind' = 'pdf'), 'clean PDFs within the limit are sendable');
SELECT pg_temp.a461_assert((pg_temp.a461_file(102, 402) #>> '{ok,title}') = 'Малайзия Пример.pdf', 'sales opens a PDF of the folder');
SELECT pg_temp.a461_assert(pg_temp.a461_file(102, n) ->> 'error' = 'P0002', 'no file outside the folder: node ' || n)
  FROM unnest(ARRAY[401, 404, 407, 411, 412, 413, 414, 421]) AS n;

-- ---------------------------------------------------------------------------
-- (d) who is refused
-- ---------------------------------------------------------------------------
SELECT pg_temp.a461_assert(pg_temp.a461_manage(u) ->> 'error' = '42501', 'refused user ' || u)
  FROM unnest(ARRAY[103, 104, 106, 0, -1]) AS u;
SELECT pg_temp.a461_assert(pg_temp.a461_manage(102, 2) ->> 'error' = '42501', 'sales cannot read another organization');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(103, 800, '{"op":"create_text","title":"Т","body":"б"}') ->> 'error' = '42501',
  'a reader cannot write');
SELECT pg_temp.a461_assert(pg_temp.a461_file(103, 402) ->> 'error' = '42501', 'a reader cannot open a file through the editor');

-- ---------------------------------------------------------------------------
-- (b) nothing outside the folder can be written
-- ---------------------------------------------------------------------------
SELECT string_agg(n.id::TEXT || ':' || n.version || ':' || n.title, ',' ORDER BY n.id) AS a461_before
  FROM platform_private.kb_nodes n WHERE n.id IN (SELECT pg_temp.a461_id(x) FROM unnest(ARRAY[404, 405, 406, 407, 411, 412, 413, 414, 421]) x) \gset
SELECT pg_temp.a461_assert(
    pg_temp.a461_cmd(102, 1000 + n, jsonb_build_object('op', 'archive', 'id', pg_temp.a461_id(n), 'expectedVersion', 1))
      ->> 'error' = 'P0002',
    'archive outside the folder must not find node ' || n)
  FROM unnest(ARRAY[404, 405, 406, 407, 411, 412, 413, 414, 421]) AS n;
SELECT pg_temp.a461_assert(
    pg_temp.a461_cmd(102, 1500 + n, jsonb_build_object('op', 'update', 'id', pg_temp.a461_id(n), 'expectedVersion', 1,
      'title', 'Подмена', 'body', 'подмена')) ->> 'error' = 'P0002',
    'update outside the folder must not find node ' || n)
  FROM unnest(ARRAY[404, 405, 406, 407, 411, 412, 413, 414, 421]) AS n;
SELECT pg_temp.a461_assert(string_agg(n.id::TEXT || ':' || n.version || ':' || n.title, ',' ORDER BY n.id) = :'a461_before',
  'the outside nodes did not change')
  FROM platform_private.kb_nodes n WHERE n.id IN (SELECT pg_temp.a461_id(x) FROM unnest(ARRAY[404, 405, 406, 407, 411, 412, 413, 414, 421]) x);
-- The command takes no place to write to: parentId and area are unknown keys.
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 801, jsonb_build_object('op', 'create_text', 'title', 'Т', 'body', 'б', k, 'clients'))
  ->> 'error' = '22023', 'an extra key is refused: ' || k) FROM unnest(ARRAY['parentId', 'area', 'kind']) AS k;
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 802, '{"op":"move","title":"Т"}') ->> 'error' = '22023', 'an unknown op is refused');

-- ---------------------------------------------------------------------------
-- (a) write
-- ---------------------------------------------------------------------------
SELECT pg_temp.a461_cmd(102, 810, '{"op":"create_text","title":"  Адрес офиса ","body":"Выдуманный адрес."}') AS a461_new \gset
SELECT pg_temp.a461_assert(:'a461_new'::JSONB #>> '{ok,version}' = '1', 'sales adds a text: ' || :'a461_new');
SELECT (:'a461_new'::JSONB #>> '{ok,id}') AS a461_newid \gset
SELECT pg_temp.a461_assert((SELECT parent_id = :'a461_folder' AND area = 'internal' AND kind = 'page' AND title = 'Адрес офиса'
    AND updated_by = pg_temp.a461_id(302) FROM platform_private.kb_nodes WHERE id = :'a461_newid'),
  'the new text is a page in the folder, written by the sales member');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 810, '{"op":"create_text","title":"  Адрес офиса ","body":"Выдуманный адрес."}')
  = :'a461_new'::JSONB, 'a replay answers the same and adds nothing');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 810, '{"op":"create_text","title":"Другое","body":"б"}') ->> 'error' = 'PT409',
  'the same request id with another command is refused');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(101, 810, '{"op":"create_text","title":"  Адрес офиса ","body":"Выдуманный адрес."}')
  ->> 'error' = 'PT409', 'another person cannot replay the request');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 811, jsonb_build_object('op', 'update', 'id', :'a461_newid', 'expectedVersion', 1,
  'title', 'Адрес', 'body', 'Новый выдуманный адрес.')) #>> '{ok,version}' = '2', 'sales edits the text');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 812, jsonb_build_object('op', 'update', 'id', :'a461_newid', 'expectedVersion', 1,
  'title', 'Старое', 'body', 'б')) ->> 'error' = 'PT409', 'a stale version is refused');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 813, '{"op":"create_text","title":"Пусто","body":"  "}') ->> 'error' = '22023', 'blank text refused');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 814, jsonb_build_object('op', 'create_text', 'title', 'Длинно', 'body', repeat('я', 3001)))
  ->> 'error' = '22023', 'over-long text refused');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 815, '{"op":"create_text","title":" ","body":"б"}') ->> 'error' = '22023', 'blank title refused');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 816, jsonb_build_object('op', 'archive', 'id', :'a461_newid', 'expectedVersion', 2))
  ? 'ok', 'sales archives the text');
SELECT pg_temp.a461_assert((SELECT archived_at IS NOT NULL AND deleted_at IS NULL AND archive_batch = pg_temp.a461_id(816)
  FROM platform_private.kb_nodes WHERE id = :'a461_newid'), 'archived, not deleted: the admin can bring it back');
SELECT pg_temp.a461_assert((SELECT count(*) = 3 FROM platform_private.kb_versions WHERE node_id = :'a461_newid'), 'every change kept a version');
-- A PDF recognised by its extension stays a PDF after a rename that drops the extension.
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 817, jsonb_build_object('op', 'update', 'id', pg_temp.a461_id(403), 'expectedVersion', 1,
  'title', 'Китай 2027')) ? 'ok', 'sales renames a PDF');
SELECT pg_temp.a461_assert(pg_temp.a461_titles(pg_temp.a461_manage(102)) = 'pdf:Китай 2027|pdf:Малайзия Пример.pdf|text:Цены',
  'the renamed file is still listed as a PDF');

-- ---------------------------------------------------------------------------
-- Upload functions: server only, the member is checked again, only a finished internal PDF blob of allowed size.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a461_assert(pg_temp.a461_save(102, 302, 820, jsonb_build_object('title', 'x.pdf', 'blobId', pg_temp.a461_id(901)))
  ->> 'error' = '42501', 'a signed-in session cannot call the file save');
SELECT pg_temp.a461_assert(pg_temp.a461_call(102, format('SELECT platform.quick_replies_blob_reserve_v1(%L, %L, %L, 10)',
  pg_temp.a461_id(1), pg_temp.a461_id(302), repeat('e', 64))) ->> 'error' = '42501', 'nor the reservation');
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 303, 821, jsonb_build_object('title', 'x.pdf', 'blobId', pg_temp.a461_id(901)))
  ->> 'error' = '42501', 'the server cannot save for a member without the right');
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 304, 822, jsonb_build_object('title', 'x.pdf', 'blobId', pg_temp.a461_id(901)))
  ->> 'error' = '42501', 'nor for another organization''s admin');
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 302, 830 + n, jsonb_build_object('title', 'x.pdf', 'blobId', pg_temp.a461_id(n)))
  ->> 'error' = 'PT409', 'a client, unfinished or over-limit blob is refused: ' || n) FROM unnest(ARRAY[902, 903, 904]) AS n;
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 302, 840 + n, jsonb_build_object('id', pg_temp.a461_id(n), 'expectedVersion', 1,
  'title', 'x.pdf', 'blobId', pg_temp.a461_id(901))) ->> 'error' = 'P0002', 'no replacement outside the folder: ' || n)
  FROM unnest(ARRAY[401, 404, 407, 412]) AS n;
SELECT pg_temp.a461_save(-1, 302, 850, jsonb_build_object('title', 'Тайланд Пример.pdf', 'blobId', pg_temp.a461_id(901))) AS a461_up \gset
SELECT pg_temp.a461_assert(:'a461_up'::JSONB ? 'ok', 'the server adds a PDF: ' || :'a461_up');
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 302, 850, jsonb_build_object('title', 'Тайланд Пример.pdf', 'blobId', pg_temp.a461_id(901)))
  = :'a461_up'::JSONB, 'a replay adds nothing');
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 302, 851, jsonb_build_object('id', :'a461_up'::JSONB #>> '{ok,id}', 'expectedVersion', 1,
  'title', 'Тайланд 2027.pdf', 'blobId', pg_temp.a461_id(901))) #>> '{ok,version}' = '2', 'the server replaces the file');
SELECT pg_temp.a461_assert(pg_temp.a461_call(-1, format('SELECT platform.quick_replies_blob_reserve_v1(%L, %L, %L, 10000001)',
  pg_temp.a461_id(1), pg_temp.a461_id(302), repeat('e', 64))) ->> 'error' = '22023', 'an over-limit reservation is refused');
SELECT pg_temp.a461_assert(pg_temp.a461_call(-1, format('SELECT platform.quick_replies_blob_reserve_v1(%L, %L, %L, 10)',
  pg_temp.a461_id(1), pg_temp.a461_id(302), repeat('e', 64))) #>> '{ok,area}' = 'internal', 'a reservation is internal');

-- ---------------------------------------------------------------------------
-- (c) the knowledge base is not loosened
-- ---------------------------------------------------------------------------
SELECT pg_temp.a461_assert(pg_temp.a461_call(102, format('SELECT platform.kb_query_v1(%L, %L::jsonb)', pg_temp.a461_id(1), q))
  ->> 'error' = '42501', 'kb_query_v1 stays admin only: ' || q)
  FROM unnest(ARRAY['{}', format('{"mode":"item","id":"%s"}', pg_temp.a461_id(411))]) AS q;
SELECT pg_temp.a461_assert(pg_temp.a461_call(102, format('SELECT platform.kb_command_v1(%L, %L, %L::jsonb)', pg_temp.a461_id(1),
  pg_temp.a461_id(860), '{"op":"create","area":"internal","kind":"page","title":"x"}')) ->> 'error' = '42501',
  'kb_command_v1 stays admin only');
SELECT pg_temp.a461_assert(pg_temp.a461_call(102, format('SELECT to_jsonb(count(*)) FROM platform_private.%I', t)) ->> 'error' = '42501',
  'no direct table access: ' || t) FROM unnest(ARRAY['kb_nodes', 'kb_blobs', 'kb_blob_parts', 'kb_versions']) AS t;

-- Posture.
SELECT pg_temp.a461_assert((SELECT count(*) = 5 AND bool_and(p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'))
  FROM pg_proc p WHERE p.pronamespace = 'platform'::REGNAMESPACE AND p.proname LIKE 'quick\_replies\_%'),
  'five definer functions with an empty search_path, none for anon');
SELECT pg_temp.a461_assert(NOT has_function_privilege('authenticated', 'platform.quick_replies_file_save_v1(uuid,uuid,uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.quick_replies_blob_reserve_v1(uuid,uuid,text,bigint)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.quick_replies_editor(uuid)', 'EXECUTE'),
  'the upload functions and helpers are closed to sessions');

-- No more items than the readers show: 100 texts for «/», 200 answers in the section. Editing and replacing stay possible.
SELECT pg_temp.a461_node(5000 + n, 1, 'internal', :'a461_folder', 'page', 'Текст ' || n, 'выдуманный') FROM generate_series(1, 99) AS n;
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 880, '{"op":"create_text","title":"Сто первый","body":"б"}') ->> 'error' = '54000',
  'the 101st text is refused');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 810, '{"op":"create_text","title":"  Адрес офиса ","body":"Выдуманный адрес."}')
  = :'a461_new'::JSONB, 'a replay of an earlier create still answers at the limit');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 881, jsonb_build_object('op', 'update', 'id', pg_temp.a461_id(401), 'expectedVersion', 1,
  'title', 'Цены', 'body', 'Новый выдуманный текст.')) ? 'ok', 'an existing text is still edited');
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 302, 882, jsonb_build_object('title', 'Ещё.pdf', 'blobId', pg_temp.a461_id(901))) ? 'ok',
  'a PDF still fits under the 200 total');
SELECT pg_temp.a461_node(6000 + n, 1, 'internal', :'a461_folder', 'file', 'Файл ' || n || '.pdf', '', 901, 'application/pdf')
  FROM generate_series(1, 200 - jsonb_array_length(pg_temp.a461_manage(102) -> 'ok')) AS n;
SELECT pg_temp.a461_assert(jsonb_array_length(pg_temp.a461_manage(102) -> 'ok') = 200, 'the section shows all 200');
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 302, 883, jsonb_build_object('title', 'Лишний.pdf', 'blobId', pg_temp.a461_id(901)))
  ->> 'error' = '54000', 'the 201st answer is refused');
SELECT pg_temp.a461_assert(pg_temp.a461_save(-1, 302, 884, jsonb_build_object('id', pg_temp.a461_id(402), 'expectedVersion', 1,
  'title', 'Малайзия Пример.pdf', 'blobId', pg_temp.a461_id(901))) ? 'ok', 'a file is still replaced at the limit');
SELECT pg_temp.a461_assert(NOT has_function_privilege('authenticated', 'platform_private.quick_replies_assert_room(uuid,uuid,boolean)', 'EXECUTE'),
  'the limit helper is closed to sessions');

-- A removed folder gives an empty list and refuses writes.
UPDATE platform_private.kb_nodes SET version = version + 1, archived_at = now() WHERE id = :'a461_folder';
SELECT pg_temp.a461_assert(pg_temp.a461_manage(102) = '{"ok": []}'::JSONB, 'an archived folder reads as []');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 870, '{"op":"create_text","title":"Т","body":"б"}') ->> 'error' = '55000',
  'and takes no new text');
SELECT pg_temp.a461_assert(pg_temp.a461_cmd(102, 871, jsonb_build_object('op', 'archive', 'id', pg_temp.a461_id(401), 'expectedVersion', 1))
  ->> 'error' = '55000', 'nor changes to what was in it');

SELECT 'A461_QUICK_REPLIES_EDITING_SUITE_PASSED' AS a461_suite_marker;
ROLLBACK;
