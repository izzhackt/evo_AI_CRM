\set ON_ERROR_STOP on
-- Boundary suite for migration 389 «История» дела называет автора и показывает документы с названием и временем. Runs on the real
-- chain right after 389 inside one transaction that is rolled back. Synthetic data only; no provider, no real person.
--
-- Proves:
--  1. the reader of the case's documents (the administrator, a role with document.read.full) gets on every document event a
--     `document_detail` with the time of the event, the title of the slot as the «Документы» tab names it (custom label, else the
--     requirement's label) and the review decision (allowlisted, review events only), and an
--     `author`: staff with the profile name, «student» without a name for a student member, «system» for automation, NULL for
--     a user without a membership in the organisation; a name with a control character comes as null; occurred_at of a
--     document event stays null (the previous app requires it);
--  2. the case reader WITHOUT document.read.full gets the document events exactly as before 389: the same six keys, no time,
--     no author, no title, no decision, none of the titles or names anywhere in the answer; the other events still carry
--     their author for this reader; another case's document event never shows; paging by two gives the same events;
--  3. the knowledge-base export (203, page «История дела») stays what it was before 389: the history events without
--     `payment_detail`, `author` and `document_detail`, no staff name and no document title anywhere in the export;
--  4. posture: SECURITY DEFINER, empty search_path, the history read open to `authenticated` only, the export closed; the
--     bodies carry the checked fragments exactly once.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A389_CASE_HISTORY_AUTHOR_DOCUMENTS_SUITE_START

DO $r$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END $r$;

CREATE FUNCTION pg_temp.id(n BIGINT) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('389e0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID $$;
GRANT EXECUTE ON FUNCTION pg_temp.id(BIGINT) TO authenticated;

CREATE TEMP TABLE chk(label TEXT, ok BOOLEAN, detail TEXT);
GRANT SELECT, INSERT ON chk TO authenticated;
CREATE FUNCTION pg_temp.ok(p_label TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT '') RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO chk VALUES (p_label, COALESCE(p_ok, FALSE), p_detail);
  IF p_ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'T389 CHECK FAILED: % (%)', p_label, p_detail; END IF;
END $$;

-- run a statement as another identity, answer its single text value ('ERR sqlstate:message' on failure)
CREATE FUNCTION pg_temp.run_as(p_claims TEXT, p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE answer TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN EXECUTE p_sql INTO answer; EXCEPTION WHEN OTHERS THEN answer := 'ERR ' || SQLSTATE || ':' || SQLERRM; END;
  RESET ROLE;
  RETURN answer;
END $$;

-- ---------------------------------------------------------------- actors (modelled on the 376 suite)
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.id(1), 'T389 Fictional organization'), (pg_temp.id(2), 'T389 Second organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  (pg_temp.id(101), 't389-admin@example.invalid', '{}'), (pg_temp.id(102), 't389-docs@example.invalid', '{}'),
  (pg_temp.id(103), 't389-nodocs@example.invalid', '{}'), (pg_temp.id(104), 't389-student@example.invalid', '{}'),
  (pg_temp.id(105), 't389-badname@example.invalid', '{}'), (pg_temp.id(120), 't389-other-admin@example.invalid', '{}');
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.id(201), pg_temp.id(101), 'T389 Admin', 'active', 1), (pg_temp.id(202), pg_temp.id(102), 'T389 Document reader', 'active', 1),
  (pg_temp.id(203), pg_temp.id(103), 'T389 Case reader', 'active', 1), (pg_temp.id(204), pg_temp.id(104), 'T389 Student Person', 'active', 1),
  (pg_temp.id(205), pg_temp.id(105), E'T389 Bad' || chr(10) || 'name', 'active', 1), (pg_temp.id(220), pg_temp.id(120), 'T389 Other admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id) VALUES
  (pg_temp.id(301), pg_temp.id(1), pg_temp.id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1)),
  (pg_temp.id(302), pg_temp.id(1), pg_temp.id(202), 'active', NULL, NULL),
  (pg_temp.id(303), pg_temp.id(1), pg_temp.id(203), 'active', NULL, NULL),
  (pg_temp.id(305), pg_temp.id(1), pg_temp.id(205), 'active', NULL, NULL),
  (pg_temp.id(320), pg_temp.id(2), pg_temp.id(220), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.id(301), pg_temp.id(320));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.id(401), pg_temp.id(1), 'organization', pg_temp.id(1), 1), (pg_temp.id(402), pg_temp.id(2), 'organization', pg_temp.id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.id(1), pg_temp.id(301), pg_temp.id(401), 1, 1, TRUE, 'system', 'T389 scope', pg_temp.id(601)),
  (pg_temp.id(2), pg_temp.id(320), pg_temp.id(402), 1, 1, TRUE, 'system', 'T389 scope', pg_temp.id(602));

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.id(101),
  'claims', jsonb_build_object('sub', pg_temp.id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS admin_claims \gset
SET LOCAL request.jwt.claims TO :'admin_claims';
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE bundles(role_id UUID, bundle_id UUID);
GRANT SELECT, INSERT ON bundles TO authenticated;
DO $roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (pg_temp.id(1101), 'T389 Document reader', '["case.read.full","case.read.summary","case.workflow.read","client.read","document.read.full"]'::JSONB, 1100),
    (pg_temp.id(1102), 'T389 Case reader',     '["case.read.full","case.read.summary","case.workflow.read","client.read"]'::JSONB, 1110)) AS t(role_id, label, keys, base)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'T389 synthetic role', 'permissionKeys', r.keys), 'T389 create role', pg_temp.id(r.base + 1));
    published := platform.staff_role_publish(pg_temp.id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.id(1), r.role_id, 1) ->> 'impactFingerprint', 'T389 publish role', pg_temp.id(r.base + 2));
    INSERT INTO bundles VALUES (r.role_id, (published ->> 'bundleId')::UUID);
  END LOOP;
END $roles$;
DO $assign$
DECLARE m BIGINT; r UUID;
BEGIN
  FOR m, r IN SELECT * FROM (VALUES (302::BIGINT, pg_temp.id(1101)), (303::BIGINT, pg_temp.id(1102))) AS t(m, r) LOOP
    PERFORM platform.staff_role_assignments_save(pg_temp.id(1), pg_temp.id(m),
      (SELECT p.access_version FROM platform.profiles p JOIN platform.organization_memberships mm ON mm.profile_id = p.id WHERE mm.id = pg_temp.id(m)),
      jsonb_build_array(jsonb_build_object('roleId', r, 'scope', jsonb_build_object('kind', 'organization', 'key', pg_temp.id(1), 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', r, 'roleVersion', 2, 'bundleId', (SELECT b.bundle_id FROM bundles b WHERE b.role_id = r), 'bundleVersion', 1)),
      'T389 grant', pg_temp.id(2000 + m));
  END LOOP;
END $assign$;
RESET ROLE;

CREATE TEMP TABLE claims AS
SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT AS c
FROM generate_series(1, 3) AS n;
INSERT INTO claims SELECT 20, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.id(120),
  'claims', jsonb_build_object('sub', pg_temp.id(120), 'role', 'authenticated'))) -> 'claims')::TEXT;
GRANT SELECT ON claims TO authenticated;
-- 1 = system admin, 2 = case reader WITH document.read.full, 3 = case reader WITHOUT it, 20 = admin of another organization

-- ---------------------------------------------------------------- data (replica: skips business triggers, keeps CHECKs and FKs)
SET LOCAL session_replication_role = replica;
-- a student member of the organisation (role student): only an author of audit rows here
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id) VALUES
  (pg_temp.id(304), pg_temp.id(1), pg_temp.id(204), 'active', 'student',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1));
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id, source_key, student_display_name, target_country, target_degree, state,
  handoff_at, current_scope_id, current_scope_version, created_at, updated_at) VALUES
  (pg_temp.id(4001), pg_temp.id(1), pg_temp.id(302), pg_temp.id(302), 't389:case:1', 'T389 Student One', 'China', 'Bachelor', 'active', TIMESTAMPTZ '2026-09-15 00:00:00+00', pg_temp.id(401), 1, TIMESTAMPTZ '2026-09-02 00:00:00+00', TIMESTAMPTZ '2026-10-02 00:00:00+00'),
  (pg_temp.id(4002), pg_temp.id(1), pg_temp.id(302), pg_temp.id(302), 't389:case:2', 'T389 Student Two', 'China', 'Bachelor', 'active', TIMESTAMPTZ '2026-09-15 00:00:00+00', pg_temp.id(401), 1, TIMESTAMPTZ '2026-09-02 00:00:00+00', TIMESTAMPTZ '2026-10-02 00:00:00+00');
INSERT INTO platform.document_requirements (id, organization_id, target_country, target_degree, program_direction, checklist_version,
  requirement_key, label, instructions, created_by_membership_id) VALUES
  (pg_temp.id(801), pg_temp.id(1), 'China', 'bachelor', 'CN', 1, 't389_passport', 'Загранпаспорт', 'T389 synthetic', pg_temp.id(301));
-- 821 = requirement slot without its own label (title from the requirement); 822 = custom «Аттестат»; 823 = custom «Справка»
-- (the table itself refuses a label with a control character, so the read's own text check has nothing to catch here);
-- 824 = a slot of case 2
INSERT INTO platform.document_slots(id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label, created_by_membership_id) VALUES
  (pg_temp.id(821), pg_temp.id(1), pg_temp.id(4001), pg_temp.id(801), 'baseline', NULL, 'T389 synthetic', pg_temp.id(301)),
  (pg_temp.id(822), pg_temp.id(1), pg_temp.id(4001), NULL, 'custom', 'Аттестат', 'T389 synthetic', pg_temp.id(301)),
  (pg_temp.id(823), pg_temp.id(1), pg_temp.id(4001), NULL, 'custom', 'Справка', 'T389 synthetic', pg_temp.id(301)),
  (pg_temp.id(824), pg_temp.id(1), pg_temp.id(4002), NULL, 'custom', 'Чужой документ', 'T389 synthetic', pg_temp.id(301));
-- 825 = a custom slot of case 1 that staff removed (its title stays on the removed slot)
INSERT INTO platform.document_slots(id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label, created_by_membership_id,
  removed_at, removed_by_membership_id, removal_reason) VALUES
  (pg_temp.id(825), pg_temp.id(1), pg_temp.id(4001), NULL, 'custom', 'Старый пункт', 'T389 synthetic', pg_temp.id(301),
    TIMESTAMPTZ '2026-10-08 10:00:00+00', pg_temp.id(302), 'T389 не нужен');
INSERT INTO platform.document_versions(id, organization_id, student_case_id, document_slot_id, version_no, original_filename, declared_mime_type,
  byte_size, sha256_hex, ingest_evidence_ref, submitted_by_membership_id) VALUES
  (pg_temp.id(921), pg_temp.id(1), pg_temp.id(4001), pg_temp.id(821), 1, 'a.pdf', 'application/pdf', 128, repeat('a', 64), 't389-synthetic', pg_temp.id(301)),
  (pg_temp.id(922), pg_temp.id(1), pg_temp.id(4001), pg_temp.id(822), 1, 'b.pdf', 'application/pdf', 128, repeat('b', 64), 't389-synthetic', pg_temp.id(301)),
  (pg_temp.id(923), pg_temp.id(1), pg_temp.id(4001), pg_temp.id(823), 1, 'c.pdf', 'application/pdf', 128, repeat('c', 64), 't389-synthetic', pg_temp.id(301)),
  (pg_temp.id(924), pg_temp.id(1), pg_temp.id(4002), pg_temp.id(824), 1, 'd.pdf', 'application/pdf', 128, repeat('d', 64), 't389-synthetic', pg_temp.id(301));
-- the audit rows: n, actor kind, membership, profile, action, resource, decision, time
INSERT INTO platform.audit_events(id, organization_id, actor_kind, actor_membership_id, actor_profile_id, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id, created_at)
SELECT pg_temp.id(9800 + a.n), pg_temp.id(1), a.kind::platform.audit_actor_kind, a.membership, a.profile, 't389:fixture', a.action, a.rtype, a.rid,
  NULL, CASE WHEN a.decision IS NULL THEN '{}'::JSONB ELSE jsonb_build_object('decision', a.decision) END, 'T389 fixture', pg_temp.id(9900 + a.n), a.at
FROM (VALUES
  (1, 'system', NULL::UUID, NULL::UUID, 'case.create', 'student_case', pg_temp.id(4001), NULL::TEXT, TIMESTAMPTZ '2026-10-01 09:00:00+00'),
  (2, 'user', pg_temp.id(301), pg_temp.id(201), 'case.curator.set', 'student_case', pg_temp.id(4001), NULL, TIMESTAMPTZ '2026-10-01 10:00:00+00'),
  (3, 'user', NULL, pg_temp.id(201), 'document.slot.custom.create', 'document_slot', pg_temp.id(822), NULL, TIMESTAMPTZ '2026-10-02 10:00:00+00'),
  (4, 'service', NULL, NULL, 'document.validation.attest', 'document_version', pg_temp.id(921), NULL, TIMESTAMPTZ '2026-10-03 09:00:00+00'),
  (5, 'user', pg_temp.id(302), pg_temp.id(202), 'document.version.review', 'document_version', pg_temp.id(921), 'approved', TIMESTAMPTZ '2026-10-03 10:00:00+00'),
  (6, 'user', NULL, pg_temp.id(204), 'document.version.review', 'document_version', pg_temp.id(922), 'correction_required', TIMESTAMPTZ '2026-10-04 10:00:00+00'),
  (7, 'user', pg_temp.id(305), pg_temp.id(205), 'document.version.review', 'document_version', pg_temp.id(923), 'unexpected', TIMESTAMPTZ '2026-10-05 10:00:00+00'),
  (8, 'user', NULL, pg_temp.id(220), 'case.lifecycle.change', 'student_case', pg_temp.id(4001), NULL, TIMESTAMPTZ '2026-10-06 10:00:00+00'),
  (9, 'user', pg_temp.id(302), pg_temp.id(202), 'document.version.review', 'document_version', pg_temp.id(924), 'approved', TIMESTAMPTZ '2026-10-07 10:00:00+00'),
  (10, 'user', pg_temp.id(302), pg_temp.id(202), 'document.slot.remove', 'document_slot', pg_temp.id(825), NULL, TIMESTAMPTZ '2026-10-08 10:00:00+00')
) AS a(n, kind, membership, profile, action, rtype, rid, decision, at);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------- 1. the history read
CREATE TEMP TABLE after_read AS
SELECT n, pg_temp.run_as(c, format('SELECT platform.staff_student_case_activity(%L::uuid, 100)::text', pg_temp.id(4001)))::JSONB AS r FROM claims WHERE n IN (1, 2, 3);
GRANT SELECT ON after_read TO authenticated;
CREATE TEMP TABLE ev AS
SELECT a.n, (e ->> 'id')::UUID AS audit_id, e FROM after_read a, jsonb_array_elements(a.r -> 'events') e;
SELECT 'EVENT ' || n || ' ' || e::text AS line FROM ev ORDER BY n, e ->> 'id';

SELECT pg_temp.ok('every reader of the case sees the same 9 events of case 1 (case 2''s review never shows)',
  (SELECT bool_and(cnt = 9) FROM (SELECT n, count(*) AS cnt FROM ev GROUP BY n) s) AND (SELECT count(DISTINCT n) FROM ev) = 3
  AND NOT EXISTS (SELECT 1 FROM ev WHERE audit_id = pg_temp.id(9809)));

-- the document reader (admin and the role with document.read.full)
SELECT pg_temp.ok('document readers: every document event carries document_detail and author, occurred_at stays null',
  (SELECT count(*) FROM ev WHERE n IN (1, 2) AND e ->> 'target_kind' = 'documents'
     AND jsonb_typeof(e -> 'document_detail') = 'object' AND e ? 'author' AND e -> 'occurred_at' = 'null'::JSONB) = 12
  AND NOT EXISTS (SELECT 1 FROM ev WHERE e ? 'document_detail' AND e ->> 'target_kind' <> 'documents'));
SELECT pg_temp.ok('admin and the document reader get the same answer',
  (SELECT r -> 'events' FROM after_read WHERE n = 1) = (SELECT r -> 'events' FROM after_read WHERE n = 2));
SELECT pg_temp.ok('review of the passport: time, title from the requirement, decision approved, staff with the profile name',
  (SELECT e -> 'document_detail' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9805))
    = jsonb_build_object('at', TIMESTAMPTZ '2026-10-03 10:00:00+00', 'title', 'Загранпаспорт', 'decision', 'approved')
  AND (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9805)) = '{"kind":"staff","name":"T389 Document reader"}'::JSONB);
SELECT pg_temp.ok('attest of the passport by the service: title, no decision, author system',
  (SELECT e -> 'document_detail' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9804))
    = jsonb_build_object('at', TIMESTAMPTZ '2026-10-03 09:00:00+00', 'title', 'Загранпаспорт', 'decision', NULL)
  AND (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9804)) = '{"kind":"system","name":null}'::JSONB);
SELECT pg_temp.ok('custom slot created by a profile without a membership id on the row: custom title, staff found by the profile',
  (SELECT e -> 'document_detail' ->> 'title' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9803)) = 'Аттестат'
  AND (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9803)) = '{"kind":"staff","name":"T389 Admin"}'::JSONB);
SELECT pg_temp.ok('a student member is «student» without a name; decision correction_required kept',
  (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9806)) = '{"kind":"student","name":null}'::JSONB
  AND (SELECT e -> 'document_detail' ->> 'decision' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9806)) = 'correction_required'
  AND position('T389 Student Person' IN (SELECT r::text FROM after_read WHERE n = 2)) = 0);
SELECT pg_temp.ok('a decision outside the list and a staff name with a newline come as null; the title stays',
  (SELECT e -> 'document_detail' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9807))
    = jsonb_build_object('at', TIMESTAMPTZ '2026-10-05 10:00:00+00', 'title', 'Справка', 'decision', NULL)
  AND (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9807)) = '{"kind":"staff","name":null}'::JSONB);
SELECT pg_temp.ok('the other events: system for automation, staff with name, NULL for a user without a membership here',
  (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9801)) = '{"kind":"system","name":null}'::JSONB
  AND (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9802)) = '{"kind":"staff","name":"T389 Admin"}'::JSONB
  AND (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9808)) = 'null'::JSONB
  AND (SELECT e ->> 'occurred_at' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9802)) IS NOT NULL);

SELECT pg_temp.ok('a removed slot is a document event of the journal: time of the removal, the title it had, the staff who removed it',
  (SELECT e ->> 'action' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9810)) = 'document.slot.remove'
  AND (SELECT e -> 'document_detail' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9810))
    = jsonb_build_object('at', TIMESTAMPTZ '2026-10-08 10:00:00+00', 'title', 'Старый пункт', 'decision', NULL)
  AND (SELECT e -> 'author' FROM ev WHERE n = 2 AND audit_id = pg_temp.id(9810)) = '{"kind":"staff","name":"T389 Document reader"}'::JSONB);

-- the case reader WITHOUT document.read.full
SELECT pg_temp.ok('without document.read.full: document events have exactly the keys they had before 389 (no time, no author, no title)',
  (SELECT count(*) FROM ev WHERE n = 3 AND e ->> 'target_kind' = 'documents') = 6
  AND (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e) k)
        = ARRAY['action','changed_fields','id','occurred_at','target_id','target_kind'] AND e -> 'occurred_at' = 'null'::JSONB)
       FROM ev WHERE n = 3 AND e ->> 'target_kind' = 'documents'));
SELECT pg_temp.ok('without document.read.full: no title, no decision, no reviewer name anywhere in the answer',
  (SELECT bool_and(position(token IN (SELECT r::text FROM after_read WHERE n = 3)) = 0)
   FROM unnest(ARRAY['Загранпаспорт', 'Аттестат', 'Старый пункт', 'document_detail', 'approved', 'correction_required', 'T389 Document reader']) AS token));
SELECT pg_temp.ok('without document.read.full: the other events still carry their author',
  (SELECT e -> 'author' FROM ev WHERE n = 3 AND audit_id = pg_temp.id(9802)) = '{"kind":"staff","name":"T389 Admin"}'::JSONB
  AND (SELECT count(*) FROM ev WHERE n = 3 AND e ->> 'target_kind' <> 'documents' AND e ? 'author') = 3);

-- paging: limit 2 pages through the events, the same events as one page
CREATE TEMP TABLE paged(page INTEGER, r JSONB);
DO $paging$
DECLARE cur_at TIMESTAMPTZ; cur_id UUID; res JSONB; i INTEGER := 0; claims_text TEXT;
BEGIN
  SELECT c INTO claims_text FROM claims WHERE n = 2;
  LOOP
    i := i + 1;
    res := pg_temp.run_as(claims_text, format('SELECT platform.staff_student_case_activity(%L::uuid, 2, %L::timestamptz, %L::uuid)::text', pg_temp.id(4001), cur_at, cur_id))::JSONB;
    INSERT INTO paged VALUES (i, res);
    EXIT WHEN res -> 'next_cursor' = 'null'::JSONB OR i > 20;
    cur_at := (res -> 'next_cursor' ->> 'at')::TIMESTAMPTZ; cur_id := (res -> 'next_cursor' ->> 'id')::UUID;
  END LOOP;
END $paging$;
SELECT pg_temp.ok('paging by 2: the pages together hold the same events as one page of 100',
  (SELECT jsonb_agg(e ORDER BY p.page, ord) FROM paged p, jsonb_array_elements(p.r -> 'events') WITH ORDINALITY AS t(e, ord))
  = (SELECT r -> 'events' FROM after_read WHERE n = 2), (SELECT count(*)::TEXT FROM paged) || ' pages');

SELECT pg_temp.ok('admin of another organization is refused (42501)',
  pg_temp.run_as((SELECT c FROM claims WHERE n = 20), format('SELECT platform.staff_student_case_activity(%L::uuid, 100)::text', pg_temp.id(4001))) LIKE 'ERR 42501:%');

-- ---------------------------------------------------------------- 2. the knowledge-base export keeps its text
CREATE FUNCTION pg_temp.kb_history(p_case UUID) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE answer TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT c FROM claims WHERE n = 1), TRUE);
  SELECT string_agg(s ->> 'body', E'\n---\n') INTO answer
  FROM platform_private.kb_canonical_snapshots(pg_temp.id(1), jsonb_build_object('caseIds', jsonb_build_array(p_case))) AS s
  WHERE s ->> 'title' = 'История дела';
  RETURN answer;
END $$;
CREATE FUNCTION pg_temp.expected_history(p_case UUID) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE page_text TEXT := E'# История дела\n'; page JSONB; cur JSONB := NULL; prev JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT c FROM claims WHERE n = 1), TRUE);
  LOOP
    page := platform.staff_student_case_activity(p_case, 100, (cur ->> 'at')::TIMESTAMPTZ, (cur ->> 'id')::UUID);
    page_text := page_text || E'\n```json\n' || jsonb_pretty(coalesce((SELECT jsonb_agg(e - 'payment_detail' - 'author' - 'document_detail' ORDER BY ord)
      FROM jsonb_array_elements(page -> 'events') WITH ORDINALITY AS t(e, ord)), '[]'::JSONB)) || E'\n```\n';
    prev := cur; cur := page -> 'next_cursor';
    EXIT WHEN cur IS NULL OR cur = 'null'::JSONB;
    IF cur = prev THEN RAISE EXCEPTION 'expected_history: the cursor does not move'; END IF;
  END LOOP;
  RETURN page_text;
END $$;
CREATE FUNCTION pg_temp.occurs(p_text TEXT, p_token TEXT) RETURNS INTEGER LANGUAGE sql IMMUTABLE AS $$
  SELECT ((length(p_text) - length(replace(p_text, p_token, ''))) / length(p_token))::INTEGER $$;

SELECT pg_temp.kb_history(pg_temp.id(4001)) AS kb1 \gset
SELECT pg_temp.ok('EXPORT: the page «История дела» equals the history read without payment_detail, author and document_detail',
  :'kb1' = pg_temp.expected_history(pg_temp.id(4001)));
SELECT pg_temp.ok('EXPORT still lists the document events, and carries no name, title, decision or detail key',
  pg_temp.occurs(:'kb1', 'document.version.review') = 3
  AND (SELECT bool_and(position(token IN :'kb1') = 0)
       FROM unnest(ARRAY['"author"', 'document_detail', 'Загранпаспорт', 'Аттестат', 'T389 Admin', 'T389 Document reader', '"approved"']) AS token));

-- ---------------------------------------------------------------- 3. posture and the checked fragments
SELECT pg_temp.ok('the export function: SECURITY DEFINER, empty search_path, closed to every API role',
  (SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
   FROM pg_proc p WHERE p.oid = 'platform_private.kb_canonical_snapshots(uuid,jsonb)'::regprocedure));
SELECT pg_temp.ok('the history read: STABLE, SECURITY DEFINER, empty search_path, open to authenticated only',
  (SELECT p.provolatile = 's' AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
   FROM pg_proc p WHERE p.oid = 'private.staff_student_case_activity(uuid,integer,timestamptz,uuid)'::regprocedure));
SELECT pg_temp.ok('the bodies carry the checked fragments exactly once',
  pg_temp.occurs(pg_get_functiondef('platform_private.kb_canonical_snapshots(uuid,jsonb)'::regprocedure), '- ''payment_detail''') = 1
  AND pg_temp.occurs(pg_get_functiondef('platform_private.kb_canonical_snapshots(uuid,jsonb)'::regprocedure), '- ''document_detail''') = 1
  AND pg_temp.occurs(pg_get_functiondef('private.staff_student_case_activity(uuid,integer,timestamptz,uuid)'::regprocedure), '''payment_detail''') = 1
  AND pg_temp.occurs(pg_get_functiondef('private.staff_student_case_activity(uuid,integer,timestamptz,uuid)'::regprocedure), '''document_detail''') = 1
  AND pg_temp.occurs(pg_get_functiondef('private.staff_student_case_activity(uuid,integer,timestamptz,uuid)'::regprocedure), '''document.read.full''') = 1);

\echo A389_CASE_HISTORY_AUTHOR_DOCUMENTS_SUITE_PASSED

ROLLBACK;
