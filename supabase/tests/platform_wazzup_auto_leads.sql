\set ON_ERROR_STOP on
-- Boundary suite for migration 467 «Новые чаты WhatsApp — в лиды по очереди» (владелец 26.12.2026). Runs right after 467,
-- matched by name, in one transaction that is rolled back; synthetic organization, members and numbers, no message to anyone.
-- Proves: an empty rotation creates nothing; new chats get new leads handed out in turn; a repeat message creates nothing; an
-- existing open lead is linked without moving the turn; a lost client writing again gets a new lead; students get none; a
-- member who left is skipped; a failing hand-out keeps the message; the lead card lists the Wazzup chat.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo A467_WAZZUP_AUTO_LEADS_SUITE_START

CREATE FUNCTION pg_temp.a467_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a467_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A467: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a467_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a467_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a467_call('service_role', '{"role":"service_role"}', p_sql)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a467_id(INTEGER) TO authenticated, service_role;

-- Fixture: three system admins - 1 takes the intake and reads the card, 2 and 3 take new leads in turn.
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a467_id(1), 'A467 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a467_id(100 + n), 'a467-' || n || '@example.invalid', '{}'::JSONB FROM generate_series(1, 3) n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a467_id(200 + n), pg_temp.a467_id(100 + n), 'A467 Actor ' || n, 'active', 1 FROM generate_series(1, 3) n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a467_id(300 + n), pg_temp.a467_id(1), pg_temp.a467_id(200 + n), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + n * INTERVAL '1 day'
  FROM generate_series(1, 3) n;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE organization_id = pg_temp.a467_id(1);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a467_id(401), pg_temp.a467_id(1), 'organization', pg_temp.a467_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a467_id(1), pg_temp.a467_id(300 + n), pg_temp.a467_id(401), 1, 1, TRUE, 'system', 'A467 synthetic scope',
    pg_temp.a467_id(600 + n) FROM generate_series(1, 3) n;
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a467_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a467_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a467_claims \gset

CREATE TEMP TABLE a467_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a467_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a467_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a467_id(9001) $$;
CREATE FUNCTION pg_temp.a467_msg(p_id TEXT, p_chat TEXT, p_n INTEGER, p_echo BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a467_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', to_char((SELECT t0 FROM a467_clock) + p_n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'type', 'text', 'isEcho', p_echo, 'text', 'Здравствуйте', 'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END,
    'authorId', CASE WHEN p_echo THEN 'a467-staff' END))
$$;
-- Persist one message and project it, as the webhook route does.
CREATE FUNCTION pg_temp.a467_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID; v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message));
BEGIN
  r := pg_temp.a467_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a467_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'A467 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a467_id(1) AND e.provider = 'wazzup' AND e.payload_id = p_message ->> 'messageId';
  RETURN pg_temp.a467_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a467_id(1), v_event,
    pg_temp.a467_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.a467_conv(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a467_id(1) AND b.chat_digits = p_digits
$$;
CREATE FUNCTION pg_temp.a467_lead(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT c.canonical_lead_id FROM platform.communication_conversations c WHERE c.id = pg_temp.a467_conv(p_digits)
$$;
CREATE FUNCTION pg_temp.a467_owner(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT l.current_owner_membership_id FROM platform.leads l WHERE l.id = pg_temp.a467_lead(p_digits)
$$;
CREATE FUNCTION pg_temp.a467_leads() RETURNS BIGINT LANGUAGE SQL STABLE AS $$
  SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.a467_id(1)
$$;

SELECT pg_temp.a467_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0047'', %L, %L)',
  pg_temp.a467_id(1), pg_temp.a467_channel(), repeat('b', 64), pg_temp.a467_id(801))) AS a467_bind \gset
SELECT pg_temp.a467_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a467_id(1), pg_temp.a467_channel(), clock_timestamp())) AS a467_obs \gset
SELECT pg_temp.a467_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a467_id(1), pg_temp.a467_id(802))) AS a467_cfg \gset
SELECT pg_temp.a467_assert((:'a467_cfg'::JSONB ->> 'transport') = 'wazzup', 'fixture: transport wazzup: ' || :'a467_cfg');

-- 1. No one in the rotation: the chat is stored, no lead.
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('off-1', '996000004670', 1)) AS a467_off \gset
SELECT pg_temp.a467_assert(:'a467_off'::JSONB ->> 'outcome' = 'projected' AND pg_temp.a467_conv('996000004670') IS NOT NULL
  AND pg_temp.a467_lead('996000004670') IS NULL AND pg_temp.a467_leads() = 0, 'an empty rotation hands out nothing: ' || :'a467_off');

INSERT INTO platform_private.sales_lead_rotation(organization_id, membership_id, position) VALUES
  (pg_temp.a467_id(1), pg_temp.a467_id(302), 1), (pg_temp.a467_id(1), pg_temp.a467_id(303), 2);

-- 2. New numbers: a new lead each, in turn.
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('a-1', '996000004671', 2)) AS a467_a \gset
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('b-1', '996000004672', 3)) AS a467_b \gset
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('c-1', '996000004673', 4)) AS a467_c \gset
SELECT pg_temp.a467_assert(pg_temp.a467_owner('996000004671') = pg_temp.a467_id(302)
  AND pg_temp.a467_owner('996000004672') = pg_temp.a467_id(303) AND pg_temp.a467_owner('996000004673') = pg_temp.a467_id(302)
  AND pg_temp.a467_leads() = 3 AND EXISTS (SELECT 1 FROM platform.leads l WHERE l.id = pg_temp.a467_lead('996000004671')
    AND l.stage_key = 'new' AND l.source_key = 'whatsapp' AND l.lifecycle_state = 'open'),
  'new chats get new WhatsApp leads in the first stage, handed out in turn');

-- 3. The same chat again, and a staff reply: nothing new.
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('a-2', '996000004671', 5)) AS a467_a2 \gset
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('a-3', '996000004671', 6, TRUE)) AS a467_a3 \gset
SELECT pg_temp.a467_assert(pg_temp.a467_leads() = 3 AND (SELECT count(*) = 3 FROM platform.audit_events
  WHERE organization_id = pg_temp.a467_id(1) AND action = 'conversation.lead.auto'), 'a repeat message creates nothing');

-- Existing clients: one with an open lead, one whose only lead was lost, a student with an open case, a sold client.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state, created_at, updated_at)
SELECT pg_temp.a467_id(500 + c.n), pg_temp.a467_id(1), 'A467 Client ' || c.n, platform_private.normalize_person_name('A467 Client ' || c.n),
  c.phone, platform_private.normalize_person_phone(c.phone), 'active', clock_timestamp() - INTERVAL '30 days', clock_timestamp() - INTERVAL '30 days'
FROM (VALUES (4, '+996000004674'), (5, '+996000004675'), (6, '+996000004676'), (7, '+996000004677')) AS c(n, phone);
INSERT INTO platform.leads (id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state, created_at, updated_at)
SELECT pg_temp.a467_id(600 + l.n), pg_temp.a467_id(1), pg_temp.a467_id(500 + l.n), pg_temp.a467_id(301), 'new', 'office',
  l.state::platform.lead_lifecycle_state, clock_timestamp() - INTERVAL '20 days', clock_timestamp() - INTERVAL '2 days'
FROM (VALUES (4, 'open'), (5, 'disqualified'), (6, 'open'), (7, 'converted')) AS l(n, state);
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, intake, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, canonical_client_id, canonical_lead_id, created_at, updated_at)
VALUES (pg_temp.a467_id(706), pg_temp.a467_id(1), NULL, pg_temp.a467_id(301), pg_temp.a467_id(301), 'admissions-direct:a467-706',
  'A467 Client 6', 'China', 'bachelor', 'CN', '2027-09', 'intake', 'active', clock_timestamp() - INTERVAL '3 days', NULL,
  pg_temp.a467_id(401), 1, 'CN', 'documents', pg_temp.a467_id(506), pg_temp.a467_id(606), clock_timestamp() - INTERVAL '4 days',
  clock_timestamp() - INTERVAL '1 hour');
SET LOCAL session_replication_role = origin;

-- 4. An open lead is linked and the turn does not move; the lost client gets a new lead for the next in turn (303).
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('d-1', '996000004674', 7)) AS a467_d \gset
SELECT pg_temp.a467_assert(pg_temp.a467_lead('996000004674') = pg_temp.a467_id(604) AND pg_temp.a467_leads() = 7,
  'an existing open lead is linked, no second one: ' || :'a467_d');
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('e-1', '996000004675', 8)) AS a467_e \gset
SELECT pg_temp.a467_assert(pg_temp.a467_lead('996000004675') <> pg_temp.a467_id(605) AND pg_temp.a467_owner('996000004675') = pg_temp.a467_id(303)
  AND pg_temp.a467_leads() = 8, 'a lost client writing again gets a new lead, next in turn: ' || :'a467_e');

-- 5. A student and a sold client are not new enquiries.
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('f-1', '996000004676', 9)) AS a467_f \gset
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('g-1', '996000004677', 10)) AS a467_g \gset
SELECT pg_temp.a467_assert(pg_temp.a467_leads() = 8 AND pg_temp.a467_conv('996000004676') IS NOT NULL
  AND pg_temp.a467_conv('996000004677') IS NOT NULL, 'no lead for a student or a sold client');

-- 6. A member who is no longer active is skipped.
UPDATE platform.organization_memberships SET status = 'suspended' WHERE id = pg_temp.a467_id(303);
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('h-1', '996000004678', 11)) AS a467_h \gset
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('i-1', '996000004679', 12)) AS a467_i \gset
SELECT pg_temp.a467_assert(pg_temp.a467_owner('996000004678') = pg_temp.a467_id(302) AND pg_temp.a467_owner('996000004679') = pg_temp.a467_id(302),
  'a suspended member gets nothing');

-- 7. A failing hand-out (the chat's lead identity is already taken) keeps the message and leaves the chat without a lead.
SELECT platform_private.create_or_link_lead(pg_temp.a467_id(1), pg_temp.a467_id(504), pg_temp.a467_id(301), 'new', 'office',
  'wazzup', 'direct_chat_lead', 'wazzup:' || pg_temp.a467_channel()::TEXT || ':996000004680', 'staff_recorded', statement_timestamp(), NULL, NULL) AS a467_taken \gset
SELECT pg_temp.a467_leads() AS a467_before \gset
SELECT pg_temp.a467_ingest(pg_temp.a467_msg('j-1', '996000004680', 13)) AS a467_j \gset
SELECT pg_temp.a467_assert(:'a467_j'::JSONB ->> 'outcome' = 'projected' AND pg_temp.a467_conv('996000004680') IS NOT NULL
  AND pg_temp.a467_lead('996000004680') IS NULL AND pg_temp.a467_leads() = :a467_before
  AND EXISTS (SELECT 1 FROM platform.communication_messages m WHERE m.conversation_id = pg_temp.a467_conv('996000004680')),
  'a failed hand-out costs only the lead: ' || :'a467_j');

-- 8. The lead card lists the Wazzup chat.
SELECT pg_temp.a467_call('authenticated', :'a467_claims', format(
  'SELECT jsonb_build_object(''n'', linked_conversation_count, ''c'', linked_conversations) FROM platform.staff_sales_lead_detail(%L)',
  pg_temp.a467_lead('996000004671'))) AS a467_card \gset
SELECT pg_temp.a467_assert((:'a467_card'::JSONB ->> 'n')::INTEGER = 1
  AND :'a467_card'::JSONB #>> '{c,0,conversation_id}' = pg_temp.a467_conv('996000004671')::TEXT,
  'the card shows the Wazzup chat: ' || :'a467_card');

SELECT 'A467_WAZZUP_AUTO_LEADS_SUITE_PASSED' AS a467_suite_marker;
ROLLBACK;
