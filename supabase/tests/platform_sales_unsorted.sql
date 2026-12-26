\set ON_ERROR_STOP on
-- Boundary suite for migration 470 «Неразобранное» (владелец 26.12.2026). Runs right after 470, matched by name, in one
-- transaction that is rolled back; synthetic organization, members and numbers, no message to anyone.
-- Proves: without a rotation a new chat gets a lead nobody owns, and an existing open lead is still linked; sales managers
-- see the pool although they cannot read an ownerless lead itself; other staff and anon get nothing; one manager takes the
-- lead and the next one is refused; an ownerless lead without a chat stays outside; with a rotation the hand-out is as before.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo A470_SALES_UNSORTED_SUITE_START

CREATE FUNCTION pg_temp.a470_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a470_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A470: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a470_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a470_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a470_call('service_role', '{"role":"service_role"}', p_sql)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a470_id(INTEGER), pg_temp.a470_assert(BOOLEAN, TEXT) TO authenticated, anon, service_role;

-- Fixture: 1 system admin (takes the intake), 2 and 3 sales managers of one department, 4 admissions staff.
CREATE TEMP TABLE a470_actors(n INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO a470_actors(n, coarse) VALUES (1, 'admin'), (2, NULL), (3, NULL), (4, NULL);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a470_id(1), 'A470 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a470_id(100 + n), 'a470-' || n || '@example.invalid', '{}'::JSONB FROM a470_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a470_id(200 + n), pg_temp.a470_id(100 + n), 'A470 Actor ' || n, 'active', 1 FROM a470_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a470_id(300 + a.n), pg_temp.a470_id(1), pg_temp.a470_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a470_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a470_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a470_id(401), pg_temp.a470_id(1), 'organization', pg_temp.a470_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a470_id(1), pg_temp.a470_id(301), pg_temp.a470_id(401), 1, 1, TRUE, 'system', 'A470 synthetic scope',
    pg_temp.a470_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.a470_id(901), pg_temp.a470_id(1), 'A470 Sales'), (pg_temp.a470_id(902), pg_temp.a470_id(1), 'A470 Admissions');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.a470_id(1), pg_temp.a470_id(302), pg_temp.a470_id(901)),
  (pg_temp.a470_id(1), pg_temp.a470_id(303), pg_temp.a470_id(901)),
  (pg_temp.a470_id(1), pg_temp.a470_id(304), pg_temp.a470_id(902));

CREATE TEMP TABLE a470_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a470_roles VALUES
 (pg_temp.a470_id(1103), 'Sales Manager', '["client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","lead.sales.owner.assign","lead.sales.workflow.manage","staff.task.read"]', 1130),
 (pg_temp.a470_id(1101), 'Admissions', '["client.read","communication.read.full","lead.read","case.read.full","staff.task.read"]', 1110);
CREATE TEMP TABLE a470_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a470_grants VALUES
 (302, pg_temp.a470_id(1103), jsonb_build_object('kind', 'department', 'key', pg_temp.a470_id(901), 'resourceKind', NULL)),
 (303, pg_temp.a470_id(1103), jsonb_build_object('kind', 'department', 'key', pg_temp.a470_id(901), 'resourceKind', NULL)),
 (304, pg_temp.a470_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL));
CREATE TEMP TABLE a470_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a470_id(1);
GRANT SELECT ON a470_roles, a470_grants, a470_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a470_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a470_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a470_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a470_admin_setup';
SET LOCAL ROLE authenticated;
DO $a470_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a470_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a470_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A470 ' || r.label, 'description', 'Migration 470 synthetic role',
        'permissionKeys', r.keys), 'A470 create role', pg_temp.a470_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a470_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a470_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A470 publish role', pg_temp.a470_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a470_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a470_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a470_id(1), pg_temp.a470_id(m),
      (SELECT access_version FROM a470_versions WHERE membership_id = pg_temp.a470_id(m)), items, bindings,
      'A470 grant roles', pg_temp.a470_id(2000 + m));
  END LOOP;
END
$a470_roles$;
RESET ROLE;
UPDATE a470_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a470_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a470_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS a470_m2 FROM a470_actors WHERE n = 2 \gset
SELECT claims AS a470_m3 FROM a470_actors WHERE n = 3 \gset
SELECT claims AS a470_adm FROM a470_actors WHERE n = 4 \gset

CREATE TEMP TABLE a470_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a470_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a470_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a470_id(9001) $$;
CREATE FUNCTION pg_temp.a470_msg(p_id TEXT, p_chat TEXT, p_n INTEGER, p_text TEXT) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a470_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', to_char((SELECT t0 FROM a470_clock) + p_n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'type', 'text', 'isEcho', FALSE, 'text', p_text, 'status', 'inbound')
$$;
CREATE FUNCTION pg_temp.a470_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID; v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message));
BEGIN
  r := pg_temp.a470_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a470_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'A470 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a470_id(1) AND e.provider = 'wazzup' AND e.payload_id = p_message ->> 'messageId';
  RETURN pg_temp.a470_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a470_id(1), v_event,
    pg_temp.a470_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.a470_conv(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a470_id(1) AND b.chat_digits = p_digits
$$;
CREATE FUNCTION pg_temp.a470_lead(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT c.canonical_lead_id FROM platform.communication_conversations c WHERE c.id = pg_temp.a470_conv(p_digits)
$$;
CREATE FUNCTION pg_temp.a470_leads() RETURNS BIGINT LANGUAGE SQL STABLE AS $$
  SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.a470_id(1)
$$;
CREATE FUNCTION pg_temp.a470_pool(p_claims TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a470_call('authenticated', p_claims, 'SELECT platform.staff_sales_unsorted_v1()')
$$;
CREATE FUNCTION pg_temp.a470_take(p_claims TEXT, p_lead UUID, p_request UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a470_call('authenticated', p_claims,
    format('SELECT platform.staff_sales_unsorted_take_v1(%L, %L)', p_lead, p_request))
$$;
CREATE FUNCTION pg_temp.a470_visible(p_claims TEXT, p_lead UUID) RETURNS BOOLEAN LANGUAGE SQL AS $$
  SELECT (pg_temp.a470_call('authenticated', p_claims,
    format('SELECT to_jsonb(count(*)) FROM platform.leads WHERE id = %L', p_lead)))::TEXT = '1'
$$;

SELECT pg_temp.a470_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0070'', %L, %L)',
  pg_temp.a470_id(1), pg_temp.a470_channel(), repeat('c', 64), pg_temp.a470_id(801))) AS a470_bind \gset
SELECT pg_temp.a470_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a470_id(1), pg_temp.a470_channel(), clock_timestamp())) AS a470_obs \gset
SELECT pg_temp.a470_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.a470_id(1), pg_temp.a470_id(802))) AS a470_cfg \gset
SELECT pg_temp.a470_assert((:'a470_cfg'::JSONB ->> 'transport') = 'wazzup', 'fixture: transport wazzup: ' || :'a470_cfg');

-- An existing client with an open lead of manager 302, and an ownerless call lead that never wrote.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state, created_at, updated_at)
SELECT pg_temp.a470_id(500 + c.n), pg_temp.a470_id(1), 'A470 Client ' || c.n, platform_private.normalize_person_name('A470 Client ' || c.n),
  c.phone, platform_private.normalize_person_phone(c.phone), 'active', clock_timestamp() - INTERVAL '30 days', clock_timestamp() - INTERVAL '30 days'
FROM (VALUES (4, '+996000004704'), (5, '+996000004705')) AS c(n, phone);
INSERT INTO platform.leads (id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state, created_at, updated_at)
VALUES
  (pg_temp.a470_id(704), pg_temp.a470_id(1), pg_temp.a470_id(504), pg_temp.a470_id(302), 'qualified', 'office', 'open',
    clock_timestamp() - INTERVAL '20 days', clock_timestamp() - INTERVAL '2 days'),
  (pg_temp.a470_id(705), pg_temp.a470_id(1), pg_temp.a470_id(505), NULL, 'new', 'phone_call', 'open',
    clock_timestamp() - INTERVAL '20 days', clock_timestamp() - INTERVAL '2 days');
SET LOCAL session_replication_role = origin;

-- 1. No rotation: a new chat gets a lead nobody owns.
SELECT pg_temp.a470_ingest(pg_temp.a470_msg('u-1', '996000004701', 1, 'Здравствуйте, интересует Малайзия')) AS a470_u \gset
SELECT pg_temp.a470_lead('996000004701') AS a470_unsorted \gset
SELECT pg_temp.a470_assert(:'a470_u'::JSONB ->> 'outcome' = 'projected' AND pg_temp.a470_leads() = 3
  AND EXISTS (SELECT 1 FROM platform.leads l WHERE l.id = pg_temp.a470_lead('996000004701')
    AND l.current_owner_membership_id IS NULL AND l.stage_key = 'new' AND l.source_key = 'whatsapp')
  AND EXISTS (SELECT 1 FROM platform.audit_events e WHERE e.organization_id = pg_temp.a470_id(1)
    AND e.action = 'conversation.lead.auto' AND e.after_state ->> 'status' = 'unsorted'),
  'a new chat becomes an unsorted lead: ' || :'a470_u');

-- 2. No rotation: an existing open lead is still linked to the chat.
SELECT pg_temp.a470_ingest(pg_temp.a470_msg('k-1', '996000004704', 2, 'Это снова я')) AS a470_k \gset
SELECT pg_temp.a470_assert(pg_temp.a470_lead('996000004704') = pg_temp.a470_id(704) AND pg_temp.a470_leads() = 3,
  'an existing open lead is linked even without a rotation: ' || :'a470_k');

-- 3. Both managers see the pool, though neither can read the ownerless lead itself. The call lead is not in it.
SELECT pg_temp.a470_pool(:'a470_m2') AS a470_p2 \gset
SELECT pg_temp.a470_pool(:'a470_m3') AS a470_p3 \gset
SELECT pg_temp.a470_assert(NOT pg_temp.a470_visible(:'a470_m2', :'a470_unsorted'), 'an ownerless lead stays unreadable');
SELECT pg_temp.a470_assert((:'a470_p2'::JSONB ->> 'eligible')::BOOLEAN AND (:'a470_p2'::JSONB ->> 'total')::INTEGER = 1
  AND :'a470_p2'::JSONB #>> '{rows,0,lead_id}' = :'a470_unsorted'
  AND :'a470_p2'::JSONB #>> '{rows,0,conversation_id}' = pg_temp.a470_conv('996000004701')::TEXT
  AND :'a470_p2'::JSONB #>> '{rows,0,last_text}' = 'Здравствуйте, интересует Малайзия'
  AND :'a470_p3'::JSONB -> 'rows' = :'a470_p2'::JSONB -> 'rows', 'the managers see one unsorted chat: ' || :'a470_p2');
-- Администратор (владелец смотрит CRM под ним) видит ту же колонку.
SELECT claims AS a470_m1 FROM a470_actors WHERE n = 1 \gset
SELECT pg_temp.a470_pool(:'a470_m1') AS a470_p1 \gset
SELECT pg_temp.a470_assert(:'a470_p1'::JSONB -> 'rows' = :'a470_p2'::JSONB -> 'rows', 'the admin sees it too: ' || :'a470_p1');

-- 4. Admissions staff see nothing and cannot take; anon cannot call at all.
SELECT pg_temp.a470_pool(:'a470_adm') AS a470_p4 \gset
SELECT pg_temp.a470_assert(:'a470_p4'::JSONB = '{"eligible": false, "total": 0, "rows": []}'::JSONB,
  'not for admissions: ' || :'a470_p4');
SELECT pg_temp.a470_take(:'a470_adm', :'a470_unsorted', gen_random_uuid()) AS a470_t4 \gset
SELECT pg_temp.a470_call('anon', '{"role":"anon"}', 'SELECT platform.staff_sales_unsorted_v1()') AS a470_anon \gset
SELECT pg_temp.a470_assert(:'a470_t4'::JSONB ->> 'error' = '42501' AND :'a470_anon'::JSONB ->> 'error' = '42501',
  'no take for admissions, no call for anon: ' || :'a470_t4' || ' ' || :'a470_anon');

-- 5. A lead without a chat is not takeable this way.
SELECT pg_temp.a470_take(:'a470_m2', pg_temp.a470_id(705), gen_random_uuid()) AS a470_call_lead \gset
SELECT pg_temp.a470_assert(:'a470_call_lead'::JSONB ->> 'error' = '42501', 'a call lead stays out: ' || :'a470_call_lead');

-- 6. Manager 303 takes it; the lead is theirs, readable and on their card with the chat; a repeat answers the same.
SELECT pg_temp.a470_take(:'a470_m3', :'a470_unsorted', pg_temp.a470_id(851)) AS a470_t3 \gset
SELECT pg_temp.a470_assert(:'a470_t3'::JSONB ->> 'lead_id' = :'a470_unsorted'
  AND EXISTS (SELECT 1 FROM platform.leads l WHERE l.id = :'a470_unsorted'::UUID
    AND l.current_owner_membership_id = pg_temp.a470_id(303) AND l.stage_key = 'new'
    AND l.workflow_version = (:'a470_t3'::JSONB ->> 'workflow_version')::BIGINT)
  AND EXISTS (SELECT 1 FROM platform.audit_events e WHERE e.request_id = pg_temp.a470_id(851)
    AND e.action = 'lead.sales.unsorted.taken' AND e.actor_membership_id = pg_temp.a470_id(303))
  AND pg_temp.a470_visible(:'a470_m3', :'a470_unsorted'), 'the lead is taken: ' || :'a470_t3');
SELECT pg_temp.a470_assert(pg_temp.a470_take(:'a470_m3', :'a470_unsorted', pg_temp.a470_id(851)) = :'a470_t3'::JSONB,
  'the same manager repeating gets the same answer');
SELECT pg_temp.a470_call('authenticated', :'a470_m3', format(
  'SELECT to_jsonb(linked_conversation_count) FROM platform.staff_sales_lead_detail(%L)', :'a470_unsorted')) AS a470_card \gset
SELECT pg_temp.a470_assert(:'a470_card' = '1', 'the taker reads the chat on the card: ' || :'a470_card');

-- 7. The other manager is too late, and the pool is empty.
SELECT pg_temp.a470_take(:'a470_m2', :'a470_unsorted', gen_random_uuid()) AS a470_late \gset
SELECT pg_temp.a470_assert(:'a470_late'::JSONB ->> 'error' = 'PT409' AND :'a470_late'::JSONB ->> 'message' = 'unsorted_already_taken'
  AND (pg_temp.a470_pool(:'a470_m2') ->> 'total')::INTEGER = 0, 'too late: ' || :'a470_late');

-- 8. With a rotation the next chat is handed out as before and never waits in the pool.
INSERT INTO platform_private.sales_lead_rotation(organization_id, membership_id, position)
  VALUES (pg_temp.a470_id(1), pg_temp.a470_id(302), 1);
SELECT pg_temp.a470_ingest(pg_temp.a470_msg('r-1', '996000004702', 8, 'Здравствуйте')) AS a470_r \gset
SELECT pg_temp.a470_assert(EXISTS (SELECT 1 FROM platform.leads l WHERE l.id = pg_temp.a470_lead('996000004702')
    AND l.current_owner_membership_id = pg_temp.a470_id(302))
  AND (pg_temp.a470_pool(:'a470_m2') ->> 'total')::INTEGER = 0, 'the rotation still hands out: ' || :'a470_r');

SELECT 'A470_SALES_UNSORTED_SUITE_PASSED' AS a470_suite_marker;
ROLLBACK;
