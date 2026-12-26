\set ON_ERROR_STOP on
-- Boundary suite for migration 462 «PDF из быстрых ответов клиенту через Wazzup» (владелец 26.12.2026). The runner invokes it
-- right after 462, matched by name. The send chain is the REAL one (424: request -> queue -> exact claim -> finish); synthetic
-- organizations, members, chats and files only, rolled back. No Wazzup, no WhatsApp, no message to anyone. Proven here:
--   (a) the PDF list of «/» holds only sendable PDFs of the folder and only a member who may send sees it;
--   (b) the preparation needs the same right and the same send gate as a text: with sending off nothing is written; a file
--       outside the folder or over the limit is not found; a request id belongs to one person, chat and file;
--   (c) the server gets the file only for the authorization that the same click created, with the same chat, person and text;
--       an ordinary text send gets NULL; the same request is claimed once;
--   (e) a file removed, moved or replaced after the click is not given out, neither to the server nor to a replay;
--   (d) sessions cannot read the table or ask for the file of an authorization; the outbound bucket is private.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.a462_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a462_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A462: %', message; END IF;
END
$$;
CREATE TEMP TABLE a462_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a462_claims TO authenticated;
-- user 0 = anon, -1 = service_role, otherwise the fixture actor. Returns {ok} or {error, message}.
CREATE FUNCTION pg_temp.a462_call(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_actor IN (0, -1) THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', CASE p_actor WHEN 0 THEN 'anon' ELSE 'service_role' END)::TEXT, TRUE);
      EXECUTE format('SET LOCAL ROLE %I', CASE p_actor WHEN 0 THEN 'anon' ELSE 'service_role' END);
    ELSE
      PERFORM set_config('request.jwt.claims', (SELECT claims FROM a462_claims WHERE actor = p_actor), TRUE);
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
CREATE FUNCTION pg_temp.a462_svc(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB := pg_temp.a462_call(-1, p_sql);
BEGIN
  IF r ? 'error' THEN RAISE EXCEPTION 'A462 service call failed: % / %', p_sql, r; END IF;
  RETURN r -> 'ok';
END
$$;

SELECT 'A462_QUICK_REPLIES_FILES_SUITE_START' AS a462_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: system admin 1 (intake owner), sender 2 (role with communication.manual.send), reader 3 (role with
-- communication.read.full only), student 4. Organization 2: admin 5.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a462_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role);
INSERT INTO a462_actors VALUES (1, 1, 'admin'), (2, 1, 'sales'), (3, 1, 'sales'), (4, 1, 'student'), (5, 2, 'admin');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a462_id(1), 'A462 Fictional organization', 'active'),
  (pg_temp.a462_id(2), 'A462 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a462_id(100 + n), 'a462-' || n || '@example.invalid', '{}'::JSONB FROM a462_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a462_id(200 + n), pg_temp.a462_id(100 + n), 'A462 Actor ' || n, 'active', 1 FROM a462_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a462_id(300 + a.n), pg_temp.a462_id(a.org), pg_temp.a462_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.coarse = 'admin'
  FROM a462_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a462_id(400 + n), pg_temp.a462_id(n), 'organization', pg_temp.a462_id(n), 1 FROM generate_series(1, 2) AS n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a462_id(a.org), pg_temp.a462_id(300 + a.n), pg_temp.a462_id(400 + a.org), 1, 1, TRUE, 'system',
    'A462 synthetic scope', pg_temp.a462_id(600 + a.n)
  FROM a462_actors a WHERE a.n <> 4;
INSERT INTO a462_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a462_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a462_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a462_actors a;
SELECT set_config('request.jwt.claims', (SELECT claims FROM a462_claims WHERE actor = 1), TRUE);
SET LOCAL ROLE authenticated;
DO $a462_roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (702, 302, 781, 'A462 sender', '["communication.manual.send","communication.read.full","lead.sales.workflow.manage"]'::JSONB),
    (703, 303, 791, 'A462 reader', '["communication.read.full"]'::JSONB)) AS v(role_id, member, rq, label, keys)
  LOOP
    PERFORM platform.staff_role_command(('46200000-0000-4000-8000-000000000001')::UUID,
      ('46200000-0000-4000-8000-000000000' || r.role_id)::UUID, 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'Migration 462 synthetic role', 'permissionKeys', r.keys),
      'A462 create role', ('46200000-0000-4000-8000-000000000' || r.rq)::UUID);
    published := platform.staff_role_publish(('46200000-0000-4000-8000-000000000001')::UUID,
      ('46200000-0000-4000-8000-000000000' || r.role_id)::UUID, 1,
      platform.staff_role_impact(('46200000-0000-4000-8000-000000000001')::UUID,
        ('46200000-0000-4000-8000-000000000' || r.role_id)::UUID, 1) ->> 'impactFingerprint',
      'A462 publish role', ('46200000-0000-4000-8000-000000000' || (r.rq + 1))::UUID);
    PERFORM platform.staff_role_assignments_save(('46200000-0000-4000-8000-000000000001')::UUID,
      ('46200000-0000-4000-8000-000000000' || r.member)::UUID, 1,
      jsonb_build_array(jsonb_build_object('roleId', '46200000-0000-4000-8000-000000000' || r.role_id, 'scope',
        jsonb_build_object('kind', 'organization', 'key', '46200000-0000-4000-8000-000000000001', 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', '46200000-0000-4000-8000-000000000' || r.role_id, 'roleVersion', 2,
        'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'A462 grant', ('46200000-0000-4000-8000-000000000' || (r.rq + 2))::UUID);
  END LOOP;
END
$a462_roles$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);
-- The role grants changed the access version: fresh claims for the two members.
UPDATE a462_claims c SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a462_id(100 + c.actor),
  'claims', jsonb_build_object('sub', pg_temp.a462_id(100 + c.actor), 'role', 'authenticated'))) -> 'claims')::TEXT;

SELECT platform_private.inbox_quick_replies_seed_v1() AS a462_seeded \gset
SELECT id AS a462_folder FROM platform_private.kb_nodes WHERE source_key = 'inbox.quick_replies' AND organization_id = pg_temp.a462_id(1) \gset
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
VALUES
  (pg_temp.a462_id(901), pg_temp.a462_id(1), 'internal', repeat('a', 64), 1000, pg_temp.a462_id(301), 'ready', 'clean'),
  (pg_temp.a462_id(904), pg_temp.a462_id(1), 'internal', repeat('d', 64), 10000001, pg_temp.a462_id(301), 'ready', 'clean');
CREATE FUNCTION pg_temp.a462_node(p_n INTEGER, p_parent UUID, p_kind TEXT, p_title TEXT, p_body TEXT, p_blob INTEGER DEFAULT NULL)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, blob_id, mime_type, updated_by)
  VALUES (pg_temp.a462_id(p_n), pg_temp.a462_id(1), 'internal', p_parent, p_kind, p_title, p_body,
    CASE WHEN p_blob IS NULL THEN NULL ELSE pg_temp.a462_id(p_blob) END,
    CASE WHEN p_blob IS NULL THEN 'application/octet-stream' ELSE 'application/pdf' END, pg_temp.a462_id(301))
$$;
SELECT pg_temp.a462_node(401, :'a462_folder', 'page', 'Цены', 'Выдуманный текст.');
SELECT pg_temp.a462_node(402, :'a462_folder', 'file', 'Малайзия: Пример/Университет.pdf', '', 901);
SELECT pg_temp.a462_node(403, :'a462_folder', 'file', 'Большой.pdf', '', 904);
SELECT pg_temp.a462_node(412, NULL, 'file', 'Договор.pdf', '', 901);

-- Wazzup channel, one inbound chat, sending still OFF.
SELECT pg_temp.a462_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0046'', %L, %L)',
  pg_temp.a462_id(1), pg_temp.a462_id(9001), repeat('b', 64), pg_temp.a462_id(801))) AS a462_bind \gset
SELECT pg_temp.a462_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a462_id(1), pg_temp.a462_id(9001), clock_timestamp())) AS a462_obs \gset
SELECT pg_temp.a462_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a462_id(1), pg_temp.a462_id(802))) AS a462_cfg \gset
SELECT jsonb_build_array(jsonb_build_object('kind', 'message', 'element', jsonb_build_object('messageId', 'a462-in-1',
  'channelId', pg_temp.a462_id(9001)::TEXT, 'chatType', 'whatsapp', 'chatId', '996000004620',
  'dateTime', to_char(clock_timestamp() - INTERVAL '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'type', 'text', 'isEcho', FALSE,
  'text', 'Здравствуйте', 'status', 'inbound'))) AS a462_elements \gset
SELECT pg_temp.a462_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
  pg_temp.a462_id(1), encode(sha256(convert_to(:'a462_elements', 'UTF8')), 'hex'), :'a462_elements')) AS a462_persisted \gset
SELECT pg_temp.a462_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a462_id(1),
  (SELECT e.id FROM platform_private.provider_webhook_events e WHERE e.organization_id = pg_temp.a462_id(1) AND e.payload_id = 'a462-in-1'),
  pg_temp.a462_id(301), pg_temp.a462_id(803))) AS a462_projected \gset
SELECT conversation_id AS a462_conv FROM platform_private.wazzup_chat_bindings
  WHERE organization_id = pg_temp.a462_id(1) AND chat_digits = '996000004620' \gset
SELECT set_config('a462.conv', :'a462_conv', TRUE) AS a462_conv_set \gset

CREATE FUNCTION pg_temp.a462_list(p_actor INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a462_call(p_actor, format('SELECT platform.quick_reply_files_v1(%L)', pg_temp.a462_id(p_org)))
$$;
CREATE FUNCTION pg_temp.a462_prepare(p_actor INTEGER, p_node INTEGER, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a462_call(p_actor, format('SELECT platform.quick_reply_file_send_prepare_v1(%L, %L, %L, %L)',
    pg_temp.a462_id(1), current_setting('a462.conv'), pg_temp.a462_id(p_node), pg_temp.a462_id(p_request)))
$$;
-- The same manual request a text send makes (424 suite), with the request id of the click.
CREATE FUNCTION pg_temp.a462_manual(p_actor INTEGER, p_request INTEGER, p_text TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  v_conv UUID := current_setting('a462.conv')::UUID;
  v_source UUID := platform_private.ai_latest_inbound(pg_temp.a462_id(1), current_setting('a462.conv')::UUID);
  v_req UUID := pg_temp.a462_id(p_request);
BEGIN
  RETURN pg_temp.a462_call(p_actor, format(
    $q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL, %L, 'staff_chat_reply', %L, %L)$q$,
    pg_temp.a462_id(1), v_conv, v_source, p_text,
    encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.a462_id(1)::TEXT, v_conv::TEXT,
      v_source::TEXT, 'staff-authored', v_req::TEXT])::TEXT, 'UTF8')), 'hex'), v_req));
END
$$;
CREATE FUNCTION pg_temp.a462_claim(p_work TEXT, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a462_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 60, ''a462-worker'', %L)',
    pg_temp.a462_id(1), p_work, pg_temp.a462_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a462_send_file(p_actor INTEGER, p_authorization TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a462_call(p_actor, format('SELECT platform.quick_reply_file_send_v1(%L, %L)', pg_temp.a462_id(1), p_authorization))
$$;

-- ---------------------------------------------------------------------------
-- (a) the list of «/»
-- ---------------------------------------------------------------------------
SELECT pg_temp.a462_list(2) AS a462_files \gset
SELECT pg_temp.a462_assert(:'a462_files'::JSONB = jsonb_build_object('ok', jsonb_build_array(
    jsonb_build_object('id', pg_temp.a462_id(402), 'title', 'Малайзия: Пример/Университет.pdf'))),
  'a sender sees only the sendable PDF of the folder: ' || :'a462_files');
SELECT pg_temp.a462_assert(pg_temp.a462_list(1) = :'a462_files'::JSONB, 'the admin sees the same');
SELECT pg_temp.a462_assert(pg_temp.a462_list(u) ->> 'error' = '42501', 'refused list, actor ' || u)
  FROM unnest(ARRAY[3, 4, 5, 0, -1]) AS u;

-- ---------------------------------------------------------------------------
-- (b) preparation
-- ---------------------------------------------------------------------------
SELECT pg_temp.a462_prepare(2, 402, 810) AS a462_off \gset
SELECT pg_temp.a462_assert(:'a462_off'::JSONB ->> 'error' = '55000' AND :'a462_off'::JSONB ->> 'message' LIKE 'receive_only%'
    AND NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_file_sends),
  'sending off: the file is refused and nothing is written: ' || :'a462_off');
SELECT pg_temp.a462_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, true, %L)', pg_temp.a462_id(1), pg_temp.a462_id(804))) AS a462_on \gset
SELECT pg_temp.a462_assert(pg_temp.a462_prepare(3, 402, 811) ->> 'error' = '42501', 'a reader cannot prepare');
SELECT pg_temp.a462_assert(pg_temp.a462_prepare(4, 402, 812) ->> 'error' = '42501', 'a student cannot prepare');
SELECT pg_temp.a462_assert(pg_temp.a462_prepare(2, n, 813) ->> 'error' = 'P0002', 'not a sendable PDF of the folder: ' || n)
  FROM unnest(ARRAY[401, 403, 412]) AS n;
SELECT pg_temp.a462_prepare(2, 402, 820) AS a462_p \gset
SELECT pg_temp.a462_assert(:'a462_p'::JSONB = '{"ok":{"finalText":"📎 Малайзия Пример Университет.pdf"}}'::JSONB,
  'the caption is the file name without characters a file cannot carry: ' || :'a462_p');
SELECT pg_temp.a462_assert(pg_temp.a462_prepare(2, 402, 820) = :'a462_p'::JSONB
    AND (SELECT count(*) = 1 FROM platform_private.quick_reply_file_sends), 'a repeat of the click answers the same and adds nothing');
SELECT pg_temp.a462_assert(pg_temp.a462_prepare(1, 402, 820) ->> 'error' = 'PT409', 'another person cannot take the request id');
SELECT pg_temp.a462_assert(pg_temp.a462_prepare(2, 403, 820) ->> 'error' = 'PT409', 'the request id cannot name another file');

-- ---------------------------------------------------------------------------
-- (c) the chain
-- ---------------------------------------------------------------------------
SELECT pg_temp.a462_manual(2, 820, '📎 Малайзия Пример Университет.pdf') AS a462_m \gset
SELECT pg_temp.a462_assert(:'a462_m'::JSONB #>> '{ok,work_item_id}' IS NOT NULL, 'the file send is authorized like a text: ' || :'a462_m');
SELECT (:'a462_m'::JSONB #>> '{ok,work_item_id}') AS a462_work \gset
SELECT pg_temp.a462_assert(pg_temp.a462_manual(2, 820, '📎 Малайзия Пример Университет.pdf') #>> '{ok,work_item_id}' = :'a462_work',
  'the same click is the same work item');
SELECT pg_temp.a462_claim(:'a462_work', 830) AS a462_c \gset
SELECT pg_temp.a462_assert(:'a462_c'::JSONB ->> 'claimed' = 'true', 'claimed: ' || :'a462_c');
SELECT pg_temp.a462_assert(pg_temp.a462_claim(:'a462_work', 831) ->> 'claimed' = 'false', 'and claimed only once');
SELECT (:'a462_c'::JSONB ->> 'manual_send_authorization_id') AS a462_auth \gset
SELECT pg_temp.a462_send_file(-1, :'a462_auth') AS a462_f \gset
SELECT pg_temp.a462_assert(:'a462_f'::JSONB #>> '{ok,fileName}' = 'Малайзия Пример Университет.pdf'
    AND :'a462_f'::JSONB #>> '{ok,blob,id}' = pg_temp.a462_id(901)::TEXT,
  'the server gets the prepared file for this authorization: ' || :'a462_f');
SELECT pg_temp.a462_assert(pg_temp.a462_send_file(u, :'a462_auth') ->> 'error' = '42501', 'no session asks for the file: ' || u)
  FROM unnest(ARRAY[1, 2, 0]) AS u;
SELECT pg_temp.a462_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, ''succeeded'', NULL, ''a462-out-1'', %L, %L)',
  pg_temp.a462_id(1), :'a462_work', :'a462_c'::JSONB ->> 'attempt_id', :'a462_auth', clock_timestamp()::TEXT, pg_temp.a462_id(832))) AS a462_fin \gset
SELECT pg_temp.a462_assert((SELECT body_text = '📎 Малайзия Пример Университет.pdf' AND direction = 'outbound'
  FROM platform.communication_messages WHERE id = (:'a462_fin'::JSONB ->> 'communication_message_id')::UUID),
  'the chat shows one outgoing message with the file name');

-- An ordinary text is not a file send.
SELECT pg_temp.a462_manual(2, 840, 'Обычный ответ') AS a462_t \gset
SELECT pg_temp.a462_claim(:'a462_t'::JSONB #>> '{ok,work_item_id}', 841) AS a462_tc \gset
SELECT pg_temp.a462_assert(pg_temp.a462_send_file(-1, :'a462_tc'::JSONB ->> 'manual_send_authorization_id') = '{"ok": null}'::JSONB,
  'a text send has no file');

-- A prepared file does not travel with another text, and another person cannot use the preparation.
SELECT pg_temp.a462_prepare(2, 402, 850) AS a462_p2 \gset
SELECT pg_temp.a462_manual(2, 850, 'Другой текст') AS a462_x \gset
SELECT pg_temp.a462_claim(:'a462_x'::JSONB #>> '{ok,work_item_id}', 851) AS a462_xc \gset
SELECT pg_temp.a462_assert(pg_temp.a462_send_file(-1, :'a462_xc'::JSONB ->> 'manual_send_authorization_id') ->> 'error' = '22023',
  'a mismatch of the text is refused');

-- A file removed, moved or replaced after the click does not leave: neither for the server nor for a replay of the click.
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
VALUES (pg_temp.a462_id(905), pg_temp.a462_id(1), 'internal', repeat('e', 64), 1000, pg_temp.a462_id(301), 'ready', 'clean');
SELECT pg_temp.a462_prepare(2, 402, 860) AS a462_p3 \gset
SELECT pg_temp.a462_manual(2, 860, '📎 Малайзия Пример Университет.pdf') AS a462_m3 \gset
SELECT id AS a462_auth3 FROM platform.manual_send_authorizations
  WHERE request_id = platform_private.p3c_request_child_id(pg_temp.a462_id(860), 'authorize-manual-send') \gset
SELECT pg_temp.a462_assert(pg_temp.a462_send_file(-1, :'a462_auth3') #>> '{ok,blob,id}' = pg_temp.a462_id(901)::TEXT, 'still live');

CREATE FUNCTION pg_temp.a462_gone(p_auth TEXT, p_label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.a462_assert(pg_temp.a462_send_file(-1, p_auth) ->> 'error' = 'P0002', p_label || ': no file for the server');
  PERFORM pg_temp.a462_assert(pg_temp.a462_prepare(2, 402, 860) ->> 'error' = 'P0002', p_label || ': no replay of the click');
END
$$;
UPDATE platform_private.kb_nodes SET version = version + 1, blob_id = pg_temp.a462_id(905) WHERE id = pg_temp.a462_id(402);
SELECT pg_temp.a462_gone(:'a462_auth3', 'replaced');
UPDATE platform_private.kb_nodes SET version = version + 1, blob_id = pg_temp.a462_id(901), parent_id = NULL WHERE id = pg_temp.a462_id(402);
SELECT pg_temp.a462_gone(:'a462_auth3', 'moved out of the folder');
UPDATE platform_private.kb_nodes SET version = version + 1, parent_id = :'a462_folder', archived_at = now() WHERE id = pg_temp.a462_id(402);
SELECT pg_temp.a462_gone(:'a462_auth3', 'removed');
UPDATE platform_private.kb_nodes SET version = version + 1, archived_at = NULL, title = 'Малайзия Новое название.pdf' WHERE id = pg_temp.a462_id(402);
SELECT pg_temp.a462_assert(pg_temp.a462_send_file(-1, :'a462_auth3') #>> '{ok,fileName}' = 'Малайзия Пример Университет.pdf'
    AND pg_temp.a462_prepare(2, 402, 860) = :'a462_p3'::JSONB,
  'a rename keeps the same file and the prepared name');
SELECT pg_temp.a462_assert(NOT has_function_privilege('authenticated', 'platform_private.quick_reply_sendable_blob(uuid,uuid)', 'EXECUTE'),
  'the helper is closed to sessions');

-- ---------------------------------------------------------------------------
-- (d) posture
-- ---------------------------------------------------------------------------
SELECT pg_temp.a462_assert(pg_temp.a462_call(u, 'SELECT to_jsonb(count(*)) FROM platform_private.quick_reply_file_sends') ->> 'error' = '42501',
  'the table is closed: ' || u) FROM unnest(ARRAY[1, 2, 0, -1]) AS u;
SELECT pg_temp.a462_assert((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
  WHERE oid = 'platform_private.quick_reply_file_sends'::REGCLASS), 'RLS forced');
SELECT pg_temp.a462_assert((SELECT count(*) = 3 AND bool_and(p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'))
  FROM pg_proc p WHERE p.pronamespace = 'platform'::REGNAMESPACE AND p.proname LIKE 'quick\_reply\_file%'),
  'three definer functions with an empty search_path, none for anon');
SELECT pg_temp.a462_assert(NOT has_function_privilege('authenticated', 'platform.quick_reply_file_send_v1(uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'platform.quick_reply_file_send_v1(uuid,uuid)', 'EXECUTE'), 'the file of a send: server only');
SELECT pg_temp.a462_assert((SELECT NOT public AND file_size_limit = 10000000 AND allowed_mime_types = ARRAY['application/pdf']
    FROM storage.buckets WHERE id = 'platform-quick-reply-outbound')
  AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
    AND policyname = 'quick_reply_outbound_server_only' AND permissive = 'RESTRICTIVE'),
  'the outbound bucket is private, PDF only, closed to sessions');

SELECT 'A462_QUICK_REPLIES_FILES_SUITE_PASSED' AS a462_suite_marker;
ROLLBACK;
