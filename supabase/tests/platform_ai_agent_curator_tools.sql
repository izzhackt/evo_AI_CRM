\set ON_ERROR_STOP on
-- Boundary suite for the curator tools migration («Инструменты кураторов на весь путь студента», 31.12.2026). Runs on the real
-- chain right after it inside one transaction that is rolled back. Synthetic data only; no provider, no real person.
--
-- Proves:
--  1. a curator agent is closed to another direction: case, slot, lead, client and conversation ids are `forbidden`, the lists
--     (cases, clients, tasks, payments, conversations) show only its own direction; the director still sees both;
--  2. get_case_anketa returns field keys only (no value ever), missing and unconfirmed;
--  3. the four proposals are saved as pending suggestions, a new one about the same object replaces the old one, a repeat returns the
--     first answer; wrong state, wrong object, forbidden wording, a declined consent and a disabled agent are refused;
--  4. «Принять» runs the staff command with the staff member's own right (review with a remark, slot deadlines, application
--     «Подготовка», board step) and refuses a stale proposal; «Не то» dismisses; a repeat replays the receipt;
--     rights: a read-only curator, sales, another organization, service_role and anon are refused;
--  5. a slot deadline changes only through set_document_slot_deadline_v1; the old next-step decision refuses the new kinds;
--  6. a client with a case in both directions shows each curator only their own leads, cases, chats and notes (an ambiguous
--     lead or chat is closed to both); a caseless lead that names another direction is closed; replaced, decided and outdated
--     proposals answer truthfully;
--  7. a catalog «doctorate» becomes an application «phd»; a card hidden from the board gets no step and no stale step moves it.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A513_CURATOR_TOOLS_SUITE_START

CREATE FUNCTION pg_temp.a513_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a513_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A513: %', message; END IF;
END
$$;
-- The agent tool as the service role: the answer or {error, message}.
CREATE FUNCTION pg_temp.a513_tool(p_tool TEXT, p_args JSONB, p_agent TEXT DEFAULT 'curator-cn', p_org INTEGER DEFAULT 1)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_claims TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  BEGIN
    EXECUTE format('SELECT platform.ai_agent_tool_%s_v1($1,$2,$3)', p_tool) INTO result USING pg_temp.a513_id(p_org), p_agent, p_args;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(v_claims, ''), TRUE);
  RETURN result;
END
$$;

CREATE TEMP TABLE a513_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN, claims TEXT);
GRANT SELECT ON a513_actors TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.a513_id(INTEGER), pg_temp.a513_assert(BOOLEAN, TEXT) TO authenticated, service_role;

-- A staff command as the given actor: the answer or {error, message}.
CREATE FUNCTION pg_temp.a513_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_claims TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT a.claims FROM a513_actors a WHERE a.n = p_actor), TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(v_claims, ''), TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.a513_decide(p_actor INTEGER, p_suggestion JSONB, p_decision TEXT, p_request INTEGER, p_reason TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a513_staff(p_actor, format('SELECT platform.agent_proposal_decide_v1(%L, %L, %L, %L, %L)', pg_temp.a513_id(1),
    p_suggestion ->> 'suggestion_id', p_decision, p_reason, pg_temp.a513_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a513_status(p_suggestion JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT status FROM platform_private.agent_suggestions WHERE id = (p_suggestion ->> 'suggestion_id')::UUID
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Org 1: 1 Admin, 2 Curator (document.review, document.manage, application.manage, board step), 3 Curator with read only,
-- 4 Sales, 6 Student with portal and consent, 7 Student with portal who declined AI. Org 2: 5 Admin.
-- Cases: 701 CN (student 6), 702 MY, 703 CN (student 7, declined), 704 CN closed, 705 CN without a portal; 706 org 2 (CN);
-- 707 CN and 708 MY of one client with two directions (leads 613 and 614; lead 615 has no case).
-- ---------------------------------------------------------------------------
INSERT INTO a513_actors(n, org, coarse, sysadmin) VALUES (1, 1, 'admin', TRUE), (2, 1, 'curator', FALSE), (3, 1, 'curator', FALSE),
  (4, 1, 'sales', FALSE), (5, 2, 'admin', TRUE), (6, 1, 'student', FALSE), (7, 1, 'student', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a513_id(1), 'A513 Fictional organization', 'active'), (pg_temp.a513_id(2), 'A513 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a513_id(100 + n), 'a513-' || n || '@example.invalid', '{}'::JSONB FROM a513_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a513_id(200 + n), pg_temp.a513_id(100 + n), 'A513 Actor ' || n, 'active', 1 FROM a513_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a513_id(300 + a.n), pg_temp.a513_id(a.org), pg_temp.a513_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin
  FROM a513_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a513_id(401), pg_temp.a513_id(1), 'organization', pg_temp.a513_id(1), 1),
  (pg_temp.a513_id(402), pg_temp.a513_id(2), 'organization', pg_temp.a513_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a513_id(1), pg_temp.a513_id(301), pg_temp.a513_id(401), 1, 1, TRUE, 'system', 'A513 synthetic organization scope', pg_temp.a513_id(601)),
  (pg_temp.a513_id(2), pg_temp.a513_id(305), pg_temp.a513_id(402), 1, 1, TRUE, 'system', 'A513 synthetic organization scope', pg_temp.a513_id(602));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.a513_id(420 + k), pg_temp.a513_id(CASE WHEN k = 6 THEN 2 ELSE 1 END), 'student_case', pg_temp.a513_id(700 + k), 1
  FROM generate_series(1, 8) AS k;

-- The student of case 701 has access to their own case (a notification about a returned document needs a live recipient).
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a513_id(1), pg_temp.a513_id(306), pg_temp.a513_id(421), 1, 1, TRUE, 'system', 'A513 synthetic student case scope', pg_temp.a513_id(603));

SELECT platform_private.ai_agents_ensure_rows(pg_temp.a513_id(1));
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a513_id(2));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id IN (pg_temp.a513_id(1), pg_temp.a513_id(2))
  AND key IN ('curator-cn', 'curator-my', 'director', 'sales');
-- 'curator-eu' stays disabled.

SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.student_ai_consents (organization_id, auth_user_id, status, policy_version, source) VALUES
  (pg_temp.a513_id(1), pg_temp.a513_id(106), 'granted', platform_private.student_ai_consent_policy_version(), 'portal_web'),
  (pg_temp.a513_id(1), pg_temp.a513_id(107), 'declined', platform_private.student_ai_consent_policy_version(), 'portal_web');
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name) VALUES
  (pg_temp.a513_id(501), pg_temp.a513_id(1), 'А513 Клиент Китай', 'а513 клиент китай'),
  (pg_temp.a513_id(502), pg_temp.a513_id(1), 'А513 Клиент Малайзия', 'а513 клиент малайзия'),
  (pg_temp.a513_id(503), pg_temp.a513_id(1), 'А513 Клиент Двойной', 'а513 клиент двойной');
INSERT INTO platform.leads (id, organization_id, client_id, stage_key, source_key, lifecycle_state) VALUES
  (pg_temp.a513_id(611), pg_temp.a513_id(1), pg_temp.a513_id(501), 'qualified', 'whatsapp', 'converted'),
  (pg_temp.a513_id(612), pg_temp.a513_id(1), pg_temp.a513_id(502), 'qualified', 'whatsapp', 'converted'),
  (pg_temp.a513_id(613), pg_temp.a513_id(1), pg_temp.a513_id(503), 'qualified', 'whatsapp', 'converted'),
  (pg_temp.a513_id(614), pg_temp.a513_id(1), pg_temp.a513_id(503), 'qualified', 'whatsapp', 'converted'),
  (pg_temp.a513_id(615), pg_temp.a513_id(1), pg_temp.a513_id(503), 'qualified', 'whatsapp', 'open'),
  (pg_temp.a513_id(616), pg_temp.a513_id(1), pg_temp.a513_id(501), 'qualified', 'whatsapp', 'open');
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, portal_activated_at, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, operational_stage, state,
  handoff_at, closed_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage, canonical_client_id,
  canonical_lead_id)
SELECT pg_temp.a513_id(700 + f.k), pg_temp.a513_id(CASE WHEN f.k = 6 THEN 2 ELSE 1 END),
  CASE WHEN f.student IS NOT NULL THEN pg_temp.a513_id(300 + f.student) END, CASE WHEN f.student IS NOT NULL THEN clock_timestamp() END,
  pg_temp.a513_id(304), pg_temp.a513_id(CASE WHEN f.k = 6 THEN 305 ELSE 302 END), 'synthetic:a513:' || f.k,
  'A513 Student ' || (700 + f.k), f.country, 'bachelor', 'contract_confirmed', f.state::platform.student_case_state, clock_timestamp(),
  CASE WHEN f.state = 'closed' THEN clock_timestamp() END, pg_temp.a513_id(420 + f.k), 1, f.direction, 'documents',
  CASE f.k WHEN 1 THEN pg_temp.a513_id(501) WHEN 2 THEN pg_temp.a513_id(502) WHEN 7 THEN pg_temp.a513_id(503)
    WHEN 8 THEN pg_temp.a513_id(503) END,
  CASE f.k WHEN 1 THEN pg_temp.a513_id(611) WHEN 2 THEN pg_temp.a513_id(612) WHEN 7 THEN pg_temp.a513_id(613)
    WHEN 8 THEN pg_temp.a513_id(614) END
FROM (VALUES (1, 'CN', 'CN', 'active', 6), (2, 'MY', 'MY', 'active', NULL::INTEGER), (3, 'CN', 'CN', 'active', 7),
  (4, 'CN', 'CN', 'closed', NULL), (5, 'CN', 'CN', 'active', NULL), (6, 'CN', 'CN', 'active', NULL),
  (7, 'CN', 'CN', 'active', NULL), (8, 'MY', 'MY', 'active', NULL)) AS f(k, country, direction, state, student);

-- Chats: 901 of the MY case (curator queue, bound to the case); 902 of the CN client, sales queue, no case.
INSERT INTO platform.communication_conversations (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  queue, subject, current_scope_id, current_scope_version, created_from_webhook_event_id, canonical_lead_id, canonical_client_id,
  student_case_id, sales_authority_source, waha_session_name, amocrm_account_id, amocrm_lead_id, amocrm_contact_id) VALUES
  (pg_temp.a513_id(901), pg_temp.a513_id(1), pg_temp.a513_id(304), pg_temp.a513_id(302), 'curator', 'A513 chat MY', pg_temp.a513_id(401), 1,
    pg_temp.a513_id(951), pg_temp.a513_id(612), pg_temp.a513_id(502), pg_temp.a513_id(702), 'provider_linked', 'crm_primary', 5130001, 5130002, 5130003),
  (pg_temp.a513_id(902), pg_temp.a513_id(1), pg_temp.a513_id(304), NULL, 'sales', 'A513 chat CN', pg_temp.a513_id(401), 1,
    pg_temp.a513_id(952), pg_temp.a513_id(611), pg_temp.a513_id(501), NULL, 'platform_intake', 'crm_primary', NULL, NULL, NULL);
INSERT INTO platform.communication_conversations (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  queue, subject, current_scope_id, current_scope_version, created_from_webhook_event_id, canonical_lead_id, canonical_client_id,
  student_case_id, sales_authority_source, waha_session_name, amocrm_account_id, amocrm_lead_id, amocrm_contact_id) VALUES
  (pg_temp.a513_id(903), pg_temp.a513_id(1), pg_temp.a513_id(304), pg_temp.a513_id(302), 'curator', 'A513 chat of the CN lead, MY case',
    pg_temp.a513_id(401), 1, pg_temp.a513_id(953), pg_temp.a513_id(613), pg_temp.a513_id(503), pg_temp.a513_id(708), 'provider_linked',
    'crm_primary', 5130011, 5130012, 5130013),
  (pg_temp.a513_id(904), pg_temp.a513_id(1), pg_temp.a513_id(304), NULL, 'sales', 'A513 chat of the caseless lead',
    pg_temp.a513_id(401), 1, pg_temp.a513_id(954), pg_temp.a513_id(615), pg_temp.a513_id(503), NULL, 'platform_intake',
    'crm_primary', NULL, NULL, NULL);
INSERT INTO platform.communication_messages (id, organization_id, conversation_id, sender_participant_id, direction, body_text,
  language, source_webhook_event_id, message_identity_source)
SELECT pg_temp.a513_id(960 + n), pg_temp.a513_id(1), pg_temp.a513_id(900 + n), pg_temp.a513_id(970), 'inbound',
  CASE WHEN n = 3 THEN 'A513 MY SECRET message' ELSE 'A513 message' END, 'ru', pg_temp.a513_id(950 + n),
  'private_waha_history_binding' FROM generate_series(1, 4) n;
INSERT INTO platform.case_notes (organization_id, lead_id, student_case_id, body, created_by_membership_id)
SELECT pg_temp.a513_id(1), CASE WHEN f.lead IS NOT NULL THEN pg_temp.a513_id(f.lead) END,
  CASE WHEN f.kase IS NOT NULL THEN pg_temp.a513_id(f.kase) END, f.body, pg_temp.a513_id(302)
FROM (VALUES (613, NULL::INTEGER, 'A513 note of the CN lead'), (614, NULL, 'A513 note of the MY lead'),
  (615, NULL, 'A513 note of the caseless lead'), (NULL, 708, 'A513 note of the MY case')) AS f(lead, kase, body);

-- Documents: 1301 submitted (version 1401), 1302 required, 1303 approved, 1304 of the MY case, 1305 submitted (case 703,
-- declined), 1306 submitted (case 705, no portal, version 1402).
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label, group_label,
  intent_kind, current_version_id, current_version_no, created_at)
SELECT pg_temp.a513_id(f.slot), pg_temp.a513_id(1), pg_temp.a513_id(f.kase), f.status::platform.document_slot_status,
  pg_temp.a513_id(302), f.label, 'Личные', 'custom', CASE WHEN f.version IS NOT NULL THEN pg_temp.a513_id(f.version) END,
  CASE WHEN f.version IS NOT NULL THEN 1 END, clock_timestamp() + f.slot * INTERVAL '1 second'
FROM (VALUES (1301, 701, 'submitted', 'Паспорт', 1401), (1302, 701, 'required', 'Аттестат', NULL), (1303, 701, 'approved', 'Фото', 1403),
  (1304, 702, 'required', 'Паспорт МУ', NULL), (1305, 703, 'submitted', 'Паспорт отказ', 1405),
  (1306, 705, 'submitted', 'Справка', 1402)) AS f(slot, kase, status, label, version);
INSERT INTO platform.document_versions (id, organization_id, student_case_id, document_slot_id, version_no, original_filename,
  declared_mime_type, byte_size, sha256_hex, ingest_evidence_ref, submitted_by_membership_id, integrity_status, malware_status,
  malware_scan_attestation_id)
SELECT pg_temp.a513_id(f.version), pg_temp.a513_id(1), pg_temp.a513_id(f.kase), pg_temp.a513_id(f.slot), 1, 'a513.pdf',
  'application/pdf', 100, repeat('a', 64), 'a513-synthetic', pg_temp.a513_id(302), 'verified', 'clean', pg_temp.a513_id(1499)
FROM (VALUES (1401, 701, 1301), (1402, 705, 1306), (1403, 701, 1303), (1405, 703, 1305)) AS f(version, kase, slot);

-- The approved file needs a ClamAV proof (the upload chain itself is not under test).
INSERT INTO platform_private.document_upload_finalizations (id, request_id, organization_id, upload_reservation_id, student_case_id,
  document_version_id, document_slot_id, finalization_audit_event_id, bucket_id, object_name, published_version_no, object_created_at)
VALUES (pg_temp.a513_id(1601), pg_temp.a513_id(1602), pg_temp.a513_id(1), pg_temp.a513_id(1603), pg_temp.a513_id(705),
  pg_temp.a513_id(1402), pg_temp.a513_id(1306), pg_temp.a513_id(1604), 'platform-documents', 'aa/' || repeat('b', 62), 1,
  clock_timestamp());
INSERT INTO platform_private.document_malware_scan_attestations (id, request_id, organization_id, student_case_id, document_slot_id,
  document_version_id, upload_finalization_id, scanned_sha256_hex, scanner_engine, scanner_engine_version,
  scanner_signature_version, scanner_protocol, scanned_at)
VALUES (pg_temp.a513_id(1499), pg_temp.a513_id(1605), pg_temp.a513_id(1), pg_temp.a513_id(705), pg_temp.a513_id(1306),
  pg_temp.a513_id(1402), pg_temp.a513_id(1601), repeat('a', 64), 'ClamAV', '1.4.2', '27500', 'clamd-zinstream-v1', clock_timestamp());

-- Money and tasks of both directions.
INSERT INTO platform.payment_obligations (id, organization_id, student_case_id, label, category, amount_minor, currency, due_at,
  next_action, total_paid_minor, total_refunded_minor, created_by_membership_id)
SELECT pg_temp.a513_id(1700 + k), pg_temp.a513_id(1), pg_temp.a513_id(700 + k), 'Транш', 'evo_service_fee', 100000 * k, 'USD',
  clock_timestamp() - INTERVAL '5 days', 'Ждать', 0, 0, pg_temp.a513_id(302) FROM generate_series(1, 2) k;
INSERT INTO platform.case_tasks (id, organization_id, student_case_id, task_type, title, assignee_membership_id,
  created_by_membership_id, status, priority)
SELECT pg_temp.a513_id(1900 + k), pg_temp.a513_id(1), pg_temp.a513_id(700 + k), 'manual', 'A513 task ' || k, pg_temp.a513_id(302),
  pg_temp.a513_id(302), 'open', 'normal' FROM generate_series(1, 2) k;

-- Anketa of case 701: a date of birth on the card, one confirmed field, one unconfirmed field.
INSERT INTO platform.student_profiles (id, organization_id, student_case_id, revision, date_of_birth, consent_status,
  created_by_membership_id, updated_by_membership_id)
VALUES (pg_temp.a513_id(1800), pg_temp.a513_id(1), pg_temp.a513_id(701), 1, DATE '2008-05-04', 'not_recorded', pg_temp.a513_id(302),
  pg_temp.a513_id(302));
INSERT INTO platform.student_profile_fields (organization_id, student_case_id, student_profile_id, field_key, value, review_state,
  profile_revision, reviewed_at, reviewed_by_membership_id)
VALUES (pg_temp.a513_id(1), pg_temp.a513_id(701), pg_temp.a513_id(1800), 'passport_number', 'A513SECRET777', 'confirmed', 1,
    clock_timestamp(), pg_temp.a513_id(302)),
  (pg_temp.a513_id(1), pg_temp.a513_id(701), pg_temp.a513_id(1800), 'student_first_name', 'Тайное-имя-513', 'needs_review', 1,
    NULL, NULL);

-- Catalog: one university with one program (the content validator is not under test: dropped for this rolled-back run).
ALTER TABLE platform_private.university_catalog_publications DROP CONSTRAINT university_catalog_publications_content_check;
INSERT INTO platform.catalog_institutions (id, organization_id, institution_kind, institution_name, country_code, city,
  source_registry_id, source_revision, import_batch_id, source_record_key, approved_by_membership_id)
VALUES (pg_temp.a513_id(1501), pg_temp.a513_id(1), 'university', 'A513 University', 'CN', 'Harbin', pg_temp.a513_id(1502),
  'a513-rev-0001', pg_temp.a513_id(1503), 'rec_' || repeat('5', 32), pg_temp.a513_id(301));
INSERT INTO platform_private.university_catalog_publications (id, organization_id, institution_id, base_version, version, content,
  source_registry_id, status, reason, created_by_membership_id, reviewed_at, reviewed_by_membership_id)
VALUES (pg_temp.a513_id(1500), pg_temp.a513_id(1), pg_temp.a513_id(1501), 0, 1, jsonb_build_object('name', 'A513 University',
  'country', 'CN', 'programs', jsonb_build_array(jsonb_build_object('id', 'cs-bsc', 'title', 'A513 Computer Science',
  'level', 'bachelor'), jsonb_build_object('id', 'cs-phd', 'title', 'A513 Computer Science PhD', 'level', 'doctorate'))),
  pg_temp.a513_id(1502), 'published', 'A513 synthetic publication', pg_temp.a513_id(301), clock_timestamp(),
  pg_temp.a513_id(301));
SET LOCAL session_replication_role = origin;

-- Staff roles through the installed commands: the curator of own cases and a read-only curator.
CREATE TEMP TABLE a513_roles(role_id UUID, membership_id UUID, keys JSONB, request_base INTEGER);
INSERT INTO a513_roles VALUES
  (pg_temp.a513_id(801), pg_temp.a513_id(302), '["case.read.full","case.update.append","case.route.manage","document.review","document.manage","application.manage"]', 810),
  (pg_temp.a513_id(802), pg_temp.a513_id(303), '["case.read.full"]', 820);
GRANT SELECT ON a513_roles TO authenticated;
UPDATE a513_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a513_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a513_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT WHERE a.n = 1;
SELECT claims AS a513_admin FROM a513_actors WHERE n = 1 \gset
SET LOCAL request.jwt.claims TO :'a513_admin';
SET LOCAL ROLE authenticated;
DO $a513_roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM a513_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a513_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A513 role ' || r.request_base, 'description', 'Curator tools synthetic role', 'permissionKeys', r.keys),
      'A513 create role', pg_temp.a513_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a513_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a513_id(1), r.role_id, 1) ->> 'impactFingerprint', 'A513 publish role', pg_temp.a513_id(r.request_base + 2));
    PERFORM platform.staff_role_assignments_save(pg_temp.a513_id(1), r.membership_id, 1,
      jsonb_build_array(jsonb_build_object('roleId', r.role_id, 'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', r.role_id, 'roleVersion', 2, 'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'A513 grant role', pg_temp.a513_id(r.request_base + 3));
  END LOOP;
END
$a513_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';
UPDATE a513_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a513_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a513_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT WHERE a.n <= 5;

-- ---------------------------------------------------------------------------
-- 1. Direction.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a513_assert(pg_temp.a513_tool(t.tool, t.args) ->> 'message' = 'forbidden', 'CN curator is closed to ' || t.what)
FROM (VALUES
  ('get_case_dossier', jsonb_build_object('case_id', pg_temp.a513_id(702)), 'a MY case'),
  ('get_case', jsonb_build_object('case_id', pg_temp.a513_id(702)), 'a MY case card'),
  ('get_lead_dossier', jsonb_build_object('lead_id', pg_temp.a513_id(612)), 'a MY lead'),
  ('get_client_card', jsonb_build_object('client_id', pg_temp.a513_id(502)), 'a MY client'),
  ('get_conversation', jsonb_build_object('conversation_id', pg_temp.a513_id(901)), 'the MY chat'),
  ('get_document_file', jsonb_build_object('slot_id', pg_temp.a513_id(1304)), 'a MY document'),
  ('get_case_anketa', jsonb_build_object('case_id', pg_temp.a513_id(702)), 'a MY anketa'),
  ('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(702), 'stage', 'visa', 'reason', 'A513'), 'a MY case step'),
  ('create_task', jsonb_build_object('case_id', pg_temp.a513_id(702), 'title', 'A513'), 'a task in a MY case')
) AS t(tool, args, what);
SELECT pg_temp.a513_assert(pg_temp.a513_tool('get_conversation', jsonb_build_object('conversation_id', pg_temp.a513_id(902))) ->> 'error' IS NULL,
  'the chat of the own client is open');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('get_case_dossier', jsonb_build_object('case_id', pg_temp.a513_id(702)), 'director') ->> 'error' IS NULL,
  'the director has no direction and still sees a MY case');
SELECT pg_temp.a513_tool('list_student_cases', '{}'::JSONB)::TEXT AS a513_cases \gset
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(701)::TEXT IN :'a513_cases') > 0 AND position(pg_temp.a513_id(702)::TEXT IN :'a513_cases') = 0,
  'the case list has only CN');
SELECT pg_temp.a513_tool('search_clients', '{"query":"а513 клиент"}'::JSONB)::TEXT AS a513_clients \gset
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(501)::TEXT IN :'a513_clients') > 0 AND position(pg_temp.a513_id(502)::TEXT IN :'a513_clients') = 0,
  'the client search has only CN');
SELECT pg_temp.a513_tool('list_tasks', '{}'::JSONB)::TEXT AS a513_tasks \gset
SELECT pg_temp.a513_assert(position('A513 task 1' IN :'a513_tasks') > 0 AND position('A513 task 2' IN :'a513_tasks') = 0,
  'the task list has only CN');
SELECT pg_temp.a513_tool('payments_summary', '{}'::JSONB)::TEXT AS a513_money \gset
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(701)::TEXT IN :'a513_money') > 0 AND position(pg_temp.a513_id(702)::TEXT IN :'a513_money') = 0,
  'the payments have only CN');
SELECT pg_temp.a513_tool('list_conversations', '{"filter":"all","queue":"all"}'::JSONB)::TEXT AS a513_chats \gset
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(902)::TEXT IN :'a513_chats') > 0 AND position(pg_temp.a513_id(901)::TEXT IN :'a513_chats') = 0,
  'the chat list has only CN');
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(702)::TEXT IN pg_temp.a513_tool('list_student_cases', '{}'::JSONB, 'sales')::TEXT) > 0,
  'sales (no direction) still lists both');

-- One client, a CN case and a MY case: the CN curator gets the CN side only; ambiguous lead 615 and its chat stay closed.
SELECT pg_temp.a513_tool('get_client_card', jsonb_build_object('client_id', pg_temp.a513_id(503)))::TEXT AS a513_card \gset
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(707)::TEXT IN :'a513_card') > 0
  AND position(pg_temp.a513_id(613)::TEXT IN :'a513_card') > 0 AND position('A513 note of the CN lead' IN :'a513_card') > 0,
  'the card of a two-direction client opens with the CN side');
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(708)::TEXT IN :'a513_card') = 0 AND position(pg_temp.a513_id(614)::TEXT IN :'a513_card') = 0
  AND position(pg_temp.a513_id(615)::TEXT IN :'a513_card') = 0 AND position(pg_temp.a513_id(903)::TEXT IN :'a513_card') = 0
  AND position(pg_temp.a513_id(904)::TEXT IN :'a513_card') = 0 AND :'a513_card' !~ 'MY lead|MY case|caseless',
  'no MY or ambiguous case, lead, chat or note on the card');
SELECT pg_temp.a513_assert(pg_temp.a513_tool(t.tool, t.args) ->> 'message' = 'forbidden', 'CN curator is closed to ' || t.what)
FROM (VALUES
  ('get_lead', jsonb_build_object('lead_id', pg_temp.a513_id(614)), 'the MY lead of the same client'),
  ('get_lead_dossier', jsonb_build_object('lead_id', pg_temp.a513_id(614)), 'its dossier'),
  ('get_lead', jsonb_build_object('lead_id', pg_temp.a513_id(615)), 'an ambiguous lead'),
  ('add_note', jsonb_build_object('lead_id', pg_temp.a513_id(614), 'body', 'A513'), 'a note on the MY lead'),
  ('create_task', jsonb_build_object('lead_id', pg_temp.a513_id(614), 'title', 'A513'), 'a task on the MY lead'),
  ('get_conversation', jsonb_build_object('conversation_id', pg_temp.a513_id(903)), 'a chat bound to the MY case'),
  ('get_conversation', jsonb_build_object('conversation_id', pg_temp.a513_id(904)), 'an ambiguous chat')
) AS t(tool, args, what);
SELECT pg_temp.a513_tool('get_lead', jsonb_build_object('lead_id', pg_temp.a513_id(613))) AS a513_lead \gset
SELECT pg_temp.a513_assert(:'a513_lead'::JSONB ->> 'error' IS NULL AND (:'a513_lead'::JSONB -> 'conversation_ids') = '[]'::JSONB,
  'the own lead opens without the chat of the MY case');
SELECT pg_temp.a513_tool('get_lead_dossier', jsonb_build_object('lead_id', pg_temp.a513_id(613)))::TEXT AS a513_dossier \gset
SELECT pg_temp.a513_assert(:'a513_dossier'::JSONB -> 'conversation' ->> 'reason' = 'other_direction'
  AND :'a513_dossier' !~ 'MY SECRET', 'the dossier of the own lead hides the chat of the MY case');
SELECT pg_temp.a513_tool('search_clients', '{"query":"а513 клиент двойной"}'::JSONB)::TEXT AS a513_dual \gset
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(613)::TEXT IN :'a513_dual') > 0 AND position(pg_temp.a513_id(707)::TEXT IN :'a513_dual') > 0
  AND position(pg_temp.a513_id(614)::TEXT IN :'a513_dual') = 0 AND position(pg_temp.a513_id(615)::TEXT IN :'a513_dual') = 0
  AND position(pg_temp.a513_id(708)::TEXT IN :'a513_dual') = 0, 'the search gives CN ids only');
SELECT pg_temp.a513_tool('list_conversations', '{"filter":"all","queue":"all"}'::JSONB)::TEXT AS a513_dual_chats \gset
SELECT pg_temp.a513_assert(position(pg_temp.a513_id(903)::TEXT IN :'a513_dual_chats') = 0
  AND position(pg_temp.a513_id(904)::TEXT IN :'a513_dual_chats') = 0, 'the chat list skips them too');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('get_lead', jsonb_build_object('lead_id', pg_temp.a513_id(616))) ->> 'error' IS NULL,
  'a caseless lead of a CN-only client stays open');
-- The direction written on a caseless lead counts too.
UPDATE platform.leads SET interest_direction = 'CN' WHERE id = pg_temp.a513_id(616);
SELECT pg_temp.a513_assert(pg_temp.a513_tool('get_lead', jsonb_build_object('lead_id', pg_temp.a513_id(616))) ->> 'error' IS NULL,
  'a lead that names the own direction stays open');
UPDATE platform.leads SET interest_direction = 'MY' WHERE id = pg_temp.a513_id(616);
SELECT pg_temp.a513_assert(pg_temp.a513_tool(t.tool, t.args, t.agent) ->> 'message' = 'forbidden', t.what)
FROM (VALUES
  ('get_lead', jsonb_build_object('lead_id', pg_temp.a513_id(616)), 'curator-cn', 'a lead that asks for Malaysia is not Chinese'),
  ('add_note', jsonb_build_object('lead_id', pg_temp.a513_id(616), 'body', 'A513'), 'curator-cn', 'no note on it either'),
  ('get_lead', jsonb_build_object('lead_id', pg_temp.a513_id(616)), 'curator-my', 'nor Malaysian without a Malaysian case')
) AS t(tool, args, agent, what);
UPDATE platform.leads SET interest_direction = 'EU' WHERE id = pg_temp.a513_id(616);
SELECT pg_temp.a513_assert(NOT platform_private.ai_agent_lead_visible(pg_temp.a513_id(1), 'CN', pg_temp.a513_id(616))
  AND platform_private.ai_agent_lead_visible(pg_temp.a513_id(1), NULL, pg_temp.a513_id(616)), 'EU is Europe: closed to China only');
UPDATE platform.leads SET interest_direction = NULL WHERE id = pg_temp.a513_id(616);
SELECT pg_temp.a513_assert(pg_temp.a513_tool('get_client_card', jsonb_build_object('client_id', pg_temp.a513_id(503)), 'director')::TEXT
  LIKE '%' || pg_temp.a513_id(708)::TEXT || '%', 'the director still sees the whole client');

-- ---------------------------------------------------------------------------
-- 2. Anketa: keys only.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a513_tool('get_case_anketa', jsonb_build_object('case_id', pg_temp.a513_id(701))) AS a513_anketa \gset
SELECT pg_temp.a513_assert((:'a513_anketa'::JSONB ->> 'total')::INTEGER = 61 AND (:'a513_anketa'::JSONB ->> 'filled')::INTEGER = 3
  AND (:'a513_anketa'::JSONB -> 'unconfirmed') = '["student_first_name"]'::JSONB
  AND (:'a513_anketa'::JSONB -> 'missing') ? 'student_last_name' AND NOT ((:'a513_anketa'::JSONB -> 'missing') ? 'date_of_birth'),
  'anketa: three filled, one unconfirmed, the rest missing');
SELECT pg_temp.a513_assert(:'a513_anketa' !~ 'A513SECRET|Тайное|2008', 'anketa: no value ever leaves the database');

-- ---------------------------------------------------------------------------
-- 3. Proposals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a513_tool('propose_document_review', jsonb_build_object('slot_id', pg_temp.a513_id(1301), 'decision', 'approved',
  'reason', 'Разворот паспорта читается, срок действия виден')) AS a513_r1 \gset
SELECT pg_temp.a513_assert(:'a513_r1'::JSONB ->> 'status' = 'pending', 'review proposal saved');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('propose_document_review', jsonb_build_object('slot_id', pg_temp.a513_id(1301),
  'decision', 'approved', 'reason', 'Разворот паспорта читается, срок действия виден')) = :'a513_r1'::JSONB, 'a repeat returns the first answer');
SELECT pg_temp.a513_tool('propose_document_review', jsonb_build_object('slot_id', pg_temp.a513_id(1301), 'decision', 'correction_required',
  'remark', 'Пришлите разворот целиком, без обрезанных краёв', 'reason', 'Края обрезаны')) AS a513_r2 \gset
SELECT pg_temp.a513_assert(pg_temp.a513_status(:'a513_r1'::JSONB) = 'expired' AND pg_temp.a513_status(:'a513_r2'::JSONB) = 'pending',
  'a new proposal about the same slot replaces the old one');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('propose_document_review', t.args, t.agent) ->> 'message' = t.code, t.what)
FROM (VALUES
  (jsonb_build_object('slot_id', pg_temp.a513_id(1302), 'decision', 'approved', 'reason', 'A513'), 'curator-cn', 'conflict', 'nothing uploaded'),
  (jsonb_build_object('slot_id', pg_temp.a513_id(1301), 'decision', 'approved', 'remark', 'x', 'reason', 'A513'), 'curator-cn',
    'invalid_arguments', 'a remark only with a return'),
  (jsonb_build_object('slot_id', pg_temp.a513_id(1301), 'decision', 'correction_required', 'reason', 'A513'), 'curator-cn',
    'invalid_arguments', 'a return needs a remark'),
  (jsonb_build_object('slot_id', pg_temp.a513_id(1301), 'decision', 'correction_required', 'remark', 'Гарантируем визу',
    'reason', 'A513'), 'curator-cn', 'text_invalid', 'no promises in the remark'),
  (jsonb_build_object('slot_id', pg_temp.a513_id(1305), 'decision', 'approved', 'reason', 'A513'), 'curator-cn',
    'ai_consent_missing', 'a student who declined AI'),
  (jsonb_build_object('slot_id', pg_temp.a513_id(1301), 'decision', 'approved', 'reason', 'A513'), 'curator-eu',
    'agent_disabled', 'a disabled agent')
) AS t(args, agent, code, what);

SELECT pg_temp.a513_tool('propose_document_deadlines', jsonb_build_object('case_id', pg_temp.a513_id(701),
  'slot_ids', jsonb_build_array(pg_temp.a513_id(1302), pg_temp.a513_id(1301)), 'due_on', to_char(current_date + 40, 'YYYY-MM-DD'),
  'reason', 'До подачи остаётся шесть недель')) AS a513_d1 \gset
SELECT pg_temp.a513_assert(:'a513_d1'::JSONB ->> 'status' = 'pending', 'deadline proposal saved');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('propose_document_deadlines', t.args) ->> 'message' = t.code, t.what)
FROM (VALUES
  (jsonb_build_object('case_id', pg_temp.a513_id(701), 'slot_ids', jsonb_build_array(pg_temp.a513_id(1303)),
    'due_on', to_char(current_date + 5, 'YYYY-MM-DD'), 'reason', 'A513'), 'not_found', 'an accepted slot gets no deadline'),
  (jsonb_build_object('case_id', pg_temp.a513_id(701), 'slot_ids', jsonb_build_array(pg_temp.a513_id(1306)),
    'due_on', to_char(current_date + 5, 'YYYY-MM-DD'), 'reason', 'A513'), 'not_found', 'a slot of another case'),
  (jsonb_build_object('case_id', pg_temp.a513_id(701), 'slot_ids', jsonb_build_array(pg_temp.a513_id(1302)),
    'due_on', to_char(current_date - 1, 'YYYY-MM-DD'), 'reason', 'A513'), 'invalid_arguments', 'a past date'),
  (jsonb_build_object('case_id', pg_temp.a513_id(704), 'slot_ids', jsonb_build_array(pg_temp.a513_id(1302)),
    'due_on', to_char(current_date + 5, 'YYYY-MM-DD'), 'reason', 'A513'), 'conflict', 'a closed case')
) AS t(args, code, what);

SELECT pg_temp.a513_tool('propose_university', jsonb_build_object('case_id', pg_temp.a513_id(701), 'institution_id', pg_temp.a513_id(1501),
  'program_id', 'cs-bsc', 'reason', 'Подходит по профилю и бюджету из анкеты')) AS a513_u1 \gset
SELECT pg_temp.a513_assert(:'a513_u1'::JSONB ->> 'status' = 'pending', 'university proposal saved');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('propose_university', jsonb_build_object('case_id', pg_temp.a513_id(701),
  'institution_id', pg_temp.a513_id(1501), 'program_id', 'made-up', 'reason', 'A513')) ->> 'message' = 'not_found',
  'a program that the catalog does not have is refused');

SELECT pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(701), 'stage', 'ready_to_submit',
  'reason', 'Все обязательные документы приняты')) AS a513_s1 \gset
SELECT pg_temp.a513_assert(:'a513_s1'::JSONB ->> 'status' = 'pending', 'step proposal saved');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(701), 'stage', 'documents',
  'reason', 'A513')) ->> 'message' = 'conflict', 'the current step is not a proposal');
SELECT pg_temp.a513_assert((SELECT count(*) FROM platform.audit_events e WHERE e.organization_id = pg_temp.a513_id(1)
  AND e.action = 'ai.agent.tool.write' AND e.resource_id = pg_temp.a513_id(701)) = 5, 'every proposal is in the journal');

-- ---------------------------------------------------------------------------
-- 4. The staff member decides.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a513_staff(2, format('SELECT platform.agent_case_proposals_v1(%L, %L)', pg_temp.a513_id(1), pg_temp.a513_id(701))) AS a513_list \gset
SELECT pg_temp.a513_assert(jsonb_array_length(:'a513_list'::JSONB) = 4, 'the curator sees the four open proposals');
SELECT pg_temp.a513_assert((SELECT bool_and((p -> 'detail' ->> 'current')::BOOLEAN) FROM jsonb_array_elements(:'a513_list'::JSONB) p),
  'all four can still be accepted');
SELECT pg_temp.a513_assert((SELECT p -> 'detail' ->> 'slot_label' FROM jsonb_array_elements(:'a513_list'::JSONB) p
  WHERE p ->> 'kind' = 'document_review') = 'Паспорт', 'the review names the slot');

-- Rights: read-only, sales, another organization, service_role, anon.
SELECT pg_temp.a513_assert(pg_temp.a513_decide(t.actor, :'a513_r2'::JSONB, t.decision, 2001) ->> 'error' = '42501', t.what)
FROM (VALUES (3, 'accept', 'a read-only curator cannot accept'), (3, 'dismiss', 'a read-only curator cannot dismiss'),
  (4, 'accept', 'sales cannot accept'), (5, 'accept', 'another organization cannot accept')) AS t(actor, decision, what);
SELECT pg_temp.a513_assert(NOT has_function_privilege('service_role', 'platform.agent_proposal_decide_v1(uuid,uuid,text,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.agent_case_proposals_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_agent_tool_propose_stage_v1(uuid,text,jsonb)', 'EXECUTE'),
  'the tool is only for the service role, the decision only for staff');
SELECT pg_temp.a513_assert(pg_temp.a513_status(:'a513_r2'::JSONB) = 'pending', 'refused decisions change nothing');
SELECT pg_temp.a513_assert(pg_temp.a513_staff(2, format('SELECT platform.agent_suggestion_decide_v1(%L, %L, %L, %L, %L, %L)',
  pg_temp.a513_id(1), :'a513_r2'::JSONB ->> 'suggestion_id', 'accept', 0, NULL, pg_temp.a513_id(2002))) ->> 'error' = '22023',
  'the next-step decision refuses a document proposal');

-- Return with a remark (portal student: the notification is published only when the portal is switched on).
INSERT INTO platform_private.student_portal_notification_runtime_controls (organization_id, enabled)
  VALUES (pg_temp.a513_id(1), TRUE) ON CONFLICT (organization_id) DO UPDATE SET enabled = TRUE;
SELECT pg_temp.a513_decide(2, :'a513_r2'::JSONB, 'accept', 2003) AS a513_a1 \gset
SELECT pg_temp.a513_assert(:'a513_a1'::JSONB ->> 'status' = 'accepted'
  AND (SELECT status::TEXT FROM platform.document_slots WHERE id = pg_temp.a513_id(1301)) = 'correction_required'
  AND (SELECT reason FROM platform.document_reviews WHERE document_slot_id = pg_temp.a513_id(1301)) =
    'Пришлите разворот целиком, без обрезанных краёв', 'accept: the slot is returned with the remark');
SELECT pg_temp.a513_assert((pg_temp.a513_decide(2, :'a513_r2'::JSONB, 'accept', 2003) ->> 'replayed')::BOOLEAN
  AND (SELECT count(*) FROM platform.document_reviews WHERE document_slot_id = pg_temp.a513_id(1301)) = 1,
  'a repeat of the same request replays the receipt');
SELECT pg_temp.a513_assert(pg_temp.a513_decide(2, :'a513_r2'::JSONB, 'dismiss', 2004) ->> 'message' = 'agent_suggestion_not_pending',
  'a decided proposal cannot be decided again');

-- Deadlines: the slot that is no longer submitted keeps the proposal current; both open slots get the date.
SELECT pg_temp.a513_decide(2, :'a513_d1'::JSONB, 'accept', 2005) AS a513_a2 \gset
SELECT pg_temp.a513_assert((:'a513_a2'::JSONB -> 'receipt' ->> 'slots')::INTEGER = 2
  AND (SELECT count(*) FROM platform.document_slots WHERE id IN (pg_temp.a513_id(1301), pg_temp.a513_id(1302))
    AND (deadline AT TIME ZONE 'Asia/Bishkek')::DATE = current_date + 40) = 2
  AND (SELECT count(*) FROM platform.audit_events WHERE action = 'document.slot.metadata.change'
    AND resource_id IN (pg_temp.a513_id(1301), pg_temp.a513_id(1302))) = 2, 'accept: the deadlines are written and journalled');
-- A direct update of a deadline is still refused.
DO $a513_direct$
BEGIN
  UPDATE platform.document_slots SET deadline = clock_timestamp() WHERE id = pg_temp.a513_id(1302);
  RAISE EXCEPTION 'A513: a direct deadline update must be refused';
EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
END
$a513_direct$;
SELECT pg_temp.a513_assert(pg_temp.a513_staff(3, format('SELECT platform.set_document_slot_deadline_v1(%L, %L, %L, %L)', pg_temp.a513_id(1),
  pg_temp.a513_id(1302), current_date + 3, pg_temp.a513_id(2006))) ->> 'error' = '42501', 'a read-only curator sets no deadline');

-- University: a «Подготовка» application.
SELECT pg_temp.a513_decide(2, :'a513_u1'::JSONB, 'accept', 2007) AS a513_a3 \gset
SELECT pg_temp.a513_assert(:'a513_a3'::JSONB ->> 'status' = 'accepted' AND EXISTS (SELECT 1 FROM platform.university_applications
  WHERE student_case_id = pg_temp.a513_id(701) AND catalog_institution_id = pg_temp.a513_id(1501) AND status = 'preparation'
  AND program_name = 'A513 Computer Science' AND degree = 'bachelor' AND country = 'CN' AND NOT is_primary),
  'accept: the application is created in preparation');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('propose_university', jsonb_build_object('case_id', pg_temp.a513_id(701),
  'institution_id', pg_temp.a513_id(1501), 'program_id', 'cs-bsc', 'reason', 'A513 снова')) ->> 'message' = 'conflict',
  'an existing application is not proposed twice');

-- Board step: moved meanwhile -> stale; a fresh proposal accepts.
SELECT pg_temp.a513_assert(pg_temp.a513_staff(2, format('SELECT platform.move_case_pipeline_v2(%L, %L, %L, FALSE, %L)', pg_temp.a513_id(1),
  pg_temp.a513_id(701), 'awaiting_decision', pg_temp.a513_id(2008))) ->> 'error' IS NULL, 'the curator moves the card');
SELECT pg_temp.a513_assert(pg_temp.a513_decide(2, :'a513_s1'::JSONB, 'accept', 2009) ->> 'message' = 'agent_suggestion_stale'
  AND pg_temp.a513_status(:'a513_s1'::JSONB) = 'pending', 'a moved card makes the step proposal stale');
SELECT pg_temp.a513_assert(pg_temp.a513_decide(2, :'a513_s1'::JSONB, 'dismiss', 2010, 'Уже перенёс сам') ->> 'status' = 'dismissed',
  'a stale proposal can be dismissed with a reason');
SELECT pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(701), 'stage', 'visa',
  'reason', 'Студент прислал приглашение')) AS a513_s2 \gset
-- The effect of a command is read by the next statement: one statement keeps the snapshot from before the command.
SELECT pg_temp.a513_decide(2, :'a513_s2'::JSONB, 'accept', 2011) AS a513_a4 \gset
SELECT pg_temp.a513_assert(:'a513_a4'::JSONB ->> 'status' = 'accepted'
  AND (SELECT pipeline_stage FROM platform.student_cases WHERE id = pg_temp.a513_id(701)) = 'visa', 'accept: the card moves');

-- Approval of a clean file (case 705, no portal) through the same path.
SELECT pg_temp.a513_tool('propose_document_review', jsonb_build_object('slot_id', pg_temp.a513_id(1306), 'decision', 'approved',
  'reason', 'Справка читается')) AS a513_r3 \gset
SELECT pg_temp.a513_decide(2, :'a513_r3'::JSONB, 'accept', 2012) AS a513_a5 \gset
SELECT pg_temp.a513_assert(:'a513_a5'::JSONB ->> 'status' = 'accepted'
  AND (SELECT status::TEXT FROM platform.document_slots WHERE id = pg_temp.a513_id(1306)) = 'approved', 'accept: the file is approved');

SELECT pg_temp.a513_assert((SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.a513_id(1)
  AND action = 'ai.agent.draft.decide') = 6, 'every decision is in the journal');
SELECT pg_temp.a513_assert(NOT has_table_privilege('authenticated', 'platform_private.agent_suggestions', 'SELECT')
  AND NOT has_table_privilege('service_role', 'platform_private.agent_suggestions', 'SELECT'), 'the table stays closed');

-- ---------------------------------------------------------------------------
-- 5. Replays, deadlines per slot, closed case, board of the country.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label, group_label,
  intent_kind, current_version_id, current_version_no, created_at)
VALUES (pg_temp.a513_id(1307), pg_temp.a513_id(1), pg_temp.a513_id(703), 'required', pg_temp.a513_id(302), 'Выписка', 'Личные',
  'custom', NULL, NULL, clock_timestamp());
SET LOCAL session_replication_role = origin;
CREATE FUNCTION pg_temp.a513_dates(p_slots INTEGER[], p_days INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a513_tool('propose_document_deadlines', jsonb_build_object('case_id', pg_temp.a513_id(703),
    'slot_ids', (SELECT jsonb_agg(pg_temp.a513_id(n)) FROM unnest(p_slots) n), 'due_on', to_char(current_date + p_days, 'YYYY-MM-DD'),
    'reason', 'Срок для проверки'))
$$;
SELECT pg_temp.a513_dates(ARRAY[1305, 1307], 10) AS a513_da \gset
SELECT pg_temp.a513_dates(ARRAY[1307], 20) AS a513_db \gset
SELECT pg_temp.a513_assert(pg_temp.a513_status(:'a513_da'::JSONB) = 'expired'
  AND (SELECT count(*) FROM platform_private.agent_suggestions x WHERE x.case_id = pg_temp.a513_id(703) AND x.status = 'pending'
    AND x.kind = 'document_deadline' AND x.payload -> 'slot_ids' = jsonb_build_array(pg_temp.a513_id(1305))) = 1
  AND pg_temp.a513_status(:'a513_db'::JSONB) = 'pending', 'a new date takes its slot: the old card goes, the rest stays');
SELECT pg_temp.a513_dates(ARRAY[1305, 1307], 10) AS a513_dc \gset
SELECT pg_temp.a513_assert(:'a513_dc'::JSONB ->> 'suggestion_id' <> :'a513_da'::JSONB ->> 'suggestion_id'
  AND pg_temp.a513_status(:'a513_da'::JSONB) = 'expired' AND pg_temp.a513_status(:'a513_db'::JSONB) = 'expired'
  AND pg_temp.a513_status(:'a513_dc'::JSONB) = 'pending', 'a repeat of a partly replaced proposal is made anew');
SELECT pg_temp.a513_assert(pg_temp.a513_dates(ARRAY[1305, 1307], 10) = :'a513_dc'::JSONB, 'and only then repeated');
SELECT pg_temp.a513_assert(pg_temp.a513_staff(2, format('SELECT platform.set_document_slot_deadline_v1(%L, %L, %L, %L)', pg_temp.a513_id(1),
  pg_temp.a513_id(1307), current_date + 7, pg_temp.a513_id(2013))) ->> 'error' IS NULL, 'the curator sets a date by hand');
SELECT pg_temp.a513_assert(pg_temp.a513_decide(2, :'a513_dc'::JSONB, 'accept', 2014) ->> 'message' = 'agent_suggestion_stale',
  'a proposal does not overwrite the newer date');

-- A newer date takes slots from a card a person may have open: that card is replaced as a whole, the rest is a new card.
SELECT pg_temp.a513_dates(ARRAY[1305, 1307], 30) AS a513_de \gset
SELECT pg_temp.a513_dates(ARRAY[1307], 31) AS a513_df \gset
SELECT pg_temp.a513_assert(pg_temp.a513_status(:'a513_de'::JSONB) = 'expired'
  AND pg_temp.a513_decide(2, :'a513_de'::JSONB, 'accept', 2017) ->> 'message' = 'agent_suggestion_not_pending'
  AND (SELECT deadline FROM platform.document_slots WHERE id = pg_temp.a513_id(1305)) IS NULL,
  'the old card writes nothing, not even a part');
SELECT suggestion.id AS a513_rest_id FROM platform_private.agent_suggestions suggestion
  WHERE suggestion.case_id = pg_temp.a513_id(703) AND suggestion.kind = 'document_deadline' AND suggestion.status = 'pending'
    AND suggestion.payload -> 'slot_ids' = jsonb_build_array(pg_temp.a513_id(1305)) \gset
SELECT pg_temp.a513_decide(2, jsonb_build_object('suggestion_id', :'a513_rest_id'), 'accept', 2018) AS a513_rest \gset
SELECT pg_temp.a513_assert((:'a513_rest'::JSONB -> 'receipt' ->> 'slots')::INTEGER = 1
  AND (SELECT (deadline AT TIME ZONE 'Asia/Bishkek')::DATE FROM platform.document_slots WHERE id = pg_temp.a513_id(1305))
    = current_date + 30, 'the rest is a card of its own with the same date');

-- A doctorate of the catalog is a PhD application.
SELECT pg_temp.a513_tool('propose_university', jsonb_build_object('case_id', pg_temp.a513_id(703), 'institution_id', pg_temp.a513_id(1501),
  'program_id', 'cs-phd', 'reason', 'Нужна докторантура')) AS a513_u3 \gset
SELECT pg_temp.a513_assert((SELECT payload ->> 'degree' FROM platform_private.agent_suggestions
  WHERE id = (:'a513_u3'::JSONB ->> 'suggestion_id')::UUID) = 'phd', 'doctorate becomes phd');
SELECT pg_temp.a513_decide(2, :'a513_u3'::JSONB, 'accept', 2019) AS a513_a6 \gset
SELECT pg_temp.a513_assert(:'a513_a6'::JSONB ->> 'status' = 'accepted' AND EXISTS (SELECT 1 FROM platform.university_applications
  WHERE student_case_id = pg_temp.a513_id(703) AND degree = 'phd'), 'and the application is created with that degree');

-- A repeat tells the truth: a replaced proposal is made anew, a dismissed one stays dismissed.
SELECT pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(705), 'stage', 'awaiting_decision',
  'reason', 'Заявка подана')) AS a513_p1 \gset
SELECT pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(705), 'stage', 'confirmed',
  'reason', 'Пришло приглашение')) AS a513_p2 \gset
SELECT pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(705), 'stage', 'awaiting_decision',
  'reason', 'Заявка подана')) AS a513_p3 \gset
SELECT pg_temp.a513_assert(:'a513_p3'::JSONB ->> 'suggestion_id' <> :'a513_p1'::JSONB ->> 'suggestion_id'
  AND pg_temp.a513_status(:'a513_p3'::JSONB) = 'pending' AND pg_temp.a513_status(:'a513_p2'::JSONB) = 'expired',
  'a repeat after a replacement is a new pending proposal');
SELECT pg_temp.a513_assert(pg_temp.a513_decide(2, :'a513_p3'::JSONB, 'dismiss', 2015) ->> 'status' = 'dismissed', 'dismissed');
SELECT pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(705), 'stage', 'awaiting_decision',
  'reason', 'Заявка подана')) AS a513_p4 \gset
SELECT pg_temp.a513_assert(:'a513_p4'::JSONB ->> 'suggestion_id' = :'a513_p3'::JSONB ->> 'suggestion_id'
  AND :'a513_p4'::JSONB ->> 'status' = 'dismissed', 'a repeat of a dismissed one says it was dismissed');

-- The China board has no DDV.
SELECT pg_temp.a513_assert(pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(705), 'stage', 'ddv',
  'reason', 'A513')) ->> 'message' = 'invalid_arguments', 'a step that is not on the country board is refused');

-- A card removed from the board: no step is proposed, and an older step proposal no longer moves it back.
SELECT pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(703), 'stage', 'ready_to_submit',
  'reason', 'Документы собраны')) AS a513_h1 \gset
SELECT pg_temp.a513_assert(pg_temp.a513_staff(2, format('SELECT platform.move_case_pipeline_v2(%L, %L, NULL, TRUE, %L)',
  pg_temp.a513_id(1), pg_temp.a513_id(703), pg_temp.a513_id(2020))) ->> 'error' IS NULL, 'the curator removes the card');
SELECT pg_temp.a513_assert(pg_temp.a513_decide(2, :'a513_h1'::JSONB, 'accept', 2021) ->> 'message' = 'agent_suggestion_stale'
  AND (SELECT pipeline_hidden_at IS NOT NULL FROM platform.student_cases WHERE id = pg_temp.a513_id(703)),
  'the card stays removed');
SELECT pg_temp.a513_assert(pg_temp.a513_tool('propose_stage', jsonb_build_object('case_id', pg_temp.a513_id(703), 'stage', 'visa',
  'reason', 'A513')) ->> 'message' = 'conflict', 'no new step for a removed card');

-- A closed case: nothing can be accepted any more.
SELECT pg_temp.a513_tool('propose_university', jsonb_build_object('case_id', pg_temp.a513_id(705), 'institution_id', pg_temp.a513_id(1501),
  'program_id', 'cs-bsc', 'reason', 'Подходит по профилю')) AS a513_u2 \gset
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET state = 'closed', closed_at = clock_timestamp() WHERE id = pg_temp.a513_id(705);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a513_staff(1, format('SELECT platform.agent_case_proposals_v1(%L, %L)', pg_temp.a513_id(1), pg_temp.a513_id(705))) AS a513_closed \gset
SELECT pg_temp.a513_assert(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'a513_closed'::JSONB) p WHERE (p -> 'detail' ->> 'current')::BOOLEAN),
  'in a closed case no proposal is current');
SELECT pg_temp.a513_assert(pg_temp.a513_decide(1, :'a513_u2'::JSONB, 'accept', 2016) ->> 'message' = 'agent_suggestion_stale'
  AND NOT EXISTS (SELECT 1 FROM platform.university_applications WHERE student_case_id = pg_temp.a513_id(705)),
  'and accepting it creates nothing');

SELECT 'A513_CURATOR_TOOLS_SUITE_PASSED' AS a513_suite_marker;
ROLLBACK;
