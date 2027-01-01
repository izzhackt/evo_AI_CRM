\set ON_ERROR_STOP on
-- Boundary suite for the migration *_platform_inbound_route.sql («кто отвечает на входящее»). Runs on the real chain
-- right after it inside one transaction that is rolled back, with its own synthetic organization and member; WhatsApp
-- conversations come through the real WAHA projection chain, the partner and case rows are written directly. No provider,
-- no real person, no production action.
--
-- Proves:
--  1. posture: only service_role executes the public function; the private ones are internal;
--  2. student support: an open case of the chat, its lead or its person, the admissions queue, an open case of another
--     card with the same number (shared number or duplicate card, WAHA or Wazzup), a sale with no case yet;
--     a closed case alone is not support;
--  3. partner: an open lead at «Сотрудничество» (the chat's or the person's), a partner chat linked by staff, a lead closed
--     as a partner; an auto-linked chat with an open sales lead, and a closed partnership lead beside a new open one,
--     stay with sales; a student beats a partner;
--  4. sales: a lead (the person's open one when the chat has none) or a new person; the channel is whatsapp or instagram;
--     a chat of another organization is NULL.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo RTE_INBOUND_ROUTE_SUITE_START

CREATE FUNCTION pg_temp.rte_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.rte_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'RTE: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.rte_call(p_role TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', format('{"role":"%s"}', p_role), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    result := jsonb_build_object('error', v_state);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN result;
END
$$;
-- The route of a chat the way the application server sees it.
CREATE FUNCTION pg_temp.rte_route(p_conversation UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.rte_call('service_role', format('SELECT platform.inbound_route_v1(%L, %L)', pg_temp.rte_id(1), p_conversation))
$$;
CREATE FUNCTION pg_temp.rte_brief(p_conversation UUID) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT (r ->> 'route') || '/' || (r ->> 'reason') FROM (SELECT pg_temp.rte_route(p_conversation) AS r) AS x
$$;

SELECT pg_temp.rte_assert(
  has_function_privilege('service_role', 'platform.inbound_route_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.inbound_route_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.inbound_route_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.inbound_route_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.inbound_partner_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.inbound_partner_v1(uuid,uuid)', 'EXECUTE'),
  'only the service executes the public function');

-- ---------------------------------------------------------------------------
-- Fixture: one organization, one admin, nine WhatsApp chats through the real projection chain.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.rte_id(1), 'RTE Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.rte_id(101), 'rte-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.rte_id(201), pg_temp.rte_id(101), 'RTE Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  VALUES (pg_temp.rte_id(301), pg_temp.rte_id(1), pg_temp.rte_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00');
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.rte_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.rte_id(401), pg_temp.rte_id(1), 'organization', pg_temp.rte_id(1), 1);

CREATE TEMP TABLE rte_clock AS SELECT date_trunc('second', clock_timestamp()) AS t0;
CREATE SEQUENCE pg_temp.rte_seq;
CREATE FUNCTION pg_temp.rte_project(p_payload JSONB, p_at TIMESTAMPTZ) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  org CONSTANT UUID := pg_temp.rte_id(1);
  n CONSTANT INTEGER := nextval('pg_temp.rte_seq')::INTEGER;
  event_id CONSTANT UUID := pg_temp.rte_id(20000 + n);
  enq JSONB; claim JSONB; proj JSONB; fin JSONB; work UUID; attempt UUID;
BEGIN
  INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref,
    provider_conversation_ref, provider_event_variant_ref, provider_request_id, waha_session_name, payload_id,
    event_type, provider_occurred_at, verification_status, raw_payload, verification_headers,
    verification_evidence_ref, payload_sha256, request_id)
  VALUES (event_id, org, 'waha', 'waha:crm_primary', NULL, NULL, 'rte-' || n, 'crm_primary',
    p_payload ->> 'id', 'message.any', p_at,
    'verified', jsonb_build_object('event', 'message.any', 'session', 'crm_primary', 'payload', p_payload),
    '{"hmac_verified":true}', 'synthetic:rte:' || n, lpad(to_hex(5230000 + n), 64, '0'), pg_temp.rte_id(25000 + n));
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  enq := platform.enqueue_verified_webhook_work(org, event_id,
    encode(sha256(convert_to('rte-message.any-' || (p_payload ->> 'id'), 'UTF8')), 'hex'), 8,
    pg_temp.rte_id(30000 + n * 10 + 1));
  work := (enq ->> 'work_item_id')::UUID;
  claim := platform.claim_waha_webhook_work_item(org, work, 60, 'rte', pg_temp.rte_id(30000 + n * 10 + 2));
  attempt := (claim ->> 'attempt_id')::UUID;
  proj := platform.project_claimed_waha_event(org, work, attempt, pg_temp.rte_id(301), pg_temp.rte_id(30000 + n * 10 + 3));
  fin := platform.finish_waha_webhook_work(org, work, attempt, (proj ->> 'disposition')::platform.durable_work_finish_outcome,
    proj ->> 'error_code', proj ->> 'evidence_ref', NULL, pg_temp.rte_id(30000 + n * 10 + 4));
  IF proj ->> 'disposition' IS DISTINCT FROM 'succeeded' THEN
    RAISE EXCEPTION 'RTE: projection failed: %', proj;
  END IF;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN proj;
END
$$;
CREATE FUNCTION pg_temp.rte_inbound(p_chat INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE chat TEXT := '7996523' || lpad(p_chat::TEXT, 4, '0') || '@c.us'; at TIMESTAMPTZ;
BEGIN
  SELECT t0 - (100 - p_chat) * INTERVAL '1 second' INTO at FROM rte_clock;
  PERFORM pg_temp.rte_project(jsonb_build_object('id', 'false_' || chat || '_RTE' || lpad(nextval('pg_temp.rte_seq')::TEXT, 15, '0'),
    'timestamp', extract(epoch FROM at)::BIGINT, 'from', chat, 'fromMe', false, 'source', 'app',
    'body', 'Сообщение ' || p_chat), at);
  RETURN (SELECT binding.conversation_id FROM platform_private.waha_direct_chat_bindings binding
    WHERE binding.organization_id = pg_temp.rte_id(1) AND binding.normalized_chat_id = chat);
END
$$;

CREATE TEMP TABLE rte_chats AS SELECT n, pg_temp.rte_inbound(n) AS id FROM generate_series(1, 19) AS n;
SELECT pg_temp.rte_assert(count(DISTINCT id) = 19, 'fixture: nineteen chats') FROM rte_chats;
CREATE FUNCTION pg_temp.rte_chat(p_n INTEGER) RETURNS UUID LANGUAGE SQL STABLE AS $$ SELECT id FROM rte_chats WHERE n = p_n $$;
CREATE FUNCTION pg_temp.rte_lead(p_n INTEGER) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT canonical_lead_id FROM platform.communication_conversations WHERE id = pg_temp.rte_chat(p_n)
$$;
CREATE FUNCTION pg_temp.rte_client(p_n INTEGER) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT canonical_client_id FROM platform.communication_conversations WHERE id = pg_temp.rte_chat(p_n)
$$;
SELECT pg_temp.rte_assert(count(*) = 19, 'fixture: every chat has its lead and client')
  FROM rte_chats WHERE pg_temp.rte_lead(n) IS NOT NULL AND pg_temp.rte_client(n) IS NOT NULL;

-- A case of a chat's person; 'closed' cases need a curator and dates.
CREATE FUNCTION pg_temp.rte_case(p_id INTEGER, p_n INTEGER, p_closed BOOLEAN) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_id UUID := pg_temp.rte_id(p_id);
BEGIN
  INSERT INTO platform.student_cases (id, organization_id, source_key, student_display_name, current_scope_id,
    current_scope_version, responsible_sales_membership_id, canonical_client_id, state, current_curator_membership_id,
    handoff_at, closed_at)
  VALUES (v_id, pg_temp.rte_id(1), 'rte-case-' || p_id, 'Студент Выдуманный', pg_temp.rte_id(401), 1, pg_temp.rte_id(301),
    pg_temp.rte_client(p_n), CASE WHEN p_closed THEN 'closed' ELSE 'pending' END::platform.student_case_state,
    CASE WHEN p_closed THEN pg_temp.rte_id(301) END, CASE WHEN p_closed THEN now() END, CASE WHEN p_closed THEN now() END);
  RETURN v_id;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Sales: a lead, and a new person without one. Channel, other organization.
-- ---------------------------------------------------------------------------
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(1)) = 'sales/lead'
  AND pg_temp.rte_route(pg_temp.rte_chat(1)) ->> 'leadId' = pg_temp.rte_lead(1)::TEXT
  AND pg_temp.rte_route(pg_temp.rte_chat(1)) ->> 'channel' = 'whatsapp'
  AND pg_temp.rte_route(pg_temp.rte_chat(1)) ->> 'caseId' IS NULL
  AND pg_temp.rte_route(pg_temp.rte_chat(1)) ->> 'partnerId' IS NULL, 'a client with a lead goes to sales');
SELECT pg_temp.rte_assert(platform_private.inbound_route_v1(pg_temp.rte_id(2), pg_temp.rte_chat(1)) IS NULL
  AND platform_private.inbound_route_v1(pg_temp.rte_id(1), pg_temp.rte_id(999)) IS NULL,
  'a chat the organization does not have');
SELECT pg_temp.rte_assert(pg_temp.rte_call('authenticated', format('SELECT platform.inbound_route_v1(%L, %L)',
  pg_temp.rte_id(1), pg_temp.rte_chat(1))) ->> 'error' = '42501', 'staff cannot call it');

SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations SET canonical_lead_id = NULL, canonical_client_id = NULL
  WHERE id = pg_temp.rte_chat(7);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(7)) = 'sales/new_contact', 'a person without a lead');

-- ---------------------------------------------------------------------------
-- 2. Partner: the stage, a chat linked by staff, an auto-linked chat, a lead closed as a partner.
-- ---------------------------------------------------------------------------
-- Another open lead of a chat's person.
CREATE FUNCTION pg_temp.rte_more_lead(p_id INTEGER, p_n INTEGER, p_stage TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.leads (id, organization_id, client_id, stage_key, source_key)
    VALUES (pg_temp.rte_id(p_id), pg_temp.rte_id(1), pg_temp.rte_client(p_n), p_stage, 'manual');
  RETURN pg_temp.rte_id(p_id);
END
$$;
UPDATE platform.leads SET stage_key = 'partnership' WHERE id = pg_temp.rte_lead(2);
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(2)) = 'partner/partnership_stage', 'a lead at partnership');

INSERT INTO platform_private.b2b_partners (id, organization_id, name, name_key, kind, source)
  VALUES (pg_temp.rte_id(501), pg_temp.rte_id(1), 'Выдуманный центр', 'выдуманный центр', 'agency', 'manual');
INSERT INTO platform_private.b2b_partner_conversations (organization_id, conversation_id, partner_id, linked_by)
  VALUES (pg_temp.rte_id(1), pg_temp.rte_chat(3), pg_temp.rte_id(501), 'staff'),
    (pg_temp.rte_id(1), pg_temp.rte_chat(9), pg_temp.rte_id(501), 'auto');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(3)) = 'partner/partner_chat'
  AND pg_temp.rte_route(pg_temp.rte_chat(3)) ->> 'partnerId' = pg_temp.rte_id(501)::TEXT,
  'a chat staff linked to a partner');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(9)) = 'sales/lead',
  'an auto-linked chat with an open lead stays with sales');

SELECT pg_temp.rte_more_lead(901, 10, 'partnership');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(10)) = 'partner/partnership_stage',
  'an open partnership lead of the person');

SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET stage_key = 'partnership', lifecycle_state = 'disqualified' WHERE id = pg_temp.rte_lead(11);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(11)) = 'partner/partnership_stage',
  'a closed partnership lead with nothing else');
SELECT pg_temp.rte_more_lead(902, 11, 'new');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(11)) = 'sales/lead'
  AND pg_temp.rte_route(pg_temp.rte_chat(11)) ->> 'leadId' = pg_temp.rte_id(902)::TEXT,
  'a new open lead returns the person to sales');

SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET lifecycle_state = 'disqualified' WHERE id = pg_temp.rte_lead(12);
INSERT INTO platform_private.b2b_closed_leads (organization_id, lead_id, partner_id)
  VALUES (pg_temp.rte_id(1), pg_temp.rte_lead(12), pg_temp.rte_id(501));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(12)) = 'partner/partner_chat', 'closed as a partner');

-- ---------------------------------------------------------------------------
-- 3. Student support, which beats the partner stage.
-- ---------------------------------------------------------------------------
UPDATE platform.leads SET stage_key = 'partnership' WHERE id = pg_temp.rte_lead(4);
-- A card of another person with a chat's number (a parent's number on two cards, or a duplicate card).
CREATE FUNCTION pg_temp.rte_twin(p_id INTEGER, p_digits TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.clients (id, organization_id, display_name, normalized_name, phone, normalized_phone)
    VALUES (pg_temp.rte_id(p_id), pg_temp.rte_id(1), 'Двойник Выдуманный', 'двойник выдуманный', '+' || p_digits, '+' || p_digits);
  RETURN pg_temp.rte_id(p_id);
END
$$;
SET LOCAL session_replication_role = replica;
SELECT pg_temp.rte_case(601, 4, FALSE);
SELECT pg_temp.rte_case(602, 5, TRUE);
UPDATE platform.communication_conversations SET queue = 'curator', student_case_id = pg_temp.rte_id(602),
    current_curator_membership_id = pg_temp.rte_id(301), sales_authority_source = 'provider_linked',
    amocrm_account_id = 1, amocrm_lead_id = 1, amocrm_contact_id = 1
  WHERE id = pg_temp.rte_chat(5);
SELECT pg_temp.rte_case(603, 6, TRUE);
-- 8: the number comes from Wazzup only and belongs to another card with an open case.
DELETE FROM platform_private.waha_direct_chat_bindings WHERE conversation_id = pg_temp.rte_chat(8);
INSERT INTO platform_private.wazzup_chat_bindings (organization_id, channel_id, chat_digits, conversation_id,
    source_webhook_event_id, identity_state)
  VALUES (pg_temp.rte_id(1), pg_temp.rte_id(701), '79965239999', pg_temp.rte_chat(8), pg_temp.rte_id(702), 'ambiguous');
SELECT pg_temp.rte_twin(801, '79965239999');
INSERT INTO platform.student_cases (id, organization_id, source_key, student_display_name, current_scope_id,
    current_scope_version, responsible_sales_membership_id, canonical_client_id, state)
  VALUES (pg_temp.rte_id(604), pg_temp.rte_id(1), 'rte-case-604', 'Студент Выдуманный', pg_temp.rte_id(401), 1,
    pg_temp.rte_id(301), pg_temp.rte_id(801), 'pending');
-- 13: a duplicate card of the WAHA number holds the case; the chat itself has no card or lead (an ambiguous number).
SELECT pg_temp.rte_twin(802, '79965230013');
INSERT INTO platform.student_cases (id, organization_id, source_key, student_display_name, current_scope_id,
    current_scope_version, responsible_sales_membership_id, canonical_client_id, state)
  VALUES (pg_temp.rte_id(605), pg_temp.rte_id(1), 'rte-case-605', 'Студент Выдуманный', pg_temp.rte_id(401), 1,
    pg_temp.rte_id(301), pg_temp.rte_id(802), 'pending');
UPDATE platform.communication_conversations SET canonical_lead_id = NULL, canonical_client_id = NULL
  WHERE id = pg_temp.rte_chat(13);
-- 14: sold, no case yet. 15: sold and the case is closed (finished).
UPDATE platform.leads SET lifecycle_state = 'converted' WHERE id IN (pg_temp.rte_lead(14), pg_temp.rte_lead(15));
SELECT pg_temp.rte_case(606, 15, TRUE);
-- 16: only the chat's own case link. 17: only the case's lead (the lead has no card). 18: the person is known only through the lead.
INSERT INTO platform.student_cases (id, organization_id, source_key, student_display_name, current_scope_id,
    current_scope_version, responsible_sales_membership_id, state, canonical_lead_id)
  VALUES (pg_temp.rte_id(607), pg_temp.rte_id(1), 'rte-case-607', 'Студент Выдуманный', pg_temp.rte_id(401), 1,
      pg_temp.rte_id(301), 'pending', NULL),
    (pg_temp.rte_id(608), pg_temp.rte_id(1), 'rte-case-608', 'Студент Выдуманный', pg_temp.rte_id(401), 1,
      pg_temp.rte_id(301), 'pending', pg_temp.rte_lead(17));
UPDATE platform.communication_conversations SET student_case_id = pg_temp.rte_id(607), sales_authority_source = 'provider_linked',
    amocrm_account_id = 1, amocrm_lead_id = 2, amocrm_contact_id = 2
  WHERE id = pg_temp.rte_chat(16);
UPDATE platform.leads SET client_id = NULL WHERE id = pg_temp.rte_lead(17);
UPDATE platform.communication_conversations SET canonical_client_id = NULL WHERE id = pg_temp.rte_chat(17);
SELECT pg_temp.rte_case(609, 18, FALSE);
UPDATE platform.communication_conversations SET canonical_client_id = NULL WHERE id = pg_temp.rte_chat(18);
-- 19: the chat has no lead of its own, the person has one.
CREATE TEMP TABLE rte_saved AS SELECT pg_temp.rte_lead(19) AS lead;
UPDATE platform.communication_conversations SET canonical_lead_id = NULL WHERE id = pg_temp.rte_chat(19);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(4)) = 'student/open_case'
  AND pg_temp.rte_route(pg_temp.rte_chat(4)) ->> 'caseId' = pg_temp.rte_id(601)::TEXT, 'an open case beats partnership');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(5)) = 'student/admissions_queue'
  AND pg_temp.rte_route(pg_temp.rte_chat(5)) ->> 'caseId' = pg_temp.rte_id(602)::TEXT, 'the admissions queue');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(6)) = 'sales/lead', 'a closed case alone is not support');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(8)) = 'student/case_phone'
  AND pg_temp.rte_route(pg_temp.rte_chat(8)) ->> 'caseId' = pg_temp.rte_id(604)::TEXT, 'another card with the Wazzup number');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(13)) = 'student/case_phone', 'a shared number and no card');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(14)) = 'student/sold_client', 'sold, no case yet');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(15)) = 'sales/lead', 'sold and finished');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(16)) = 'student/open_case', 'the case of the chat');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(17)) = 'student/open_case', 'the case of a lead without a card');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(18)) = 'student/open_case', 'the person behind the lead');
SELECT pg_temp.rte_assert(pg_temp.rte_brief(pg_temp.rte_chat(19)) = 'sales/lead'
  AND pg_temp.rte_route(pg_temp.rte_chat(19)) ->> 'leadId' = (SELECT lead::TEXT FROM rte_saved), 'the open lead of the person');

-- ---------------------------------------------------------------------------
-- 4. Instagram is routed the same way.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.wazzup_channels (organization_id, channel_id, transport, request_id)
  VALUES (pg_temp.rte_id(1), pg_temp.rte_id(801), 'instagram', pg_temp.rte_id(802));
UPDATE platform.communication_conversations SET wazzup_channel_id = pg_temp.rte_id(801), waha_session_name = NULL
  WHERE id = pg_temp.rte_chat(2);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.rte_assert(pg_temp.rte_route(pg_temp.rte_chat(2)) ->> 'channel' = 'instagram'
  AND pg_temp.rte_brief(pg_temp.rte_chat(2)) = 'partner/partnership_stage', 'instagram, the same rules');

ROLLBACK;
\echo RTE_INBOUND_ROUTE_SUITE_PASSED
