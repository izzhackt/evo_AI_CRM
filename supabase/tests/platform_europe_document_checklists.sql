\set ON_ERROR_STOP on
-- Boundary suite for migration 408 «Списки документов по умолчанию для Европы» (задача владельца 07.12.2026). Runs on the real
-- chain right after 408 inside one transaction that is rolled back. Synthetic data only; no provider, no real person.
-- The equality of the database lists with src/lib/portal/document-catalog.ts is the end-of-chain check
-- (supabase/tests/platform_document_catalog_state.sql + scripts/checks/check-document-catalog-sql.mjs); this suite proves behaviour.
--
-- Proves:
--  1. the four new kinds are in the catalog, every Europe list item has a kind and a group code that names its label;
--     China and Malaysia keep their lists;
--  2. a Europe case with a portal gets the list of its target country (Italy 9, Czechia 3, Poland 5) with the 338 ids and
--     codes; a Europe case of another country, a case without a portal and a case that already has an item get nothing;
--     China still gets its 14;
--  3. posture: the functions stay SECURITY DEFINER with an empty search_path and closed to every API role.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A408_EUROPE_DOCUMENT_CHECKLISTS_SUITE_START

CREATE FUNCTION pg_temp.a408_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a408_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A408: %', message; END IF;
END
$$;
-- The id 338 gives an item: the item number in the first byte, then md5 of the case and the label.
CREATE FUNCTION pg_temp.a408_slot_id(p_case INTEGER, p_position INTEGER, p_label TEXT) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT (lpad(to_hex(p_position), 2, '0') || substr(h.hash, 3, 10) || '4' || substr(h.hash, 14, 3) || '8' || substr(h.hash, 18, 15))::UUID
  FROM (SELECT md5(pg_temp.a408_id(800 + p_case)::TEXT || ':' || p_label) AS hash) AS h
$$;
CREATE FUNCTION pg_temp.a408_kinds(p_case INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT COALESCE(string_agg(s.kind_code || '/' || s.group_code, ' ' ORDER BY s.id), '')
  FROM platform.document_slots s WHERE s.student_case_id = pg_temp.a408_id(800 + p_case)
$$;

-- ---------------------------------------------------------------------------
-- 1. The catalog and the lists.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a408_assert((SELECT string_agg(k.code || ':' || k.default_group_code, ',' ORDER BY k.sort_order)
    FROM platform_private.document_kinds k WHERE k.sort_order > 19)
  = 'cv:required,certified_translation:required,university_contract:required,university_payment_receipt:required',
  'the four new kinds follow the 406 kinds');
SELECT pg_temp.a408_assert((SELECT count(*) = 17 AND bool_and(g.label = l.group_label AND k.code IS NOT NULL)
    FROM (SELECT * FROM platform_private.default_document_checklist('IT') UNION ALL
          SELECT * FROM platform_private.default_document_checklist('CZ') UNION ALL
          SELECT * FROM platform_private.default_document_checklist('PL')) l
    JOIN platform_private.document_groups g ON g.code = l.group_code
    LEFT JOIN platform_private.document_kinds k ON k.code = l.kind_code),
  'Italy 9 + Czechia 3 + Poland 5 items, each with a catalog kind and a group code naming its label');
SELECT pg_temp.a408_assert((SELECT bool_and(a.kind_code = l.kind_code)
    FROM (SELECT * FROM platform_private.default_document_checklist('IT') UNION ALL
          SELECT * FROM platform_private.default_document_checklist('CZ') UNION ALL
          SELECT * FROM platform_private.default_document_checklist('PL')) l
    JOIN platform_private.document_kind_aliases a ON a.label = l.label),
  'every Europe item label is an exact name of its own kind');
SELECT pg_temp.a408_assert((SELECT count(*) FROM platform_private.default_document_checklist('CN')) = 14
    AND (SELECT count(*) FROM platform_private.default_document_checklist('MY')) = 4
    AND NOT EXISTS (SELECT 1 FROM platform_private.default_document_checklist('EUROPE'))
    AND NOT EXISTS (SELECT 1 FROM platform_private.default_document_checklist('DE')),
  'China and Malaysia keep their lists; EUROPE itself and other countries have none');

-- ---------------------------------------------------------------------------
-- Fixture. Actors: 1 Admin, 2 Curator, 3..8 Students (case c belongs to actor c + 2). Cases 801..806, portal off at first:
--   801 EUROPE/IT   802 EUROPE/CZ   803 EUROPE/PL   804 EUROPE/DE   805 CN/CN   806 EUROPE/IT with an item
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a408_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a408_actors VALUES (1, 'admin', TRUE), (2, 'curator', FALSE);
INSERT INTO a408_actors SELECT n, 'student', FALSE FROM generate_series(3, 8) n;
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a408_id(1), 'A408 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a408_id(100 + n), 'a408-' || n || '@example.invalid', '{}'::JSONB FROM a408_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a408_id(200 + n), pg_temp.a408_id(100 + n), 'A408 Actor ' || n, 'active', 1 FROM a408_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin, created_at)
  SELECT pg_temp.a408_id(300 + a.n), pg_temp.a408_id(1), pg_temp.a408_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a408_actors a;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a408_id(410 + c), pg_temp.a408_id(1), 'student_case', pg_temp.a408_id(800 + c), 1 FROM generate_series(1, 6) c;
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, portal_activated_at, created_at, updated_at)
SELECT pg_temp.a408_id(800 + c.n), pg_temp.a408_id(1), pg_temp.a408_id(302 + c.n), pg_temp.a408_id(301), pg_temp.a408_id(302), 'a408-case-' || c.n,
  'A408 Студент ' || c.n, c.country, 'Бакалавриат', 'Информационные технологии', 'documents', 'active'::platform.student_case_state,
  clock_timestamp(), NULL, pg_temp.a408_id(410 + c.n), 1, c.direction, 'documents', NULL, clock_timestamp(), clock_timestamp()
FROM (VALUES (1, 'EUROPE', 'IT'), (2, 'EUROPE', 'CZ'), (3, 'EUROPE', 'PL'), (4, 'EUROPE', 'DE'), (5, 'CN', 'CN'), (6, 'EUROPE', 'IT')) AS c(n, direction, country);
-- 806 already has one item: the default list is only for a case that never had one.
INSERT INTO platform.document_slots (id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label, status,
  version, created_by_membership_id)
VALUES (pg_temp.a408_id(901), pg_temp.a408_id(1), pg_temp.a408_id(806), NULL, 'custom', 'Своя справка', 'Дополнительные документы', 'required',
  1, pg_temp.a408_id(302));
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 2. Opening the portal seeds the list of the case.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a408_assert((SELECT count(*) FROM platform.document_slots s WHERE s.student_case_id IN
    (SELECT pg_temp.a408_id(800 + n) FROM generate_series(1, 5) n)) = 0, 'no portal, no items');
UPDATE platform.student_cases SET portal_activated_at = clock_timestamp()
WHERE id IN (SELECT pg_temp.a408_id(800 + n) FROM generate_series(1, 6) n);
SET CONSTRAINTS ALL IMMEDIATE;

SELECT pg_temp.a408_assert((SELECT count(*) = 9
      AND bool_and(s.id = pg_temp.a408_slot_id(1, l.item_position, l.label) AND s.group_label = l.group_label
        AND s.kind_code = l.kind_code AND s.group_code = l.group_code AND s.status = 'required' AND s.intent_kind = 'custom')
    FROM platform.document_slots s JOIN platform_private.default_document_checklist('IT') l ON l.label = s.display_label
    WHERE s.student_case_id = pg_temp.a408_id(801)),
  'an Italy case gets its 9 items with the 338 ids, labels, groups and codes');
SELECT pg_temp.a408_assert(pg_temp.a408_kinds(1) = 'passport/required attestat/required certified_translation/required '
    || 'language_certificate/required motivation_letter/required recommendation_letter/required cv/required '
    || 'birth_certificate/required photo/required',
  'the Italy items come in the list order');
SELECT pg_temp.a408_assert(pg_temp.a408_kinds(2) = 'passport/required attestat/required transcript/required',
  'a Czechia case gets its 3 items');
SELECT pg_temp.a408_assert(pg_temp.a408_kinds(3) = 'passport/required attestat/required language_certificate/required '
    || 'university_contract/required university_payment_receipt/required',
  'a Poland case gets its 5 items');
SELECT pg_temp.a408_assert(pg_temp.a408_kinds(4) = '', 'a Europe case of a country without a list gets nothing');
SELECT pg_temp.a408_assert((SELECT count(*) FROM platform.document_slots s WHERE s.student_case_id = pg_temp.a408_id(805)) = 14,
  'a China case still gets its 14 items');
SELECT pg_temp.a408_assert((SELECT count(*) FROM platform.document_slots s WHERE s.student_case_id = pg_temp.a408_id(806)) = 1,
  'a case that already had an item gets nothing');
SELECT pg_temp.a408_assert(platform_private.seed_default_document_checklist(pg_temp.a408_id(1), pg_temp.a408_id(801)) = 0,
  'a repeat seeds nothing');
SELECT pg_temp.a408_assert((SELECT a.after_state ->> 'admissions_direction' = 'EUROPE' AND a.after_state ->> 'seeded_count' = '9'
    FROM platform.audit_events a WHERE a.resource_id = pg_temp.a408_id(801) AND a.action = 'document.checklist.baseline.seed'),
  'the audit event keeps the case direction and the number of items');

-- ---------------------------------------------------------------------------
-- 3. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a408_assert((SELECT count(*) = 2 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_catalog.pg_proc p WHERE p.oid IN (
      to_regprocedure('platform_private.default_document_checklist(text)'),
      to_regprocedure('platform_private.seed_default_document_checklist(uuid,uuid)'))),
  'SECURITY DEFINER, empty search_path, closed to authenticated, anon and service_role');
SELECT pg_temp.a408_assert((SELECT p.provolatile = 'i' FROM pg_catalog.pg_proc p
    WHERE p.oid = to_regprocedure('platform_private.default_document_checklist(text)')),
  'the list stays IMMUTABLE');

\echo A408_EUROPE_DOCUMENT_CHECKLISTS_SUITE_PASSED
ROLLBACK;
