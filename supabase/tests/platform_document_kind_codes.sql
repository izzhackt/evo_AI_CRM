\set ON_ERROR_STOP on
-- Boundary suite for migration 406 «Коды видов и групп документов дела» (задача владельца 07.12.2026). Runs on the real chain
-- right after 406 inside one transaction that is rolled back. Synthetic data only; no provider, no real person.
-- The equality of the database lists with src/lib/portal/document-catalog.ts is the end-of-chain check
-- (supabase/tests/platform_document_catalog_state.sql + scripts/checks/check-document-catalog-sql.mjs); this suite proves behaviour.
--
-- Proves:
--  1. the default lists keep their labels, order and groups (so the 338 item ids are the same) and carry kind and group codes;
--  2. a new China case gets its 14 items with codes, a new Malaysian case its 4;
--  3. the marking of old items: a kind code only for an exact label (spaces at the edges do not matter, case and other words
--     do), a group code only for an exact group label; removed items, items that already have a code, labels, groups,
--     status, version and updated_at stay as they were; a repeat changes nothing; the triggers are on again;
--  4. a code outside the catalog tables is refused;
--  5. the student reads the kind code in requirement_key (an item without a code still reads NULL);
--  6. the staff workspace reads kind_code and group_code;
--  7. posture: the tables force row security and are closed to every API role; the functions are SECURITY DEFINER with an
--     empty search_path and closed to every role.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A406_DOCUMENT_KIND_CODES_SUITE_START

CREATE FUNCTION pg_temp.a406_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a406_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A406: %', message; END IF;
END
$$;
-- The id 338 gives an item: the item number in the first byte, then md5 of the case and the label.
CREATE FUNCTION pg_temp.a406_slot_id(p_case INTEGER, p_position INTEGER, p_label TEXT) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT (lpad(to_hex(p_position), 2, '0') || substr(h.hash, 3, 10) || '4' || substr(h.hash, 14, 3) || '8' || substr(h.hash, 18, 15))::UUID
  FROM (SELECT md5(pg_temp.a406_id(800 + p_case)::TEXT || ':' || p_label) AS hash) AS h
$$;

-- ---------------------------------------------------------------------------
-- 1. The lists.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a406_assert((SELECT string_agg(l.item_position || ':' || l.label || ':' || l.group_label || ':' || l.kind_code || ':' || l.group_code,
      ' | ' ORDER BY l.item_position) FROM platform_private.default_document_checklist('MY') l)
  = '1:Загранпаспорт:Обязательные документы:passport:required | 2:Фото:Обязательные документы:photo:required | '
    || '3:Аттестат или транскрипт:Обязательные документы:attestat:required | '
    || '4:Сертификат по языку (IELTS, TOEFL):Обязательные документы:language_certificate:required',
  'Malaysia keeps its 4 items and carries their codes');
SELECT pg_temp.a406_assert((SELECT count(*) = 14 AND bool_and(l.kind_code IS NOT NULL AND l.group_code IS NOT NULL)
      AND count(DISTINCT l.kind_code) = 14
      AND string_agg(l.kind_code, ',' ORDER BY l.item_position) = 'passport,photo,attestat,language_certificate,csca_result,'
        || 'police_certificate,medical,bank_statement,motivation_letter,recommendation_letter,parents_documents,study_certificate,'
        || 'parental_consent,birth_certificate'
    FROM platform_private.default_document_checklist('CN') l),
  'China keeps 14 items, each with its own kind code');
SELECT pg_temp.a406_assert((SELECT bool_and(g.label = l.group_label) FROM platform_private.default_document_checklist('CN') l
    JOIN platform_private.document_groups g ON g.code = l.group_code),
  'the group code of each item names its group label');
SELECT pg_temp.a406_assert(NOT EXISTS (SELECT 1 FROM platform_private.default_document_checklist('IT')), 'another direction has no list');

-- ---------------------------------------------------------------------------
-- Fixture. Actors: 1 Admin, 2 Curator, 3..6 Students (case c belongs to actor c + 2). Cases 801..804:
--   801 CN, portal off, new          802 MY, portal off, new
--   803 CN, active, old items        804 CN, active, read by its student in the portal
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a406_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a406_actors VALUES (1, 'admin', TRUE), (2, 'curator', FALSE);
INSERT INTO a406_actors SELECT n, 'student', FALSE FROM generate_series(3, 6) n;
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a406_id(1), 'A406 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a406_id(100 + n), 'a406-' || n || '@example.invalid', '{}'::JSONB FROM a406_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a406_id(200 + n), pg_temp.a406_id(100 + n), 'A406 Actor ' || n, 'active', 1 FROM a406_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin, created_at)
  SELECT pg_temp.a406_id(300 + a.n), pg_temp.a406_id(1), pg_temp.a406_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a406_actors a;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a406_id(401), pg_temp.a406_id(1), 'organization', pg_temp.a406_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a406_id(1), pg_temp.a406_id(300 + n), pg_temp.a406_id(401), 1, 1, TRUE, 'system', 'A406 synthetic organization scope', pg_temp.a406_id(460 + n) FROM a406_actors;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a406_id(410 + c), pg_temp.a406_id(1), 'student_case', pg_temp.a406_id(800 + c), 1 FROM generate_series(1, 4) c;
-- The portal reads a case only through the student's own case scope (platform_can_read_student_portal_case).
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id)
VALUES (pg_temp.a406_id(1), pg_temp.a406_id(306), pg_temp.a406_id(414), 1, 1, TRUE, 'system', 'A406 synthetic case scope', pg_temp.a406_id(484));
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, portal_activated_at, created_at, updated_at)
SELECT pg_temp.a406_id(800 + c.n), pg_temp.a406_id(1), pg_temp.a406_id(302 + c.n), pg_temp.a406_id(301), pg_temp.a406_id(302), 'a406-case-' || c.n,
  'A406 Студент ' || c.n, c.country, 'Бакалавриат', 'Информационные технологии', 'documents', 'active'::platform.student_case_state,
  clock_timestamp(), NULL, pg_temp.a406_id(410 + c.n), 1, c.country, 'documents', CASE WHEN c.portal THEN clock_timestamp() END,
  clock_timestamp(), clock_timestamp()
FROM (VALUES (1, 'CN', FALSE), (2, 'MY', FALSE), (3, 'CN', TRUE), (4, 'CN', TRUE)) AS c(n, country, portal);
-- Old items of 803 (as curators and imports left them) and two items of 804; all without codes, as before 406.
INSERT INTO platform.document_slots (id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label, status,
  version, created_by_membership_id, removed_at, removed_by_membership_id, removal_reason, kind_code)
SELECT pg_temp.a406_id(900 + s.n), pg_temp.a406_id(1), pg_temp.a406_id(800 + s.c), NULL::UUID, 'custom'::platform.document_slot_intent_kind,
  s.label, s.grp, s.status::platform.document_slot_status, s.version, pg_temp.a406_id(302),
  CASE WHEN s.removed THEN clock_timestamp() END, CASE WHEN s.removed THEN pg_temp.a406_id(302) END,
  CASE WHEN s.removed THEN 'A406 synthetic removal' END, s.kind
FROM (VALUES
  (1, 3, 'Загранпаспорт', 'Обязательные документы', 'required', 1, FALSE, NULL::TEXT),
  (2, 3, '  Паспорт ', 'Документы студента', 'required', 4, FALSE, NULL),
  (3, 3, 'Паспорт отца', 'Документы студента', 'required', 1, FALSE, NULL),
  (4, 3, 'паспорт', 'Импорт: не разобрано', 'required', 2, FALSE, NULL),
  (5, 3, 'Фото', 'Обязательные документы', 'required', 2, TRUE, NULL),
  (6, 3, 'Справка из банка', 'Мои документы', 'required', 1, FALSE, 'bank_statement'),
  (7, 3, 'Сертификат по языку (IELTS, TOEFL), если есть', 'Если есть', 'required', 1, FALSE, NULL),
  (8, 3, 'Scan 0001.pdf', 'Из amoCRM (не разобрано)', 'required', 2, FALSE, NULL),
  (9, 3, 'Рекомендательное письмо 2', ' Дополнительные документы ', 'required', 1, FALSE, NULL),
  (10, 4, 'Банковская выписка', 'Документы студента', 'required', 1, FALSE, NULL),
  (11, 4, 'Своя справка', 'Документы студента', 'required', 1, FALSE, NULL)
) AS s(n, c, label, grp, status, version, removed, kind);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 2. New cases get their lists with codes.
-- ---------------------------------------------------------------------------
UPDATE platform.student_cases SET portal_activated_at = clock_timestamp() WHERE id IN (pg_temp.a406_id(801), pg_temp.a406_id(802));
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.a406_assert((SELECT count(*) = 14
      AND bool_and(s.id = pg_temp.a406_slot_id(1, l.item_position, l.label) AND s.display_label = l.label AND s.group_label = l.group_label
        AND s.kind_code = l.kind_code AND s.group_code = l.group_code)
    FROM platform.document_slots s JOIN platform_private.default_document_checklist('CN') l ON l.label = s.display_label
    WHERE s.student_case_id = pg_temp.a406_id(801)),
  'a new China case gets the 14 items with the 338 ids, labels, groups and the codes of the list');
SELECT pg_temp.a406_assert((SELECT string_agg(s.kind_code || '/' || s.group_code, ' ' ORDER BY s.id) FROM platform.document_slots s
    WHERE s.student_case_id = pg_temp.a406_id(802))
  = 'passport/required photo/required attestat/required language_certificate/required',
  'a new Malaysian case gets its 4 items with codes');

-- ---------------------------------------------------------------------------
-- 3. Marking of old items.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a406_before AS
SELECT s.id, s.display_label, s.group_label, s.status, s.version, s.updated_at, s.removed_at, s.current_version_id
FROM platform.document_slots s WHERE s.organization_id = pg_temp.a406_id(1);
CREATE TEMP TABLE a406_result AS SELECT * FROM platform_private.backfill_document_slot_codes();
SELECT pg_temp.a406_assert((SELECT string_agg(s.display_label || '=' || COALESCE(s.kind_code, '-') || '/' || COALESCE(s.group_code, '-'), ' | ' ORDER BY s.id)
    FROM platform.document_slots s WHERE s.student_case_id = pg_temp.a406_id(803))
  = 'Загранпаспорт=passport/required |   Паспорт =passport/student_documents | Паспорт отца=-/student_documents | '
    || 'паспорт=-/import_unsorted | Фото=-/- | Справка из банка=bank_statement/- | '
    || 'Сертификат по языку (IELTS, TOEFL), если есть=language_certificate/if_available | Scan 0001.pdf=-/- | '
    || 'Рекомендательное письмо 2=-/additional',
  'a kind code only for an exact label (edges trimmed), a group code only for an exact group; removed and coded items untouched');
SELECT pg_temp.a406_assert((SELECT s.kind_code = 'bank_statement' AND s.group_code = 'student_documents' FROM platform.document_slots s
    WHERE s.id = pg_temp.a406_id(910)),
  'a synonym («Банковская выписка») gets the kind code');
SELECT pg_temp.a406_assert((SELECT count(*) = (SELECT count(*) FROM a406_before) FROM a406_before b JOIN platform.document_slots s ON s.id = b.id
      AND s.display_label IS NOT DISTINCT FROM b.display_label AND s.group_label IS NOT DISTINCT FROM b.group_label
      AND s.status = b.status AND s.version = b.version AND s.updated_at = b.updated_at
      AND s.removed_at IS NOT DISTINCT FROM b.removed_at AND s.current_version_id IS NOT DISTINCT FROM b.current_version_id),
  'no label, group, status, version, update time, removal or file changes');
SELECT pg_temp.a406_assert((SELECT r.kind_set = 4 AND r.group_set = 8 FROM a406_result r),
  'the marking counts what it set (the new cases already had codes)');
SELECT pg_temp.a406_assert((SELECT r.kind_set = 0 AND r.group_set = 0 FROM platform_private.backfill_document_slot_codes() r),
  'a repeat changes nothing');
SELECT pg_temp.a406_assert((SELECT count(*) = 2 AND bool_and(t.tgenabled = 'O') FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = 'platform.document_slots'::REGCLASS
      AND t.tgname IN ('document_slots_transition_guard', 'document_slots_set_updated_at')),
  'the transition guard and updated_at are on again');
DO $a406_guard_on$
BEGIN
  UPDATE platform.document_slots SET display_label = display_label WHERE id = pg_temp.a406_id(901);
  RAISE EXCEPTION 'A406: the transition guard did not refuse a bare update';
EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
END
$a406_guard_on$;

-- ---------------------------------------------------------------------------
-- 4. Only codes of the catalog tables.
-- ---------------------------------------------------------------------------
DO $a406_fk$
BEGIN
  BEGIN
    INSERT INTO platform.document_slots (id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label,
      status, version, created_by_membership_id, kind_code)
    VALUES (pg_temp.a406_id(990), pg_temp.a406_id(1), pg_temp.a406_id(803), NULL, 'custom', 'A406 unknown', 'Документы студента',
      'required', 1, pg_temp.a406_id(302), 'visa_photo');
    RAISE EXCEPTION 'A406: an unknown kind code was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO platform.document_slots (id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label,
      status, version, created_by_membership_id, group_code)
    VALUES (pg_temp.a406_id(991), pg_temp.a406_id(1), pg_temp.a406_id(803), NULL, 'custom', 'A406 unknown', 'Документы студента',
      'required', 1, pg_temp.a406_id(302), 'Документы студента');
    RAISE EXCEPTION 'A406: an unknown group code was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END
$a406_fk$;

-- ---------------------------------------------------------------------------
-- 5. The student reads the kind code in requirement_key.
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a406_id(106),
  'claims', jsonb_build_object('sub', pg_temp.a406_id(106), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE a406_portal AS SELECT d.* FROM platform.student_portal_documents() d;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);
SELECT pg_temp.a406_assert((SELECT string_agg(p.requirement_label || '=' || COALESCE(p.requirement_key, '-'), ' | ' ORDER BY p.requirement_label)
    FROM a406_portal p) = 'Банковская выписка=bank_statement | Своя справка=-',
  'the student reads the kind code as the item key; an item without a code reads none');

-- ---------------------------------------------------------------------------
-- 6. The staff workspace reads the codes.
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a406_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a406_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
-- The case id is read before the role switch: authenticated may not run the pg_temp helpers.
SELECT pg_temp.a406_id(803) AS a406_workspace_case \gset
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE a406_workspace AS SELECT platform.staff_student_case_document_workspace(:'a406_workspace_case'::UUID) AS payload;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);
SELECT pg_temp.a406_assert((SELECT string_agg((slot ->> 'requirement_label') || '=' || COALESCE(slot ->> 'kind_code', '-') || '/'
      || COALESCE(slot ->> 'group_code', '-'), ' | ' ORDER BY slot ->> 'document_slot_id')
    FROM a406_workspace w, jsonb_array_elements(w.payload -> 'slots') AS slot)
  = 'Загранпаспорт=passport/required |   Паспорт =passport/student_documents | Паспорт отца=-/student_documents | '
    || 'паспорт=-/import_unsorted | Справка из банка=bank_statement/- | '
    || 'Сертификат по языку (IELTS, TOEFL), если есть=language_certificate/if_available | Scan 0001.pdf=-/- | '
    || 'Рекомендательное письмо 2=-/additional',
  'the staff workspace reads kind_code and group_code of each live item');
SELECT pg_temp.a406_assert((SELECT bool_and(slot ? 'kind_code' AND slot ? 'group_code')
    FROM a406_workspace w, jsonb_array_elements(w.payload -> 'removed_slots') AS slot),
  'removed items carry the two keys too');

-- ---------------------------------------------------------------------------
-- 7. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a406_assert((SELECT count(*) = 3 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity
      AND NOT has_table_privilege('authenticated', c.oid, 'SELECT') AND NOT has_table_privilege('anon', c.oid, 'SELECT')
      AND NOT has_table_privilege('service_role', c.oid, 'SELECT'))
    FROM pg_catalog.pg_class c WHERE c.oid IN ('platform_private.document_kinds'::REGCLASS,
      'platform_private.document_groups'::REGCLASS, 'platform_private.document_kind_aliases'::REGCLASS)),
  'the catalog tables force row security and are closed to every API role');
SELECT pg_temp.a406_assert((SELECT count(*) = 3 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_catalog.pg_proc p WHERE p.oid IN (
      to_regprocedure('platform_private.default_document_checklist(text)'),
      to_regprocedure('platform_private.seed_default_document_checklist(uuid,uuid)'),
      to_regprocedure('platform_private.backfill_document_slot_codes()'))),
  'SECURITY DEFINER, empty search_path, closed to authenticated, anon and service_role');
SELECT pg_temp.a406_assert((SELECT p.provolatile = 'i' FROM pg_catalog.pg_proc p
    WHERE p.oid = to_regprocedure('platform_private.default_document_checklist(text)')),
  'the list stays IMMUTABLE');

\echo A406_DOCUMENT_KIND_CODES_SUITE_PASSED
ROLLBACK;
