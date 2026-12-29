\set ON_ERROR_STOP on
-- Boundary suite for «быстрые ответы — это пакеты» (владелец 29.12.2026). The runner invokes it right after the migration, matched
-- by name. Synthetic organizations, members, texts, files and one chat only, rolled back; the send chain is the real one (424, 462),
-- no Wazzup call. Proven here:
--   (a) who reads, who edits and who is refused; reading writes nothing and works in a read-only transaction («Смотреть как»);
--       the old PDF of the folder reads as a package with one file;
--   (b) the admin saves shared packages; fields, names, types, sizes and limits are checked; a replay answers the same; kept files
--       keep their ids and links;
--   (c) a salesperson's edit copies only that package, new shared packages still arrive, «Убрать» hides it for that person only;
--       «Вернуть» brings a changed copy back as it was and a hidden untouched one as the shared one; «Вернуть общий» deletes the copy;
--       nobody edits another's version, and a new file must be the member's own upload;
--   (d) an attachment up to 10 MB of a visible package is sent to WhatsApp under its own name, captioned with the package name;
--       bigger or invisible ones are not; equal file names of two packages can wait together in one chat;
--   (e) a link code travels with its file into copies and opens while any live package has the file (a personal one only while its
--       owner works here); only the hash of a code is taken;
--   (f) the old PDF becomes a package on save and the copies follow it;
--   (g) the old readers and commands keep their shapes, and only the admin changes the common folder.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.a506_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('50600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a506_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A506: %', message; END IF;
END
$$;
CREATE TEMP TABLE a506_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a506_claims TO authenticated;
-- user 0 = anon, -1 = service_role, otherwise the fixture actor. Returns {ok} or {error, message}.
CREATE FUNCTION pg_temp.a506_call(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_actor IN (0, -1) THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', CASE p_actor WHEN 0 THEN 'anon' ELSE 'service_role' END)::TEXT, TRUE);
      EXECUTE format('SET LOCAL ROLE %I', CASE p_actor WHEN 0 THEN 'anon' ELSE 'service_role' END);
    ELSE
      PERFORM set_config('request.jwt.claims', (SELECT claims FROM a506_claims WHERE actor = p_actor), TRUE);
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
CREATE FUNCTION pg_temp.a506_svc(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB := pg_temp.a506_call(-1, p_sql);
BEGIN
  IF r ? 'error' THEN RAISE EXCEPTION 'A506 service call failed: % / %', p_sql, r; END IF;
  RETURN r -> 'ok';
END
$$;

SELECT 'A506_QUICK_REPLY_PACKAGES_SUITE_START' AS a506_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: system admin 1, salespeople 2 and 3, curator 4, reader of the sales report 5, staff member 6 with no
-- role, student 7. Organization 2: admin 8.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a506_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role);
INSERT INTO a506_actors VALUES (1, 1, 'admin'), (2, 1, 'sales'), (3, 1, 'sales'), (4, 1, 'curator'), (5, 1, 'sales'), (6, 1, 'sales'),
  (7, 1, 'student'), (8, 2, 'admin');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a506_id(1), 'A506 Fictional organization', 'active'),
  (pg_temp.a506_id(2), 'A506 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a506_id(100 + n), 'a506-' || n || '@example.invalid', '{}'::JSONB FROM a506_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a506_id(200 + n), pg_temp.a506_id(100 + n), 'A506 Actor ' || n, 'active', 1 FROM a506_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a506_id(300 + a.n), pg_temp.a506_id(a.org), pg_temp.a506_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.coarse = 'admin'
  FROM a506_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a506_id(400 + n), pg_temp.a506_id(n), 'organization', pg_temp.a506_id(n), 1 FROM generate_series(1, 2) AS n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a506_id(a.org), pg_temp.a506_id(300 + a.n), pg_temp.a506_id(400 + a.org), 1, 1, TRUE, 'system',
    'A506 synthetic scope', pg_temp.a506_id(600 + a.n)
  FROM a506_actors a WHERE a.n <> 7;
INSERT INTO a506_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a506_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a506_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a506_actors a;
GRANT EXECUTE ON FUNCTION pg_temp.a506_id(INTEGER) TO authenticated;
SELECT set_config('request.jwt.claims', (SELECT claims FROM a506_claims WHERE actor = 1), TRUE);
SET LOCAL ROLE authenticated;
DO $a506_roles$
DECLARE r RECORD; m INTEGER; published JSONB; v_rq INTEGER := 7100;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (702, ARRAY[2, 3], 'A506 sales', '["communication.manual.send","communication.read.full","lead.sales.workflow.manage"]'::JSONB),
    (704, ARRAY[4], 'A506 curator', '["case.read.full","communication.read.full","communication.manual.send"]'::JSONB),
    (705, ARRAY[5], 'A506 report reader', '["sales.register.read","communication.read.full"]'::JSONB)) AS v(role_id, members, label, keys)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.a506_id(1), pg_temp.a506_id(r.role_id), 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'Synthetic role', 'permissionKeys', r.keys), 'A506 create role', pg_temp.a506_id(v_rq + 1));
    published := platform.staff_role_publish(pg_temp.a506_id(1), pg_temp.a506_id(r.role_id), 1,
      platform.staff_role_impact(pg_temp.a506_id(1), pg_temp.a506_id(r.role_id), 1) ->> 'impactFingerprint', 'A506 publish role', pg_temp.a506_id(v_rq + 2));
    FOREACH m IN ARRAY r.members LOOP
      PERFORM platform.staff_role_assignments_save(pg_temp.a506_id(1), pg_temp.a506_id(300 + m), 1,
        jsonb_build_array(jsonb_build_object('roleId', pg_temp.a506_id(r.role_id), 'scope',
          jsonb_build_object('kind', 'organization', 'key', pg_temp.a506_id(1), 'resourceKind', NULL))),
        jsonb_build_array(jsonb_build_object('roleId', pg_temp.a506_id(r.role_id), 'roleVersion', 2,
          'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
        'A506 grant', pg_temp.a506_id(v_rq + 10 + m));
    END LOOP;
    v_rq := v_rq + 100;
  END LOOP;
END
$a506_roles$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);
UPDATE a506_claims c SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a506_id(100 + c.actor),
  'claims', jsonb_build_object('sub', pg_temp.a506_id(100 + c.actor), 'role', 'authenticated'))) -> 'claims')::TEXT;

SELECT platform_private.inbox_quick_replies_seed_v1() AS a506_seeded \gset
SELECT id AS a506_folder FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a506_id(1) \gset
-- Synthetic blobs (no bytes): number, size, area, organization, scan status.
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
  SELECT pg_temp.a506_id(v.n), pg_temp.a506_id(v.org), v.area, encode(sha256(convert_to('a506-' || v.n, 'UTF8')), 'hex'), v.size,
    pg_temp.a506_id(CASE v.org WHEN 1 THEN 301 ELSE 308 END), 'ready', v.scan
  FROM (VALUES
    (901, 1000, 'internal', 1, 'clean'), (902, 2000000, 'internal', 1, 'clean'), (903, 15000000, 'internal', 1, 'clean'),
    (904, 10000000, 'internal', 1, 'clean'), (905, 10000001, 'internal', 1, 'clean'), (906, 30000000, 'internal', 1, 'clean'),
    (907, 30000001, 'internal', 1, 'clean'), (908, 1000, 'internal', 1, 'pending'), (909, 1000, 'clients', 1, 'clean'),
    (910, 1000, 'internal', 2, 'clean'), (911, 30000000, 'internal', 1, 'clean'), (912, 30000000, 'internal', 1, 'clean'),
    (915, 1, 'internal', 1, 'clean'), (920, 3000000, 'internal', 1, 'clean')) AS v(n, size, area, org, scan);
INSERT INTO platform_private.kb_blob_parts(blob_id, part_index, byte_size, sha256) VALUES (pg_temp.a506_id(903), 0, 8388608, repeat('a', 64));
-- The admin uploaded these; salesperson 2 uploads the same bytes as 902 (the server reserves room, one blob per sha256).
INSERT INTO platform_private.quick_reply_uploads(organization_id, membership_id, blob_id)
  SELECT pg_temp.a506_id(1), pg_temp.a506_id(301), pg_temp.a506_id(n)
  FROM unnest(ARRAY[902, 903, 904, 905, 906, 907, 908, 909, 910, 911, 912, 915, 920]) AS n;
CREATE FUNCTION pg_temp.a506_upload(p_member INTEGER, p_n INTEGER, p_size BIGINT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.a506_svc(format('SELECT platform.quick_replies_blob_reserve_v1(%L, %L, %L, %s)', pg_temp.a506_id(1),
    pg_temp.a506_id(300 + p_member), encode(sha256(convert_to('a506-' || p_n, 'UTF8')), 'hex'), p_size)) ->> 'id'
$$;
SELECT pg_temp.a506_assert(pg_temp.a506_upload(2, 902, 2000000) = pg_temp.a506_id(902)::TEXT, 'the same bytes are the same blob');

CREATE FUNCTION pg_temp.a506_node(p_n INTEGER, p_parent UUID, p_kind TEXT, p_title TEXT, p_body TEXT, p_blob INTEGER DEFAULT NULL)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, blob_id, mime_type, updated_by)
  VALUES (pg_temp.a506_id(p_n), pg_temp.a506_id(1), 'internal', p_parent, p_kind, p_title, p_body,
    CASE WHEN p_blob IS NULL THEN NULL ELSE pg_temp.a506_id(p_blob) END,
    CASE WHEN p_blob IS NULL THEN 'application/octet-stream' ELSE 'application/pdf' END, pg_temp.a506_id(301))
$$;
SELECT pg_temp.a506_node(401, :'a506_folder', 'page', 'Адрес', 'Выдуманный адрес.');
SELECT pg_temp.a506_node(402, :'a506_folder', 'page', 'Цены', 'Выдуманные цены.');
SELECT pg_temp.a506_node(403, :'a506_folder', 'file', 'Малайзия Пример.pdf', '', 901);
SELECT pg_temp.a506_node(411, NULL, 'page', 'Внутренняя страница', 'не для чатов');

-- Wazzup channel, one inbound chat, sending on.
SELECT pg_temp.a506_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0099'', %L, %L)',
  pg_temp.a506_id(1), pg_temp.a506_id(9001), repeat('c', 64), pg_temp.a506_id(801))) AS a506_bind \gset
SELECT pg_temp.a506_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a506_id(1), pg_temp.a506_id(9001), clock_timestamp())) AS a506_obs \gset
SELECT pg_temp.a506_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a506_id(1), pg_temp.a506_id(802))) AS a506_cfg \gset
SELECT jsonb_build_array(jsonb_build_object('kind', 'message', 'element', jsonb_build_object('messageId', 'a506-in-1',
  'channelId', pg_temp.a506_id(9001)::TEXT, 'chatType', 'whatsapp', 'chatId', '996000005060',
  'dateTime', to_char(clock_timestamp() - INTERVAL '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'type', 'text', 'isEcho', FALSE,
  'text', 'Здравствуйте', 'status', 'inbound'))) AS a506_elements \gset
SELECT pg_temp.a506_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
  pg_temp.a506_id(1), encode(sha256(convert_to(:'a506_elements', 'UTF8')), 'hex'), :'a506_elements')) AS a506_persisted \gset
SELECT pg_temp.a506_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a506_id(1),
  (SELECT e.id FROM platform_private.provider_webhook_events e WHERE e.organization_id = pg_temp.a506_id(1) AND e.payload_id = 'a506-in-1'),
  pg_temp.a506_id(301), pg_temp.a506_id(803))) AS a506_projected \gset
SELECT conversation_id AS a506_conv FROM platform_private.wazzup_chat_bindings
  WHERE organization_id = pg_temp.a506_id(1) AND chat_digits = '996000005060' \gset
SELECT set_config('a506.conv', :'a506_conv', TRUE) AS a506_conv_set \gset
SELECT pg_temp.a506_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, true, %L)', pg_temp.a506_id(1), pg_temp.a506_id(804))) AS a506_on \gset

-- ---------------------------------------------------------------------------
-- What a person sees and does.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a506_packages(p_actor INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(p_actor, format('SELECT platform.quick_reply_packages_v1(%L)', pg_temp.a506_id(1)))
$$;
-- «title:source|…» in the order the reader returns it.
CREATE FUNCTION pg_temp.a506_list(p_actor INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT CASE WHEN r ? 'error' THEN r ->> 'error' ELSE coalesce((SELECT string_agg((p ->> 'title') || ':' || (p ->> 'source'), '|' ORDER BY ord)
    FROM jsonb_array_elements(r #> '{ok,packages}') WITH ORDINALITY AS e(p, ord)), '<none>') END
  FROM pg_temp.a506_packages(p_actor) r
$$;
CREATE FUNCTION pg_temp.a506_hidden(p_actor INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT coalesce(string_agg(h ->> 'title', '|' ORDER BY ord), '<none>')
  FROM jsonb_array_elements(pg_temp.a506_packages(p_actor) #> '{ok,hidden}') WITH ORDINALITY AS e(h, ord)
$$;
CREATE FUNCTION pg_temp.a506_pack(p_actor INTEGER, p_title TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT p FROM jsonb_array_elements(pg_temp.a506_packages(p_actor) #> '{ok,packages}') p WHERE p ->> 'title' = p_title
$$;
CREATE FUNCTION pg_temp.a506_hidden_id(p_actor INTEGER, p_title TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT h ->> 'id' FROM jsonb_array_elements(pg_temp.a506_packages(p_actor) #> '{ok,hidden}') h WHERE h ->> 'title' = p_title
$$;
-- «Вернуть» и «Вернуть общий» называют версию, которую человек видел.
CREATE FUNCTION pg_temp.a506_restore(p_id TEXT, p_version INTEGER) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('op', 'restore', 'id', p_id, 'expectedVersion', p_version)
$$;
CREATE FUNCTION pg_temp.a506_back(p_actor INTEGER, p_title TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_restore(h ->> 'id', (h ->> 'version')::INTEGER)
  FROM jsonb_array_elements(pg_temp.a506_packages(p_actor) #> '{ok,hidden}') h WHERE h ->> 'title' = p_title
$$;
-- The id of a file of a package by its name.
CREATE FUNCTION pg_temp.a506_file_id(p_actor INTEGER, p_title TEXT, p_name TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT f ->> 'id' FROM jsonb_array_elements(pg_temp.a506_pack(p_actor, p_title) -> 'files') f WHERE f ->> 'name' = p_name
$$;
CREATE FUNCTION pg_temp.a506_files_of(p_actor INTEGER, p_title TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT coalesce(string_agg((f ->> 'name') || ':' || (f ->> 'byteSize') || ':' || (f ->> 'sendable') || ':'
    || CASE WHEN f ->> 'link' IS NULL THEN '-' ELSE 'link' END, ',' ORDER BY ord), '')
  FROM jsonb_array_elements(pg_temp.a506_pack(p_actor, p_title) -> 'files') WITH ORDINALITY AS e(f, ord)
$$;
CREATE FUNCTION pg_temp.a506_token(p_attachment TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT link_token FROM platform_private.quick_reply_attachments WHERE id = p_attachment::UUID
$$;
CREATE FUNCTION pg_temp.a506_blob(p_n INTEGER, p_name TEXT, p_mime TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object('blobId', pg_temp.a506_id(p_n), 'name', p_name, 'mime', p_mime)
$$;
CREATE FUNCTION pg_temp.a506_keep(p_id TEXT) RETURNS JSONB LANGUAGE SQL AS $$ SELECT jsonb_build_object('id', p_id) $$;
CREATE FUNCTION pg_temp.a506_command(p_title TEXT, p_body TEXT, p_files JSONB, p_id TEXT DEFAULT NULL, p_version INTEGER DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object('title', p_title, 'body', p_body, 'files', p_files)
    || CASE WHEN p_id IS NULL THEN '{}'::JSONB ELSE jsonb_build_object('id', p_id, 'expectedVersion', p_version) END
$$;
-- The server call for member p_member (the app server holds the service key).
CREATE FUNCTION pg_temp.a506_save(p_member INTEGER, p_request INTEGER, p_command JSONB, p_caller INTEGER DEFAULT -1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(p_caller, format('SELECT platform.quick_reply_package_save_v1(%L, %L, %L, %L)',
    pg_temp.a506_id(1), pg_temp.a506_id(300 + p_member), pg_temp.a506_id(p_request), p_command))
$$;
CREATE FUNCTION pg_temp.a506_cmd(p_actor INTEGER, p_request INTEGER, p_command JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(p_actor, format('SELECT platform.quick_reply_package_command_v1(%L, %L, %L)',
    pg_temp.a506_id(1), pg_temp.a506_id(p_request), p_command))
$$;
CREATE FUNCTION pg_temp.a506_old(p_actor INTEGER, p_function TEXT, p_request INTEGER, p_command JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(p_actor, format('SELECT platform.%I(%L, %L, %L)', p_function, pg_temp.a506_id(1), pg_temp.a506_id(p_request), p_command))
$$;
CREATE FUNCTION pg_temp.a506_titles(p_actor INTEGER, p_function TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT CASE WHEN r ? 'error' THEN r ->> 'error' ELSE coalesce((SELECT string_agg(t ->> 'title', '|' ORDER BY ord)
    FROM jsonb_array_elements(r -> 'ok') WITH ORDINALITY AS e(t, ord)), '<none>') END
  FROM pg_temp.a506_call(p_actor, format('SELECT platform.%I(%L)', p_function, pg_temp.a506_id(1))) r
$$;
CREATE FUNCTION pg_temp.a506_open(p_actor INTEGER, p_id TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(p_actor, format('SELECT platform.quick_replies_file_v1(%L, %L)', pg_temp.a506_id(1), p_id))
$$;
CREATE FUNCTION pg_temp.a506_prepare(p_actor INTEGER, p_id TEXT, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(p_actor, format('SELECT platform.quick_reply_file_send_prepare_v1(%L, %L, %L, %L)',
    pg_temp.a506_id(1), current_setting('a506.conv'), p_id, pg_temp.a506_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a506_sent(p_actor INTEGER, p_id TEXT, p_request INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT coalesce(r ->> 'error', r #>> '{ok,finalText}') FROM pg_temp.a506_prepare(p_actor, p_id, p_request) r
$$;
-- The same manual request a text send makes (424 suite), with the request id of the click.
CREATE FUNCTION pg_temp.a506_manual(p_actor INTEGER, p_request INTEGER, p_text TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  v_conv UUID := current_setting('a506.conv')::UUID;
  v_source UUID := platform_private.ai_latest_inbound(pg_temp.a506_id(1), current_setting('a506.conv')::UUID);
  v_req UUID := pg_temp.a506_id(p_request);
BEGIN
  RETURN pg_temp.a506_call(p_actor, format(
    $q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL, %L, 'staff_chat_reply', %L, %L)$q$,
    pg_temp.a506_id(1), v_conv, v_source, p_text,
    encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.a506_id(1)::TEXT, v_conv::TEXT,
      v_source::TEXT, 'staff-authored', v_req::TEXT])::TEXT, 'UTF8')), 'hex'), v_req));
END
$$;
CREATE FUNCTION pg_temp.a506_claim(p_work TEXT, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 60, ''a506-worker'', %L)',
    pg_temp.a506_id(1), p_work, pg_temp.a506_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a506_send_file(p_authorization TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(-1, format('SELECT platform.quick_reply_file_send_v1(%L, %L)', pg_temp.a506_id(1), p_authorization))
$$;
-- The app server names the SHA-256 of the code, so that the code itself never reaches the database.
CREATE FUNCTION pg_temp.a506_sha(p_code TEXT) RETURNS TEXT LANGUAGE SQL AS $$ SELECT encode(sha256(convert_to(p_code, 'UTF8')), 'hex') $$;
CREATE FUNCTION pg_temp.a506_link(p_token TEXT, p_caller INTEGER DEFAULT -1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(p_caller, format('SELECT platform.quick_reply_link_target_v1(%L)', pg_temp.a506_sha(p_token)))
$$;
CREATE FUNCTION pg_temp.a506_link_by_hash(p_hash TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a506_call(-1, format('SELECT platform.quick_reply_link_target_v1(p_code_sha256 => %L)', p_hash))
$$;

-- ---------------------------------------------------------------------------
-- (a) the existing folder reads as packages; who may read and edit
-- ---------------------------------------------------------------------------
SAVEPOINT a506_reading;
SET LOCAL transaction_read_only = on;
SELECT pg_temp.a506_assert(pg_temp.a506_list(u) = 'Адрес:shared|Малайзия Пример.pdf:shared|Цены:shared', 'everyone reads the folder: ' || u || ' ' || pg_temp.a506_list(u))
  FROM unnest(ARRAY[1, 2, 3, 4, 5]) AS u;
SELECT pg_temp.a506_assert((pg_temp.a506_packages(u) #>> '{ok,canEdit}')::BOOLEAN = edit AND (pg_temp.a506_packages(u) #>> '{ok,canEditShared}')::BOOLEAN = shared,
    'edit rights of ' || u)
  FROM (VALUES (1, TRUE, TRUE), (2, TRUE, FALSE), (3, TRUE, FALSE), (4, FALSE, FALSE), (5, FALSE, FALSE)) AS v(u, edit, shared);
SELECT pg_temp.a506_assert(pg_temp.a506_list(u) = '42501', 'refused: ' || u) FROM unnest(ARRAY[6, 7, 8, 0, -1]) AS u;
SELECT pg_temp.a506_assert(pg_temp.a506_pack(1, 'Малайзия Пример.pdf') = jsonb_build_object('id', pg_temp.a506_id(403), 'source', 'shared',
    'title', 'Малайзия Пример.pdf', 'body', '', 'version', 1, 'files', jsonb_build_array(jsonb_build_object('id', pg_temp.a506_id(403),
      'name', 'Малайзия Пример.pdf', 'mime', 'application/pdf', 'byteSize', 1000, 'sendable', TRUE, 'link', NULL))),
  'the old PDF is a package with one file: ' || pg_temp.a506_pack(1, 'Малайзия Пример.pdf')::TEXT);
SELECT pg_temp.a506_assert(pg_temp.a506_open(2, pg_temp.a506_id(403)::TEXT) #>> '{ok,blob,id}' = pg_temp.a506_id(901)::TEXT
  AND NOT (pg_temp.a506_open(2, pg_temp.a506_id(403)::TEXT) -> 'ok') ? 'name', 'the old PDF still opens in the old shape');
SELECT pg_temp.a506_assert(pg_temp.a506_call(2, format('SELECT platform.quick_replies_own_v1(%L)', pg_temp.a506_id(1))) #>> '{ok,started}' = 'false',
  'nothing changed yet');
ROLLBACK TO SAVEPOINT a506_reading;
SELECT pg_temp.a506_assert(NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_own_sets WHERE organization_id = pg_temp.a506_id(1))
  AND NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_attachments WHERE organization_id = pg_temp.a506_id(1)), 'reading wrote nothing');

-- ---------------------------------------------------------------------------
-- (b) the admin saves shared packages
-- ---------------------------------------------------------------------------
SELECT pg_temp.a506_command('Студенты в Китае', 'Выдуманный текст о вузе.', jsonb_build_array(
  pg_temp.a506_blob(902, 'Фото.jpg', 'image/jpeg'), pg_temp.a506_blob(903, 'Ролик.mp4', 'video/mp4'))) AS a506_new_s \gset
SELECT pg_temp.a506_save(1, 1001, :'a506_new_s'::JSONB) AS a506_s \gset
SELECT pg_temp.a506_assert(:'a506_s'::JSONB #>> '{ok,version}' = '1', 'shared package created: ' || :'a506_s');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1001, :'a506_new_s'::JSONB) = :'a506_s'::JSONB
  AND (SELECT count(*) = 1 FROM platform_private.kb_nodes WHERE title = 'Студенты в Китае'), 'a replay answers the same and adds nothing');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1001, pg_temp.a506_command('Другое', 'текст', '[]')) ->> 'error' = 'PT409', 'a request id is for one command');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1002, pg_temp.a506_command('Презентация', E'  \n ', jsonb_build_array(
  pg_temp.a506_blob(920, 'Презентация.pdf', 'application/pdf')))) ? 'ok', 'a presentation is a name and a PDF');
SELECT pg_temp.a506_assert((SELECT body = '' AND kind = 'page' FROM platform_private.kb_nodes WHERE title = 'Презентация'), 'a blank text is stored empty');
SELECT pg_temp.a506_assert(pg_temp.a506_list(u) = 'Адрес:shared|Малайзия Пример.pdf:shared|Презентация:shared|Студенты в Китае:shared|Цены:shared',
  'all see the new ones: ' || u) FROM unnest(ARRAY[1, 2, 4, 5]) AS u;
SELECT pg_temp.a506_assert(pg_temp.a506_files_of(u, 'Студенты в Китае') = 'Фото.jpg:2000000:true:-,Ролик.mp4:15000000:true:link',
  'a link only for a file over the attachment cap: ' || u || ' ' || pg_temp.a506_files_of(u, 'Студенты в Китае')) FROM unnest(ARRAY[1, 2, 4]) AS u;
SELECT pg_temp.a506_assert(pg_temp.a506_files_of(5, 'Студенты в Китае') = 'Фото.jpg:2000000:true:-,Ролик.mp4:15000000:true:-',
  'no link for a reader who neither sends nor edits');
SELECT pg_temp.a506_assert(pg_temp.a506_pack(4, 'Студенты в Китае') #>> '{files,1,link}' ~ '^[0-9a-f]{32}$', 'the link is the attachment code');
-- Old readers: texts in «/», the presentation among the files, not in the old editor.
SELECT pg_temp.a506_assert(pg_temp.a506_titles(2, 'inbox_quick_replies_v1') = 'Адрес|Студенты в Китае|Цены'
  AND pg_temp.a506_titles(4, 'case_chat_quick_replies_v1') = 'Адрес|Студенты в Китае|Цены', 'texts only in «/»');
SELECT pg_temp.a506_assert(pg_temp.a506_titles(2, 'quick_reply_files_v1') = 'Малайзия Пример.pdf|Презентация',
  'the presentation stays sendable from the old menu: ' || pg_temp.a506_titles(2, 'quick_reply_files_v1'));
SELECT pg_temp.a506_assert(pg_temp.a506_titles(1, 'quick_replies_manage_v1') = 'Адрес|Малайзия Пример.pdf|Студенты в Китае|Цены',
  'the old editor does not get a package without text: ' || pg_temp.a506_titles(1, 'quick_replies_manage_v1'));
-- Packages go up to 200, and so do the texts in «/».
SAVEPOINT a506_many_texts;
SELECT count(pg_temp.a506_node(950 + n, :'a506_folder', 'page', 'Ответ ' || lpad(n::TEXT, 3, '0'), 'Выдуманный ответ.')) AS a506_added
  FROM generate_series(1, 150) AS n \gset
SELECT pg_temp.a506_assert((SELECT count(*) = 150 FROM jsonb_array_elements(pg_temp.a506_call(v.u,
    format('SELECT platform.%I(%L)', v.f, pg_temp.a506_id(1))) -> 'ok') AS t WHERE t ->> 'title' LIKE 'Ответ %'),
    'every text reaches «/»: ' || v.f)
  FROM (VALUES (4, 'case_chat_quick_replies_v1'), (2, 'inbox_quick_replies_v1')) AS v(u, f);
ROLLBACK TO SAVEPOINT a506_many_texts;

-- Who may not save.
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1100, pg_temp.a506_command('Т', 'б', '[]'), 2) ->> 'error' = '42501', 'no session calls the server function');
SELECT pg_temp.a506_assert(pg_temp.a506_save(u, 1101, pg_temp.a506_command('Т', 'б', '[]')) ->> 'error' = '42501', 'no right to save: ' || u)
  FROM unnest(ARRAY[4, 5, 6, 7, 8]) AS u;

SAVEPOINT a506_validation;
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1200 + ord::INTEGER, c::JSONB) ->> 'error' = e,
    'refused ' || e || ': ' || c || ' got ' || pg_temp.a506_save(1, 1200 + ord::INTEGER, c::JSONB)::TEXT)
  FROM (SELECT x.*, row_number() OVER () AS ord FROM (VALUES
    ('22023', '{"title":"Т","body":"б","files":[],"membershipId":"x"}'),
    ('22023', '{"body":"б","files":[]}'),
    ('22023', '{"title":"Т","body":"б"}'),
    ('22023', '{"title":" ","body":"б","files":[]}'),
    ('22023', '{"title":"Т\t","body":"б","files":[]}'),
    ('22023', '{"title":"Т","body":"","files":[]}'),
    ('22023', '{"title":"Т","body":"б","files":[],"expectedVersion":1}'),
    ('22023', '{"title":"Т","body":"б","files":[],"id":"50600000-0000-4000-8000-000000000401"}'),
    ('22023', '{"title":"Т","body":"б","files":["x"]}'),
    ('22023', '{"title":"Т","body":"б","files":[{"id":"50600000-0000-4000-8000-000000000403","name":"a.pdf"}]}'),
    ('22023', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000902","name":"a.jpg"}]}'),
    ('22023', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000902","name":"a.gif","mime":"image/gif"}]}'),
    ('22023', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000902","name":"a.png","mime":"image/jpeg"}]}'),
    ('22023', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000902","name":"../a.jpg","mime":"image/jpeg"}]}'),
    ('22023', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000902","name":"a\u0001.jpg","mime":"image/jpeg"}]}'),
    ('22023', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000902","name":"Фото.jpg","mime":"image/jpeg"},{"blobId":"50600000-0000-4000-8000-000000000902","name":"фото.JPG","mime":"image/jpeg"}]}'),
    ('22023', '{"title":"Т","body":"б","files":[{"id":"50600000-0000-4000-8000-000000000403"}]}'),
    ('PT409', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000907","name":"a.mp4","mime":"video/mp4"}]}'),
    ('PT409', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000908","name":"a.jpg","mime":"image/jpeg"}]}'),
    ('PT409', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000909","name":"a.jpg","mime":"image/jpeg"}]}'),
    ('PT409', '{"title":"Т","body":"б","files":[{"blobId":"50600000-0000-4000-8000-000000000910","name":"a.jpg","mime":"image/jpeg"}]}'),
    ('P0002', '{"title":"Т","body":"б","files":[],"id":"50600000-0000-4000-8000-000000000411","expectedVersion":1}'),
    ('PT409', '{"title":"Т","body":"б","files":[],"id":"50600000-0000-4000-8000-000000000401","expectedVersion":2}')
  ) AS x(e, c)) AS v;
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1300, pg_temp.a506_command('Т', repeat('я', 3001), '[]')) ->> 'error' = '22023', 'the text limit');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1301, pg_temp.a506_command('Много', '', (SELECT jsonb_agg(pg_temp.a506_blob(902, 'f' || n || '.jpg', 'image/jpeg'))
  FROM generate_series(1, 21) AS n))) ->> 'error' = '54000', 'no 21st file');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1302, pg_temp.a506_command('Двадцать', '', (SELECT jsonb_agg(pg_temp.a506_blob(902, 'f' || n || '.jpg', 'image/jpeg'))
  FROM generate_series(1, 20) AS n))) ? 'ok', 'twenty files');
SELECT jsonb_build_array(pg_temp.a506_blob(906, 'a.mp4', 'video/mp4'), pg_temp.a506_blob(911, 'b.mp4', 'video/mp4'),
  pg_temp.a506_blob(912, 'c.mp4', 'video/mp4'), pg_temp.a506_blob(904, 'd.png', 'image/png')) AS a506_full \gset
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1303, pg_temp.a506_command('Ровно', '', :'a506_full'::JSONB)) ? 'ok', 'exactly 100 MB');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1304, pg_temp.a506_command('Чуть больше', '', :'a506_full'::JSONB
  || jsonb_build_array(pg_temp.a506_blob(915, 'e.jpg', 'image/jpeg')))) ->> 'error' = '54000', 'one byte over 100 MB');
-- A new file must be the member's own upload: a clean ready file of a closed knowledge page is nobody's upload.
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
  VALUES (pg_temp.a506_id(930), pg_temp.a506_id(1), 'internal', pg_temp.a506_sha('a506-930'), 5000, pg_temp.a506_id(301), 'ready', 'clean');
SELECT pg_temp.a506_node(412, NULL, 'file', 'Закрытый файл.pdf', '', 930);
SELECT pg_temp.a506_assert(pg_temp.a506_save(u, 1500 + u, pg_temp.a506_command('Чужое', '', jsonb_build_array(
    pg_temp.a506_blob(930, 'Секрет.pdf', 'application/pdf')))) ->> 'error' = '42501', 'a file nobody of them uploaded: ' || u)
  FROM unnest(ARRAY[1, 2, 3]) AS u;
-- Salesperson 2 uploads a new file: salesperson 3 cannot take it until he uploads the same bytes himself.
SELECT pg_temp.a506_upload(2, 931, 4000) AS a506_u931 \gset
UPDATE platform_private.kb_blobs SET state = 'ready', scan_status = 'clean' WHERE id = :'a506_u931'::UUID;
SELECT pg_temp.a506_command('Скан', '', jsonb_build_array(jsonb_build_object('blobId', :'a506_u931', 'name', 'Скан.jpg',
  'mime', 'image/jpeg'))) AS a506_scan \gset
SELECT pg_temp.a506_assert(pg_temp.a506_save(3, 1510, :'a506_scan'::JSONB) ->> 'error' = '42501', 'another member''s upload');
SELECT pg_temp.a506_assert(pg_temp.a506_upload(3, 931, 4000) = :'a506_u931', 'the second upload finds the same blob');
SELECT pg_temp.a506_assert(pg_temp.a506_save(3, 1511, :'a506_scan'::JSONB) ? 'ok', 'after his own upload of the same bytes');
SELECT pg_temp.a506_assert(pg_temp.a506_save(2, 1512, :'a506_scan'::JSONB) ? 'ok', 'and the first uploader as well');
ROLLBACK TO SAVEPOINT a506_validation;

-- The admin edits: the video stays (same id and code) and moves first, the photo goes, a PNG arrives.
SELECT (pg_temp.a506_pack(1, 'Студенты в Китае') ->> 'id') AS a506_s_id,
  pg_temp.a506_file_id(1, 'Студенты в Китае', 'Фото.jpg') AS a506_s_photo,
  pg_temp.a506_file_id(1, 'Студенты в Китае', 'Ролик.mp4') AS a506_s_video \gset
SELECT pg_temp.a506_token(:'a506_s_photo') AS a506_s_photo_token, pg_temp.a506_token(:'a506_s_video') AS a506_s_video_token \gset
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_s_photo_token') #>> '{ok,fileName}' = 'Фото.jpg', 'the photo code opens before the edit');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1400, pg_temp.a506_command('Студенты в Китае', 'Новый текст о вузе.', jsonb_build_array(
    pg_temp.a506_keep(:'a506_s_video'), pg_temp.a506_blob(904, 'План.png', 'image/png')), :'a506_s_id', 1)) #>> '{ok,version}' = '2',
  'the admin edits the shared package');
SELECT pg_temp.a506_assert(pg_temp.a506_files_of(3, 'Студенты в Китае') = 'Ролик.mp4:15000000:true:link,План.png:10000000:true:-'
  AND pg_temp.a506_file_id(3, 'Студенты в Китае', 'Ролик.mp4') = :'a506_s_video' AND pg_temp.a506_token(:'a506_s_video') = :'a506_s_video_token',
  'the kept file keeps its id and code');
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_s_photo_token') = '{"ok": null}'::JSONB, 'a removed file closes its code');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1401, pg_temp.a506_command('Студенты в Китае', 'x', jsonb_build_array(
  pg_temp.a506_keep(pg_temp.a506_file_id(1, 'Презентация', 'Презентация.pdf'))), :'a506_s_id', 2)) ->> 'error' = '22023', 'no file of another package');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 1402, pg_temp.a506_command('Студенты в Китае', 'x', '[]', :'a506_s_id', 1)) ->> 'error' = 'PT409', 'a stale page');

-- ---------------------------------------------------------------------------
-- (c) a salesperson's own version: only the edited package is copied
-- ---------------------------------------------------------------------------
SELECT pg_temp.a506_save(2, 2001, pg_temp.a506_command('Цены', 'Мои цены.', '[]', pg_temp.a506_id(402)::TEXT, 1)) AS a506_c1 \gset
SELECT pg_temp.a506_assert(:'a506_c1'::JSONB #>> '{ok,version}' = '2' AND :'a506_c1'::JSONB #>> '{ok,id}' <> pg_temp.a506_id(402)::TEXT,
  'the edit of a shared package makes a copy: ' || :'a506_c1');
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 2002, pg_temp.a506_command('Новый', 'Новый общий.', jsonb_build_array(
  pg_temp.a506_blob(905, 'Больше.png', 'image/png')))) ? 'ok', 'the admin adds a new shared package');
SELECT pg_temp.a506_assert(pg_temp.a506_list(2) = 'Адрес:shared|Малайзия Пример.pdf:shared|Новый:shared|Презентация:shared|Студенты в Китае:shared|Цены:changed',
  'the new shared package reaches a person with copies: ' || pg_temp.a506_list(2));
SELECT pg_temp.a506_assert(pg_temp.a506_list(u) = 'Адрес:shared|Малайзия Пример.pdf:shared|Новый:shared|Презентация:shared|Студенты в Китае:shared|Цены:shared'
  AND pg_temp.a506_pack(u, 'Цены') ->> 'body' = 'Выдуманные цены.', 'others keep the shared one: ' || u) FROM unnest(ARRAY[1, 3, 4, 5]) AS u;
SELECT pg_temp.a506_assert((SELECT count(*) = 1 FROM platform_private.quick_reply_own_items WHERE membership_id = pg_temp.a506_id(302)), 'one copy only');

SELECT pg_temp.a506_file_id(2, 'Студенты в Китае', 'План.png') AS a506_s_png \gset
SELECT pg_temp.a506_save(2, 2003, pg_temp.a506_command('Студенты в Китае', 'Мой текст о вузе.', jsonb_build_array(
  pg_temp.a506_keep(:'a506_s_png'), pg_temp.a506_blob(902, 'Своё.jpg', 'image/jpeg')), :'a506_s_id', 2)) AS a506_c2 \gset
SELECT pg_temp.a506_assert(:'a506_c2'::JSONB #>> '{ok,version}' = '3', 'a copy with a kept shared file: ' || :'a506_c2');
SELECT pg_temp.a506_assert(pg_temp.a506_files_of(2, 'Студенты в Китае') = 'План.png:10000000:true:-,Своё.jpg:2000000:true:-'
  AND pg_temp.a506_file_id(2, 'Студенты в Китае', 'План.png') <> :'a506_s_png'
  AND pg_temp.a506_token(pg_temp.a506_file_id(2, 'Студенты в Китае', 'План.png')) = pg_temp.a506_token(:'a506_s_png')
  AND pg_temp.a506_token(pg_temp.a506_file_id(2, 'Студенты в Китае', 'Своё.jpg')) NOT IN
    (SELECT pg_temp.a506_token(t) FROM unnest(ARRAY[:'a506_s_png', :'a506_s_video']) AS t),
  'the copy has its own rows: the kept file carries the code of the shared one, the new file has its own');
SELECT pg_temp.a506_assert(pg_temp.a506_files_of(1, 'Студенты в Китае') = 'Ролик.mp4:15000000:true:link,План.png:10000000:true:-'
  AND pg_temp.a506_file_id(1, 'Студенты в Китае', 'План.png') = :'a506_s_png', 'the shared one is untouched');
SELECT pg_temp.a506_save(2, 2004, pg_temp.a506_command('Мой', '', jsonb_build_array(pg_temp.a506_blob(902, 'Мое.jpg', 'image/jpeg')))) AS a506_own \gset
SELECT pg_temp.a506_assert(pg_temp.a506_pack(2, 'Мой') ->> 'source' = 'own' AND pg_temp.a506_pack(3, 'Мой') IS NULL AND pg_temp.a506_pack(1, 'Мой') IS NULL,
  'an own package is private');

SELECT pg_temp.a506_assert(pg_temp.a506_save(2, 2010, pg_temp.a506_command('Цены', 'x', '[]', pg_temp.a506_id(402)::TEXT, 1)) ->> 'error' = 'PT409',
  'a page opened before the copy cannot overwrite it');
SELECT pg_temp.a506_assert(pg_temp.a506_save(2, 2011, pg_temp.a506_command('Цены', 'x', '[]', :'a506_c1'::JSONB #>> '{ok,id}', 1)) ->> 'error' = 'PT409', 'stale copy');
SELECT pg_temp.a506_assert(pg_temp.a506_save(u, 2012 + u, pg_temp.a506_command('Подмена', 'x', '[]', :'a506_c1'::JSONB #>> '{ok,id}', 2)) ->> 'error' = 'P0002',
  'nobody edits another''s version: ' || u) FROM unnest(ARRAY[1, 3]) AS u;
SELECT pg_temp.a506_assert(pg_temp.a506_save(3, 2020, pg_temp.a506_command('Кража', 'x', jsonb_build_array(
  pg_temp.a506_keep(pg_temp.a506_file_id(2, 'Мой', 'Мое.jpg'))))) ->> 'error' = '22023', 'nobody takes another''s file');
SELECT pg_temp.a506_assert(pg_temp.a506_open(3, pg_temp.a506_file_id(2, 'Мой', 'Мое.jpg')) ->> 'error' = 'P0002', 'nor opens it');
SELECT pg_temp.a506_assert(pg_temp.a506_open(2, pg_temp.a506_file_id(2, 'Мой', 'Мое.jpg')) #>> '{ok,name}' = 'Мое.jpg'
  AND pg_temp.a506_open(2, pg_temp.a506_file_id(2, 'Мой', 'Мое.jpg')) #>> '{ok,mime}' = 'image/jpeg'
  AND pg_temp.a506_open(1, :'a506_s_png') #>> '{ok,blob,id}' = pg_temp.a506_id(904)::TEXT, 'a package file opens with its name and type');
SELECT pg_temp.a506_assert(pg_temp.a506_open(4, :'a506_s_png') ->> 'error' = '42501', 'the curator does not open files');

-- ---------------------------------------------------------------------------
-- (d) what goes to WhatsApp as an attachment
-- ---------------------------------------------------------------------------
SELECT pg_temp.a506_file_id(2, 'Студенты в Китае', 'Своё.jpg') AS a506_c2_jpg, pg_temp.a506_file_id(2, 'Студенты в Китае', 'План.png') AS a506_c2_png \gset
SELECT pg_temp.a506_assert(pg_temp.a506_sent(3, :'a506_s_png', 3001) = '📎 Студенты в Китае · План.png',
  'ten megabytes go as an attachment, under the name of the package: ' || pg_temp.a506_sent(3, :'a506_s_png', 3001));
SELECT pg_temp.a506_assert(pg_temp.a506_sent(2, :'a506_c2_png', 3002) = '📎 Студенты в Китае · План.png', 'and from an own copy');
SELECT pg_temp.a506_assert(pg_temp.a506_sent(4, pg_temp.a506_file_id(4, 'Презентация', 'Презентация.pdf'), 3003) = '📎 Презентация.pdf',
  'the curator sends; a name that starts with the package name says it once');
SELECT pg_temp.a506_assert(pg_temp.a506_sent(3, pg_temp.a506_id(403)::TEXT, 3004) = '📎 Малайзия Пример.pdf', 'the old PDF keeps its name');
SELECT pg_temp.a506_assert(pg_temp.a506_sent(3, i, 3005 + ord::INTEGER) = 'P0002', 'not sendable: ' || why)
  FROM (VALUES (:'a506_s_video', 'over the cap', 1), (pg_temp.a506_file_id(3, 'Новый', 'Больше.png'), 'one byte over the cap', 2),
    (:'a506_c2_jpg', 'another person''s copy', 3)) AS v(i, why, ord);
SELECT pg_temp.a506_assert(pg_temp.a506_sent(2, :'a506_s_png', 3020) = 'P0002', 'a person with a copy does not send the shared file');
SELECT pg_temp.a506_assert(pg_temp.a506_sent(6, :'a506_s_png', 3021) = '42501', 'no right to send');

SELECT pg_temp.a506_assert(pg_temp.a506_sent(2, :'a506_c2_jpg', 3100) = '📎 Студенты в Китае · Своё.jpg', 'prepared');
SELECT pg_temp.a506_manual(2, 3100, '📎 Студенты в Китае · Своё.jpg') AS a506_m \gset
SELECT pg_temp.a506_claim(:'a506_m'::JSONB #>> '{ok,work_item_id}', 3101) AS a506_claimed \gset
SELECT (:'a506_claimed'::JSONB ->> 'manual_send_authorization_id') AS a506_auth \gset
SELECT pg_temp.a506_send_file(:'a506_auth') AS a506_send \gset
SELECT pg_temp.a506_assert(:'a506_send'::JSONB #>> '{ok,fileName}' = 'Своё.jpg' AND :'a506_send'::JSONB #>> '{ok,mime}' = 'image/jpeg'
  AND :'a506_send'::JSONB #>> '{ok,blob,id}' = pg_temp.a506_id(902)::TEXT, 'the server gets the file, its name and type: ' || :'a506_send');

-- Equal file names in two packages: the caption names the package, so both can wait in one chat; the same one twice cannot (266).
SAVEPOINT a506_same_names;
SELECT pg_temp.a506_assert(pg_temp.a506_save(1, 3200, pg_temp.a506_command('Общежитие А', '', jsonb_build_array(
    pg_temp.a506_blob(902, 'photo_01.jpg', 'image/jpeg')))) ? 'ok'
  AND pg_temp.a506_save(1, 3201, pg_temp.a506_command('Общежитие Б', '', jsonb_build_array(
    pg_temp.a506_blob(902, 'photo_01.jpg', 'image/jpeg')))) ? 'ok'
  AND pg_temp.a506_save(1, 3202, pg_temp.a506_command('ФОТО', '', jsonb_build_array(
    pg_temp.a506_blob(902, 'фото_2.jpg', 'image/jpeg')))) ? 'ok'
  AND pg_temp.a506_save(1, 3203, pg_temp.a506_command(repeat('Д', 100), '', jsonb_build_array(
    pg_temp.a506_blob(902, 'x.jpg', 'image/jpeg')))) ? 'ok', 'packages with equal and odd names');
SELECT pg_temp.a506_file_id(3, 'Общежитие А', 'photo_01.jpg') AS a506_dorm_a, pg_temp.a506_file_id(3, 'Общежитие Б', 'photo_01.jpg') AS a506_dorm_b \gset
SELECT pg_temp.a506_sent(3, :'a506_dorm_a', 3210) AS a506_cap_a, pg_temp.a506_sent(3, :'a506_dorm_b', 3211) AS a506_cap_b \gset
SELECT pg_temp.a506_assert(:'a506_cap_a' = '📎 Общежитие А · photo_01.jpg' AND :'a506_cap_b' = '📎 Общежитие Б · photo_01.jpg',
  'captions: ' || :'a506_cap_a' || ' / ' || :'a506_cap_b');
SELECT pg_temp.a506_assert(pg_temp.a506_manual(3, 3210, :'a506_cap_a') ? 'ok', 'the first one waits');
SELECT pg_temp.a506_assert(pg_temp.a506_manual(3, 3211, :'a506_cap_b') ? 'ok', 'and the other package''s file goes too');
SELECT pg_temp.a506_assert(pg_temp.a506_sent(3, :'a506_dorm_a', 3212) = :'a506_cap_a'
  AND pg_temp.a506_manual(3, 3212, :'a506_cap_a') ->> 'message' LIKE 'duplicate_of_unresolved%', 'the same file again waits for the first');
SELECT pg_temp.a506_assert(pg_temp.a506_sent(3, pg_temp.a506_file_id(3, 'ФОТО', 'фото_2.jpg'), 3213) = '📎 фото_2.jpg',
  'the package name is compared without case');
SELECT pg_temp.a506_assert(pg_temp.a506_sent(3, pg_temp.a506_file_id(3, repeat('Д', 100), 'x.jpg'), 3214) = '📎 ' || repeat('Д', 80) || ' · x.jpg',
  'at most 80 characters of the package name');
ROLLBACK TO SAVEPOINT a506_same_names;

-- ---------------------------------------------------------------------------
-- (c) «Убрать» and «Вернуть общий»
-- ---------------------------------------------------------------------------
SELECT pg_temp.a506_cmd(2, 4001, jsonb_build_object('op', 'remove', 'id', pg_temp.a506_id(401), 'expectedVersion', 1)) AS a506_h1 \gset
SELECT pg_temp.a506_assert(:'a506_h1'::JSONB #>> '{ok,version}' = '2', 'a shared package is hidden: ' || :'a506_h1');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4001, jsonb_build_object('op', 'remove', 'id', pg_temp.a506_id(401), 'expectedVersion', 1))
  = :'a506_h1'::JSONB, 'a replay answers the same');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4002, jsonb_build_object('op', 'remove', 'id', :'a506_c1'::JSONB #>> '{ok,id}', 'expectedVersion', 2)) ? 'ok',
  'a changed package is removed');
SELECT pg_temp.a506_assert(pg_temp.a506_list(2) = 'Малайзия Пример.pdf:shared|Мой:own|Новый:shared|Презентация:shared|Студенты в Китае:changed'
  AND pg_temp.a506_hidden(2) = 'Адрес|Цены' AND pg_temp.a506_hidden(3) = '<none>' AND pg_temp.a506_list(3) LIKE 'Адрес:shared|%|Цены:shared'
  AND pg_temp.a506_titles(2, 'inbox_quick_replies_v1') = 'Новый|Студенты в Китае', 'hidden for that person only: ' || pg_temp.a506_list(2));
SELECT pg_temp.a506_assert(pg_temp.a506_hidden_id(2, 'Адрес') = :'a506_h1'::JSONB #>> '{ok,id}', 'hidden names the own row');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4003, jsonb_build_object('op', 'remove', 'id', pg_temp.a506_id(401), 'expectedVersion', 1)) ->> 'error' = 'PT409',
  'already removed');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(3, 4004, pg_temp.a506_back(2, 'Адрес')) ->> 'error' = 'P0002',
  'nobody restores another''s row');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(1, 4005, pg_temp.a506_back(2, 'Адрес')) ->> 'error' = '42501',
  'the admin has nothing to restore');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(u, 4006, jsonb_build_object('op', 'remove', 'id', pg_temp.a506_id(402), 'expectedVersion', 1)) ->> 'error' = '42501',
  'no right to remove: ' || u) FROM unnest(ARRAY[4, 5, 6, 7, 8, 0, -1]) AS u;
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4100 + ord::INTEGER, c::JSONB) ->> 'error' = '22023', 'refused: ' || c)
  FROM (VALUES ('{"op":"remove","id":"50600000-0000-4000-8000-000000000402"}', 1),
    ('{"op":"restore","id":"50600000-0000-4000-8000-000000000402","expectedVersion":1,"title":"x"}', 2),
    ('{"op":"move","id":"50600000-0000-4000-8000-000000000402"}', 3), ('{"op":"restore"}', 4),
    ('{"id":"50600000-0000-4000-8000-000000000402"}', 5), ('{"op":"restore","id":"50600000-0000-4000-8000-000000000402"}', 6),
    ('{"op":"restore","id":"50600000-0000-4000-8000-000000000402","expectedVersion":"1"}', 7)) AS v(c, ord);

SELECT pg_temp.a506_hidden_id(2, 'Адрес') AS a506_h1_id \gset
SELECT pg_temp.a506_cmd(2, 4200, pg_temp.a506_restore(:'a506_h1_id', 2)) AS a506_r1 \gset
SELECT pg_temp.a506_assert(:'a506_r1'::JSONB #>> '{ok,id}' = pg_temp.a506_id(401)::TEXT AND pg_temp.a506_cmd(2, 4200,
  pg_temp.a506_restore(:'a506_h1_id', 2)) = :'a506_r1'::JSONB, 'restored, and a replay answers the same');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4201, pg_temp.a506_restore(:'a506_h1_id', 2)) ->> 'error' = 'P0002', 'nothing left to restore');

SELECT pg_temp.a506_token(:'a506_c2_png') AS a506_c2_token, pg_temp.a506_token(:'a506_c2_jpg') AS a506_c2_new_token \gset
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_c2_token') #>> '{ok,blobId}' = pg_temp.a506_id(904)::TEXT
  AND pg_temp.a506_link(:'a506_c2_new_token') #>> '{ok,blobId}' = pg_temp.a506_id(902)::TEXT, 'the copy has live codes');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4202, pg_temp.a506_restore(pg_temp.a506_pack(2, 'Студенты в Китае') ->> 'id',
    (pg_temp.a506_pack(2, 'Студенты в Китае') ->> 'version')::INTEGER)) ? 'ok',
  '«Вернуть общий» on a changed package');
SELECT pg_temp.a506_assert(pg_temp.a506_pack(2, 'Студенты в Китае') ->> 'source' = 'shared'
  AND NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_attachments WHERE id = :'a506_c2_png'::UUID), 'the copy and its files are gone');
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_c2_token') #>> '{ok,fileName}' = 'План.png', 'a link sent from the copy still opens');
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_c2_new_token') = '{"ok": null}'::JSONB, 'a file only the copy had closes with it');

SELECT pg_temp.a506_file_id(2, 'Мой', 'Мое.jpg') AS a506_own_file \gset
SELECT pg_temp.a506_token(:'a506_own_file') AS a506_own_token \gset
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4203, pg_temp.a506_restore(:'a506_own'::JSONB #>> '{ok,id}', 1)) ->> 'error' = 'P0002',
  'an own package has no shared one to restore');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4204, jsonb_build_object('op', 'remove', 'id', :'a506_own'::JSONB #>> '{ok,id}', 'expectedVersion', 1)) ? 'ok'
  AND pg_temp.a506_pack(2, 'Мой') IS NULL AND pg_temp.a506_hidden(2) = 'Цены' AND pg_temp.a506_link(:'a506_own_token') = '{"ok": null}'::JSONB,
  'a removed own package closes its codes and is not offered back');
-- «Вернуть» of a removed changed package brings the person's version back; «Вернуть общий» then deletes it.
SELECT pg_temp.a506_back(2, 'Цены') AS a506_back_prices \gset
SELECT pg_temp.a506_cmd(2, 4205, :'a506_back_prices'::JSONB) AS a506_r2 \gset
SELECT pg_temp.a506_assert(:'a506_r2'::JSONB #>> '{ok,id}' = :'a506_c1'::JSONB #>> '{ok,id}' AND :'a506_r2'::JSONB #>> '{ok,version}' = '4'
  AND pg_temp.a506_pack(2, 'Цены') ->> 'source' = 'changed' AND pg_temp.a506_pack(2, 'Цены') ->> 'body' = 'Мои цены.'
  AND pg_temp.a506_hidden(2) = '<none>', 'the changed one returns as it was: ' || :'a506_r2');
-- The same «Вернуть» from a second tab: it must not turn into «Вернуть общий».
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4207, :'a506_back_prices'::JSONB) ->> 'error' = 'PT409'
  AND pg_temp.a506_pack(2, 'Цены') ->> 'body' = 'Мои цены.', 'a second «Вернуть» from a stale list keeps the copy');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4206, pg_temp.a506_restore(:'a506_c1'::JSONB #>> '{ok,id}', 4)) ? 'ok'
  AND pg_temp.a506_list(2) = 'Адрес:shared|Малайзия Пример.pdf:shared|Новый:shared|Презентация:shared|Студенты в Китае:shared|Цены:shared'
  AND pg_temp.a506_pack(2, 'Цены') ->> 'body' = 'Выдуманные цены.', 'all shared again: ' || pg_temp.a506_list(2));

-- A changed package with files: removed and brought back with its title, text, files and codes.
SAVEPOINT a506_bring_back;
SELECT pg_temp.a506_save(2, 4300, pg_temp.a506_command('Мои студенты', 'Свой рассказ.', jsonb_build_array(
  pg_temp.a506_keep(pg_temp.a506_file_id(2, 'Студенты в Китае', 'Ролик.mp4')), pg_temp.a506_blob(902, 'Моё.jpg', 'image/jpeg')),
  :'a506_s_id', 2)) AS a506_bb \gset
SELECT pg_temp.a506_files_of(2, 'Мои студенты') AS a506_bb_files,
  pg_temp.a506_token(pg_temp.a506_file_id(2, 'Мои студенты', 'Моё.jpg')) AS a506_bb_token \gset
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4301, jsonb_build_object('op', 'remove', 'id', :'a506_bb'::JSONB #>> '{ok,id}',
    'expectedVersion', (:'a506_bb'::JSONB #>> '{ok,version}')::INTEGER)) ? 'ok'
  AND pg_temp.a506_hidden(2) = 'Мои студенты' AND pg_temp.a506_pack(2, 'Студенты в Китае') IS NULL
  AND pg_temp.a506_link(:'a506_bb_token') = '{"ok": null}'::JSONB,
  'a removed changed copy is listed by its own name: ' || pg_temp.a506_hidden(2));
SELECT pg_temp.a506_cmd(2, 4302, pg_temp.a506_back(2, 'Мои студенты')) AS a506_bbr \gset
SELECT pg_temp.a506_assert(:'a506_bbr'::JSONB #>> '{ok,id}' = :'a506_bb'::JSONB #>> '{ok,id}'
  AND (:'a506_bbr'::JSONB #>> '{ok,version}')::INTEGER = (:'a506_bb'::JSONB #>> '{ok,version}')::INTEGER + 2
  AND pg_temp.a506_pack(2, 'Мои студенты') ->> 'source' = 'changed' AND pg_temp.a506_pack(2, 'Мои студенты') ->> 'body' = 'Свой рассказ.'
  AND pg_temp.a506_files_of(2, 'Мои студенты') = :'a506_bb_files'
  AND pg_temp.a506_link(:'a506_bb_token') #>> '{ok,fileName}' = 'Моё.jpg', 'with its text, files and codes: ' || :'a506_bbr');
ROLLBACK TO SAVEPOINT a506_bring_back;

-- A hidden untouched package has no version of its own: after the admin's edit «Вернуть» shows the new shared one.
SAVEPOINT a506_hide_then_edit;
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4310, jsonb_build_object('op', 'remove', 'id', pg_temp.a506_id(401), 'expectedVersion', 1)) ? 'ok'
  AND pg_temp.a506_save(1, 4311, pg_temp.a506_command('Адрес офиса', 'Новый адрес.', '[]', pg_temp.a506_id(401)::TEXT, 1)) ? 'ok'
  AND pg_temp.a506_hidden(2) = 'Адрес офиса', 'a hidden untouched one is listed by the shared name: ' || pg_temp.a506_hidden(2));
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 4312, pg_temp.a506_back(2, 'Адрес офиса')) ? 'ok'
  AND pg_temp.a506_pack(2, 'Адрес офиса') ->> 'source' = 'shared' AND pg_temp.a506_pack(2, 'Адрес офиса') ->> 'body' = 'Новый адрес.',
  'the new shared one returns');
ROLLBACK TO SAVEPOINT a506_hide_then_edit;

-- The old own command «archive»: an untouched shared answer becomes a hidden marker, a changed one is kept.
SAVEPOINT a506_old_archive;
SELECT pg_temp.a506_assert(pg_temp.a506_old(2, 'quick_replies_own_command_v1', 4320, jsonb_build_object('op', 'archive',
    'id', pg_temp.a506_id(402), 'expectedVersion', 1)) ? 'ok'
  AND pg_temp.a506_save(1, 4321, pg_temp.a506_command('Цены', 'Новые цены.', '[]', pg_temp.a506_id(402)::TEXT, 1)) ? 'ok'
  AND pg_temp.a506_cmd(2, 4322, pg_temp.a506_back(2, 'Цены')) ? 'ok'
  AND pg_temp.a506_pack(2, 'Цены') ->> 'source' = 'shared' AND pg_temp.a506_pack(2, 'Цены') ->> 'body' = 'Новые цены.',
  'archived untouched: the new shared one returns: ' || pg_temp.a506_list(2));
SELECT pg_temp.a506_old(2, 'quick_replies_own_command_v1', 4323, jsonb_build_object('op', 'update', 'id', pg_temp.a506_id(401),
  'expectedVersion', 1, 'title', 'Адрес', 'body', 'Мой адрес.')) AS a506_oa \gset
SELECT pg_temp.a506_assert(pg_temp.a506_old(2, 'quick_replies_own_command_v1', 4324, jsonb_build_object('op', 'archive',
    'id', :'a506_oa'::JSONB #>> '{ok,id}', 'expectedVersion', 2)) ? 'ok'
  AND pg_temp.a506_cmd(2, 4325, pg_temp.a506_back(2, 'Адрес')) ? 'ok'
  AND pg_temp.a506_pack(2, 'Адрес') ->> 'source' = 'changed' AND pg_temp.a506_pack(2, 'Адрес') ->> 'body' = 'Мой адрес.',
  'archived changed: the person''s version returns: ' || :'a506_oa');
ROLLBACK TO SAVEPOINT a506_old_archive;

-- ---------------------------------------------------------------------------
-- (f) the old PDF becomes a package, and the copies follow it
-- ---------------------------------------------------------------------------
SAVEPOINT a506_pdf_copy;
SELECT pg_temp.a506_save(2, 5000, pg_temp.a506_command('Малайзия для клиента', 'Мой текст.', jsonb_build_array(
  pg_temp.a506_keep(pg_temp.a506_id(403)::TEXT)), pg_temp.a506_id(403)::TEXT, 1)) AS a506_pc \gset
SELECT pg_temp.a506_assert(:'a506_pc'::JSONB #>> '{ok,version}' = '2' AND pg_temp.a506_pack(2, 'Малайзия для клиента') ->> 'source' = 'changed'
  AND pg_temp.a506_files_of(2, 'Малайзия для клиента') = 'Малайзия Пример.pdf:1000:true:-' AND pg_temp.a506_pack(2, 'Малайзия Пример.pdf') IS NULL
  AND pg_temp.a506_pack(3, 'Малайзия Пример.pdf') ->> 'source' = 'shared', 'a copy of the old PDF keeps its file: ' || :'a506_pc');
ROLLBACK TO SAVEPOINT a506_pdf_copy;
SELECT pg_temp.a506_old(3, 'quick_replies_own_command_v1', 5001, jsonb_build_object('op', 'update', 'id', pg_temp.a506_id(403),
  'expectedVersion', 1, 'title', 'Мой PDF.pdf')) AS a506_l3 \gset
SELECT pg_temp.a506_assert(:'a506_l3'::JSONB #>> '{ok,version}' = '2'
  AND (SELECT count(*) = 1 FROM platform_private.quick_reply_own_items WHERE membership_id = pg_temp.a506_id(303))
  AND pg_temp.a506_list(3) = 'Адрес:shared|Мой PDF.pdf:changed|Новый:shared|Презентация:shared|Студенты в Китае:shared|Цены:shared',
  'the old command copies only the targeted one: ' || pg_temp.a506_list(3));
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 5002, jsonb_build_object('op', 'remove', 'id', pg_temp.a506_id(403), 'expectedVersion', 1)) ? 'ok', 'hidden');
SELECT pg_temp.a506_save(1, 5003, pg_temp.a506_command('Малайзия', 'Текст о Малайзии.', jsonb_build_array(
  pg_temp.a506_keep(pg_temp.a506_id(403)::TEXT), pg_temp.a506_blob(902, 'Фото.jpg', 'image/jpeg')), pg_temp.a506_id(403)::TEXT, 1)) AS a506_conv_pdf \gset
SELECT :'a506_conv_pdf'::JSONB #>> '{ok,id}' AS a506_n403 \gset
SELECT pg_temp.a506_assert(:'a506_n403' <> pg_temp.a506_id(403)::TEXT AND :'a506_conv_pdf'::JSONB #>> '{ok,version}' = '1', 'a new page');
SELECT pg_temp.a506_assert((SELECT archived_at IS NOT NULL AND version = 2 FROM platform_private.kb_nodes WHERE id = pg_temp.a506_id(403))
  AND (SELECT count(*) = 2 AND bool_and(origin_node_id = :'a506_n403'::UUID) FROM platform_private.quick_reply_own_items
    WHERE membership_id IN (pg_temp.a506_id(302), pg_temp.a506_id(303)) AND kind = 'pdf'),
  'the file node is archived and the copies follow the package');
SELECT pg_temp.a506_assert(pg_temp.a506_files_of(4, 'Малайзия') = 'Малайзия Пример.pdf:1000:true:-,Фото.jpg:2000000:true:-',
  'the old file is kept: ' || pg_temp.a506_files_of(4, 'Малайзия'));
SELECT pg_temp.a506_assert(pg_temp.a506_sent(4, pg_temp.a506_file_id(4, 'Малайзия', 'Малайзия Пример.pdf'), 5010) = '📎 Малайзия Пример.pdf'
  AND pg_temp.a506_sent(4, pg_temp.a506_file_id(4, 'Малайзия', 'Фото.jpg'), 5011) = '📎 Малайзия · Фото.jpg', 'captions after the conversion');
SELECT pg_temp.a506_assert(pg_temp.a506_hidden(2) = 'Малайзия' AND pg_temp.a506_pack(2, 'Малайзия') IS NULL
  AND pg_temp.a506_pack(3, 'Малайзия') IS NULL AND pg_temp.a506_pack(3, 'Мой PDF.pdf') ->> 'source' = 'changed', 'copies still override it');
SELECT pg_temp.a506_assert(pg_temp.a506_sent(4, pg_temp.a506_id(403)::TEXT, 5004) = 'P0002', 'the archived node no longer goes out');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(2, 5005, pg_temp.a506_back(2, 'Малайзия')) ? 'ok'
  AND pg_temp.a506_pack(2, 'Малайзия') ->> 'source' = 'shared', 'the hidden one returns as the new package');
SELECT pg_temp.a506_save(3, 5006, pg_temp.a506_command('Мой PDF.pdf', 'Добавил текст.', jsonb_build_array(
  pg_temp.a506_keep(:'a506_l3'::JSONB #>> '{ok,id}')), :'a506_l3'::JSONB #>> '{ok,id}', 2)) AS a506_l3b \gset
SELECT pg_temp.a506_assert(:'a506_l3b'::JSONB #>> '{ok,version}' = '3' AND pg_temp.a506_files_of(3, 'Мой PDF.pdf') = 'Мой PDF.pdf:1000:true:-'
  AND (SELECT kind = 'text' AND blob_id IS NULL FROM platform_private.quick_reply_own_items WHERE id = (:'a506_l3'::JSONB #>> '{ok,id}')::UUID),
  'an old own PDF saved as a package keeps its file: ' || :'a506_l3b' || ' ' || pg_temp.a506_files_of(3, 'Мой PDF.pdf'));

-- ---------------------------------------------------------------------------
-- (g) the old commands and readers
-- ---------------------------------------------------------------------------
SAVEPOINT a506_old_commands;
SELECT pg_temp.a506_assert(pg_temp.a506_old(u, 'quick_replies_command_v1', 6000 + u * 10 + ord::INTEGER, c) ->> 'error' = '42501',
    'sales never changes the common set: ' || u || ' ' || c::TEXT)
  FROM unnest(ARRAY[2, 3]) AS u, unnest(ARRAY[
    jsonb_build_object('op', 'create_text', 'title', 'Т', 'body', 'б'),
    jsonb_build_object('op', 'update', 'id', pg_temp.a506_id(402), 'expectedVersion', 1, 'title', 'Т', 'body', 'б'),
    jsonb_build_object('op', 'archive', 'id', pg_temp.a506_id(402), 'expectedVersion', 1)]) WITH ORDINALITY AS v(c, ord);
SELECT pg_temp.a506_assert(pg_temp.a506_call(-1, format('SELECT platform.quick_replies_file_save_v1(%L, %L, %L, %L)', pg_temp.a506_id(1),
  pg_temp.a506_id(302), pg_temp.a506_id(6100), jsonb_build_object('title', 'x.pdf', 'blobId', pg_temp.a506_id(901)))) ->> 'error' = '42501',
  'nor adds a common PDF');
SELECT pg_temp.a506_assert(pg_temp.a506_call(-1, format('SELECT platform.quick_replies_file_save_v1(%L, %L, %L, %L)', pg_temp.a506_id(1),
  pg_temp.a506_id(301), pg_temp.a506_id(6101), jsonb_build_object('title', 'x.pdf', 'blobId', pg_temp.a506_id(901)))) ? 'ok', 'the admin does');
SELECT pg_temp.a506_assert(pg_temp.a506_old(1, 'quick_replies_command_v1', 6102, jsonb_build_object('op', 'create_text', 'title', 'Т', 'body', 'б')) ? 'ok',
  'and writes common texts');
ROLLBACK TO SAVEPOINT a506_old_commands;

-- The old readers answer in their old shapes (the previous app build and a rollback).
CREATE FUNCTION pg_temp.a506_keys(p_rows JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT string_agg(DISTINCT keys, ';') FROM (SELECT (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(r) AS k) AS keys
    FROM jsonb_array_elements(p_rows) AS r) AS shapes
$$;
SELECT pg_temp.a506_assert(pg_temp.a506_keys(pg_temp.a506_call(2, format('SELECT platform.%I(%L)', f, pg_temp.a506_id(1))) #> path) = keys,
    'the shape of ' || f)
  FROM (VALUES ('inbox_quick_replies_v1', ARRAY['ok'], 'body,id,title'), ('quick_reply_files_v1', ARRAY['ok'], 'id,title'),
    ('quick_replies_manage_v1', ARRAY['ok'], 'body,byteSize,id,kind,sendable,title,version'),
    ('quick_replies_own_v1', ARRAY['ok', 'items'], 'body,byteSize,id,kind,sendable,title,version')) AS v(f, path, keys);
SELECT pg_temp.a506_assert(pg_temp.a506_titles(2, 'quick_replies_manage_v1') NOT LIKE '%Презентация%', 'no blank package in the old editor');
SELECT pg_temp.a506_assert((SELECT count(*) = 0 FROM jsonb_array_elements(pg_temp.a506_call(2, format('SELECT platform.quick_replies_own_v1(%L)',
    pg_temp.a506_id(1))) #> '{ok,items}') t WHERE t ->> 'title' = 'Презентация')
  AND pg_temp.a506_call(2, format('SELECT platform.quick_replies_own_v1(%L)', pg_temp.a506_id(1))) #>> '{ok,started}' = 'true',
  'nor in the old own list');
-- The old own command on a shared package with files copies it with them; a hidden one stays hidden.
SELECT pg_temp.a506_assert(pg_temp.a506_old(3, 'quick_replies_own_command_v1', 6200, jsonb_build_object('op', 'update', 'id', :'a506_s_id',
  'expectedVersion', 2, 'title', 'Студенты в Китае', 'body', 'Мой вариант.')) #>> '{ok,version}' = '3', 'the old command edits the copy');
SELECT pg_temp.a506_assert(pg_temp.a506_pack(3, 'Студенты в Китае') ->> 'source' = 'changed'
  AND pg_temp.a506_files_of(3, 'Студенты в Китае') = 'Ролик.mp4:15000000:true:link,План.png:10000000:true:-', 'with its files');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(3, 6201, jsonb_build_object('op', 'remove', 'id', pg_temp.a506_id(401), 'expectedVersion', 1)) ? 'ok', 'hidden');
SELECT pg_temp.a506_assert(pg_temp.a506_old(3, 'quick_replies_own_command_v1', 6202, jsonb_build_object('op', 'update', 'id', pg_temp.a506_id(401),
  'expectedVersion', 1, 'title', 'Адрес', 'body', 'x')) ->> 'error' = 'P0002', 'a hidden one is not copied again');
SELECT pg_temp.a506_assert((SELECT count(*) = 3 FROM platform_private.quick_reply_own_items WHERE membership_id = pg_temp.a506_id(303)),
  'three own rows: the PDF, the package and the hidden one');

-- ---------------------------------------------------------------------------
-- (e) link codes
-- ---------------------------------------------------------------------------
SELECT pg_temp.a506_link(:'a506_s_video_token') AS a506_target \gset
SELECT pg_temp.a506_assert(:'a506_target'::JSONB #>> '{ok,organizationId}' = pg_temp.a506_id(1)::TEXT
  AND :'a506_target'::JSONB #>> '{ok,blobId}' = pg_temp.a506_id(903)::TEXT AND :'a506_target'::JSONB #>> '{ok,fileName}' = 'Ролик.mp4'
  AND :'a506_target'::JSONB #>> '{ok,mime}' = 'video/mp4' AND :'a506_target'::JSONB #>> '{ok,byteSize}' = '15000000'
  AND :'a506_target'::JSONB #>> '{ok,blob,id}' = pg_temp.a506_id(903)::TEXT AND jsonb_array_length(:'a506_target'::JSONB #> '{ok,blob,parts}') = 1,
  'the server gets what to serve: ' || :'a506_target');
SELECT pg_temp.a506_assert(pg_temp.a506_link(t) = '{"ok": null}'::JSONB, 'an unknown code is nothing: ' || coalesce(t, 'NULL'))
  FROM unnest(ARRAY[repeat('0', 32), 'x', '', NULL, upper(:'a506_s_video_token')]) AS t;
SELECT pg_temp.a506_assert(pg_temp.a506_link_by_hash(pg_temp.a506_sha(:'a506_s_video_token')) = :'a506_target'::JSONB, 'the same by the hash of the code');
SELECT pg_temp.a506_assert(pg_temp.a506_link_by_hash(h) = '{"ok": null}'::JSONB, 'an unknown hash is nothing: ' || coalesce(h, 'NULL'))
  FROM unnest(ARRAY[pg_temp.a506_sha(repeat('0', 32)), :'a506_s_video_token', 'x', '', NULL]) AS h;
SELECT pg_temp.a506_assert(to_regprocedure('platform.quick_reply_link_target_v1(text,text)') IS NULL, 'the code itself is not taken');
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_s_video_token', u) ->> 'error' = '42501', 'only the server resolves codes: ' || u)
  FROM unnest(ARRAY[0, 1, 2]) AS u;
SAVEPOINT a506_blob_state;
UPDATE platform_private.kb_blobs SET scan_status = 'pending' WHERE id = pg_temp.a506_id(903);
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_s_video_token') = '{"ok": null}'::JSONB, 'an unscanned file is not served');
ROLLBACK TO SAVEPOINT a506_blob_state;
-- A personal file's link closes once its owner no longer works here; shared files stay, also those the person's copy holds.
SAVEPOINT a506_leaver;
SELECT pg_temp.a506_assert(pg_temp.a506_save(2, 7500, pg_temp.a506_command('Личный', '', jsonb_build_array(
    pg_temp.a506_blob(902, 'Личное.jpg', 'image/jpeg')))) ? 'ok'
  AND pg_temp.a506_save(2, 7501, pg_temp.a506_command('Студенты в Китае', 'Мой.', jsonb_build_array(
    pg_temp.a506_keep(pg_temp.a506_file_id(2, 'Студенты в Китае', 'Ролик.mp4'))), :'a506_s_id', 2)) ? 'ok', 'a personal file and a copy');
SELECT pg_temp.a506_token(pg_temp.a506_file_id(2, 'Личный', 'Личное.jpg')) AS a506_personal \gset
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_personal') #>> '{ok,fileName}' = 'Личное.jpg', 'a personal file opens');
UPDATE platform.organization_memberships SET status = 'blocked' WHERE id = pg_temp.a506_id(302);
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_personal') = '{"ok": null}'::JSONB, 'blocked: the personal link closes');
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_s_video_token') #>> '{ok,fileName}' = 'Ролик.mp4', 'the shared one stays');
UPDATE platform.organization_memberships SET status = 'active' WHERE id = pg_temp.a506_id(302);
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_personal') #>> '{ok,fileName}' = 'Личное.jpg', 'back with the person');
UPDATE platform.organization_memberships SET status = 'inactive' WHERE id = pg_temp.a506_id(302);
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_personal') = '{"ok": null}'::JSONB, 'removed from the team: closed');
UPDATE platform.organization_memberships SET status = 'active' WHERE id = pg_temp.a506_id(302);
UPDATE platform.profiles SET status = 'blocked' WHERE id = pg_temp.a506_id(202);
SELECT pg_temp.a506_assert(pg_temp.a506_link(:'a506_personal') = '{"ok": null}'::JSONB, 'a blocked profile closes it too');
ROLLBACK TO SAVEPOINT a506_leaver;
-- The admin removes a shared package: it leaves everyone without a copy, the copy stays as an own one.
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(1, 7001, jsonb_build_object('op', 'remove', 'id', :'a506_s_id', 'expectedVersion', 2)) ? 'ok', 'removed');
SELECT pg_temp.a506_assert(pg_temp.a506_pack(1, 'Студенты в Китае') IS NULL AND pg_temp.a506_pack(2, 'Студенты в Китае') IS NULL
  AND pg_temp.a506_pack(3, 'Студенты в Китае') ->> 'source' = 'own' AND pg_temp.a506_hidden(3) = 'Адрес', 'gone for all but the copy');
SELECT pg_temp.a506_assert(pg_temp.a506_token(pg_temp.a506_file_id(3, 'Студенты в Китае', 'Ролик.mp4')) = :'a506_s_video_token'
  AND pg_temp.a506_link(:'a506_s_video_token') #>> '{ok,blobId}' = pg_temp.a506_id(903)::TEXT, 'the code opens while the copy has the file');
SELECT pg_temp.a506_assert(pg_temp.a506_cmd(3, 7002, jsonb_build_object('op', 'remove', 'id', pg_temp.a506_pack(3, 'Студенты в Китае') ->> 'id',
    'expectedVersion', 3)) ? 'ok'
  AND pg_temp.a506_link(:'a506_s_video_token') = '{"ok": null}'::JSONB, 'and closes with the last live package');
SELECT pg_temp.a506_assert(pg_temp.a506_hidden(3) = 'Адрес|Студенты в Китае'
  AND pg_temp.a506_cmd(3, 7003, pg_temp.a506_back(3, 'Студенты в Китае')) ? 'ok'
  AND pg_temp.a506_pack(3, 'Студенты в Китае') ->> 'source' = 'own'
  AND pg_temp.a506_link(:'a506_s_video_token') #>> '{ok,blobId}' = pg_temp.a506_id(903)::TEXT,
  'a removed changed copy comes back even after the shared one is gone: ' || pg_temp.a506_hidden(3));

-- ---------------------------------------------------------------------------
-- Limits, storage, grants
-- ---------------------------------------------------------------------------
SELECT pg_temp.a506_assert(platform_private.quick_reply_pdf_max_bytes() = 10000000 AND platform_private.quick_reply_file_max_bytes() = 30000000
  AND platform_private.quick_reply_package_max_bytes() = 100000000 AND platform_private.quick_reply_package_max_files() = 20, 'limits');
SELECT pg_temp.a506_assert(platform_private.quick_reply_file_name_ok(n, m) = ok, 'name ' || n || ' ' || m)
  FROM (VALUES ('a.pdf', 'application/pdf', TRUE), ('A.PDF', 'application/pdf', TRUE), ('b.jpeg', 'image/jpeg', TRUE), ('b.jpg', 'image/jpeg', TRUE),
    ('c.png', 'image/png', TRUE), ('d.mp4', 'video/mp4', TRUE), (repeat('x', 96) || '.pdf', 'application/pdf', TRUE),
    (repeat('x', 97) || '.pdf', 'application/pdf', FALSE), ('.pdf', 'application/pdf', FALSE), (' a.pdf', 'application/pdf', FALSE),
    ('a\b.pdf', 'application/pdf', FALSE), ('a.mov', 'video/mp4', FALSE), ('a.pdf', 'text/plain', FALSE)) AS v(n, m, ok);
SELECT pg_temp.a506_assert(pg_temp.a506_call(-1, format('SELECT platform.quick_replies_blob_reserve_v1(%L, %L, %L, %s)', pg_temp.a506_id(1),
  pg_temp.a506_id(302), repeat('e', 64), 30000000)) ? 'ok' AND pg_temp.a506_call(-1, format('SELECT platform.quick_replies_blob_reserve_v1(%L, %L, %L, %s)',
  pg_temp.a506_id(1), pg_temp.a506_id(302), repeat('f', 64), 30000001)) ->> 'error' = '22023', 'room for a 30 MB file and no more');
SELECT pg_temp.a506_assert((SELECT file_size_limit = 30000000 AND allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'video/mp4']
  AND NOT public FROM storage.buckets WHERE id = 'platform-quick-reply-outbound'), 'the outbound bucket');
SAVEPOINT a506_room;
INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, kind, title, body)
  SELECT pg_temp.a506_id(1), pg_temp.a506_id(302), 'text', 'Текст ' || n, 'выдуманный'
  FROM generate_series(1, 200 - (SELECT count(*)::INTEGER FROM platform_private.quick_reply_items(pg_temp.a506_id(1), pg_temp.a506_id(302)))) AS n;
SELECT pg_temp.a506_assert(pg_temp.a506_save(2, 8001, pg_temp.a506_command('Лишний', 'б', '[]')) ->> 'error' = '54000', 'the 201st is refused');
SELECT pg_temp.a506_assert(pg_temp.a506_save(2, 8002, pg_temp.a506_command('Цены', 'Мои.', '[]', pg_temp.a506_id(402)::TEXT, 1)) ? 'ok',
  'a copy of a shared one still fits');
ROLLBACK TO SAVEPOINT a506_room;

SELECT pg_temp.a506_assert((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
  WHERE oid = 'platform_private.quick_reply_attachments'::REGCLASS), 'RLS forced');
SELECT pg_temp.a506_assert(pg_temp.a506_call(u, 'SELECT to_jsonb(count(*)) FROM platform_private.quick_reply_attachments') ->> 'error' = '42501',
  'closed table: ' || u) FROM unnest(ARRAY[1, 2, 0, -1]) AS u;
SELECT pg_temp.a506_assert((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
  WHERE oid = 'platform_private.quick_reply_uploads'::REGCLASS), 'RLS forced on uploads');
SELECT pg_temp.a506_assert(pg_temp.a506_call(u, 'SELECT to_jsonb(count(*)) FROM platform_private.quick_reply_uploads') ->> 'error' = '42501',
  'closed uploads: ' || u) FROM unnest(ARRAY[1, 2, 0, -1]) AS u;
SELECT pg_temp.a506_assert(p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (e = 'staff') AND has_function_privilege('service_role', p.oid, 'EXECUTE') = (e = 'server'),
    'grants of ' || p.proname)
  FROM (VALUES ('platform.quick_reply_packages_v1(uuid)', 'staff'), ('platform.quick_reply_package_command_v1(uuid,uuid,jsonb)', 'staff'),
    ('platform.quick_reply_package_save_v1(uuid,uuid,uuid,jsonb)', 'server'), ('platform.quick_reply_link_target_v1(text)', 'server'),
    ('platform.quick_replies_file_v1(uuid,uuid)', 'staff'), ('platform.quick_reply_files_v1(uuid)', 'staff'),
    ('platform.quick_replies_own_v1(uuid)', 'staff'), ('platform.quick_replies_blob_reserve_v1(uuid,uuid,text,bigint)', 'server'),
    ('platform_private.quick_reply_items(uuid,uuid)', 'none'), ('platform_private.quick_reply_shared_node(uuid,uuid)', 'none'),
    ('platform_private.quick_reply_package_files(uuid,uuid)', 'none'), ('platform_private.quick_reply_sendable_file(uuid,uuid,uuid)', 'none'),
    ('platform_private.quick_replies_own_write(uuid,uuid,uuid,jsonb,uuid)', 'none'),
    ('platform_private.quick_reply_menu_texts(uuid,uuid)', 'none')) AS v(f, e)
  JOIN pg_proc p ON p.oid = v.f::REGPROCEDURE;

SELECT 'A506_QUICK_REPLY_PACKAGES_SUITE_PASSED' AS a506_suite_marker;
ROLLBACK;
