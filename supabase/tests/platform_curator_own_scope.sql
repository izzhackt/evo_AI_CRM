\set ON_ERROR_STOP on
-- Boundary suite for migration 492: a curator works with admissions only (владелец 28.12.2026). Runs right after 492, matched by
-- name, in one transaction that is rolled back. Synthetic data only: no provider, no WhatsApp, no Claude, no network, no real
-- person or number.
--
-- Proves:
--  1. posture: the private helpers are closed to every API role, the changed functions keep their grants;
--  2. chats: the shared sales queue opens only to those who work in sales; a curator reads the chats of the clients whose cases
--     are theirs (own, department, direction, granted case), whether or not the chat itself is linked to the case. The list, the
--     thread, the direct table reads, the unanswered chats and the right to answer agree, and the set equals the per-row check;
--  3. search looks inside the visible chats: 230 newer hidden matches do not push the curator's own out;
--  4. «Открыть дело»: the case of the chat's client, only one the person reads, open before closed;
--  5. AI agents: directions of the staff card and of the role scope together, none - no curator agent; a foreign agent is refused;
--  6. the sales assistant: every one of its commands needs work in sales on top of the AI right;
--  7. the reads work in a read-only transaction («Смотреть как», 490); another organization, anon and service_role are refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A492_CURATOR_OWN_SCOPE_SUITE_START

CREATE FUNCTION pg_temp.a492_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('49200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a492_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A492: %', message; END IF;
END
$$;
-- The statement as another identity. The statement returns one JSONB; an error comes back as {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.a492_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
GRANT EXECUTE ON FUNCTION pg_temp.a492_id(INTEGER), pg_temp.a492_assert(BOOLEAN, TEXT) TO authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- People. own/department/organization/direction/record is the scope of the working role; the AI right is organization-wide for
-- everyone, as in production.
--   1 system admin            2 sales (own)                 3 sales manager (organization)
--   4 curator, own cases, MY in the card                    5 curator, own cases + direction CN by role, CN in the card
--   6 curator, own cases, AE and EUROPE in the card         7 head of admissions (department), no direction anywhere
--   8 reads only the sales report and chats                 9 admin of another organization
--  10 curator, own cases + direction EUROPE by role, MY in the card   11 leads without the report, and own cases; TR in the card
--  12 curator, own cases, CN in the card                   13 one granted case
-- Sales person 2 has CN in the card: a direction alone gives no agent.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a492_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, department INTEGER,
  card TEXT[], claims TEXT);
INSERT INTO a492_actors(n, org, coarse, department, card) VALUES
  (1, 1, 'admin', NULL, '{}'), (2, 1, NULL, 901, '{CN}'), (3, 1, NULL, 901, '{}'), (4, 1, NULL, 902, '{MY}'),
  (5, 1, NULL, 902, '{CN}'), (6, 1, NULL, 902, '{AE,EUROPE}'), (7, 1, NULL, 902, '{}'), (8, 1, NULL, 901, '{}'),
  (9, 2, 'admin', NULL, '{}'), (10, 1, NULL, 902, '{MY}'), (11, 1, NULL, 901, '{TR}'), (12, 1, NULL, 902, '{CN}'),
  (13, 1, NULL, 903, '{}');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a492_id(1), 'A492 Fictional organization', 'active'), (pg_temp.a492_id(2), 'A492 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a492_id(100 + n), 'a492-' || n || '@example.invalid', '{}'::JSONB FROM a492_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a492_id(200 + n), pg_temp.a492_id(100 + n), 'A492 Actor ' || n, 'active', 1 FROM a492_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a492_id(300 + a.n), pg_temp.a492_id(a.org), pg_temp.a492_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a492_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.a492_id(301), pg_temp.a492_id(309));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a492_id(401), pg_temp.a492_id(1), 'organization', pg_temp.a492_id(1), 1),
  (pg_temp.a492_id(402), pg_temp.a492_id(2), 'organization', pg_temp.a492_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a492_id(1), pg_temp.a492_id(301), pg_temp.a492_id(401), 1, 1, TRUE, 'system', 'A492 synthetic scope', pg_temp.a492_id(601)),
  (pg_temp.a492_id(2), pg_temp.a492_id(309), pg_temp.a492_id(402), 1, 1, TRUE, 'system', 'A492 synthetic scope', pg_temp.a492_id(602));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.a492_id(901), pg_temp.a492_id(1), 'A492 Sales'), (pg_temp.a492_id(902), pg_temp.a492_id(1), 'A492 Admissions'),
  (pg_temp.a492_id(903), pg_temp.a492_id(1), 'A492 Guests');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id)
  SELECT pg_temp.a492_id(1), pg_temp.a492_id(300 + n), pg_temp.a492_id(department) FROM a492_actors WHERE department IS NOT NULL;
INSERT INTO platform.staff_direction_assignments(organization_id, membership_id, direction_code)
  SELECT pg_temp.a492_id(1), pg_temp.a492_id(300 + n), code FROM a492_actors, unnest(card) AS code;

-- ---------------------------------------------------------------------------
-- Chats 1..12 (12 is in the other organization). Every chat but 7 sits in the sales queue; only 6 and 7 carry a case themselves.
--   1 lead only                              2 student of curator 4 (MY)         3 student of curator 5 (CN)
--   4 student of curator 12 (CN)             5 closed case of curator 4 (MY)     6 the chat names the case of curator 4
--   7 curator queue, curator 4               8 student of curator 6 (EUROPE)     9 case without a curator yet (MY)
--  10 a closed case of curator 4 (MY) and an open one of curator 5 (CN)         11 no lead and no case
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a492_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a492_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '6 hours'));

SET LOCAL session_replication_role = replica;

INSERT INTO platform_private.wazzup_channels(organization_id, channel_id, transport, phone_last4, phone_sha256, request_id) VALUES
  (pg_temp.a492_id(1), pg_temp.a492_id(9001), 'whatsapp', '0492', repeat('a', 64), pg_temp.a492_id(9101)),
  (pg_temp.a492_id(2), pg_temp.a492_id(9002), 'whatsapp', '0493', repeat('b', 64), pg_temp.a492_id(9102));

-- The chat number is the client number too; 100+ are the extra clients of part 3.
CREATE FUNCTION pg_temp.a492_add_client(p_n INTEGER, p_org INTEGER) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state,
    created_at, updated_at)
  SELECT pg_temp.a492_id(5000 + p_n), pg_temp.a492_id(p_org), 'A492 Fictional client ' || p_n,
    platform_private.normalize_person_name('A492 Fictional client ' || p_n), '+99600000' || lpad(p_n::TEXT, 4, '0'),
    platform_private.normalize_person_phone('+99600000' || lpad(p_n::TEXT, 4, '0')), 'active',
    clock_timestamp() - INTERVAL '30 days', clock_timestamp() - INTERVAL '30 days'
$$;
CREATE FUNCTION pg_temp.a492_add_lead(p_n INTEGER, p_org INTEGER, p_owner INTEGER) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state,
    created_at, updated_at)
  VALUES (pg_temp.a492_id(7000 + p_n), pg_temp.a492_id(p_org), pg_temp.a492_id(5000 + p_n), pg_temp.a492_id(p_owner), 'qualified',
    'whatsapp', 'open', clock_timestamp() - INTERVAL '20 days', clock_timestamp() - INTERVAL '2 days')
$$;
-- A chat and its one inbound message at p_minute, with the common phrase of the search test. A chat that names a case itself
-- must be linked to the old provider (044, 060): that is why every live chat names none.
CREATE FUNCTION pg_temp.a492_add_chat(p_n INTEGER, p_org INTEGER, p_minute INTEGER, p_case UUID DEFAULT NULL,
  p_curator INTEGER DEFAULT NULL, p_lead BOOLEAN DEFAULT TRUE) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, student_case_id,
    current_curator_membership_id, subject, current_scope_id, current_scope_version, created_from_webhook_event_id,
    canonical_client_id, canonical_lead_id, created_at, updated_at, sales_authority_source, wazzup_channel_id,
    amocrm_account_id, amocrm_lead_id, amocrm_contact_id)
  SELECT pg_temp.a492_id(10000 + p_n), pg_temp.a492_id(p_org), pg_temp.a492_id(CASE p_org WHEN 1 THEN 301 ELSE 309 END),
    CASE WHEN p_curator IS NULL THEN 'sales' ELSE 'curator' END::platform.communication_queue, p_case,
    CASE WHEN p_curator IS NOT NULL THEN pg_temp.a492_id(p_curator) END, 'A492 chat ' || p_n, pg_temp.a492_id(400 + p_org), 1,
    pg_temp.a492_id(30000 + p_n), pg_temp.a492_id(5000 + p_n), CASE WHEN p_lead THEN pg_temp.a492_id(7000 + p_n) END, t0, t0,
    CASE WHEN p_case IS NULL THEN 'platform_intake' ELSE 'provider_linked' END, pg_temp.a492_id(9000 + p_org),
    CASE WHEN p_case IS NOT NULL THEN 492 END, CASE WHEN p_case IS NOT NULL THEN 4920000 + p_n END,
    CASE WHEN p_case IS NOT NULL THEN 4929000 + p_n END
  FROM a492_clock;
  INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction, body_text,
    language, source_webhook_event_id, created_at, message_identity_source)
  SELECT pg_temp.a492_id(20000 + p_n), pg_temp.a492_id(p_org), pg_temp.a492_id(10000 + p_n), pg_temp.a492_id(9999), 'inbound',
    'Выдуманный вопрос про общежитие ' || p_n, 'ru', pg_temp.a492_id(40000 + p_n), t0 + p_minute * INTERVAL '1 minute',
    'private_waha_history_binding'
  FROM a492_clock;
END
$$;

SELECT pg_temp.a492_add_client(n, 1) FROM generate_series(1, 11) AS n;
SELECT pg_temp.a492_add_client(12, 2);
SELECT pg_temp.a492_add_lead(n, 1, 302) FROM generate_series(1, 10) AS n;
SELECT pg_temp.a492_add_lead(12, 2, 309);

INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, pipeline_stage, canonical_client_id, canonical_lead_id, admissions_direction, created_at)
SELECT pg_temp.a492_id(800 + c.id), pg_temp.a492_id(1), pg_temp.a492_id(302),
  CASE WHEN c.curator IS NOT NULL THEN pg_temp.a492_id(c.curator) END, 'synthetic:a492:' || c.id, 'A492 Fictional student ' || c.id,
  c.direction, 'Bachelor', 'contract_confirmed', c.state::platform.student_case_state,
  CASE WHEN c.state <> 'pending' THEN clock_timestamp() - INTERVAL '10 days' END,
  CASE WHEN c.state = 'closed' THEN clock_timestamp() - INTERVAL '1 day' END,
  pg_temp.a492_id(401), 1, 'new', pg_temp.a492_id(5000 + c.client), pg_temp.a492_id(7000 + c.client), c.direction,
  clock_timestamp() - INTERVAL '15 days' + c.id * INTERVAL '1 minute'
FROM (VALUES (2, 2, 304, 'active', 'MY'), (3, 3, 305, 'active', 'CN'), (4, 4, 312, 'active', 'CN'), (5, 5, 304, 'closed', 'MY'),
  (6, 6, 304, 'active', 'MY'), (7, 7, 304, 'active', 'MY'), (8, 8, 306, 'active', 'EUROPE'), (9, 9, NULL::INTEGER, 'pending', 'MY'),
  -- The closed case of chat 10 is the newer one: «open before closed» must not be «newest first».
  (10, 10, 305, 'active', 'CN'), (11, 10, 304, 'closed', 'MY')) AS c(id, client, curator, state, direction);

SELECT pg_temp.a492_add_chat(n, 1, n) FROM unnest(ARRAY[1, 2, 3, 4, 5, 8, 9, 10]) AS n;
SELECT pg_temp.a492_add_chat(6, 1, 6, pg_temp.a492_id(806));
SELECT pg_temp.a492_add_chat(7, 1, 7, pg_temp.a492_id(807), 304);
SELECT pg_temp.a492_add_chat(11, 1, 11, p_lead => FALSE);
SELECT pg_temp.a492_add_chat(12, 2, 12);

SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Roles, granted with the real commands of the staff section.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a492_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a492_roles VALUES
 (pg_temp.a492_id(1101), 'Common', '["ai.agent.manage","ai.agent.use","organization.read"]', 1110),
 (pg_temp.a492_id(1102), 'Sales', '["client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","lead.sales.workflow.manage","sales.register.read","staff.task.read"]', 1120),
 (pg_temp.a492_id(1103), 'Admissions', '["case.read.full","client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","profile.read.full","staff.task.read"]', 1130),
 (pg_temp.a492_id(1104), 'Direction', '["case.read.full","communication.manual.send","communication.read.full","lead.read","profile.read.full"]', 1140),
 (pg_temp.a492_id(1105), 'Sales report', '["communication.manual.send","communication.read.full","sales.register.read"]', 1150),
 -- A granted record takes a role whose every right applies to a case.
 (pg_temp.a492_id(1106), 'One case', '["case.read.full","communication.manual.send","communication.read.full","profile.read.full"]', 1160),
 (pg_temp.a492_id(1107), 'Leads', '["communication.manual.send","communication.read.full","lead.read","lead.sales.workflow.manage"]', 1170);
CREATE TEMP TABLE a492_grants(member INTEGER, role_id UUID, scope JSONB);
INSERT INTO a492_grants
  SELECT n, pg_temp.a492_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a492_id(1), 'resourceKind', NULL)
  FROM a492_actors WHERE org = 1 AND n <> 1;
INSERT INTO a492_grants
  SELECT g.member, pg_temp.a492_id(1100 + g.role), jsonb_build_object('kind', g.kind, 'key', g.key, 'resourceKind', g.resource)
  FROM (VALUES
    (2, 2, 'own', NULL, NULL), (3, 2, 'organization', pg_temp.a492_id(1)::TEXT, NULL), (4, 3, 'own', NULL, NULL),
    (5, 3, 'own', NULL, NULL), (5, 4, 'direction', 'CN', NULL), (6, 3, 'own', NULL, NULL),
    (7, 3, 'department', pg_temp.a492_id(902)::TEXT, NULL), (8, 5, 'own', NULL, NULL), (10, 3, 'own', NULL, NULL),
    (10, 4, 'direction', 'EUROPE', NULL), (11, 7, 'own', NULL, NULL), (11, 3, 'own', NULL, NULL), (12, 3, 'own', NULL, NULL),
    (13, 6, 'record', pg_temp.a492_id(803)::TEXT, 'student_case')) AS g(member, role, kind, key, resource);
CREATE TEMP TABLE a492_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a492_id(1);
GRANT SELECT ON a492_roles, a492_grants, a492_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a492_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a492_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a492_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a492_admin_setup';
SET LOCAL ROLE authenticated;
DO $a492_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a492_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a492_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A492 ' || r.label, 'description', 'Migration 492 synthetic role',
        'permissionKeys', r.keys), 'A492 create role', pg_temp.a492_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a492_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a492_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A492 publish role', pg_temp.a492_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT member FROM a492_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id, g.scope::TEXT),
      jsonb_agg(DISTINCT jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1))
      INTO items, bindings FROM a492_grants g WHERE g.member = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a492_id(1), pg_temp.a492_id(300 + m),
      (SELECT access_version FROM a492_versions WHERE membership_id = pg_temp.a492_id(300 + m)), items, bindings,
      'A492 grant roles', pg_temp.a492_id(2000 + m));
  END LOOP;
END
$a492_roles$;
RESET ROLE;
UPDATE a492_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a492_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a492_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- What each person gets. The curator-queue chat 7 is not part of the shared sales queue. «Ждут» (486) shows a visible chat only
-- together with a readable case or lead, so it is a part of the chats: sales do not open cases, curator 4 has lost chat 10 to the
-- curator of the open case.
CREATE TEMP TABLE a492_expected(n INTEGER PRIMARY KEY, chats INTEGER[], waiting INTEGER[], agents TEXT[], assistant BOOLEAN);
INSERT INTO a492_expected VALUES
  (1, '{1,2,3,4,5,6,7,8,9,10,11}', '{1,2,3,4,5,6,7,8,9,10,11}',
    '{curator-ae,curator-cn,curator-eu,curator-my,curator-tr,director,sales}', TRUE),
  (2, '{1,2,3,4,5,6,8,9,10,11}', '{1,5,11}', '{sales}', TRUE),
  (3, '{1,2,3,4,5,6,7,8,9,10,11}', '{1,5,11}', '{sales}', TRUE),
  (4, '{2,5,6,7,10}', '{2,5,6,7}', '{curator-my}', FALSE),
  (5, '{3,4,10}', '{3,4,10}', '{curator-cn}', FALSE),
  (6, '{8}', '{8}', '{curator-ae,curator-eu}', FALSE),
  (7, '{2,3,4,5,6,7,8,10}', '{2,3,4,5,6,7,8,10}', '{}', FALSE),
  (8, '{1,2,3,4,5,6,8,9,10,11}', '{11}', '{}', TRUE),
  (10, '{8}', '{8}', '{curator-eu,curator-my}', FALSE),
  (11, '{1,2,3,4,5,6,8,9,10,11}', '{11}', '{curator-tr,sales}', TRUE),
  (12, '{4}', '{4}', '{curator-cn}', FALSE),
  (13, '{3}', '{3}', '{}', FALSE);

CREATE FUNCTION pg_temp.a492_staff(p_n INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a492_call('authenticated', (SELECT claims FROM a492_actors WHERE n = p_n), p_sql)
$$;
-- Chat numbers of a JSON array of chat ids, ascending; an error of the call is an error here.
CREATE FUNCTION pg_temp.a492_nums(p_ids JSONB) RETURNS INTEGER[] LANGUAGE plpgsql AS $$
BEGIN
  IF jsonb_typeof(p_ids) = 'object' THEN RAISE EXCEPTION 'A492: the call failed: %', p_ids; END IF;
  RETURN ARRAY(SELECT right(id, 12)::INTEGER - 10000 FROM jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(p_ids) = 'array' THEN p_ids ELSE '[]'::JSONB END) AS id ORDER BY 1);
END
$$;
CREATE FUNCTION pg_temp.a492_list(p_n INTEGER) RETURNS INTEGER[] LANGUAGE SQL AS $$
  SELECT pg_temp.a492_nums(pg_temp.a492_staff(p_n, format(
    'SELECT jsonb_agg(p.conversation_id) FROM platform.staff_communication_page(%L, 100) AS p', pg_temp.a492_id(1))))
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a492_assert((SELECT count(*) = 3 AND bool_and(p.prosecdef AND p.provolatile = 's'
    AND p.proconfig = ARRAY['search_path=""']::TEXT[]
    AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin', 'evo_ai_agent']) AS r(name)
      WHERE has_function_privilege(r.name, p.oid, 'EXECUTE')))
  FROM pg_proc p WHERE p.oid IN ('platform_private.staff_works_sales(uuid,uuid)'::REGPROCEDURE,
    'platform_private.staff_chat_case_contexts(uuid,uuid[])'::REGPROCEDURE,
    'platform_private.ai_assistant_actor(uuid,text)'::REGPROCEDURE)),
  'the private helpers are STABLE definers with an empty search_path and closed to every API role');
SELECT pg_temp.a492_assert((SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (p.pronamespace <> 'platform_private'::REGNAMESPACE)
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
  FROM pg_proc p WHERE p.oid IN ('platform.staff_conversation_case_v1(uuid,uuid)'::REGPROCEDURE,
    'platform_private.staff_access_evaluate(uuid,uuid,text,text,uuid,boolean)'::REGPROCEDURE,
    'platform_private.staff_visible_ids_v1(uuid,uuid,text,text,uuid[])'::REGPROCEDURE,
    'platform_private.ai_agent_role_keys(uuid,uuid,boolean)'::REGPROCEDURE,
    'private.staff_communication_message_search(uuid,text,integer,platform.communication_queue)'::REGPROCEDURE)
    OR p.prosrc LIKE '%ai_assistant_actor(%' AND p.pronamespace = 'platform'::REGNAMESPACE),
  'the reads and the assistant commands go to authenticated only; the private rules stay private');

-- ---------------------------------------------------------------------------
-- 2. Chats: who sees what, the same everywhere.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a492_assert(pg_temp.a492_list(e.n) = e.chats,
  'the chat list of person ' || e.n || ': ' || pg_temp.a492_list(e.n)::TEXT || ', expected ' || e.chats::TEXT)
FROM a492_expected e;
SELECT pg_temp.a492_assert(
  pg_temp.a492_nums(pg_temp.a492_staff(e.n, 'SELECT jsonb_agg(c.id) FROM platform.communication_conversations AS c')) = e.chats
  AND pg_temp.a492_nums(pg_temp.a492_staff(e.n,
    'SELECT jsonb_agg(m.conversation_id) FROM platform.communication_messages AS m')) = e.chats,
  'the direct table reads of person ' || e.n || ' give the same chats')
FROM a492_expected e;
SELECT pg_temp.a492_assert(CASE WHEN chat.n = ANY (e.chats) THEN thread = '1'::JSONB ELSE thread ->> 'error' = '42501' END,
  'person ' || e.n || ', thread ' || chat.n || ': ' || thread::TEXT)
FROM a492_expected e CROSS JOIN generate_series(1, 12) AS chat(n)
CROSS JOIN LATERAL (SELECT pg_temp.a492_staff(e.n, format(
  'SELECT to_jsonb(count(*)) FROM platform.staff_whatsapp_message_page(%L, %L, 50)', pg_temp.a492_id(1),
  pg_temp.a492_id(10000 + chat.n)))) AS opened(thread);
-- The set equals the per-row check, and whoever reads a chat here may answer it.
SELECT pg_temp.a492_assert(
  ARRAY(SELECT right(v.id::TEXT, 12)::INTEGER - 10000 FROM platform_private.staff_visible_ids_v1(pg_temp.a492_id(1),
    pg_temp.a492_id(300 + e.n), 'communication.read.full', 'conversation') AS v(id) ORDER BY 1) = e.chats
  AND ARRAY(SELECT c FROM generate_series(1, 12) AS c WHERE platform_private.staff_can_access(pg_temp.a492_id(1),
    pg_temp.a492_id(300 + e.n), 'communication.read.full', 'conversation', pg_temp.a492_id(10000 + c)) ORDER BY 1) = e.chats
  AND ARRAY(SELECT c FROM generate_series(1, 12) AS c WHERE platform_private.staff_can_access(pg_temp.a492_id(1),
    pg_temp.a492_id(300 + e.n), 'communication.manual.send', 'conversation', pg_temp.a492_id(10000 + c)) ORDER BY 1) = e.chats
  AND ARRAY(SELECT right(v.id::TEXT, 12)::INTEGER - 10000 FROM platform_private.staff_visible_ids_v1(pg_temp.a492_id(1),
    pg_temp.a492_id(300 + e.n), 'communication.read.full', 'conversation',
    ARRAY[pg_temp.a492_id(10002), pg_temp.a492_id(10003), pg_temp.a492_id(10012)]) AS v(id) ORDER BY 1)
    = ARRAY(SELECT c FROM unnest(ARRAY[2, 3]) AS c WHERE c = ANY (e.chats) ORDER BY 1),
  'person ' || e.n || ': the set, the per-row check, the right to answer and a set limited to given chats agree')
FROM a492_expected e;
SELECT pg_temp.a492_assert(waiting.chats = e.waiting,
  'person ' || e.n || ', the unanswered chats: ' || waiting.chats::TEXT || ', expected ' || e.waiting::TEXT)
FROM a492_expected e CROSS JOIN LATERAL (SELECT pg_temp.a492_nums(pg_temp.a492_staff(e.n, format(
  $q$SELECT jsonb_agg(c -> 'conversation_id') FROM jsonb_array_elements(platform.staff_waiting_chats_v1(%L) -> 'chats') AS c$q$,
  pg_temp.a492_id(1))))) AS waiting(chats);

-- The case moves to another curator: the chat moves with it at once, nothing is stored on the chat.
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET current_curator_membership_id = pg_temp.a492_id(312) WHERE id = pg_temp.a492_id(802);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a492_assert(pg_temp.a492_list(4) = '{5,6,7,10}' AND pg_temp.a492_list(12) = '{2,4}' AND 2 = ANY (pg_temp.a492_list(2)),
  'the chat follows the curator of the case');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET current_curator_membership_id = pg_temp.a492_id(304) WHERE id = pg_temp.a492_id(802);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 3. Search. 230 newer chats with the same phrase, all of them leads.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
SELECT count(*) FROM (SELECT pg_temp.a492_add_client(n, 1), pg_temp.a492_add_lead(n, 1, 302), pg_temp.a492_add_chat(n, 1, n)
  FROM generate_series(101, 330) AS n) AS extra;
SET LOCAL session_replication_role = origin;
CREATE FUNCTION pg_temp.a492_search(p_n INTEGER, p_query TEXT) RETURNS INTEGER[] LANGUAGE SQL AS $$
  SELECT pg_temp.a492_nums(pg_temp.a492_staff(p_n, format(
    'SELECT jsonb_agg(s.conversation_id) FROM platform.staff_communication_message_search(%L, %L, 50) AS s', pg_temp.a492_id(1), p_query)))
$$;
SELECT pg_temp.a492_assert(pg_temp.a492_search(4, 'про общежитие') = '{2,5,6,7,10}' AND pg_temp.a492_search(6, 'про общежитие') = '{8}',
  'a curator finds the own chats behind 230 newer hidden ones: ' || pg_temp.a492_search(4, 'про общежитие')::TEXT);
SELECT pg_temp.a492_assert(pg_temp.a492_search(4, 'про общежитие 1') = '{10}', 'and nothing from a hidden chat');
SELECT pg_temp.a492_assert(cardinality(pg_temp.a492_search(2, 'про общежитие')) = 50
  AND 330 = ANY (pg_temp.a492_search(2, 'про общежитие')) AND NOT 7 = ANY (pg_temp.a492_search(2, 'про общежитие 7')),
  'sales still get the newest matches of the shared queue, without the curator queue');

-- ---------------------------------------------------------------------------
-- 4. «Открыть дело».
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a492_case(p_n INTEGER, p_chat INTEGER) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v JSONB := pg_temp.a492_staff(p_n, format('SELECT to_jsonb(platform.staff_conversation_case_v1(%L, %L))',
  pg_temp.a492_id(1), pg_temp.a492_id(10000 + p_chat)));
BEGIN
  RETURN CASE jsonb_typeof(v) WHEN 'object' THEN v ->> 'error' WHEN 'string' THEN (right(v #>> '{}', 12)::INTEGER - 800)::TEXT ELSE '-' END;
END
$$;
SELECT pg_temp.a492_assert(pg_temp.a492_case(c.person, c.chat) = c.answer,
  'person ' || c.person || ', the case of chat ' || c.chat || ': ' || pg_temp.a492_case(c.person, c.chat) || ', expected ' || c.answer)
FROM (VALUES (4, 2, '2'), (4, 5, '5'), (4, 6, '6'), (4, 7, '-'), (5, 4, '4'), (7, 8, '8'), (13, 3, '3'),
  -- Two cases of one client: each curator gets the own one, the admin the open one, though the closed one is newer.
  (5, 10, '10'), (4, 10, '11'), (1, 10, '10'), (7, 10, '10'),
  -- Sales read the chat but not the case; a chat of a lead has no case; a hidden, foreign or unknown chat is refused.
  (2, 2, '-'), (1, 1, '-'), (1, 11, '-'), (4, 1, '42501'), (4, 3, '42501'), (1, 12, '42501'), (1, 99, '42501')) AS c(person, chat, answer);

-- ---------------------------------------------------------------------------
-- 5. AI agents.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a492_agents(p_n INTEGER) RETURNS TEXT[] LANGUAGE plpgsql AS $$
DECLARE v JSONB := pg_temp.a492_staff(p_n, format('SELECT platform.ai_agents_list_v1(%L)', pg_temp.a492_id(1)));
BEGIN
  IF v ? 'error' THEN RAISE EXCEPTION 'A492: the agent list of person % failed: %', p_n, v; END IF;
  RETURN ARRAY(SELECT e ->> 'key' FROM jsonb_array_elements(v -> 'agents') AS e ORDER BY 1);
END
$$;
SELECT pg_temp.a492_assert(pg_temp.a492_agents(e.n) = e.agents,
  'the agents of person ' || e.n || ': ' || pg_temp.a492_agents(e.n)::TEXT || ', expected ' || e.agents::TEXT)
FROM a492_expected e;
-- The page, the runs and the assignment of a foreign agent are refused; an own one reaches the «disabled» check (55000).
SELECT pg_temp.a492_assert(CASE WHEN agent.key = ANY (e.agents)
    THEN page.answer ->> 'error' IS NULL AND runs.answer ->> 'error' IS NULL AND started.answer ->> 'error' = '55000'
    ELSE page.answer ->> 'error' = '42501' AND runs.answer ->> 'error' = '42501' AND started.answer ->> 'error' = '42501' END,
  'person ' || e.n || ', agent ' || agent.key)
FROM a492_expected e
CROSS JOIN (SELECT unnest(agents) AS key FROM a492_expected WHERE n = 1) AS agent
CROSS JOIN LATERAL (SELECT pg_temp.a492_staff(e.n, format('SELECT platform.ai_agents_get_v1(%L, %L)', pg_temp.a492_id(1), agent.key))) AS page(answer)
CROSS JOIN LATERAL (SELECT pg_temp.a492_staff(e.n, format('SELECT platform.ai_agents_runs_list_v1(%L, %L)', pg_temp.a492_id(1), agent.key))) AS runs(answer)
CROSS JOIN LATERAL (SELECT pg_temp.a492_staff(e.n, format('SELECT platform.ai_agents_run_authorize_v1(%L, %L)', pg_temp.a492_id(1), agent.key))) AS started(answer);
-- The admin changes the card: the agent changes with it, no new sign-in.
DELETE FROM platform.staff_direction_assignments WHERE membership_id = pg_temp.a492_id(304);
SELECT pg_temp.a492_assert(pg_temp.a492_agents(4) = '{}', 'the direction is taken off the card: no agent');
INSERT INTO platform.staff_direction_assignments(organization_id, membership_id, direction_code)
  VALUES (pg_temp.a492_id(1), pg_temp.a492_id(304), 'TR'), (pg_temp.a492_id(1), pg_temp.a492_id(304), 'MY');
SELECT pg_temp.a492_assert(pg_temp.a492_agents(4) = '{curator-my,curator-tr}' AND pg_temp.a492_list(4) = '{2,5,6,7,10}',
  'a second direction adds its agent and opens no chat');
DELETE FROM platform.staff_direction_assignments WHERE membership_id = pg_temp.a492_id(304) AND direction_code = 'TR';
-- The direction role of person 10 is taken back: its agent and its chats go with it, the card stays.
SET LOCAL session_replication_role = replica;
UPDATE platform.staff_role_assignments SET revoked_at = statement_timestamp()
  WHERE membership_id = pg_temp.a492_id(310) AND scope_kind = 'direction' AND revoked_at IS NULL;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a492_assert(pg_temp.a492_agents(10) = '{curator-my}' AND pg_temp.a492_list(10) = '{}',
  'a revoked direction role gives neither the agent nor the chats');

-- ---------------------------------------------------------------------------
-- 6. «Помощник в чате ОП»: every command that asks who calls. All arguments but the organization are NULL, so nothing is written:
-- the caller is checked before the arguments.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a492_assistant AS
SELECT p.oid::REGPROCEDURE::TEXT AS signature, format('SELECT to_jsonb(x) FROM (SELECT platform.%I(%L%s)) AS x', p.proname,
  pg_temp.a492_id(1), (SELECT string_agg(', NULL::' || format_type(t.oid, NULL), '' ORDER BY t.place)
    FROM unnest(p.proargtypes::OID[]) WITH ORDINALITY AS t(oid, place) WHERE t.place > 1)) AS call
FROM pg_proc p WHERE p.pronamespace = 'platform'::REGNAMESPACE AND p.prosrc LIKE '%platform_private.ai_assistant_actor(%';
SELECT pg_temp.a492_assert((SELECT count(*) > 0 FROM a492_assistant)
  AND NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'platform'::REGNAMESPACE AND p.proname LIKE 'ai\_agent\_%'
    AND p.prosrc LIKE '%ai_staff_actor(%'), 'no assistant command asks only for the AI right');
SELECT pg_temp.a492_assert(COALESCE(answer ->> 'message' = 'ai_agent_forbidden', FALSE) IS DISTINCT FROM e.assistant,
  'person ' || e.n || ', ' || f.signature || ': ' || answer::TEXT)
FROM a492_expected e CROSS JOIN a492_assistant f CROSS JOIN LATERAL (SELECT pg_temp.a492_staff(e.n, f.call)) AS called(answer);

-- ---------------------------------------------------------------------------
-- 7. «Смотреть как» reads in a read-only transaction; strangers are refused.
-- ---------------------------------------------------------------------------
SAVEPOINT a492_read_only;
SET TRANSACTION READ ONLY;
SELECT pg_temp.a492_assert(current_setting('transaction_read_only') = 'on' AND pg_temp.a492_list(4) = '{2,5,6,7,10}'
  AND pg_temp.a492_search(4, 'про общежитие') = '{2,5,6,7,10}' AND pg_temp.a492_case(4, 2) = '2'
  AND pg_temp.a492_agents(4) = '{curator-my}', 'the curator''s reads work in a read-only transaction');
ROLLBACK TO SAVEPOINT a492_read_only;

SELECT pg_temp.a492_assert(pg_temp.a492_staff(9, format('SELECT to_jsonb(count(*)) FROM platform.staff_communication_page(%L, 100)',
    pg_temp.a492_id(1))) ->> 'error' = '42501' AND pg_temp.a492_case(9, 2) = '42501'
  AND pg_temp.a492_nums(pg_temp.a492_staff(9, 'SELECT jsonb_agg(c.id) FROM platform.communication_conversations AS c')) = '{12}',
  'the admin of another organization sees only that organization');
SELECT pg_temp.a492_assert(pg_temp.a492_call(r.name, jsonb_build_object('role', r.name)::TEXT, format(
    'SELECT to_jsonb(platform.staff_conversation_case_v1(%L, %L))', pg_temp.a492_id(1), pg_temp.a492_id(10002))) ->> 'error' = '42501',
  r.name || ' is refused') FROM (VALUES ('anon'), ('service_role')) AS r(name);

SELECT 'A492_CURATOR_OWN_SCOPE_SUITE_PASSED' AS a492_suite_marker;
ROLLBACK;
