\set ON_ERROR_STOP on
-- Boundary suite for migration 469 «Договор из карточки лида» (владелец 26.12.2026). The runner invokes it right after 469,
-- matched by name so a renumbering keeps the hook. Proven here:
--   (a) the seeded folder sales.contract_template starts empty (NULL), then gives the freshest ready and clean .docx that
--       lies DIRECTLY in it, with its parts;
--   (b) an archived or deleted file, a non-docx, an unscanned or over-limit upload and a file in a subfolder are ignored;
--   (c) only a member who can read that very lead gets the template: the system admin and a member with lead.read; a member
--       without it, another organization's admin, a student, anon and service_role are refused;
--   (d) the seed function is not callable by a signed-in member.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $a469_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a469_auth_role$;

CREATE FUNCTION pg_temp.a469_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a469_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A469: %', message; END IF;
END
$$;
-- user 0 = anon, -1 = service_role, otherwise the auth user number. Returns {ok} or {error, message}.
CREATE FUNCTION pg_temp.a469_call(p_user INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_user IN (0, -1) THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', CASE p_user WHEN 0 THEN 'anon' ELSE 'service_role' END)::TEXT, TRUE);
      EXECUTE format('SET LOCAL ROLE %I', CASE p_user WHEN 0 THEN 'anon' ELSE 'service_role' END);
    ELSE
      PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
        'user_id', pg_temp.a469_id(p_user), 'claims', jsonb_build_object('sub', pg_temp.a469_id(p_user), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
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
CREATE FUNCTION pg_temp.a469_get(p_user INTEGER, p_org INTEGER DEFAULT 1, p_lead INTEGER DEFAULT 801) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a469_call(p_user, format('SELECT platform.contract_template_v1(%L::UUID, %L::UUID)', pg_temp.a469_id(p_org), pg_temp.a469_id(p_lead)))
$$;

SELECT 'A469_CONTRACT_TEMPLATE_SUITE_START' AS a469_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: system admin 101, sales 102 (role with lead.read), member 103 (communication.read.full only),
-- student 106. Organization 2: admin 104. Lead 801 of organization 1.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES
  (pg_temp.a469_id(1), 'A469 Fictional organization one'),
  (pg_temp.a469_id(2), 'A469 Fictional organization two');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a469_id(10 + n), pg_temp.a469_id(n), 'organization', pg_temp.a469_id(n), 1 FROM generate_series(1, 2) AS n;
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.a469_id(100 + n), 'a469-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 3, 4, 6]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a469_id(200 + n), pg_temp.a469_id(100 + n), 'A469 Person ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 3, 4, 6]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a469_id(300 + a.n), pg_temp.a469_id(a.org), pg_temp.a469_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 1, 'admin'), (2, 1, 'sales'), (3, 1, 'sales'), (4, 2, 'admin'), (6, 1, 'student')) AS a(n, org, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a469_id(a.org), pg_temp.a469_id(300 + a.n), pg_temp.a469_id(10 + a.org), 1, 1, TRUE, 'system',
    'A469 synthetic organization scope', pg_temp.a469_id(600 + a.n)
  FROM (VALUES (1, 1), (2, 1), (3, 1), (4, 2)) AS a(n, org);
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone)
  VALUES (pg_temp.a469_id(701), pg_temp.a469_id(1), 'A469 Applicant', 'a469 applicant', '+996000469001', '+996000469001');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  VALUES (pg_temp.a469_id(801), pg_temp.a469_id(1), pg_temp.a469_id(701), pg_temp.a469_id(301), 'new', 'manual', 'open');
GRANT EXECUTE ON FUNCTION pg_temp.a469_id(INTEGER) TO authenticated, service_role, anon;
SELECT set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a469_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a469_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
SET LOCAL ROLE authenticated;
DO $a469_roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (702, 302, 781, 'A469 sales', '["lead.read"]'::JSONB),
    (703, 303, 791, 'A469 chat only', '["communication.read.full"]'::JSONB)) AS v(role_id, member, rq, label, keys)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.a469_id(1), pg_temp.a469_id(r.role_id), 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'Migration 469 synthetic role', 'permissionKeys', r.keys),
      'A469 create role', pg_temp.a469_id(r.rq));
    published := platform.staff_role_publish(pg_temp.a469_id(1), pg_temp.a469_id(r.role_id), 1,
      platform.staff_role_impact(pg_temp.a469_id(1), pg_temp.a469_id(r.role_id), 1) ->> 'impactFingerprint',
      'A469 publish role', pg_temp.a469_id(r.rq + 1));
    PERFORM platform.staff_role_assignments_save(pg_temp.a469_id(1), pg_temp.a469_id(r.member), 1,
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a469_id(r.role_id), 'scope',
        jsonb_build_object('kind', 'organization', 'key', pg_temp.a469_id(1), 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a469_id(r.role_id), 'roleVersion', 2,
        'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'A469 grant', pg_temp.a469_id(r.rq + 2));
  END LOOP;
END
$a469_roles$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);

SELECT platform_private.contract_template_seed_v1() AS a469_seeded \gset
SELECT id AS a469_folder FROM platform_private.kb_nodes WHERE source_key = 'sales.contract_template' AND organization_id = pg_temp.a469_id(1) \gset

-- (a) nothing yet
SELECT pg_temp.a469_assert(pg_temp.a469_get(101) = '{"ok": null}'::JSONB, 'an empty folder gives NULL: ' || pg_temp.a469_get(101)::TEXT);

-- Blobs: 901 the template (ready, clean), 902 another clean file, 903 not scanned, 904 over 5 MB, 905 in the subfolder.
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
VALUES
  (pg_temp.a469_id(901), pg_temp.a469_id(1), 'internal', repeat('a', 64), 1000, pg_temp.a469_id(301), 'ready', 'clean'),
  (pg_temp.a469_id(902), pg_temp.a469_id(1), 'internal', repeat('b', 64), 2000, pg_temp.a469_id(301), 'ready', 'clean'),
  (pg_temp.a469_id(903), pg_temp.a469_id(1), 'internal', repeat('c', 64), 1000, pg_temp.a469_id(301), 'uploading', 'pending'),
  (pg_temp.a469_id(904), pg_temp.a469_id(1), 'internal', repeat('d', 64), 5242881, pg_temp.a469_id(301), 'ready', 'clean');
INSERT INTO platform_private.kb_blob_parts(blob_id, part_index, byte_size, sha256)
  VALUES (pg_temp.a469_id(901), 0, 1000, repeat('a', 64)), (pg_temp.a469_id(902), 0, 2000, repeat('b', 64));

CREATE FUNCTION pg_temp.a469_node(p_n INTEGER, p_parent UUID, p_kind TEXT, p_title TEXT, p_blob INTEGER, p_minutes INTEGER)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, blob_id, updated_by, updated_at)
  VALUES (pg_temp.a469_id(p_n), pg_temp.a469_id(1), 'internal', p_parent, p_kind, p_title,
    CASE WHEN p_blob IS NULL THEN NULL ELSE pg_temp.a469_id(p_blob) END, pg_temp.a469_id(301),
    statement_timestamp() + make_interval(mins => p_minutes))
$$;
SELECT pg_temp.a469_node(401, :'a469_folder', 'file', 'Старый шаблон.docx', 901, 1);
SELECT pg_temp.a469_assert((pg_temp.a469_get(101) #>> '{ok,title}') = 'Старый шаблон.docx', 'the only docx is the template');
SELECT pg_temp.a469_node(402, :'a469_folder', 'file', 'Новый шаблон.DOCX', 902, 2);
SELECT pg_temp.a469_node(403, :'a469_folder', 'file', 'Скан.pdf', 901, 9);
SELECT pg_temp.a469_node(404, :'a469_folder', 'file', 'Не проверен.docx', 903, 9);
SELECT pg_temp.a469_node(405, :'a469_folder', 'file', 'Слишком большой.docx', 904, 9);
SELECT pg_temp.a469_node(406, :'a469_folder', 'folder', 'Архив версий', NULL, 9);
SELECT pg_temp.a469_node(407, pg_temp.a469_id(406), 'file', 'Во вложенной.docx', 901, 9);
SELECT pg_temp.a469_node(408, :'a469_folder', 'file', 'В архиве.docx', 901, 9);
SELECT pg_temp.a469_node(409, :'a469_folder', 'file', 'Удалённый.docx', 901, 9);
UPDATE platform_private.kb_nodes SET archived_at = now(), version = version + 1 WHERE id = pg_temp.a469_id(408);
UPDATE platform_private.kb_nodes SET deleted_at = now(), version = version + 1 WHERE id = pg_temp.a469_id(409);

-- (a) + (b) the freshest .docx directly in the folder, with its parts
SELECT pg_temp.a469_get(101) AS a469_admin \gset
SELECT pg_temp.a469_assert((:'a469_admin'::JSONB #>> '{ok,title}') = 'Новый шаблон.DOCX', 'the freshest direct docx wins: ' || :'a469_admin');
SELECT pg_temp.a469_assert((:'a469_admin'::JSONB #>> '{ok,blob,id}') = pg_temp.a469_id(902)::TEXT
  AND (:'a469_admin'::JSONB #>> '{ok,blob,state}') = 'ready'
  AND jsonb_array_length(:'a469_admin'::JSONB #> '{ok,blob,parts}') = 1, 'with the blob and its part: ' || :'a469_admin');

-- (c) who can
SELECT pg_temp.a469_assert(pg_temp.a469_get(102) = :'a469_admin'::JSONB, 'a member who reads the lead gets the same template');
SELECT pg_temp.a469_assert(pg_temp.a469_get(u) ->> 'error' = '42501', 'refused user ' || u || ': ' || pg_temp.a469_get(u)::TEXT)
  FROM unnest(ARRAY[103, 104, 106, 0, -1]) AS u;
SELECT pg_temp.a469_assert(pg_temp.a469_get(101, 2) ->> 'error' = '42501', 'no template for the lead of another organization');
SELECT pg_temp.a469_assert(pg_temp.a469_get(104, 2) ->> 'error' = '42501', 'another organization cannot borrow this lead');
SELECT pg_temp.a469_assert(pg_temp.a469_get(101, 1, 999) ->> 'error' = '42501', 'an unknown lead is refused');

-- (d) the seed is not a command for staff
SELECT pg_temp.a469_assert(pg_temp.a469_call(101, 'SELECT to_jsonb(platform_private.contract_template_seed_v1())') ->> 'error' = '42501',
  'a signed-in member cannot run the seed');

SELECT 'A469_CONTRACT_TEMPLATE_SUITE_PASSED' AS a469_suite_marker;
ROLLBACK;
