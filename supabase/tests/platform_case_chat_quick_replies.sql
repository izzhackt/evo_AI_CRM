\set ON_ERROR_STOP on
-- Boundary suite for migration 442 «Быстрые ответы» в «Переписке» (чат дела, «/» в поле ответа, владелец 11.12.2026). The runner
-- invokes it right after 442, matched by name so a renumbering keeps the hook. Proven here:
--   (a) the reader platform.case_chat_quick_replies_v1 returns the same folder (code inbox.quick_replies) in the same shape
--       {id, title, body} as 433's reader: direct short pages only, sorted by title; deleted, archived, over-long, blank,
--       files and subfolders are skipped;
--   (b) a staff member with ONLY case.read.full (a curator who cannot open /inbox) reads it, a member with ONLY
--       communication.read.full still reads it, and a system admin reads it; all get the same list;
--   (c) a member with neither right, a user with no membership (a student), another organization's admin, a wrong or NULL
--       organization, anon and service_role are refused with 42501;
--   (d) 433's reader is unchanged: the case.read.full-only curator is still refused by it;
--   (e) function posture: security definer, search_path = '', executable by authenticated only.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $a442_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a442_auth_role$;

CREATE FUNCTION pg_temp.a442_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('44200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a442_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A442: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a442_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
-- user 0 = anon, -1 = service_role, otherwise the auth user number; org = organization number; fn = which reader.
CREATE FUNCTION pg_temp.a442_read(p_user INTEGER, p_org INTEGER, p_fn TEXT DEFAULT 'case_chat') RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a442_call(
    CASE p_user WHEN 0 THEN 'anon' WHEN -1 THEN 'service_role' ELSE pg_temp.a442_id(p_user)::TEXT END,
    format('platform.%s_quick_replies_v1(%L::UUID)', CASE p_fn WHEN 'inbox' THEN 'inbox' ELSE 'case_chat' END, pg_temp.a442_id(p_org)))
$$;
CREATE FUNCTION pg_temp.a442_titles(p_result JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT coalesce(string_agg(t ->> 'title', '|' ORDER BY ord), '<none>')
  FROM jsonb_array_elements(p_result -> 'ok') WITH ORDINALITY AS e(t, ord)
$$;
CREATE FUNCTION pg_temp.a442_node(p_n INTEGER, p_org INTEGER, p_kind TEXT, p_title TEXT, p_body TEXT)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, updated_by)
  VALUES (pg_temp.a442_id(p_n), pg_temp.a442_id(p_org), 'internal', NULL, p_kind, p_title, p_body,
    CASE p_org WHEN 1 THEN pg_temp.a442_id(301) ELSE pg_temp.a442_id(306) END)
$$;

SELECT 'A442_CASE_CHAT_QUICK_REPLIES_SUITE_START' AS a442_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: system admin 101, curator 102 (role with ONLY case.read.full), rep 103 (role with ONLY
-- communication.read.full), finance member 104 (no role), 105 = a user with no membership at all (a student).
-- Organization 2: admin 106.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES
  (pg_temp.a442_id(1), 'A442 Fictional organization one'),
  (pg_temp.a442_id(2), 'A442 Fictional organization two');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a442_id(10 + n), pg_temp.a442_id(n), 'organization', pg_temp.a442_id(n), 1 FROM generate_series(1, 2) AS n;
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.a442_id(100 + n), 'a442-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM generate_series(1, 6) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a442_id(200 + n), pg_temp.a442_id(100 + n), 'A442 Person ' || n, 'active', 1 FROM generate_series(1, 6) AS n;
-- Members: 1 admin, 2 curator, 3 rep, 4 finance (organization 1); 6 admin (organization 2). User 105 has no membership.
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a442_id(300 + a.n), pg_temp.a442_id(a.org), pg_temp.a442_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 1, 'admin'), (2, 1, 'sales'), (3, 1, 'sales'), (4, 1, 'finance'), (6, 2, 'admin')) AS a(n, org, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a442_id(a.org), pg_temp.a442_id(300 + a.n), pg_temp.a442_id(10 + a.org), 1, 1, TRUE, 'system',
    'A442 synthetic organization scope', pg_temp.a442_id(600 + a.n)
  FROM (VALUES (1, 1), (2, 1), (3, 1), (4, 1), (6, 2)) AS a(n, org);
-- Staff roles through the real role commands (as the 433 suite does): admin 101 creates and publishes two roles and
-- gives them organization-wide: curator 102 gets case.read.full only, rep 103 gets communication.read.full only.
-- Member 104 and user 105 get nothing.
GRANT EXECUTE ON FUNCTION pg_temp.a442_id(INTEGER) TO authenticated;
SELECT set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a442_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a442_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
SET LOCAL ROLE authenticated;
DO $a442_role$
DECLARE published JSONB; bundle UUID;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.a442_id(1), pg_temp.a442_id(702), 0, 'create',
    jsonb_build_object('label', 'A442 case curator', 'description', 'Migration 442 synthetic role',
      'permissionKeys', '["case.read.full"]'::JSONB), 'A442 create curator role', pg_temp.a442_id(781));
  published := platform.staff_role_publish(pg_temp.a442_id(1), pg_temp.a442_id(702), 1,
    platform.staff_role_impact(pg_temp.a442_id(1), pg_temp.a442_id(702), 1) ->> 'impactFingerprint',
    'A442 publish curator role', pg_temp.a442_id(782));
  bundle := (published ->> 'bundleId')::UUID;
  PERFORM platform.staff_role_assignments_save(pg_temp.a442_id(1), pg_temp.a442_id(302), 1,
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.a442_id(702), 'scope',
      jsonb_build_object('kind', 'organization', 'key', pg_temp.a442_id(1), 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.a442_id(702), 'roleVersion', 2, 'bundleId', bundle, 'bundleVersion', 1)),
    'A442 grant the curator', pg_temp.a442_id(783));

  PERFORM platform.staff_role_command(pg_temp.a442_id(1), pg_temp.a442_id(703), 0, 'create',
    jsonb_build_object('label', 'A442 WhatsApp rep', 'description', 'Migration 442 synthetic role',
      'permissionKeys', '["communication.read.full"]'::JSONB), 'A442 create rep role', pg_temp.a442_id(791));
  published := platform.staff_role_publish(pg_temp.a442_id(1), pg_temp.a442_id(703), 1,
    platform.staff_role_impact(pg_temp.a442_id(1), pg_temp.a442_id(703), 1) ->> 'impactFingerprint',
    'A442 publish rep role', pg_temp.a442_id(792));
  bundle := (published ->> 'bundleId')::UUID;
  PERFORM platform.staff_role_assignments_save(pg_temp.a442_id(1), pg_temp.a442_id(303), 1,
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.a442_id(703), 'scope',
      jsonb_build_object('kind', 'organization', 'key', pg_temp.a442_id(1), 'resourceKind', NULL))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.a442_id(703), 'roleVersion', 2, 'bundleId', bundle, 'bundleVersion', 1)),
    'A442 grant the rep', pg_temp.a442_id(793));
END
$a442_role$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);

-- ---------------------------------------------------------------------------
-- Content: the folder (created by 433's seed, found by code) with a few pages.
-- ---------------------------------------------------------------------------
SELECT platform_private.inbox_quick_replies_seed_v1();
SELECT id AS a442_folder1 FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a442_id(1) \gset
SELECT id AS a442_folder2 FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a442_id(2) \gset

SELECT pg_temp.a442_assert(pg_temp.a442_read(101, 1) = '{"ok": []}'::JSONB, 'an empty folder reads as []');
SELECT pg_temp.a442_node(401, 1, 'page', 'Цены на обучение', 'От 3000 долларов в год.');
SELECT pg_temp.a442_node(402, 1, 'page', 'Реквизиты для оплаты', 'Оплата на счёт 0000 0000.');
SELECT pg_temp.a442_node(403, 1, 'page', 'Слишком длинный', repeat('я', 3001));
SELECT pg_temp.a442_node(404, 1, 'page', 'Пустой текст', '   ');
SELECT pg_temp.a442_node(405, 1, 'page', 'Удалённый', 'удалён');
SELECT pg_temp.a442_node(406, 1, 'page', 'В архиве', 'архив');
SELECT pg_temp.a442_node(407, 1, 'file', 'Файл без текста', '');
SELECT pg_temp.a442_node(408, 1, 'folder', 'Вложенная папка', '');
SELECT pg_temp.a442_node(409, 1, 'page', 'Страница во вложенной папке', 'вложено');
SELECT pg_temp.a442_node(410, 1, 'page', 'Страница вне папки', 'в корне базы');
SELECT pg_temp.a442_node(411, 2, 'page', 'Чужие реквизиты', 'другая организация');
UPDATE platform_private.kb_nodes SET version = version + 1, parent_id = :'a442_folder1'
  WHERE id IN (SELECT pg_temp.a442_id(n) FROM generate_series(401, 408) AS n);
UPDATE platform_private.kb_nodes SET version = version + 1, parent_id = pg_temp.a442_id(408) WHERE id = pg_temp.a442_id(409);
UPDATE platform_private.kb_nodes SET version = version + 1, parent_id = :'a442_folder2' WHERE id = pg_temp.a442_id(411);
UPDATE platform_private.kb_nodes SET version = version + 1, deleted_at = now() WHERE id = pg_temp.a442_id(405);
UPDATE platform_private.kb_nodes SET version = version + 1, archived_at = now() WHERE id = pg_temp.a442_id(406);

-- (a)/(b) who reads what
SELECT pg_temp.a442_read(102, 1) AS a442_curator \gset
SELECT pg_temp.a442_assert(:'a442_curator'::JSONB ? 'ok', 'a curator with only case.read.full gets the list: ' || :'a442_curator');
SELECT pg_temp.a442_assert(pg_temp.a442_titles(:'a442_curator'::JSONB) = 'Реквизиты для оплаты|Цены на обучение',
  'only direct non-empty short pages, sorted by title: ' || pg_temp.a442_titles(:'a442_curator'::JSONB));
SELECT pg_temp.a442_assert((SELECT bool_and(ARRAY(SELECT jsonb_object_keys(e)) @> ARRAY['id', 'title', 'body']
      AND (SELECT count(*) FROM jsonb_object_keys(e)) = 3) FROM jsonb_array_elements(:'a442_curator'::JSONB -> 'ok') AS e),
  'each item is exactly {id, title, body}');
SELECT pg_temp.a442_assert((:'a442_curator'::JSONB #>> '{ok,0,id}')::UUID = pg_temp.a442_id(402)
  AND (:'a442_curator'::JSONB #>> '{ok,0,body}') = 'Оплата на счёт 0000 0000.', 'the item carries the page id and the full text');
SELECT pg_temp.a442_assert(pg_temp.a442_read(103, 1) = :'a442_curator'::JSONB, 'a member with only communication.read.full still reads the same list');
SELECT pg_temp.a442_assert(pg_temp.a442_read(101, 1) = :'a442_curator'::JSONB, 'the system admin reads the same list');
SELECT pg_temp.a442_assert(pg_temp.a442_read(103, 1, 'inbox') = :'a442_curator'::JSONB, '433''s reader gives the communication member the same list');

-- (c) refusals
SELECT pg_temp.a442_assert(pg_temp.a442_read(104, 1) ->> 'error' = '42501', 'a member with neither right is refused: ' || pg_temp.a442_read(104, 1)::TEXT);
SELECT pg_temp.a442_assert(pg_temp.a442_read(105, 1) ->> 'error' = '42501', 'a user with no membership (a student) is refused: ' || pg_temp.a442_read(105, 1)::TEXT);
SELECT pg_temp.a442_assert(pg_temp.a442_read(106, 1) ->> 'error' = '42501', 'another organization''s admin is refused');
SELECT pg_temp.a442_assert(pg_temp.a442_read(102, 2) ->> 'error' = '42501', 'a curator asking for another organization is refused');
SELECT pg_temp.a442_assert(pg_temp.a442_read(0, 1) ->> 'error' = '42501', 'anon is refused');
SELECT pg_temp.a442_assert(pg_temp.a442_read(-1, 1) ->> 'error' = '42501', 'service_role is refused');
SELECT pg_temp.a442_assert(pg_temp.a442_call(pg_temp.a442_id(102)::TEXT, 'platform.case_chat_quick_replies_v1(NULL::UUID)') ->> 'error' = '42501',
  'a NULL organization is refused');
SELECT pg_temp.a442_assert(pg_temp.a442_titles(pg_temp.a442_read(106, 2)) = 'Чужие реквизиты', 'organization 2 sees only its own page');

-- (d) 433's reader did not change: the case.read.full-only curator is still refused by it.
SELECT pg_temp.a442_assert(pg_temp.a442_read(102, 1, 'inbox') ->> 'error' = '42501', '433''s reader still refuses a member without communication.read.full');

-- The code is the key here too: a renamed folder keeps working, an archived one gives [].
UPDATE platform_private.kb_nodes SET version = version + 1, title = 'Скрипты менеджеров' WHERE id = :'a442_folder1';
SELECT pg_temp.a442_assert(pg_temp.a442_read(102, 1) = :'a442_curator'::JSONB, 'renaming the folder keeps the list working');
UPDATE platform_private.kb_nodes SET version = version + 1, archived_at = now() WHERE id = :'a442_folder1';
SELECT pg_temp.a442_assert(pg_temp.a442_read(102, 1) = '{"ok": []}'::JSONB, 'an archived folder gives []');

-- (e) posture
SELECT pg_temp.a442_assert((SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] FROM pg_proc p
    WHERE p.oid = 'platform.case_chat_quick_replies_v1(uuid)'::regprocedure), 'security definer with search_path = ''''');
SELECT pg_temp.a442_assert(has_function_privilege('authenticated', 'platform.case_chat_quick_replies_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.case_chat_quick_replies_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.case_chat_quick_replies_v1(uuid)', 'EXECUTE'),
  'only authenticated may execute the read');

SELECT 'A442_CASE_CHAT_QUICK_REPLIES_SUITE_PASSED' AS a442_suite_marker;
ROLLBACK;
