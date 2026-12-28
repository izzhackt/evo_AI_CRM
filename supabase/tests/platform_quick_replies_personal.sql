\set ON_ERROR_STOP on
-- Boundary suite for «у каждого в отделе продаж своя версия быстрых ответов» (владелец 28.12.2026). The runner invokes it right
-- after the migration, matched by name. Synthetic organizations, members, texts, files and one chat only, rolled back; the send
-- chain is the real one (424, 462), no Wazzup call. Proven here:
--   (a) before the first edit two salespeople, the curator and the admin all read the common set; reading writes nothing and
--       works in a read-only transaction («Смотреть как»);
--   (b) the first edit copies the whole common set, files included; after it adding, editing, replacing and removing change only
--       that person's version, in «/», in the section and in the files;
--   (c) one person cannot read, edit, open or send anything of another's version, by id or by replaying a request; the tables
--       and helpers are closed to sessions and the server key;
--   (d) the curator (WhatsApp and student chats), a reader of the sales report and the admin stay on the common set; the common
--       set is edited by whoever could before; later common edits do not reach a copy, a new salesperson starts from them;
--   (e) a page or menu opened before the first edit still works: its ids lead to the copy, a stale version is refused;
--   (f) a PDF of the own version is viewed and sent; one removed from the version does not leave.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.a498_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('49800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a498_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A498: %', message; END IF;
END
$$;
CREATE TEMP TABLE a498_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a498_claims TO authenticated;
-- user 0 = anon, -1 = service_role, otherwise the fixture actor. Returns {ok} or {error, message}.
CREATE FUNCTION pg_temp.a498_call(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_actor IN (0, -1) THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', CASE p_actor WHEN 0 THEN 'anon' ELSE 'service_role' END)::TEXT, TRUE);
      EXECUTE format('SET LOCAL ROLE %I', CASE p_actor WHEN 0 THEN 'anon' ELSE 'service_role' END);
    ELSE
      PERFORM set_config('request.jwt.claims', (SELECT claims FROM a498_claims WHERE actor = p_actor), TRUE);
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
CREATE FUNCTION pg_temp.a498_svc(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB := pg_temp.a498_call(-1, p_sql);
BEGIN
  IF r ? 'error' THEN RAISE EXCEPTION 'A498 service call failed: % / %', p_sql, r; END IF;
  RETURN r -> 'ok';
END
$$;

SELECT 'A498_QUICK_REPLIES_PERSONAL_SUITE_START' AS a498_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: system admin 1, salespeople 2, 3 and 6, curator 4, reader of the sales report 5, student 7.
-- Organization 2: admin 8.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a498_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role);
INSERT INTO a498_actors VALUES (1, 1, 'admin'), (2, 1, 'sales'), (3, 1, 'sales'), (4, 1, 'curator'), (5, 1, 'sales'), (6, 1, 'sales'),
  (7, 1, 'student'), (8, 2, 'admin');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a498_id(1), 'A498 Fictional organization', 'active'),
  (pg_temp.a498_id(2), 'A498 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a498_id(100 + n), 'a498-' || n || '@example.invalid', '{}'::JSONB FROM a498_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a498_id(200 + n), pg_temp.a498_id(100 + n), 'A498 Actor ' || n, 'active', 1 FROM a498_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a498_id(300 + a.n), pg_temp.a498_id(a.org), pg_temp.a498_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.coarse = 'admin'
  FROM a498_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a498_id(400 + n), pg_temp.a498_id(n), 'organization', pg_temp.a498_id(n), 1 FROM generate_series(1, 2) AS n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a498_id(a.org), pg_temp.a498_id(300 + a.n), pg_temp.a498_id(400 + a.org), 1, 1, TRUE, 'system',
    'A498 synthetic scope', pg_temp.a498_id(600 + a.n)
  FROM a498_actors a WHERE a.n <> 7;
INSERT INTO a498_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a498_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a498_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a498_actors a;
GRANT EXECUTE ON FUNCTION pg_temp.a498_id(INTEGER) TO authenticated;
SELECT set_config('request.jwt.claims', (SELECT claims FROM a498_claims WHERE actor = 1), TRUE);
SET LOCAL ROLE authenticated;
DO $a498_roles$
DECLARE r RECORD; m INTEGER; published JSONB; v_rq INTEGER := 7100;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (702, ARRAY[2, 3, 6], 'A498 sales', '["communication.manual.send","communication.read.full","lead.sales.workflow.manage"]'::JSONB),
    (704, ARRAY[4], 'A498 curator', '["case.read.full","communication.read.full","communication.manual.send"]'::JSONB),
    (705, ARRAY[5], 'A498 report reader', '["sales.register.read","communication.read.full"]'::JSONB)) AS v(role_id, members, label, keys)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.a498_id(1), pg_temp.a498_id(r.role_id), 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'Synthetic role', 'permissionKeys', r.keys), 'A498 create role', pg_temp.a498_id(v_rq + 1));
    published := platform.staff_role_publish(pg_temp.a498_id(1), pg_temp.a498_id(r.role_id), 1,
      platform.staff_role_impact(pg_temp.a498_id(1), pg_temp.a498_id(r.role_id), 1) ->> 'impactFingerprint', 'A498 publish role', pg_temp.a498_id(v_rq + 2));
    FOREACH m IN ARRAY r.members LOOP
      PERFORM platform.staff_role_assignments_save(pg_temp.a498_id(1), pg_temp.a498_id(300 + m), 1,
        jsonb_build_array(jsonb_build_object('roleId', pg_temp.a498_id(r.role_id), 'scope',
          jsonb_build_object('kind', 'organization', 'key', pg_temp.a498_id(1), 'resourceKind', NULL))),
        jsonb_build_array(jsonb_build_object('roleId', pg_temp.a498_id(r.role_id), 'roleVersion', 2,
          'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
        'A498 grant', pg_temp.a498_id(v_rq + 10 + m));
    END LOOP;
    v_rq := v_rq + 100;
  END LOOP;
END
$a498_roles$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);
-- The role grants changed the access version: fresh claims.
UPDATE a498_claims c SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a498_id(100 + c.actor),
  'claims', jsonb_build_object('sub', pg_temp.a498_id(100 + c.actor), 'role', 'authenticated'))) -> 'claims')::TEXT;

SELECT platform_private.inbox_quick_replies_seed_v1() AS a498_seeded \gset
SELECT id AS a498_folder FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a498_id(1) \gset
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
  SELECT pg_temp.a498_id(n), pg_temp.a498_id(1), 'internal', repeat(right(n::TEXT, 1), 64), 1000, pg_temp.a498_id(301), 'ready', 'clean'
  FROM generate_series(901, 903) AS n;
CREATE FUNCTION pg_temp.a498_node(p_n INTEGER, p_parent UUID, p_kind TEXT, p_title TEXT, p_body TEXT, p_blob INTEGER DEFAULT NULL)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, blob_id, mime_type, updated_by)
  VALUES (pg_temp.a498_id(p_n), pg_temp.a498_id(1), 'internal', p_parent, p_kind, p_title, p_body,
    CASE WHEN p_blob IS NULL THEN NULL ELSE pg_temp.a498_id(p_blob) END,
    CASE WHEN p_blob IS NULL THEN 'application/octet-stream' ELSE 'application/pdf' END, pg_temp.a498_id(301))
$$;
SELECT pg_temp.a498_node(401, :'a498_folder', 'page', 'Адрес', 'Выдуманный адрес.');
SELECT pg_temp.a498_node(402, :'a498_folder', 'page', 'Цены', 'Выдуманные цены.');
SELECT pg_temp.a498_node(403, :'a498_folder', 'file', 'Малайзия Пример.pdf', '', 901);
SELECT pg_temp.a498_node(404, :'a498_folder', 'file', 'Без файла.pdf', '');
SELECT pg_temp.a498_node(411, NULL, 'page', 'Внутренняя страница', 'не для чатов');

-- Wazzup channel, one inbound chat, sending still OFF.
SELECT pg_temp.a498_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0098'', %L, %L)',
  pg_temp.a498_id(1), pg_temp.a498_id(9001), repeat('b', 64), pg_temp.a498_id(801))) AS a498_bind \gset
SELECT pg_temp.a498_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a498_id(1), pg_temp.a498_id(9001), clock_timestamp())) AS a498_obs \gset
SELECT pg_temp.a498_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a498_id(1), pg_temp.a498_id(802))) AS a498_cfg \gset
SELECT jsonb_build_array(jsonb_build_object('kind', 'message', 'element', jsonb_build_object('messageId', 'a498-in-1',
  'channelId', pg_temp.a498_id(9001)::TEXT, 'chatType', 'whatsapp', 'chatId', '996000004980',
  'dateTime', to_char(clock_timestamp() - INTERVAL '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'type', 'text', 'isEcho', FALSE,
  'text', 'Здравствуйте', 'status', 'inbound'))) AS a498_elements \gset
SELECT pg_temp.a498_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
  pg_temp.a498_id(1), encode(sha256(convert_to(:'a498_elements', 'UTF8')), 'hex'), :'a498_elements')) AS a498_persisted \gset
SELECT pg_temp.a498_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a498_id(1),
  (SELECT e.id FROM platform_private.provider_webhook_events e WHERE e.organization_id = pg_temp.a498_id(1) AND e.payload_id = 'a498-in-1'),
  pg_temp.a498_id(301), pg_temp.a498_id(803))) AS a498_projected \gset
SELECT conversation_id AS a498_conv FROM platform_private.wazzup_chat_bindings
  WHERE organization_id = pg_temp.a498_id(1) AND chat_digits = '996000004980' \gset
SELECT set_config('a498.conv', :'a498_conv', TRUE) AS a498_conv_set \gset

SELECT pg_temp.a498_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, true, %L)', pg_temp.a498_id(1), pg_temp.a498_id(804))) AS a498_on \gset

-- What a person sees: «/» in WhatsApp and in student chats («title=body»), its files, and the own version in the section.
CREATE FUNCTION pg_temp.a498_show(p JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT CASE WHEN p ? 'error' THEN p ->> 'error' ELSE coalesce((SELECT string_agg((t ->> 'title') || coalesce('=' || nullif(t ->> 'body', ''), ''), '|' ORDER BY ord)
    FROM jsonb_array_elements(p -> 'ok') WITH ORDINALITY AS e(t, ord)), '<none>') END
$$;
CREATE FUNCTION pg_temp.a498_menu(p_actor INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.a498_show(pg_temp.a498_call(p_actor, format('SELECT platform.inbox_quick_replies_v1(%L)', pg_temp.a498_id(1))))
$$;
CREATE FUNCTION pg_temp.a498_case_menu(p_actor INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.a498_show(pg_temp.a498_call(p_actor, format('SELECT platform.case_chat_quick_replies_v1(%L)', pg_temp.a498_id(1))))
$$;
CREATE FUNCTION pg_temp.a498_files(p_actor INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.a498_show(pg_temp.a498_call(p_actor, format('SELECT platform.quick_reply_files_v1(%L)', pg_temp.a498_id(1))))
$$;
CREATE FUNCTION pg_temp.a498_own(p_actor INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a498_call(p_actor, format('SELECT platform.quick_replies_own_v1(%L)', pg_temp.a498_id(1)))
$$;
CREATE FUNCTION pg_temp.a498_own_id(p_actor INTEGER, p_title TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT t ->> 'id' FROM jsonb_array_elements(pg_temp.a498_own(p_actor) #> '{ok,items}') t WHERE t ->> 'title' = p_title
$$;
CREATE FUNCTION pg_temp.a498_common(p_actor INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.a498_show(pg_temp.a498_call(p_actor, format('SELECT platform.quick_replies_manage_v1(%L)', pg_temp.a498_id(1))))
$$;
CREATE FUNCTION pg_temp.a498_cmd(p_actor INTEGER, p_request INTEGER, p_command JSONB, p_function TEXT DEFAULT 'quick_replies_own_command_v1')
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a498_call(p_actor, format('SELECT platform.%I(%L, %L, %L)', p_function, pg_temp.a498_id(1), pg_temp.a498_id(p_request), p_command))
$$;
CREATE FUNCTION pg_temp.a498_save(p_caller INTEGER, p_member INTEGER, p_request INTEGER, p_command JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a498_call(p_caller, format('SELECT platform.quick_replies_own_file_save_v1(%L, %L, %L, %L)',
    pg_temp.a498_id(1), pg_temp.a498_id(300 + p_member), pg_temp.a498_id(p_request), p_command))
$$;
CREATE FUNCTION pg_temp.a498_open(p_actor INTEGER, p_node TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT coalesce(r ->> 'error', r #>> '{ok,blob,id}') FROM pg_temp.a498_call(p_actor,
    format('SELECT platform.quick_replies_file_v1(%L, %L)', pg_temp.a498_id(1), p_node)) r
$$;
CREATE FUNCTION pg_temp.a498_prepare(p_actor INTEGER, p_node TEXT, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a498_call(p_actor, format('SELECT platform.quick_reply_file_send_prepare_v1(%L, %L, %L, %L)',
    pg_temp.a498_id(1), current_setting('a498.conv'), p_node, pg_temp.a498_id(p_request)))
$$;
-- The same manual request a text send makes (424 suite), with the request id of the click.
CREATE FUNCTION pg_temp.a498_manual(p_actor INTEGER, p_request INTEGER, p_text TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  v_conv UUID := current_setting('a498.conv')::UUID;
  v_source UUID := platform_private.ai_latest_inbound(pg_temp.a498_id(1), current_setting('a498.conv')::UUID);
  v_req UUID := pg_temp.a498_id(p_request);
BEGIN
  RETURN pg_temp.a498_call(p_actor, format(
    $q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL, %L, 'staff_chat_reply', %L, %L)$q$,
    pg_temp.a498_id(1), v_conv, v_source, p_text,
    encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.a498_id(1)::TEXT, v_conv::TEXT,
      v_source::TEXT, 'staff-authored', v_req::TEXT])::TEXT, 'UTF8')), 'hex'), v_req));
END
$$;
CREATE FUNCTION pg_temp.a498_claim(p_work TEXT, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a498_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 60, ''a498-worker'', %L)',
    pg_temp.a498_id(1), p_work, pg_temp.a498_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a498_send_file(p_actor INTEGER, p_authorization TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a498_call(p_actor, format('SELECT platform.quick_reply_file_send_v1(%L, %L)', pg_temp.a498_id(1), p_authorization))
$$;

\set common 'Адрес=Выдуманный адрес.|Цены=Выдуманные цены.'

-- ---------------------------------------------------------------------------
-- (a) nobody has edited yet
-- ---------------------------------------------------------------------------
SAVEPOINT a498_reading;
SET LOCAL transaction_read_only = on;
SELECT pg_temp.a498_assert(pg_temp.a498_menu(u) = :'common', 'everyone starts from the common set: ' || u) FROM unnest(ARRAY[1, 2, 3, 4, 5, 6]) AS u;
SELECT pg_temp.a498_assert(pg_temp.a498_case_menu(4) = :'common', 'the curator reads it in student chats');
SELECT pg_temp.a498_assert(pg_temp.a498_files(u) = 'Малайзия Пример.pdf', 'and its sendable file: ' || u) FROM unnest(ARRAY[1, 2, 3, 4]) AS u;
SELECT pg_temp.a498_assert(pg_temp.a498_own(2) #>> '{ok,started}' = 'false' AND jsonb_array_length(pg_temp.a498_own(2) #> '{ok,items}') = 4,
  'the own version shows the common set until the first edit: ' || pg_temp.a498_own(2)::TEXT);
SELECT pg_temp.a498_assert(pg_temp.a498_own(1) = '{"ok": null}'::JSONB, 'the admin has no own version');
SELECT pg_temp.a498_assert(pg_temp.a498_open(2, pg_temp.a498_id(403)::TEXT) = pg_temp.a498_id(901)::TEXT, 'and opens the file');
SELECT pg_temp.a498_assert(pg_temp.a498_own(u) ->> 'error' = '42501', 'no own version for ' || u) FROM unnest(ARRAY[4, 5, 7, 8, 0, -1]) AS u;
ROLLBACK TO SAVEPOINT a498_reading;
SELECT pg_temp.a498_assert(NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_own_sets), 'reading made no copy');
-- A refused first edit leaves no copy behind either.
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(2, 1000, '{"op":"create_text","title":"Пусто","body":" "}') ->> 'error' = '22023'
  AND NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_own_sets), 'a refused edit made no copy');

-- ---------------------------------------------------------------------------
-- (b) two salespeople, two versions
-- ---------------------------------------------------------------------------
SELECT pg_temp.a498_cmd(2, 1001, jsonb_build_object('op', 'update', 'id', pg_temp.a498_id(402), 'expectedVersion', 1,
  'title', 'Цены', 'body', 'Мои цены.')) AS a498_first \gset
SELECT pg_temp.a498_assert(:'a498_first'::JSONB #>> '{ok,version}' = '2' AND :'a498_first'::JSONB #>> '{ok,id}' <> pg_temp.a498_id(402)::TEXT,
  'the first edit lands in the copy: ' || :'a498_first');
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(2, 1001, jsonb_build_object('op', 'update', 'id', pg_temp.a498_id(402), 'expectedVersion', 1,
  'title', 'Цены', 'body', 'Мои цены.')) = :'a498_first'::JSONB, 'a replay answers the same');
SELECT pg_temp.a498_assert(pg_temp.a498_menu(2) = 'Адрес=Выдуманный адрес.|Цены=Мои цены.' AND pg_temp.a498_files(2) = 'Малайзия Пример.pdf',
  'person 2 has the whole set with the own change: ' || pg_temp.a498_menu(2));
SELECT pg_temp.a498_assert(pg_temp.a498_own(2) #>> '{ok,started}' = 'true' AND jsonb_array_length(pg_temp.a498_own(2) #> '{ok,items}') = 4, 'nothing was lost');
SELECT pg_temp.a498_assert(pg_temp.a498_menu(u) = :'common', 'nobody else sees it: ' || u) FROM unnest(ARRAY[1, 3, 4, 5, 6]) AS u;
SELECT pg_temp.a498_assert(pg_temp.a498_common(2) = pg_temp.a498_common(1) AND pg_temp.a498_common(1) LIKE '%Цены=Выдуманные цены.%', 'the common set did not change');

SELECT pg_temp.a498_assert(pg_temp.a498_cmd(3, 1010, '{"op":"create_text","title":"Привет","body":"Здравствуйте от третьего."}') ? 'ok', 'person 3 adds');
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(3, 1011, jsonb_build_object('op', 'archive', 'id', pg_temp.a498_own_id(3, 'Адрес'), 'expectedVersion', 1)) ? 'ok', 'and removes');
SELECT pg_temp.a498_assert(pg_temp.a498_menu(3) = 'Привет=Здравствуйте от третьего.|Цены=Выдуманные цены.', 'person 3: ' || pg_temp.a498_menu(3));
SELECT pg_temp.a498_assert(pg_temp.a498_menu(2) = 'Адрес=Выдуманный адрес.|Цены=Мои цены.', 'person 2 kept the own one');
SELECT pg_temp.a498_assert(pg_temp.a498_menu(u) = :'common', 'and the rest the common one: ' || u) FROM unnest(ARRAY[1, 4, 5, 6]) AS u;

-- Files: a new one for person 2, a replacement for person 3.
SELECT pg_temp.a498_assert(pg_temp.a498_save(-1, 2, 1020, jsonb_build_object('title', 'Мой буклет.pdf', 'blobId', pg_temp.a498_id(902))) ? 'ok', 'person 2 adds a PDF');
SELECT pg_temp.a498_assert(pg_temp.a498_save(-1, 3, 1021, jsonb_build_object('id', pg_temp.a498_own_id(3, 'Малайзия Пример.pdf'), 'expectedVersion', 1,
  'title', 'Малайзия Новая.pdf', 'blobId', pg_temp.a498_id(903))) ? 'ok', 'person 3 replaces a PDF');
SELECT pg_temp.a498_assert(pg_temp.a498_files(2) = 'Малайзия Пример.pdf|Мой буклет.pdf' AND pg_temp.a498_files(3) = 'Малайзия Новая.pdf'
  AND pg_temp.a498_files(4) = 'Малайзия Пример.pdf' AND pg_temp.a498_files(1) = 'Малайзия Пример.pdf', 'files follow the version');

-- ---------------------------------------------------------------------------
-- (c) another person's version
-- ---------------------------------------------------------------------------
SELECT pg_temp.a498_own_id(2, 'Цены') AS a498_two \gset
SELECT pg_temp.a498_own_id(2, 'Мой буклет.pdf') AS a498_two_pdf \gset
SELECT string_agg(i::TEXT, ',' ORDER BY i.id) AS a498_two_before FROM platform_private.quick_reply_own_items i WHERE membership_id = pg_temp.a498_id(302) \gset
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(u, 1100 + u, c, f) ->> 'error' = CASE WHEN f LIKE '%own%' AND u = 1 THEN '42501' ELSE 'P0002' END,
    'no foreign edit: ' || u || ' ' || f || ' ' || c)
  FROM unnest(ARRAY[1, 3, 6]) AS u, unnest(ARRAY['quick_replies_own_command_v1', 'quick_replies_command_v1']) AS f,
    unnest(ARRAY[jsonb_build_object('op', 'archive', 'id', :'a498_two', 'expectedVersion', 2),
      jsonb_build_object('op', 'update', 'id', :'a498_two', 'expectedVersion', 2, 'title', 'Подмена', 'body', 'подмена')]) AS c;
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(u, 1110, '{"op":"create_text","title":"Т","body":"б"}') ->> 'error' = '42501', 'no own version to write for ' || u)
  FROM unnest(ARRAY[1, 4, 5, 7, 8, 0, -1]) AS u;
SELECT pg_temp.a498_assert(pg_temp.a498_save(-1, u, 1120 + u, jsonb_build_object('id', :'a498_two_pdf', 'expectedVersion', 1, 'title', 'x.pdf', 'blobId',
  pg_temp.a498_id(901))) ->> 'error' = e, 'no foreign replacement: ' || u) FROM (VALUES (3, 'P0002'), (1, '42501'), (4, '42501')) AS v(u, e);
SELECT pg_temp.a498_assert(pg_temp.a498_save(2, 2, 1130, jsonb_build_object('title', 'x.pdf', 'blobId', pg_temp.a498_id(901))) ->> 'error' = '42501',
  'a session cannot name a member');
SELECT pg_temp.a498_assert(pg_temp.a498_open(2, :'a498_two_pdf') = pg_temp.a498_id(902)::TEXT, 'person 2 opens the own PDF');
SELECT pg_temp.a498_assert(pg_temp.a498_open(u, :'a498_two_pdf') = e, 'nobody else opens it: ' || u)
  FROM (VALUES (1, 'P0002'), (3, 'P0002'), (6, 'P0002'), (4, '42501'), (0, '42501')) AS v(u, e);
SELECT pg_temp.a498_assert(pg_temp.a498_prepare(u, :'a498_two_pdf', 1140 + u) ->> 'error' = 'P0002', 'nor sends it: ' || u) FROM unnest(ARRAY[1, 3, 4]) AS u;
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(3, 1001, jsonb_build_object('op', 'update', 'id', pg_temp.a498_id(402), 'expectedVersion', 1,
  'title', 'Цены', 'body', 'Мои цены.')) ->> 'error' = 'PT409', 'another person cannot replay the request');
SELECT pg_temp.a498_assert(string_agg(i::TEXT, ',' ORDER BY i.id) = :'a498_two_before', 'the version of person 2 did not change')
  FROM platform_private.quick_reply_own_items i WHERE membership_id = pg_temp.a498_id(302);
SELECT pg_temp.a498_assert(pg_temp.a498_call(u, format('SELECT to_jsonb(count(*)) FROM platform_private.%I', t)) ->> 'error' = '42501', 'closed table: ' || t || ' ' || u)
  FROM unnest(ARRAY[1, 2, 0, -1]) AS u, unnest(ARRAY['quick_reply_own_sets', 'quick_reply_own_items']) AS t;
SELECT pg_temp.a498_assert((SELECT count(*) = 2 AND bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class
  WHERE relnamespace = 'platform_private'::REGNAMESPACE AND relname IN ('quick_reply_own_sets', 'quick_reply_own_items')), 'RLS forced');
SELECT pg_temp.a498_assert(p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (e = 'staff') AND has_function_privilege('service_role', p.oid, 'EXECUTE') = (e = 'server'),
    'grants of ' || p.proname)
  FROM (VALUES ('platform.quick_replies_own_v1(uuid)', 'staff'), ('platform.quick_replies_own_command_v1(uuid,uuid,jsonb)', 'staff'),
    ('platform.quick_replies_own_file_save_v1(uuid,uuid,uuid,jsonb)', 'server'), ('platform.inbox_quick_replies_v1(uuid)', 'staff'),
    ('platform.case_chat_quick_replies_v1(uuid)', 'staff'), ('platform.quick_reply_files_v1(uuid)', 'staff'),
    ('platform.quick_replies_file_v1(uuid,uuid)', 'staff'), ('platform_private.quick_replies_owner(uuid,uuid)', 'none'),
    ('platform_private.quick_reply_items(uuid,uuid)', 'none'), ('platform_private.quick_reply_menu_texts(uuid,uuid)', 'none'),
    ('platform_private.quick_reply_sendable_file(uuid,uuid,uuid)', 'none'),
    ('platform_private.quick_replies_own_write(uuid,uuid,uuid,jsonb,uuid)', 'none')) AS v(f, e)
  JOIN pg_proc p ON p.oid = v.f::REGPROCEDURE;

-- ---------------------------------------------------------------------------
-- (e) a page and a menu opened before the first edit
-- ---------------------------------------------------------------------------
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(2, 1200, jsonb_build_object('op', 'update', 'id', pg_temp.a498_id(402), 'expectedVersion', 1,
  'title', 'Цены', 'body', 'Со старой вкладки.')) ->> 'error' = 'PT409', 'the old tab cannot overwrite the newer text');
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(2, 1201, jsonb_build_object('op', 'update', 'id', pg_temp.a498_id(401), 'expectedVersion', 1,
  'title', 'Адрес', 'body', 'Мой адрес.')) #>> '{ok,version}' = '2' AND pg_temp.a498_menu(2) = 'Адрес=Мой адрес.|Цены=Мои цены.',
  'an untouched answer is edited from the old tab, in the copy');

-- ---------------------------------------------------------------------------
-- (d) the common set lives on
-- ---------------------------------------------------------------------------
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(u, 1300 + u, jsonb_build_object('op', 'update', 'id', pg_temp.a498_id(401), 'expectedVersion', v,
  'title', 'Адрес', 'body', 'Новый общий адрес ' || u || '.'), 'quick_replies_command_v1') ? 'ok', 'still edited by whoever could before: ' || u)
  FROM (VALUES (1, 1), (2, 2)) AS x(u, v);
SELECT pg_temp.a498_assert(pg_temp.a498_menu(u) = 'Адрес=Новый общий адрес 2.|Цены=Выдуманные цены.', 'reaches those without a copy: ' || u)
  FROM unnest(ARRAY[1, 4, 5, 6]) AS u;
SELECT pg_temp.a498_assert(pg_temp.a498_case_menu(4) = 'Адрес=Новый общий адрес 2.|Цены=Выдуманные цены.', 'and the curator''s student chats');
SELECT pg_temp.a498_assert(pg_temp.a498_menu(2) = 'Адрес=Мой адрес.|Цены=Мои цены.'
  AND pg_temp.a498_menu(3) = 'Привет=Здравствуйте от третьего.|Цены=Выдуманные цены.', 'but not the copies');
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(6, 1310, '{"op":"create_text","title":"Шестой","body":"текст"}') ? 'ok'
  AND pg_temp.a498_menu(6) = 'Адрес=Новый общий адрес 2.|Цены=Выдуманные цены.|Шестой=текст', 'a new copy starts from the current common set');
-- Everything removed stays removed: an empty own version does not fall back to the common one.
SELECT pg_temp.a498_assert(bool_and(pg_temp.a498_cmd(6, 1320 + ord::INTEGER, jsonb_build_object('op', 'archive', 'id', t ->> 'id', 'expectedVersion', (t ->> 'version')::INTEGER)) ? 'ok'), 'clear')
  FROM jsonb_array_elements(pg_temp.a498_own(6) #> '{ok,items}') WITH ORDINALITY AS e(t, ord);
SELECT pg_temp.a498_assert(pg_temp.a498_menu(6) = '<none>' AND pg_temp.a498_files(6) = '<none>', 'an emptied version is empty');

-- ---------------------------------------------------------------------------
-- (f) the PDF of the own version goes to the client
-- ---------------------------------------------------------------------------
SELECT pg_temp.a498_prepare(2, :'a498_two_pdf', 1400) AS a498_p \gset
SELECT pg_temp.a498_assert(:'a498_p'::JSONB = '{"ok":{"finalText":"📎 Мой буклет.pdf"}}'::JSONB, 'prepared: ' || :'a498_p');
SELECT pg_temp.a498_manual(2, 1400, '📎 Мой буклет.pdf') AS a498_m \gset
SELECT pg_temp.a498_claim(:'a498_m'::JSONB #>> '{ok,work_item_id}', 1401) AS a498_c \gset
SELECT (:'a498_c'::JSONB ->> 'manual_send_authorization_id') AS a498_auth \gset
SELECT pg_temp.a498_assert(pg_temp.a498_send_file(-1, :'a498_auth') #>> '{ok,blob,id}' = pg_temp.a498_id(902)::TEXT
  AND pg_temp.a498_send_file(-1, :'a498_auth') #>> '{ok,fileName}' = 'Мой буклет.pdf', 'the server gets the file of the own version');
SELECT pg_temp.a498_assert(pg_temp.a498_prepare(2, pg_temp.a498_id(403)::TEXT, 1410) #>> '{ok,finalText}' = '📎 Малайзия Пример.pdf',
  'a menu opened before the first edit still sends its file');
SELECT pg_temp.a498_assert(pg_temp.a498_prepare(3, pg_temp.a498_id(403)::TEXT, 1411) #>> '{ok,finalText}' = '📎 Малайзия Новая.pdf',
  'and gives the person''s replacement');
SELECT pg_temp.a498_assert(pg_temp.a498_prepare(4, pg_temp.a498_id(403)::TEXT, 1412) #>> '{ok,finalText}' = '📎 Малайзия Пример.pdf', 'the curator sends the common file');
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(2, 1420, jsonb_build_object('op', 'archive', 'id', :'a498_two_pdf', 'expectedVersion', 1)) ? 'ok', 'removed');
SELECT pg_temp.a498_assert(pg_temp.a498_send_file(-1, :'a498_auth') ->> 'error' = 'P0002' AND pg_temp.a498_prepare(2, :'a498_two_pdf', 1400) ->> 'error' = 'P0002',
  'a removed file does not leave');

-- Commands: strict fields, the same limits as the common set.
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(2, 1500, c) ->> 'error' = '22023', 'refused: ' || c::TEXT) FROM unnest(ARRAY[
  '{"op":"create_text","title":"Т","body":"б","membershipId":"x"}', '{"op":"update","title":"Т","body":"б"}', '{"op":"archive","id":null}',
  '{"op":"move","title":"Т"}', '{"op":"create_text","title":" ","body":"б"}']::JSONB[]) AS c;
INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, kind, title, body)
  SELECT pg_temp.a498_id(1), pg_temp.a498_id(302), 'text', 'Текст ' || n, 'выдуманный' FROM generate_series(1, 98) AS n;
SELECT pg_temp.a498_assert(pg_temp.a498_cmd(2, 1510, '{"op":"create_text","title":"Сто первый","body":"б"}') ->> 'error' = '54000', 'the 101st text is refused');
SELECT pg_temp.a498_assert(pg_temp.a498_save(-1, 2, 1511, jsonb_build_object('title', 'Ещё.pdf', 'blobId', pg_temp.a498_id(901))) ? 'ok', 'a PDF still fits');

-- A person who left sales reads the common set and cannot write; the version waits for the return.
UPDATE platform.staff_role_assignments SET revoked_at = now() WHERE membership_id = pg_temp.a498_id(303) AND revoked_at IS NULL;
SELECT pg_temp.a498_assert(platform_private.quick_replies_owner(pg_temp.a498_id(1), pg_temp.a498_id(303)) IS NULL
  AND platform_private.quick_replies_owner(pg_temp.a498_id(1), pg_temp.a498_id(302)) = pg_temp.a498_id(302), 'the owner rule follows the live role');

SELECT 'A498_QUICK_REPLIES_PERSONAL_SUITE_PASSED' AS a498_suite_marker;
ROLLBACK;
