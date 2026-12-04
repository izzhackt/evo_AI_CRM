\set ON_ERROR_STOP on
-- Boundary suite for migration 400 «Группа разбора импорта называется «Импорт: не разобрано»» (решение владельца 05.12.2026).
-- The runner invokes it once, right after 400 on the real migration chain, matched by name, and insists on the marker at the end.
-- Synthetic data only (one fictional organization, two cases, files through the REAL ingress RPCs), all rolled back. It proves:
--  (a) one source: the label and the old prefix equal src/lib/import-review-group.json; the helper says yes to the new name and to
--      the old «Из amoCRM…» names, no to everything else (the same table as tests/amo-document-sorting.test.mjs for TypeScript);
--  (b) the unsorted set of 333 (doc_class_unsorted) takes files of the new group AND of both old groups, never an ordinary group,
--      a removed item or an item without a file;
--  (c) the rename moves every active «Из amoCRM…» item (with or without a file, any case) to «Импорт: не разобрано», bumps only
--      the item version, keeps the status, the current file and the removed items as they were; a repeat changes nothing;
--  (d) after the rename the unsorted set is the same files;
--  (e) the new functions and doc_class_unsorted keep a closed posture and an empty search_path.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A400_IMPORT_REVIEW_GROUP_SUITE_START

CREATE FUNCTION pg_temp.a400_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a400_id(INTEGER) TO service_role;
CREATE FUNCTION pg_temp.a400_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A400: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a400_svc(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;

-- ---------------------------------------------------------------------------
-- (a) One source: the database rule equals src/lib/import-review-group.json
-- ---------------------------------------------------------------------------
\set a400_json `cat /workspace/src/lib/import-review-group.json`
SELECT pg_temp.a400_assert(platform_private.import_unsorted_group_label() = (:'a400_json'::JSONB ->> 'label')
  AND platform_private.import_unsorted_group_label() = 'Импорт: не разобрано',
  'the group label is not the label of import-review-group.json');
SELECT pg_temp.a400_assert(platform_private.is_import_unsorted_group((:'a400_json'::JSONB ->> 'legacyLabelPrefix') || ' (не разобрано)'),
  'the old prefix of import-review-group.json is not recognised');
SELECT pg_temp.a400_assert(bool_and(platform_private.is_import_unsorted_group(t.label) = t.expected),
  'the helper does not say yes to exactly the new name and the old «Из amoCRM…» names')
FROM (VALUES ('Импорт: не разобрано', TRUE), ('  Импорт: не разобрано ', TRUE), ('Из amoCRM (не разобрано)', TRUE),
  ('Из amoCRM · Google Диск (не разобрано)', TRUE), (' Из AMOCRM (не разобрано)', TRUE),
  ('Документы студента', FALSE), ('Импорт', FALSE), ('импорт: не разобрано', FALSE), ('Файлы из amoCRM', FALSE),
  ('Импорт: не разобрано (2)', FALSE), ('', FALSE), (NULL, FALSE)) AS t(label, expected);

-- ---------------------------------------------------------------------------
-- Fixture: one fictional organization, its Admin, two active cases; files through the real ingress.
-- Items: 911 old amoCRM group, 912 old Google Drive group (case 902), 913 new group, 914 ordinary group (all with a file);
-- 915 old group, removed; 916 old group, no file yet.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a400_id(1), 'A400 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a400_id(101), 'a400-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a400_id(201), pg_temp.a400_id(101), 'A400 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.a400_id(301), pg_temp.a400_id(1), pg_temp.a400_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a400_id(401), pg_temp.a400_id(1), 'organization', pg_temp.a400_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a400_id(1), pg_temp.a400_id(301), pg_temp.a400_id(401), 1, 1, TRUE, 'system', 'A400 synthetic scope', pg_temp.a400_id(601));

SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id, source_key,
  student_display_name, target_country, target_degree, state, handoff_at, current_scope_id, current_scope_version, created_at, updated_at)
SELECT pg_temp.a400_id(c.n), pg_temp.a400_id(1), pg_temp.a400_id(301), pg_temp.a400_id(301), 'a400-case-' || c.n,
  'A400 Fictional Student ' || c.n, 'CN', 'bachelor', 'active', clock_timestamp() - INTERVAL '3 days', pg_temp.a400_id(401), 1,
  clock_timestamp() - INTERVAL '4 days', clock_timestamp() - INTERVAL '1 hour'
FROM (VALUES (901), (902)) AS c(n);
SET LOCAL session_replication_role = origin;

INSERT INTO platform.document_slots(id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label,
  created_by_membership_id)
SELECT pg_temp.a400_id(s.slot), pg_temp.a400_id(1), pg_temp.a400_id(s.c), NULL, 'custom', s.label, s.grp, pg_temp.a400_id(301)
FROM (VALUES (911, 901, 'Файл amoCRM: a400-1.png', 'Из amoCRM (не разобрано)'),
  (912, 902, 'a400-2.png', 'Из amoCRM · Google Диск (не разобрано)'),
  (913, 901, 'a400-3.png', 'Импорт: не разобрано'),
  (914, 901, 'Паспорт', 'Документы студента'),
  (915, 901, 'Файл amoCRM: a400-5.png', 'Из amoCRM (не разобрано)'),
  (916, 902, 'Файл amoCRM: a400-6.png', 'Из amoCRM (не разобрано)')) AS s(slot, c, label, grp);

INSERT INTO storage.buckets(id, name, public) VALUES ('platform-documents', 'platform-documents', FALSE) ON CONFLICT DO NOTHING;
CREATE FUNCTION pg_temp.a400_upload(p_slot INTEGER, p_hash CHAR) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE up JSONB;
BEGIN
  up := pg_temp.a400_svc(format('SELECT platform.reserve_document_upload_after_ingress_scan(%L, %L, %L, %L, %L, 128, %L, %L, %L, %L, %L, %L, statement_timestamp(), %L)',
    pg_temp.a400_id(1), pg_temp.a400_id(101), pg_temp.a400_id(p_slot), 'synthetic.png', 'image/png', repeat(p_hash, 64),
    'clean', 'ClamAV', '1.5.3', '27889', 'clamd-zinstream-v1', gen_random_uuid()));
  IF up ? 'error' THEN RAISE EXCEPTION 'A400: reserve failed: %', up; END IF;
  INSERT INTO storage.objects(bucket_id, name, metadata, created_at)
    VALUES (up ->> 'bucket_id', up ->> 'object_name', '{"size":128,"mimetype":"image/png"}', statement_timestamp());
  up := up || pg_temp.a400_svc(format('SELECT platform.finalize_document_upload_with_scan(%L, %L, %L, %L, %L, %L, %L, statement_timestamp(), %L)',
    pg_temp.a400_id(1), up ->> 'upload_reservation_id', 'ClamAV', '1.5.3', '27889', 'clamd-zinstream-v1', repeat(p_hash, 64), gen_random_uuid()));
  IF up ? 'error' THEN RAISE EXCEPTION 'A400: finalize failed: %', up; END IF;
  RETURN (up ->> 'document_version_id')::UUID;
END
$$;
SELECT pg_temp.a400_upload(911, 'a') AS a400_v1 \gset
SELECT pg_temp.a400_upload(912, 'b') AS a400_v2 \gset
SELECT pg_temp.a400_upload(913, 'c') AS a400_v3 \gset
SELECT pg_temp.a400_upload(914, 'd') AS a400_v4 \gset
SELECT pg_temp.a400_upload(915, 'e') AS a400_v5 \gset
-- 915 is removed afterwards, the way the «Не нужное» decision removes it (removed items are immutable from then on).
UPDATE platform.document_slots SET removed_at = statement_timestamp(), removed_by_membership_id = pg_temp.a400_id(301),
  removal_reason = 'A400 synthetic removal' WHERE id = pg_temp.a400_id(915);
SELECT pg_temp.a400_assert((SELECT count(*) = 5 AND bool_and(status = 'submitted' AND current_version_id IS NOT NULL)
  FROM platform.document_slots WHERE id IN (SELECT pg_temp.a400_id(n) FROM generate_series(911, 915) n)),
  'fixture: five items carry a file through the real ingress');

CREATE TEMP TABLE a400_before AS
  SELECT s.id, s.group_label, s.version, s.status, s.current_version_id, s.removed_at FROM platform.document_slots s
  WHERE s.organization_id = pg_temp.a400_id(1);

-- ---------------------------------------------------------------------------
-- (b) The unsorted set takes the new group and both old ones
-- ---------------------------------------------------------------------------
SELECT pg_temp.a400_assert(
  ARRAY(SELECT u.document_slot_id FROM platform_private.doc_class_unsorted(pg_temp.a400_id(1)) u ORDER BY u.document_slot_id)
    = ARRAY[pg_temp.a400_id(911), pg_temp.a400_id(912), pg_temp.a400_id(913)],
  'before the rename the unsorted set is not exactly the old amoCRM, the old Google Drive and the new group');
SELECT pg_temp.a400_assert(
  ARRAY(SELECT u.document_slot_id FROM platform_private.doc_class_unsorted(pg_temp.a400_id(1), pg_temp.a400_id(902)) u)
    = ARRAY[pg_temp.a400_id(912)],
  'the case filter of the unsorted set is lost');

-- ---------------------------------------------------------------------------
-- (c) The rename
-- ---------------------------------------------------------------------------
SELECT pg_temp.a400_assert(platform_private.rename_legacy_import_review_groups() = 3,
  'the rename did not move exactly the three active «Из amoCRM…» items (911, 912, 916)');
SELECT pg_temp.a400_assert(bool_and(
    CASE WHEN b.id IN (pg_temp.a400_id(911), pg_temp.a400_id(912), pg_temp.a400_id(916))
      THEN s.group_label = 'Импорт: не разобрано' AND s.version = b.version + 1
      ELSE s.group_label = b.group_label AND s.version = b.version END
    AND s.status = b.status AND s.current_version_id IS NOT DISTINCT FROM b.current_version_id
    AND s.removed_at IS NOT DISTINCT FROM b.removed_at),
  'the rename changed something other than the group and the version of the active old-group items')
FROM a400_before b JOIN platform.document_slots s ON s.id = b.id;
SELECT pg_temp.a400_assert((SELECT s.group_label FROM platform.document_slots s WHERE s.id = pg_temp.a400_id(915)) = 'Из amoCRM (не разобрано)',
  'a removed item lost its old name');
SELECT pg_temp.a400_assert(platform_private.rename_legacy_import_review_groups() = 0, 'a repeat of the rename changed something');

-- ---------------------------------------------------------------------------
-- (d) The same files stay in the unsorted set
-- ---------------------------------------------------------------------------
SELECT pg_temp.a400_assert(
  ARRAY(SELECT u.document_version_id FROM platform_private.doc_class_unsorted(pg_temp.a400_id(1)) u ORDER BY u.document_slot_id)
    = ARRAY[:'a400_v1'::UUID, :'a400_v2'::UUID, :'a400_v3'::UUID],
  'after the rename the unsorted set is not the same three files');

-- ---------------------------------------------------------------------------
-- (e) Posture
-- ---------------------------------------------------------------------------
SELECT pg_temp.a400_assert(bool_and(p.proconfig = ARRAY['search_path=""']::TEXT[]
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('supabase_auth_admin', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')) AND count(*) = 4,
  'a function of 400 is open to an API role or lost its empty search_path')
FROM pg_proc p
WHERE p.oid IN ('platform_private.doc_class_unsorted(uuid,uuid)'::REGPROCEDURE, 'platform_private.import_unsorted_group_label()'::REGPROCEDURE,
  'platform_private.is_import_unsorted_group(text)'::REGPROCEDURE, 'platform_private.rename_legacy_import_review_groups()'::REGPROCEDURE);
SELECT pg_temp.a400_assert((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'platform_private.doc_class_unsorted(uuid,uuid)'::REGPROCEDURE)
  AND position('Из amoCRM' IN pg_get_functiondef('platform_private.doc_class_unsorted(uuid,uuid)'::REGPROCEDURE)) = 0,
  'doc_class_unsorted lost SECURITY DEFINER or still carries the label prefix');

\echo A400_IMPORT_REVIEW_GROUP_SUITE_PASSED
ROLLBACK;
