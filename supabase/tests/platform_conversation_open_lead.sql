\set ON_ERROR_STOP on
-- Boundary suite for migration 464 «Карточка лида из чата WhatsApp» (владелец 26.12.2026). Runs right after 464, matched by
-- name, in one transaction that is rolled back; synthetic organizations, members and numbers, no message to anyone. Proves:
--  1. a chat without a lead gets a new one (stage new, source whatsapp_manual, owner = the member) and is bound to it; a second
--     press returns the same lead and creates nothing;
--  2. a lead that the chat's client, or another client with the same number, already has is bound, no second lead appears;
--  3. a member without the right, another organization's admin and anon are refused and change nothing.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A464_CONVERSATION_OPEN_LEAD_SUITE_START

CREATE FUNCTION pg_temp.a464_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a464_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A464: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a464_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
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
CREATE FUNCTION pg_temp.a464_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a464_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a464_anon(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a464_call('anon', '{"role":"anon"}', p_sql)
$$;
CREATE TEMP TABLE a464_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a464_claims TO authenticated;
CREATE FUNCTION pg_temp.a464_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a464_call('authenticated', (SELECT claims FROM a464_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a464_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'error' $$;
CREATE FUNCTION pg_temp.a464_msg(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'message' $$;
GRANT EXECUTE ON FUNCTION pg_temp.a464_id(INTEGER) TO authenticated, service_role, anon;

-- Fixture: org 1 (actor 1 system admin and intake owner, actor 2 a student-role member), org 2 (actor 3 system admin).
CREATE TEMP TABLE a464_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a464_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'student', FALSE), (3, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a464_id(1), 'A464 Fictional organization', 'active'),
  (pg_temp.a464_id(2), 'A464 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a464_id(100 + n), 'a464-' || n || '@example.invalid', '{}'::JSONB FROM a464_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a464_id(200 + n), pg_temp.a464_id(100 + n), 'A464 Actor ' || n, 'active', 1 FROM a464_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a464_id(300 + a.n), pg_temp.a464_id(a.org), pg_temp.a464_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a464_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a464_id(300 + n) FROM a464_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a464_id(401), pg_temp.a464_id(1), 'organization', pg_temp.a464_id(1), 1),
  (pg_temp.a464_id(402), pg_temp.a464_id(2), 'organization', pg_temp.a464_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a464_id(1), pg_temp.a464_id(301), pg_temp.a464_id(401), 1, 1, TRUE, 'system', 'A464 synthetic scope', pg_temp.a464_id(601)),
  (pg_temp.a464_id(2), pg_temp.a464_id(303), pg_temp.a464_id(402), 1, 1, TRUE, 'system', 'A464 synthetic scope', pg_temp.a464_id(602));
INSERT INTO a464_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a464_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a464_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a464_actors a;

CREATE TEMP TABLE a464_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a464_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a464_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a464_id(9001) $$;
CREATE FUNCTION pg_temp.a464_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a464_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE FUNCTION pg_temp.a464_msg(p_id TEXT, p_chat TEXT, p_text TEXT, p_n INTEGER, p_echo BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a464_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', pg_temp.a464_ts(p_n), 'type', 'text', 'isEcho', p_echo, 'text', p_text,
    'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END,
    'authorId', CASE WHEN p_echo THEN 'a464-staff' END))
$$;
CREATE FUNCTION pg_temp.a464_persist(p_elements JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a464_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a464_id(1), encode(sha256(convert_to(p_elements::TEXT, 'UTF8')), 'hex'), p_elements))
$$;
-- Persist one message element and project it; the projection result.
CREATE FUNCTION pg_temp.a464_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID;
BEGIN
  r := pg_temp.a464_persist(jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message)));
  IF r ? 'error' THEN RAISE EXCEPTION 'A464 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a464_id(1) AND e.provider = 'wazzup' AND e.event_type = 'message'
    AND e.payload_id = p_message ->> 'messageId' ORDER BY e.received_at DESC LIMIT 1;
  RETURN pg_temp.a464_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a464_id(1), v_event,
    pg_temp.a464_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.a464_conv(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a464_id(1) AND b.chat_digits = p_digits
$$;
CREATE TEMP SEQUENCE a464_req START 8000;
CREATE FUNCTION pg_temp.a464_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.a464_id(nextval('a464_req')::INTEGER) $$;
CREATE FUNCTION pg_temp.a464_cfg(p_transport TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a464_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, %L, NULL, NULL, %L)',
    pg_temp.a464_id(1), p_transport, pg_temp.a464_rq()))
$$;
-- Channel, transport and the first inbound messages (three clients).
SELECT pg_temp.a464_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0046'', %L, %L)',
  pg_temp.a464_id(1), pg_temp.a464_channel(), repeat('b', 64), pg_temp.a464_rq())) AS a464_bind \gset
SELECT pg_temp.a464_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a464_id(1), pg_temp.a464_channel(), clock_timestamp())) AS a464_obs \gset
SELECT pg_temp.a464_cfg('wazzup') AS a464_c1 \gset
SELECT pg_temp.a464_assert((:'a464_c1'::JSONB ->> 'transport') = 'wazzup' AND (:'a464_c1'::JSONB ->> 'sendEnabled') = 'false',
  'fixture: transport wazzup, send flag off: ' || :'a464_c1');
SELECT pg_temp.a464_ingest(pg_temp.a464_msg('in-1', '996000004661', 'Здравствуйте, один', 1)) AS a464_i1 \gset
SELECT pg_temp.a464_ingest(pg_temp.a464_msg('in-2', '996000004662', 'Здравствуйте, два', 2)) AS a464_i2 \gset
SELECT pg_temp.a464_ingest(pg_temp.a464_msg('in-3', '996000004663', 'Здравствуйте, три', 3)) AS a464_i3 \gset
SELECT pg_temp.a464_conv('996000004661') AS a464_ca, pg_temp.a464_conv('996000004662') AS a464_cb, pg_temp.a464_conv('996000004663') AS a464_cc \gset
CREATE FUNCTION pg_temp.a464_open(p_actor INTEGER, p_conv UUID, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a464_as(p_actor, format('SELECT platform.open_conversation_lead_v1(%L, %L, %L)', pg_temp.a464_id(1), p_conv, pg_temp.a464_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a464_leads() RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.a464_id(1)
$$;
SELECT pg_temp.a464_assert(:'a464_ca' <> '' AND :'a464_cb' <> '' AND :'a464_cc' <> '' AND pg_temp.a464_leads() = 0,
  'fixture: three Wazzup conversations and no lead');

-- 3. Refusals first: nothing is written.
SELECT pg_temp.a464_assert(
  pg_temp.a464_err(pg_temp.a464_open(2, :'a464_ca'::UUID, 7001)) = '42501'
  AND pg_temp.a464_err(pg_temp.a464_open(3, :'a464_ca'::UUID, 7002)) = '42501'
  AND pg_temp.a464_err(pg_temp.a464_anon(format('SELECT platform.open_conversation_lead_v1(%L, %L, %L)', pg_temp.a464_id(1), :'a464_ca', pg_temp.a464_id(7003)))) = '42501'
  AND pg_temp.a464_err(pg_temp.a464_open(1, pg_temp.a464_id(7999), 7004)) = '42501'
  AND pg_temp.a464_leads() = 0,
  'a member without the right, another organization, anon and an unknown chat are refused, no lead appears');

-- 1. New lead, then the same one.
SELECT pg_temp.a464_open(1, :'a464_ca'::UUID, 7010) AS a464_n1 \gset
SELECT pg_temp.a464_assert(:'a464_n1'::JSONB ->> 'status' = 'created' AND EXISTS (
  SELECT 1 FROM platform.leads l JOIN platform.communication_conversations c ON c.canonical_lead_id = l.id AND c.canonical_client_id = l.client_id
  WHERE c.id = :'a464_ca'::UUID AND l.id = (:'a464_n1'::JSONB ->> 'lead_id')::UUID AND l.stage_key = 'new' AND l.source_key = 'whatsapp_manual'
    AND l.lifecycle_state = 'open' AND l.current_owner_membership_id = pg_temp.a464_id(301)),
  'a chat without a lead gets a new one, bound to the chat: ' || :'a464_n1');
SELECT pg_temp.a464_open(1, :'a464_ca'::UUID, 7011) AS a464_n2 \gset
SELECT pg_temp.a464_assert(:'a464_n2'::JSONB ->> 'status' = 'existing' AND :'a464_n2'::JSONB ->> 'lead_id' = :'a464_n1'::JSONB ->> 'lead_id'
  AND pg_temp.a464_leads() = 1, 'the second press returns the same lead: ' || :'a464_n2');
SELECT pg_temp.a464_assert((SELECT count(*) = 1 FROM platform.audit_events WHERE organization_id = pg_temp.a464_id(1)
  AND action = 'conversation.lead.open'), 'one audit record for one change');

-- 2. The client of the chat already has a lead; another client with the same number has one.
SELECT platform_private.create_or_link_lead(pg_temp.a464_id(1), (SELECT canonical_client_id FROM platform.communication_conversations WHERE id = :'a464_cb'::UUID),
  pg_temp.a464_id(301), 'qualified', 'office', 'evo_manual', 'lead', 'a464-own', 'staff_recorded', statement_timestamp(), NULL, NULL) AS a464_own \gset
SELECT pg_temp.a464_open(1, :'a464_cb'::UUID, 7020) AS a464_l1 \gset
SELECT pg_temp.a464_assert(:'a464_l1'::JSONB ->> 'status' = 'linked' AND :'a464_l1'::JSONB ->> 'lead_id' = :'a464_own'
  AND pg_temp.a464_leads() = 2, 'the lead of the same client is bound: ' || :'a464_l1');
SELECT platform_private.create_or_link_client(pg_temp.a464_id(1), 'A464 Same number', NULL, '+996000004663',
  'evo_manual', 'client', 'a464-same-number', 'staff_recorded', statement_timestamp(), NULL, NULL) AS a464_other_client \gset
SELECT platform_private.create_or_link_lead(pg_temp.a464_id(1), :'a464_other_client'::UUID,
  pg_temp.a464_id(301), 'new', 'phone_call', 'evo_manual', 'lead', 'a464-other', 'staff_recorded', statement_timestamp(), NULL, NULL) AS a464_other \gset
SELECT pg_temp.a464_open(1, :'a464_cc'::UUID, 7030) AS a464_l2 \gset
SELECT pg_temp.a464_assert(:'a464_l2'::JSONB ->> 'status' = 'linked' AND :'a464_l2'::JSONB ->> 'lead_id' = :'a464_other'
  AND pg_temp.a464_leads() = 3 AND EXISTS (SELECT 1 FROM platform.communication_conversations c WHERE c.id = :'a464_cc'::UUID
    AND c.canonical_client_id = :'a464_other_client'::UUID), 'the lead with the same number is bound: ' || :'a464_l2');

SELECT 'A464_CONVERSATION_OPEN_LEAD_SUITE_PASSED' AS a464_suite_marker;
ROLLBACK;
