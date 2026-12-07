\set ON_ERROR_STOP on
-- Boundary suite for migration 409 «Группы документов по этапам» (решение владельца 07.12.2026). Runs on the real chain right
-- after 409 inside one transaction that is rolled back. Synthetic data only; no provider, no real person.
-- The equality of the database with src/lib/portal/document-catalog.ts is the end-of-chain check
-- (supabase/tests/platform_document_catalog_state.sql + scripts/checks/check-document-catalog-sql.mjs); this suite proves behaviour.
--
-- Proves:
--  1. six stage groups and the import group, in order; the pre-409 group codes are gone and an item cannot carry one;
--  2. every kind has a stage group; the country lists keep labels, order and kind codes (so the 338 ids) and carry stage groups;
--  3. the move rule: the kind decides when there is one; otherwise the old required and conditional groups go to «Для
--     поступления», «Дополнительные» and «Документы студента» to «Другое»; import and free groups stay;
--  4. a new case gets its list in the stage groups;
--  5. posture: the move rule is SECURITY DEFINER with an empty search_path and closed to every API role.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A409_DOCUMENT_STAGE_GROUPS_SUITE_START

CREATE FUNCTION pg_temp.a409_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a409_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A409: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a409_slot_id(p_case INTEGER, p_position INTEGER, p_label TEXT) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT (lpad(to_hex(p_position), 2, '0') || substr(h.hash, 3, 10) || '4' || substr(h.hash, 14, 3) || '8' || substr(h.hash, 18, 15))::UUID
  FROM (SELECT md5(pg_temp.a409_id(800 + p_case)::TEXT || ':' || p_label) AS hash) AS h
$$;

-- ---------------------------------------------------------------------------
-- 1. Groups.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a409_assert((SELECT string_agg(g.code || ':' || g.label, ' | ' ORDER BY g.sort_order) FROM platform_private.document_groups g)
  = 'core:Основные документы | admission:Для поступления | visa:Для визы | after_arrival:После приезда | '
    || 'contracts_payments:Договоры и оплата | other:Другое | import_unsorted:Импорт: не разобрано',
  'six stage groups and the import group, in order');
SELECT pg_temp.a409_assert(NOT EXISTS (SELECT 1 FROM platform.document_slots s
    WHERE s.group_code IN ('required', 'bachelor', 'if_studying', 'under_18', 'if_available', 'additional', 'student_documents')),
  'no item keeps a pre-409 group code');

-- ---------------------------------------------------------------------------
-- 2. Kinds and lists.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a409_assert((SELECT string_agg(k.code || ':' || k.default_group_code, ',' ORDER BY k.code) FROM platform_private.document_kinds k
    WHERE k.code IN ('passport', 'parents_documents', 'police_certificate', 'medical', 'bank_statement', 'csca_result', 'cv',
      'contract', 'university_payment_receipt'))
  = 'bank_statement:admission,contract:contracts_payments,csca_result:admission,cv:admission,medical:admission,'
    || 'parents_documents:core,passport:core,police_certificate:admission,university_payment_receipt:contracts_payments',
  'the kinds have their stage groups');
SELECT pg_temp.a409_assert(NOT EXISTS (SELECT 1 FROM platform_private.document_kinds k
    WHERE k.default_group_code NOT IN ('core', 'admission', 'visa', 'after_arrival', 'contracts_payments', 'other')),
  'no kind defaults to the import group');
SELECT pg_temp.a409_assert((SELECT string_agg(l.item_position || ':' || l.label || ':' || l.kind_code || ':' || l.group_code, ' | '
      ORDER BY l.item_position) FROM platform_private.default_document_checklist('MY') l)
  = '1:Загранпаспорт:passport:core | 2:Фото:photo:core | 3:Аттестат или транскрипт:attestat:core | '
    || '4:Сертификат по языку (IELTS, TOEFL):language_certificate:admission',
  'Malaysia keeps labels, order and kinds, in stage groups');
SELECT pg_temp.a409_assert((SELECT count(*) = 14
      AND string_agg(l.group_code, ',' ORDER BY l.item_position) = 'core,core,core,admission,admission,admission,admission,admission,'
        || 'admission,admission,core,admission,admission,core'
      AND bool_and(g.label = l.group_label)
    FROM platform_private.default_document_checklist('CN') l JOIN platform_private.document_groups g ON g.code = l.group_code),
  'China keeps 14 items; police, medical and bank certificates are for admission; each group label names its code');
SELECT pg_temp.a409_assert((SELECT count(*) FROM (
      SELECT * FROM platform_private.default_document_checklist('IT') UNION ALL SELECT * FROM platform_private.default_document_checklist('CZ')
      UNION ALL SELECT * FROM platform_private.default_document_checklist('PL')) l
    JOIN platform_private.document_kinds k ON k.code = l.kind_code AND k.default_group_code = l.group_code) = 17,
  'the Europe lists put each item in the group of its kind');

-- ---------------------------------------------------------------------------
-- 3. The move rule.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a409_assert(platform_private.document_stage_group('passport', 'student_documents') = 'core'
    AND platform_private.document_stage_group('language_certificate', 'if_available') = 'admission'
    AND platform_private.document_stage_group('birth_certificate', 'under_18') = 'core'
    AND platform_private.document_stage_group('payment_receipt', NULL) = 'contracts_payments'
    AND platform_private.document_stage_group(NULL, 'required') = 'admission'
    AND platform_private.document_stage_group(NULL, 'bachelor') = 'admission'
    AND platform_private.document_stage_group(NULL, 'if_studying') = 'admission'
    AND platform_private.document_stage_group(NULL, 'under_18') = 'admission'
    AND platform_private.document_stage_group(NULL, 'if_available') = 'admission'
    AND platform_private.document_stage_group(NULL, 'additional') = 'other'
    AND platform_private.document_stage_group(NULL, 'student_documents') = 'other'
    AND platform_private.document_stage_group(NULL, NULL) IS NULL
    AND platform_private.document_stage_group(NULL, 'import_unsorted') IS NULL,
  'the kind decides; otherwise old required and conditional groups go to admission, additional and student documents to other');

-- ---------------------------------------------------------------------------
-- Fixture: case 801 China, case 802 Europe/Italy; portal off at first.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a409_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a409_actors VALUES (1, 'admin', TRUE), (2, 'curator', FALSE);
INSERT INTO a409_actors SELECT n, 'student', FALSE FROM generate_series(3, 4) n;
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a409_id(1), 'A409 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a409_id(100 + n), 'a409-' || n || '@example.invalid', '{}'::JSONB FROM a409_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a409_id(200 + n), pg_temp.a409_id(100 + n), 'A409 Actor ' || n, 'active', 1 FROM a409_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin, created_at)
  SELECT pg_temp.a409_id(300 + a.n), pg_temp.a409_id(1), pg_temp.a409_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a409_actors a;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a409_id(410 + c), pg_temp.a409_id(1), 'student_case', pg_temp.a409_id(800 + c), 1 FROM generate_series(1, 2) c;
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, portal_activated_at, created_at, updated_at)
SELECT pg_temp.a409_id(800 + c.n), pg_temp.a409_id(1), pg_temp.a409_id(302 + c.n), pg_temp.a409_id(301), pg_temp.a409_id(302), 'a409-case-' || c.n,
  'A409 Студент ' || c.n, c.country, 'Бакалавриат', 'Информационные технологии', 'documents', 'active'::platform.student_case_state,
  clock_timestamp(), NULL, pg_temp.a409_id(410 + c.n), 1, c.direction, 'documents', NULL, clock_timestamp(), clock_timestamp()
FROM (VALUES (1, 'CN', 'CN'), (2, 'EUROPE', 'IT')) AS c(n, direction, country);
SET LOCAL session_replication_role = origin;

-- A pre-409 group code cannot be written any more (the 407 commands check the same table).
DO $a409_old_code$
BEGIN
  BEGIN
    INSERT INTO platform.document_slots (organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label,
      group_code, status, version, created_by_membership_id)
    VALUES (pg_temp.a409_id(1), pg_temp.a409_id(801), NULL, 'custom', 'Загранпаспорт', 'Обязательные документы', 'required', 'required', 1,
      pg_temp.a409_id(302));
    RAISE EXCEPTION 'A409: an item took the pre-409 group code required';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END
$a409_old_code$;

-- ---------------------------------------------------------------------------
-- 4. A new case gets its list in the stage groups.
-- ---------------------------------------------------------------------------
UPDATE platform.student_cases SET portal_activated_at = clock_timestamp()
WHERE id IN (pg_temp.a409_id(801), pg_temp.a409_id(802));
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.a409_assert((SELECT count(*) = 14
      AND bool_and(s.id = pg_temp.a409_slot_id(1, l.item_position, l.label) AND s.group_code = l.group_code AND s.group_label = l.group_label
        AND s.kind_code = l.kind_code)
    FROM platform.document_slots s JOIN platform_private.default_document_checklist('CN') l ON l.label = s.display_label
    WHERE s.student_case_id = pg_temp.a409_id(801)),
  'a new China case gets its 14 items with the 338 ids in the stage groups');
SELECT pg_temp.a409_assert((SELECT string_agg(DISTINCT s.group_label, ', ' ORDER BY s.group_label) FROM platform.document_slots s
    WHERE s.student_case_id = pg_temp.a409_id(802)) = 'Для поступления, Основные документы',
  'a new Italy case gets its items in «Основные документы» and «Для поступления»');

-- ---------------------------------------------------------------------------
-- 5. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a409_assert((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
    FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure('platform_private.document_stage_group(text,text)')),
  'the move rule is SECURITY DEFINER, with an empty search_path, closed to every API role');
SELECT pg_temp.a409_assert((SELECT NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND p.provolatile = 'i'
    FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure('platform_private.default_document_checklist(text)')),
  'the list stays IMMUTABLE and closed');

\echo A409_DOCUMENT_STAGE_GROUPS_SUITE_PASSED
ROLLBACK;
