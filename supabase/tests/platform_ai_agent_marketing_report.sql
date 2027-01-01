\set ON_ERROR_STOP on
-- Boundary suite for the director's marketing report. Runs right after its migration (matched by name, not number), in
-- one transaction that is rolled back. Synthetic data only: no provider, no network, no real person, number or chat.
--
-- Proves: the tool returns the numbers of the «Маркетинг» screen (same core), campaigns of the same leads, only the
-- director calls it, only service_role executes it, the core is closed to every role, the screen still refuses an
-- employee without the right, and an event run cannot ask for the report.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $amr_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$amr_auth_role$;

\echo AMR_SUITE_START

CREATE FUNCTION pg_temp.amr_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.amr_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'AMR: %', message; END IF;
END
$$;
-- The statement under a role and claims: {"ok": result} or {"error": SQLSTATE, "message": text}.
CREATE FUNCTION pg_temp.amr_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.amr_tool(p_agent TEXT, p_args JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.amr_call('service_role', '{"role":"service_role"}',
    format('platform.ai_agent_tool_marketing_report_v1(%L::UUID, %L, %L::JSONB)', pg_temp.amr_id(1), p_agent, p_args))
$$;
CREATE FUNCTION pg_temp.amr_scope(p_tool TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.amr_call('service_role', '{"role":"service_role"}',
    format('platform.ai_agent_mcp_scope_check_v1(%L::UUID, %L, %L, %L::JSONB)', pg_temp.amr_id(1), 'director', p_tool, '{}'))
$$;

-- ---------------------------------------------------------------------------
-- Fixture. 1 system admin, 2 an employee with no rights.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.amr_id(1), 'AMR Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.amr_id(100 + n), 'amr-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp() FROM generate_series(1, 2) n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.amr_id(200 + n), pg_temp.amr_id(100 + n), (ARRAY['AMR Admin', 'AMR No Rights'])[n], 'active', 1 FROM generate_series(1, 2) n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.amr_id(301), pg_temp.amr_id(1), pg_temp.amr_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.amr_id(302), pg_temp.amr_id(1), pg_temp.amr_id(202), 'active', NULL, NULL);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.amr_id(401), pg_temp.amr_id(1), 'organization', pg_temp.amr_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.amr_id(1), pg_temp.amr_id(301), pg_temp.amr_id(401), 1, 1, TRUE, 'system', 'AMR synthetic scope', pg_temp.amr_id(601));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.amr_id(101),
  'claims', jsonb_build_object('sub', pg_temp.amr_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS amr_admin \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.amr_id(102),
  'claims', jsonb_build_object('sub', pg_temp.amr_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS amr_none \gset

-- Leads of December 2026: 1-3 Instagram ads (1 and 2 of campaign «winter»), 4 without a source, 5 closed as a partner
-- (never counted), 6 created in November (outside the period). Lead 1 signed a contract.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name)
  SELECT pg_temp.amr_id(1000 + k), pg_temp.amr_id(1), 'AMR Client ' || k, 'amr client ' || k FROM generate_series(1, 6) k;
INSERT INTO platform.leads(id, organization_id, client_id, stage_key, source_key, lifecycle_state, created_at, updated_at)
  SELECT pg_temp.amr_id(2000 + k), pg_temp.amr_id(1), pg_temp.amr_id(1000 + k), 'new', 'whatsapp',
    (CASE WHEN k = 5 THEN 'disqualified' ELSE 'open' END)::platform.lead_lifecycle_state,
    CASE WHEN k = 6 THEN TIMESTAMPTZ '2026-11-20 10:00+06' ELSE TIMESTAMPTZ '2026-12-05 10:00+06' + make_interval(hours => k) END,
    TIMESTAMPTZ '2026-12-05 10:00+06'
  FROM generate_series(1, 6) k;
INSERT INTO platform_private.lead_attribution_touches(organization_id, lead_id, touch_kind, evidence, utm_source, utm_medium,
  utm_campaign, request_id, created_at)
  SELECT pg_temp.amr_id(1), pg_temp.amr_id(2000 + k), 'website_form', 'utm_tagged', 'instagram', 'paid',
    CASE WHEN k <= 2 THEN 'winter' END, pg_temp.amr_id(3000 + k), TIMESTAMPTZ '2026-12-05 09:00+06'
  FROM generate_series(1, 5) k WHERE k <> 4;
INSERT INTO platform_private.b2b_partners(id, organization_id, name, name_key, kind, source)
  VALUES (pg_temp.amr_id(4001), pg_temp.amr_id(1), 'AMR Partner', 'amr partner', 'agency', 'manual');
INSERT INTO platform_private.b2b_closed_leads(organization_id, lead_id, partner_id, closed_at)
  VALUES (pg_temp.amr_id(1), pg_temp.amr_id(2005), pg_temp.amr_id(4001), '2026-12-06 10:00+06');
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, linked_lead_id)
  VALUES (pg_temp.amr_id(5001), pg_temp.amr_id(1), '2026-12-01', 'manual', '{"signing_date":"2026-12-10"}', pg_temp.amr_id(2001)),
    (pg_temp.amr_id(5002), pg_temp.amr_id(1), '2026-12-01', 'manual', '{"signing_date":"2026-12-11"}', NULL);
SET LOCAL session_replication_role = origin;
-- The spend goes in through the screen's own function, so the suite keeps working when the expense moves to the journal.
SELECT pg_temp.amr_assert(pg_temp.amr_call('authenticated', :'amr_admin', format(
  'platform.marketing_spend_add_v1(%L::UUID, DATE ''2026-12-01'', DATE ''2026-12-31'', 90000, ''USD'', ''winter'', NULL)',
  pg_temp.amr_id(6101))) ? 'ok', 'the spend was not saved');

SELECT platform_private.ai_agents_ensure_rows(pg_temp.amr_id(1));
SELECT '{"from":"2026-12-01","to":"2026-12-31"}'::JSONB AS amr_december \gset

-- A disabled director does not call the tool.
SELECT pg_temp.amr_assert(pg_temp.amr_tool('director', :'amr_december'::JSONB) ->> 'error' = '55000', 'a disabled agent ran the tool');
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.amr_id(1) AND key IN ('director', 'sales', 'b2b');

-- ---------------------------------------------------------------------------
-- The tool and the screen return the same numbers; the tool adds campaigns.
-- ---------------------------------------------------------------------------
SELECT pg_temp.amr_call('authenticated', :'amr_admin',
  $q$platform.marketing_overview_v1(DATE '2026-12-01', DATE '2026-12-31')$q$) AS amr_screen \gset
SELECT pg_temp.amr_tool('director', :'amr_december'::JSONB) AS amr_report \gset
SELECT pg_temp.amr_assert((:'amr_screen'::JSONB ? 'ok') AND (:'amr_report'::JSONB ? 'ok'), 'screen or tool refused: '
  || :'amr_screen' || ' ' || :'amr_report');
SELECT pg_temp.amr_assert((:'amr_report'::JSONB -> 'ok') - 'campaigns' - 'campaigns_omitted' = :'amr_screen'::JSONB -> 'ok',
  'the report differs from the screen');
SELECT pg_temp.amr_assert(:'amr_screen'::JSONB #>> '{ok,cohort,total}' = '4'
  AND :'amr_screen'::JSONB #>> '{ok,sales,total}' = '2'
  AND :'amr_screen'::JSONB #>> '{ok,sales,reconciliation,matches}' = 'true', 'unexpected fixture numbers');
-- The lead count is the marketing cohort's own (the same one the sales funnel report reads), and the spend is the saved one.
SELECT pg_temp.amr_assert((:'amr_report'::JSONB #>> '{ok,cohort,total}')::BIGINT = (SELECT count(*) FROM
  platform_private.marketing_cohort(pg_temp.amr_id(1), DATE '2026-12-01', DATE '2026-12-31')), 'the lead count differs from the cohort');
SELECT pg_temp.amr_assert(:'amr_report'::JSONB #>> '{ok,spend,inside_totals,0,amount_minor}' = '90000',
  'the spend is missing from the report');
SELECT pg_temp.amr_assert(:'amr_report'::JSONB #> '{ok,campaigns}'
  = '[{"campaign":"winter","leads":2,"leads_with_contract":1}]'::JSONB AND :'amr_report'::JSONB #>> '{ok,campaigns_omitted}' = '0',
  'campaigns differ');

-- Visitors write the utm tags: 60 more of them must not push the funded campaign out of the list.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name)
  SELECT pg_temp.amr_id(7000 + k), pg_temp.amr_id(1), 'AMR Noise ' || k, 'amr noise ' || k FROM generate_series(1, 120) k;
INSERT INTO platform.leads(id, organization_id, client_id, stage_key, source_key, lifecycle_state, created_at, updated_at)
  SELECT pg_temp.amr_id(8000 + k), pg_temp.amr_id(1), pg_temp.amr_id(7000 + k), 'new', 'whatsapp', 'open',
    TIMESTAMPTZ '2026-12-07 10:00+06', TIMESTAMPTZ '2026-12-07 10:00+06'
  FROM generate_series(1, 120) k;
INSERT INTO platform_private.lead_attribution_touches(organization_id, lead_id, touch_kind, evidence, utm_source, utm_medium,
  utm_campaign, request_id, created_at)
  SELECT pg_temp.amr_id(1), pg_temp.amr_id(8000 + k), 'website_form', 'utm_tagged', 'instagram', 'paid',
    'noise-' || ((k - 1) / 2), pg_temp.amr_id(9000 + k), TIMESTAMPTZ '2026-12-07 09:00+06'
  FROM generate_series(1, 120) k;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.amr_tool('director', :'amr_december'::JSONB) AS amr_flood \gset
SELECT pg_temp.amr_assert(jsonb_array_length(:'amr_flood'::JSONB #> '{ok,campaigns}') = 50
  AND :'amr_flood'::JSONB #>> '{ok,campaigns_omitted}' = '11'
  AND (:'amr_flood'::JSONB #> '{ok,campaigns}') @> '[{"campaign":"winter","leads":2}]'::JSONB,
  'the funded campaign was cut off');

-- ---------------------------------------------------------------------------
-- Who may call.
-- ---------------------------------------------------------------------------
SELECT pg_temp.amr_assert((SELECT bool_and(pg_temp.amr_tool(k, :'amr_december'::JSONB) ->> 'error' = '42501')
  FROM (VALUES ('sales'), ('b2b')) AS a(k)), 'another agent got the report');
SELECT pg_temp.amr_assert(pg_temp.amr_call('authenticated', :'amr_admin',
  format('platform.ai_agent_tool_marketing_report_v1(%L::UUID, %L, %L::JSONB)', pg_temp.amr_id(1), 'director', :'amr_december'))
  ->> 'error' = '42501', 'an employee executed the agent tool');
SELECT pg_temp.amr_assert((SELECT bool_and(pg_temp.amr_call(r.role, r.claims,
    format('platform_private.marketing_overview_core_v1(%L::UUID, DATE ''2026-12-01'', DATE ''2026-12-31'', 0)', pg_temp.amr_id(1)))
    ->> 'error' = '42501')
  FROM (VALUES ('authenticated', :'amr_admin'), ('service_role', '{"role":"service_role"}'), ('anon', '{"role":"anon"}')) AS r(role, claims)),
  'the core is open');
SELECT pg_temp.amr_assert(pg_temp.amr_call('authenticated', :'amr_none',
  $q$platform.marketing_overview_v1(DATE '2026-12-01', DATE '2026-12-31')$q$) ->> 'error' = '42501',
  'the screen answered an employee without the right');

-- Bad arguments.
SELECT pg_temp.amr_assert((SELECT bool_and(pg_temp.amr_tool('director', a.args::JSONB) ->> 'error' = '22023')
  FROM (VALUES ('{"from":"2026-12-31","to":"2026-12-01"}'), ('{"from":"2025-01-01","to":"2026-12-31"}'),
    ('{"from":"2026-13-01","to":"2026-13-02"}'), ('{"from":"2026-12-01"}'),
    ('{"from":"2026-12-01","to":"2026-12-31","organization_id":"x"}')) AS a(args)), 'bad arguments passed');

-- ---------------------------------------------------------------------------
-- An event run (here a sweep without a target) never gets the organization report; others are as before.
-- ---------------------------------------------------------------------------
SELECT pg_temp.amr_assert((pg_temp.amr_scope('marketing_report') #>> '{ok,scoped}') = 'false', 'no event: the report is open');
INSERT INTO platform_private.ai_agent_runs(organization_id, agent_key, trigger_kind, status, trigger_ref)
  VALUES (pg_temp.amr_id(1), 'director', 'whatsapp_inbound', 'running', NULL);
SELECT pg_temp.amr_assert(pg_temp.amr_scope('marketing_report') #> '{ok}'
  = '{"scoped":true,"allowed":false,"reason":"report"}'::JSONB
  AND pg_temp.amr_scope('payments_summary') #>> '{ok,allowed}' = 'true', 'an event run reached the marketing report');

\echo AMR_MARKETING_REPORT_SUITE_PASSED
ROLLBACK;
