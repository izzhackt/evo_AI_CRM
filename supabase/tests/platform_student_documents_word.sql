\set ON_ERROR_STOP on
-- Boundary suite for migration 447 «Word (.docx) в документах студента» (решение владельца 15.12.2026).
-- Runs on the real chain right after 447 inside one transaction that is rolled back, with its own synthetic organization, Admin and
-- case. Files come through the REAL ingress RPCs (reserve_document_upload_after_ingress_scan / finalize_document_upload_with_scan).
-- No bytes, no Storage copy, no provider, no real person.
--
-- Proves:
--  1. bucket platform-documents and both CHECKs list exactly PDF, JPEG, PNG and Word .docx (no old .doc);
--  2. a Word .docx goes through reserve + finalize and becomes the slot's current version with the Word type;
--     a PDF still does (control); GIF and old Word .doc are refused by the reservation;
--  3. the application document file shape (portal «заявка») accepts .docx and still refuses .doc and GIF;
--  4. recognition still reads only PDF/JPEG/PNG: the Word version is not a recognition source, the PDF one is.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A447_STUDENT_DOCUMENTS_WORD_SUITE_START

CREATE FUNCTION pg_temp.a447_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('44700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a447_id(INTEGER) TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.a447_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A447: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a447_svc(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
-- 1. Bucket and CHECKs.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a447_assert(
  (SELECT allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png',
     'application/vnd.openxmlformats-officedocument.wordprocessingml.document']::TEXT[]
   FROM storage.buckets WHERE id = 'platform-documents'),
  'bucket platform-documents allows PDF, JPEG, PNG and Word .docx');
SELECT pg_temp.a447_assert(
  (SELECT count(*) = 2 FROM pg_constraint
   WHERE conname IN ('document_versions_declared_mime_type_check', 'document_upload_reservations_declared_mime_type_check')
     AND pg_get_constraintdef(oid) LIKE '%wordprocessingml.document%'
     AND pg_get_constraintdef(oid) NOT LIKE '%msword%'),
  'both CHECKs allow Word .docx and not the old .doc');

-- ---------------------------------------------------------------------------
-- Fixture: one organization, one Admin, one active case with four slots.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a447_id(1), 'A447 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a447_id(101), 'a447-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a447_id(201), pg_temp.a447_id(101), 'A447 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at, is_system_admin)
  VALUES (pg_temp.a447_id(301), pg_temp.a447_id(1), pg_temp.a447_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00', TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a447_id(401), pg_temp.a447_id(1), 'organization', pg_temp.a447_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a447_id(1), pg_temp.a447_id(301), pg_temp.a447_id(401), 1, 1, TRUE, 'system', 'A447 synthetic scope', pg_temp.a447_id(601));

SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, intake, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, next_action, created_at, updated_at)
VALUES (pg_temp.a447_id(701), pg_temp.a447_id(1), NULL, pg_temp.a447_id(301), pg_temp.a447_id(301), 'a447-case-701',
  'A447 Fictional Student', 'China', 'bachelor', 'CN', '2027-09', 'intake', 'active', clock_timestamp() - INTERVAL '3 days', NULL,
  pg_temp.a447_id(401), 1, 'CN', 'documents', NULL, clock_timestamp() - INTERVAL '4 days', clock_timestamp() - INTERVAL '1 hour');
SET LOCAL session_replication_role = origin;

INSERT INTO platform.document_slots(id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label, created_by_membership_id)
SELECT pg_temp.a447_id(s.slot), pg_temp.a447_id(1), pg_temp.a447_id(701), NULL, 'custom', s.label, 'Документы', pg_temp.a447_id(301)
FROM (VALUES (821, 'A447 Мотивационное письмо'), (822, 'A447 Аттестат'), (823, 'A447 Фото'), (824, 'A447 Старое письмо')) AS s(slot, label);
INSERT INTO storage.buckets(id, name, public) VALUES ('platform-documents', 'platform-documents', FALSE) ON CONFLICT DO NOTHING;

CREATE FUNCTION pg_temp.a447_reserve(p_slot INTEGER, p_name TEXT, p_mime TEXT, p_hash CHAR) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a447_svc(format('SELECT platform.reserve_document_upload_after_ingress_scan(%L, %L, %L, %L, %L, 128, %L, %L, %L, %L, %L, %L, statement_timestamp(), %L)',
    pg_temp.a447_id(1), pg_temp.a447_id(101), pg_temp.a447_id(p_slot), p_name, p_mime, repeat(p_hash, 64),
    'clean', 'ClamAV', '1.5.3', '27889', 'clamd-zinstream-v1', gen_random_uuid()))
$$;
CREATE FUNCTION pg_temp.a447_upload(p_slot INTEGER, p_name TEXT, p_mime TEXT, p_hash CHAR) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE up JSONB;
BEGIN
  up := pg_temp.a447_reserve(p_slot, p_name, p_mime, p_hash);
  IF up ? 'error' THEN RAISE EXCEPTION 'A447: reserve failed for %: %', p_mime, up; END IF;
  INSERT INTO storage.objects(bucket_id, name, metadata, created_at)
    VALUES (up ->> 'bucket_id', up ->> 'object_name', jsonb_build_object('size', 128, 'mimetype', p_mime), statement_timestamp());
  up := up || pg_temp.a447_svc(format('SELECT platform.finalize_document_upload_with_scan(%L, %L, %L, %L, %L, %L, %L, statement_timestamp(), %L)',
    pg_temp.a447_id(1), up ->> 'upload_reservation_id', 'ClamAV', '1.5.3', '27889', 'clamd-zinstream-v1', repeat(p_hash, 64), gen_random_uuid()));
  IF up ? 'error' THEN RAISE EXCEPTION 'A447: finalize failed for %: %', p_mime, up; END IF;
  RETURN (up ->> 'document_version_id')::UUID;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Word goes through; PDF still does; GIF and old .doc are refused.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a447_upload(821, 'Мотивационное письмо.docx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a') AS a447_word \gset
SELECT pg_temp.a447_upload(822, 'Аттестат.pdf', 'application/pdf', 'b') AS a447_pdf \gset
SELECT pg_temp.a447_assert(
  (SELECT v.declared_mime_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
     AND s.current_version_id = v.id AND s.status = 'submitted'
   FROM platform.document_versions v JOIN platform.document_slots s ON s.id = v.document_slot_id
   WHERE v.id = :'a447_word'::UUID),
  'a Word .docx becomes the slot''s current version with the Word type');
SELECT pg_temp.a447_assert(
  (SELECT v.declared_mime_type = 'application/pdf' FROM platform.document_versions v WHERE v.id = :'a447_pdf'::UUID),
  'a PDF still becomes a version (control)');
SELECT pg_temp.a447_assert(pg_temp.a447_reserve(823, 'Фото.gif', 'image/gif', 'c') ? 'error',
  'a GIF is refused by the reservation');
SELECT pg_temp.a447_assert(pg_temp.a447_reserve(824, 'Старое письмо.doc', 'application/msword', 'd') ? 'error',
  'an old Word .doc is refused by the reservation');

-- ---------------------------------------------------------------------------
-- 3. The application document file shape (portal «заявка»).
-- ---------------------------------------------------------------------------
SELECT pg_temp.a447_assert(platform_private.application_document_metadata(jsonb_build_object('originalFilename', 'Эссе.docx',
    'declaredMimeType', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'byteSize', '128', 'sha256Hex', repeat('e', 64))),
  'the application file shape accepts Word .docx');
SELECT pg_temp.a447_assert(NOT platform_private.application_document_metadata(jsonb_build_object('originalFilename', 'Эссе.doc',
    'declaredMimeType', 'application/msword', 'byteSize', '128', 'sha256Hex', repeat('e', 64))),
  'the application file shape refuses the old .doc');
SELECT pg_temp.a447_assert(NOT platform_private.application_document_metadata(jsonb_build_object('originalFilename', 'Фото.gif',
    'declaredMimeType', 'image/gif', 'byteSize', '128', 'sha256Hex', repeat('e', 64))),
  'the application file shape refuses GIF');

-- ---------------------------------------------------------------------------
-- 4. Recognition reads only PDF/JPEG/PNG.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a447_assert(
  NOT EXISTS (SELECT 1 FROM platform_private.document_recognition_source(pg_temp.a447_id(1), pg_temp.a447_id(701), :'a447_word'::UUID)),
  'the Word version is not a recognition source');
SELECT pg_temp.a447_assert(
  EXISTS (SELECT 1 FROM platform_private.document_recognition_source(pg_temp.a447_id(1), pg_temp.a447_id(701), :'a447_pdf'::UUID)),
  'the PDF version is a recognition source (control)');

\echo A447_STUDENT_DOCUMENTS_WORD_SUITE_PASSED
ROLLBACK;
