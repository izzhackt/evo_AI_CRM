\set ON_ERROR_STOP on
-- Boundary suite for the B2B report migration of «Директор» (b2b_report). Runs right after it, matched by name, in one
-- transaction that is rolled back. Synthetic data only: no provider, no network, no real organization, person or chat.
--
-- Proves: the report's partner rows are the rows of «Партнёры» without names, addresses or text; the period counts new
-- partners (cards created by the mail import apart) and letters by the same thread as «Ждут вас»; leads moved to
-- «Сотрудничество» are the funnel's stage entries (test and «Это партнёр» leads left out); only the director calls it,
-- only service_role executes it, the screen core is closed to every role, the screen function still refuses an employee
-- without the right, and an event run cannot ask for the report.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $abr_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$abr_auth_role$;

\echo AI_AGENT_B2B_REPORT_SUITE_START

CREATE FUNCTION pg_temp.abr_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('ab520000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.abr_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'ABR: %', message; END IF;
END
$$;
-- The statement under a role and claims: {"ok": result} or {"error": SQLSTATE, "message": text}.
CREATE FUNCTION pg_temp.abr_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    result := jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.abr_tool(p_tool TEXT, p_agent TEXT, p_args JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.abr_call('service_role', '{"role":"service_role"}',
    format('platform.ai_agent_tool_%s_v1(%L::UUID, %L, %L::JSONB)', p_tool, pg_temp.abr_id(1), p_agent, p_args))
$$;
CREATE FUNCTION pg_temp.abr_scope(p_tool TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.abr_call('service_role', '{"role":"service_role"}',
    format('platform.ai_agent_mcp_scope_check_v1(%L::UUID, %L, %L, %L::JSONB)', pg_temp.abr_id(1), 'director', p_tool, '{}'))
$$;
-- The part of a partner row the report keeps, ordered so the screen's list and the report's list can be compared.
CREATE FUNCTION pg_temp.abr_rows(p JSONB) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT COALESCE(jsonb_agg(x.r ORDER BY x.r::TEXT), '[]'::JSONB) FROM (
    SELECT jsonb_build_object('kind', r -> 'kind', 'stage', r -> 'stage', 'doNotContact', r -> 'doNotContact',
      'pending', r -> 'pending', 'awaitingUs', r -> 'awaitingUs', 'reminderDue', r -> 'reminderDue') AS r
    FROM jsonb_array_elements(p) AS r) x
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Staff: 1 system admin (screen «Партнёры»), 2 a seller (lead owner), 3 an employee with no rights.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.abr_id(1), 'ABR Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.abr_id(100 + n), 'abr-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp() FROM generate_series(1, 3) n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.abr_id(200 + n), pg_temp.abr_id(100 + n), (ARRAY['ABR Admin', 'ABR Seller', 'ABR No Rights'])[n], 'active', 1
  FROM generate_series(1, 3) n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.abr_id(301), pg_temp.abr_id(1), pg_temp.abr_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.abr_id(300 + n), pg_temp.abr_id(1), pg_temp.abr_id(200 + n), 'active', NULL, NULL FROM generate_series(2, 3) n;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.abr_id(401), pg_temp.abr_id(1), 'organization', pg_temp.abr_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.abr_id(1), pg_temp.abr_id(301), pg_temp.abr_id(401), 1, 1, TRUE, 'system', 'ABR synthetic scope', pg_temp.abr_id(601));
CREATE TEMP TABLE abr_claims(n INTEGER PRIMARY KEY, claims TEXT);
INSERT INTO abr_claims SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.abr_id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.abr_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM (VALUES (1), (3)) AS v(n);
SELECT claims AS abr_admin FROM abr_claims WHERE n = 1 \gset
SELECT claims AS abr_none FROM abr_claims WHERE n = 3 \gset

CREATE TEMP TABLE abr_clock(today DATE NOT NULL, now_at TIMESTAMPTZ NOT NULL);
INSERT INTO abr_clock VALUES ((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE, date_trunc('second', clock_timestamp()));
-- The report period: the last seven days, as the weekly report asks for it.
SELECT jsonb_build_object('from', (today - 6)::TEXT, 'to', today::TEXT) AS abr_period FROM abr_clock \gset

SELECT platform_private.ai_agents_ensure_rows(pg_temp.abr_id(1));

SET LOCAL session_replication_role = replica;

UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.abr_id(1)
  AND key IN ('director', 'sales', 'b2b');

-- Partners. 1 added now, no letters. 2 written for the first time this week, reminder due. 3 answered this week (we
-- wrote before it). 4 came with the mail import (old letters, handled). 5 «не пишите». 6 a draft waits for approval.
-- 7 talks in a linked chat this week.
INSERT INTO platform_private.b2b_partners(id, organization_id, name, name_key, kind, stage, source, do_not_contact,
  do_not_contact_reason, next_reminder_on, answered_through, import_key, created_at, updated_at)
SELECT pg_temp.abr_id(700 + p.n), pg_temp.abr_id(1), 'ABR Fictional partner ' || p.n, 'abr fictional partner ' || p.n,
  p.kind, p.stage, 'manual', p.stop, CASE WHEN p.stop THEN 'asked' END,
  CASE WHEN p.remind THEN (SELECT today FROM abr_clock) - 1 END, p.answered, p.import_key, p.created, p.created
FROM (VALUES
  (1, 'school', 'found', FALSE, FALSE, NULL::TIMESTAMPTZ, NULL, (SELECT now_at FROM abr_clock) - INTERVAL '1 hour'),
  (2, 'learning_center', 'contacted', FALSE, TRUE, NULL, NULL, TIMESTAMPTZ '2026-01-05 10:00+06'),
  (3, 'agency', 'replied', FALSE, FALSE, NULL, NULL, TIMESTAMPTZ '2026-01-06 10:00+06'),
  (4, 'university', 'partner', FALSE, FALSE, TIMESTAMPTZ '2026-03-05 10:00+06', 'abr-mail-4',
    (SELECT now_at FROM abr_clock) - INTERVAL '2 hours'),
  (5, 'other', 'declined', TRUE, FALSE, NULL, NULL, TIMESTAMPTZ '2026-01-07 10:00+06'),
  (6, 'school', 'qualified', FALSE, FALSE, NULL, NULL, TIMESTAMPTZ '2026-01-08 10:00+06'),
  (7, 'language_school', 'talks', FALSE, FALSE, NULL, NULL, TIMESTAMPTZ '2026-01-09 10:00+06'))
  AS p(n, kind, stage, stop, remind, answered, import_key, created);
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  after_state, reason, request_id, created_at)
VALUES (pg_temp.abr_id(1), 'service', 'import:b2b', 'b2b.import', 'b2b_partner', pg_temp.abr_id(704),
  '{"status":"created"}', 'synthetic', pg_temp.abr_id(602), (SELECT now_at FROM abr_clock) - INTERVAL '2 hours');
INSERT INTO platform_private.b2b_partner_contacts(organization_id, partner_id, channel, value, match_keys)
VALUES (pg_temp.abr_id(1), pg_temp.abr_id(702), 'email', 'abr-secret@example.invalid', ARRAY['abr-secret@example.invalid']);
INSERT INTO platform_private.b2b_messages(id, organization_id, partner_id, channel, direction, kind, status, body,
  author, author_membership_id, sent_at, sent_via, imported, created_at)
SELECT pg_temp.abr_id(800 + m.n), pg_temp.abr_id(1), pg_temp.abr_id(700 + m.partner), 'email', m.direction, m.kind,
  m.status, 'ABR secret letter ' || m.n, m.author, CASE WHEN m.author = 'staff' THEN pg_temp.abr_id(301) END,
  CASE WHEN m.status = 'sent' THEN m.at END, CASE WHEN m.status = 'sent' AND NOT m.imported THEN 'manual' END,
  m.imported, m.at
FROM (VALUES
  (1, 2, 'out', 'offer', 'sent', 'staff', FALSE, (SELECT now_at FROM abr_clock) - INTERVAL '3 days'),
  (2, 3, 'out', 'offer', 'sent', 'staff', FALSE, (SELECT now_at FROM abr_clock) - INTERVAL '20 days'),
  (3, 3, 'in', 'reply', 'received', 'partner', FALSE, (SELECT now_at FROM abr_clock) - INTERVAL '2 days'),
  (4, 4, 'out', 'offer', 'sent', 'staff', TRUE, TIMESTAMPTZ '2026-03-01 10:00+06'),
  (5, 4, 'in', 'reply', 'received', 'partner', TRUE, TIMESTAMPTZ '2026-03-02 10:00+06'),
  (6, 6, 'out', 'offer', 'draft', 'agent', FALSE, (SELECT now_at FROM abr_clock) - INTERVAL '1 day'))
  AS m(n, partner, direction, kind, status, author, imported, at);
-- Partner 7: a WhatsApp chat linked by staff, one letter from them and our answer.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
VALUES (pg_temp.abr_id(900), pg_temp.abr_id(1), 'ABR Fictional contact', 'abr fictional contact', '+996550520000',
  platform_private.normalize_person_phone('+996550520000'), 'active');
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject,
  current_scope_id, current_scope_version, created_from_webhook_event_id, canonical_client_id, sales_authority_source,
  wazzup_channel_id)
VALUES (pg_temp.abr_id(901), pg_temp.abr_id(1), pg_temp.abr_id(301), 'sales', 'ABR chat', pg_temp.abr_id(401), 1,
  pg_temp.abr_id(902), pg_temp.abr_id(900), 'platform_intake', pg_temp.abr_id(903));
INSERT INTO platform_private.b2b_partner_conversations(organization_id, conversation_id, partner_id, linked_by)
VALUES (pg_temp.abr_id(1), pg_temp.abr_id(901), pg_temp.abr_id(707), 'staff');
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction,
  body_text, language, source_webhook_event_id, created_at, message_identity_source)
SELECT pg_temp.abr_id(910 + m.n), pg_temp.abr_id(1), pg_temp.abr_id(901), pg_temp.abr_id(999),
  m.direction::platform.communication_direction, 'ABR secret chat ' || m.n, 'ru', pg_temp.abr_id(920 + m.n),
  (SELECT now_at FROM abr_clock) - m.ago, 'private_waha_history_binding'
FROM (VALUES (1, 'inbound', INTERVAL '5 hours'), (2, 'outbound', INTERVAL '4 hours')) AS m(n, direction, ago);

-- Leads: 1 moved to «Сотрудничество» this week, 2 moved before it, 3 a test lead moved this week, 4 closed as «Это
-- партнёр», 5 moved this week and then on to another stage.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
SELECT pg_temp.abr_id(1100 + n), pg_temp.abr_id(1), 'ABR Fictional client ' || n,
  platform_private.normalize_person_name('ABR Fictional client ' || n), '+9965505201' || lpad(n::TEXT, 2, '0'),
  platform_private.normalize_person_phone('+9965505201' || lpad(n::TEXT, 2, '0')), 'active'
FROM generate_series(1, 5) n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at, is_test)
SELECT pg_temp.abr_id(1000 + l.n), pg_temp.abr_id(1), pg_temp.abr_id(1100 + l.n), pg_temp.abr_id(302), l.stage,
  'whatsapp', l.lifecycle::platform.lead_lifecycle_state, TIMESTAMPTZ '2026-01-10 10:00+06',
  TIMESTAMPTZ '2026-01-10 10:00+06', l.test
FROM (VALUES (1, 'partnership', 'open', FALSE), (2, 'partnership', 'open', FALSE), (3, 'partnership', 'open', TRUE),
  (4, 'partnership', 'disqualified', FALSE), (5, 'qualified', 'open', FALSE)) AS l(n, stage, lifecycle, test);
INSERT INTO platform_private.b2b_closed_leads(organization_id, lead_id, partner_id, closed_at)
VALUES (pg_temp.abr_id(1), pg_temp.abr_id(1004), pg_temp.abr_id(701), (SELECT now_at FROM abr_clock));
CREATE TEMP TABLE abr_moves(n INTEGER, lead INTEGER, from_stage TEXT, to_stage TEXT, version INTEGER, at TIMESTAMPTZ);
INSERT INTO abr_moves VALUES
  (1, 1001, 'new', 'partnership', 2, (SELECT now_at FROM abr_clock) - INTERVAL '1 day'),
  (2, 1002, 'new', 'partnership', 2, (SELECT now_at FROM abr_clock) - INTERVAL '30 days'),
  (3, 1003, 'new', 'partnership', 2, (SELECT now_at FROM abr_clock) - INTERVAL '1 day'),
  (4, 1004, 'new', 'partnership', 2, (SELECT now_at FROM abr_clock) - INTERVAL '1 day'),
  (5, 1005, 'new', 'partnership', 2, (SELECT now_at FROM abr_clock) - INTERVAL '3 days'),
  (6, 1005, 'partnership', 'qualified', 3, (SELECT now_at FROM abr_clock) - INTERVAL '2 days');
INSERT INTO platform_private.sales_lead_workflow_receipts(request_id, organization_id, actor_membership_id, actor_profile_id,
  lead_id, expected_workflow_version, desired_stage_key, clear_next_action, resulting_workflow_version, result, created_at)
SELECT pg_temp.abr_id(1200 + m.n), pg_temp.abr_id(1), pg_temp.abr_id(302), pg_temp.abr_id(202), pg_temp.abr_id(m.lead),
  m.version - 1, m.to_stage, TRUE, m.version, '{}'::JSONB, m.at FROM abr_moves m;
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id, created_at)
SELECT pg_temp.abr_id(1), 'system', 'abr', 'lead.sales.workflow.changed', 'lead', pg_temp.abr_id(m.lead),
  jsonb_build_object('stage_key', m.from_stage), jsonb_build_object('stage_key', m.to_stage), 'synthetic',
  pg_temp.abr_id(1200 + m.n), m.at FROM abr_moves m;

SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. The report.
-- ---------------------------------------------------------------------------
SELECT pg_temp.abr_tool('b2b_report', 'director', :'abr_period'::JSONB) AS abr_report \gset
SELECT pg_temp.abr_assert(:'abr_report'::JSONB ? 'ok', 'the director did not get the report: ' || :'abr_report');

-- The rows are those of the screen «Партнёры», without names, addresses or text.
SELECT pg_temp.abr_call('authenticated', :'abr_admin', format('platform.b2b_board_v1(%L::UUID)', pg_temp.abr_id(1)))
  AS abr_board \gset
SELECT pg_temp.abr_assert(jsonb_array_length(:'abr_board'::JSONB #> '{ok,partners}') = 7
  AND pg_temp.abr_rows(:'abr_report'::JSONB #> '{ok,rows}') = pg_temp.abr_rows(:'abr_board'::JSONB #> '{ok,partners}')
  AND :'abr_report'::JSONB #> '{ok,new_contacts_today}' = jsonb_build_object('count', :'abr_board'::JSONB #> '{ok,newToday}',
    'limit', :'abr_board'::JSONB #> '{ok,newLimit}'),
  'the rows differ from «Партнёры»: ' || :'abr_report' || :'abr_board');
SELECT pg_temp.abr_assert(
  (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r) k)
     = ARRAY['awaitingUs', 'doNotContact', 'kind', 'pending', 'reminderDue', 'stage'])
   FROM jsonb_array_elements(:'abr_report'::JSONB #> '{ok,rows}') r)
  AND :'abr_report' !~ 'ABR|secret|example\.invalid|99655052', 'a name, address or letter left the database: ' || :'abr_report');
-- What waits for a person: 2 a reminder, 3 an answer, 6 an approval; 5 is «не пишите».
SELECT pg_temp.abr_assert(
  (SELECT count(*) FROM jsonb_array_elements(:'abr_report'::JSONB #> '{ok,rows}') r WHERE (r ->> 'reminderDue')::BOOLEAN) = 1
  AND (SELECT count(*) FROM jsonb_array_elements(:'abr_report'::JSONB #> '{ok,rows}') r WHERE (r ->> 'awaitingUs')::BOOLEAN) = 1
  AND (SELECT count(*) FROM jsonb_array_elements(:'abr_report'::JSONB #> '{ok,rows}') r WHERE r ->> 'pending' = 'draft') = 1
  AND (SELECT count(*) FROM jsonb_array_elements(:'abr_report'::JSONB #> '{ok,rows}') r WHERE (r ->> 'doNotContact')::BOOLEAN) = 1,
  'wrong flags: ' || :'abr_report');
-- The period: one new partner (the imported card apart), we wrote to 2 and 7 (both for the first time), 3 and 7 wrote.
SELECT pg_temp.abr_assert(:'abr_report'::JSONB #> '{ok,in_period}' = '{
    "added": {"count": 1, "loaded_from_mail": 1},
    "we_wrote": {"partners": 2, "messages": 2, "first_time": 2},
    "they_wrote": {"partners": 2, "messages": 2, "first_time": 2}}'::JSONB,
  'wrong period counts: ' || :'abr_report');

-- «Сотрудничество»: leads 1 and 5 — the funnel's stage entries say the same.
SELECT pg_temp.abr_tool('funnel_stats', 'director', :'abr_period'::JSONB) AS abr_funnel \gset
SELECT pg_temp.abr_assert(:'abr_report'::JSONB #> '{ok,partnership_leads}' = '{"moved_in_period": 2}'::JSONB
  AND (SELECT (e ->> 'leads')::INTEGER FROM jsonb_array_elements(:'abr_funnel'::JSONB #> '{ok,stage_entries}') e
    WHERE e ->> 'stage' = 'partnership') = 2,
  'leads moved to «Сотрудничество» differ from the funnel: ' || :'abr_report' || :'abr_funnel');

-- ---------------------------------------------------------------------------
-- 2. Who may: only the director, only through the server; the screen still refuses; the core is closed; event runs
-- refused.
-- ---------------------------------------------------------------------------
SELECT pg_temp.abr_assert(pg_temp.abr_tool('b2b_report', 'sales', :'abr_period'::JSONB) ->> 'error' = '42501'
  AND pg_temp.abr_tool('b2b_report', 'b2b', :'abr_period'::JSONB) ->> 'error' = '42501'
  AND pg_temp.abr_call('authenticated', :'abr_admin', format('platform.ai_agent_tool_b2b_report_v1(%L::UUID, %L, %L::JSONB)',
    pg_temp.abr_id(1), 'director', :'abr_period')) ->> 'error' = '42501',
  'another agent or a browser role reached the B2B report');
SELECT pg_temp.abr_assert(pg_temp.abr_tool('b2b_report', 'director', '{"from":"2026-10-02","to":"2026-10-01"}') ->> 'error' = '22023',
  'a reversed period was accepted');
SELECT pg_temp.abr_assert(pg_temp.abr_call('authenticated', :'abr_none', format('platform.b2b_board_v1(%L::UUID)', pg_temp.abr_id(1)))
    ->> 'message' = 'b2b_forbidden'
  AND pg_temp.abr_call('authenticated', :'abr_admin', format('platform_private.b2b_board_core_v1(%L::UUID, 500)',
    pg_temp.abr_id(1))) ->> 'error' = '42501'
  AND pg_temp.abr_call('service_role', '{"role":"service_role"}', format('platform_private.b2b_board_core_v1(%L::UUID, NULL)',
    pg_temp.abr_id(1))) ->> 'error' = '42501',
  'the screen opened or its core is callable');
SELECT pg_temp.abr_assert((pg_temp.abr_scope('b2b_report') #>> '{ok,scoped}') = 'false', 'no event: the report is open');
INSERT INTO platform_private.ai_agent_runs(organization_id, agent_key, trigger_kind, status, trigger_ref)
VALUES (pg_temp.abr_id(1), 'director', 'whatsapp_inbound', 'running', pg_temp.abr_id(901));
SELECT pg_temp.abr_assert(pg_temp.abr_scope('b2b_report') #> '{ok}' = '{"scoped":true,"allowed":false,"reason":"report"}'::JSONB,
  'an event run reached the B2B report');

\echo AI_AGENT_B2B_REPORT_SUITE_PASSED
ROLLBACK;
