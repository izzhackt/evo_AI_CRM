\set ON_ERROR_STOP on
-- Boundary suite for migration 437 («WhatsApp» в CRM: the start of the last message in every list row, owner decision
-- 11.12.2026). The runner invokes it right after 437, matched by name so a renumbering keeps the hook. Synthetic
-- organizations only; every name and message is invented. Chats and messages are inserted directly (foreign keys and
-- triggers of the projection chain are switched off for the fixture only); the reader is called as members whose claims
-- come from the real access-token hook.
--
-- Proves:
--  (a) contract: a stable definer with an empty search_path in private, an invoker sql wrapper in platform, EXECUTE for
--      authenticated only, the queue reader is untouched (still 16 keys);
--  (b) «the last message» is the queue reader's own: for every chat the direction here equals last_message_direction of
--      platform.staff_communication_page, and an equal creation time is broken by id exactly as there;
--  (c) the excerpt: whitespace collapsed, at most 120 characters, the Wazzup media marker removed (a caption stays),
--      a marker alone gives NULL text and the media kind from the marker's word or from the attachment row (pdf -> file);
--  (d) access: the member with communication.read.full gets rows for his organization's chats only (a foreign
--      organization's id and an unknown id give no row), a chat without messages gives no row; a keyless member, another
--      organization's Admin, anon and service_role are refused; 0, 102 and NULL ids are 22023.
BEGIN;

DO $n437_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$n437_auth_role$;

CREATE FUNCTION pg_temp.n437_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n437_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N437: %', message; END IF;
END
$$;

SELECT 'N437_INBOX_LAST_MESSAGE_PREVIEW_SUITE_START' AS n437_suite_marker;

-- ---------------------------------------------------------------------------
-- (a) Contract.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n437_assert(
  (SELECT r.prosecdef AND r.provolatile = 's' AND r.proconfig = ARRAY['search_path=""']
     AND pg_get_function_result(r.oid) LIKE '%conversation_id uuid%' AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
     AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE') AND has_function_privilege('authenticated', r.oid, 'EXECUTE')
   FROM pg_proc r WHERE r.oid = 'private.staff_communication_last_messages(uuid,uuid[])'::regprocedure),
  'private reader: stable definer, empty search_path, EXECUTE for authenticated only');
SELECT pg_temp.n437_assert(
  (SELECT NOT r.prosecdef AND r.provolatile = 's' AND r.proconfig = ARRAY['search_path=""'] AND r.prolang = (SELECT oid FROM pg_language WHERE lanname = 'sql')
     AND NOT has_function_privilege('anon', r.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', r.oid, 'EXECUTE')
   FROM pg_proc r WHERE r.oid = 'platform.staff_communication_last_messages(uuid,uuid[])'::regprocedure),
  'platform wrapper: stable invoker sql, empty search_path, EXECUTE for authenticated only');
SELECT pg_temp.n437_assert(
  (SELECT count(*) = 16 FROM pg_proc r, unnest(r.proargnames, r.proargmodes) AS a(name, mode)
   WHERE r.oid = to_regprocedure('platform.staff_communication_page(uuid,integer,timestamp with time zone,uuid,platform.communication_queue,platform.communication_status,uuid,text,boolean,boolean,boolean)')
     AND a.mode = 't'),
  'the queue reader keeps its 16 keys');

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 Admin, 2 a member without any permission. Organization 2: 5 Admin.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n437_actors(n INTEGER, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO n437_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (5, 2, 'admin');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n437_id(1), 'N437 Fictional organization'),
  (pg_temp.n437_id(2), 'N437 Other fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n437_id(100 + n), 'n437-' || n || '@example.invalid', '{}'::JSONB FROM n437_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n437_id(200 + n), pg_temp.n437_id(100 + n), 'N437 Actor ' || n, 'active', 1 FROM n437_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n437_id(300 + a.n), pg_temp.n437_id(a.org), pg_temp.n437_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM n437_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.n437_id(301), pg_temp.n437_id(305));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.n437_id(401), pg_temp.n437_id(1), 'organization', pg_temp.n437_id(1), 1),
  (pg_temp.n437_id(402), pg_temp.n437_id(2), 'organization', pg_temp.n437_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.n437_id(1), pg_temp.n437_id(301), pg_temp.n437_id(401), 1, 1, TRUE, 'system',
    'N437 synthetic organization scope', pg_temp.n437_id(601)),
  (pg_temp.n437_id(2), pg_temp.n437_id(305), pg_temp.n437_id(402), 1, 1, TRUE, 'system',
    'N437 synthetic other-organization scope', pg_temp.n437_id(602));
UPDATE n437_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n437_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n437_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- Chats (11..18 in organization 1, 21 in organization 2) and their messages, inserted as the table owner with the
-- projection chain's foreign keys and triggers off: only the shape the reader reads matters here.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject,
  current_scope_id, current_scope_version, created_from_webhook_event_id, sales_authority_source, waha_session_name)
SELECT pg_temp.n437_id(c.n), pg_temp.n437_id(c.org), pg_temp.n437_id(301), 'sales', 'WhatsApp ••••' || lpad(c.n::TEXT, 4, '0'),
  pg_temp.n437_id(CASE c.org WHEN 1 THEN 401 ELSE 402 END), 1, pg_temp.n437_id(700 + c.n), 'platform_intake', 'crm_primary'
FROM (VALUES (11, 1), (12, 1), (13, 1), (14, 1), (15, 1), (16, 1), (17, 1), (18, 1), (21, 2)) AS c(n, org);
CREATE FUNCTION pg_temp.n437_msg(p_chat INTEGER, p_n INTEGER, p_dir platform.communication_direction, p_body TEXT, p_at TIMESTAMPTZ,
  p_id UUID DEFAULT NULL) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_id UUID := COALESCE(p_id, pg_temp.n437_id(5000 + p_chat * 10 + p_n));
BEGIN
  INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction, body_text,
    language, source_webhook_event_id, created_at, message_identity_source)
  VALUES (v_id, pg_temp.n437_id(CASE WHEN p_chat >= 20 THEN 2 ELSE 1 END), pg_temp.n437_id(p_chat), pg_temp.n437_id(800 + p_chat),
    p_dir, p_body, 'ru', pg_temp.n437_id(900 + p_chat * 10 + p_n), p_at,
    CASE p_dir WHEN 'outbound' THEN 'private_wazzup_echo_binding' ELSE 'private_waha_binding' END);
  RETURN v_id;
END
$$;
CREATE FUNCTION pg_temp.n437_media(p_msg UUID, p_chat INTEGER, p_kind platform.communication_media_kind, p_ordinal INTEGER)
  RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.communication_message_media(organization_id, conversation_id, communication_message_id, ordinal, media_kind,
    archival_status, mime_type, file_name, file_size_bytes, archived_at)
  VALUES (pg_temp.n437_id(1), pg_temp.n437_id(p_chat), p_msg, p_ordinal, p_kind, 'archived',
    CASE p_kind WHEN 'audio' THEN 'audio/ogg' WHEN 'image' THEN 'image/jpeg' WHEN 'video' THEN 'video/mp4'
      WHEN 'pdf' THEN 'application/pdf' ELSE 'application/octet-stream' END,
    'n437-' || p_ordinal || '.bin', 1024, '2026-12-10 09:00+00')
$$;
-- 11: the client wrote last (an older answer of ours before it).
SELECT pg_temp.n437_msg(11, 1, 'outbound', 'Старый ответ', '2026-12-10 09:00+00');
SELECT pg_temp.n437_msg(11, 2, 'inbound', 'Здравствуйте, подскажите цену', '2026-12-10 09:05+00');
-- 12: we wrote last: whitespace and line breaks collapse, 300 characters are cut to 120.
SELECT pg_temp.n437_msg(12, 1, 'inbound', 'Вопрос', '2026-12-10 09:00+00');
SELECT pg_temp.n437_msg(12, 2, 'outbound', E'  Добрый   день!\n\nПришлите\tпаспорт ' || repeat('слово ', 50), '2026-12-10 09:10+00');
-- 13: a voice note, only the marker (attachment row: audio).
SELECT pg_temp.n437_media(pg_temp.n437_msg(13, 1, 'inbound', '📎 Голосовое сообщение — откройте в WhatsApp продаж', '2026-12-10 09:00+00'), 13, 'audio', 0);
-- 14: a photo with a caption; the caption stays, the marker goes (attachment row: image).
SELECT pg_temp.n437_media(pg_temp.n437_msg(14, 1, 'inbound', E'📎 Фото — откройте в WhatsApp продаж\nВот мой паспорт', '2026-12-10 09:00+00'), 14, 'image', 0);
-- 15: a PDF with a caption and a second attachment; the first by ordinal gives the kind, pdf reads as a file.
SELECT pg_temp.n437_media(pg_temp.n437_msg(15, 1, 'outbound', 'Договор', '2026-12-10 09:00+00'), 15, 'pdf', 0);
SELECT pg_temp.n437_media(pg_temp.n437_id(5151), 15, 'image', 1);
-- 16: a video marker alone with no attachment row: the kind comes from the marker's word.
SELECT pg_temp.n437_msg(16, 1, 'inbound', '📎 Видео — откройте в WhatsApp продаж', '2026-12-10 09:00+00');
-- 17: two messages at the same instant: the greater id is the last one, as in the queue reader.
SELECT pg_temp.n437_msg(17, 1, 'inbound', 'Первое', '2026-12-10 09:00+00', '42700000-0000-4000-8000-0000000a0001');
SELECT pg_temp.n437_msg(17, 2, 'outbound', 'Второе', '2026-12-10 09:00+00', '42700000-0000-4000-8000-0000000a0002');
-- 18: no messages at all. 21: another organization's chat.
SELECT pg_temp.n437_msg(21, 1, 'inbound', 'Чужой чат', '2026-12-10 09:00+00');
SET LOCAL session_replication_role = origin;

-- The reader as one actor: its rows as JSON keyed by chat number, or the SQLSTATE of the refusal.
CREATE FUNCTION pg_temp.n437_read(p_role TEXT, p_claims TEXT, p_org UUID, p_ids UUID[]) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE result TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.conversation_id), '[]'::JSONB)::TEXT INTO result
    FROM platform.staff_communication_last_messages(p_org, p_ids) AS c;
  EXCEPTION WHEN OTHERS THEN
    result := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.n437_admin(p_ids INTEGER[]) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 1), pg_temp.n437_id(1),
    (SELECT array_agg(pg_temp.n437_id(i)) FROM unnest(p_ids) AS i))::JSONB
$$;
CREATE FUNCTION pg_temp.n437_row(p_rows JSONB, p_chat INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT r FROM jsonb_array_elements(p_rows) AS r WHERE (r ->> 'conversation_id')::UUID = pg_temp.n437_id(p_chat)
$$;
GRANT SELECT ON n437_actors TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.n437_id(INTEGER) TO authenticated;

-- ---------------------------------------------------------------------------
-- (b)-(c) Rows for the Admin.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n437_admin(ARRAY[11, 12, 13, 14, 15, 16, 17, 18, 21]) AS rows \gset
SELECT pg_temp.n437_assert(jsonb_typeof(:'rows'::JSONB) = 'array' AND jsonb_array_length(:'rows'::JSONB) = 7,
  'seven rows: the chat without messages and the foreign organization''s chat give none (' || :'rows' || ')');
SELECT pg_temp.n437_assert(
  pg_temp.n437_row(:'rows'::JSONB, 11) = jsonb_build_object('conversation_id', pg_temp.n437_id(11), 'direction', 'inbound',
    'excerpt', 'Здравствуйте, подскажите цену', 'media_kind', NULL),
  '11: the client''s text is the last message');
SELECT pg_temp.n437_assert(
  pg_temp.n437_row(:'rows'::JSONB, 12) ->> 'direction' = 'outbound'
  AND (pg_temp.n437_row(:'rows'::JSONB, 12) ->> 'excerpt') LIKE 'Добрый день! Пришлите паспорт слово слово%'
  AND length(pg_temp.n437_row(:'rows'::JSONB, 12) ->> 'excerpt') = 120
  AND (pg_temp.n437_row(:'rows'::JSONB, 12) ->> 'excerpt') !~ '[\n\t]|  '
  AND pg_temp.n437_row(:'rows'::JSONB, 12) -> 'media_kind' = 'null'::JSONB,
  '12: our message, whitespace collapsed, cut to 120 characters');
SELECT pg_temp.n437_assert(
  pg_temp.n437_row(:'rows'::JSONB, 13) = jsonb_build_object('conversation_id', pg_temp.n437_id(13), 'direction', 'inbound',
    'excerpt', NULL, 'media_kind', 'audio'),
  '13: a voice note is no text and the kind audio');
SELECT pg_temp.n437_assert(
  pg_temp.n437_row(:'rows'::JSONB, 14) = jsonb_build_object('conversation_id', pg_temp.n437_id(14), 'direction', 'inbound',
    'excerpt', 'Вот мой паспорт', 'media_kind', 'image'),
  '14: the caption stays, the marker goes, the kind is image');
SELECT pg_temp.n437_assert(
  pg_temp.n437_row(:'rows'::JSONB, 15) = jsonb_build_object('conversation_id', pg_temp.n437_id(15), 'direction', 'outbound',
    'excerpt', 'Договор', 'media_kind', 'file'),
  '15: a pdf attachment reads as a file');
SELECT pg_temp.n437_assert(
  pg_temp.n437_row(:'rows'::JSONB, 16) = jsonb_build_object('conversation_id', pg_temp.n437_id(16), 'direction', 'inbound',
    'excerpt', NULL, 'media_kind', 'video'),
  '16: with no attachment row the marker''s word gives the kind');
SELECT pg_temp.n437_assert(
  pg_temp.n437_row(:'rows'::JSONB, 17) ->> 'excerpt' = 'Второе' AND pg_temp.n437_row(:'rows'::JSONB, 17) ->> 'direction' = 'outbound',
  '17: an equal creation time is broken by the greater id');

-- The same «last message» as the queue reader's, for every chat the list shows.
SELECT claims AS n437_admin_claims FROM n437_actors WHERE n = 1 \gset
SET LOCAL request.jwt.claims TO :'n437_admin_claims';
CREATE TEMP TABLE n437_queue(conversation_id UUID, last_message_direction TEXT, last_message_at TIMESTAMPTZ);
GRANT ALL ON n437_queue TO authenticated;
SET LOCAL ROLE authenticated;
INSERT INTO n437_queue
  SELECT q.conversation_id, q.last_message_direction::TEXT, q.last_message_at
  FROM platform.staff_communication_page(pg_temp.n437_id(1), 50) AS q;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE) AS n437_reset \gset
SELECT pg_temp.n437_assert(
  (SELECT count(*) = 8 FROM n437_queue),
  'the queue lists the eight chats of the organization (seven with messages, one empty)');
SELECT pg_temp.n437_assert(
  (SELECT bool_and(r ->> 'direction' = q.last_message_direction)
   FROM n437_queue q
   JOIN LATERAL jsonb_array_elements(:'rows'::JSONB) AS r ON (r ->> 'conversation_id')::UUID = q.conversation_id
   WHERE q.last_message_direction IS NOT NULL),
  'the preview direction equals last_message_direction of the queue reader for every chat');

-- ---------------------------------------------------------------------------
-- (d) Access and refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n437_assert(pg_temp.n437_admin(ARRAY[21]) = '[]'::JSONB, 'a foreign organization''s chat id gives no row');
SELECT pg_temp.n437_assert(pg_temp.n437_admin(ARRAY[99]) = '[]'::JSONB, 'an unknown chat id gives no row');
SELECT pg_temp.n437_assert(
  pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 2), pg_temp.n437_id(1), ARRAY[pg_temp.n437_id(11)]) = '42501',
  'a member without communication.read.full is refused (42501)');
SELECT pg_temp.n437_assert(
  pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 5), pg_temp.n437_id(1), ARRAY[pg_temp.n437_id(11)]) <> '[]'
  AND pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 5), pg_temp.n437_id(1), ARRAY[pg_temp.n437_id(11)]) ~ '^[0-9A-Z]{5}$',
  'another organization''s Admin is refused for this organization');
SELECT pg_temp.n437_assert(
  pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 5), pg_temp.n437_id(2), ARRAY[pg_temp.n437_id(11)]) = '[]',
  'the other organization''s Admin sees none of organization 1''s chats even by id');
SELECT pg_temp.n437_assert(
  pg_temp.n437_read('anon', '{"role":"anon"}', pg_temp.n437_id(1), ARRAY[pg_temp.n437_id(11)]) = '42501'
  AND pg_temp.n437_read('service_role', '{"role":"service_role"}', pg_temp.n437_id(1), ARRAY[pg_temp.n437_id(11)]) = '42501',
  'anon and service_role are refused (42501)');
SELECT pg_temp.n437_assert(
  pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 1), pg_temp.n437_id(1), ARRAY[]::UUID[]) = '22023'
  AND pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 1), pg_temp.n437_id(1), NULL) = '22023'
  AND pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 1), pg_temp.n437_id(1),
    (SELECT array_agg(pg_temp.n437_id(1000 + i)) FROM generate_series(1, 102) AS i)) = '22023'
  AND pg_temp.n437_read('authenticated', (SELECT claims FROM n437_actors WHERE n = 1), pg_temp.n437_id(1),
    (SELECT array_agg(pg_temp.n437_id(1000 + i)) FROM generate_series(1, 101) AS i)) = '[]',
  '0, NULL and 102 ids are 22023; 101 is accepted');

SELECT 'A437_INBOX_LAST_MESSAGE_PREVIEW_SUITE_PASSED' AS a437_suite_marker;
ROLLBACK;
