\set ON_ERROR_STOP on
-- Boundary suite for the migration *_platform_ai_partnership_hint.sql («Похоже на сотрудничество» in the chat window).
-- Runs on the real chain right after it inside one transaction that is rolled back, with its own synthetic organization
-- and members; WhatsApp conversations come through the real WAHA projection chain. No provider, no real person, no
-- production action.
--
-- Proves:
--  1. posture: only signed-in staff execute the two functions; the dismissal table is closed to every role;
--  2. a sales chat shows the mark with the open lead the button moves; a lead already at «Сотрудничество» or a partner
--     chat linked by staff does not; a lead nobody took («Неразобранное») is shown but not offered to move;
--  3. «Не сотрудничество» hides it in that chat, keeps the reason, and an empty reason is refused;
--  4. a member without sales work and a chat outside the sales queue are refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo APH_PARTNERSHIP_HINT_SUITE_START

CREATE FUNCTION pg_temp.aph_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.aph_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'APH: %', message; END IF;
END
$$;
CREATE TEMP TABLE aph_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON aph_claims TO authenticated;
CREATE FUNCTION pg_temp.aph_call(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT claims FROM aph_claims WHERE actor = p_actor), TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN result;
END
$$;

SELECT pg_temp.aph_assert(
  has_function_privilege('authenticated', 'platform.ai_partnership_hint_v1(uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.ai_partnership_dismiss_v1(uuid,uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.ai_partnership_hint_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.ai_partnership_dismiss_v1(uuid,uuid,text)', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'platform_private.ai_partnership_dismissals', 'SELECT')
  AND NOT has_table_privilege('service_role', 'platform_private.ai_partnership_dismissals', 'SELECT'),
  'only signed-in staff execute; the table is closed');

-- ---------------------------------------------------------------------------
-- Fixture: one organization; an admin and a member of the curator role; six WhatsApp chats.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.aph_id(1), 'APH Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) SELECT pg_temp.aph_id(100 + n), 'aph-' || n || '@example.invalid', '{}'::JSONB
  FROM generate_series(1, 2) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.aph_id(201), pg_temp.aph_id(101), 'APH Admin', 'active', 1),
    (pg_temp.aph_id(202), pg_temp.aph_id(102), 'APH Curator', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.aph_id(300 + n), pg_temp.aph_id(1), pg_temp.aph_id(200 + n), 'active', role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions b WHERE b.role = v.role::platform.business_role AND b.status = 'published'
      ORDER BY b.version DESC LIMIT 1), TIMESTAMPTZ '2026-01-02 00:00:00+00'
  FROM (VALUES (1, 'admin'), (2, 'curator')) AS v(n, role);
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.aph_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.aph_id(401), pg_temp.aph_id(1), 'organization', pg_temp.aph_id(1), 1);
INSERT INTO aph_claims(actor, claims)
  SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.aph_id(100 + n),
    'claims', jsonb_build_object('sub', pg_temp.aph_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM generate_series(1, 2) AS n;

CREATE TEMP TABLE aph_clock AS SELECT date_trunc('second', clock_timestamp()) AS t0;
CREATE SEQUENCE pg_temp.aph_seq;
CREATE FUNCTION pg_temp.aph_inbound(p_chat INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  org CONSTANT UUID := pg_temp.aph_id(1);
  chat TEXT := '7996524' || lpad(p_chat::TEXT, 4, '0') || '@c.us';
  n CONSTANT INTEGER := nextval('pg_temp.aph_seq')::INTEGER;
  event_id CONSTANT UUID := pg_temp.aph_id(20000 + n);
  at TIMESTAMPTZ; payload JSONB; enq JSONB; claim JSONB; proj JSONB; fin JSONB; work UUID; attempt UUID;
BEGIN
  SELECT t0 - (100 - p_chat) * INTERVAL '1 second' INTO at FROM aph_clock;
  payload := jsonb_build_object('id', 'false_' || chat || '_APH' || lpad(n::TEXT, 15, '0'),
    'timestamp', extract(epoch FROM at)::BIGINT, 'from', chat, 'fromMe', false, 'source', 'app', 'body', 'Здравствуйте');
  INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref,
    provider_conversation_ref, provider_event_variant_ref, provider_request_id, waha_session_name, payload_id,
    event_type, provider_occurred_at, verification_status, raw_payload, verification_headers,
    verification_evidence_ref, payload_sha256, request_id)
  VALUES (event_id, org, 'waha', 'waha:crm_primary', NULL, NULL, 'aph-' || n, 'crm_primary', payload ->> 'id',
    'message.any', at, 'verified', jsonb_build_object('event', 'message.any', 'session', 'crm_primary', 'payload', payload),
    '{"hmac_verified":true}', 'synthetic:aph:' || n, lpad(to_hex(5240000 + n), 64, '0'), pg_temp.aph_id(25000 + n));
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  enq := platform.enqueue_verified_webhook_work(org, event_id,
    encode(sha256(convert_to('aph-message.any-' || (payload ->> 'id'), 'UTF8')), 'hex'), 8,
    pg_temp.aph_id(30000 + n * 10 + 1));
  work := (enq ->> 'work_item_id')::UUID;
  claim := platform.claim_waha_webhook_work_item(org, work, 60, 'aph', pg_temp.aph_id(30000 + n * 10 + 2));
  attempt := (claim ->> 'attempt_id')::UUID;
  proj := platform.project_claimed_waha_event(org, work, attempt, pg_temp.aph_id(301), pg_temp.aph_id(30000 + n * 10 + 3));
  fin := platform.finish_waha_webhook_work(org, work, attempt, (proj ->> 'disposition')::platform.durable_work_finish_outcome,
    proj ->> 'error_code', proj ->> 'evidence_ref', NULL, pg_temp.aph_id(30000 + n * 10 + 4));
  IF proj ->> 'disposition' IS DISTINCT FROM 'succeeded' THEN RAISE EXCEPTION 'APH: projection failed: %', proj; END IF;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN (SELECT binding.conversation_id FROM platform_private.waha_direct_chat_bindings binding
    WHERE binding.organization_id = org AND binding.normalized_chat_id = chat);
END
$$;
CREATE TEMP TABLE aph_chats AS SELECT n, pg_temp.aph_inbound(n) AS id FROM generate_series(1, 6) AS n;
GRANT SELECT ON aph_chats TO authenticated;
CREATE FUNCTION pg_temp.aph_chat(p_n INTEGER) RETURNS UUID LANGUAGE SQL STABLE AS $$ SELECT id FROM aph_chats WHERE n = p_n $$;
CREATE FUNCTION pg_temp.aph_lead(p_n INTEGER) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT canonical_lead_id FROM platform.communication_conversations WHERE id = pg_temp.aph_chat(p_n)
$$;
CREATE FUNCTION pg_temp.aph_hint(p_n INTEGER, p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aph_call(p_actor, format('SELECT platform.ai_partnership_hint_v1(%L, %L)', pg_temp.aph_id(1), pg_temp.aph_chat(p_n)))
$$;
CREATE FUNCTION pg_temp.aph_dismiss(p_n INTEGER, p_reason TEXT, p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aph_call(p_actor, format('SELECT platform.ai_partnership_dismiss_v1(%L, %L, %L)',
    pg_temp.aph_id(1), pg_temp.aph_chat(p_n), p_reason))
$$;

-- ---------------------------------------------------------------------------
-- 2. The mark and the lead the button moves.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.aph_expect(p_show BOOLEAN, p_lead UUID, p_unsorted BOOLEAN, p_moved BOOLEAN) RETURNS JSONB
LANGUAGE SQL AS $$ SELECT jsonb_build_object('show', p_show, 'leadId', p_lead, 'unsorted', p_unsorted, 'moved', p_moved) $$;
-- A chat lead nobody took yet («Неразобранное»: first stage, no owner): the mark shows, nothing is offered to move.
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET current_owner_membership_id = NULL WHERE id = pg_temp.aph_lead(6);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.aph_assert(pg_temp.aph_hint(6) = pg_temp.aph_expect(TRUE, NULL, TRUE, FALSE),
  'an unsorted lead: shown, not movable: ' || pg_temp.aph_hint(6)::TEXT);
SELECT pg_temp.aph_assert(pg_temp.aph_hint(1) = pg_temp.aph_expect(TRUE, pg_temp.aph_lead(1), FALSE, FALSE),
  'a sales chat: shown with its lead: ' || pg_temp.aph_hint(1)::TEXT);
UPDATE platform.leads SET stage_key = 'partnership' WHERE id = pg_temp.aph_lead(2);
SELECT pg_temp.aph_assert(pg_temp.aph_hint(2) = pg_temp.aph_expect(FALSE, NULL, FALSE, TRUE),
  'a lead already at partnership: hidden, reported as moved: ' || pg_temp.aph_hint(2)::TEXT);
INSERT INTO platform_private.b2b_partners (id, organization_id, name, name_key, kind, source)
  VALUES (pg_temp.aph_id(501), pg_temp.aph_id(1), 'Выдуманный центр', 'выдуманный центр', 'agency', 'manual');
INSERT INTO platform_private.b2b_partner_conversations (organization_id, conversation_id, partner_id, linked_by)
  VALUES (pg_temp.aph_id(1), pg_temp.aph_chat(3), pg_temp.aph_id(501), 'staff');
SELECT pg_temp.aph_assert(pg_temp.aph_hint(3) ->> 'show' = 'false', 'a partner chat linked by staff');
SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations SET canonical_lead_id = NULL WHERE id = pg_temp.aph_chat(5);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.aph_assert(pg_temp.aph_hint(5) = pg_temp.aph_expect(TRUE, NULL, FALSE, FALSE),
  'a chat without a lead: shown, nothing to move: ' || pg_temp.aph_hint(5)::TEXT);

-- ---------------------------------------------------------------------------
-- 3. Dismissal.
-- ---------------------------------------------------------------------------
SELECT pg_temp.aph_assert(pg_temp.aph_dismiss(1, '   ') ->> 'error' = '22023', 'an empty reason is refused');
SELECT pg_temp.aph_assert(pg_temp.aph_dismiss(1, 'Пишет из учебного центра') = '{"dismissed":true}'::JSONB, 'dismissed');
SELECT pg_temp.aph_assert(pg_temp.aph_hint(1) ->> 'show' = 'false', 'not shown again in that chat');
SELECT pg_temp.aph_assert(pg_temp.aph_dismiss(1, 'Другая причина') ->> 'dismissed' = 'true', 'dismissed again');
SELECT pg_temp.aph_assert(count(*) = 1 AND min(reason) = 'Другая причина'
    AND min(dismissed_by_membership_id::TEXT) = pg_temp.aph_id(301)::TEXT, 'one row per chat keeps the latest reason and who')
  FROM platform_private.ai_partnership_dismissals WHERE conversation_id = pg_temp.aph_chat(1);
SELECT pg_temp.aph_assert(pg_temp.aph_hint(4) ->> 'show' = 'true', 'another chat keeps its mark');

-- ---------------------------------------------------------------------------
-- 4. Refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.aph_assert(pg_temp.aph_hint(4, 2) ->> 'error' = '42501' AND pg_temp.aph_dismiss(4, 'x', 2) ->> 'error' = '42501',
  'a member without sales work');
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, source_key, student_display_name, current_scope_id,
    current_scope_version, responsible_sales_membership_id, canonical_client_id, state)
  SELECT pg_temp.aph_id(601), pg_temp.aph_id(1), 'aph-case', 'Студент Выдуманный', pg_temp.aph_id(401), 1,
    pg_temp.aph_id(301), canonical_client_id, 'pending'
  FROM platform.communication_conversations WHERE id = pg_temp.aph_chat(4);
UPDATE platform.communication_conversations SET queue = 'curator', student_case_id = pg_temp.aph_id(601),
    current_curator_membership_id = pg_temp.aph_id(302), sales_authority_source = 'provider_linked',
    amocrm_account_id = 1, amocrm_lead_id = 1, amocrm_contact_id = 1
  WHERE id = pg_temp.aph_chat(4);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.aph_assert(pg_temp.aph_hint(4) ->> 'error' = '42501', 'a chat outside the sales queue');

ROLLBACK;
\echo APH_PARTNERSHIP_HINT_SUITE_PASSED
