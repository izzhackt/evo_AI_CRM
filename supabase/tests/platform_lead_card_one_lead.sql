\set ON_ERROR_STOP on
-- Boundary suite for migration 465 «Карточка лида: выборка одного лида» (владелец 26.12.2026). Runs right after 465, matched
-- by name, in one transaction that is rolled back; synthetic organizations, members and numbers. Proves: the card answers for
-- every lead exactly what the full list (`visible_canonical_leads`) answers for it, for each member; a stranger gets nothing.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A465_LEAD_CARD_ONE_LEAD_SUITE_START

CREATE FUNCTION pg_temp.a465_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46500000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a465_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A465: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a465_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a465_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a465_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a465_anon(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a465_call('anon', '{"role":"anon"}', p_sql)
$$;
CREATE TEMP TABLE a465_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a465_claims TO authenticated;
CREATE FUNCTION pg_temp.a465_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a465_call('authenticated', (SELECT claims FROM a465_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a465_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'error' $$;
CREATE FUNCTION pg_temp.a465_msg(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'message' $$;
GRANT EXECUTE ON FUNCTION pg_temp.a465_id(INTEGER) TO authenticated, service_role, anon;

-- Fixture: org 1 (actor 1 system admin and intake owner, actor 2 a student-role member), org 2 (actor 3 system admin).
CREATE TEMP TABLE a465_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a465_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'student', FALSE), (3, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a465_id(1), 'A465 Fictional organization', 'active'),
  (pg_temp.a465_id(2), 'A465 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a465_id(100 + n), 'a465-' || n || '@example.invalid', '{}'::JSONB FROM a465_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a465_id(200 + n), pg_temp.a465_id(100 + n), 'A465 Actor ' || n, 'active', 1 FROM a465_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a465_id(300 + a.n), pg_temp.a465_id(a.org), pg_temp.a465_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a465_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a465_id(300 + n) FROM a465_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a465_id(401), pg_temp.a465_id(1), 'organization', pg_temp.a465_id(1), 1),
  (pg_temp.a465_id(402), pg_temp.a465_id(2), 'organization', pg_temp.a465_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a465_id(1), pg_temp.a465_id(301), pg_temp.a465_id(401), 1, 1, TRUE, 'system', 'A465 synthetic scope', pg_temp.a465_id(601)),
  (pg_temp.a465_id(2), pg_temp.a465_id(303), pg_temp.a465_id(402), 1, 1, TRUE, 'system', 'A465 synthetic scope', pg_temp.a465_id(602));
INSERT INTO a465_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a465_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a465_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a465_actors a;

CREATE TEMP TABLE a465_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a465_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a465_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a465_id(9001) $$;
CREATE FUNCTION pg_temp.a465_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a465_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE FUNCTION pg_temp.a465_msg(p_id TEXT, p_chat TEXT, p_text TEXT, p_n INTEGER, p_echo BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a465_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', pg_temp.a465_ts(p_n), 'type', 'text', 'isEcho', p_echo, 'text', p_text,
    'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END,
    'authorId', CASE WHEN p_echo THEN 'a465-staff' END))
$$;
CREATE FUNCTION pg_temp.a465_persist(p_elements JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a465_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a465_id(1), encode(sha256(convert_to(p_elements::TEXT, 'UTF8')), 'hex'), p_elements))
$$;
-- Persist one message element and project it; the projection result.
CREATE FUNCTION pg_temp.a465_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID;
BEGIN
  r := pg_temp.a465_persist(jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message)));
  IF r ? 'error' THEN RAISE EXCEPTION 'A465 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a465_id(1) AND e.provider = 'wazzup' AND e.event_type = 'message'
    AND e.payload_id = p_message ->> 'messageId' ORDER BY e.received_at DESC LIMIT 1;
  RETURN pg_temp.a465_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a465_id(1), v_event,
    pg_temp.a465_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.a465_conv(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a465_id(1) AND b.chat_digits = p_digits
$$;
CREATE TEMP SEQUENCE a465_req START 8000;
CREATE FUNCTION pg_temp.a465_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.a465_id(nextval('a465_req')::INTEGER) $$;
CREATE FUNCTION pg_temp.a465_cfg(p_transport TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a465_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, %L, NULL, NULL, %L)',
    pg_temp.a465_id(1), p_transport, pg_temp.a465_rq()))
$$;
-- Channel, transport and the first inbound messages (three clients).
SELECT pg_temp.a465_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0047'', %L, %L)',
  pg_temp.a465_id(1), pg_temp.a465_channel(), repeat('b', 64), pg_temp.a465_rq())) AS a465_bind \gset
SELECT pg_temp.a465_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a465_id(1), pg_temp.a465_channel(), clock_timestamp())) AS a465_obs \gset
SELECT pg_temp.a465_cfg('wazzup') AS a465_c1 \gset
SELECT pg_temp.a465_assert((:'a465_c1'::JSONB ->> 'transport') = 'wazzup' AND (:'a465_c1'::JSONB ->> 'sendEnabled') = 'false',
  'fixture: transport wazzup, send flag off: ' || :'a465_c1');
SELECT pg_temp.a465_ingest(pg_temp.a465_msg('in-1', '996000004761', 'Здравствуйте, один', 1)) AS a465_i1 \gset
SELECT pg_temp.a465_ingest(pg_temp.a465_msg('in-2', '996000004762', 'Здравствуйте, два', 2)) AS a465_i2 \gset
SELECT pg_temp.a465_ingest(pg_temp.a465_msg('in-3', '996000004763', 'Здравствуйте, три', 3)) AS a465_i3 \gset
SELECT pg_temp.a465_conv('996000004761') AS a465_ca, pg_temp.a465_conv('996000004762') AS a465_cb, pg_temp.a465_conv('996000004763') AS a465_cc \gset
SELECT platform_private.create_or_link_lead(pg_temp.a465_id(1), c.canonical_client_id, pg_temp.a465_id(301), 'new', 'office',
    'evo_manual', 'lead', 'a465-' || c.id::TEXT, 'staff_recorded', statement_timestamp(), NULL, NULL)
  FROM platform.communication_conversations c WHERE c.organization_id = pg_temp.a465_id(1);
CREATE FUNCTION pg_temp.a465_counts(p_actor INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_lead UUID; v_list JSONB; v_card JSONB; v_seen INTEGER := 0;
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT claims FROM a465_claims WHERE actor = p_actor), TRUE);
  FOR v_lead IN SELECT id FROM platform.leads LOOP
    SELECT to_jsonb(v) - 'sort_at' INTO v_list FROM platform_private.visible_canonical_leads() v WHERE v.lead_id = v_lead;
    SELECT to_jsonb(d) - 'external_identifiers' - 'provenance' - 'linked_student_cases' - 'linked_conversations' INTO v_card
      FROM platform.staff_canonical_lead_detail(v_lead) d;
    IF v_list IS DISTINCT FROM v_card THEN RAISE EXCEPTION 'A465: actor % lead %: list % card %', p_actor, v_lead, v_list, v_card; END IF;
    IF v_card IS NOT NULL THEN v_seen := v_seen + 1; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  IF v_seen <> (CASE p_actor WHEN 1 THEN 3 ELSE 0 END) THEN RAISE EXCEPTION 'A465: actor % sees % leads', p_actor, v_seen; END IF;
END
$$;
SELECT pg_temp.a465_counts(1);
SELECT pg_temp.a465_counts(2);
SELECT pg_temp.a465_counts(3);
SELECT pg_temp.a465_assert(NOT has_function_privilege('authenticated', 'platform_private.visible_canonical_lead(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform_private.visible_canonical_lead(uuid)', 'EXECUTE'), 'the helper is for nobody');

SELECT 'A465_LEAD_CARD_ONE_LEAD_SUITE_PASSED' AS a465_suite_marker;
ROLLBACK;
