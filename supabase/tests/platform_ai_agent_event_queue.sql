\set ON_ERROR_STOP on
-- Boundary suite for the migration *_platform_ai_agent_event_queue.sql («ИИ-агенты»: запуск по событию видит только свой
-- чат, пропущенные события ждут в очереди). Runs on the real chain right after it inside one transaction that is rolled
-- back, with its own synthetic organization and member; WhatsApp conversations come through the real WAHA projection
-- chain. No provider, no Claude / Anthropic call, no real person, no production action.
--
-- Proves:
--  1. posture: the queue table is closed to every role, its three functions are service_role only;
--  2. one open event run per agent: a second website or WhatsApp event of the same agent is refused (run_in_progress), a
--     staff command and another agent are not;
--  3. the scope of an event run: its chat, lead, case and client, the references and nothing else (other chats, lists,
--     search and organisation-wide reads are refused); a run without a recorded event reads nothing about clients; with no
--     event run open nothing is restricted;
--  4. the queue: one event per free agent, oldest first; a busy agent is reported; an event already covered by a later run,
--     a chat that needs no answer, a disabled agent, an old row and the general switch are handled; a start still being
--     made covers nothing, and a website request lost before its run recorded it is retried under a new key;
--  5. the sweep queues unanswered chats of the last two hours once.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo AIQ_AI_AGENT_EVENT_QUEUE_SUITE_START

CREATE FUNCTION pg_temp.aiq_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.aiq_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'AIQ: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.aiq_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE aiq_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON aiq_claims TO authenticated;
CREATE FUNCTION pg_temp.aiq_staff(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aiq_call('authenticated', (SELECT claims FROM aiq_claims WHERE actor = 1), p_sql)
$$;
CREATE FUNCTION pg_temp.aiq_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aiq_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.aiq_rt(p_fn TEXT, p_args TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aiq_svc(format('SELECT platform.%s(%L, %s)', p_fn, pg_temp.aiq_id(1), p_args))
$$;
CREATE FUNCTION pg_temp.aiq_follow(p_run UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aiq_rt('ai_agent_runtime_run_follow_up_v1', format('%L', p_run))
$$;
-- Reservation of an event or command run of one agent.
CREATE FUNCTION pg_temp.aiq_reserve(p_key TEXT, p_kind TEXT, p_dedupe TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aiq_rt('ai_agent_runtime_run_reserve_v1',
    format('%L, %L, %L, NULL, NULL, NULL, NULL, NULL', p_key, p_kind, p_dedupe))
$$;
CREATE FUNCTION pg_temp.aiq_trigger(p_run UUID, p_ref UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aiq_rt('ai_agent_runtime_run_trigger_v1', format('%L, %L', p_run, p_ref))
$$;
CREATE FUNCTION pg_temp.aiq_scope(p_tool TEXT, p_args TEXT, p_key TEXT DEFAULT 'sales') RETURNS TEXT LANGUAGE SQL AS $$
  SELECT CASE WHEN r ->> 'error' IS NOT NULL THEN 'error:' || (r ->> 'error')
    WHEN (r ->> 'allowed')::BOOLEAN THEN CASE WHEN (r ->> 'scoped')::BOOLEAN THEN 'allowed' ELSE 'unscoped' END
    ELSE 'denied:' || (r ->> 'reason') END
  FROM (SELECT pg_temp.aiq_rt('ai_agent_mcp_scope_check_v1', format('%L, %L, %L::jsonb', p_key, p_tool, p_args)) AS r) AS x
$$;
CREATE FUNCTION pg_temp.aiq_defer(p_ref UUID, p_key TEXT DEFAULT 'sales') RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aiq_rt('ai_agent_runtime_event_defer_v1', format('%L, %L, %L', p_key, 'whatsapp_inbound', p_ref))
$$;
CREATE FUNCTION pg_temp.aiq_claim() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.aiq_svc(format('SELECT platform.ai_agent_runtime_event_claim_v1(%L)', pg_temp.aiq_id(1)))
$$;
-- The refs of a claim answer, in order, as text (empty when nothing).
CREATE FUNCTION pg_temp.aiq_refs(p_claim JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT COALESCE(string_agg((item ->> 'agentKey') || ':' || (item ->> 'ref'), ',' ORDER BY item ->> 'agentKey'), '')
  FROM jsonb_array_elements(p_claim -> 'items') AS item
$$;
CREATE FUNCTION pg_temp.aiq_finish(p_key TEXT) RETURNS VOID LANGUAGE SQL AS $$
  UPDATE platform_private.ai_agent_runs SET status = 'completed', ended_at = clock_timestamp()
  WHERE organization_id = pg_temp.aiq_id(1) AND agent_key = p_key AND status IN ('starting', 'running')
$$;
CREATE FUNCTION pg_temp.aiq_queued() RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(agent_key || ':' || ref::TEXT, ',' ORDER BY agent_key, queued_at), '')
  FROM platform_private.ai_agent_event_queue WHERE organization_id = pg_temp.aiq_id(1)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.aiq_id(INTEGER) TO authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.aiq_assert(
  (SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_class c WHERE c.oid = 'platform_private.ai_agent_event_queue'::REGCLASS)
  AND NOT has_table_privilege('service_role', 'platform_private.ai_agent_event_queue', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform_private.ai_agent_event_queue', 'SELECT'),
  'the queue table is closed to every application role');
SELECT pg_temp.aiq_assert(
  (SELECT bool_and(has_function_privilege('service_role', f, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', f, 'EXECUTE') AND NOT has_function_privilege('anon', f, 'EXECUTE'))
   FROM unnest(ARRAY['platform.ai_agent_runtime_event_defer_v1(uuid,text,text,uuid)',
     'platform.ai_agent_runtime_event_claim_v1(uuid)', 'platform.ai_agent_runtime_event_sweep_v1(uuid)',
     'platform.ai_agent_runtime_run_follow_up_v1(uuid,uuid)',
     'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)']) AS f),
  'the queue and the scope functions are service_role only');
SELECT pg_temp.aiq_assert(
  NOT has_function_privilege('service_role', 'platform_private.ai_agent_event_chat_waiting(uuid,uuid,text)', 'EXECUTE'),
  'the chat predicate is internal');

-- ---------------------------------------------------------------------------
-- Fixture: one organization, one system admin (the intake owner), two WhatsApp chats through the real projection chain,
-- the agents sales and curator-cn switched on for incoming WhatsApp.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.aiq_id(1), 'AIQ Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.aiq_id(101), 'aiq-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.aiq_id(201), pg_temp.aiq_id(101), 'AIQ Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  VALUES (pg_temp.aiq_id(301), pg_temp.aiq_id(1), pg_temp.aiq_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00');
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.aiq_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.aiq_id(401), pg_temp.aiq_id(1), 'organization', pg_temp.aiq_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.aiq_id(1), pg_temp.aiq_id(301), pg_temp.aiq_id(401), 1, 1, TRUE, 'system', 'AIQ synthetic scope', pg_temp.aiq_id(601));
INSERT INTO aiq_claims(actor, claims)
  SELECT 1, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.aiq_id(101),
    'claims', jsonb_build_object('sub', pg_temp.aiq_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT;

CREATE TEMP TABLE aiq_clock AS SELECT date_trunc('second', clock_timestamp()) AS t0;
GRANT SELECT ON aiq_clock TO authenticated, service_role;
CREATE FUNCTION pg_temp.aiq_ago(p_seconds INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL STABLE AS $$
  SELECT t0 - p_seconds * INTERVAL '1 second' FROM aiq_clock
$$;
CREATE SEQUENCE pg_temp.aiq_seq;
CREATE FUNCTION pg_temp.aiq_project(p_payload JSONB, p_at TIMESTAMPTZ) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  org CONSTANT UUID := pg_temp.aiq_id(1);
  n CONSTANT INTEGER := nextval('pg_temp.aiq_seq')::INTEGER;
  event_id CONSTANT UUID := pg_temp.aiq_id(20000 + n);
  enq JSONB; claim JSONB; proj JSONB; fin JSONB; work UUID; attempt UUID;
BEGIN
  INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref,
    provider_conversation_ref, provider_event_variant_ref, provider_request_id, waha_session_name, payload_id,
    event_type, provider_occurred_at, verification_status, raw_payload, verification_headers,
    verification_evidence_ref, payload_sha256, request_id)
  VALUES (event_id, org, 'waha', 'waha:crm_primary', NULL, NULL, 'aiq-' || n, 'crm_primary',
    p_payload ->> 'id', 'message.any', p_at,
    'verified', jsonb_build_object('event', 'message.any', 'session', 'crm_primary', 'payload', p_payload),
    '{"hmac_verified":true}', 'synthetic:aiq:' || n, lpad(to_hex(5220000 + n), 64, '0'), pg_temp.aiq_id(25000 + n));
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  enq := platform.enqueue_verified_webhook_work(org, event_id,
    encode(sha256(convert_to('aiq-message.any-' || (p_payload ->> 'id'), 'UTF8')), 'hex'), 8,
    pg_temp.aiq_id(30000 + n * 10 + 1));
  work := (enq ->> 'work_item_id')::UUID;
  claim := platform.claim_waha_webhook_work_item(org, work, 60, 'aiq', pg_temp.aiq_id(30000 + n * 10 + 2));
  attempt := (claim ->> 'attempt_id')::UUID;
  proj := platform.project_claimed_waha_event(org, work, attempt, pg_temp.aiq_id(301), pg_temp.aiq_id(30000 + n * 10 + 3));
  fin := platform.finish_waha_webhook_work(org, work, attempt, (proj ->> 'disposition')::platform.durable_work_finish_outcome,
    proj ->> 'error_code', proj ->> 'evidence_ref', NULL, pg_temp.aiq_id(30000 + n * 10 + 4));
  IF proj ->> 'disposition' IS DISTINCT FROM 'succeeded' THEN
    RAISE EXCEPTION 'AIQ: projection failed: %', proj;
  END IF;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN proj;
END
$$;
-- A client message (p_seconds ago) of chat number p_chat; returns the conversation id.
CREATE FUNCTION pg_temp.aiq_inbound(p_chat INTEGER, p_seconds INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE chat TEXT := '7996522' || lpad(p_chat::TEXT, 4, '0') || '@c.us'; at TIMESTAMPTZ := pg_temp.aiq_ago(p_seconds);
BEGIN
  PERFORM pg_temp.aiq_project(jsonb_build_object('id', 'false_' || chat || '_AIQ' || lpad(nextval('pg_temp.aiq_seq')::TEXT, 15, '0'),
    'timestamp', extract(epoch FROM at)::BIGINT, 'from', chat, 'fromMe', false, 'source', 'app',
    'body', 'Сообщение клиента ' || p_chat), at);
  RETURN (SELECT binding.conversation_id FROM platform_private.waha_direct_chat_bindings binding
    WHERE binding.organization_id = pg_temp.aiq_id(1) AND binding.normalized_chat_id = chat);
END
$$;

SELECT pg_temp.aiq_inbound(1, 900) AS aiq_chat_a, pg_temp.aiq_inbound(2, 800) AS aiq_chat_b \gset
SELECT pg_temp.aiq_assert(:'aiq_chat_a' IS NOT NULL AND :'aiq_chat_b' IS NOT NULL AND :'aiq_chat_a' <> :'aiq_chat_b',
  'fixture: two chats');
SELECT cv.canonical_lead_id AS aiq_lead_a, cv.canonical_client_id AS aiq_client_a FROM platform.communication_conversations cv
  WHERE cv.id = :'aiq_chat_a'::UUID \gset
SELECT cv.canonical_lead_id AS aiq_lead_b FROM platform.communication_conversations cv WHERE cv.id = :'aiq_chat_b'::UUID \gset
SELECT pg_temp.aiq_assert(:'aiq_lead_a' <> '' AND :'aiq_lead_b' <> '' AND :'aiq_lead_a' <> :'aiq_lead_b', 'fixture: each chat has its lead');

SELECT pg_temp.aiq_staff(format('SELECT platform.ai_agents_list_v1(%L)', pg_temp.aiq_id(1))) AS aiq_list \gset
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agents SET enabled = TRUE, trigger_whatsapp_inbound = TRUE, trigger_website_lead = TRUE
  WHERE organization_id = pg_temp.aiq_id(1) AND key IN ('sales', 'curator-cn');
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 2. One open event run per agent.
-- ---------------------------------------------------------------------------
SELECT pg_temp.aiq_assert(pg_temp.aiq_scope('list_leads', '{}') = 'unscoped', 'no event run: nothing is restricted');
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_a' || ':1') AS aiq_first \gset
SELECT pg_temp.aiq_assert(((:'aiq_first')::JSONB ->> 'reserved')::BOOLEAN, 'the first event run is reserved');
SELECT (:'aiq_first')::JSONB ->> 'runId' AS aiq_run_a \gset
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_b' || ':1') ->> 'reason' = 'run_in_progress'
  AND pg_temp.aiq_reserve('sales', 'website_lead', 'wl:' || pg_temp.aiq_id(900)) ->> 'reason' = 'run_in_progress',
  'a second event run of the agent waits, whatever the event kind');
SELECT pg_temp.aiq_assert(
  (pg_temp.aiq_reserve('curator-cn', 'whatsapp_inbound', 'wa:' || :'aiq_chat_b' || ':1') ->> 'reserved')::BOOLEAN
  AND (pg_temp.aiq_reserve('sales', 'command', NULL) ->> 'reserved')::BOOLEAN,
  'another agent and a staff command are not blocked');
SELECT pg_temp.aiq_finish('curator-cn');
SELECT pg_temp.aiq_assert(pg_temp.aiq_trigger(:'aiq_run_a', :'aiq_chat_a') ->> 'leadId' = :'aiq_lead_a', 'the run is bound to chat A');

-- ---------------------------------------------------------------------------
-- 3. Scope of an event run.
-- ---------------------------------------------------------------------------
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_a')) = 'allowed'
  AND pg_temp.aiq_scope('get_lead_dossier', format('{"lead_id":"%s"}', :'aiq_lead_a')) = 'allowed'
  AND pg_temp.aiq_scope('get_client_card', format('{"client_id":"%s"}', :'aiq_client_a')) = 'allowed'
  AND pg_temp.aiq_scope('send_message', format('{"channel":"whatsapp","conversation_id":"%s","text":"x"}', :'aiq_chat_a')) = 'allowed'
  AND pg_temp.aiq_scope('add_note', format('{"lead_id":"%s","text":"x"}', :'aiq_lead_a')) = 'allowed'
  AND pg_temp.aiq_scope('list_tasks', format('{"lead_id":"%s"}', :'aiq_lead_a')) = 'allowed'
  AND pg_temp.aiq_scope('recent_calls', format('{"lead_id":"%s"}', :'aiq_lead_a')) = 'allowed'
  AND pg_temp.aiq_scope('create_task', '{"title":"x"}') = 'allowed',
  'the run works with its own chat, lead and client');
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_b')) = 'denied:conversation'
  AND pg_temp.aiq_scope('send_message', format('{"channel":"whatsapp","conversation_id":"%s","text":"x"}', :'aiq_chat_b')) = 'denied:conversation'
  AND pg_temp.aiq_scope('get_lead_dossier', format('{"lead_id":"%s"}', :'aiq_lead_b')) = 'denied:lead'
  AND pg_temp.aiq_scope('add_note', format('{"lead_id":"%s","text":"x"}', :'aiq_lead_b')) = 'denied:lead'
  AND pg_temp.aiq_scope('get_case_dossier', format('{"case_id":"%s"}', pg_temp.aiq_id(901))) = 'denied:case'
  AND pg_temp.aiq_scope('get_conversation', '{"conversation_id":"not-a-uuid"}') = 'denied:arguments'
  AND pg_temp.aiq_scope('recent_calls', format('{"case_id":"%s"}', pg_temp.aiq_id(901))) = 'denied:listing',
  'another chat, lead or case is refused');
-- A case of lead A: the case tools of the run work for it and for no other case.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, source_key, student_display_name, current_scope_id,
    current_scope_version, canonical_lead_id, canonical_client_id, responsible_sales_membership_id)
  VALUES (pg_temp.aiq_id(902), pg_temp.aiq_id(1), 'aiq:case:902', 'AIQ Fictional student', pg_temp.aiq_id(401), 1,
    :'aiq_lead_a', :'aiq_client_a', pg_temp.aiq_id(301));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.aiq_assert(
  (SELECT bool_and(pg_temp.aiq_scope(tool, format('{"case_id":"%s"}', pg_temp.aiq_id(902))) = 'allowed')
   FROM unnest(ARRAY['get_case_anketa', 'payments_summary', 'propose_document_deadlines', 'propose_university',
     'propose_stage']) AS tool),
  'the case tools work for the case of the own lead');
SELECT pg_temp.aiq_assert(
  (SELECT bool_and(pg_temp.aiq_scope(tool, format('{"case_id":"%s"}', pg_temp.aiq_id(901))) = 'denied:case')
   FROM unnest(ARRAY['get_case_anketa', 'payments_summary', 'propose_document_deadlines', 'propose_university',
     'propose_stage']) AS tool)
  AND pg_temp.aiq_scope('propose_document_review', format('{"slot_id":"%s"}', pg_temp.aiq_id(903))) = 'denied:document'
  AND pg_temp.aiq_scope('payments_summary', '{}') = 'denied:listing',
  'another case, its document or all payments are refused');
-- Reports are refused as 'report' once their migrations are there; either way the run does not get them.
SELECT pg_temp.aiq_assert(
  (SELECT bool_and(pg_temp.aiq_scope(tool, '{}') IN ('denied:listing', 'denied:report')) FROM unnest(ARRAY['list_leads',
    'list_conversations', 'list_student_cases', 'payments_summary', 'post_digest', 'search_clients', 'list_tasks',
    'recent_calls', 'funnel_stats', 'sales_report', 'marketing_report', 'b2b_report', 'admissions_report',
    'expenses_report', 'list_partners', 'some_future_tool']) AS tool),
  'lists, search, reports and unknown tools are closed to an event run');
SELECT pg_temp.aiq_assert(
  (SELECT bool_and(pg_temp.aiq_scope(tool, '{}') = 'allowed') FROM unnest(ARRAY['get_my_settings', 'search_knowledge',
    'search_catalog', 'get_company_facts', 'list_staff', 'notify_staff']) AS tool),
  'references without client data stay open');
SELECT pg_temp.aiq_assert(pg_temp.aiq_scope('list_leads', '{}', 'curator-cn') = 'unscoped', 'another agent is not restricted');

-- A run with no recorded event reads nothing about clients.
SELECT pg_temp.aiq_finish('sales');
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_a' || ':2') ->> 'runId' AS aiq_unbound \gset
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_a')) = 'denied:sweep'
  AND pg_temp.aiq_scope('get_lead_dossier', format('{"lead_id":"%s"}', :'aiq_lead_a')) = 'denied:sweep'
  AND pg_temp.aiq_scope('create_task', format('{"title":"x","lead_id":"%s"}', :'aiq_lead_a')) = 'denied:sweep'
  AND pg_temp.aiq_scope('list_conversations', '{}') = 'denied:listing'
  AND pg_temp.aiq_scope('create_task', '{"title":"x"}') = 'allowed'
  AND pg_temp.aiq_scope('search_knowledge', '{"query":"x"}') = 'allowed',
  'a run without its event can only set a task with no target and read references');
SELECT pg_temp.aiq_finish('sales');

-- A website request: its lead and that lead's chat.
INSERT INTO platform_private.website_lead_receipts (request_id, organization_id, lead_id, payload)
  VALUES (pg_temp.aiq_id(900), pg_temp.aiq_id(1), :'aiq_lead_b', '{}'::JSONB);
SELECT pg_temp.aiq_reserve('sales', 'website_lead', 'wl:' || pg_temp.aiq_id(900)) ->> 'runId' AS aiq_web \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_trigger(:'aiq_web', pg_temp.aiq_id(900)) ->> 'leadId' = :'aiq_lead_b', 'bound to the request');
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_scope('get_lead_dossier', format('{"lead_id":"%s"}', :'aiq_lead_b')) = 'allowed'
  AND pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_b')) = 'allowed'
  AND pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_a')) = 'denied:conversation'
  AND pg_temp.aiq_scope('get_lead_dossier', format('{"lead_id":"%s"}', :'aiq_lead_a')) = 'denied:lead',
  'a website run sees the lead of the request and its chat only');
SELECT pg_temp.aiq_finish('sales');

-- A run that failed with an unknown fate still counts: its session may be working without a record.
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_a' || ':5') ->> 'runId' AS aiq_lost \gset
SELECT pg_temp.aiq_trigger(:'aiq_lost', :'aiq_chat_a') IS NOT NULL;
UPDATE platform_private.ai_agent_runs SET status = 'failed', error_code = 'create_unconfirmed', ended_at = clock_timestamp()
  WHERE id = :'aiq_lost'::UUID;
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_b' || ':5') ->> 'reason' = 'run_in_progress'
  AND pg_temp.aiq_scope('list_leads', '{}') = 'denied:listing'
  AND pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_b')) = 'denied:conversation',
  'an unconfirmed run keeps the boundary and the turn');
UPDATE platform_private.ai_agent_runs SET error_code = 'start_lost' WHERE id = :'aiq_lost'::UUID;
SELECT pg_temp.aiq_assert(pg_temp.aiq_scope('list_leads', '{}') = 'denied:listing', 'a lost start may still be working');
UPDATE platform_private.ai_agent_runs SET error_code = 'anthropic_error' WHERE id = :'aiq_lost'::UUID;
SELECT pg_temp.aiq_assert(pg_temp.aiq_scope('list_leads', '{}') = 'unscoped', 'a refused run holds nothing');

-- ---------------------------------------------------------------------------
-- 4. The queue.
-- ---------------------------------------------------------------------------
SELECT pg_temp.aiq_defer(:'aiq_chat_b'), pg_temp.aiq_defer(:'aiq_chat_a');
SELECT pg_temp.aiq_defer(:'aiq_chat_b');
SELECT pg_temp.aiq_assert(pg_temp.aiq_queued() = 'sales:' || :'aiq_chat_b' || ',sales:' || :'aiq_chat_a',
  'one row per chat, the first wait keeps its place');
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_svc(format('SELECT platform.ai_agent_runtime_event_defer_v1(%L, ''sales'', ''schedule'', %L)',
    pg_temp.aiq_id(1), :'aiq_chat_a')) ->> 'error' = '22023'
  AND pg_temp.aiq_staff(format('SELECT platform.ai_agent_runtime_event_defer_v1(%L, ''sales'', ''whatsapp_inbound'', %L)',
    pg_temp.aiq_id(1), :'aiq_chat_a')) ->> 'error' = '42501',
  'only event kinds, only the service');

-- Busy: nothing is handed out, the agent is reported.
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || pg_temp.aiq_id(990) || ':1') ->> 'runId' AS aiq_busy \gset
SELECT pg_temp.aiq_claim() AS aiq_c0 \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c0')::JSONB) = '' AND (:'aiq_c0')::JSONB -> 'busy' = '["sales"]'::JSONB,
  'an agent with an open event run is reported busy');
SELECT pg_temp.aiq_finish('sales');
-- Free: one event, the one that waited longest.
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs(pg_temp.aiq_claim()) = 'sales:' || :'aiq_chat_b', 'the oldest wait is first');
-- Not started: it stays, but the other one goes first next time.
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs(pg_temp.aiq_claim()) = 'sales:' || :'aiq_chat_a', 'a row that did not start yields');
-- Bound, the session still being made: nothing is handed out and the row stays, because the start may yet fail.
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_a' || ':3') ->> 'runId' AS aiq_run_c \gset
SELECT pg_temp.aiq_trigger(:'aiq_run_c', :'aiq_chat_a') IS NOT NULL;
SELECT pg_temp.aiq_claim() AS aiq_c1a \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c1a')::JSONB) = '' AND position(:'aiq_chat_a' IN pg_temp.aiq_queued()) > 0,
  'a start in progress does not cover the event yet');
-- The session is recorded: covered, removed at the next claim.
UPDATE platform_private.ai_agent_runs SET status = 'running', claude_session_id = 'sesn_aiq_c' WHERE id = :'aiq_run_c'::UUID;
SELECT pg_temp.aiq_claim() AS aiq_c1 \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c1')::JSONB) = '' AND pg_temp.aiq_queued() = 'sales:' || :'aiq_chat_b',
  'an event already covered by a later run is dropped');
-- A message that came while the run was working waits for its end and is handled once.
SELECT pg_temp.aiq_defer(:'aiq_chat_a');
SELECT pg_temp.aiq_finish('sales');
SELECT pg_temp.aiq_assert(position(:'aiq_chat_a' IN pg_temp.aiq_queued()) > 0, 'a later message keeps the row');
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs(pg_temp.aiq_claim()) IN ('sales:' || :'aiq_chat_a', 'sales:' || :'aiq_chat_b'), 'handed out again');

-- Rows nothing needs to run for.
DELETE FROM platform_private.ai_agent_event_queue;
-- A draft closes a message only when the run that wrote it began after the message (chat B wrote 800 s ago).
SELECT pg_temp.aiq_reserve('sales', 'command', NULL) ->> 'runId' AS aiq_writer \gset
SELECT pg_temp.aiq_finish('sales');
UPDATE platform_private.ai_agent_runs SET started_at = pg_temp.aiq_ago(850) WHERE id = :'aiq_writer'::UUID;
INSERT INTO platform_private.ai_agent_drafts (organization_id, agent_key, run_id, channel, conversation_id, text)
  VALUES (pg_temp.aiq_id(1), 'sales', :'aiq_writer'::UUID, 'whatsapp', :'aiq_chat_b', 'Черновик агента');
SELECT pg_temp.aiq_defer(:'aiq_chat_b'), pg_temp.aiq_defer(:'aiq_chat_b', 'curator-cn');
SELECT pg_temp.aiq_claim() AS aiq_c2 \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c2')::JSONB)
  = 'curator-cn:' || :'aiq_chat_b' || ',sales:' || :'aiq_chat_b', 'a draft of a run older than the message does not close it');
UPDATE platform_private.ai_agent_runs SET started_at = pg_temp.aiq_ago(700) WHERE id = :'aiq_writer'::UUID;
SELECT pg_temp.aiq_claim() AS aiq_c2b \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c2b')::JSONB) = 'curator-cn:' || :'aiq_chat_b'
  AND pg_temp.aiq_queued() = 'curator-cn:' || :'aiq_chat_b', 'a draft of a later run closes it, for that agent only');
DELETE FROM platform_private.ai_agent_event_queue;
SELECT pg_temp.aiq_project(jsonb_build_object('id', 'true_79965220002@c.us_AIQREPLY0000001', 'timestamp',
  extract(epoch FROM pg_temp.aiq_ago(100))::BIGINT, 'from', '79965220002@c.us', 'to', '79965220002@c.us', 'fromMe', true,
  'source', 'app', 'body', 'Ответ сотрудника'), pg_temp.aiq_ago(100));
SELECT pg_temp.aiq_assert((SELECT direction::TEXT FROM platform_private.ai_agent_conv_last(pg_temp.aiq_id(1), :'aiq_chat_b'))
  IS DISTINCT FROM 'inbound', 'fixture: staff answered chat B');
SELECT pg_temp.aiq_defer(:'aiq_chat_b', 'curator-cn');
SELECT pg_temp.aiq_claim() AS aiq_c3 \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c3')::JSONB) = '' AND pg_temp.aiq_queued() = '', 'an answered chat is dropped');
SELECT pg_temp.aiq_defer(:'aiq_chat_a');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agents SET enabled = FALSE WHERE organization_id = pg_temp.aiq_id(1) AND key = 'sales';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.aiq_claim() AS aiq_c4 \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c4')::JSONB) = '' AND pg_temp.aiq_queued() = '', 'a disabled agent drops its queue');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.aiq_id(1) AND key = 'sales';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.aiq_defer(:'aiq_chat_a');
UPDATE platform_private.ai_agent_event_queue SET requested_at = clock_timestamp() - INTERVAL '25 hours';
SELECT pg_temp.aiq_claim() AS aiq_c5 \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c5')::JSONB) = '' AND pg_temp.aiq_queued() = '', 'a day-old event is dropped');
-- The general switch: nothing is handed out and nothing is lost.
SELECT pg_temp.aiq_defer(:'aiq_chat_a');
INSERT INTO platform_private.ai_agents_power (organization_id, agents_off) VALUES (pg_temp.aiq_id(1), TRUE);
SELECT pg_temp.aiq_claim() AS aiq_c6 \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_c6')::JSONB) = '' AND pg_temp.aiq_queued() = 'sales:' || :'aiq_chat_a',
  'with all agents off the queue waits');
DELETE FROM platform_private.ai_agents_power WHERE organization_id = pg_temp.aiq_id(1);

-- ---------------------------------------------------------------------------
-- 5. The sweep (a wake-up without a chat id).
-- ---------------------------------------------------------------------------
DELETE FROM platform_private.ai_agent_event_queue;
UPDATE platform_private.ai_agent_runs SET trigger_ref = NULL WHERE organization_id = pg_temp.aiq_id(1);
DELETE FROM platform_private.ai_agent_drafts WHERE organization_id = pg_temp.aiq_id(1);
SELECT pg_temp.aiq_inbound(3, 300) AS aiq_chat_c \gset
SELECT pg_temp.aiq_svc(format('SELECT platform.ai_agent_runtime_event_sweep_v1(%L)', pg_temp.aiq_id(1))) AS aiq_sweep \gset
SELECT pg_temp.aiq_assert((:'aiq_sweep')::JSONB ->> 'queued' = '4'
  AND pg_temp.aiq_queued() LIKE 'curator-cn:%' AND position('sales:' || :'aiq_chat_a' IN pg_temp.aiq_queued()) > 0
  AND position('sales:' || :'aiq_chat_c' IN pg_temp.aiq_queued()) > 0 AND position(:'aiq_chat_b' IN pg_temp.aiq_queued()) = 0,
  'unanswered chats of the last two hours are queued for each listening agent, answered ones are not: ' || pg_temp.aiq_queued());
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_svc(format('SELECT platform.ai_agent_runtime_event_sweep_v1(%L)', pg_temp.aiq_id(1))) ->> 'queued' = '0',
  'a second sweep adds nothing');
DELETE FROM platform_private.ai_agent_event_queue;
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_c' || ':9') ->> 'runId' AS aiq_run_d \gset
SELECT pg_temp.aiq_trigger(:'aiq_run_d', :'aiq_chat_c') IS NOT NULL;
SELECT pg_temp.aiq_finish('sales');
SELECT pg_temp.aiq_svc(format('SELECT platform.ai_agent_runtime_event_sweep_v1(%L)', pg_temp.aiq_id(1))) AS aiq_sweep2 \gset
SELECT pg_temp.aiq_assert((:'aiq_sweep2')::JSONB ->> 'queued' = '3' AND position('sales:' || :'aiq_chat_c' IN pg_temp.aiq_queued()) = 0,
  'a chat the agent already handled since its last message is not queued again');

-- A newer message moves the waiting row forward, so a run that began before it does not count as covering it.
DELETE FROM platform_private.ai_agent_event_queue;
UPDATE platform_private.ai_agent_runs SET trigger_ref = NULL WHERE organization_id = pg_temp.aiq_id(1);
SELECT pg_temp.aiq_svc(format('SELECT platform.ai_agent_runtime_event_sweep_v1(%L)', pg_temp.aiq_id(1))) \g /dev/null
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_c' || ':11') ->> 'runId' AS aiq_mid \gset
SELECT pg_temp.aiq_trigger(:'aiq_mid', :'aiq_chat_c') IS NOT NULL;
SELECT pg_temp.aiq_finish('sales');
UPDATE platform_private.ai_agent_runs SET started_at = pg_temp.aiq_ago(250) WHERE id = :'aiq_mid'::UUID;
SELECT pg_temp.aiq_inbound(3, 200) \g /dev/null
SELECT pg_temp.aiq_svc(format('SELECT platform.ai_agent_runtime_event_sweep_v1(%L)', pg_temp.aiq_id(1))) \g /dev/null
SELECT pg_temp.aiq_claim() \g /dev/null
SELECT pg_temp.aiq_assert(position('sales:' || :'aiq_chat_c' IN pg_temp.aiq_queued()) > 0,
  'the later message stays waiting after the earlier run');

-- ---------------------------------------------------------------------------
-- 6. A start that never happened does not cover the event: a retry after five minutes, three starts in all.
-- ---------------------------------------------------------------------------
DELETE FROM platform_private.ai_agent_event_queue;
SELECT pg_temp.aiq_finish('sales');
SELECT pg_temp.aiq_finish('curator-cn');
UPDATE platform_private.ai_agent_runs SET trigger_ref = NULL WHERE organization_id = pg_temp.aiq_id(1);
-- The client wrote 100 minutes ago; the tries below are all later than that message.
SELECT pg_temp.aiq_inbound(4, 6000) AS aiq_chat_d \gset
-- One try to start a run for chat D that ends as Claude refused it (or the start was lost), p_minutes ago.
CREATE FUNCTION pg_temp.aiq_refused(p_ref UUID, p_dedupe TEXT, p_code TEXT, p_minutes INTEGER) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE v_run UUID := (pg_temp.aiq_reserve('sales', 'whatsapp_inbound', p_dedupe) ->> 'runId')::UUID;
BEGIN
  IF v_run IS NULL THEN RAISE EXCEPTION 'AIQ: not reserved %', p_dedupe; END IF;
  PERFORM pg_temp.aiq_trigger(v_run, p_ref);
  UPDATE platform_private.ai_agent_runs SET status = 'failed', error_code = p_code, ended_at = clock_timestamp(),
    started_at = clock_timestamp() - p_minutes * INTERVAL '1 minute' WHERE id = v_run;
END
$$;
SELECT pg_temp.aiq_defer(:'aiq_chat_d');
UPDATE platform_private.ai_agent_event_queue SET requested_at = pg_temp.aiq_ago(6000);
SELECT pg_temp.aiq_refused(:'aiq_chat_d', 'wa:' || :'aiq_chat_d' || ':1', 'rate_limited', 1) \g /dev/null
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs(pg_temp.aiq_claim()) = '' AND pg_temp.aiq_queued() = 'sales:' || :'aiq_chat_d',
  'a refused start keeps the event and is not retried at once');
UPDATE platform_private.ai_agent_runs SET started_at = clock_timestamp() - INTERVAL '95 minutes' WHERE trigger_ref = :'aiq_chat_d'::UUID;
SELECT pg_temp.aiq_claim() AS aiq_r1 \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_r1')::JSONB) = 'sales:' || :'aiq_chat_d'
  AND (:'aiq_r1')::JSONB -> 'items' -> 0 ->> 'retry' = '1', 'handed out again, as the first retry');
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_svc(format('SELECT platform.ai_agent_runtime_event_sweep_v1(%L)', pg_temp.aiq_id(1))) ->> 'queued' IS NOT NULL
  AND position('sales:' || :'aiq_chat_d' IN pg_temp.aiq_queued()) > 0, 'the sweep does not call such a chat handled');
SELECT pg_temp.aiq_refused(:'aiq_chat_d', 'wa:' || :'aiq_chat_d' || ':2', 'anthropic_error', 90) \g /dev/null
SELECT pg_temp.aiq_refused(:'aiq_chat_d', 'wa:' || :'aiq_chat_d' || ':3', 'start_lost', 80) \g /dev/null
SELECT pg_temp.aiq_claim() \g /dev/null
SELECT pg_temp.aiq_assert(position('sales:' || :'aiq_chat_d' IN pg_temp.aiq_queued()) = 0, 'after three refused starts it is dropped');
-- A start that may have happened covers the event.
DELETE FROM platform_private.ai_agent_event_queue;
UPDATE platform_private.ai_agent_runs SET trigger_ref = NULL WHERE organization_id = pg_temp.aiq_id(1);
SELECT pg_temp.aiq_defer(:'aiq_chat_d');
UPDATE platform_private.ai_agent_event_queue SET requested_at = clock_timestamp() - INTERVAL '3 hours';
SELECT pg_temp.aiq_refused(:'aiq_chat_d', 'wa:' || :'aiq_chat_d' || ':4', 'create_unconfirmed', 70) \g /dev/null
SELECT pg_temp.aiq_claim() \g /dev/null
SELECT pg_temp.aiq_assert(pg_temp.aiq_queued() = '', 'an unconfirmed start covers the event');

-- A website request whose start was lost before the run recorded it (the app restarted between the reserve and the
-- binding): the run is known by its reserve key, counts as a start that never happened, and the retry has its own key.
DELETE FROM platform_private.ai_agent_event_queue;
INSERT INTO platform_private.website_lead_receipts (request_id, organization_id, lead_id, payload)
  VALUES (pg_temp.aiq_id(910), pg_temp.aiq_id(1), :'aiq_lead_a', '{}'::JSONB);
SELECT pg_temp.aiq_rt('ai_agent_runtime_event_defer_v1', format('%L, %L, %L', 'sales', 'website_lead', pg_temp.aiq_id(910)))
  \g /dev/null
UPDATE platform_private.ai_agent_event_queue SET requested_at = pg_temp.aiq_ago(6000);
SELECT pg_temp.aiq_reserve('sales', 'website_lead', 'wl:' || pg_temp.aiq_id(910)) ->> 'runId' AS aiq_w1 \gset
SELECT pg_temp.aiq_claim() \g /dev/null
SELECT pg_temp.aiq_assert(pg_temp.aiq_queued() = 'sales:' || pg_temp.aiq_id(910), 'a start in progress keeps the request');
UPDATE platform_private.ai_agent_runs SET status = 'failed', error_code = 'start_lost', ended_at = clock_timestamp(),
  started_at = clock_timestamp() - INTERVAL '95 minutes' WHERE id = :'aiq_w1'::UUID;
SELECT pg_temp.aiq_claim() AS aiq_w \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs((:'aiq_w')::JSONB) = 'sales:' || pg_temp.aiq_id(910)
  AND (:'aiq_w')::JSONB -> 'items' -> 0 ->> 'retry' = '1', 'a request lost before its binding is handed out again');
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_reserve('sales', 'website_lead', 'wl:' || pg_temp.aiq_id(910)) ->> 'reason' = 'duplicate'
  AND pg_temp.aiq_reserve('sales', 'website_lead', 'wl:' || pg_temp.aiq_id(910) || ':r1') ->> 'runId' IS NOT NULL,
  'the first key is taken, the retry key is free');
-- The retry is lost the same way, and once more: after three lost starts the request is dropped.
UPDATE platform_private.ai_agent_runs SET status = 'failed', error_code = 'start_lost', ended_at = clock_timestamp(),
  started_at = clock_timestamp() - INTERVAL '80 minutes' WHERE dedupe_key = 'wl:' || pg_temp.aiq_id(910) || ':r1';
SELECT pg_temp.aiq_assert(pg_temp.aiq_claim() -> 'items' -> 0 ->> 'retry' = '2', 'the second loss is counted too');
SELECT pg_temp.aiq_assert(
  pg_temp.aiq_reserve('sales', 'website_lead', 'wl:' || pg_temp.aiq_id(910) || ':r2') ->> 'runId' IS NOT NULL, 'third try');
UPDATE platform_private.ai_agent_runs SET status = 'failed', error_code = 'start_lost', ended_at = clock_timestamp(),
  started_at = clock_timestamp() - INTERVAL '65 minutes' WHERE dedupe_key = 'wl:' || pg_temp.aiq_id(910) || ':r2';
SELECT pg_temp.aiq_claim() \g /dev/null
SELECT pg_temp.aiq_assert(pg_temp.aiq_queued() = '', 'after three lost starts the request is dropped');

-- A row that was tried waits from its last try, not behind every newer one.
DELETE FROM platform_private.ai_agent_event_queue;
UPDATE platform_private.ai_agent_runs SET trigger_ref = NULL WHERE organization_id = pg_temp.aiq_id(1);
SELECT pg_temp.aiq_defer(:'aiq_chat_a'), pg_temp.aiq_defer(:'aiq_chat_d');
UPDATE platform_private.ai_agent_event_queue SET queued_at = pg_temp.aiq_ago(300), attempted_at = pg_temp.aiq_ago(200)
  WHERE ref = :'aiq_chat_a'::UUID;
UPDATE platform_private.ai_agent_event_queue SET queued_at = pg_temp.aiq_ago(100) WHERE ref = :'aiq_chat_d'::UUID;
SELECT pg_temp.aiq_assert(pg_temp.aiq_refs(pg_temp.aiq_claim()) = 'sales:' || :'aiq_chat_a',
  'the row tried 200 seconds ago goes before the one queued 100 seconds ago');

-- ---------------------------------------------------------------------------
-- 7. Continuing a conversation goes past the reserve: not while another event run of the agent is open.
-- ---------------------------------------------------------------------------
DELETE FROM platform_private.ai_agent_event_queue;
SELECT pg_temp.aiq_finish('sales');
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_a' || ':21') ->> 'runId' AS aiq_f_a \gset
SELECT pg_temp.aiq_trigger(:'aiq_f_a', :'aiq_chat_a') IS NOT NULL;
SELECT pg_temp.aiq_finish('sales');
SELECT pg_temp.aiq_reserve('sales', 'command', NULL) ->> 'runId' AS aiq_f_c \gset
SELECT pg_temp.aiq_assert(pg_temp.aiq_follow(:'aiq_f_c') = '{"allowed": true, "previousStatus": "starting"}'::JSONB,
  'with no event run open a command run is continued');
SELECT pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_b' || ':21') ->> 'runId' AS aiq_f_b \gset
SELECT pg_temp.aiq_trigger(:'aiq_f_b', :'aiq_chat_b') IS NOT NULL;
SELECT pg_temp.aiq_assert(pg_temp.aiq_follow(:'aiq_f_a') ->> 'reason' = 'run_in_progress'
  AND pg_temp.aiq_follow(:'aiq_f_c') ->> 'reason' = 'run_in_progress'
  AND (SELECT status FROM platform_private.ai_agent_runs WHERE id = :'aiq_f_a'::UUID) = 'completed'
  AND pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_a')) = 'denied:conversation',
  'while the run of chat B is open, no other conversation of the agent is continued');
SELECT pg_temp.aiq_assert((pg_temp.aiq_follow(:'aiq_f_b') ->> 'allowed')::BOOLEAN, 'the open run itself is continued');
SELECT pg_temp.aiq_finish('sales');
UPDATE platform_private.ai_agent_runs SET started_at = clock_timestamp() - INTERVAL '3 hours' WHERE id = :'aiq_f_a'::UUID;
SELECT pg_temp.aiq_assert(pg_temp.aiq_follow(:'aiq_f_a') = '{"allowed": true, "previousStatus": "completed"}'::JSONB,
  'after it the run of chat A is continued');
SELECT pg_temp.aiq_assert(
  (SELECT status = 'running' AND reopened_at IS NOT NULL FROM platform_private.ai_agent_runs WHERE id = :'aiq_f_a'::UUID)
  AND pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_a')) = 'allowed'
  AND pg_temp.aiq_scope('get_conversation', format('{"conversation_id":"%s"}', :'aiq_chat_b')) = 'denied:conversation'
  AND pg_temp.aiq_reserve('sales', 'whatsapp_inbound', 'wa:' || :'aiq_chat_b' || ':22') ->> 'reason' = 'run_in_progress',
  'a continued event run holds its boundary and the turn again, however old it is');

-- ---------------------------------------------------------------------------
-- 8. The «Авто» run of a curator keeps what it had: its case tools, no lists. Only where «Авто» exists.
-- ---------------------------------------------------------------------------
SELECT to_regclass('platform_private.ai_agent_autopilot_scope') IS NOT NULL AS aiq_has_auto \gset
\if :aiq_has_auto
SELECT pg_temp.aiq_finish('curator-cn');
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.ai_agent_autopilot (organization_id, agent_key, mode)
  VALUES (pg_temp.aiq_id(1), 'curator-cn', 'on');
INSERT INTO platform_private.ai_agent_autopilot_scope (organization_id, agent_key, run_on, student_case_id)
  VALUES (pg_temp.aiq_id(1), 'curator-cn', CURRENT_DATE, pg_temp.aiq_id(902));
INSERT INTO platform_private.ai_agent_runs (organization_id, agent_key, trigger_kind, status, started_at)
  VALUES (pg_temp.aiq_id(1), 'curator-cn', 'auto', 'running', clock_timestamp());
SET LOCAL session_replication_role = origin;
SELECT pg_temp.aiq_assert(
  (SELECT bool_and(pg_temp.aiq_scope(tool, format('{"case_id":"%s"}', pg_temp.aiq_id(902)), 'curator-cn') = 'allowed')
   FROM unnest(ARRAY['get_case_anketa', 'payments_summary', 'list_tasks', 'propose_next_step',
     'propose_document_deadlines', 'propose_university', 'propose_stage']) AS tool)
  AND pg_temp.aiq_scope('propose_stage', format('{"case_id":"%s"}', pg_temp.aiq_id(901)), 'curator-cn') = 'denied:case'
  AND (SELECT bool_and(pg_temp.aiq_scope(tool, '{}', 'curator-cn') = 'denied:listing')
       FROM unnest(ARRAY['list_conversations', 'list_student_cases', 'search_clients', 'payments_summary']) AS tool),
  'the «Авто» run works with its own cases only');
\echo AIQ_AUTOPILOT_CHECKED
\endif

ROLLBACK;
\echo AIQ_AI_AGENT_EVENT_QUEUE_SUITE_PASSED
