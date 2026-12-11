\set ON_ERROR_STOP on
-- Boundary suite for migration 437 «Вложения и голосовые Командного чата» (владелец 11.12.2026). The runner invokes it right
-- after 437, matched by name so a renumbering keeps the hook. Proven here:
--   (a) members of a channel reserve, attach and read; people outside it (Sales in Admissions, Curator in Sales, a profile
--       without a membership, service_role, anon) get 42501 on reserve, post and download;
--   (b) limits: size 1..26214400, the type allow-list, the kind of file must match its type, voice needs 1..300000 ms and only
--       voice has a duration, a name without control characters up to 200, no extra keys; at most 5 files per message;
--   (c) the three-step upload: confirm is service_role-only, takes only a clean ClamAV proof and a SHA-256, repeats safely and
--       refuses another file under the same attachment; a request id repeats the reservation or conflicts on other input;
--   (d) post_v3: only own, ready, same-channel, not yet attached files; an empty text only with files; the receipt without files
--       equals post_v2's; one file belongs to one message;
--   (e) reads: the timeline of v2 shows `attachments` without the storage name, a deleted message shows none and refuses download;
--   (f) posture: forced RLS, no table grants, search_path, definer, grants, the private bucket and its restrictive policy.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $p437_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$p437_auth_role$;

CREATE FUNCTION pg_temp.p437_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('43500000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.p437_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'P437: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.p437_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
-- Staff user numbers: 101 Admin, 102 Sales, 103 Curator, 104 profile without a membership.
CREATE FUNCTION pg_temp.p437_reserve(p_user INTEGER, p_channel TEXT, p_request INTEGER, p_input JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p437_call(CASE WHEN p_user = 0 THEN 'anon' WHEN p_user = -1 THEN 'service_role' ELSE pg_temp.p437_id(p_user)::TEXT END,
    format('platform.team_chat_attachment_reserve_v1(%L::UUID, %L, %L::UUID, %L::JSONB)',
      pg_temp.p437_id(1), p_channel, pg_temp.p437_id(p_request), p_input))
$$;
CREATE FUNCTION pg_temp.p437_file(p_name TEXT, p_mime TEXT, p_size BIGINT, p_kind TEXT, p_duration INTEGER DEFAULT NULL) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('fileName', p_name, 'mimeType', p_mime, 'byteSize', p_size, 'kind', p_kind, 'durationMs', p_duration)
$$;
CREATE FUNCTION pg_temp.p437_confirm(p_who TEXT, p_id UUID, p_sha TEXT, p_scan JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p437_call(p_who, format('platform.team_chat_attachment_confirm_v1(%L::UUID, %L, %L::JSONB)', p_id, p_sha, p_scan))
$$;
CREATE FUNCTION pg_temp.p437_scan() RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('engine', 'ClamAV', 'engineVersion', '1.4.2', 'signatureVersion', '27800', 'scannedAt', '2026-12-11T10:00:00Z')
$$;
CREATE FUNCTION pg_temp.p437_post(p_user INTEGER, p_channel TEXT, p_request INTEGER, p_body TEXT, p_attachments UUID[]) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p437_call(CASE WHEN p_user = 0 THEN 'anon' WHEN p_user = -1 THEN 'service_role' ELSE pg_temp.p437_id(p_user)::TEXT END,
    format('platform.team_chat_post_v3(%L::UUID, %L, %L::UUID, %L::JSONB)', pg_temp.p437_id(1), p_channel, pg_temp.p437_id(p_request),
      jsonb_build_object('body', p_body, 'quoteMessageId', NULL, 'mentionedMembershipIds', '[]'::JSONB)
        || CASE WHEN p_attachments IS NULL THEN '{}'::JSONB ELSE jsonb_build_object('attachmentIds', to_jsonb(p_attachments)) END))
$$;
CREATE FUNCTION pg_temp.p437_download(p_user INTEGER, p_id UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p437_call(CASE WHEN p_user = 0 THEN 'anon' WHEN p_user = -1 THEN 'service_role' ELSE pg_temp.p437_id(p_user)::TEXT END,
    format('platform.team_chat_attachment_download_v1(%L::UUID, %L::UUID)', pg_temp.p437_id(1), p_id))
$$;
CREATE FUNCTION pg_temp.p437_timeline(p_user INTEGER, p_channel TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p437_call(pg_temp.p437_id(p_user)::TEXT,
    format('platform.team_chat_read_timeline_v2(%L::UUID, %L, ''latest'', 0, NULL)', pg_temp.p437_id(1), p_channel))
$$;
-- Reserve, confirm and return the attachment id: the happy path of the first two steps.
CREATE FUNCTION pg_temp.p437_ready(p_user INTEGER, p_channel TEXT, p_request INTEGER, p_input JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_id UUID;
BEGIN
  r := pg_temp.p437_reserve(p_user, p_channel, p_request, p_input);
  PERFORM pg_temp.p437_assert(r ? 'ok', 'reserve failed: ' || r::TEXT);
  v_id := (r #>> '{ok,id}')::UUID;
  r := pg_temp.p437_confirm('service_role', v_id, repeat('a', 64), pg_temp.p437_scan());
  PERFORM pg_temp.p437_assert(r #>> '{ok,status}' = 'ready', 'confirm failed: ' || r::TEXT);
  RETURN v_id;
END
$$;

SELECT 'P437_TEAM_CHAT_ATTACHMENTS_SUITE_START' AS p437_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: one organization; 101 Admin, 102 Sales, 103 Curator; 104 has a profile and no membership.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.p437_id(1), 'P437 Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.p437_id(2), pg_temp.p437_id(1), 'organization', pg_temp.p437_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.p437_id(100 + n), 'p437-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM generate_series(1, 4) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.p437_id(201), pg_temp.p437_id(101), 'P437 Admin', 'active', 1),
  (pg_temp.p437_id(202), pg_temp.p437_id(102), 'P437 Sales', 'active', 1),
  (pg_temp.p437_id(203), pg_temp.p437_id(103), 'P437 Curator', 'active', 1),
  (pg_temp.p437_id(204), pg_temp.p437_id(104), 'P437 Outsider', 'active', 1);
-- The chain's published bundles carry no team chat permission for Sales or Curator, so the fixture publishes its own bundle
-- versions: the current Sales/Curator bundle plus the channels each role reads (general+sales, general+admissions).
INSERT INTO platform.role_bundle_versions(id, role, version, status, label, published_at)
  SELECT pg_temp.p437_id(700 + r.n), r.role::platform.business_role, 4350 + r.n, 'draft', 'P437 ' || r.role, NULL
  FROM (VALUES (2, 'sales'), (3, 'curator')) AS r(n, role);
INSERT INTO platform.role_bundle_permissions(bundle_id, bundle_role, permission_key)
  SELECT pg_temp.p437_id(700 + r.n), r.role::platform.business_role, k
  FROM (VALUES (2, 'sales', 'team.chat.general'), (2, 'sales', 'team.chat.sales'),
    (3, 'curator', 'team.chat.general'), (3, 'curator', 'team.chat.admissions')) AS r(n, role, k);
UPDATE platform.role_bundle_versions SET status = 'published', published_at = statement_timestamp()
  WHERE id IN (pg_temp.p437_id(702), pg_temp.p437_id(703));
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.p437_id(300 + a.n), pg_temp.p437_id(1), pg_temp.p437_id(200 + a.n), 'active', a.role::platform.business_role,
    CASE WHEN a.n = 1 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1)
      ELSE pg_temp.p437_id(700 + a.n) END,
    a.role = 'admin'
  FROM (VALUES (1, 'admin'), (2, 'sales'), (3, 'curator')) AS a(n, role);
-- Access runs through custom staff roles: one organization-wide assignment of the fixture bundle per member.
INSERT INTO platform.staff_role_definitions(id, organization_id, label, status, current_bundle_id, draft_permission_keys)
  SELECT pg_temp.p437_id(710 + n), pg_temp.p437_id(1), 'P437 role ' || n, 'active', pg_temp.p437_id(700 + n),
    CASE n WHEN 2 THEN ARRAY['team.chat.general', 'team.chat.sales'] ELSE ARRAY['team.chat.general', 'team.chat.admissions'] END
  FROM generate_series(2, 3) AS n;
INSERT INTO platform.staff_role_bundle_bindings(organization_id, role_id, bundle_id, bundle_version)
  SELECT pg_temp.p437_id(1), pg_temp.p437_id(710 + n), pg_temp.p437_id(700 + n), 4350 + n FROM generate_series(2, 3) AS n;
INSERT INTO platform.staff_role_assignments(organization_id, membership_id, role_id, bundle_id, scope_kind, scope_key)
  SELECT pg_temp.p437_id(1), pg_temp.p437_id(300 + n), pg_temp.p437_id(710 + n), pg_temp.p437_id(700 + n), 'organization', pg_temp.p437_id(1)::TEXT
  FROM generate_series(2, 3) AS n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.p437_id(1), pg_temp.p437_id(300 + n), pg_temp.p437_id(2), 1, 1, TRUE, 'system',
    'P437 synthetic organization scope', pg_temp.p437_id(600 + n)
  FROM generate_series(1, 3) AS n;

-- ---------------------------------------------------------------------------
-- (a) Who may reserve. Admin and Sales read «general» and «sales»; Admin and Curator read «admissions».
-- ---------------------------------------------------------------------------
SELECT pg_temp.p437_assert(
  pg_temp.p437_reserve(101, 'general', 11, pg_temp.p437_file('Договор.pdf', 'application/pdf', 1000, 'pdf')) #>> '{ok,status}' = 'reserved'
  AND pg_temp.p437_reserve(102, 'sales', 12, pg_temp.p437_file('фото.jpg', 'image/jpeg', 1000, 'image')) #>> '{ok,status}' = 'reserved'
  AND pg_temp.p437_reserve(103, 'admissions', 13, pg_temp.p437_file('голос.webm', 'audio/webm', 1000, 'voice', 4000)) #>> '{ok,status}' = 'reserved'
  AND pg_temp.p437_reserve(103, 'general', 14, pg_temp.p437_file('Таблица.xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 1000, 'file')) #>> '{ok,status}' = 'reserved',
  'a member of a channel could not reserve');
SELECT pg_temp.p437_assert(bool_and(r.result ->> 'error' = '42501'),
  'a non-member reached reserve: ' || string_agg(r.label || ' ' || r.result::TEXT, '; ') FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '42501'))
FROM (VALUES
  ('Sales in admissions', pg_temp.p437_reserve(102, 'admissions', 21, pg_temp.p437_file('a.pdf', 'application/pdf', 10, 'pdf'))),
  ('Curator in sales', pg_temp.p437_reserve(103, 'sales', 22, pg_temp.p437_file('a.pdf', 'application/pdf', 10, 'pdf'))),
  ('no membership', pg_temp.p437_reserve(104, 'general', 23, pg_temp.p437_file('a.pdf', 'application/pdf', 10, 'pdf'))),
  ('anon', pg_temp.p437_reserve(0, 'general', 24, pg_temp.p437_file('a.pdf', 'application/pdf', 10, 'pdf'))),
  ('service_role', pg_temp.p437_reserve(-1, 'general', 25, pg_temp.p437_file('a.pdf', 'application/pdf', 10, 'pdf'))),
  ('unknown channel', pg_temp.p437_reserve(101, 'executive', 26, pg_temp.p437_file('a.pdf', 'application/pdf', 10, 'pdf')))
) AS r(label, result);
SELECT pg_temp.p437_assert((SELECT count(*) FROM platform.team_chat_attachments) = 4, 'a refused reserve wrote a row');
SELECT pg_temp.p437_assert(
  (SELECT object_name ~ '^[0-9a-f]{2}/[0-9a-f]{62}$' AND count(*) OVER () = 4 FROM platform.team_chat_attachments LIMIT 1),
  'the database did not name the object itself');

-- ---------------------------------------------------------------------------
-- (b) Limits.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p437_assert(bool_and(r.result ->> 'error' = '22023'),
  'invalid input was not refused with 22023: ' || string_agg(r.label || ' ' || r.result::TEXT, '; ') FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '22023'))
FROM (VALUES
  ('over the size limit', pg_temp.p437_reserve(101, 'general', 31, pg_temp.p437_file('a.pdf', 'application/pdf', 26214401, 'pdf'))),
  ('zero bytes', pg_temp.p437_reserve(101, 'general', 32, pg_temp.p437_file('a.pdf', 'application/pdf', 0, 'pdf'))),
  ('fractional size', pg_temp.p437_reserve(101, 'general', 33, jsonb_set(pg_temp.p437_file('a.pdf', 'application/pdf', 5, 'pdf'), '{byteSize}', '5.5'))),
  ('executable type', pg_temp.p437_reserve(101, 'general', 34, pg_temp.p437_file('a.exe', 'application/x-msdownload', 100, 'file'))),
  ('html type', pg_temp.p437_reserve(101, 'general', 35, pg_temp.p437_file('a.html', 'text/html', 100, 'file'))),
  ('type with parameters', pg_temp.p437_reserve(101, 'general', 36, pg_temp.p437_file('a.webm', 'audio/webm;codecs=opus', 100, 'voice', 1000))),
  ('png called pdf', pg_temp.p437_reserve(101, 'general', 37, pg_temp.p437_file('a.png', 'image/png', 100, 'pdf'))),
  ('pdf called file', pg_temp.p437_reserve(101, 'general', 38, pg_temp.p437_file('a.pdf', 'application/pdf', 100, 'file'))),
  ('photo called file', pg_temp.p437_reserve(101, 'general', 39, pg_temp.p437_file('a.png', 'image/png', 100, 'file'))),
  ('voice that is not audio', pg_temp.p437_reserve(101, 'general', 40, pg_temp.p437_file('a.pdf', 'application/pdf', 100, 'voice', 1000))),
  ('voice without a duration', pg_temp.p437_reserve(101, 'general', 41, pg_temp.p437_file('a.webm', 'audio/webm', 100, 'voice'))),
  ('voice over five minutes', pg_temp.p437_reserve(101, 'general', 42, pg_temp.p437_file('a.webm', 'audio/webm', 100, 'voice', 300001))),
  ('voice of zero length', pg_temp.p437_reserve(101, 'general', 43, pg_temp.p437_file('a.webm', 'audio/webm', 100, 'voice', 0))),
  ('duration on a file', pg_temp.p437_reserve(101, 'general', 44, pg_temp.p437_file('a.pdf', 'application/pdf', 100, 'pdf', 1000))),
  ('empty name', pg_temp.p437_reserve(101, 'general', 45, pg_temp.p437_file('   ', 'application/pdf', 100, 'pdf'))),
  ('control character in the name', pg_temp.p437_reserve(101, 'general', 46, pg_temp.p437_file(E'a\nb.pdf', 'application/pdf', 100, 'pdf'))),
  ('name over 200', pg_temp.p437_reserve(101, 'general', 47, pg_temp.p437_file(repeat('я', 201), 'application/pdf', 100, 'pdf'))),
  ('extra key', pg_temp.p437_reserve(101, 'general', 48, pg_temp.p437_file('a.pdf', 'application/pdf', 100, 'pdf') || '{"objectName":"aa/bb"}')),
  ('missing key', pg_temp.p437_reserve(101, 'general', 49, '{"fileName":"a.pdf"}')),
  ('not an object', pg_temp.p437_reserve(101, 'general', 50, '[]'))
) AS r(label, result);
SELECT pg_temp.p437_assert(
  pg_temp.p437_reserve(101, 'general', 51, pg_temp.p437_file('предел.pdf', 'application/pdf', 26214400, 'pdf')) #>> '{ok,status}' = 'reserved'
  AND pg_temp.p437_reserve(101, 'general', 52, pg_temp.p437_file('пять минут.mp4', 'audio/mp4', 100, 'voice', 300000)) #>> '{ok,status}' = 'reserved'
  AND pg_temp.p437_reserve(101, 'general', 53, pg_temp.p437_file('звук.mp3', 'audio/mpeg', 100, 'file')) #>> '{ok,status}' = 'reserved',
  'a value at the limit, or an audio file sent as a file, was refused');
-- The name is trimmed and the same request repeats the same reservation; other input under it conflicts.
SELECT pg_temp.p437_assert(
  pg_temp.p437_reserve(101, 'general', 11, pg_temp.p437_file('Договор.pdf', 'application/pdf', 1000, 'pdf'))
    = pg_temp.p437_reserve(101, 'general', 11, pg_temp.p437_file('Договор.pdf', 'application/pdf', 1000, 'pdf'))
  AND pg_temp.p437_reserve(101, 'general', 11, pg_temp.p437_file('Договор.pdf', 'application/pdf', 1001, 'pdf')) ->> 'error' = '40001'
  AND pg_temp.p437_reserve(101, 'sales', 11, pg_temp.p437_file('Договор.pdf', 'application/pdf', 1000, 'pdf')) ->> 'error' = '40001',
  'a repeated request did not repeat or did not conflict');
SELECT pg_temp.p437_assert((SELECT count(*) FROM platform.team_chat_attachments) = 7, 'the limit probes left rows behind');

-- ---------------------------------------------------------------------------
-- (c) Confirm: service_role only, a clean ClamAV proof, a SHA-256.
-- ---------------------------------------------------------------------------
SELECT a.id AS p437_pdf FROM platform.team_chat_attachments a WHERE a.request_id = pg_temp.p437_id(11) \gset
SELECT pg_temp.p437_assert(bool_and(r.result ->> 'error' = '42501'),
  'a non-service role reached confirm: ' || string_agg(r.label || ' ' || r.result::TEXT, '; ') FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '42501'))
FROM (VALUES
  ('Admin', pg_temp.p437_confirm(pg_temp.p437_id(101)::TEXT, :'p437_pdf', repeat('a', 64), pg_temp.p437_scan())),
  ('Sales', pg_temp.p437_confirm(pg_temp.p437_id(102)::TEXT, :'p437_pdf', repeat('a', 64), pg_temp.p437_scan())),
  ('anon', pg_temp.p437_confirm('anon', :'p437_pdf', repeat('a', 64), pg_temp.p437_scan()))
) AS r(label, result);
SELECT pg_temp.p437_assert(bool_and(r.result ->> 'error' = '22023'),
  'a bad proof was not refused with 22023: ' || string_agg(r.label || ' ' || r.result::TEXT, '; ') FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '22023'))
FROM (VALUES
  ('short hash', pg_temp.p437_confirm('service_role', :'p437_pdf', 'abc', pg_temp.p437_scan())),
  ('upper-case hash', pg_temp.p437_confirm('service_role', :'p437_pdf', repeat('A', 64), pg_temp.p437_scan())),
  ('another engine', pg_temp.p437_confirm('service_role', :'p437_pdf', repeat('a', 64), pg_temp.p437_scan() || '{"engine":"Other"}')),
  ('extra proof key', pg_temp.p437_confirm('service_role', :'p437_pdf', repeat('a', 64), pg_temp.p437_scan() || '{"clean":true}')),
  ('no signature version', pg_temp.p437_confirm('service_role', :'p437_pdf', repeat('a', 64), pg_temp.p437_scan() - 'signatureVersion'))
) AS r(label, result);
SELECT pg_temp.p437_assert((SELECT status FROM platform.team_chat_attachments WHERE id = :'p437_pdf') = 'reserved', 'a refused confirm changed the row');
SELECT pg_temp.p437_assert(
  pg_temp.p437_confirm('service_role', :'p437_pdf', repeat('a', 64), pg_temp.p437_scan()) #>> '{ok,status}' = 'ready'
  AND pg_temp.p437_confirm('service_role', :'p437_pdf', repeat('a', 64), pg_temp.p437_scan()) #>> '{ok,status}' = 'ready'
  AND pg_temp.p437_confirm('service_role', :'p437_pdf', repeat('b', 64), pg_temp.p437_scan()) ->> 'error' = '40001'
  AND pg_temp.p437_confirm('service_role', pg_temp.p437_id(999), repeat('a', 64), pg_temp.p437_scan()) ->> 'error' = 'P0002',
  'confirm did not mark ready, repeat, or refuse another file');
SELECT pg_temp.p437_assert((SELECT scan_engine = 'ClamAV' AND sha256_hex = repeat('a', 64) AND scan_engine_version = '1.4.2'
  FROM platform.team_chat_attachments WHERE id = :'p437_pdf'), 'the scan proof was not stored');

-- ---------------------------------------------------------------------------
-- (d) Post: only own, ready, same-channel, unattached files; the text may be empty only with files.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p437_ready(102, 'sales', 61, pg_temp.p437_file('снимок.png', 'image/png', 5000, 'image')) AS p437_photo,
  pg_temp.p437_ready(103, 'admissions', 62, pg_temp.p437_file('голос.webm', 'audio/webm', 9000, 'voice', 4200)) AS p437_voice,
  pg_temp.p437_ready(101, 'general', 63, pg_temp.p437_file('отчёт.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 9000, 'file')) AS p437_doc \gset
SELECT a.id AS p437_reserved FROM platform.team_chat_attachments a WHERE a.request_id = pg_temp.p437_id(12) \gset
SELECT pg_temp.p437_assert(pg_temp.p437_post(101, 'general', 71, '', NULL) ->> 'error' = '22023'
  AND pg_temp.p437_post(101, 'general', 72, '   ', ARRAY[]::UUID[]) ->> 'error' = '22023',
  'an empty message without files was accepted');
SELECT pg_temp.p437_assert(bool_and(r.result ->> 'error' = r.expected),
  'a bad attachment set was not refused: ' || string_agg(r.label || ' ' || r.result::TEXT, '; ') FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM r.expected))
FROM (VALUES
  ('not ready', pg_temp.p437_post(102, 'sales', 73, '', ARRAY[:'p437_reserved'::UUID]), 'P0002'),
  ('somebody else''s file', pg_temp.p437_post(101, 'sales', 74, '', ARRAY[:'p437_photo'::UUID]), 'P0002'),
  ('another channel', pg_temp.p437_post(102, 'general', 75, '', ARRAY[:'p437_photo'::UUID]), 'P0002'),
  ('unknown id', pg_temp.p437_post(101, 'general', 76, '', ARRAY[pg_temp.p437_id(998)]), 'P0002'),
  ('duplicate ids', pg_temp.p437_post(101, 'general', 77, '', ARRAY[:'p437_doc'::UUID, :'p437_doc'::UUID]), '22023'),
  ('six files', pg_temp.p437_post(101, 'general', 78, '', ARRAY(SELECT pg_temp.p437_id(900 + n) FROM generate_series(1, 6) AS n)), '22023'),
  ('not an array', pg_temp.p437_call(pg_temp.p437_id(101)::TEXT, format(
    'platform.team_chat_post_v3(%L::UUID, ''general'', %L::UUID, %L::JSONB)', pg_temp.p437_id(1), pg_temp.p437_id(79),
    '{"body":"x","quoteMessageId":null,"mentionedMembershipIds":[],"attachmentIds":"nope"}')), '22023'),
  ('Curator in sales', pg_temp.p437_post(103, 'sales', 80, 'текст', NULL), '42501'),
  ('anon', pg_temp.p437_post(0, 'general', 81, 'текст', NULL), '42501')
) AS r(label, result, expected);
SELECT pg_temp.p437_assert((SELECT count(*) FROM platform.team_chat_messages WHERE organization_id = pg_temp.p437_id(1)) = 0,
  'a refused post left a message');
-- A file-only message from the author, a text with a file, and a plain text through v3 that equals v2's receipt.
SELECT pg_temp.p437_post(102, 'sales', 82, '', ARRAY[:'p437_photo'::UUID]) AS p437_post_photo,
  pg_temp.p437_post(103, 'admissions', 83, 'Запись разговора', ARRAY[:'p437_voice'::UUID]) AS p437_post_voice,
  pg_temp.p437_post(101, 'general', 84, 'Смотрите', ARRAY[:'p437_pdf'::UUID, :'p437_doc'::UUID]) AS p437_post_two \gset
SELECT pg_temp.p437_assert(:'p437_post_photo'::JSONB ? 'ok' AND :'p437_post_voice'::JSONB ? 'ok' AND :'p437_post_two'::JSONB ? 'ok',
  'a valid message with files was refused: ' || :'p437_post_photo' || :'p437_post_voice' || :'p437_post_two');
SELECT pg_temp.p437_assert(
  (SELECT count(*) FROM platform.team_chat_attachments WHERE status = 'attached') = 4
  AND (SELECT has_attachments AND body = '' FROM platform.team_chat_messages WHERE id = (:'p437_post_photo'::JSONB #>> '{ok,messageId}')::UUID)
  AND pg_temp.p437_post(102, 'sales', 82, '', ARRAY[:'p437_photo'::UUID]) = :'p437_post_photo'::JSONB
  AND pg_temp.p437_post(102, 'sales', 82, 'другой текст', ARRAY[:'p437_photo'::UUID]) ->> 'error' = '40001',
  'attachments were not attached once, or the receipt did not repeat');
SELECT pg_temp.p437_assert(pg_temp.p437_post(101, 'general', 85, 'ещё раз', ARRAY[:'p437_doc'::UUID]) ->> 'error' = 'P0002',
  'one file was attached to two messages');
SELECT pg_temp.p437_post(102, 'sales', 86, 'просто текст', NULL) AS p437_plain \gset
SELECT pg_temp.p437_call(pg_temp.p437_id(102)::TEXT, format('platform.team_chat_post_v2(%L::UUID, ''sales'', %L::UUID, %L::JSONB)',
  pg_temp.p437_id(1), pg_temp.p437_id(86), '{"body":"просто текст","quoteMessageId":null,"mentionedMembershipIds":[]}')) AS p437_plain_v2 \gset
SELECT pg_temp.p437_assert(:'p437_plain'::JSONB = :'p437_plain_v2'::JSONB AND :'p437_plain'::JSONB ? 'ok',
  'post_v3 without files does not share the post_v2 receipt: ' || :'p437_plain' || :'p437_plain_v2');

-- ---------------------------------------------------------------------------
-- (e) Reads and downloads.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p437_assert(
  (SELECT jsonb_array_length(m -> 'attachments') = 1 AND m #>> '{attachments,0,kind}' = 'image'
    AND m #>> '{attachments,0,fileName}' = 'снимок.png' AND (m #>> '{attachments,0,byteSize}')::BIGINT = 5000
    AND NOT (m -> 'attachments' -> 0) ?| ARRAY['objectName', 'sha256', 'bucketId']
   FROM jsonb_array_elements(pg_temp.p437_timeline(101, 'sales') #> '{ok,messages}') m WHERE m ->> 'body' = '' LIMIT 1),
  'the sales timeline lost the photo or leaked a storage name');
SELECT pg_temp.p437_assert(
  (SELECT m #>> '{attachments,0,durationMs}' = '4200' AND m #>> '{attachments,0,kind}' = 'voice'
   FROM jsonb_array_elements(pg_temp.p437_timeline(103, 'admissions') #> '{ok,messages}') m LIMIT 1)
  AND (SELECT jsonb_array_length(m -> 'attachments') = 2
   FROM jsonb_array_elements(pg_temp.p437_timeline(103, 'general') #> '{ok,messages}') m WHERE m ->> 'body' = 'Смотрите'),
  'the voice duration or the two files of one message did not come through');
SELECT pg_temp.p437_assert(
  pg_temp.p437_timeline(103, 'sales') ->> 'error' = '42501' AND pg_temp.p437_timeline(102, 'admissions') ->> 'error' = '42501'
  AND pg_temp.p437_timeline(104, 'general') ->> 'error' = '42501',
  'a non-member read a channel timeline');
SELECT pg_temp.p437_assert(bool_and(
  CASE WHEN r.allowed THEN r.result #>> '{ok,bucketId}' = 'platform-team-chat-files' AND r.result #>> '{ok,objectName}' ~ '^[0-9a-f]{2}/[0-9a-f]{62}$'
    AND (r.result #>> '{ok,expiresInSeconds}')::INTEGER = 60
  ELSE r.result ->> 'error' = '42501' END),
  'download authorisation is wrong: ' || string_agg(r.label || ' ' || r.result::TEXT, '; '))
FROM (VALUES
  ('Sales downloads a sales photo', pg_temp.p437_download(102, :'p437_photo'), TRUE),
  ('Admin downloads a sales photo', pg_temp.p437_download(101, :'p437_photo'), TRUE),
  ('Curator downloads the shared pdf', pg_temp.p437_download(103, :'p437_pdf'), TRUE),
  ('Curator downloads a voice note of admissions', pg_temp.p437_download(103, :'p437_voice'), TRUE),
  ('Curator cannot download a sales photo', pg_temp.p437_download(103, :'p437_photo'), FALSE),
  ('Sales cannot download an admissions voice note', pg_temp.p437_download(102, :'p437_voice'), FALSE),
  ('no membership', pg_temp.p437_download(104, :'p437_pdf'), FALSE),
  ('anon', pg_temp.p437_download(0, :'p437_pdf'), FALSE),
  ('service_role', pg_temp.p437_download(-1, :'p437_pdf'), FALSE),
  ('unknown id looks like a forbidden one', pg_temp.p437_download(102, pg_temp.p437_id(997)), FALSE)
) AS r(label, result, allowed);
SELECT pg_temp.p437_assert(pg_temp.p437_download(102, :'p437_reserved') ->> 'error' = 'P0002'
  AND pg_temp.p437_download(101, :'p437_reserved') ->> 'error' = 'P0002', 'an unattached file was downloadable');
-- A deleted message hides its files and refuses their download.
SELECT pg_temp.p437_call(pg_temp.p437_id(102)::TEXT, format('platform.team_chat_command(%L::UUID, ''sales'', %L::UUID, %L::JSONB)',
  pg_temp.p437_id(1), pg_temp.p437_id(87), jsonb_build_object('operation', 'delete',
    'messageId', :'p437_post_photo'::JSONB #>> '{ok,messageId}', 'expectedVersion', '1'))) AS p437_deleted \gset
SELECT pg_temp.p437_assert(:'p437_deleted'::JSONB ? 'ok', 'the author could not delete a message with a file: ' || :'p437_deleted');
SELECT pg_temp.p437_assert(
  pg_temp.p437_download(102, :'p437_photo') ->> 'error' = 'P0002'
  AND (SELECT bool_and(jsonb_array_length(m -> 'attachments') = 0) FROM jsonb_array_elements(pg_temp.p437_timeline(101, 'sales') #> '{ok,messages}') m
    WHERE m ->> 'deletedAt' IS NOT NULL),
  'a deleted message still shows or serves its file');

-- ---------------------------------------------------------------------------
-- Quota: unattached uploads of one person are bounded per hour.
-- ---------------------------------------------------------------------------
SELECT count(*) AS p437_open_before FROM platform.team_chat_attachments
  WHERE uploader_membership_id = pg_temp.p437_id(301) AND status <> 'attached' \gset
SELECT pg_temp.p437_assert(bool_and(r.result ? 'ok'), 'a reserve below the quota was refused')
FROM (SELECT pg_temp.p437_reserve(101, 'general', 1000 + n, pg_temp.p437_file('q' || n || '.txt', 'text/plain', 10, 'file')) AS result
  FROM generate_series(1, 40 - :p437_open_before::INTEGER) AS n) r;
SELECT pg_temp.p437_assert(pg_temp.p437_reserve(101, 'general', 1100, pg_temp.p437_file('q.txt', 'text/plain', 10, 'file')) ->> 'error' = '53400',
  'the hourly quota of open uploads did not stop the 41st');
SELECT pg_temp.p437_assert(pg_temp.p437_reserve(101, 'general', 11, pg_temp.p437_file('Договор.pdf', 'application/pdf', 1000, 'pdf')) ? 'ok',
  'a repeated request must not hit the quota');

-- ---------------------------------------------------------------------------
-- (f) Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p437_assert(bool_and(NOT has_table_privilege(r.role, 'platform.team_chat_attachments', p.priv)),
  'a client role holds a table privilege on the attachments table')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(role)
CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(priv);
SELECT pg_temp.p437_assert(c.relrowsecurity AND c.relforcerowsecurity
    AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'platform' AND p.tablename = c.relname),
  c.relname || ' lost forced RLS or gained a policy')
FROM pg_class c WHERE c.oid = 'platform.team_chat_attachments'::REGCLASS;
SELECT pg_temp.p437_assert(
  pg_temp.p437_call(pg_temp.p437_id(101)::TEXT, '(SELECT count(*) FROM platform.team_chat_attachments)') ->> 'error' = '42501'
  AND pg_temp.p437_call('service_role', '(SELECT count(*) FROM platform.team_chat_attachments)') ->> 'error' = '42501',
  'a direct table read was not refused');
SELECT pg_temp.p437_assert(bool_and(p.proconfig = ARRAY['search_path=""'] AND pg_get_userbyid(p.proowner) = 'postgres'
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('public', p.oid, 'EXECUTE')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (p.proname <> 'team_chat_attachment_confirm_v1')
    AND has_function_privilege('service_role', p.oid, 'EXECUTE') = (p.proname = 'team_chat_attachment_confirm_v1')
    AND p.prosecdef) AND count(*) = 4,
  'a 437 function lost its search_path, definer or grants')
FROM pg_proc p
WHERE p.oid IN ('platform.team_chat_attachment_reserve_v1(uuid,text,uuid,jsonb)'::regprocedure,
  'platform.team_chat_attachment_confirm_v1(uuid,text,jsonb)'::regprocedure,
  'platform.team_chat_post_v3(uuid,text,uuid,jsonb)'::regprocedure,
  'platform.team_chat_attachment_download_v1(uuid,uuid)'::regprocedure);
SELECT pg_temp.p437_assert(
  NOT has_function_privilege('authenticated', 'platform_private.team_chat_attachment_json(platform.team_chat_attachments)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.team_chat_attachment_json(platform.team_chat_attachments)', 'EXECUTE'),
  'the attachment json helper is callable by a client role');
SELECT pg_temp.p437_assert(EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'platform-team-chat-files' AND NOT b.public
    AND b.file_size_limit = 26214400 AND cardinality(b.allowed_mime_types) = 18 AND NOT 'text/html' = ANY (b.allowed_mime_types))
  AND EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
    AND p.policyname = 'team_chat_files_server_only' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL'),
  'the bucket is not private, limited or guarded by its restrictive policy');
SELECT pg_temp.p437_assert((SELECT count(*) FROM pg_constraint WHERE conrelid = 'platform.team_chat_messages'::REGCLASS AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%btrim(body)%') = 1, 'the message body check was duplicated or lost');

SELECT 'A437_TEAM_CHAT_ATTACHMENTS_SUITE_PASSED' AS p437_suite_marker;

ROLLBACK;
