\set ON_ERROR_STOP on
-- Boundary suite for the QA fixes of 30.12.2026 on the boards and «WhatsApp» (platform_qa_boards: №17, №22, №46). Runs on the
-- real chain right after the migration inside one transaction that is rolled back. Synthetic data only: no provider, no
-- WhatsApp, no network, no real person or number.
--
-- Proves: «Неразобранное» does not count a test lead but keeps its card with the mark; the lead card of a chat is `open` for
-- the one who may open the profile page, `no_page` for a converted lead that person can still work with, `other_owner` for a
-- sales manager without that right, `unowned` for an unsorted lead, `unavailable` for the rest; a member who cannot read the
-- chat, another organization, anon and service_role are refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo QA_BOARDS_SUITE_START

CREATE FUNCTION pg_temp.qab_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5140b0a0-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.qab_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'QAB: %', message; END IF;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.qab_id(INTEGER) TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.qab_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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

-- People: 1 system admin (takes the intake), 2 and 3 sales managers with the «own records» scope, 4 staff without any role,
-- 5 admin of another organization.
CREATE TEMP TABLE qab_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO qab_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (3, 1, NULL), (4, 1, NULL), (5, 2, 'admin');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.qab_id(1), 'QAB Fictional organization', 'active'), (pg_temp.qab_id(2), 'QAB Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.qab_id(100 + n), 'qab-' || n || '@example.invalid', '{}'::JSONB FROM qab_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.qab_id(200 + n), pg_temp.qab_id(100 + n), 'QAB Actor ' || n, 'active', 1 FROM qab_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.qab_id(300 + a.n), pg_temp.qab_id(a.org), pg_temp.qab_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM qab_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.qab_id(301), pg_temp.qab_id(305));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.qab_id(401), pg_temp.qab_id(1), 'organization', pg_temp.qab_id(1), 1),
  (pg_temp.qab_id(402), pg_temp.qab_id(2), 'organization', pg_temp.qab_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.qab_id(1), pg_temp.qab_id(301), pg_temp.qab_id(401), 1, 1, TRUE, 'system', 'QAB synthetic scope', pg_temp.qab_id(601)),
  (pg_temp.qab_id(2), pg_temp.qab_id(305), pg_temp.qab_id(402), 1, 1, TRUE, 'system', 'QAB synthetic scope', pg_temp.qab_id(602));

-- Chats 1..7 of the sales queue. Lead by chat: 1 actor 2's open; 2 ownerless «new» with a WhatsApp binding (unsorted);
-- 3 no lead; 4 actor 2's failed; 5 actor 2's converted; 6 ownerless «new» without a binding; 7 like 2 but a test lead.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, email)
  SELECT pg_temp.qab_id(6000 + n), pg_temp.qab_id(1), 'QAB Client ' || n, 'qab client ' || n, NULL, NULL FROM generate_series(1, 7) n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state, is_test)
  SELECT pg_temp.qab_id(7000 + n), pg_temp.qab_id(1), pg_temp.qab_id(6000 + n),
    CASE WHEN n IN (1, 4, 5) THEN pg_temp.qab_id(302) END,
    CASE WHEN n = 1 THEN 'qualified' ELSE 'new' END, 'whatsapp',
    CASE n WHEN 4 THEN 'disqualified' WHEN 5 THEN 'converted' ELSE 'open' END::platform.lead_lifecycle_state,
    n = 7
  FROM generate_series(1, 7) n WHERE n <> 3;
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject, current_scope_id,
  current_scope_version, created_from_webhook_event_id, canonical_client_id, canonical_lead_id, created_at, updated_at,
  sales_authority_source, waha_session_name)
  SELECT pg_temp.qab_id(5000 + n), pg_temp.qab_id(1), pg_temp.qab_id(301), 'sales', 'QAB chat ' || n, pg_temp.qab_id(401), 1,
    pg_temp.qab_id(9000 + n), pg_temp.qab_id(6000 + n), CASE WHEN n <> 3 THEN pg_temp.qab_id(7000 + n) END,
    TIMESTAMPTZ '2026-11-01 00:00:00+00' + n * INTERVAL '1 minute', TIMESTAMPTZ '2026-11-01 00:00:00+00' + n * INTERVAL '1 minute',
    'platform_intake', 'crm_primary'
  FROM generate_series(1, 7) n;
INSERT INTO platform_private.wazzup_chat_bindings(organization_id, channel_id, chat_digits, conversation_id, source_webhook_event_id,
  identity_state)
  SELECT pg_temp.qab_id(1), pg_temp.qab_id(8000), '99600000000' || n, pg_temp.qab_id(5000 + n), pg_temp.qab_id(9000 + n), 'new_client'
  FROM (VALUES (2), (7)) AS pool(n);
SET LOCAL session_replication_role = origin;

-- The sales role, made and granted with the real commands of the staff section.
CREATE TEMP TABLE qab_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id;
GRANT SELECT ON qab_versions TO authenticated;
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.qab_id(101),
  'claims', jsonb_build_object('sub', pg_temp.qab_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS qab_admin_setup \gset
SET LOCAL request.jwt.claims TO :'qab_admin_setup';
SET LOCAL ROLE authenticated;
DO $qab_roles$
DECLARE published JSONB; v_member INTEGER;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.qab_id(1), pg_temp.qab_id(1101), 0, 'create',
    jsonb_build_object('label', 'QAB Sales', 'description', 'QA boards synthetic role', 'permissionKeys',
      '["client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","lead.sales.workflow.manage","sales.register.read","staff.task.read"]'::JSONB),
    'QAB create role', pg_temp.qab_id(1102));
  published := platform.staff_role_publish(pg_temp.qab_id(1), pg_temp.qab_id(1101), 1,
    platform.staff_role_impact(pg_temp.qab_id(1), pg_temp.qab_id(1101), 1) ->> 'impactFingerprint',
    'QAB publish role', pg_temp.qab_id(1103));
  FOREACH v_member IN ARRAY ARRAY[2, 3] LOOP
    PERFORM platform.staff_role_assignments_save(pg_temp.qab_id(1), pg_temp.qab_id(300 + v_member),
      (SELECT access_version FROM qab_versions WHERE membership_id = pg_temp.qab_id(300 + v_member)),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.qab_id(1101),
        'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.qab_id(1101), 'roleVersion', 2,
        'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'QAB grant role', pg_temp.qab_id(2000 + v_member));
  END LOOP;
END
$qab_roles$;
RESET ROLE;
UPDATE qab_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.qab_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.qab_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

CREATE FUNCTION pg_temp.qab_card(p_actor INTEGER, p_chat INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.qab_call('authenticated', (SELECT claims FROM qab_actors WHERE n = p_actor),
    format('SELECT platform.staff_conversation_lead_card_v1(%L, %L)', pg_temp.qab_id(1), pg_temp.qab_id(5000 + p_chat)))
$$;
CREATE FUNCTION pg_temp.qab_cards(p_actor INTEGER) RETURNS TEXT[] LANGUAGE SQL AS $$
  SELECT array_agg(COALESCE(pg_temp.qab_card(p_actor, n) ->> 'card', pg_temp.qab_card(p_actor, n) ->> 'error', 'null') ORDER BY n)
  FROM generate_series(1, 7) n
$$;

-- 1. The card of the lead of each chat, as the profile page would answer.
SELECT pg_temp.qab_cards(2) AS qab_owner \gset
SELECT pg_temp.qab_assert(:'qab_owner'::TEXT[] = ARRAY['open','unowned','null','open','no_page','unavailable','unowned'],
  'the owner of the leads: ' || :'qab_owner');
SELECT pg_temp.qab_cards(3) AS qab_other \gset
SELECT pg_temp.qab_assert(:'qab_other'::TEXT[]
    = ARRAY['other_owner','unowned','null','other_owner','unavailable','unavailable','unowned'],
  'another sales manager: ' || :'qab_other');
SELECT pg_temp.qab_cards(1) AS qab_admin \gset
SELECT pg_temp.qab_assert(:'qab_admin'::TEXT[] = ARRAY['open','open','null','open','no_page','open','open'],
  'the admin: ' || :'qab_admin');
SELECT pg_temp.qab_assert(pg_temp.qab_card(3, 1) ->> 'lead_id' = pg_temp.qab_id(7001)::TEXT,
  'the answer names the lead it spoke about');

-- 2. No chat right, another organization, anon and service_role get nothing.
SELECT pg_temp.qab_card(4, 1) AS qab_nobody \gset
SELECT pg_temp.qab_card(5, 1) AS qab_foreign \gset
SELECT pg_temp.qab_call('anon', '{"role":"anon"}', format('SELECT platform.staff_conversation_lead_card_v1(%L, %L)',
  pg_temp.qab_id(1), pg_temp.qab_id(5001))) AS qab_anon \gset
SELECT pg_temp.qab_call('service_role', '{"role":"service_role"}', format('SELECT platform.staff_conversation_lead_card_v1(%L, %L)',
  pg_temp.qab_id(1), pg_temp.qab_id(5001))) AS qab_service \gset
SELECT pg_temp.qab_assert(:'qab_nobody'::JSONB ->> 'error' = '42501' AND :'qab_foreign'::JSONB ->> 'error' = '42501'
  AND :'qab_anon'::JSONB ->> 'error' = '42501' AND :'qab_service'::JSONB ->> 'error' = '42501',
  'refused: ' || :'qab_nobody' || :'qab_foreign' || :'qab_anon' || :'qab_service');

-- 3. «Неразобранное»: both cards stay, the test one is marked, and the number counts only the real lead.
SELECT pg_temp.qab_call('authenticated', (SELECT claims FROM qab_actors WHERE n = 2),
  'SELECT platform.staff_sales_unsorted_v1()') AS qab_pool \gset
SELECT pg_temp.qab_assert((:'qab_pool'::JSONB ->> 'eligible')::BOOLEAN AND (:'qab_pool'::JSONB ->> 'total')::INTEGER = 1
  AND (SELECT jsonb_agg(jsonb_build_array(r ->> 'lead_id', r ->> 'is_test') ORDER BY r ->> 'lead_id')
    FROM jsonb_array_elements(:'qab_pool'::JSONB -> 'rows') AS r)
    = jsonb_build_array(jsonb_build_array(pg_temp.qab_id(7002), 'false'), jsonb_build_array(pg_temp.qab_id(7007), 'true')),
  'unsorted without the test lead in the number: ' || :'qab_pool');

-- 4. Only a signed-in member may call either function.
SELECT pg_temp.qab_assert(has_function_privilege('authenticated', 'platform.staff_conversation_lead_card_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.staff_conversation_lead_card_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.staff_conversation_lead_card_v1(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('evo_ai_agent', 'platform.staff_conversation_lead_card_v1(uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.staff_sales_unsorted_v1()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.staff_sales_unsorted_v1()', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.staff_sales_unsorted_v1()', 'EXECUTE'), 'function rights');

\echo QA_BOARDS_SUITE_PASSED
ROLLBACK;
