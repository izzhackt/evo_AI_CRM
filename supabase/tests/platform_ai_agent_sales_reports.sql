\set ON_ERROR_STOP on
-- Boundary suite for the sales reports migration of «Директор» (отчёты ОП). Runs right after it, matched by name, in one transaction that is
-- rolled back. Synthetic data only: no provider, no network, no real person, number or chat.
--
-- Proves: the director's report tools count the same things as the screens — sales_report returns the rows of «Отчёт продаж»
-- without personal data, student_debts and calls equal «Долги студентов» and «Звонки», waiting chats equal the sales part of
-- «Сегодня» → «Ждут»; funnel_stats' new leads equal «Маркетинг» (485) with amoCRM imports inside and telephony-created cards apart,
-- and its open leads follow their rules (test lead excluded, handed off apart, «Неразобранное», stuck by stage age);
-- only the director calls them, only service_role executes them, the screen cores are closed to every role, the screen
-- functions still refuse an employee without the right, and an event run cannot ask for an organization report.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $sr513_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$sr513_auth_role$;

\echo AI_AGENT_SALES_REPORTS_SUITE_START

CREATE FUNCTION pg_temp.sr_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.sr_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'SR513: %', message; END IF;
END
$$;
-- The statement under a role and claims: {"ok": result} or {"error": SQLSTATE, "message": text}.
CREATE FUNCTION pg_temp.sr_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.sr_tool(p_tool TEXT, p_agent TEXT, p_args JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.sr_call('service_role', '{"role":"service_role"}',
    format('platform.ai_agent_tool_%s_v1(%L::UUID, %L, %L::JSONB)', p_tool, pg_temp.sr_id(1), p_agent, p_args))
$$;
CREATE FUNCTION pg_temp.sr_scope(p_tool TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.sr_call('service_role', '{"role":"service_role"}',
    format('platform.ai_agent_mcp_scope_check_v1(%L::UUID, %L, %L, %L::JSONB)', pg_temp.sr_id(1), 'director', p_tool, '{}'))
$$;
CREATE FUNCTION pg_temp.sr_money(p TEXT) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT to_char(p::NUMERIC / 100, 'FM999999999999990.00')
$$;
CREATE FUNCTION pg_temp.sr_fields(p_signing TEXT, p_manager TEXT, p_country TEXT, p_cost TEXT, p_currency TEXT, p_paid TEXT)
RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('signing_date', p_signing, 'applicant_name', 'SR513 Fictional applicant', 'phone', '+996550513001',
    'country', p_country, 'university', 'SR513 University', 'program', '', 'direction', 'Бакалавриат', 'intake', '',
    'contract_number', 'SR513-secret-1', 'manager_label', p_manager, 'status_raw', 'SR513 secret status',
    'service_cost_raw', 'SR513 secret raw', 'service_cost_minor', p_cost, 'service_cost_currency', p_currency,
    'paid_raw', 'SR513 secret raw', 'paid_minor', p_paid, 'paid_currency', CASE WHEN p_paid IS NOT NULL THEN p_currency END,
    'needs_review', FALSE, 'notes', 'SR513 secret note')
$$;

-- ---------------------------------------------------------------------------
-- Fixture. 1 system admin; 2 and 3 sellers (names are the owners of leads); 4 an employee with no rights.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.sr_id(1), 'SR513 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.sr_id(100 + n), 'sr513-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp() FROM generate_series(1, 4) n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.sr_id(200 + n), pg_temp.sr_id(100 + n),
    (ARRAY['SR513 Admin', 'SR513 Seller One', 'SR513 Seller Two', 'SR513 No Rights'])[n], 'active', 1 FROM generate_series(1, 4) n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.sr_id(301), pg_temp.sr_id(1), pg_temp.sr_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.sr_id(300 + n), pg_temp.sr_id(1), pg_temp.sr_id(200 + n), 'active', NULL, NULL FROM generate_series(2, 4) n;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.sr_id(401), pg_temp.sr_id(1), 'organization', pg_temp.sr_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.sr_id(1), pg_temp.sr_id(301), pg_temp.sr_id(401), 1, 1, TRUE, 'system', 'SR513 synthetic scope', pg_temp.sr_id(601));
CREATE TEMP TABLE sr_claims(n INTEGER PRIMARY KEY, claims TEXT);
INSERT INTO sr_claims SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.sr_id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.sr_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM (VALUES (1), (4)) AS v(n);
SELECT claims AS sr_admin FROM sr_claims WHERE n = 1 \gset
SELECT claims AS sr_none FROM sr_claims WHERE n = 4 \gset

CREATE TEMP TABLE sr_clock(today DATE NOT NULL, now_at TIMESTAMPTZ NOT NULL);
INSERT INTO sr_clock VALUES ((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE, date_trunc('second', clock_timestamp()));

SELECT platform_private.ai_agents_ensure_rows(pg_temp.sr_id(1));

SET LOCAL session_replication_role = replica;

UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.sr_id(1) AND key IN ('director', 'sales');

-- «Отчёт продаж»: 2001 Sept sale (USD 2000, paid 1000 + extra 100), 2002 Oct refusal, 2003 undated, 2004 archived, 2005 Nov.
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, archived)
VALUES (pg_temp.sr_id(2001), pg_temp.sr_id(1), '2026-09-01', 'manual', pg_temp.sr_fields('2026-09-05', 'SR513 Alpha', 'China', '200000', 'USD', '100000'), FALSE),
  (pg_temp.sr_id(2002), pg_temp.sr_id(1), '2026-10-01', 'manual', pg_temp.sr_fields('2026-10-02', 'SR513 Beta', 'Malaysia', '100000', 'USD', '50000'), FALSE),
  (pg_temp.sr_id(2003), pg_temp.sr_id(1), '2026-10-01', 'manual', pg_temp.sr_fields(NULL, 'sr513  alpha.', 'China', '100000', 'USD', '0'), FALSE),
  (pg_temp.sr_id(2004), pg_temp.sr_id(1), '2026-10-01', 'manual', pg_temp.sr_fields('2026-10-03', 'SR513 Beta', 'China', '100000', 'USD', '0'), TRUE),
  -- 2005: первая оплата записана только текстом, потом пришла доплата: долг по такой записи не считается, как на экране.
  (pg_temp.sr_id(2005), pg_temp.sr_id(1), '2026-11-01', 'manual', pg_temp.sr_fields('2026-11-01', 'SR513 Alpha', 'China', '300000', 'EUR', NULL), FALSE);
UPDATE platform_private.sales_register SET withdrawal_kind = 'partial', withdrawn_at = '2026-10-20 10:00+06',
  withdrawn_by_membership_id = pg_temp.sr_id(301), withdrawal_note = 'SR513 secret refusal' WHERE id = pg_temp.sr_id(2002);
UPDATE platform_private.sales_register SET parent_name = 'SR513 Fictional parent', parent_phone = '+996550513002',
  receipt_note = 'SR513 secret receipt' WHERE id = pg_temp.sr_id(2001);
INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency, note,
  created_by_membership_id)
VALUES (pg_temp.sr_id(2101), pg_temp.sr_id(1), pg_temp.sr_id(2001), '2026-09-20', 10000, 'USD', 'SR513 secret extra', pg_temp.sr_id(301)),
  (pg_temp.sr_id(2102), pg_temp.sr_id(1), pg_temp.sr_id(2005), '2026-11-02', 100000, 'EUR', 'SR513 secret extra', pg_temp.sr_id(301));
INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id)
VALUES (pg_temp.sr_id(1), 'USD', 87.5, pg_temp.sr_id(301));
INSERT INTO platform_private.sales_register_targets(organization_id, report_month, manager_label, target_count)
VALUES (pg_temp.sr_id(1), '2026-10-01', NULL, 40), (pg_temp.sr_id(1), '2026-10-01', 'SR513 Alpha', 5);

-- Лиды. 3001 qualified (overdue step), 3002 new (nobody), 3003 amoCRM (step today), 3004 old, 3005 closed, 3006 test,
-- 3007 handed off, 3008 fresh, 3009 amoCRM closed without any recorded stage change. September (before the transfer day):
-- 3010 imported open test card without stage records, 3011 imported closed card moved on from a held meeting, 3012
-- imported closed card that stands on «qualified» without records.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
SELECT pg_temp.sr_id(3100 + n), pg_temp.sr_id(1), 'SR513 Fictional client ' || n,
  platform_private.normalize_person_name('SR513 Fictional client ' || n), '+9965505131' || lpad(n::TEXT, 2, '0'),
  platform_private.normalize_person_phone('+9965505131' || lpad(n::TEXT, 2, '0')), 'active'
FROM generate_series(1, 12) n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at, next_action_text, next_action_due_date, is_test)
SELECT pg_temp.sr_id(3000 + l.n), pg_temp.sr_id(1), pg_temp.sr_id(3100 + l.n),
  CASE WHEN l.owner IS NULL THEN NULL ELSE pg_temp.sr_id(l.owner) END, l.stage, l.source,
  l.lifecycle::platform.lead_lifecycle_state, l.created, l.created,
  CASE WHEN l.step IS NULL THEN NULL ELSE 'SR513 secret next step' END,
  CASE l.step WHEN 'overdue' THEN (SELECT today FROM sr_clock) - 1 WHEN 'today' THEN (SELECT today FROM sr_clock) END, l.test
FROM (VALUES
  (1, 302, 'qualified', 'whatsapp', 'open', TIMESTAMPTZ '2026-10-05 10:00+06', 'overdue', FALSE),
  (2, NULL::INTEGER, 'new', 'phone_call', 'open', TIMESTAMPTZ '2026-10-06 10:00+06', NULL, FALSE),
  (3, 303, 'meeting_scheduled', 'other', 'open', TIMESTAMPTZ '2026-10-07 10:00+06', 'today', FALSE),
  (4, 302, 'no_answer', 'whatsapp', 'open', TIMESTAMPTZ '2026-08-01 10:00+06', NULL, FALSE),
  (5, 302, 'new', 'whatsapp', 'disqualified', TIMESTAMPTZ '2026-10-08 10:00+06', NULL, FALSE),
  (6, 302, 'new', 'whatsapp', 'open', TIMESTAMPTZ '2026-10-09 10:00+06', NULL, TRUE),
  (7, 303, 'qualified', 'instagram', 'open', TIMESTAMPTZ '2026-10-10 10:00+06', NULL, FALSE),
  (8, 303, 'new', 'website', 'open', (SELECT now_at FROM sr_clock) - INTERVAL '1 day', NULL, FALSE),
  (9, 303, 'new', 'whatsapp', 'disqualified', TIMESTAMPTZ '2026-10-12 10:00+06', NULL, FALSE),
  (10, 303, 'new', 'other', 'open', TIMESTAMPTZ '2026-09-05 10:00+06', NULL, TRUE),
  (11, 303, 'no_answer', 'other', 'disqualified', TIMESTAMPTZ '2026-09-06 10:00+06', NULL, FALSE),
  (12, 303, 'qualified', 'other', 'disqualified', TIMESTAMPTZ '2026-09-07 10:00+06', NULL, FALSE))
  AS l(n, owner, stage, source, lifecycle, created, step, test);
-- 3003 и 3009 перенесены из amoCRM (дата карточки — дата сделки); у 3001 сделка дописана в уже существующую карточку:
-- он не перенесённый. Карточку 3002 завёл звонок с незнакомого номера. День переноса — 16.10: дописанная сделка (её
-- загрузили раньше) его не сдвигает.
INSERT INTO platform.external_identifiers(organization_id, source_system, external_object_type, external_identifier, observed_at,
  imported_at, lead_id)
VALUES (pg_temp.sr_id(1), 'amocrm', 'lead', 'sr513-amo-1', TIMESTAMPTZ '2026-10-07 10:00+06', TIMESTAMPTZ '2026-10-16 09:00+06',
    pg_temp.sr_id(3003)),
  (pg_temp.sr_id(1), 'amocrm', 'lead', 'sr513-amo-2', TIMESTAMPTZ '2026-10-01 10:00+06', TIMESTAMPTZ '2026-10-02 09:00+06',
    pg_temp.sr_id(3001)),
  (pg_temp.sr_id(1), 'amocrm', 'lead', 'sr513-amo-3', TIMESTAMPTZ '2026-10-12 10:00+06', TIMESTAMPTZ '2026-10-18 10:00+06',
    pg_temp.sr_id(3009)),
  (pg_temp.sr_id(1), 'amocrm', 'lead', 'sr513-amo-4', TIMESTAMPTZ '2026-09-05 10:00+06', TIMESTAMPTZ '2026-10-17 10:00+06',
    pg_temp.sr_id(3010)),
  (pg_temp.sr_id(1), 'amocrm', 'lead', 'sr513-amo-5', TIMESTAMPTZ '2026-09-06 10:00+06', TIMESTAMPTZ '2026-10-17 10:00+06',
    pg_temp.sr_id(3011)),
  (pg_temp.sr_id(1), 'amocrm', 'lead', 'sr513-amo-6', TIMESTAMPTZ '2026-09-07 10:00+06', TIMESTAMPTZ '2026-10-17 10:00+06',
    pg_temp.sr_id(3012)),
  (pg_temp.sr_id(1), 'beeline_pbx', 'call_lead', 'sr513-call-2', TIMESTAMPTZ '2026-10-06 10:00+06', NULL, pg_temp.sr_id(3002));
-- Подтверждённые смены этапа: квитанция и запись журнала с тем же request_id.
CREATE TEMP TABLE sr_moves(n INTEGER, lead INTEGER, from_stage TEXT, to_stage TEXT, at TIMESTAMPTZ);
INSERT INTO sr_moves VALUES (1, 3001, 'new', 'qualified', '2026-10-05 12:00+06'),
  (2, 3003, 'new', 'meeting_scheduled', '2026-10-08 12:00+06'), (3, 3007, 'new', 'qualified', '2026-10-11 12:00+06'),
  (4, 3005, 'new', 'meeting_completed', '2026-10-09 12:00+06'),
  (5, 3011, 'meeting_completed', 'no_answer', '2026-09-10 12:00+06');
INSERT INTO platform_private.sales_lead_workflow_receipts(request_id, organization_id, actor_membership_id, actor_profile_id,
  lead_id, expected_workflow_version, desired_stage_key, clear_next_action, resulting_workflow_version, result, created_at)
SELECT pg_temp.sr_id(3200 + m.n), pg_temp.sr_id(1), pg_temp.sr_id(302), pg_temp.sr_id(202), pg_temp.sr_id(m.lead), 1,
  m.to_stage, TRUE, 2, '{}'::JSONB, m.at FROM sr_moves m;
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id, created_at)
SELECT pg_temp.sr_id(1), 'system', 'sr513', 'lead.sales.workflow.changed', 'lead', pg_temp.sr_id(m.lead),
  jsonb_build_object('stage_key', m.from_stage), jsonb_build_object('stage_key', m.to_stage), 'synthetic',
  pg_temp.sr_id(3200 + m.n), m.at FROM sr_moves m;
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  after_state, reason, request_id, created_at)
VALUES (pg_temp.sr_id(1), 'system', 'sr513', 'lead.lifecycle.change', 'lead', pg_temp.sr_id(3005),
  '{"lifecycle":"closed","reason":"other"}', 'synthetic', pg_temp.sr_id(3300), '2026-10-20 12:00+06');
-- Сентябрьские закрытия: десять за одну минуту — пачка; девять за другую минуту и одно отдельное — нет.
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  after_state, reason, request_id, created_at)
SELECT pg_temp.sr_id(1), 'system', 'sr513', 'lead.lifecycle.change', 'lead', pg_temp.sr_id(3012),
  '{"lifecycle":"closed","reason":"other"}', 'synthetic', pg_temp.sr_id(3310 + k.n), k.at
FROM (SELECT g AS n, TIMESTAMPTZ '2026-09-15 12:00:00+06' + g * INTERVAL '1 second' AS at FROM generate_series(1, 10) g
  UNION ALL SELECT g, TIMESTAMPTZ '2026-09-17 09:00:00+06' + g * INTERVAL '1 second' FROM generate_series(11, 19) g
  UNION ALL SELECT 20, TIMESTAMPTZ '2026-09-16 10:00:00+06') k;
-- 3007 передан в сопровождение.
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  operational_stage, state, handoff_at, current_scope_id, current_scope_version, pipeline_stage, canonical_client_id, canonical_lead_id)
VALUES (pg_temp.sr_id(3400), pg_temp.sr_id(1), pg_temp.sr_id(303), 'synthetic:sr513:1', 'SR513 Fictional student',
  'contract_confirmed', 'pending', NULL, pg_temp.sr_id(401), 1, 'new', pg_temp.sr_id(3107), pg_temp.sr_id(3007));
INSERT INTO platform.sales_admissions_handoffs(organization_id, lead_id, client_id, student_case_id, source_key, handoff_mode,
  reason, actor_membership_id, actor_profile_id, admissions_owner_membership_id, gate_version, gate_state, workflow_version,
  sales_context, client_context, provenance, conversation_links, handed_off_at)
VALUES (pg_temp.sr_id(1), pg_temp.sr_id(3007), pg_temp.sr_id(3107), pg_temp.sr_id(3400), 'canonical-lead:' || pg_temp.sr_id(3007),
  'normal', 'synthetic', pg_temp.sr_id(303), pg_temp.sr_id(203), pg_temp.sr_id(301), 1, 'satisfied', 1, '{}', '{}', '[]', '[]',
  '2026-10-15 12:00+06');

-- Переписки: 1 ждёт 30 часов (лид 3001), 2 отвечена за 20 минут, 3 отвечена за 5 и снова ждёт, 4 уже студент, 5 куратора,
-- 6 ждёт 10 дней на закрытом лиде.
INSERT INTO platform_private.wazzup_channels(organization_id, channel_id, transport, phone_last4, phone_sha256, request_id)
VALUES (pg_temp.sr_id(1), pg_temp.sr_id(9001), 'whatsapp', '0513', repeat('b', 64), pg_temp.sr_id(9101));
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue,
  student_case_id, current_curator_membership_id, subject, current_scope_id, current_scope_version,
  created_from_webhook_event_id, canonical_client_id, canonical_lead_id, sales_authority_source, wazzup_channel_id,
  amocrm_account_id, amocrm_lead_id, amocrm_contact_id)
SELECT pg_temp.sr_id(4000 + c.n), pg_temp.sr_id(1), pg_temp.sr_id(301),
  CASE WHEN c.n = 5 THEN 'curator' ELSE 'sales' END::platform.communication_queue,
  CASE WHEN c.n = 5 THEN pg_temp.sr_id(3400) END, CASE WHEN c.n = 5 THEN pg_temp.sr_id(303) END, 'SR513 chat ' || c.n,
  pg_temp.sr_id(401), 1, pg_temp.sr_id(4100 + c.n), pg_temp.sr_id(3100 + c.lead), pg_temp.sr_id(3000 + c.lead),
  CASE WHEN c.n = 5 THEN 'provider_linked' ELSE 'platform_intake' END, pg_temp.sr_id(9001),
  CASE WHEN c.n = 5 THEN 513 END, CASE WHEN c.n = 5 THEN 5130005 END, CASE WHEN c.n = 5 THEN 5139005 END
FROM (VALUES (1, 1), (2, 2), (3, 3), (4, 7), (5, 8), (6, 5), (7, 6)) AS c(n, lead);
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction,
  body_text, language, source_webhook_event_id, created_at, message_identity_source)
SELECT pg_temp.sr_id(5000 + m.ord), pg_temp.sr_id(1), pg_temp.sr_id(4000 + m.chat), pg_temp.sr_id(9999),
  m.direction::platform.communication_direction, 'SR513 secret message ' || m.ord, 'ru', pg_temp.sr_id(5100 + m.ord), m.at,
  'private_waha_history_binding'
FROM (VALUES
  (1, 1, 'inbound', (SELECT now_at FROM sr_clock) - INTERVAL '30 hours'),
  (2, 2, 'inbound', TIMESTAMPTZ '2026-10-05 10:00+06'), (3, 2, 'outbound', TIMESTAMPTZ '2026-10-05 10:20+06'),
  (4, 3, 'inbound', TIMESTAMPTZ '2026-10-06 10:00+06'), (5, 3, 'outbound', TIMESTAMPTZ '2026-10-06 10:05+06'),
  (6, 3, 'inbound', (SELECT now_at FROM sr_clock) - INTERVAL '10 minutes'),
  (7, 4, 'outbound', TIMESTAMPTZ '2026-10-07 10:00+06'), (8, 4, 'inbound', (SELECT now_at FROM sr_clock) - INTERVAL '2 hours'),
  (9, 5, 'inbound', TIMESTAMPTZ '2026-10-07 10:00+06'),
  (11, 7, 'inbound', TIMESTAMPTZ '2026-10-08 10:00+06'), (12, 7, 'outbound', TIMESTAMPTZ '2026-10-08 11:00+06'),
  (10, 6, 'inbound', (SELECT now_at FROM sr_clock) - INTERVAL '10 days'))
  AS m(ord, chat, direction, at);

-- B2B (514): лид 3013 закрыт кнопкой «Это партнёр» — его нет ни в когорте, ни в закрытых. Чат 4008 привязан к партнёру:
-- в «Ждут» он есть (как на экране), а в скорости первого ответа продаж его нет.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
SELECT pg_temp.sr_id(3100 + n), pg_temp.sr_id(1), 'SR513 Fictional contact ' || n,
  platform_private.normalize_person_name('SR513 Fictional contact ' || n), '+9965505131' || lpad(n::TEXT, 2, '0'),
  platform_private.normalize_person_phone('+9965505131' || lpad(n::TEXT, 2, '0')), 'active'
FROM generate_series(13, 14) n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at, is_test)
VALUES (pg_temp.sr_id(3013), pg_temp.sr_id(1), pg_temp.sr_id(3113), pg_temp.sr_id(302), 'new', 'whatsapp', 'disqualified',
  '2026-10-13 10:00+06', '2026-10-13 10:00+06', FALSE);
INSERT INTO platform_private.b2b_partners(id, organization_id, name, name_key, kind, source)
VALUES (pg_temp.sr_id(3500), pg_temp.sr_id(1), 'SR513 Fictional school', 'sr513 fictional school', 'school', 'manual');
INSERT INTO platform_private.b2b_closed_leads(organization_id, lead_id, partner_id, closed_at)
VALUES (pg_temp.sr_id(1), pg_temp.sr_id(3013), pg_temp.sr_id(3500), '2026-10-14 12:00+06');
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  after_state, reason, request_id, created_at)
VALUES (pg_temp.sr_id(1), 'system', 'sr513', 'lead.lifecycle.change', 'lead', pg_temp.sr_id(3013),
  '{"lifecycle":"closed","reason":"other"}', 'synthetic', pg_temp.sr_id(3340), '2026-10-14 12:00+06');
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject,
  current_scope_id, current_scope_version, created_from_webhook_event_id, canonical_client_id, sales_authority_source,
  wazzup_channel_id)
VALUES (pg_temp.sr_id(4008), pg_temp.sr_id(1), pg_temp.sr_id(301), 'sales', 'SR513 chat 8', pg_temp.sr_id(401), 1,
  pg_temp.sr_id(4108), pg_temp.sr_id(3114), 'platform_intake', pg_temp.sr_id(9001));
INSERT INTO platform_private.b2b_partner_conversations(organization_id, conversation_id, partner_id, linked_by)
VALUES (pg_temp.sr_id(1), pg_temp.sr_id(4008), pg_temp.sr_id(3500), 'staff');
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction,
  body_text, language, source_webhook_event_id, created_at, message_identity_source)
SELECT pg_temp.sr_id(5000 + m.ord), pg_temp.sr_id(1), pg_temp.sr_id(4008), pg_temp.sr_id(9999),
  m.direction::platform.communication_direction, 'SR513 secret message ' || m.ord, 'ru', pg_temp.sr_id(5100 + m.ord), m.at,
  'private_waha_history_binding'
FROM (VALUES (13, 'inbound', TIMESTAMPTZ '2026-10-09 15:00+06'), (14, 'outbound', TIMESTAMPTZ '2026-10-09 15:10+06'),
  (15, 'inbound', (SELECT now_at FROM sr_clock) - INTERVAL '2 hours')) AS m(ord, direction, at);

-- Звонки: пропущенный без перезвона и отвеченный исходящий.
INSERT INTO platform_private.telephony_settings(organization_id, ui_enabled, working_days, work_from, work_to)
VALUES (pg_temp.sr_id(1), TRUE, '{1,2,3,4,5,6,7}', '00:00', '23:59');
INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, state, outcome, outcome_source,
  started_at, answered_at, ended_at, talk_seconds, client_phone, client_id, lead_id, membership_id, match_state, created_via)
VALUES
  (pg_temp.sr_id(6001), pg_temp.sr_id(1), 'sr513-1', 'in', 'ended', 'missed', 'webhook', '2026-10-06 11:00+06', NULL,
    '2026-10-06 11:01+06', 0, '+996550513101', pg_temp.sr_id(3101), pg_temp.sr_id(3001), NULL, 'matched', 'webhook'),
  (pg_temp.sr_id(6002), pg_temp.sr_id(1), 'sr513-2', 'out', 'ended', 'answered', 'webhook', '2026-10-06 12:00+06',
    '2026-10-06 12:00:10+06', '2026-10-06 12:05+06', 290, '+996550513102', pg_temp.sr_id(3102), pg_temp.sr_id(3002),
    pg_temp.sr_id(302), 'matched', 'webhook');
-- У исходящего есть нога сотрудника, у входящего — ни одной: он «без сотрудника».
INSERT INTO platform_private.telephony_call_legs(organization_id, call_id, pbx_user, membership_id, state, leg_started_at,
  leg_start_source, talk_seconds)
VALUES (pg_temp.sr_id(1), pg_temp.sr_id(6002), 'sr513-seller', pg_temp.sr_id(302), 'completed', '2026-10-06 12:00+06',
  'history', 290);

-- Лид 3002 интересуется Европой; чат 7 — тестового лида.
UPDATE platform.leads SET interest_direction = 'EU' WHERE id = pg_temp.sr_id(3002);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. sales_report: rows of the screen, without personal data.
-- ---------------------------------------------------------------------------
SELECT pg_temp.sr_tool('sales_report', 'director', '{"from_month":"2026-09","to_month":"2026-10"}') AS sr_sales \gset
SELECT pg_temp.sr_assert((SELECT array_agg(x ->> 'id' ORDER BY x ->> 'id')
    FROM jsonb_array_elements(:'sr_sales'::JSONB #> '{ok,rows}') x)
  = ARRAY[pg_temp.sr_id(2001)::TEXT, pg_temp.sr_id(2002)::TEXT], 'sales_report rows: ' || :'sr_sales');
SELECT pg_temp.sr_assert((:'sr_sales'::JSONB #>> '{ok,undated}')::INTEGER = 1
  AND :'sr_sales'::JSONB #> '{ok,targets}'
    = '[{"month":"2026-10","manager_label":null,"target":40},{"month":"2026-10","manager_label":"SR513 Alpha","target":5}]'::JSONB
  AND :'sr_sales'::JSONB #> '{ok,managers}' = jsonb_build_object(platform_private.sales_manager_label_key('SR513 Alpha'), 'SR513 Alpha',
    platform_private.sales_manager_label_key('SR513 Beta'), 'SR513 Beta')
  AND :'sr_sales'::JSONB #>> '{ok,rates,0,kgs_per_unit}' ~ '^87\.5'
  AND :'sr_sales'::JSONB #>> '{ok,group_by}' = 'month', 'sales_report summary: ' || :'sr_sales');
SELECT pg_temp.sr_assert(:'sr_sales' !~ 'secret' AND :'sr_sales' !~ 'Fictional applicant' AND :'sr_sales' !~ 'Fictional parent'
  AND :'sr_sales' !~ '99655051', 'sales_report leaks personal data: ' || :'sr_sales');
-- Те же ключи, что у строки страницы: разбор в приложении строгий.
SELECT pg_temp.sr_assert((SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(x) k)
    = (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(platform_private.sales_register_row_v4(r)) k))
    FROM jsonb_array_elements(:'sr_sales'::JSONB #> '{ok,rows}') x
    JOIN platform_private.sales_register r ON r.id = (x ->> 'id')::UUID), 'sales_report row keys differ from the screen row');
-- Отбор тот же, что у «Отчёта продаж» за год, и то же число продаж, что у «Главной».
SELECT pg_temp.sr_call('authenticated', :'sr_admin', format(
  'platform.read_sales_register_v6(%L::UUID, 2026)', pg_temp.sr_id(1))) AS sr_screen \gset
SELECT pg_temp.sr_tool('sales_report', 'director', '{"from_month":"2026-01","to_month":"2026-12","group_by":"manager"}') AS sr_year \gset
SELECT pg_temp.sr_assert(:'sr_screen'::JSONB ? 'ok'
  AND (SELECT array_agg(x ->> 'id' ORDER BY x ->> 'id') FROM jsonb_array_elements(:'sr_screen'::JSONB #> '{ok,rows}') x)
    = (SELECT array_agg(x ->> 'id' ORDER BY x ->> 'id') FROM jsonb_array_elements(:'sr_year'::JSONB #> '{ok,rows}') x),
  'sales_report year differs from the screen: ' || :'sr_screen');
-- Текст «стоимости» и «оплаты» не выходит из базы, но его пустота остаётся: от неё зависит долг.
SELECT pg_temp.sr_assert((SELECT bool_and(x ->> 'paid_raw' IN ('', '—') AND x ->> 'service_cost_raw' IN ('', '—'))
    AND bool_or(x ->> 'id' = pg_temp.sr_id(2005)::TEXT AND x ->> 'paid_raw' = '—' AND x -> 'paid_minor' = 'null'::JSONB)
    FROM jsonb_array_elements(:'sr_year'::JSONB #> '{ok,rows}') x), 'raw money text: ' || :'sr_year');
SELECT pg_temp.sr_call('authenticated', :'sr_admin', format(
  'platform.staff_sales_count_v1(%L::UUID, ''2026-01-01'', ''2026-12-31'')', pg_temp.sr_id(1))) AS sr_count \gset
SELECT pg_temp.sr_assert((SELECT count(*) FROM jsonb_array_elements(:'sr_year'::JSONB #> '{ok,rows}') x
    WHERE x -> 'withdrawal' = 'null'::JSONB)::TEXT = :'sr_count'::JSONB #>> '{ok,sales}',
  'sales count differs from the dashboard: ' || :'sr_count');

-- Отчёт за неделю: только договоры с датой продажи в этих числах; числа вне месяцев отклоняются.
SELECT pg_temp.sr_tool('sales_report', 'director', '{"from_month":"2026-10","signed_from":"2026-10-01","signed_to":"2026-10-02"}')
  AS sr_week \gset
SELECT pg_temp.sr_assert((SELECT array_agg(x ->> 'id') FROM jsonb_array_elements(:'sr_week'::JSONB #> '{ok,rows}') x)
    = ARRAY[pg_temp.sr_id(2002)::TEXT]
  AND :'sr_week'::JSONB #>> '{ok,signed_to}' = '2026-10-02'
  AND pg_temp.sr_tool('sales_report', 'director', '{"from_month":"2026-10","signed_from":"2026-09-30"}') ->> 'error' = '22023'
  AND pg_temp.sr_tool('sales_report', 'director', '{"from_month":"2026-10","signed_to":"2026-11-01"}') ->> 'error' = '22023',
  'sales_report signed period: ' || :'sr_week');

-- «Получено за месяц» по месяцам периода = «Отчёты» → «Главное» (сентябрь: первая оплата и доплата; октябрь: отказ
-- тоже полученные деньги, как на экране).
SELECT pg_temp.sr_assert((SELECT jsonb_agg(jsonb_build_object('month', '2026-' || lpad(m.month::TEXT, 2, '0'),
      'currency', t ->> 'currency', 'amount', pg_temp.sr_money(t ->> 'received_minor'),
      'students', (t ->> 'student_count')::BIGINT) ORDER BY m.month, t ->> 'currency')
    FROM (VALUES (9), (10)) AS m(month)
    CROSS JOIN LATERAL jsonb_array_elements(pg_temp.sr_call('authenticated', :'sr_admin', format(
      'platform.reports_month_received_v1(%L::UUID, 2026, %s)', pg_temp.sr_id(1), m.month)) #> '{ok,totals}') AS t)
  = :'sr_sales'::JSONB #> '{ok,received}'
  AND :'sr_sales'::JSONB #> '{ok,received}' = '[{"month":"2026-09","currency":"USD","amount":"1100.00","students":1},
    {"month":"2026-10","currency":"USD","amount":"500.00","students":1}]'::JSONB,
  'received money differs from «Отчёты»: ' || :'sr_sales');

-- ---------------------------------------------------------------------------
-- 2. student_debts = «Долги студентов».
-- ---------------------------------------------------------------------------
SELECT pg_temp.sr_call('authenticated', :'sr_admin', format('platform.student_debts_v2(%L::UUID)', pg_temp.sr_id(1))) AS sr_debts_screen \gset
SELECT pg_temp.sr_tool('student_debts', 'director', '{"limit":1}') AS sr_debts \gset
SELECT pg_temp.sr_assert(jsonb_array_length(:'sr_debts_screen'::JSONB #> '{ok,totals}') > 0
  AND (SELECT jsonb_agg(jsonb_build_object('currency', x ->> 'currency', 'students', (x ->> 'row_count')::BIGINT,
      'cost', pg_temp.sr_money(x ->> 'cost_minor'), 'paid', pg_temp.sr_money(x ->> 'paid_minor'),
      'debt', pg_temp.sr_money(x ->> 'debt_minor')) ORDER BY x ->> 'currency')
    FROM jsonb_array_elements(:'sr_debts_screen'::JSONB #> '{ok,totals}') x) = :'sr_debts'::JSONB #> '{ok,totals}'
  AND :'sr_debts'::JSONB #>> '{ok,students_with_debt}' = :'sr_debts_screen'::JSONB #>> '{ok,row_count}',
  'student_debts differs from the screen: ' || :'sr_debts' || ' vs ' || :'sr_debts_screen');
-- Итоги по менеджерам складываются в итоги по валютам: ничего не потеряно и не посчитано дважды.
SELECT pg_temp.sr_assert((SELECT bool_and(t.x ->> 'debt' = pg_temp.sr_money(m.debt::TEXT) AND (t.x ->> 'students')::BIGINT = m.students)
    FROM jsonb_array_elements(:'sr_debts'::JSONB #> '{ok,totals}') t(x)
    LEFT JOIN (SELECT y ->> 'currency' AS currency, sum((y ->> 'students')::BIGINT) AS students,
        sum(replace(y ->> 'debt', '.', '')::BIGINT) AS debt
      FROM jsonb_array_elements(:'sr_debts'::JSONB #> '{ok,by_manager}') y GROUP BY 1) m ON m.currency = t.x ->> 'currency')
  AND (SELECT bool_and(y ->> 'manager' LIKE 'SR513 %') FROM jsonb_array_elements(:'sr_debts'::JSONB #> '{ok,by_manager}') y),
  'debts by manager: ' || :'sr_debts');
-- «sr513  alpha.» и «SR513 Alpha» — один менеджер, как в «Отчёте продаж».
SELECT pg_temp.sr_assert((SELECT count(*) = 1 AND bool_and((y ->> 'students')::BIGINT = 2)
    FROM jsonb_array_elements(:'sr_debts'::JSONB #> '{ok,by_manager}') y
    WHERE y ->> 'currency' = 'USD' AND y ->> 'manager' = 'SR513 Alpha'), 'one manager under two spellings: ' || :'sr_debts');
SELECT pg_temp.sr_assert((SELECT count(*) = count(DISTINCT x ->> 'currency') AND bool_and(x ->> 'manager' LIKE 'SR513 %')
    FROM jsonb_array_elements(:'sr_debts'::JSONB #> '{ok,largest}') x), 'largest debts: one per currency with its manager: ' || :'sr_debts');

-- ---------------------------------------------------------------------------
-- 3. funnel_stats.
-- ---------------------------------------------------------------------------
SELECT pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-10-01","to":"2026-10-31"}') AS sr_funnel \gset
SELECT pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-10-01","to":"2026-10-31","direction":"EUROPE"}') AS sr_europe \gset
-- Отбор по источнику совпадает с by_source: у перенесённых он previous_crm, и в свой прежний «other» они не попадают.
SELECT pg_temp.sr_assert(
  pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-10-01","to":"2026-10-31","source":"previous_crm"}')
    #>> '{ok,cohort,leads}' = '2'
  AND pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-10-01","to":"2026-10-31","source":"other"}')
    #>> '{ok,cohort,with_calls,leads}' = '0'
  AND pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-10-01","to":"2026-10-31","source":"whatsapp"}')
    #>> '{ok,cohort,leads}' = '3',
  'source filter');
SELECT pg_temp.sr_assert(:'sr_europe'::JSONB #>> '{ok,cohort,with_calls,leads}' = '1'
  AND :'sr_europe'::JSONB #>> '{ok,cohort,from_calls,leads}' = '1'
  AND :'sr_europe'::JSONB #>> '{ok,cohort,leads}' = '0', 'europe leads: ' || :'sr_europe');
-- Когорта — «Маркетинг» (485): перенесённые (3003, 3009) в главных числах и отдельной строкой внутри них; вне итога только
-- карточка телефонии (3002); тестовые входят (3006); передача без отметки встречи — не встреча (3007).
SELECT pg_temp.sr_assert((:'sr_funnel'::JSONB #> '{ok,cohort}') - 'rule'
  = '{"leads":6,"qualified":3,"meeting":2,"met":1,"handed":1,
      "of_them_from_previous_crm":{"leads":2,"qualified":1,"meeting":1,"met":0,"handed":0,"closed_without_history":1},
      "from_calls":{"leads":1,"qualified":0,"meeting":0,"met":0,"handed":0},
      "with_calls":{"leads":7,"qualified":3,"meeting":2,"met":1,"handed":1}}'::JSONB, 'funnel cohort: ' || :'sr_funnel');
SELECT pg_temp.sr_assert(:'sr_funnel'::JSONB #> '{ok,by_source}'
    = '[{"source":"whatsapp","leads":3,"qualified":1,"meeting":1,"met":1,"handed":0},
        {"source":"previous_crm","leads":2,"qualified":1,"meeting":1,"met":0,"handed":0},
        {"source":"instagram","leads":1,"qualified":1,"meeting":0,"met":0,"handed":1}]'::JSONB
  AND :'sr_funnel'::JSONB #> '{ok,by_stage}'
    = '[{"stage":"closed","count":2},{"stage":"handed_off","count":1},{"stage":"meeting_scheduled","count":1},
        {"stage":"new","count":1},{"stage":"qualified","count":1}]'::JSONB,
  'funnel cohort by source and stage: ' || :'sr_funnel');
SELECT pg_temp.sr_assert(:'sr_funnel'::JSONB #> '{ok,stage_entries}'
    = '[{"stage":"qualified","leads":2},{"stage":"meeting_completed","leads":1},{"stage":"meeting_scheduled","leads":1}]'::JSONB
  AND :'sr_funnel'::JSONB #> '{ok,closed}'
    = '{"count":1,"by_reason":{"other":1},"largest_day":{"date":"2026-10-20","count":1},"bulk":null}'::JSONB,
  'funnel period: ' || :'sr_funnel');
-- Сверка: with_calls — это «Маркетинг» на тех же данных (за октябрь и за весь набор), главные числа и карточки телефонии
-- в сумме дают with_calls, а перенесённые входят в главные числа.
SELECT pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-08-01","to":"2026-12-31"}') AS sr_wide \gset
SELECT pg_temp.sr_assert((SELECT bool_and((f.answer #> '{ok,cohort,with_calls}') - 'meeting' - 'met'
      = (SELECT jsonb_build_object('leads', count(*), 'qualified', count(*) FILTER (WHERE m.qualified),
            'handed', count(*) FILTER (WHERE m.handed_off))
          FROM platform_private.marketing_cohort(pg_temp.sr_id(1), f.from_day, f.to_day) AS m)
    AND (SELECT bool_and((f.answer #>> ARRAY['ok','cohort',k])::INTEGER + (f.answer #>> ARRAY['ok','cohort','from_calls',k])::INTEGER
            = (f.answer #>> ARRAY['ok','cohort','with_calls',k])::INTEGER
          AND (f.answer #>> ARRAY['ok','cohort','of_them_from_previous_crm',k])::INTEGER <= (f.answer #>> ARRAY['ok','cohort',k])::INTEGER)
        FROM unnest(ARRAY['leads','qualified','meeting','met','handed']) AS k))
  FROM (VALUES (:'sr_funnel'::JSONB, DATE '2026-10-01', DATE '2026-10-31'),
      (:'sr_wide'::JSONB, DATE '2026-08-01', DATE '2026-12-31')) AS f(answer, from_day, to_day)),
  'funnel differs from «Маркетинг»: ' || :'sr_funnel' || :'sr_wide');
-- Период с днями до переноса помечен неполным; со дня переноса пометки нет.
SELECT pg_temp.sr_assert(:'sr_funnel'::JSONB #>> '{ok,incomplete_history,complete_from}' = '2026-10-16'
  AND :'sr_funnel'::JSONB #>> '{ok,incomplete_history,note}' LIKE 'Обращения до 16.10.2026 неполные:%'
  AND pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-10-15","to":"2026-10-31"}')
    #>> '{ok,incomplete_history,complete_from}' = '2026-10-16'
  AND pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-10-16","to":"2026-10-31"}') #>> '{ok,incomplete_history}' IS NULL,
  'incomplete history: ' || :'sr_funnel');
-- Сентябрь — только перенесённые: встреча видна и по переходу из неё; «закрыт без записей» — не открытый, не с записью и
-- не считающийся квалифицированным.
SELECT pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-09-01","to":"2026-09-30"}') AS sr_september \gset
SELECT pg_temp.sr_assert((:'sr_september'::JSONB #> '{ok,cohort}') - 'rule'
    = '{"leads":3,"qualified":1,"meeting":1,"met":1,"handed":0,
        "of_them_from_previous_crm":{"leads":3,"qualified":1,"meeting":1,"met":1,"handed":0,"closed_without_history":0},
        "from_calls":{"leads":0,"qualified":0,"meeting":0,"met":0,"handed":0},
        "with_calls":{"leads":3,"qualified":1,"meeting":1,"met":1,"handed":0}}'::JSONB
  AND :'sr_september'::JSONB #> '{ok,by_source}'
    = '[{"source":"previous_crm","leads":3,"qualified":1,"meeting":1,"met":1,"handed":0}]'::JSONB,
  'imported only: ' || :'sr_september');
SELECT pg_temp.sr_assert((:'sr_september'::JSONB #> '{ok,closed,bulk}') - 'note' = '{"count":10,"days":["2026-09-15"]}'::JSONB
  AND :'sr_september'::JSONB #>> '{ok,closed,count}' = '20' AND :'sr_september'::JSONB #>> '{ok,closed,bulk,note}' LIKE 'Закрыты пачками%',
  'bulk closings: ' || :'sr_september');
SELECT pg_temp.sr_assert((:'sr_funnel'::JSONB #> '{ok,open_now}') - 'by_stage' - 'rule' - 'follow_up' - 'follow_up_rule'
  = '{"total":5,"unassigned":1,"overdue_step":1,"due_today":1,"no_step":3}'::JSONB
  AND :'sr_funnel'::JSONB #>> '{ok,stuck,count}' = '4' AND :'sr_funnel'::JSONB #>> '{ok,stuck,open_total}' = '5'
  AND :'sr_funnel'::JSONB #>> '{ok,stuck,without_recorded_movement}' = '2'
  AND :'sr_funnel'::JSONB #>> '{ok,stuck,oldest,0,lead_id}' = pg_temp.sr_id(3004)::TEXT, 'funnel open now: ' || :'sr_funnel');
-- Лид первого этапа без ответственного — «Неразобранное», а не «Лид распределён».
SELECT pg_temp.sr_assert(:'sr_funnel'::JSONB #> '{ok,open_now,by_stage}'
    = '[{"stage":"meeting_scheduled","count":1},{"stage":"new","count":1},{"stage":"no_answer","count":1},
        {"stage":"qualified","count":1},{"stage":"unsorted","count":1}]'::JSONB, 'open by stage: ' || :'sr_funnel');
-- Кого догонять: сегодняшний шаг (3003) раньше просроченного (3001); тестовый и переданный куратору не входят.
SELECT pg_temp.sr_assert((SELECT jsonb_agg(jsonb_build_array(x ->> 'lead_id', x ->> 'name', x ->> 'owner', x ->> 'stage'))
    FROM jsonb_array_elements(:'sr_funnel'::JSONB #> '{ok,open_now,follow_up}') x)
  = jsonb_build_array(
    jsonb_build_array(pg_temp.sr_id(3003), 'SR513 Fictional client 3', 'SR513 Seller Two', 'meeting_scheduled'),
    jsonb_build_array(pg_temp.sr_id(3001), 'SR513 Fictional client 1', 'SR513 Seller One', 'qualified')),
  'follow up: ' || :'sr_funnel');
-- Двадцать один просроченный у одного не вытесняет чужих: у него остаются двадцать.
SAVEPOINT sr_many_overdue;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
SELECT pg_temp.sr_id(3100 + n), pg_temp.sr_id(1), 'SR513 Fictional client ' || n,
  platform_private.normalize_person_name('SR513 Fictional client ' || n), '+9965505131' || lpad(n::TEXT, 2, '0'),
  platform_private.normalize_person_phone('+9965505131' || lpad(n::TEXT, 2, '0')), 'active'
FROM generate_series(21, 40) n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at, next_action_text, next_action_due_date, is_test)
SELECT pg_temp.sr_id(3000 + n), pg_temp.sr_id(1), pg_temp.sr_id(3100 + n), pg_temp.sr_id(302), 'new', 'whatsapp', 'open',
  TIMESTAMPTZ '2026-10-11 10:00+06', TIMESTAMPTZ '2026-10-11 10:00+06', 'SR513 secret next step',
  (SELECT today FROM sr_clock) - 30, FALSE
FROM generate_series(21, 40) n;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.sr_tool('funnel_stats', 'director', '{"from":"2026-10-01","to":"2026-10-31"}') AS sr_many \gset
SELECT pg_temp.sr_assert((SELECT count(*) = 21 AND count(*) FILTER (WHERE x ->> 'owner' = 'SR513 Seller One') = 20
      AND count(*) FILTER (WHERE x ->> 'lead_id' = pg_temp.sr_id(3003)::TEXT) = 1
    FROM jsonb_array_elements(:'sr_many'::JSONB #> '{ok,open_now,follow_up}') x)
  AND :'sr_many'::JSONB #>> '{ok,open_now,overdue_step}' = '21', 'follow-up per owner: ' || :'sr_many');
ROLLBACK TO SAVEPOINT sr_many_overdue;
SELECT pg_temp.sr_assert((SELECT jsonb_object_agg(x ->> 'owner', jsonb_build_array(x -> 'cohort', x -> 'open', x -> 'stuck',
      x -> 'overdue_step', x -> 'no_step', x -> 'moved_leads', x -> 'qualified_entries', x -> 'meetings_scheduled',
      x -> 'meetings_done'))
    FROM jsonb_array_elements(:'sr_funnel'::JSONB #> '{ok,by_owner}') x)
  = '{"SR513 Seller One":[{"leads":3,"qualified":1,"meeting":1,"met":1,"handed":0},2,2,1,1,2,1,0,1],
      "SR513 Seller Two":[{"leads":3,"qualified":2,"meeting":1,"met":0,"handed":1},2,1,0,1,2,1,1,0],
      "Без ответственного":[{"leads":0,"qualified":0,"meeting":0,"met":0,"handed":0},1,1,0,1,0,0,0,0]}'::JSONB,
  'funnel by owner: ' || :'sr_funnel');

-- ---------------------------------------------------------------------------
-- 4. sales_activity: «Ждут» and «Звонки».
-- ---------------------------------------------------------------------------
SELECT pg_temp.sr_tool('sales_activity', 'director', '{"from":"2026-10-01","to":"2026-10-31"}') AS sr_activity \gset
SELECT pg_temp.sr_call('authenticated', :'sr_admin', format('platform.staff_waiting_chats_v1(%L::UUID)', pg_temp.sr_id(1))) AS sr_waiting \gset
SELECT pg_temp.sr_assert((SELECT count(*) FROM jsonb_array_elements(:'sr_waiting'::JSONB #> '{ok,chats}') c WHERE c ->> 'section' = 'sales')
    = (:'sr_activity'::JSONB #>> '{ok,waiting_chats,total}')::BIGINT
  AND (:'sr_activity'::JSONB #>> '{ok,waiting_chats,total}')::INTEGER = 4
  AND :'sr_activity'::JSONB #>> '{ok,waiting_chats,b2b_partner_chats}' = '1', 'waiting chats differ from «Ждут»: ' || :'sr_waiting' || :'sr_activity');
SELECT pg_temp.sr_assert(:'sr_activity'::JSONB #> '{ok,waiting_chats,by_age}'
    = '{"under_1h":1,"from_1h_to_24h":1,"from_1d_to_3d":1,"from_3d_to_7d":0,"over_7d":1}'::JSONB
  AND :'sr_activity'::JSONB #>> '{ok,waiting_chats,on_closed_leads}' = '1'
  AND :'sr_activity'::JSONB #>> '{ok,waiting_chats,longest_waiting_this_week,0,conversation_id}' = pg_temp.sr_id(4001)::TEXT
  AND jsonb_array_length(:'sr_activity'::JSONB #> '{ok,waiting_chats,longest_waiting_this_week}') = 3, 'waiting ages: ' || :'sr_activity');
SELECT pg_temp.sr_assert(:'sr_activity'::JSONB #>> '{ok,first_reply,new_chats}' = '2'
  AND :'sr_activity'::JSONB #>> '{ok,first_reply,answered}' = '2' AND :'sr_activity'::JSONB #>> '{ok,first_reply,median_minutes}' = '13'
  AND :'sr_activity'::JSONB #> '{ok,first_reply,answered_within}' = '{"within_15m":1,"within_1h":2,"within_1_work_day":2,"longer":0}'::JSONB,
  'first reply: ' || :'sr_activity');
SELECT pg_temp.sr_call('authenticated', :'sr_admin', format(
  'platform.telephony_report_v1(%L::UUID, ''2026-10-01'', ''2026-10-31'')', pg_temp.sr_id(1))) AS sr_calls \gset
SELECT pg_temp.sr_assert((:'sr_calls'::JSONB -> 'ok') - 'missedList' - 'missedMore'
    = (:'sr_activity'::JSONB #> '{ok,calls}') - 'missed_without_callback' - 'missed_without_callback_total' - 'rule'
      - 'without_staff'
  AND :'sr_activity'::JSONB #> '{ok,calls,without_staff}' = '{"in":1,"out":0}'::JSONB
  AND jsonb_array_length(:'sr_activity'::JSONB #> '{ok,calls,missed_without_callback}') = 1
  AND :'sr_activity'::JSONB #>> '{ok,calls,missed_without_callback_total}' = '1'
  AND :'sr_activity'::JSONB #>> '{ok,calls,missed_without_callback,0,lead_id}' = pg_temp.sr_id(3001)::TEXT
  AND :'sr_activity' !~ '99655051' AND :'sr_activity' !~ 'secret', 'calls differ from «Звонки»: ' || :'sr_calls' || :'sr_activity');
-- Пропущенных без перезвона больше, чем помещается в список (ещё 21): названы 20 самых свежих, всего — все 22. И два
-- новых чата с ответом через три часа и через двое суток: корзины накопительные, «за час» включает «за 15 минут».
SAVEPOINT sr_many_more;
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, state, outcome, outcome_source,
  started_at, answered_at, ended_at, talk_seconds, client_phone, client_id, lead_id, membership_id, match_state, created_via)
SELECT pg_temp.sr_id(6100 + k.n), pg_temp.sr_id(1), 'sr513-many-' || k.n, 'in', 'ended', 'missed', 'webhook', k.at, NULL,
  k.at, 0, '+9965505132' || lpad(k.n::TEXT, 2, '0'), NULL, NULL, NULL, 'unmatched', 'webhook'
FROM (SELECT g AS n, TIMESTAMPTZ '2026-10-20 09:00+06' + g * INTERVAL '1 minute' AS at FROM generate_series(1, 21) g) AS k;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
SELECT pg_temp.sr_id(3100 + n), pg_temp.sr_id(1), 'SR513 Fictional contact ' || n,
  platform_private.normalize_person_name('SR513 Fictional contact ' || n), '+9965505131' || lpad(n::TEXT, 2, '0'),
  platform_private.normalize_person_phone('+9965505131' || lpad(n::TEXT, 2, '0')), 'active'
FROM generate_series(15, 16) n;
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject,
  current_scope_id, current_scope_version, created_from_webhook_event_id, canonical_client_id, sales_authority_source,
  wazzup_channel_id)
SELECT pg_temp.sr_id(4000 + n), pg_temp.sr_id(1), pg_temp.sr_id(301), 'sales', 'SR513 chat ' || n, pg_temp.sr_id(401), 1,
  pg_temp.sr_id(4100 + n), pg_temp.sr_id(3106 + n), 'platform_intake', pg_temp.sr_id(9001)
FROM generate_series(9, 10) n;
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction,
  body_text, language, source_webhook_event_id, created_at, message_identity_source)
SELECT pg_temp.sr_id(5000 + m.ord), pg_temp.sr_id(1), pg_temp.sr_id(4000 + m.chat), pg_temp.sr_id(9999),
  m.direction::platform.communication_direction, 'SR513 secret message ' || m.ord, 'ru', pg_temp.sr_id(5100 + m.ord), m.at,
  'private_waha_history_binding'
FROM (VALUES (21, 9, 'inbound', TIMESTAMPTZ '2026-10-10 10:00+06'), (22, 9, 'outbound', TIMESTAMPTZ '2026-10-10 13:00+06'),
  (23, 10, 'inbound', TIMESTAMPTZ '2026-10-11 10:00+06'), (24, 10, 'outbound', TIMESTAMPTZ '2026-10-13 10:00+06'))
  AS m(ord, chat, direction, at);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.sr_tool('sales_activity', 'director', '{"from":"2026-10-01","to":"2026-10-31"}') AS sr_more \gset
SELECT pg_temp.sr_assert(:'sr_more'::JSONB #>> '{ok,calls,missed_without_callback_total}' = '22'
  AND jsonb_array_length(:'sr_more'::JSONB #> '{ok,calls,missed_without_callback}') = 20
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'sr_more'::JSONB #> '{ok,calls,missed_without_callback}') x
    WHERE x ->> 'lead_id' = pg_temp.sr_id(3001)::TEXT)
  AND :'sr_more'::JSONB #> '{ok,first_reply,answered_within}'
    = '{"within_15m":1,"within_1h":2,"within_1_work_day":3,"longer":1}'::JSONB, 'long missed list and slow replies: ' || :'sr_more');
ROLLBACK TO SAVEPOINT sr_many_more;

-- ---------------------------------------------------------------------------
-- 5. Who may: only the director, only through the server; screens still refuse; cores are closed; event runs refused.
-- ---------------------------------------------------------------------------
SELECT pg_temp.sr_assert((SELECT bool_and(pg_temp.sr_tool(t.tool, 'sales', t.args::JSONB) ->> 'error' = '42501'
    AND pg_temp.sr_call('authenticated', :'sr_admin', format('platform.ai_agent_tool_%s_v1(%L::UUID, %L, %L::JSONB)',
      t.tool, pg_temp.sr_id(1), 'director', t.args)) ->> 'error' = '42501')
  FROM (VALUES ('sales_report', '{"from_month":"2026-10"}'), ('funnel_stats', '{"from":"2026-10-01","to":"2026-10-31"}'),
    ('sales_activity', '{"from":"2026-10-01","to":"2026-10-31"}'), ('student_debts', '{}')) AS t(tool, args)),
  'another agent or a browser role reached a director report');
SELECT pg_temp.sr_assert(pg_temp.sr_call('authenticated', :'sr_none', format('platform.student_debts_v2(%L::UUID)', pg_temp.sr_id(1))) ->> 'error' = '42501'
  AND pg_temp.sr_call('authenticated', :'sr_none', format('platform.telephony_report_v1(%L::UUID, ''2026-10-01'', ''2026-10-31'')', pg_temp.sr_id(1))) ->> 'error' = '42501'
  AND pg_temp.sr_call('authenticated', :'sr_none', format('platform.reports_month_received_v1(%L::UUID, 2026, 10)', pg_temp.sr_id(1))) ->> 'error' = '42501'
  AND pg_temp.sr_call('authenticated', :'sr_none', format('platform.staff_waiting_chats_v1(%L::UUID)', pg_temp.sr_id(1))) ->> 'error' = '42501',
  'a screen report opened for an employee without the right');
SELECT pg_temp.sr_assert(pg_temp.sr_call('authenticated', :'sr_admin', format(
    'platform_private.student_debts_core_v1(%L::UUID)', pg_temp.sr_id(1))) ->> 'error' = '42501'
  AND pg_temp.sr_call('service_role', '{"role":"service_role"}', format(
    'platform_private.telephony_report_core_v1(%L::UUID, ''2026-10-01'', ''2026-10-31'', TRUE, NULL::UUID)', pg_temp.sr_id(1))) ->> 'error' = '42501'
  AND pg_temp.sr_call('service_role', '{"role":"service_role"}', format(
    'platform_private.reports_month_received_core_v1(%L::UUID, 2026, 10)', pg_temp.sr_id(1))) ->> 'error' = '42501'
  AND pg_temp.sr_call('authenticated', :'sr_admin', format(
    '(SELECT count(*) FROM platform_private.waiting_chats_core_v1(%L::UUID, NULL))', pg_temp.sr_id(1))) ->> 'error' = '42501'
  AND pg_temp.sr_call('service_role', '{"role":"service_role"}', format(
    '(SELECT count(*) FROM platform_private.sales_cohort_facts_v1(%L::UUID, DATE ''2026-10-01'', DATE ''2026-10-31''))',
    pg_temp.sr_id(1))) ->> 'error' = '42501'
  AND pg_temp.sr_call('service_role', '{"role":"service_role"}', format(
    '(SELECT count(*) FROM platform_private.sales_stage_entries_v1(%L::UUID, NULL))', pg_temp.sr_id(1))) ->> 'error' = '42501',
  'a report core is callable');
SELECT pg_temp.sr_assert((pg_temp.sr_scope('sales_report') #>> '{ok,scoped}') = 'false', 'no event: reports are open');
INSERT INTO platform_private.ai_agent_runs(organization_id, agent_key, trigger_kind, status, trigger_ref)
VALUES (pg_temp.sr_id(1), 'director', 'whatsapp_inbound', 'running', pg_temp.sr_id(4001));
SELECT pg_temp.sr_assert((SELECT bool_and(pg_temp.sr_scope(t.tool) #> '{ok}' = '{"scoped":true,"allowed":false,"reason":"report"}'::JSONB)
    FROM unnest(ARRAY['sales_report', 'funnel_stats', 'sales_activity', 'student_debts']) AS t(tool))
  AND pg_temp.sr_scope('payments_summary') #>> '{ok,allowed}' = 'true', 'an event run reached an organization report');

\echo AI_AGENT_SALES_REPORTS_SUITE_PASSED
ROLLBACK;
