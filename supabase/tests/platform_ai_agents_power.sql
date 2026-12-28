\set ON_ERROR_STOP on
-- Boundary suite for migration 496: the off switch of the AI agents and the Closer without ordinary sales (владелец 28.12.2026).
-- Runs right after 496, matched by name, in one transaction that is rolled back. Synthetic data only: no provider, no Claude, no
-- WhatsApp, no network, no real person.
--
-- Proves:
--  1. posture: the setting and its helper are closed to every API role; only signed-in staff call the two commands;
--  2. the Closer opens to the system admin and the sales manager, not to an ordinary salesperson; curators keep their agent;
--  3. only the system admin switches, a repeat writes nothing, the switch is journalled;
--  4. off: nobody but the admin has an agent; events and manual orders of others do not start a run, a schedule that already
--     fired is still recorded; an agent does not send by itself; the runtime reports no schedule; the assistant answers only
--     the admin; autosend and background calls are silent;
--  5. on again everything is as before;
--  6. «Смотреть как» reads the switch in a read-only transaction; anon and service_role are refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A496_AI_AGENTS_POWER_SUITE_START

CREATE FUNCTION pg_temp.a496_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('49600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a496_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A496: %', message; END IF;
END
$$;
-- The statement as another identity. It returns one JSONB; an error comes back as {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.a496_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
GRANT EXECUTE ON FUNCTION pg_temp.a496_id(INTEGER), pg_temp.a496_assert(BOOLEAN, TEXT) TO authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- People: 1 system admin, 2 salesperson (own), 3 sales manager (organization), 4 curator of China (own cases).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a496_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, claims TEXT);
INSERT INTO a496_actors(n, coarse) VALUES (1, 'admin'), (2, NULL), (3, NULL), (4, NULL);
GRANT SELECT ON a496_actors TO authenticated;
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a496_id(1), 'A496 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a496_id(100 + n), 'a496-' || n || '@example.invalid', '{}'::JSONB FROM a496_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a496_id(200 + n), pg_temp.a496_id(100 + n), 'A496 Actor ' || n, 'active', 1 FROM a496_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a496_id(300 + a.n), pg_temp.a496_id(1), pg_temp.a496_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a496_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a496_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a496_id(401), pg_temp.a496_id(1), 'organization', pg_temp.a496_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a496_id(1), pg_temp.a496_id(301), pg_temp.a496_id(401), 1, 1, TRUE, 'system', 'A496 synthetic scope', pg_temp.a496_id(601));
-- The curator's direction stands on the staff card.
INSERT INTO platform.staff_organizational_details(organization_id, membership_id)
  VALUES (pg_temp.a496_id(1), pg_temp.a496_id(304));
INSERT INTO platform.staff_direction_assignments(organization_id, membership_id, direction_code)
  VALUES (pg_temp.a496_id(1), pg_temp.a496_id(304), 'CN');
-- The student of the case below: a portal account, so the agent can write into the case chat.
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a496_id(105), 'a496-student@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a496_id(205), pg_temp.a496_id(105), 'A496 Student', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.a496_id(305), pg_temp.a496_id(1), pg_temp.a496_id(205), 'active', 'student',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1));

-- Roles, granted with the real commands of the staff section.
CREATE TEMP TABLE a496_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a496_roles VALUES
 (pg_temp.a496_id(1101), 'Common', '["ai.agent.use","organization.read"]', 1110),
 (pg_temp.a496_id(1102), 'Sales', '["client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","lead.sales.workflow.manage","sales.register.read","staff.task.read"]', 1120),
 (pg_temp.a496_id(1103), 'Sales Manager', '["client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","lead.sales.owner.assign","lead.sales.workflow.manage","sales.register.read","staff.task.read"]', 1130),
 (pg_temp.a496_id(1104), 'Admissions', '["case.read.full","client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","profile.read.full","staff.task.read"]', 1140);
CREATE TEMP TABLE a496_grants(member INTEGER, role_id UUID, scope JSONB);
INSERT INTO a496_grants
  SELECT n, pg_temp.a496_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a496_id(1), 'resourceKind', NULL)
  FROM a496_actors WHERE n <> 1;
INSERT INTO a496_grants VALUES
  (2, pg_temp.a496_id(1102), '{"kind":"own","key":null,"resourceKind":null}'),
  (3, pg_temp.a496_id(1103), jsonb_build_object('kind', 'organization', 'key', pg_temp.a496_id(1), 'resourceKind', NULL)),
  (4, pg_temp.a496_id(1104), '{"kind":"own","key":null,"resourceKind":null}');
CREATE TEMP TABLE a496_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a496_id(1);
GRANT SELECT ON a496_roles, a496_grants, a496_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a496_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a496_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a496_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a496_admin_setup';
SET LOCAL ROLE authenticated;
DO $a496_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a496_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a496_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A496 ' || r.label, 'description', 'Migration 496 synthetic role',
        'permissionKeys', r.keys), 'A496 create role', pg_temp.a496_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a496_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a496_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A496 publish role', pg_temp.a496_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT member FROM a496_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id, g.scope::TEXT),
      jsonb_agg(DISTINCT jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1))
      INTO items, bindings FROM a496_grants g WHERE g.member = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a496_id(1), pg_temp.a496_id(300 + m),
      (SELECT access_version FROM a496_versions WHERE membership_id = pg_temp.a496_id(300 + m)), items, bindings,
      'A496 grant roles', pg_temp.a496_id(2000 + m));
  END LOOP;
END
$a496_roles$;
RESET ROLE;
UPDATE a496_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a496_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a496_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

CREATE FUNCTION pg_temp.a496_staff(p_n INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a496_call('authenticated', (SELECT claims FROM a496_actors WHERE n = p_n), p_sql)
$$;
CREATE FUNCTION pg_temp.a496_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a496_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a496_agents(p_n INTEGER) RETURNS TEXT[] LANGUAGE plpgsql AS $$
DECLARE v JSONB := pg_temp.a496_staff(p_n, format('SELECT platform.ai_agents_list_v1(%L)', pg_temp.a496_id(1)));
BEGIN
  IF v ? 'error' THEN RAISE EXCEPTION 'A496: the agent list of person % failed: %', p_n, v; END IF;
  RETURN ARRAY(SELECT e ->> 'key' FROM jsonb_array_elements(v -> 'agents') AS e ORDER BY 1);
END
$$;
CREATE FUNCTION pg_temp.a496_power(p_n INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a496_staff(p_n, format('SELECT platform.ai_agents_power_v1(%L)', pg_temp.a496_id(1)))
$$;
CREATE FUNCTION pg_temp.a496_set(p_n INTEGER, p_off TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a496_staff(p_n, format('SELECT platform.ai_agents_power_set_v1(%L, %s)', pg_temp.a496_id(1), p_off))
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a496_assert((SELECT c.relrowsecurity AND c.relforcerowsecurity
    AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin', 'evo_ai_agent']) AS r(name)
      WHERE has_table_privilege(r.name, c.oid, 'SELECT') OR has_table_privilege(r.name, c.oid, 'INSERT')
        OR has_table_privilege(r.name, c.oid, 'UPDATE') OR has_table_privilege(r.name, c.oid, 'DELETE'))
  FROM pg_class c WHERE c.oid = 'platform_private.ai_agents_power'::REGCLASS), 'the setting is closed to every API role');
SELECT pg_temp.a496_assert((SELECT count(*) = 2 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
  FROM pg_proc p WHERE p.oid IN ('platform.ai_agents_power_v1(uuid)'::REGPROCEDURE,
    'platform.ai_agents_power_set_v1(uuid,boolean)'::REGPROCEDURE))
  AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'evo_ai_agent']) AS r(name)
    WHERE has_function_privilege(r.name, 'platform_private.ai_agents_off(uuid)', 'EXECUTE')),
  'the two commands are for signed-in staff only; the helper stays private');

-- ---------------------------------------------------------------------------
-- 2. Before the switch: the Closer is for the admin and the sales manager; curators keep their own agent.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a496_assert(pg_temp.a496_agents(1) = '{curator-ae,curator-cn,curator-eu,curator-my,curator-tr,director,sales}'
  AND pg_temp.a496_agents(2) = '{}' AND pg_temp.a496_agents(3) = '{sales}' AND pg_temp.a496_agents(4) = '{curator-cn}',
  'the agents by role: ' || pg_temp.a496_agents(2)::TEXT || ' ' || pg_temp.a496_agents(3)::TEXT || ' ' || pg_temp.a496_agents(4)::TEXT);
SELECT pg_temp.a496_assert((pg_temp.a496_power(n) ->> 'off') = 'false' AND (pg_temp.a496_power(n) ->> 'canSwitch') = (n = 1)::TEXT,
  'the switch of person ' || n || ': ' || pg_temp.a496_power(n)::TEXT)
FROM generate_series(1, 4) AS n;

-- The agent used below: on, connected to Claude, with a schedule and the site trigger; a case to write to.
UPDATE platform_private.ai_agents SET enabled = TRUE, auto_send = TRUE, sync_status = 'ok', claude_agent_id = 'agent_a496',
  claude_environment_id = 'env_a496', claude_vault_id = 'vlt_a496', claude_agent_version = 1, schedule_cron = '0 9 * * 1',
  trigger_website_lead = TRUE
WHERE organization_id = pg_temp.a496_id(1) AND key = 'sales';
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, intake, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, next_action, portal_activated_at, created_at, updated_at)
VALUES (pg_temp.a496_id(701), pg_temp.a496_id(1), pg_temp.a496_id(305), pg_temp.a496_id(301), pg_temp.a496_id(304), 'a496-case-1',
  'A496 Выдуманный Студент', 'China', 'bachelor', 'CN', '2027-09', 'intake', 'active', clock_timestamp() - INTERVAL '3 days', NULL,
  pg_temp.a496_id(401), 1, 'CN', 'new', NULL, clock_timestamp() - INTERVAL '2 days', clock_timestamp() - INTERVAL '4 days',
  clock_timestamp() - INTERVAL '1 hour');
SET LOCAL session_replication_role = origin;
INSERT INTO platform_private.ai_settings(organization_id, gemini_consent_at, gemini_consent_by, gemini_consent_text_version)
  VALUES (pg_temp.a496_id(1), clock_timestamp(), pg_temp.a496_id(301), 'a496')
ON CONFLICT (organization_id) DO UPDATE SET gemini_consent_at = EXCLUDED.gemini_consent_at,
  gemini_consent_by = EXCLUDED.gemini_consent_by, gemini_consent_text_version = EXCLUDED.gemini_consent_text_version;
INSERT INTO platform_private.ai_autosend_settings (organization_id, enabled, shadow_mode, date_overrides,
  responsible_membership_id, enabled_at)
VALUES (pg_temp.a496_id(1), TRUE, FALSE, jsonb_build_array(jsonb_build_object(
  'mode', 'on', 'from', ((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE - 1)::TEXT,
  'to', ((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE + 1)::TEXT)), pg_temp.a496_id(301), clock_timestamp());
SELECT pg_temp.a496_assert(platform_private.ai_autosend_gate(pg_temp.a496_id(1)), 'the autosend window of the fixture is open');

CREATE FUNCTION pg_temp.a496_reserve(p_trigger TEXT, p_by INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a496_svc(format('SELECT platform.ai_agent_runtime_run_reserve_v1(%L, ''sales'', %L, NULL, %L::uuid, NULL, NULL, NULL, NULL)',
    pg_temp.a496_id(1), p_trigger, CASE WHEN p_by IS NOT NULL THEN pg_temp.a496_id(300 + p_by) END))
$$;
CREATE FUNCTION pg_temp.a496_send(p_text TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a496_svc(format('SELECT platform.ai_agent_tool_send_message_v1(%L, ''sales'', %L::jsonb)', pg_temp.a496_id(1),
    jsonb_build_object('channel', 'portal', 'case_id', pg_temp.a496_id(701), 'text', p_text, 'reason', 'A496 проверка')))
$$;
CREATE FUNCTION pg_temp.a496_cron() RETURNS TEXT LANGUAGE SQL AS $$
  SELECT concat_ws('|',
    COALESCE(pg_temp.a496_svc(format('SELECT platform.ai_agent_runtime_get_v1(%L, ''sales'')', pg_temp.a496_id(1))) ->> 'scheduleCron', '-'),
    COALESCE((SELECT a ->> 'scheduleCron' FROM jsonb_array_elements(pg_temp.a496_svc(format(
      'SELECT platform.ai_agent_runtime_sync_states_v1(%L)', pg_temp.a496_id(1))) -> 'agents') AS a WHERE a ->> 'key' = 'sales'), '-'))
$$;
CREATE FUNCTION pg_temp.a496_targets() RETURNS TEXT[] LANGUAGE SQL AS $$
  SELECT ARRAY(SELECT t ->> 'key' FROM jsonb_array_elements(pg_temp.a496_svc(format(
    'SELECT platform.ai_agent_runtime_dispatch_targets_v1(%L, ''website_lead'')', pg_temp.a496_id(1)))) AS t)
$$;
SELECT pg_temp.a496_assert(pg_temp.a496_cron() = '0 9 * * 1|0 9 * * 1' AND pg_temp.a496_targets() = '{sales}',
  'on: the schedule is visible to the runtime and the site trigger finds the agent: ' || pg_temp.a496_cron());

-- ---------------------------------------------------------------------------
-- 3. Switching.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a496_assert(pg_temp.a496_set(n, 'TRUE') ->> 'message' = 'ai_admin_required',
  'person ' || n || ' cannot switch') FROM generate_series(2, 4) AS n;
SELECT pg_temp.a496_assert(pg_temp.a496_set(1, 'NULL') ->> 'error' = '22023', 'no value is refused');
SELECT pg_temp.a496_assert((pg_temp.a496_power(1) ->> 'off') = 'false', 'the refusals changed nothing');
SELECT pg_temp.a496_set(1, 'TRUE') AS a496_off \gset
SELECT pg_temp.a496_assert((:'a496_off'::JSONB ->> 'off') = 'true' AND (:'a496_off'::JSONB ->> 'changedByName') = 'A496 Actor 1'
  AND (:'a496_off'::JSONB ->> 'changedAt') IS NOT NULL AND (:'a496_off'::JSONB ->> 'canSwitch') = 'true',
  'the admin switches off: ' || :'a496_off');
SELECT pg_temp.a496_set(1, 'TRUE') AS a496_again \gset
SELECT pg_temp.a496_assert((:'a496_again'::JSONB ->> 'changedAt') = (:'a496_off'::JSONB ->> 'changedAt')
  AND (SELECT count(*) = 1 AND bool_and((e.after_state ->> 'agentsOff') = 'true' AND (e.before_state ->> 'agentsOff') = 'false'
      AND e.actor_membership_id = pg_temp.a496_id(301))
    FROM platform.audit_events e WHERE e.organization_id = pg_temp.a496_id(1) AND e.resource_id = pg_temp.a496_id(1)
      AND e.action = 'ai.agent.config.change'),
  'a repeat writes nothing; the switch is journalled once with the admin');

-- ---------------------------------------------------------------------------
-- 4. Off.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a496_assert((pg_temp.a496_power(2) ->> 'off') = 'true' AND (pg_temp.a496_power(2) ->> 'canSwitch') = 'false',
  'a salesperson sees that the agents are off');
SELECT pg_temp.a496_assert(pg_temp.a496_agents(1) = '{curator-ae,curator-cn,curator-eu,curator-my,curator-tr,director,sales}'
  AND pg_temp.a496_agents(2) = '{}' AND pg_temp.a496_agents(3) = '{}' AND pg_temp.a496_agents(4) = '{}',
  'only the admin keeps the agents');
SELECT pg_temp.a496_assert(pg_temp.a496_staff(3, format('SELECT platform.ai_agents_run_authorize_v1(%L, ''sales'')', pg_temp.a496_id(1))) ->> 'error'
  = '42501', 'a sales manager cannot order the Closer');
SELECT pg_temp.a496_assert(pg_temp.a496_targets() = '{}', 'events start nothing');
SELECT pg_temp.a496_assert(pg_temp.a496_cron() = '-|-', 'the runtime sees no schedule: ' || pg_temp.a496_cron());
SELECT pg_temp.a496_assert(pg_temp.a496_reserve('website_lead', NULL) ->> 'reason' = 'agents_off'
  AND pg_temp.a496_reserve('whatsapp_inbound', NULL) ->> 'reason' = 'agents_off'
  AND pg_temp.a496_reserve('command', 3) ->> 'reason' = 'agents_off', 'no run for an event or for a command of another person');
SELECT pg_temp.a496_reserve('command', 1) AS a496_r1, pg_temp.a496_reserve('schedule', NULL) AS a496_r2 \gset
SELECT pg_temp.a496_assert((:'a496_r1'::JSONB ->> 'reserved') = 'true' AND (:'a496_r2'::JSONB ->> 'reserved') = 'true',
  'the admin still orders it and a schedule already fired is recorded: ' || :'a496_r1' || ' ' || :'a496_r2');
-- A separate statement: a query does not see the rows written by the functions it calls itself.
SELECT pg_temp.a496_assert(count(*) = 2, 'only those two runs are recorded, not the refused ones: ' || count(*))
FROM platform_private.ai_agent_runs WHERE organization_id = pg_temp.a496_id(1);
SELECT pg_temp.a496_send('Первое выдуманное сообщение') AS a496_s1 \gset
SELECT pg_temp.a496_assert((:'a496_s1'::JSONB ->> 'mode') = 'draft' AND (:'a496_s1'::JSONB ->> 'status') = 'draft_created'
  AND NOT EXISTS (SELECT 1 FROM platform.case_chat_messages m WHERE m.organization_id = pg_temp.a496_id(1)),
  'off: Auto does not send, the message waits for a person: ' || :'a496_s1');
SELECT pg_temp.a496_assert(pg_temp.a496_staff(3, format('SELECT platform.ai_agent_ticket_v1(%L, ''laboratory'', NULL)', pg_temp.a496_id(1))) ->> 'message'
    = 'ai_agents_off'
  AND pg_temp.a496_staff(3, format('SELECT platform.ai_agent_answer_insert_v1(%L, %L)', pg_temp.a496_id(1), pg_temp.a496_id(9999))) ->> 'message'
    = 'ai_agents_off',
  'the assistant refuses a sales manager');
SELECT pg_temp.a496_assert(COALESCE(pg_temp.a496_staff(1, format('SELECT platform.ai_agent_ticket_v1(%L, ''laboratory'', NULL)', pg_temp.a496_id(1))) ->> 'message', '')
    <> 'ai_agents_off', 'the admin still tries the assistant');
SELECT pg_temp.a496_assert(NOT platform_private.ai_autosend_gate(pg_temp.a496_id(1)), 'off: autosend is silent');
SELECT pg_temp.a496_assert(pg_temp.a496_call('postgres', '', format(
    'SELECT platform_ai_agent.budget_reserve_v1(%L, %L, 0.001)', pg_temp.a496_id(1), purpose.name)) ->> 'message' = 'ai_agents_off',
  'off: no background spending for ' || purpose.name)
FROM unnest(ARRAY['memory', 'summary', 'precompute', 'autosend', 'autosend_summary']) AS purpose(name);
SELECT pg_temp.a496_assert(COALESCE(pg_temp.a496_call('postgres', '', format(
    'SELECT platform_ai_agent.budget_reserve_v1(%L, ''answer'', 0.001)', pg_temp.a496_id(1))) ->> 'message', '') <> 'ai_agents_off',
  'the answer of the admin still costs money from the same budget');

-- ---------------------------------------------------------------------------
-- 5. On again.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a496_assert((pg_temp.a496_set(1, 'FALSE') ->> 'off') = 'false', 'the admin switches on');
SELECT pg_temp.a496_assert(pg_temp.a496_agents(2) = '{}' AND pg_temp.a496_agents(3) = '{sales}' AND pg_temp.a496_agents(4) = '{curator-cn}',
  'on again: the agents by role are back');
SELECT pg_temp.a496_assert(pg_temp.a496_targets() = '{sales}' AND pg_temp.a496_cron() = '0 9 * * 1|0 9 * * 1'
  AND platform_private.ai_autosend_gate(pg_temp.a496_id(1)), 'on again: events, the schedule and autosend are back');
UPDATE platform_private.ai_agent_runs SET status = 'completed', ended_at = clock_timestamp() WHERE organization_id = pg_temp.a496_id(1);
SELECT pg_temp.a496_assert(pg_temp.a496_reserve('command', 3) ->> 'reserved' = 'true', 'on again: the manager orders');
SELECT pg_temp.a496_send('Второе выдуманное сообщение') AS a496_s2 \gset
SELECT pg_temp.a496_assert((:'a496_s2'::JSONB ->> 'mode') = 'direct', 'on again: Auto sends as before: ' || :'a496_s2');

-- ---------------------------------------------------------------------------
-- 6. «Смотреть как» reads in a read-only transaction; strangers are refused.
-- ---------------------------------------------------------------------------
SAVEPOINT a496_read_only;
SET TRANSACTION READ ONLY;
SELECT pg_temp.a496_assert(current_setting('transaction_read_only') = 'on' AND (pg_temp.a496_power(2) ->> 'off') = 'false'
  AND (pg_temp.a496_power(1) ->> 'off') = 'false', 'the switch is readable in a read-only transaction: ' || pg_temp.a496_power(2)::TEXT);
ROLLBACK TO SAVEPOINT a496_read_only;
SELECT pg_temp.a496_assert(pg_temp.a496_call(r.name, jsonb_build_object('role', r.name)::TEXT, format(
    'SELECT platform.ai_agents_power_v1(%L)', pg_temp.a496_id(1))) ->> 'error' = '42501'
  AND pg_temp.a496_call(r.name, jsonb_build_object('role', r.name)::TEXT, format(
    'SELECT platform.ai_agents_power_set_v1(%L, TRUE)', pg_temp.a496_id(1))) ->> 'error' = '42501',
  r.name || ' is refused') FROM (VALUES ('anon'), ('service_role')) AS r(name);

SELECT 'A496_AI_AGENTS_POWER_SUITE_PASSED' AS a496_suite_marker;
ROLLBACK;
