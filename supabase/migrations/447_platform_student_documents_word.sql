-- Migration 447: Word (.docx) в документах студента.
--
-- Решение владельца 15.12.2026 («Да, добавить Word»): пункт чек-листа дела (CRM, портал, приложение) и документы заявки
-- принимают ещё Word .docx. Старый .doc не принимается: у него нет проверяемой структуры, и в нём живут макросы. Сервер
-- сверяет содержимое (.docx — настоящий пакет OOXML с word/document.xml, та же проверка, что у файлов компании) и имя
-- (.docx); антивирусная проверка на входе прежняя. Распознавание (document_recognition_source, очередь 162), чеки, договоры
-- и пакет документов остаются на PDF/JPEG/PNG: Word в них не попадает.
--
-- Меняется только список типов: bucket platform-documents, CHECK у версий документа и у резервов загрузки и пять функций
-- записи. Тела функций — их последние определения (043, 115, 116, 228); отличие одно: в списке типов добавлен Word.
BEGIN;

DO $a447_guard$
BEGIN
  IF to_regprocedure('platform.preflight_document_upload(uuid,uuid,text,text,bigint,text,uuid)') IS NULL
    OR to_regprocedure('platform.record_document_version_metadata(uuid,uuid,uuid,text,text,bigint,text,text,uuid)') IS NULL
    OR to_regprocedure('platform.reserve_document_upload_after_ingress_scan(uuid,uuid,uuid,text,text,bigint,text,text,text,text,text,text,timestamp with time zone,uuid)') IS NULL
    OR to_regprocedure('platform_private.application_document_metadata(jsonb)') IS NULL
    OR to_regprocedure('platform_private.application_document_reserve_step(uuid,uuid,uuid,text,text,bigint,text,text,text,text,text,text,timestamp with time zone,uuid,uuid)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform.document_versions'::regclass
      AND conname = 'document_versions_declared_mime_type_check')
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_private.document_upload_reservations'::regclass
      AND conname = 'document_upload_reservations_declared_mime_type_check') THEN
    RAISE EXCEPTION 'a447_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform.document_versions'::regclass
      AND conname = 'document_versions_declared_mime_type_check'
      AND pg_get_constraintdef(oid) LIKE '%wordprocessingml%') THEN
    RAISE EXCEPTION 'a447_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a447_guard$;

-- Bucket: прежние размер и закрытость, к типам добавлен Word. На проде bucket уже есть (его объявляет config.toml);
-- в чистой цепочке миграций его нет, поэтому вставка с обновлением списка типов при конфликте.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('platform-documents', 'platform-documents', FALSE, 26214400,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
ON CONFLICT (id) DO UPDATE SET allowed_mime_types = EXCLUDED.allowed_mime_types;

ALTER TABLE platform.document_versions
  DROP CONSTRAINT document_versions_declared_mime_type_check,
  ADD CONSTRAINT document_versions_declared_mime_type_check CHECK (
    declared_mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  );

ALTER TABLE platform_private.document_upload_reservations
  DROP CONSTRAINT document_upload_reservations_declared_mime_type_check,
  ADD CONSTRAINT document_upload_reservations_declared_mime_type_check CHECK (
    declared_mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  );

-- platform.preflight_document_upload(uuid,uuid,text,text,bigint,text,uuid): тело из 115, в списке типов добавлен Word.
CREATE OR REPLACE FUNCTION platform.preflight_document_upload(p_organization_id uuid, p_document_slot_id uuid, p_original_filename text, p_declared_mime_type text, p_byte_size bigint, p_sha256_hex text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor RECORD;
  case_row platform.student_cases%ROWTYPE;
  slot_row platform.document_slots%ROWTYPE;
  existing_reservation platform_private.document_upload_reservations%ROWTYPE;
  existing_version platform.document_versions%ROWTYPE;
  normalized_mime TEXT := lower(btrim(p_declared_mime_type));
  normalized_sha256 TEXT := lower(btrim(p_sha256_hex));
  checked_at TIMESTAMPTZ := statement_timestamp();
  recent_actor_reservation_count BIGINT;
  recent_slot_reservation_count BIGINT;
BEGIN
  PERFORM platform_private.application_document_legacy_upload_guard(p_request_id,NULL);
  IF p_organization_id IS NULL
    OR p_document_slot_id IS NULL
    OR p_request_id IS NULL
    OR p_original_filename IS NULL
    OR char_length(btrim(p_original_filename)) NOT BETWEEN 1 AND 255
    OR octet_length(btrim(p_original_filename)) > 1024
    OR btrim(p_original_filename) ~ '[[:cntrl:]]'
    OR normalized_mime NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    OR p_byte_size IS NULL
    OR p_byte_size NOT BETWEEN 1 AND 26214400
    OR normalized_sha256 !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'Valid private document upload metadata is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO actor
  FROM platform_private.require_domain_actor(
    p_organization_id,
    'document.upload'
  );

  SELECT student_case.* INTO case_row
  FROM platform.student_cases AS student_case
  JOIN platform.document_slots AS slot
    ON slot.organization_id = student_case.organization_id
    AND slot.student_case_id = student_case.id
  WHERE student_case.organization_id = p_organization_id
    AND slot.id = p_document_slot_id
    AND slot.removed_at IS NULL
    AND (
      platform_private.staff_can_access(p_organization_id, actor.actor_membership_id, 'document.upload', 'student_case', student_case.id)
      OR (
        actor.actor_role IS NOT DISTINCT FROM 'student'
        AND student_case.state IN ('active', 'closed')
        AND student_case.student_membership_id IS NOT DISTINCT FROM
          actor.actor_membership_id
        AND student_case.portal_activated_at IS NOT NULL
        AND platform_private.membership_has_active_scope(
          p_organization_id,
          actor.actor_membership_id,
          'student_case',
          student_case.id
        )
      )
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document is unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO slot_row
  FROM platform.document_slots AS slot
  WHERE slot.organization_id = p_organization_id
    AND slot.id = p_document_slot_id
    AND slot.student_case_id = case_row.id
    AND slot.removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document is unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO existing_reservation
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.request_id = p_request_id;
  IF FOUND THEN
    SELECT * INTO STRICT existing_version
    FROM platform.document_versions AS version
    WHERE version.organization_id = existing_reservation.organization_id
      AND version.id = existing_reservation.document_version_id;
    IF existing_reservation.organization_id IS DISTINCT FROM p_organization_id
      OR existing_reservation.document_slot_id IS DISTINCT FROM p_document_slot_id
      OR existing_reservation.uploader_profile_id IS DISTINCT FROM actor.actor_profile_id
      OR existing_reservation.uploader_membership_id IS DISTINCT FROM actor.actor_membership_id
      OR existing_reservation.uploader_auth_user_id IS DISTINCT FROM actor.actor_auth_user_id
      OR existing_version.original_filename IS DISTINCT FROM btrim(p_original_filename)
      OR existing_reservation.declared_mime_type IS DISTINCT FROM normalized_mime
      OR existing_reservation.byte_size IS DISTINCT FROM p_byte_size
      OR existing_reservation.sha256_hex IS DISTINCT FROM normalized_sha256
    THEN
      RAISE EXCEPTION 'request_id was already used with different upload inputs'
        USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object(
      'organization_id', p_organization_id,
      'student_case_id', case_row.id,
      'document_slot_id', p_document_slot_id,
      'request_id', p_request_id,
      'upload_allowed', TRUE,
      'reservation_replay', TRUE
    );
  END IF;

  IF slot_row.status = 'approved' THEN
    RAISE EXCEPTION 'Approved document slots cannot accept new uploads'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM platform_private.document_upload_reservations AS reservation
    WHERE reservation.organization_id = p_organization_id
      AND reservation.document_slot_id = p_document_slot_id
      AND reservation.expires_at > checked_at
      AND NOT EXISTS (
        SELECT 1
        FROM platform_private.document_upload_finalizations AS finalization
        WHERE finalization.upload_reservation_id = reservation.id
      )
  ) THEN
    RAISE EXCEPTION 'A document upload is already in progress'
      USING ERRCODE = 'PT409';
  END IF;

  SELECT count(*) INTO recent_actor_reservation_count
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.organization_id = p_organization_id
    AND reservation.uploader_auth_user_id = actor.actor_auth_user_id
    AND reservation.created_at > checked_at - INTERVAL '1 hour';
  SELECT count(*) INTO recent_slot_reservation_count
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.organization_id = p_organization_id
    AND reservation.document_slot_id = p_document_slot_id
    AND reservation.created_at > checked_at - INTERVAL '1 hour';
  IF recent_actor_reservation_count >= 60
    OR recent_slot_reservation_count >= 12
  THEN
    RAISE EXCEPTION 'Document upload request limit reached'
      USING ERRCODE = 'PT429';
  END IF;

  RETURN jsonb_build_object(
    'organization_id', p_organization_id,
    'student_case_id', case_row.id,
    'document_slot_id', p_document_slot_id,
    'request_id', p_request_id,
    'upload_allowed', TRUE,
    'reservation_replay', FALSE
  );
END
$function$;

-- platform.reserve_document_upload_after_ingress_scan(uuid,uuid,uuid,text,text,bigint,text,text,text,text,text,text,timestamp with time zone,uuid): тело из 116, в списке типов добавлен Word.
CREATE OR REPLACE FUNCTION platform.reserve_document_upload_after_ingress_scan(p_organization_id uuid, p_actor_auth_user_id uuid, p_document_slot_id uuid, p_original_filename text, p_declared_mime_type text, p_byte_size bigint, p_sha256_hex text, p_scan_result text, p_scanner_engine text, p_scanner_engine_version text, p_scanner_signature_version text, p_scanner_protocol text, p_scanned_at timestamp with time zone, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  slot_row platform.document_slots%ROWTYPE;
  case_row platform.student_cases%ROWTYPE;
  actor RECORD;
  existing_reservation platform_private.document_upload_reservations%ROWTYPE;
  existing_version platform.document_versions%ROWTYPE;
  reservation_id UUID := gen_random_uuid();
  binding_id UUID := gen_random_uuid();
  version_id UUID := gen_random_uuid();
  object_token TEXT := replace(gen_random_uuid()::TEXT, '-', '')
    || replace(gen_random_uuid()::TEXT, '-', '');
  object_name TEXT;
  next_version_no BIGINT;
  reservation_created_at TIMESTAMPTZ := statement_timestamp();
  reservation_expires_at TIMESTAMPTZ;
  normalized_mime TEXT := lower(btrim(p_declared_mime_type));
  normalized_sha256 TEXT := lower(btrim(p_sha256_hex));
  recent_actor_reservation_count BIGINT;
  recent_slot_reservation_count BIGINT;
  result JSONB;
BEGIN
  PERFORM platform_private.application_document_legacy_upload_guard(p_request_id,NULL);
  IF (SELECT auth.jwt() ->> 'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required after ingress scanning'
      USING ERRCODE = '42501';
  END IF;
  IF p_organization_id IS NULL
    OR p_actor_auth_user_id IS NULL
    OR p_document_slot_id IS NULL
    OR p_request_id IS NULL
    OR p_original_filename IS NULL
    OR char_length(btrim(p_original_filename)) NOT BETWEEN 1 AND 255
    OR octet_length(btrim(p_original_filename)) > 1024
    OR btrim(p_original_filename) ~ '[[:cntrl:]]'
    OR normalized_mime NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    OR p_byte_size IS NULL
    OR p_byte_size NOT BETWEEN 1 AND 26214400
    OR normalized_sha256 !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'Valid private document upload metadata is required'
      USING ERRCODE = '22023';
  END IF;
  IF p_scan_result IS DISTINCT FROM 'clean' THEN
    RAISE EXCEPTION 'A clean ingress scan is required before reservation'
      USING ERRCODE = '22000';
  END IF;

  PERFORM platform_private.lock_p2h_request(p_request_id);

  SELECT * INTO actor
  FROM platform_private.require_scanned_upload_actor(
    p_organization_id,
    p_actor_auth_user_id,
    'document.upload'
  );

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'evo:p2h:upload-actor:' || p_organization_id::TEXT || ':'
        || actor.actor_auth_user_id::TEXT,
      0
    )
  );

  -- A retry may rescan the same immutable bytes. Validate the new proof, while
  -- durable replay returns the first committed scanner facts below.
  PERFORM platform_private.assert_clamd_scan_facts(
    p_scanner_engine,
    p_scanner_engine_version,
    p_scanner_signature_version,
    p_scanner_protocol,
    normalized_sha256,
    p_scanned_at
  );

  -- Preserve the established organization -> case -> slot lock order.
  SELECT student_case.* INTO case_row
  FROM platform.student_cases AS student_case
  JOIN platform.document_slots AS slot
    ON slot.organization_id = student_case.organization_id
    AND slot.student_case_id = student_case.id
  WHERE student_case.organization_id = p_organization_id
    AND slot.id = p_document_slot_id
    AND slot.removed_at IS NULL
    AND (
      platform_private.staff_can_access(p_organization_id, actor.actor_membership_id, 'document.upload', 'student_case', student_case.id)
      OR (
        actor.actor_role IS NOT DISTINCT FROM 'student'
        AND student_case.state IN ('active', 'closed')
        AND student_case.student_membership_id IS NOT DISTINCT FROM
          actor.actor_membership_id
        AND student_case.portal_activated_at IS NOT NULL
        AND platform_private.membership_has_active_scope(
          p_organization_id,
          actor.actor_membership_id,
          'student_case',
          student_case.id
        )
      )
    )
  FOR UPDATE OF student_case;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document is unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO slot_row
  FROM platform.document_slots AS slot
  WHERE slot.organization_id = p_organization_id
    AND slot.id = p_document_slot_id
    AND slot.student_case_id = case_row.id
    AND slot.removed_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document is unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO existing_reservation
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.request_id = p_request_id;
  IF FOUND THEN
    SELECT * INTO STRICT existing_version
    FROM platform.document_versions AS version
    WHERE version.organization_id = existing_reservation.organization_id
      AND version.id = existing_reservation.document_version_id;
    IF existing_reservation.organization_id IS DISTINCT FROM p_organization_id
      OR existing_reservation.document_slot_id IS DISTINCT FROM p_document_slot_id
      OR existing_reservation.uploader_profile_id IS DISTINCT FROM actor.actor_profile_id
      OR existing_reservation.uploader_membership_id IS DISTINCT FROM actor.actor_membership_id
      OR existing_reservation.uploader_auth_user_id IS DISTINCT FROM actor.actor_auth_user_id
      OR existing_version.original_filename IS DISTINCT FROM btrim(p_original_filename)
      OR existing_reservation.declared_mime_type IS DISTINCT FROM normalized_mime
      OR existing_reservation.byte_size IS DISTINCT FROM p_byte_size
      OR existing_reservation.sha256_hex IS DISTINCT FROM normalized_sha256
      OR existing_reservation.ingress_scan_required IS DISTINCT FROM TRUE
      OR existing_reservation.ingress_scan_result IS DISTINCT FROM p_scan_result
      OR existing_reservation.ingress_scanner_protocol IS DISTINCT FROM p_scanner_protocol
    THEN
      RAISE EXCEPTION 'request_id was already used with different upload inputs'
        USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object(
      'organization_id', existing_reservation.organization_id,
      'student_case_id', existing_reservation.student_case_id,
      'document_slot_id', existing_reservation.document_slot_id,
      'document_version_id', existing_reservation.document_version_id,
      'upload_reservation_id', existing_reservation.id,
      'bucket_id', existing_reservation.bucket_id,
      'object_name', existing_reservation.object_name,
      'expires_at', existing_reservation.expires_at,
      'declared_mime_type', existing_reservation.declared_mime_type,
      'byte_size', existing_reservation.byte_size,
      'sha256_hex', existing_reservation.sha256_hex,
      'ingress_scan_proof', TRUE,
      'ingress_scan_result', existing_reservation.ingress_scan_result,
      'ingress_scanner_engine', existing_reservation.ingress_scanner_engine,
      'ingress_scanner_engine_version',
        existing_reservation.ingress_scanner_engine_version,
      'ingress_scanner_signature_version',
        existing_reservation.ingress_scanner_signature_version,
      'ingress_scanner_protocol', existing_reservation.ingress_scanner_protocol,
      'ingress_scanned_at', existing_reservation.ingress_scanned_at,
      'storage_object_present', EXISTS (
        SELECT 1 FROM storage.objects AS object
        WHERE object.bucket_id = existing_reservation.bucket_id
          AND object.name = existing_reservation.object_name
      ),
      'document_slot_published', EXISTS (
        SELECT 1
        FROM platform_private.document_upload_finalizations AS finalization
        WHERE finalization.upload_reservation_id = existing_reservation.id
      )
    );
  END IF;

  IF slot_row.status = 'approved' THEN
    RAISE EXCEPTION 'Document is unavailable' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM platform_private.document_upload_reservations AS reservation
    WHERE reservation.organization_id = p_organization_id
      AND reservation.document_slot_id = p_document_slot_id
      AND reservation.expires_at > reservation_created_at
      AND NOT EXISTS (
        SELECT 1
        FROM platform_private.document_upload_finalizations AS finalization
        WHERE finalization.upload_reservation_id = reservation.id
      )
  ) THEN
    RAISE EXCEPTION 'A document upload is already in progress'
      USING ERRCODE = 'PT409';
  END IF;

  SELECT count(*) INTO recent_actor_reservation_count
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.organization_id = p_organization_id
    AND reservation.uploader_auth_user_id = actor.actor_auth_user_id
    AND reservation.created_at > reservation_created_at - INTERVAL '1 hour';
  SELECT count(*) INTO recent_slot_reservation_count
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.organization_id = p_organization_id
    AND reservation.document_slot_id = p_document_slot_id
    AND reservation.created_at > reservation_created_at - INTERVAL '1 hour';
  IF recent_actor_reservation_count >= 60
    OR recent_slot_reservation_count >= 12
  THEN
    RAISE EXCEPTION 'Document upload request limit reached'
      USING ERRCODE = 'PT429';
  END IF;

  object_name := substring(object_token FROM 1 FOR 2) || '/'
    || substring(object_token FROM 3);
  SELECT COALESCE(MAX(version.version_no), 0) + 1 INTO next_version_no
  FROM platform.document_versions AS version
  WHERE version.organization_id = p_organization_id
    AND version.document_slot_id = p_document_slot_id;
  reservation_expires_at := reservation_created_at + INTERVAL '10 minutes';

  INSERT INTO platform.document_versions (
    id, organization_id, student_case_id, document_slot_id, version_no,
    original_filename, declared_mime_type, byte_size, sha256_hex,
    ingest_evidence_ref, submitted_by_membership_id,
    integrity_status, malware_status
  ) VALUES (
    version_id, p_organization_id, slot_row.student_case_id,
    p_document_slot_id, next_version_no, btrim(p_original_filename),
    normalized_mime, p_byte_size, normalized_sha256,
    'storage-reservation:' || reservation_id::TEXT,
    actor.actor_membership_id, 'pending', 'pending'
  );

  INSERT INTO platform_private.document_upload_reservations (
    id, request_id, organization_id, student_case_id, document_slot_id,
    document_version_id, uploader_profile_id, uploader_membership_id,
    uploader_auth_user_id, bucket_id, object_name, declared_mime_type,
    byte_size, sha256_hex, expires_at, created_at,
    ingress_scan_required, ingress_scan_result, ingress_scanner_engine,
    ingress_scanner_engine_version, ingress_scanner_signature_version,
    ingress_scanner_protocol, ingress_scanned_at
  ) VALUES (
    reservation_id, p_request_id, p_organization_id, slot_row.student_case_id,
    p_document_slot_id, version_id, actor.actor_profile_id,
    actor.actor_membership_id, actor.actor_auth_user_id,
    'platform-documents', object_name, normalized_mime, p_byte_size,
    normalized_sha256, reservation_expires_at, reservation_created_at,
    TRUE, p_scan_result, p_scanner_engine, p_scanner_engine_version,
    p_scanner_signature_version, p_scanner_protocol, p_scanned_at
  );

  INSERT INTO platform_private.document_storage_bindings (
    id, organization_id, student_case_id, document_slot_id,
    document_version_id, upload_reservation_id, bucket_id, object_name,
    created_at
  ) VALUES (
    binding_id, p_organization_id, slot_row.student_case_id,
    p_document_slot_id, version_id, reservation_id,
    'platform-documents', object_name, reservation_created_at
  );

  result := jsonb_build_object(
    'organization_id', p_organization_id,
    'student_case_id', slot_row.student_case_id,
    'document_slot_id', p_document_slot_id,
    'document_version_id', version_id,
    'upload_reservation_id', reservation_id,
    'bucket_id', 'platform-documents',
    'object_name', object_name,
    'expires_at', reservation_expires_at,
    'declared_mime_type', normalized_mime,
    'byte_size', p_byte_size,
    'sha256_hex', normalized_sha256,
    'ingress_scan_proof', TRUE,
    'ingress_scan_result', p_scan_result,
    'ingress_scanner_engine', p_scanner_engine,
    'ingress_scanner_engine_version', p_scanner_engine_version,
    'ingress_scanner_signature_version', p_scanner_signature_version,
    'ingress_scanner_protocol', p_scanner_protocol,
    'ingress_scanned_at', p_scanned_at,
    'storage_object_present', FALSE,
    'document_slot_published', FALSE
  );

  INSERT INTO platform.audit_events (
    organization_id, actor_kind, actor_profile_id, actor_principal,
    action, resource_type, resource_id, before_state, after_state,
    reason, request_id
  ) VALUES (
    p_organization_id, 'user', actor.actor_profile_id,
    'auth:' || actor.actor_auth_user_id::TEXT,
    'document.upload.reserve', 'document_version', version_id,
    NULL, result, 'Private document upload reserved after clean ingress scan',
    p_request_id
  );

  RETURN result;
END
$function$;

-- platform_private.application_document_reserve_step(uuid,uuid,uuid,text,text,bigint,text,text,text,text,text,text,timestamp with time zone,uuid,uuid): тело из 228, в списке типов добавлен Word.
CREATE OR REPLACE FUNCTION platform_private.application_document_reserve_step(p_organization_id uuid, p_actor_auth_user_id uuid, p_document_slot_id uuid, p_original_filename text, p_declared_mime_type text, p_byte_size bigint, p_sha256_hex text, p_scan_result text, p_scanner_engine text, p_scanner_engine_version text, p_scanner_signature_version text, p_scanner_protocol text, p_scanned_at timestamp with time zone, p_request_id uuid, p_context_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  slot_row platform.document_slots%ROWTYPE;
  case_row platform.student_cases%ROWTYPE;
  actor RECORD;
  existing_reservation platform_private.document_upload_reservations%ROWTYPE;
  existing_version platform.document_versions%ROWTYPE;
  reservation_id UUID := gen_random_uuid();
  binding_id UUID := gen_random_uuid();
  version_id UUID := gen_random_uuid();
  object_token TEXT := replace(gen_random_uuid()::TEXT, '-', '')
    || replace(gen_random_uuid()::TEXT, '-', '');
  object_name TEXT;
  next_version_no BIGINT;
  reservation_created_at TIMESTAMPTZ := statement_timestamp();
  reservation_expires_at TIMESTAMPTZ;
  normalized_mime TEXT := lower(btrim(p_declared_mime_type));
  normalized_sha256 TEXT := lower(btrim(p_sha256_hex));
  recent_actor_reservation_count BIGINT;
  recent_slot_reservation_count BIGINT;
  result JSONB;
BEGIN
  IF (SELECT auth.jwt() ->> 'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required after ingress scanning'
      USING ERRCODE = '42501';
  END IF;
  IF p_organization_id IS NULL
    OR p_actor_auth_user_id IS NULL
    OR p_document_slot_id IS NULL
    OR p_request_id IS NULL
    OR p_original_filename IS NULL
    OR char_length(btrim(p_original_filename)) NOT BETWEEN 1 AND 255
    OR octet_length(btrim(p_original_filename)) > 1024
    OR btrim(p_original_filename) ~ '[[:cntrl:]]'
    OR normalized_mime NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    OR p_byte_size IS NULL
    OR p_byte_size NOT BETWEEN 1 AND 26214400
    OR normalized_sha256 !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'Valid private document upload metadata is required'
      USING ERRCODE = '22023';
  END IF;
  IF p_scan_result IS DISTINCT FROM 'clean' THEN
    RAISE EXCEPTION 'A clean ingress scan is required before reservation'
      USING ERRCODE = '22000';
  END IF;

  PERFORM platform_private.lock_p2h_request(p_request_id);

  SELECT * INTO actor
  FROM platform_private.require_scanned_upload_actor(
    p_organization_id,
    p_actor_auth_user_id,
    'document.upload'
  );

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'evo:p2h:upload-actor:' || p_organization_id::TEXT || ':'
        || actor.actor_auth_user_id::TEXT,
      0
    )
  );

  -- A retry may rescan the same immutable bytes. Validate the new proof, while
  -- durable replay returns the first committed scanner facts below.
  PERFORM platform_private.assert_clamd_scan_facts(
    p_scanner_engine,
    p_scanner_engine_version,
    p_scanner_signature_version,
    p_scanner_protocol,
    normalized_sha256,
    p_scanned_at
  );

  -- Preserve the established organization -> case -> slot lock order.
  SELECT student_case.* INTO case_row
  FROM platform.student_cases AS student_case
  JOIN platform.document_slots AS slot
    ON slot.organization_id = student_case.organization_id
    AND slot.student_case_id = student_case.id
  WHERE student_case.organization_id = p_organization_id
    AND slot.id = p_document_slot_id
    AND slot.removed_at IS NULL
    AND (
      platform_private.staff_can_access(p_organization_id, actor.actor_membership_id, 'document.upload', 'student_case', student_case.id)
      OR (
        actor.actor_role IS NOT DISTINCT FROM 'student'
        AND student_case.state IN ('active', 'closed')
        AND student_case.student_membership_id IS NOT DISTINCT FROM
          actor.actor_membership_id
        AND student_case.portal_activated_at IS NOT NULL
        AND platform_private.membership_has_active_scope(
          p_organization_id,
          actor.actor_membership_id,
          'student_case',
          student_case.id
        )
      )
    )
  FOR UPDATE OF student_case;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document is unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO slot_row
  FROM platform.document_slots AS slot
  WHERE slot.organization_id = p_organization_id
    AND slot.id = p_document_slot_id
    AND slot.student_case_id = case_row.id
    AND slot.removed_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document is unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO existing_reservation
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.request_id = p_request_id;
  IF FOUND THEN
    SELECT * INTO STRICT existing_version
    FROM platform.document_versions AS version
    WHERE version.organization_id = existing_reservation.organization_id
      AND version.id = existing_reservation.document_version_id;
    IF existing_reservation.organization_id IS DISTINCT FROM p_organization_id
      OR existing_reservation.document_slot_id IS DISTINCT FROM p_document_slot_id
      OR existing_reservation.uploader_profile_id IS DISTINCT FROM actor.actor_profile_id
      OR existing_reservation.uploader_membership_id IS DISTINCT FROM actor.actor_membership_id
      OR existing_reservation.uploader_auth_user_id IS DISTINCT FROM actor.actor_auth_user_id
      OR existing_version.original_filename IS DISTINCT FROM btrim(p_original_filename)
      OR existing_reservation.declared_mime_type IS DISTINCT FROM normalized_mime
      OR existing_reservation.byte_size IS DISTINCT FROM p_byte_size
      OR existing_reservation.sha256_hex IS DISTINCT FROM normalized_sha256
      OR existing_reservation.ingress_scan_required IS DISTINCT FROM TRUE
      OR existing_reservation.ingress_scan_result IS DISTINCT FROM p_scan_result
      OR existing_reservation.ingress_scanner_protocol IS DISTINCT FROM p_scanner_protocol
    THEN
      RAISE EXCEPTION 'request_id was already used with different upload inputs'
        USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object(
      'organization_id', existing_reservation.organization_id,
      'student_case_id', existing_reservation.student_case_id,
      'document_slot_id', existing_reservation.document_slot_id,
      'document_version_id', existing_reservation.document_version_id,
      'upload_reservation_id', existing_reservation.id,
      'bucket_id', existing_reservation.bucket_id,
      'object_name', existing_reservation.object_name,
      'expires_at', existing_reservation.expires_at,
      'declared_mime_type', existing_reservation.declared_mime_type,
      'byte_size', existing_reservation.byte_size,
      'sha256_hex', existing_reservation.sha256_hex,
      'ingress_scan_proof', TRUE,
      'ingress_scan_result', existing_reservation.ingress_scan_result,
      'ingress_scanner_engine', existing_reservation.ingress_scanner_engine,
      'ingress_scanner_engine_version',
        existing_reservation.ingress_scanner_engine_version,
      'ingress_scanner_signature_version',
        existing_reservation.ingress_scanner_signature_version,
      'ingress_scanner_protocol', existing_reservation.ingress_scanner_protocol,
      'ingress_scanned_at', existing_reservation.ingress_scanned_at,
      'storage_object_present', EXISTS (
        SELECT 1 FROM storage.objects AS object
        WHERE object.bucket_id = existing_reservation.bucket_id
          AND object.name = existing_reservation.object_name
      ),
      'document_slot_published', EXISTS (
        SELECT 1
        FROM platform_private.document_upload_finalizations AS finalization
        WHERE finalization.upload_reservation_id = existing_reservation.id
      )
    );
  END IF;

  -- A contextual saved draft cannot replace the legacy current pointer.
  IF EXISTS (
    SELECT 1
    FROM platform_private.document_upload_reservations AS reservation
    WHERE reservation.organization_id = p_organization_id
      AND reservation.document_slot_id = p_document_slot_id
      AND reservation.expires_at > reservation_created_at
      AND NOT EXISTS (
        SELECT 1
        FROM platform_private.document_upload_finalizations AS finalization
        WHERE finalization.upload_reservation_id = reservation.id
      )
  ) THEN
    RAISE EXCEPTION 'A document upload is already in progress'
      USING ERRCODE = 'PT409';
  END IF;

  SELECT count(*) INTO recent_actor_reservation_count
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.organization_id = p_organization_id
    AND reservation.uploader_auth_user_id = actor.actor_auth_user_id
    AND reservation.created_at > reservation_created_at - INTERVAL '1 hour';
  SELECT count(*) INTO recent_slot_reservation_count
  FROM platform_private.document_upload_reservations AS reservation
  WHERE reservation.organization_id = p_organization_id
    AND reservation.document_slot_id = p_document_slot_id
    AND reservation.created_at > reservation_created_at - INTERVAL '1 hour';
  IF recent_actor_reservation_count >= 60
    OR recent_slot_reservation_count >= 12
  THEN
    RAISE EXCEPTION 'Document upload request limit reached'
      USING ERRCODE = 'PT429';
  END IF;

  object_name := substring(object_token FROM 1 FOR 2) || '/'
    || substring(object_token FROM 3);
  SELECT COALESCE(MAX(version.version_no), 0) + 1 INTO next_version_no
  FROM platform.document_versions AS version
  WHERE version.organization_id = p_organization_id
    AND version.document_slot_id = p_document_slot_id;
  reservation_expires_at := reservation_created_at + INTERVAL '10 minutes';

  INSERT INTO platform.document_versions (
    id, organization_id, student_case_id, document_slot_id, version_no,
    original_filename, declared_mime_type, byte_size, sha256_hex,
    ingest_evidence_ref, submitted_by_membership_id,
    integrity_status, malware_status
  ) VALUES (
    version_id, p_organization_id, slot_row.student_case_id,
    p_document_slot_id, next_version_no, btrim(p_original_filename),
    normalized_mime, p_byte_size, normalized_sha256,
    'storage-reservation:' || reservation_id::TEXT,
    actor.actor_membership_id, 'pending', 'pending'
  );

  INSERT INTO platform_private.document_upload_reservations (
    application_upload_context_id, id, request_id, organization_id, student_case_id, document_slot_id,
    document_version_id, uploader_profile_id, uploader_membership_id,
    uploader_auth_user_id, bucket_id, object_name, declared_mime_type,
    byte_size, sha256_hex, expires_at, created_at,
    ingress_scan_required, ingress_scan_result, ingress_scanner_engine,
    ingress_scanner_engine_version, ingress_scanner_signature_version,
    ingress_scanner_protocol, ingress_scanned_at
  ) VALUES (
    p_context_id, reservation_id, p_request_id, p_organization_id, slot_row.student_case_id,
    p_document_slot_id, version_id, actor.actor_profile_id,
    actor.actor_membership_id, actor.actor_auth_user_id,
    'platform-documents', object_name, normalized_mime, p_byte_size,
    normalized_sha256, reservation_expires_at, reservation_created_at,
    TRUE, p_scan_result, p_scanner_engine, p_scanner_engine_version,
    p_scanner_signature_version, p_scanner_protocol, p_scanned_at
  );

  INSERT INTO platform_private.document_storage_bindings (
    id, organization_id, student_case_id, document_slot_id,
    document_version_id, upload_reservation_id, bucket_id, object_name,
    created_at
  ) VALUES (
    binding_id, p_organization_id, slot_row.student_case_id,
    p_document_slot_id, version_id, reservation_id,
    'platform-documents', object_name, reservation_created_at
  );

  result := jsonb_build_object(
    'organization_id', p_organization_id,
    'student_case_id', slot_row.student_case_id,
    'document_slot_id', p_document_slot_id,
    'document_version_id', version_id,
    'upload_reservation_id', reservation_id,
    'bucket_id', 'platform-documents',
    'object_name', object_name,
    'expires_at', reservation_expires_at,
    'declared_mime_type', normalized_mime,
    'byte_size', p_byte_size,
    'sha256_hex', normalized_sha256,
    'ingress_scan_proof', TRUE,
    'ingress_scan_result', p_scan_result,
    'ingress_scanner_engine', p_scanner_engine,
    'ingress_scanner_engine_version', p_scanner_engine_version,
    'ingress_scanner_signature_version', p_scanner_signature_version,
    'ingress_scanner_protocol', p_scanner_protocol,
    'ingress_scanned_at', p_scanned_at,
    'storage_object_present', FALSE,
    'document_slot_published', FALSE
  );

  INSERT INTO platform.audit_events (
    organization_id, actor_kind, actor_profile_id, actor_principal,
    action, resource_type, resource_id, before_state, after_state,
    reason, request_id
  ) VALUES (
    p_organization_id, 'user', actor.actor_profile_id,
    'auth:' || actor.actor_auth_user_id::TEXT,
    'document.upload.reserve', 'document_version', version_id,
    NULL, result, 'Private document upload reserved after clean ingress scan',
    p_request_id
  );

  RETURN result;
END
$function$;

-- platform.record_document_version_metadata(uuid,uuid,uuid,text,text,bigint,text,text,uuid): тело из 043, в списке типов добавлен Word.
CREATE OR REPLACE FUNCTION platform.record_document_version_metadata(p_organization_id uuid, p_document_slot_id uuid, p_submitted_by_membership_id uuid, p_original_filename text, p_declared_mime_type text, p_byte_size bigint, p_sha256_hex text, p_ingest_evidence_ref text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  preliminary_case_id UUID;
  target_case platform.student_cases%ROWTYPE;
  slot_row platform.document_slots%ROWTYPE;
  submitter RECORD;
  replayed JSONB;
  created_version_id UUID := gen_random_uuid();
  next_version_no BIGINT;
  result JSONB;
  fixed_reason CONSTANT TEXT :=
    'Pending document metadata recorded without Storage claim';
BEGIN
  PERFORM platform_private.application_document_legacy_upload_guard(p_request_id,NULL);
  IF (SELECT auth.jwt() ->> 'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION
      'Service role is required'
      USING ERRCODE = '42501';
  END IF;

  PERFORM platform_private.lock_p2e_request(p_request_id);

  IF p_document_slot_id IS NULL
    OR p_submitted_by_membership_id IS NULL
    OR p_original_filename IS NULL
    OR btrim(p_original_filename) = ''
    OR lower(btrim(p_declared_mime_type)) NOT IN (
      'application/pdf',
      'image/jpeg',
      'image/png',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    )
    OR p_byte_size IS NULL
    OR p_byte_size NOT BETWEEN 1 AND 26214400
    OR lower(btrim(p_sha256_hex)) !~ '^[0-9a-f]{64}$'
    OR p_ingest_evidence_ref IS NULL
    OR btrim(p_ingest_evidence_ref) = ''
  THEN
    RAISE EXCEPTION
      'Valid pending document metadata is required'
      USING ERRCODE = '22023';
  END IF;

  replayed := platform_private.replay_audit(
    p_request_id,
    'document.version.record',
    'document_version',
    NULL,
    fixed_reason,
    jsonb_build_object(
      'organization_id', p_organization_id,
      'document_slot_id', p_document_slot_id,
      'submitted_by_membership_id', p_submitted_by_membership_id,
      'original_filename', btrim(p_original_filename),
      'declared_mime_type', lower(btrim(p_declared_mime_type)),
      'byte_size', p_byte_size,
      'sha256_hex', lower(btrim(p_sha256_hex)),
      'ingest_evidence_ref', btrim(p_ingest_evidence_ref),
      'integrity_status', 'pending',
      'malware_status', 'pending'
    )
  );
  IF replayed IS NOT NULL THEN
    RETURN replayed;
  END IF;

  PERFORM 1 FROM platform.organizations o WHERE o.id=p_organization_id FOR KEY SHARE;
  SELECT slot.student_case_id
  INTO preliminary_case_id
  FROM platform.document_slots AS slot
  WHERE slot.organization_id = p_organization_id
    AND slot.id = p_document_slot_id;

  IF preliminary_case_id IS NULL THEN
    RAISE EXCEPTION
      'Document slot is unavailable'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO target_case
  FROM platform.student_cases AS student_case
  WHERE student_case.organization_id = p_organization_id
    AND student_case.id = preliminary_case_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Student case is unavailable'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO slot_row
  FROM platform.document_slots AS slot
  WHERE slot.organization_id = p_organization_id
    AND slot.id = p_document_slot_id
    AND slot.student_case_id = target_case.id
  FOR UPDATE;

  IF NOT FOUND OR slot_row.status = 'approved' THEN
    RAISE EXCEPTION
      'Document slot is unavailable for a new version'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    membership.id AS membership_id,
    membership."current_role" AS business_role,
    profile.id AS profile_id
  INTO submitter
  FROM platform.organization_memberships AS membership
  JOIN platform.profiles AS profile
    ON profile.id = membership.profile_id
  JOIN platform.organizations AS organization
    ON organization.id = membership.organization_id
  LEFT JOIN platform.role_bundle_versions AS bundle
    ON bundle.id = membership.current_bundle_id
    AND bundle.role = membership."current_role"
  WHERE membership.organization_id = p_organization_id
    AND membership.id = p_submitted_by_membership_id
    AND membership.status = 'active'
    AND profile.status = 'active'
    AND organization.status = 'active'
    AND (membership."current_role" IS DISTINCT FROM 'student' OR bundle.status='published')
    AND (
      (
        membership."current_role" = 'student'
        AND membership.id = target_case.student_membership_id
        AND target_case.state IN ('active', 'closed')
        AND target_case.portal_activated_at IS NOT NULL
        AND platform_private.membership_has_active_scope(
          p_organization_id,
          membership.id,
          'student_case',
          target_case.id
        )
      )
      OR platform_private.staff_can_access(p_organization_id,membership.id,
        'document.upload','document_slot',p_document_slot_id)
    )
  FOR UPDATE OF membership, profile, organization;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Live scoped document submitter is required'
      USING ERRCODE = '42501';
  END IF;

  replayed := platform_private.replay_audit(
    p_request_id,
    'document.version.record',
    'document_version',
    NULL,
    fixed_reason,
    jsonb_build_object(
      'organization_id', p_organization_id,
      'document_slot_id', p_document_slot_id,
      'submitted_by_membership_id', p_submitted_by_membership_id,
      'original_filename', btrim(p_original_filename),
      'declared_mime_type', lower(btrim(p_declared_mime_type)),
      'byte_size', p_byte_size,
      'sha256_hex', lower(btrim(p_sha256_hex)),
      'ingest_evidence_ref', btrim(p_ingest_evidence_ref),
      'integrity_status', 'pending',
      'malware_status', 'pending'
    )
  );
  IF replayed IS NOT NULL THEN
    RETURN replayed;
  END IF;

  SELECT COALESCE(MAX(version.version_no), 0) + 1 INTO next_version_no
  FROM platform.document_versions AS version
  WHERE version.organization_id=p_organization_id AND version.document_slot_id=p_document_slot_id;

  INSERT INTO platform.document_versions (
    id,
    organization_id,
    student_case_id,
    document_slot_id,
    version_no,
    original_filename,
    declared_mime_type,
    byte_size,
    sha256_hex,
    ingest_evidence_ref,
    submitted_by_membership_id,
    integrity_status,
    malware_status
  )
  VALUES (
    created_version_id,
    p_organization_id,
    target_case.id,
    p_document_slot_id,
    next_version_no,
    btrim(p_original_filename),
    lower(btrim(p_declared_mime_type)),
    p_byte_size,
    lower(btrim(p_sha256_hex)),
    btrim(p_ingest_evidence_ref),
    p_submitted_by_membership_id,
    'pending',
    'pending'
  );

  UPDATE platform.document_slots AS slot
  SET
    status = 'submitted',
    current_version_id = created_version_id,
    current_version_no = next_version_no
  WHERE slot.organization_id = p_organization_id
    AND slot.id = p_document_slot_id;

  result := jsonb_build_object(
    'organization_id', p_organization_id,
    'document_version_id', created_version_id,
    'document_slot_id', p_document_slot_id,
    'student_case_id', target_case.id,
    'version_no', next_version_no,
    'submitted_by_membership_id', p_submitted_by_membership_id,
    'original_filename', btrim(p_original_filename),
    'declared_mime_type', lower(btrim(p_declared_mime_type)),
    'byte_size', p_byte_size,
    'sha256_hex', lower(btrim(p_sha256_hex)),
    'ingest_evidence_ref', btrim(p_ingest_evidence_ref),
    'integrity_status', 'pending',
    'malware_status', 'pending',
    'storage_proof', FALSE
  );

  INSERT INTO platform.audit_events (
    organization_id,
    actor_kind,
    actor_profile_id,
    actor_principal,
    action,
    resource_type,
    resource_id,
    before_state,
    after_state,
    reason,
    request_id
  )
  VALUES (
    p_organization_id,
    'service',
    NULL,
    'service:platform-document-metadata',
    'document.version.record',
    'document_version',
    created_version_id,
    NULL,
    result,
    fixed_reason,
    p_request_id
  );

  RETURN result;
END
$function$;

-- platform_private.application_document_metadata(jsonb): тело из 228, в списке типов добавлен Word.
CREATE OR REPLACE FUNCTION platform_private.application_document_metadata(p_file jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT COALESCE(platform_private.requirements_editor_keys(p_file,ARRAY['originalFilename','declaredMimeType','byteSize','sha256Hex'])
 AND jsonb_typeof(p_file->'originalFilename')='string' AND length(p_file->>'originalFilename') BETWEEN 1 AND 255
 AND octet_length(p_file->>'originalFilename')<=1024 AND p_file->>'originalFilename'=platform_private.requirements_editor_trim(p_file->>'originalFilename')
 AND p_file->>'originalFilename' !~ '[[:cntrl:]/\\]' AND p_file->>'originalFilename' !~ U&'[\0001-\001F\007F-\009F]' AND jsonb_typeof(p_file->'declaredMimeType')='string'
 AND p_file->>'declaredMimeType' IN ('application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document')
 AND platform_private.requirements_editor_version(p_file->'byteSize') AND (p_file->>'byteSize')::NUMERIC<=26214400
 AND jsonb_typeof(p_file->'sha256Hex')='string' AND p_file->>'sha256Hex' ~ '^[0-9a-f]{64}$',FALSE)
$function$;

COMMIT;
