\set ON_ERROR_STOP on
-- Boundary suite for migration 483 «Рассылка из воронки продаж» (владелец 27.12, ADR 0039). Runs right after 483, matched by
-- name, in one transaction that is rolled back; synthetic organizations, members, numbers and texts, nothing is sent: the
-- provider is never called, the suite claims and finishes the queued work as the sender would.
-- Time. The sending window reads one argument-free function, platform_private.funnel_broadcast_local_hour(); the suite
-- redefines it inside this transaction to fix the hour (rolled back with everything else). Nothing else is faked: waits
-- (pacing, the 60 s re-offer, the 15 min give-up, an expired lease, yesterday's count) are made by moving stored times.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo A483_FUNNEL_BROADCAST_SUITE_START

CREATE FUNCTION pg_temp.a483_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('48300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a483_org() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a483_id(1) $$;
CREATE FUNCTION pg_temp.a483_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A483: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a483_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a483_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE TEMP TABLE a483_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.a483_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_call('authenticated', (SELECT claims FROM a483_claims WHERE actor = p_actor), p_sql)
$$;
CREATE TEMP SEQUENCE a483_req START 8000;
CREATE FUNCTION pg_temp.a483_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.a483_id(nextval('a483_req')::INTEGER) $$;
GRANT EXECUTE ON FUNCTION pg_temp.a483_id(INTEGER), pg_temp.a483_org() TO authenticated, service_role, anon;

-- Fixture: organization 1 - actors 1 and 2 system admins, 3 a sales manager; organization 2 - actor 4 system admin.
CREATE TEMP TABLE a483_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a483_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'admin', TRUE), (3, 1, 'sales', FALSE), (4, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a483_id(1), 'A483 Fictional organization', 'active'), (pg_temp.a483_id(2), 'A483 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a483_id(100 + n), 'a483-' || n || '@example.invalid', '{}'::JSONB FROM a483_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a483_id(200 + n), pg_temp.a483_id(100 + n), 'A483 Actor ' || n, 'active', 1 FROM a483_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a483_id(300 + a.n), pg_temp.a483_id(a.org), pg_temp.a483_id(200 + a.n), 'active', a.coarse,
    (SELECT b.id FROM platform.role_bundle_versions b WHERE b.role = a.coarse AND b.status = 'published' ORDER BY b.version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a483_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a483_id(300 + n) FROM a483_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a483_id(401), pg_temp.a483_id(1), 'organization', pg_temp.a483_id(1), 1),
  (pg_temp.a483_id(402), pg_temp.a483_id(2), 'organization', pg_temp.a483_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a483_id(org), pg_temp.a483_id(300 + n), pg_temp.a483_id(400 + org), 1, 1, TRUE, 'system', 'A483 synthetic scope',
    pg_temp.a483_id(600 + n) FROM a483_actors;
INSERT INTO a483_claims SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a483_id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.a483_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM a483_actors;

-- WhatsApp through Wazzup, sending on; Instagram bound next to it. New inbound chats become leads of actor 1.
CREATE FUNCTION pg_temp.a483_wa() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a483_id(9001) $$;
CREATE FUNCTION pg_temp.a483_ig() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a483_id(9002) $$;
SELECT pg_temp.a483_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0081'', %L, %L)',
  pg_temp.a483_org(), pg_temp.a483_wa(), repeat('b', 64), pg_temp.a483_rq())) AS a483_bind \gset
SELECT pg_temp.a483_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a483_org(), pg_temp.a483_wa(), clock_timestamp())) AS a483_obs \gset
SELECT pg_temp.a483_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a483_org(), pg_temp.a483_rq())) AS a483_cfg \gset
SELECT pg_temp.a483_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, TRUE, %L)', pg_temp.a483_org(), pg_temp.a483_rq()))
  AS a483_send_on \gset
SELECT pg_temp.a483_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.a483_org(), pg_temp.a483_ig(), pg_temp.a483_rq())) AS a483_ig_bind \gset
SELECT pg_temp.a483_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a483_org(), pg_temp.a483_ig(), clock_timestamp())) AS a483_ig_obs \gset
SELECT pg_temp.a483_assert(:'a483_send_on'::JSONB ? 'error' IS FALSE AND :'a483_ig_bind'::JSONB ->> 'transport' = 'instagram',
  'fixture: channels: ' || :'a483_send_on' || :'a483_ig_bind');
INSERT INTO platform_private.sales_lead_rotation(organization_id, membership_id, position)
  VALUES (pg_temp.a483_org(), pg_temp.a483_id(301), 1);

CREATE FUNCTION pg_temp.a483_msg(p_id TEXT, p_chat TEXT, p_at TIMESTAMPTZ, p_channel UUID DEFAULT pg_temp.a483_wa(),
  p_type TEXT DEFAULT 'whatsapp', p_ours BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', p_channel::TEXT, 'chatType', p_type,
    'chatId', p_chat, 'dateTime', to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'type', 'text',
    'isEcho', p_ours, 'text', 'Здравствуйте', 'status', CASE WHEN p_ours THEN 'sent' ELSE 'inbound' END,
    'authorId', CASE WHEN p_ours THEN 'a483-staff' END,
    'contact', CASE WHEN p_type = 'instagram' THEN jsonb_build_object('name', 'A483 Instagram') END))
$$;
-- Persist one message and project it, as the webhook route does.
CREATE FUNCTION pg_temp.a483_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID; v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message));
BEGIN
  r := pg_temp.a483_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a483_org(), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'A483 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a483_org() AND e.provider = 'wazzup' AND e.payload_id = p_message ->> 'messageId';
  r := pg_temp.a483_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a483_org(), v_event,
    pg_temp.a483_id(301), gen_random_uuid()));
  IF r ->> 'outcome' IS DISTINCT FROM 'projected' THEN RAISE EXCEPTION 'A483 project: %', r; END IF;
  RETURN r;
END
$$;
CREATE FUNCTION pg_temp.a483_digits(n INTEGER) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT '9960000483' || lpad(n::TEXT, 2, '0') $$;
CREATE FUNCTION pg_temp.a483_conv(n INTEGER) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a483_org() AND b.chat_digits = pg_temp.a483_digits(n)
$$;
-- A client writes in chat n (one second later than "now", so it is after anything already stored).
CREATE FUNCTION pg_temp.a483_client_writes(n INTEGER, p_id TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_sleep(1.1);
  RETURN pg_temp.a483_ingest(pg_temp.a483_msg(p_id, pg_temp.a483_digits(n), clock_timestamp()));
END
$$;

-- Leads 1..10 write first (two hours ago) and get our answer a minute later; lead 1 also writes from a second number later;
-- chat 12 belongs to an ambiguous client; chat 13 (W) is still waiting for our answer; an Instagram client writes; one lead
-- has no chat at all.
CREATE TEMP TABLE a483_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a483_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
SELECT count(pg_temp.a483_ingest(pg_temp.a483_msg('in-' || n, pg_temp.a483_digits(n), (SELECT t0 FROM a483_clock) + n * INTERVAL '1 second')))
  AS a483_ingested FROM generate_series(1, 13) AS n \gset
SELECT count(pg_temp.a483_ingest(pg_temp.a483_msg('our-' || n, pg_temp.a483_digits(n),
  (SELECT t0 FROM a483_clock) + (60 + n) * INTERVAL '1 second', p_ours => TRUE))) AS a483_answered FROM generate_series(1, 11) AS n \gset
SELECT pg_temp.a483_ingest(pg_temp.a483_msg('ig-1', 'a483.client', (SELECT t0 FROM a483_clock) + INTERVAL '30 seconds',
  pg_temp.a483_ig(), 'instagram')) AS a483_ig_in \gset
CREATE TEMP TABLE a483_leads(key TEXT PRIMARY KEY, id UUID NOT NULL);
INSERT INTO a483_leads SELECT 'L' || n, c.canonical_lead_id FROM generate_series(1, 12) n
  JOIN platform.communication_conversations c ON c.id = pg_temp.a483_conv(n);
INSERT INTO a483_leads SELECT 'IG', c.canonical_lead_id FROM platform.communication_conversations c
  WHERE c.id = (SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
    WHERE b.organization_id = pg_temp.a483_org() AND b.chat_digits = 'ig:a483.client');
INSERT INTO a483_leads SELECT 'W', c.canonical_lead_id FROM platform.communication_conversations c WHERE c.id = pg_temp.a483_conv(13);
INSERT INTO a483_leads VALUES ('NOCHAT', pg_temp.a483_id(600));
CREATE FUNCTION pg_temp.a483_lead(p_key TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$ SELECT id FROM a483_leads WHERE key = p_key $$;
CREATE FUNCTION pg_temp.a483_ids(VARIADIC p_keys TEXT[]) RETURNS UUID[] LANGUAGE SQL STABLE AS $$
  SELECT array_agg(pg_temp.a483_lead(k.key) ORDER BY k.ord) FROM unnest(p_keys) WITH ORDINALITY AS k(key, ord)
$$;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state, created_at, updated_at)
  VALUES (pg_temp.a483_id(500), pg_temp.a483_org(), 'A483 Client without chat',
    platform_private.normalize_person_name('A483 Client without chat'), '+996000048200',
    platform_private.normalize_person_phone('+996000048200'), 'active', clock_timestamp(), clock_timestamp());
INSERT INTO platform.leads (id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state, created_at, updated_at)
  VALUES (pg_temp.a483_id(600), pg_temp.a483_org(), pg_temp.a483_id(500), pg_temp.a483_id(301), 'new', 'office', 'open',
    clock_timestamp(), clock_timestamp());
-- Chat 11 is the second chat of lead 1 (newer inbound); the binding of chat 12 is ambiguous.
UPDATE platform.communication_conversations c SET canonical_lead_id = l.id, canonical_client_id = l.client_id
  FROM platform.leads l WHERE l.id = pg_temp.a483_lead('L1') AND c.id = pg_temp.a483_conv(11);
UPDATE platform_private.wazzup_chat_bindings SET identity_state = 'ambiguous' WHERE conversation_id = pg_temp.a483_conv(12);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a483_assert((SELECT count(*) = 15 AND count(id) = 15 FROM a483_leads), 'fixture: every chat has its lead');

CREATE TEMP TABLE a483_text(n INTEGER PRIMARY KEY, body TEXT NOT NULL);
INSERT INTO a483_text VALUES (1, E'Здравствуйте!\nA483 выдуманная рассылка 1'), (2, 'A483 выдуманная рассылка 2'),
  (3, 'A483 выдуманная рассылка 3'), (4, 'A483 выдуманная рассылка 4'), (5, 'A483 выдуманная рассылка 5');

-- Calls of the admin and of the sender.
CREATE FUNCTION pg_temp.a483_state(p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_as(p_actor, format('SELECT platform.funnel_broadcast_state_v1(%L)', pg_temp.a483_org()))
$$;
CREATE FUNCTION pg_temp.a483_create(p_ids UUID[], p_text TEXT, p_request UUID, p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_as(p_actor, format('SELECT platform.funnel_broadcast_create_v1(%L, %L, %L, %L)', pg_temp.a483_org(), p_ids, p_text, p_request))
$$;
CREATE FUNCTION pg_temp.a483_control(p_broadcast UUID, p_action TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_as(1, format('SELECT platform.funnel_broadcast_control_v1(%L, %L, %L, %L)', pg_temp.a483_org(), p_broadcast, p_action, pg_temp.a483_rq()))
$$;
CREATE FUNCTION pg_temp.a483_switch(p_on BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_as(1, format('SELECT platform.funnel_broadcast_switch_v1(%L, %L, %L)', pg_temp.a483_org(), p_on, pg_temp.a483_rq()))
$$;
CREATE FUNCTION pg_temp.a483_tick() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_svc(format('SELECT platform.funnel_broadcast_tick_v1(%L, %L)', pg_temp.a483_org(), pg_temp.a483_rq()))
$$;
CREATE FUNCTION pg_temp.a483_claim(p_work UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 60, ''a483-worker'', %L)', pg_temp.a483_org(), p_work, pg_temp.a483_rq()))
$$;
CREATE FUNCTION pg_temp.a483_finish(p_claim JSONB, p_outcome TEXT, p_provider_id TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    pg_temp.a483_org(), p_claim ->> 'work_item_id', p_claim ->> 'attempt_id', p_claim ->> 'manual_send_authorization_id', p_outcome,
    CASE WHEN p_outcome = 'succeeded' THEN NULL ELSE 'provider_rejected' END, p_provider_id,
    CASE WHEN p_outcome = 'succeeded' THEN clock_timestamp()::TEXT END, pg_temp.a483_rq()))
$$;
-- The sender's whole step for one offered authorization: claim, then finish with the outcome.
CREATE FUNCTION pg_temp.a483_deliver(p_tick JSONB, p_outcome TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE c JSONB; f JSONB;
BEGIN
  c := pg_temp.a483_claim((p_tick #>> '{authorization,work_item_id}')::UUID);
  IF c ->> 'claimed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'A483 claim: %', c; END IF;
  f := pg_temp.a483_finish(c, p_outcome, CASE WHEN p_outcome = 'succeeded' THEN 'a483-' || (p_tick ->> 'recipient_id') END);
  IF f ? 'error' THEN RAISE EXCEPTION 'A483 finish: %', f; END IF;
END
$$;
CREATE FUNCTION pg_temp.a483_recipient(p_broadcast UUID, p_key TEXT) RETURNS platform_private.funnel_broadcast_recipients
LANGUAGE SQL STABLE AS $$
  SELECT r FROM platform_private.funnel_broadcast_recipients r WHERE r.broadcast_id = p_broadcast AND r.lead_id = pg_temp.a483_lead(p_key)
$$;
CREATE FUNCTION pg_temp.a483_outcome(p_broadcast UUID, p_key TEXT) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT x.status || COALESCE(':' || x.reason_code, '') FROM pg_temp.a483_recipient(p_broadcast, p_key) AS x
$$;
CREATE FUNCTION pg_temp.a483_work(p_work UUID) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT state::TEXT FROM platform_private.durable_work_items WHERE id = p_work
$$;
CREATE FUNCTION pg_temp.a483_due() RETURNS VOID LANGUAGE SQL AS $$
  UPDATE platform_private.funnel_broadcast_settings SET next_send_at = statement_timestamp() - INTERVAL '1 second'
  WHERE organization_id = pg_temp.a483_org()
$$;
CREATE FUNCTION pg_temp.a483_age_sending(p_age INTERVAL) RETURNS VOID LANGUAGE SQL AS $$
  UPDATE platform_private.funnel_broadcast_recipients SET authorized_at = statement_timestamp() - p_age
  WHERE organization_id = pg_temp.a483_org() AND status = 'sending'
$$;
CREATE FUNCTION pg_temp.a483_expire_lease(p_work UUID, p_ago INTERVAL) RETURNS VOID LANGUAGE SQL AS $$
  UPDATE platform_private.durable_work_attempts SET lease_expires_at = statement_timestamp() - p_ago
  WHERE work_item_id = p_work AND finished_at IS NULL;
  UPDATE platform_private.durable_work_items SET leased_until = statement_timestamp() - p_ago WHERE id = p_work;
  UPDATE pgmq.q_platform_work_v1 SET vt = clock_timestamp() - INTERVAL '1 second'
  WHERE msg_id = (SELECT queue_message_id FROM platform_private.durable_work_items WHERE id = p_work);
$$;
CREATE FUNCTION pg_temp.a483_hour(p_hour INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE OR REPLACE FUNCTION platform_private.funnel_broadcast_local_hour() RETURNS INTEGER
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '''' AS %L', 'SELECT ' || p_hour);
END
$$;

-- 1. Only an active system admin of this organization manages; only the service runs the sender.
SELECT pg_temp.a483_state(3) AS a483_r1,
  pg_temp.a483_as(3, format('SELECT platform.funnel_broadcast_eligible_leads_v1(%L)', pg_temp.a483_org())) AS a483_r2,
  pg_temp.a483_create(pg_temp.a483_ids('L1'), 'x', pg_temp.a483_rq(), 3) AS a483_r3,
  pg_temp.a483_as(3, format('SELECT platform.funnel_broadcast_control_v1(%L, %L, ''stop'', %L)', pg_temp.a483_org(), pg_temp.a483_id(1), pg_temp.a483_rq())) AS a483_r4,
  pg_temp.a483_as(3, format('SELECT platform.funnel_broadcast_switch_v1(%L, TRUE, %L)', pg_temp.a483_org(), pg_temp.a483_rq())) AS a483_r5,
  pg_temp.a483_state(4) AS a483_r6,
  pg_temp.a483_call('anon', '{"role":"anon"}', format('SELECT platform.funnel_broadcast_state_v1(%L)', pg_temp.a483_org())) AS a483_r7,
  pg_temp.a483_as(1, format('SELECT platform.funnel_broadcast_tick_v1(%L, %L)', pg_temp.a483_org(), pg_temp.a483_rq())) AS a483_r8,
  pg_temp.a483_call('anon', '{"role":"anon"}', format('SELECT platform.funnel_broadcast_tick_v1(%L, %L)', pg_temp.a483_org(), pg_temp.a483_rq())) AS a483_r9,
  pg_temp.a483_svc(format('SELECT platform.funnel_broadcast_switch_v1(%L, TRUE, %L)', pg_temp.a483_org(), pg_temp.a483_rq())) AS a483_r10 \gset
SELECT pg_temp.a483_assert(bool_and(r ->> 'error' = '42501'), 'access: ' || jsonb_agg(r)::TEXT)
  FROM unnest(ARRAY[:'a483_r1', :'a483_r2', :'a483_r3', :'a483_r4', :'a483_r5', :'a483_r6', :'a483_r7', :'a483_r8', :'a483_r9', :'a483_r10']::JSONB[]) AS r;
SELECT pg_temp.a483_assert((SELECT count(*) = 0 FROM platform_private.funnel_broadcast_settings WHERE organization_id = pg_temp.a483_org()),
  'a refused call leaves nothing');

-- 2. Eligible: every WhatsApp lead that wrote and is not waiting for us, once; not Instagram, not the ambiguous chat, not a
-- lead without a chat. The waiting one is named apart.
SELECT pg_temp.a483_as(1, format('SELECT platform.funnel_broadcast_eligible_leads_v1(%L)', pg_temp.a483_org())) AS a483_el \gset
SELECT pg_temp.a483_assert((SELECT array_agg(v::UUID ORDER BY v::UUID) FROM jsonb_array_elements_text(:'a483_el'::JSONB -> 'lead_ids') v)
  = (SELECT array_agg(id ORDER BY id) FROM a483_leads WHERE key IN ('L1','L2','L3','L4','L5','L6','L7','L8','L9','L10'))
  AND :'a483_el'::JSONB -> 'waiting_lead_ids' = jsonb_build_array(pg_temp.a483_lead('W')),
  'eligible leads: ' || :'a483_el');

-- 3. Off by default; the switch, then the sender's heartbeat, gate the start.
SELECT pg_temp.a483_state() AS a483_s0 \gset
SELECT pg_temp.a483_assert(:'a483_s0'::JSONB = '{"enabled":false,"sender_online":false,"channel_ready":true,"daily_limit":50,
  "sent_today":0,"window_start_hour":9,"window_end_hour":20,"broadcast":null}'::JSONB, 'fresh state: ' || :'a483_s0');
SELECT pg_temp.a483_create(pg_temp.a483_ids('L1'), 'x', pg_temp.a483_rq()) AS a483_off \gset
SELECT pg_temp.a483_assert(:'a483_off'::JSONB = '{"error":"55000","message":"funnel_broadcast_disabled"}'::JSONB, 'switch off: ' || :'a483_off');
SELECT pg_temp.a483_switch(TRUE) AS a483_on \gset
SELECT pg_temp.a483_assert(:'a483_on'::JSONB = '{"enabled":true}'::JSONB, 'switch on: ' || :'a483_on');
SELECT pg_temp.a483_create(pg_temp.a483_ids('L1'), 'x', pg_temp.a483_rq()) AS a483_noworker \gset
SELECT pg_temp.a483_assert(:'a483_noworker'::JSONB ->> 'message' = 'funnel_broadcast_sender_offline', 'no sender yet: ' || :'a483_noworker');
SELECT pg_temp.a483_tick() AS a483_t0 \gset
SELECT pg_temp.a483_assert(:'a483_t0'::JSONB = '{"status":"idle","reason":"no_broadcast"}'::JSONB, 'first tick: ' || :'a483_t0');
UPDATE platform_private.funnel_broadcast_settings SET worker_seen_at = statement_timestamp() - INTERVAL '6 minutes'
  WHERE organization_id = pg_temp.a483_org();
SELECT pg_temp.a483_create(pg_temp.a483_ids('L1'), 'x', pg_temp.a483_rq()) AS a483_stale \gset
SELECT pg_temp.a483_assert(:'a483_stale'::JSONB ->> 'message' = 'funnel_broadcast_sender_offline', 'stale sender: ' || :'a483_stale');
SELECT pg_temp.a483_tick() AS a483_t0b \gset

-- 4. Strict input; a selection nobody in it can receive is not stored.
SELECT pg_temp.a483_create(ARRAY[]::UUID[], 'x', pg_temp.a483_rq()) AS a483_i1,
  pg_temp.a483_create(pg_temp.a483_ids('L1', 'L1'), 'x', pg_temp.a483_rq()) AS a483_i2,
  pg_temp.a483_create(ARRAY[pg_temp.a483_lead('L1'), NULL], 'x', pg_temp.a483_rq()) AS a483_i3,
  pg_temp.a483_create(pg_temp.a483_ids('L1'), E' \n ', pg_temp.a483_rq()) AS a483_i4,
  pg_temp.a483_create(pg_temp.a483_ids('L1'), E'a\tb', pg_temp.a483_rq()) AS a483_i5,
  pg_temp.a483_create(pg_temp.a483_ids('L1'), repeat('x', 3001), pg_temp.a483_rq()) AS a483_i6,
  pg_temp.a483_create((SELECT array_agg(gen_random_uuid()) FROM generate_series(1, 4001)), 'x', pg_temp.a483_rq()) AS a483_i7,
  pg_temp.a483_create(pg_temp.a483_ids('L1'), '📎 price.pdf', pg_temp.a483_rq()) AS a483_i8 \gset
SELECT pg_temp.a483_assert(bool_and(r = '{"error":"22023","message":"funnel_broadcast_invalid"}'::JSONB), 'invalid input: ' || jsonb_agg(r)::TEXT)
  FROM unnest(ARRAY[:'a483_i1', :'a483_i2', :'a483_i3', :'a483_i4', :'a483_i5', :'a483_i6', :'a483_i7', :'a483_i8']::JSONB[]) AS r;
SELECT pg_temp.a483_create(pg_temp.a483_ids('NOCHAT', 'IG', 'L12', 'W'), 'x', pg_temp.a483_rq()) AS a483_none \gset
SELECT pg_temp.a483_assert(:'a483_none'::JSONB ->> 'message' = 'funnel_broadcast_no_recipients'
  AND (SELECT count(*) = 0 FROM platform_private.funnel_broadcasts WHERE organization_id = pg_temp.a483_org())
  AND (SELECT count(*) = 0 FROM platform_private.funnel_broadcast_recipients WHERE organization_id = pg_temp.a483_org()),
  'nobody eligible, nothing stored: ' || :'a483_none');

-- 5. The start: eligible queued, others skipped; the same request answers the same; one broadcast at a time.
SELECT pg_temp.a483_assert(platform_private.funnel_broadcast_local_hour()
  = EXTRACT(HOUR FROM statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::INTEGER, 'the window hour is Bishkek time');
SELECT pg_temp.a483_hour(12);
SELECT pg_temp.a483_rq() AS a483_q1 \gset
SELECT pg_temp.a483_create(pg_temp.a483_ids('L1', 'L2', 'L3', 'NOCHAT', 'IG', 'L12', 'L4', 'L5'), E'  Здравствуйте!\r\nA483 выдуманная рассылка 1\n', :'a483_q1') AS a483_c1 \gset
SELECT (:'a483_c1'::JSONB ->> 'broadcast_id') AS a483_b1 \gset
SELECT pg_temp.a483_assert((:'a483_c1'::JSONB ->> 'queued')::INTEGER = 5 AND (:'a483_c1'::JSONB ->> 'skipped')::INTEGER = 3
  AND pg_temp.a483_outcome(:'a483_b1', 'L1') = 'queued' AND pg_temp.a483_outcome(:'a483_b1', 'NOCHAT') = 'skipped:no_chat'
  AND pg_temp.a483_outcome(:'a483_b1', 'IG') = 'skipped:no_chat' AND pg_temp.a483_outcome(:'a483_b1', 'L12') = 'skipped:no_chat'
  AND (SELECT body_text = (SELECT body FROM a483_text WHERE n = 1) FROM platform_private.funnel_broadcasts WHERE id = :'a483_b1'),
  'created: ' || :'a483_c1');
SELECT pg_temp.a483_create(pg_temp.a483_ids('L1', 'L2', 'L3', 'NOCHAT', 'IG', 'L12', 'L4', 'L5'), (SELECT body FROM a483_text WHERE n = 1), :'a483_q1') AS a483_again,
  pg_temp.a483_create(pg_temp.a483_ids('L1', 'L2'), (SELECT body FROM a483_text WHERE n = 1), :'a483_q1') AS a483_other,
  pg_temp.a483_create(pg_temp.a483_ids('L6'), 'x', pg_temp.a483_rq()) AS a483_busy \gset
SELECT pg_temp.a483_assert(:'a483_again'::JSONB = :'a483_c1'::JSONB AND :'a483_other'::JSONB ->> 'message' = 'funnel_broadcast_invalid'
  AND :'a483_busy'::JSONB ->> 'message' = 'funnel_broadcast_busy'
  AND (SELECT count(*) = 1 FROM platform_private.funnel_broadcasts WHERE organization_id = pg_temp.a483_org()),
  'idempotent and single: ' || :'a483_again' || :'a483_other' || :'a483_busy');
SELECT pg_temp.a483_state() AS a483_s1 \gset
SELECT pg_temp.a483_assert(:'a483_s1'::JSONB #>> '{broadcast,id}' = :'a483_b1' AND :'a483_s1'::JSONB #>> '{broadcast,status}' = 'running'
  AND :'a483_s1'::JSONB #> '{broadcast,hold_reason}' = 'null'::JSONB AND (:'a483_s1'::JSONB #>> '{broadcast,total}')::INTEGER = 8
  AND :'a483_s1'::JSONB #> '{broadcast,counts}' = '{"queued":5,"sending":0,"sent":0,"failed":0,"unknown":0,"skipped":3}'::JSONB
  AND jsonb_array_length(:'a483_s1'::JSONB #> '{broadcast,recipients}') = 8
  AND :'a483_s1'::JSONB #>> '{broadcast,recipients,0,lead_id}' = pg_temp.a483_lead('L1')::TEXT
  AND :'a483_s1'::JSONB ->> 'sender_online' = 'true' AND :'a483_s1'::JSONB #>> '{broadcast,created_at}' IS NOT NULL,
  'running state: ' || :'a483_s1');

-- 6. The window: nothing before 9 or from 20; 19:xx sends.
SELECT pg_temp.a483_hour(8);
SELECT pg_temp.a483_tick() AS a483_h8, pg_temp.a483_state() AS a483_h8s \gset
SELECT pg_temp.a483_hour(20);
SELECT pg_temp.a483_tick() AS a483_h20 \gset
SELECT pg_temp.a483_assert(:'a483_h8'::JSONB ->> 'reason' = 'outside_hours' AND :'a483_h20'::JSONB ->> 'reason' = 'outside_hours'
  AND :'a483_h8s'::JSONB #>> '{broadcast,hold_reason}' = 'outside_hours'
  AND (SELECT count(*) = 0 FROM platform.manual_send_authorizations WHERE organization_id = pg_temp.a483_org()),
  'outside the window: ' || :'a483_h8' || :'a483_h20');
SELECT pg_temp.a483_hour(19);

-- 7. One tick offers one message of the ordinary manual-send shape, to lead 1's newest chat, and sets the pause.
SELECT pg_temp.a483_tick() AS a483_t1 \gset
SELECT pg_temp.a483_assert(:'a483_t1'::JSONB ->> 'status' = 'send' AND :'a483_t1'::JSONB ->> 'broadcast_id' = :'a483_b1'
  AND :'a483_t1'::JSONB ->> 'recipient_id' = (pg_temp.a483_recipient(:'a483_b1', 'L1')).id::TEXT
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'a483_t1'::JSONB -> 'authorization') k)
    = (SELECT array_agg(k ORDER BY k) FROM unnest(ARRAY['organization_id','manual_send_authorization_id','communication_conversation_id',
      'source_message_id','ai_draft_id','final_text','final_text_sha256','authorized_by_membership_id','state',
      'requested_by_membership_id','work_item_id','work_state','queue_message_id','business_key_sha256','waha_readiness',
      'waha_readiness_evidence_kind','waha_readiness_fresh','waha_readiness_observed_at']) k)
  AND :'a483_t1'::JSONB #>> '{authorization,communication_conversation_id}' = pg_temp.a483_conv(11)::TEXT
  AND :'a483_t1'::JSONB #>> '{authorization,final_text}' = (SELECT body FROM a483_text WHERE n = 1)
  AND :'a483_t1'::JSONB #>> '{authorization,final_text_sha256}' = encode(sha256(convert_to((SELECT body FROM a483_text WHERE n = 1), 'UTF8')), 'hex')
  AND :'a483_t1'::JSONB #>> '{authorization,authorized_by_membership_id}' = pg_temp.a483_id(301)::TEXT
  AND :'a483_t1'::JSONB #>> '{authorization,requested_by_membership_id}' = pg_temp.a483_id(301)::TEXT
  AND :'a483_t1'::JSONB #>> '{authorization,state}' = 'manual_send_authorized'
  AND :'a483_t1'::JSONB #>> '{authorization,work_state}' = 'queued'
  AND :'a483_t1'::JSONB #> '{authorization,ai_draft_id}' = 'null'::JSONB
  AND :'a483_t1'::JSONB #> '{authorization,waha_readiness_fresh}' = 'true'::JSONB
  AND jsonb_typeof(:'a483_t1'::JSONB #> '{authorization,queue_message_id}') = 'number'
  AND :'a483_t1'::JSONB #>> '{authorization,waha_readiness_observed_at}' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$'
  AND :'a483_t1'::JSONB #>> '{authorization,business_key_sha256}' = encode(sha256(convert_to(array_to_json(ARRAY[
    'evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.a483_org()::TEXT, pg_temp.a483_conv(11)::TEXT,
    :'a483_t1'::JSONB #>> '{authorization,source_message_id}', 'staff-authored',
    platform_private.p3c_request_child_id((:'a483_t1'::JSONB ->> 'recipient_id')::UUID, 'funnel-broadcast-send')::TEXT])::TEXT, 'UTF8')), 'hex'),
  'the offered authorization: ' || :'a483_t1');
SELECT pg_temp.a483_assert(pg_temp.a483_outcome(:'a483_b1', 'L1') = 'sending'
  AND pg_temp.a483_work((:'a483_t1'::JSONB #>> '{authorization,work_item_id}')::UUID) = 'queued'
  AND (SELECT count(*) = 1 FROM platform.manual_send_authorizations WHERE organization_id = pg_temp.a483_org()
    AND reason = 'Funnel broadcast ' || :'a483_b1')
  AND (SELECT next_send_at - statement_timestamp() BETWEEN INTERVAL '55 seconds' AND INTERVAL '120 seconds'
    FROM platform_private.funnel_broadcast_settings WHERE organization_id = pg_temp.a483_org()),
  'one in flight and a pause of 60..119 s');
SELECT pg_temp.a483_tick() AS a483_t2 \gset
SELECT pg_temp.a483_assert(:'a483_t2'::JSONB = '{"status":"idle","reason":"in_flight"}'::JSONB, 'second tick waits: ' || :'a483_t2');

-- 8. End to end: the offered authorization is claimed and finished by the ordinary functions; then the pause holds.
SELECT pg_temp.a483_deliver(:'a483_t1', 'succeeded');
SELECT pg_temp.a483_tick() AS a483_t3 \gset
SELECT pg_temp.a483_assert(:'a483_t3'::JSONB = '{"status":"idle","reason":"pacing"}'::JSONB AND pg_temp.a483_outcome(:'a483_b1', 'L1') = 'sent'
  AND (pg_temp.a483_recipient(:'a483_b1', 'L1')).sent_at IS NOT NULL
  AND (SELECT count(*) = 1 FROM platform.communication_messages m WHERE m.conversation_id = pg_temp.a483_conv(11)
    AND m.direction = 'outbound' AND m.body_text = (SELECT body FROM a483_text WHERE n = 1)),
  'sent, then pacing: ' || :'a483_t3');
SELECT pg_temp.a483_client_writes(11, 'reply-1') AS a483_reply \gset
SELECT pg_temp.a483_state() AS a483_s2 \gset
SELECT pg_temp.a483_assert((:'a483_s2'::JSONB #>> '{broadcast,replied}')::INTEGER = 1 AND (:'a483_s2'::JSONB ->> 'sent_today')::INTEGER = 1
  AND :'a483_s2'::JSONB #>> '{broadcast,recipients,0,replied}' = 'true' AND :'a483_s2'::JSONB #>> '{broadcast,recipients,1,replied}' = 'false',
  'the reply is seen: ' || :'a483_s2');

-- 9. An offered but never claimed item is offered again after 60 s (same authorization), only inside the window; after
--    15 minutes it is given up and taken off the queue.
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t4 \gset
SELECT pg_temp.a483_tick() AS a483_t4b \gset
SELECT pg_temp.a483_assert(:'a483_t4'::JSONB ->> 'status' = 'send' AND :'a483_t4b'::JSONB ->> 'reason' = 'in_flight',
  'lead 2 offered once: ' || :'a483_t4' || :'a483_t4b');
SELECT pg_temp.a483_age_sending(INTERVAL '61 seconds');
SELECT pg_temp.a483_hour(8);
SELECT pg_temp.a483_tick() AS a483_t5 \gset
SELECT pg_temp.a483_hour(9);
SELECT pg_temp.a483_tick() AS a483_t6 \gset
SELECT pg_temp.a483_assert(:'a483_t5'::JSONB ->> 'reason' = 'in_flight' AND :'a483_t6'::JSONB ->> 'status' = 'send'
  AND :'a483_t6'::JSONB ->> 'recipient_id' = :'a483_t4'::JSONB ->> 'recipient_id'
  AND (:'a483_t6'::JSONB -> 'authorization') - 'waha_readiness_observed_at' = (:'a483_t4'::JSONB -> 'authorization') - 'waha_readiness_observed_at'
  AND (SELECT count(*) = 2 FROM platform.manual_send_authorizations WHERE organization_id = pg_temp.a483_org()),
  'offered again: ' || :'a483_t5' || :'a483_t6');
SELECT pg_temp.a483_age_sending(INTERVAL '16 minutes');
SELECT pg_temp.a483_tick() AS a483_t7 \gset
SELECT pg_temp.a483_claim((:'a483_t4'::JSONB #>> '{authorization,work_item_id}')::UUID) AS a483_late \gset
SELECT pg_temp.a483_assert(pg_temp.a483_outcome(:'a483_b1', 'L2') = 'failed:not_claimed' AND :'a483_t7'::JSONB ->> 'reason' = 'pacing'
  AND pg_temp.a483_work((:'a483_t4'::JSONB #>> '{authorization,work_item_id}')::UUID) = 'dead_lettered'
  AND :'a483_late'::JSONB ->> 'claimed' IS DISTINCT FROM 'true',
  'given up and off the queue: ' || :'a483_t7' || :'a483_late');

-- The staff chat does not list the retired send: the app's parser takes a row without an attempt only as `queued`, so a
-- `rejected` one would break the whole chat state.
CREATE FUNCTION pg_temp.a483_chat_attempts(n INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a483_as(1, format('SELECT s.attempts FROM platform.staff_whatsapp_chat_state(%L, %L) s', pg_temp.a483_org(), pg_temp.a483_conv(n)))
$$;
SELECT pg_temp.a483_assert(pg_temp.a483_chat_attempts(2) = '[]'::JSONB, 'retired send hidden from the chat: ' || pg_temp.a483_chat_attempts(2)::TEXT);

-- 10. Unknown and rejected outcomes are recorded and never retried; three failures in a row pause the broadcast.
SELECT pg_temp.a483_hour(12);
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t8 \gset
SELECT pg_temp.a483_deliver(:'a483_t8', 'unknown_result');
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t9 \gset
SELECT pg_temp.a483_assert(pg_temp.a483_outcome(:'a483_b1', 'L3') = 'unknown' AND :'a483_t9'::JSONB ->> 'status' = 'send'
  AND :'a483_t9'::JSONB ->> 'recipient_id' = (pg_temp.a483_recipient(:'a483_b1', 'L4')).id::TEXT,
  'unknown is not retried, the next one goes: ' || :'a483_t9');
SELECT pg_temp.a483_deliver(:'a483_t9', 'terminal_error');
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t10 \gset
SELECT pg_temp.a483_state() AS a483_s3 \gset
SELECT pg_temp.a483_assert(:'a483_t10'::JSONB ->> 'reason' = 'no_broadcast'
  AND pg_temp.a483_outcome(:'a483_b1', 'L4') = 'failed:provider_rejected' AND pg_temp.a483_outcome(:'a483_b1', 'L5') = 'queued'
  AND :'a483_s3'::JSONB #>> '{broadcast,status}' = 'paused' AND :'a483_s3'::JSONB #>> '{broadcast,hold_reason}' = 'failures'
  AND :'a483_s3'::JSONB #> '{broadcast,counts}' = '{"queued":1,"sending":0,"sent":1,"failed":2,"unknown":1,"skipped":3}'::JSONB,
  'three failures pause: ' || :'a483_t10' || :'a483_s3');
SELECT pg_temp.a483_control(:'a483_b1', 'pause') AS a483_p1, pg_temp.a483_control(:'a483_b1', 'resume') AS a483_p2 \gset
SELECT pg_temp.a483_assert(:'a483_p1'::JSONB = '{"status":"paused"}'::JSONB AND :'a483_p2'::JSONB = '{"status":"running"}'::JSONB,
  'resume: ' || :'a483_p1' || :'a483_p2');

-- 11. A claimed send whose lease ran out goes to recovery: the exact claim only records «unknown».
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t11 \gset
SELECT (:'a483_t11'::JSONB #>> '{authorization,work_item_id}') AS a483_w5 \gset
SELECT pg_temp.a483_claim(:'a483_w5') AS a483_c5 \gset
SELECT pg_temp.a483_tick() AS a483_t11b \gset
SELECT pg_temp.a483_expire_lease(:'a483_w5', INTERVAL '31 seconds');
SELECT pg_temp.a483_tick() AS a483_t12 \gset
SELECT pg_temp.a483_assert(:'a483_t11'::JSONB ->> 'status' = 'send' AND :'a483_c5'::JSONB ->> 'claimed' = 'true'
  AND :'a483_t11b'::JSONB ->> 'reason' = 'in_flight'
  AND :'a483_t12'::JSONB = jsonb_build_object('status', 'recover', 'recipient_id', (pg_temp.a483_recipient(:'a483_b1', 'L5')).id,
    'work_item_id', :'a483_w5'),
  'a fresh lease waits, an expired one recovers: ' || :'a483_t11b' || :'a483_t12');
SELECT pg_temp.a483_claim(:'a483_w5') AS a483_c5b \gset
SELECT pg_temp.a483_tick() AS a483_t13, pg_temp.a483_state() AS a483_s4 \gset
SELECT pg_temp.a483_assert(:'a483_c5b'::JSONB ->> 'lease_expired_without_result' = 'true'
  AND pg_temp.a483_outcome(:'a483_b1', 'L5') = 'unknown' AND :'a483_s4'::JSONB #>> '{broadcast,status}' = 'finished'
  AND :'a483_s4'::JSONB #> '{broadcast,hold_reason}' = 'null'::JSONB
  AND (:'a483_s4'::JSONB #>> '{broadcast,counts,unknown}')::INTEGER = 2,
  'recovered to unknown, finished: ' || :'a483_c5b' || :'a483_t13' || :'a483_s4');

-- 12. A chat someone already writes in and a text still on its way are skipped; pause, resume and stop.
SELECT pg_temp.a483_create(pg_temp.a483_ids('L6', 'L7', 'L8', 'L9', 'L10'), (SELECT body FROM a483_text WHERE n = 2), pg_temp.a483_rq()) AS a483_c2 \gset
SELECT (:'a483_c2'::JSONB ->> 'broadcast_id') AS a483_b2 \gset
SELECT pg_temp.a483_client_writes(6, 'writes-6') AS a483_w6 \gset
-- A staff reply with the same text to lead 8, not yet sent.
SELECT pg_temp.a483_as(1, format($q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL, %L, 'staff_chat_reply', %L, %L)$q$,
  pg_temp.a483_org(), pg_temp.a483_conv(8), m.id, (SELECT body FROM a483_text WHERE n = 2),
  encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.a483_org()::TEXT,
    pg_temp.a483_conv(8)::TEXT, m.id::TEXT, 'staff-authored', pg_temp.a483_id(7999)::TEXT])::TEXT, 'UTF8')), 'hex'),
  pg_temp.a483_id(7999))) AS a483_staff
  FROM platform.communication_messages m WHERE m.conversation_id = pg_temp.a483_conv(8) AND m.direction = 'inbound' \gset
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t14 \gset
SELECT pg_temp.a483_assert((:'a483_c2'::JSONB ->> 'queued')::INTEGER = 5 AND :'a483_staff'::JSONB ? 'work_item_id'
  AND pg_temp.a483_outcome(:'a483_b2', 'L6') = 'skipped:chat_active'
  AND :'a483_t14'::JSONB ->> 'recipient_id' = (pg_temp.a483_recipient(:'a483_b2', 'L7')).id::TEXT,
  'chat already active: ' || :'a483_t14' || :'a483_staff');
SELECT pg_temp.a483_deliver(:'a483_t14', 'succeeded');
SELECT pg_temp.a483_control(:'a483_b2', 'pause') AS a483_p3 \gset
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t15, pg_temp.a483_state() AS a483_s5 \gset
SELECT pg_temp.a483_assert(:'a483_p3'::JSONB = '{"status":"paused"}'::JSONB AND :'a483_t15'::JSONB ->> 'reason' = 'no_broadcast'
  AND pg_temp.a483_outcome(:'a483_b2', 'L7') = 'sent' AND pg_temp.a483_outcome(:'a483_b2', 'L8') = 'queued'
  AND :'a483_s5'::JSONB #>> '{broadcast,hold_reason}' = 'admin',
  'paused sends nothing, settles what was in flight: ' || :'a483_t15' || :'a483_s5');
SELECT pg_temp.a483_control(:'a483_b2', 'resume') AS a483_p4 \gset
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t16 \gset
SELECT pg_temp.a483_assert(pg_temp.a483_outcome(:'a483_b2', 'L8') = 'skipped:duplicate'
  AND :'a483_t16'::JSONB ->> 'recipient_id' = (pg_temp.a483_recipient(:'a483_b2', 'L9')).id::TEXT,
  'the same text on its way is skipped: ' || :'a483_t16');
SELECT pg_temp.a483_control(:'a483_b2', 'stop') AS a483_p5, pg_temp.a483_control(:'a483_b2', 'stop') AS a483_p6,
  pg_temp.a483_control(:'a483_b2', 'resume') AS a483_p7, pg_temp.a483_control(:'a483_b2', 'pause') AS a483_p8,
  pg_temp.a483_control(pg_temp.a483_id(77), 'stop') AS a483_p9 \gset
SELECT pg_temp.a483_assert(bool_and(r = '{"status":"stopped"}'::JSONB), 'stop is final: ' || jsonb_agg(r)::TEXT)
  FROM unnest(ARRAY[:'a483_p5', :'a483_p6', :'a483_p7', :'a483_p8']::JSONB[]) AS r;
SELECT pg_temp.a483_assert(:'a483_p9'::JSONB ->> 'message' = 'funnel_broadcast_invalid'
  AND pg_temp.a483_outcome(:'a483_b2', 'L10') = 'skipped:stopped' AND pg_temp.a483_outcome(:'a483_b2', 'L9') = 'sending',
  'stop skips the queued: ' || :'a483_p9');
SELECT pg_temp.a483_tick() AS a483_t17 \gset
SELECT pg_temp.a483_claim((:'a483_t16'::JSONB #>> '{authorization,work_item_id}')::UUID) AS a483_late2 \gset
SELECT pg_temp.a483_state() AS a483_s6 \gset
SELECT pg_temp.a483_assert(pg_temp.a483_outcome(:'a483_b2', 'L9') = 'skipped:stopped'
  AND pg_temp.a483_work((:'a483_t16'::JSONB #>> '{authorization,work_item_id}')::UUID) = 'dead_lettered'
  AND :'a483_late2'::JSONB ->> 'claimed' IS DISTINCT FROM 'true'
  AND :'a483_s6'::JSONB #>> '{broadcast,status}' = 'stopped' AND :'a483_s6'::JSONB #>> '{broadcast,hold_reason}' = 'admin'
  AND :'a483_s6'::JSONB #> '{broadcast,counts}' = '{"queued":0,"sending":0,"sent":1,"failed":0,"unknown":0,"skipped":4}'::JSONB,
  'the unclaimed one is never sent: ' || :'a483_t17' || :'a483_s6');

-- 13. The switch pauses; it stays paused until «resume».
SELECT pg_temp.a483_create(pg_temp.a483_ids('L4', 'L10', 'W'), (SELECT body FROM a483_text WHERE n = 3), pg_temp.a483_rq()) AS a483_c3 \gset
SELECT (:'a483_c3'::JSONB ->> 'broadcast_id') AS a483_b3 \gset
SELECT pg_temp.a483_assert(pg_temp.a483_outcome(:'a483_b3', 'W') = 'skipped:waiting' AND (:'a483_c3'::JSONB ->> 'queued')::INTEGER = 2,
  'a waiting client gets nothing: ' || :'a483_c3');
SELECT pg_temp.a483_switch(FALSE) AS a483_off2 \gset
-- At once, before any tick of the sender.
SELECT pg_temp.a483_assert((SELECT status = 'paused' AND hold_reason = 'switch_off' FROM platform_private.funnel_broadcasts
  WHERE id = :'a483_b3'), 'the switch pauses at once');
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t18, pg_temp.a483_state() AS a483_s7, pg_temp.a483_control(:'a483_b3', 'resume') AS a483_p10 \gset
SELECT pg_temp.a483_switch(TRUE) AS a483_on2 \gset
SELECT pg_temp.a483_tick() AS a483_t19 \gset
SELECT pg_temp.a483_assert(:'a483_off2'::JSONB = '{"enabled":false}'::JSONB AND :'a483_t18'::JSONB ->> 'reason' = 'disabled'
  AND :'a483_s7'::JSONB #>> '{broadcast,status}' = 'paused' AND :'a483_s7'::JSONB #>> '{broadcast,hold_reason}' = 'switch_off'
  AND :'a483_s7'::JSONB ->> 'enabled' = 'false' AND :'a483_p10'::JSONB ->> 'message' = 'funnel_broadcast_disabled'
  AND :'a483_t19'::JSONB ->> 'reason' = 'no_broadcast', 'switch off: ' || :'a483_t18' || :'a483_s7' || :'a483_p10');
SELECT pg_temp.a483_control(:'a483_b3', 'resume') AS a483_p11 \gset
-- The sender also pauses it if the switch is found off.
UPDATE platform_private.funnel_broadcast_settings SET enabled = FALSE WHERE organization_id = pg_temp.a483_org();
SELECT pg_temp.a483_tick() AS a483_t20 \gset
SELECT pg_temp.a483_assert(:'a483_t20'::JSONB ->> 'reason' = 'disabled'
  AND (SELECT status = 'paused' AND hold_reason = 'switch_off' FROM platform_private.funnel_broadcasts WHERE id = :'a483_b3'),
  'found off by the sender: ' || :'a483_t20');
SELECT pg_temp.a483_switch(TRUE) AS a483_on3, pg_temp.a483_control(:'a483_b3', 'resume') AS a483_p12 \gset

-- 14. A channel that cannot send holds the broadcast and keeps the pause as it was.
SELECT pg_temp.a483_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, FALSE, %L)', pg_temp.a483_org(), pg_temp.a483_rq())) AS a483_send_off \gset
SELECT pg_temp.a483_due();
SELECT next_send_at AS a483_next FROM platform_private.funnel_broadcast_settings WHERE organization_id = pg_temp.a483_org() \gset
SELECT pg_temp.a483_tick() AS a483_t21, pg_temp.a483_state() AS a483_s8 \gset
SELECT pg_temp.a483_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, TRUE, %L)', pg_temp.a483_org(), pg_temp.a483_rq())) AS a483_send_on2 \gset
UPDATE platform_private.wazzup_channels SET observed_at = statement_timestamp() - INTERVAL '11 minutes'
  WHERE organization_id = pg_temp.a483_org() AND channel_id = pg_temp.a483_wa();
SELECT pg_temp.a483_tick() AS a483_t22 \gset
SELECT pg_temp.a483_assert(:'a483_t21'::JSONB ->> 'reason' = 'channel_not_ready' AND :'a483_t22'::JSONB ->> 'reason' = 'channel_not_ready'
  AND :'a483_s8'::JSONB ->> 'channel_ready' = 'false' AND :'a483_s8'::JSONB #>> '{broadcast,hold_reason}' = 'channel_not_ready'
  AND (SELECT next_send_at = :'a483_next'::TIMESTAMPTZ FROM platform_private.funnel_broadcast_settings WHERE organization_id = pg_temp.a483_org())
  AND pg_temp.a483_outcome(:'a483_b3', 'L4') = 'queued', 'channel not ready: ' || :'a483_t21' || :'a483_t22' || :'a483_s8');
UPDATE platform_private.wazzup_channels SET observed_at = statement_timestamp()
  WHERE organization_id = pg_temp.a483_org() AND channel_id = pg_temp.a483_wa();

-- 15. At most 50 a Bishkek day, counted across broadcasts; yesterday's do not count.
INSERT INTO platform_private.funnel_broadcast_recipients (organization_id, broadcast_id, position, lead_id, status, authorized_at, settled_at)
  SELECT pg_temp.a483_org(), :'a483_b2', 100 + n, gen_random_uuid(), 'sent', statement_timestamp(), statement_timestamp()
  FROM generate_series(1, 50 - platform_private.funnel_broadcast_today_count(pg_temp.a483_org())) n;
SELECT pg_temp.a483_tick() AS a483_t23, pg_temp.a483_state() AS a483_s9 \gset
SELECT pg_temp.a483_assert(:'a483_t23'::JSONB ->> 'reason' = 'daily_limit' AND (:'a483_s9'::JSONB ->> 'sent_today')::INTEGER = 50
  AND :'a483_s9'::JSONB #>> '{broadcast,hold_reason}' = 'daily_limit', 'the day is full: ' || :'a483_t23' || :'a483_s9');
UPDATE platform_private.funnel_broadcast_recipients
  SET authorized_at = (date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek') - INTERVAL '1 second'
  WHERE broadcast_id = :'a483_b2' AND position > 100;
SELECT pg_temp.a483_tick() AS a483_t24 \gset
SELECT pg_temp.a483_assert(:'a483_t24'::JSONB ->> 'status' = 'send'
  AND :'a483_t24'::JSONB ->> 'recipient_id' = (pg_temp.a483_recipient(:'a483_b3', 'L4')).id::TEXT, 'a new day: ' || :'a483_t24');
DELETE FROM platform_private.funnel_broadcast_recipients WHERE broadcast_id = :'a483_b2' AND position > 100;
SELECT pg_temp.a483_deliver(:'a483_t24', 'succeeded');
-- A message the client sent before this broadcast, delivered late by the webhook: the client is waiting, so nothing goes.
SELECT pg_temp.a483_ingest(pg_temp.a483_msg('late-10', pg_temp.a483_digits(10),
  (SELECT t0 FROM a483_clock) + INTERVAL '200 seconds')) AS a483_late10 \gset
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t25 \gset
SELECT pg_temp.a483_assert(pg_temp.a483_outcome(:'a483_b3', 'L4') = 'sent' AND pg_temp.a483_outcome(:'a483_b3', 'L10') = 'skipped:waiting'
  AND (SELECT status = 'finished' FROM platform_private.funnel_broadcasts WHERE id = :'a483_b3'), 'finished: ' || :'a483_t25');

-- 16. A creator who is no longer a system admin stops the broadcast; nothing more goes in their name.
SELECT pg_temp.a483_create(pg_temp.a483_ids('L2', 'L5'), (SELECT body FROM a483_text WHERE n = 4), pg_temp.a483_rq(), 2) AS a483_c4 \gset
SELECT (:'a483_c4'::JSONB ->> 'broadcast_id') AS a483_b4 \gset
UPDATE platform.organization_memberships SET is_system_admin = FALSE WHERE id = pg_temp.a483_id(302);
SELECT count(*) AS a483_authz FROM platform.manual_send_authorizations WHERE organization_id = pg_temp.a483_org() \gset
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t27, pg_temp.a483_state() AS a483_s10, pg_temp.a483_state(2) AS a483_demoted \gset
SELECT pg_temp.a483_assert(:'a483_t27'::JSONB ->> 'reason' = 'creator_not_admin'
  AND :'a483_s10'::JSONB #>> '{broadcast,status}' = 'stopped' AND :'a483_s10'::JSONB #>> '{broadcast,hold_reason}' = 'creator_not_admin'
  AND pg_temp.a483_outcome(:'a483_b4', 'L2') = 'skipped:creator_not_admin' AND pg_temp.a483_outcome(:'a483_b4', 'L5') = 'skipped:creator_not_admin'
  AND (SELECT count(*) FROM platform.manual_send_authorizations WHERE organization_id = pg_temp.a483_org()) = :a483_authz
  AND :'a483_demoted'::JSONB ->> 'error' = '42501', 'demoted creator: ' || :'a483_t27' || :'a483_s10');

-- 17. A client who writes before a re-offer is left alone; a claimed send that nothing closes does not block for ever.
SELECT pg_temp.a483_create(pg_temp.a483_ids('L3', 'L9'), (SELECT body FROM a483_text WHERE n = 5), pg_temp.a483_rq()) AS a483_c5c \gset
SELECT (:'a483_c5c'::JSONB ->> 'broadcast_id') AS a483_b5 \gset
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t28 \gset
SELECT pg_temp.a483_client_writes(3, 'writes-3') AS a483_w3 \gset
SELECT pg_temp.a483_age_sending(INTERVAL '61 seconds');
SELECT pg_temp.a483_tick() AS a483_t29 \gset
SELECT pg_temp.a483_assert(:'a483_t28'::JSONB ->> 'recipient_id' = (pg_temp.a483_recipient(:'a483_b5', 'L3')).id::TEXT
  AND pg_temp.a483_outcome(:'a483_b5', 'L3') = 'skipped:chat_active'
  AND pg_temp.a483_work((:'a483_t28'::JSONB #>> '{authorization,work_item_id}')::UUID) = 'dead_lettered'
  AND :'a483_t29'::JSONB ->> 'reason' = 'pacing', 'no re-offer into an active chat: ' || :'a483_t28' || :'a483_t29');
SELECT pg_temp.a483_due();
SELECT pg_temp.a483_tick() AS a483_t30 \gset
SELECT pg_temp.a483_claim((:'a483_t30'::JSONB #>> '{authorization,work_item_id}')::UUID) AS a483_c9 \gset
SELECT pg_temp.a483_expire_lease((:'a483_t30'::JSONB #>> '{authorization,work_item_id}')::UUID, INTERVAL '16 minutes');
SELECT pg_temp.a483_tick() AS a483_t31 \gset
SELECT pg_temp.a483_assert(:'a483_c9'::JSONB ->> 'claimed' = 'true' AND pg_temp.a483_outcome(:'a483_b5', 'L9') = 'unknown:lease_expired'
  AND pg_temp.a483_work((:'a483_t30'::JSONB #>> '{authorization,work_item_id}')::UUID) = 'unknown_manual_review'
  AND (SELECT status = 'finished' FROM platform_private.funnel_broadcasts WHERE id = :'a483_b5'),
  'an abandoned claim ends as unknown: ' || :'a483_t31');

-- Sends with an attempt stay in the chat (unknown, rejected); retired ones (stop, chat already active) never break its shape.
SELECT pg_temp.a483_assert(pg_temp.a483_chat_attempts(3) @> '[{"status":"unknown"}]'::JSONB
  AND pg_temp.a483_chat_attempts(4) @> '[{"status":"rejected"}]'::JSONB
  AND NOT EXISTS (SELECT 1 FROM generate_series(1, 11) n, jsonb_array_elements(pg_temp.a483_chat_attempts(n)) e
    WHERE (e ->> 'status' = 'queued') IS DISTINCT FROM (e -> 'attempt_id' = 'null'::JSONB))
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.a483_chat_attempts(3) || pg_temp.a483_chat_attempts(9)) e
    WHERE e ->> 'status' = 'rejected' AND e ->> 'attempt_id' IS NULL),
  'chat states: ' || pg_temp.a483_chat_attempts(3)::TEXT || pg_temp.a483_chat_attempts(9)::TEXT);

-- 18. Commands are journaled under the admin who gave them.
SELECT pg_temp.a483_assert(count(*) FILTER (WHERE action = 'funnel.broadcast.create') = 5
  AND count(*) FILTER (WHERE action IN ('funnel.broadcast.pause', 'funnel.broadcast.resume', 'funnel.broadcast.stop')) = 6
  AND count(*) FILTER (WHERE action = 'funnel.broadcast.switch') = 4
  AND bool_and(actor_kind = 'user' AND actor_profile_id IS NOT NULL), 'journal')
  FROM platform.audit_events WHERE organization_id = pg_temp.a483_org() AND resource_type = 'funnel_broadcast';

SELECT 'A483_FUNNEL_BROADCAST_SUITE_PASSED' AS a483_suite_marker;
ROLLBACK;
