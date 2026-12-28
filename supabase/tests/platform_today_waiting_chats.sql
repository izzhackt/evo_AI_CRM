\set ON_ERROR_STOP on
-- Boundary suite for migration 486 «Сегодня» → «Ждут»: every chat where the client still waits (владелец 28.12.2026). Runs right
-- after 486, matched by name, in one transaction that is rolled back. Synthetic data only: no provider, no WhatsApp, no network,
-- no real person or number.
--
-- Proves: the chats the function returns for someone who reads everything are exactly the chats «Сообщения» calls unanswered, with
-- the same waiting_since; the responsible person is the lead owner, or the curator once the client is a student; a chat whose lead
-- or case the member cannot read is left out; a new chat nobody has taken is returned to those who may take it; no client names,
-- numbers or message texts; no chat access, another organization, anon and service_role are refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A486_TODAY_WAITING_CHATS_SUITE_START

CREATE FUNCTION pg_temp.a486_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('48600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a486_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A486: %', message; END IF;
END
$$;
-- The statement as another identity. The statement returns one JSONB; an error comes back as {"error": SQLSTATE}.
CREATE FUNCTION pg_temp.a486_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
GRANT EXECUTE ON FUNCTION pg_temp.a486_id(INTEGER), pg_temp.a486_assert(BOOLEAN, TEXT) TO authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Fixture. 1 system admin, 2 sales manager (department Sales 1), 3 sales manager (department Sales 2), 4 curator (own),
-- 5 staff without chat access, 9 admin of another organization.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a486_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO a486_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (3, 1, NULL), (4, 1, NULL), (5, 1, NULL),
  (9, 2, 'admin');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a486_id(1), 'A486 Fictional organization', 'active'), (pg_temp.a486_id(2), 'A486 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a486_id(100 + n), 'a486-' || n || '@example.invalid', '{}'::JSONB FROM a486_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a486_id(200 + n), pg_temp.a486_id(100 + n), 'A486 Actor ' || n, 'active', 1 FROM a486_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a486_id(300 + a.n), pg_temp.a486_id(a.org), pg_temp.a486_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a486_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.a486_id(301), pg_temp.a486_id(309));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a486_id(401), pg_temp.a486_id(1), 'organization', pg_temp.a486_id(1), 1),
  (pg_temp.a486_id(402), pg_temp.a486_id(2), 'organization', pg_temp.a486_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a486_id(1), pg_temp.a486_id(301), pg_temp.a486_id(401), 1, 1, TRUE, 'system', 'A486 synthetic scope',
    pg_temp.a486_id(601)),
  (pg_temp.a486_id(2), pg_temp.a486_id(309), pg_temp.a486_id(402), 1, 1, TRUE, 'system', 'A486 synthetic scope',
    pg_temp.a486_id(602));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.a486_id(901), pg_temp.a486_id(1), 'A486 Sales 1'), (pg_temp.a486_id(902), pg_temp.a486_id(1), 'A486 Sales 2'),
  (pg_temp.a486_id(903), pg_temp.a486_id(1), 'A486 Admissions');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.a486_id(1), pg_temp.a486_id(302), pg_temp.a486_id(901)),
  (pg_temp.a486_id(1), pg_temp.a486_id(303), pg_temp.a486_id(902)),
  (pg_temp.a486_id(1), pg_temp.a486_id(304), pg_temp.a486_id(903));

CREATE TEMP TABLE a486_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a486_roles VALUES
 (pg_temp.a486_id(1103), 'Sales Manager', '["client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","lead.sales.owner.assign","lead.sales.workflow.manage","staff.task.read"]', 1130),
 (pg_temp.a486_id(1101), 'Admissions', '["client.read","communication.read.full","lead.read","case.read.full","staff.task.read"]', 1110),
 (pg_temp.a486_id(1105), 'No chats', '["staff.task.read"]', 1150);
CREATE TEMP TABLE a486_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a486_grants VALUES
 (302, pg_temp.a486_id(1103), jsonb_build_object('kind', 'department', 'key', pg_temp.a486_id(901), 'resourceKind', NULL)),
 (303, pg_temp.a486_id(1103), jsonb_build_object('kind', 'department', 'key', pg_temp.a486_id(902), 'resourceKind', NULL)),
 (304, pg_temp.a486_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (305, pg_temp.a486_id(1105), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL));
CREATE TEMP TABLE a486_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a486_id(1);
GRANT SELECT ON a486_roles, a486_grants, a486_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a486_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a486_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a486_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a486_admin_setup';
SET LOCAL ROLE authenticated;
DO $a486_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a486_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a486_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A486 ' || r.label, 'description', 'Migration 486 synthetic role',
        'permissionKeys', r.keys), 'A486 create role', pg_temp.a486_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a486_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a486_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A486 publish role', pg_temp.a486_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a486_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a486_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a486_id(1), pg_temp.a486_id(m),
      (SELECT access_version FROM a486_versions WHERE membership_id = pg_temp.a486_id(m)), items, bindings,
      'A486 grant roles', pg_temp.a486_id(2000 + m));
  END LOOP;
END
$a486_roles$;
RESET ROLE;
UPDATE a486_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a486_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a486_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS a486_admin FROM a486_actors WHERE n = 1 \gset
SELECT claims AS a486_m2 FROM a486_actors WHERE n = 2 \gset
SELECT claims AS a486_m3 FROM a486_actors WHERE n = 3 \gset
SELECT claims AS a486_cur FROM a486_actors WHERE n = 4 \gset
SELECT claims AS a486_none FROM a486_actors WHERE n = 5 \gset
SELECT claims AS a486_other FROM a486_actors WHERE n = 9 \gset

-- Chats 1..10. Times are minutes after t0.
--  1 lead of 302: inbound 1, outbound 2, inbound 3, inbound 4  -> waits since 3
--  2 lead of 302: inbound 1, outbound 5                        -> answered, not listed
--  3 lead of 303 (another department): inbound 6
--  4 new lead nobody has taken: inbound 7
--  5 no lead at all: inbound 8
--  6 the client is a student (curator 304), sales-queue chat: inbound 9
--  7 curator-queue chat of a student case (curator 304): inbound 10
--  8 Instagram, lead of 302: inbound 11
--  9 the client is a student without a curator yet: inbound 12
-- 10 the client's case is closed: the chat stays with the lead owner 302: inbound 13
CREATE TEMP TABLE a486_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a486_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
GRANT SELECT ON a486_clock TO authenticated;

SET LOCAL session_replication_role = replica;

INSERT INTO platform_private.wazzup_channels(organization_id, channel_id, transport, phone_last4, phone_sha256, request_id) VALUES
  (pg_temp.a486_id(1), pg_temp.a486_id(9001), 'whatsapp', '0486', repeat('a', 64), pg_temp.a486_id(9101)),
  (pg_temp.a486_id(1), pg_temp.a486_id(9002), 'instagram', NULL, NULL, pg_temp.a486_id(9102));

INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state,
  created_at, updated_at)
SELECT pg_temp.a486_id(500 + n), pg_temp.a486_id(1), 'A486 Fictional client ' || n,
  platform_private.normalize_person_name('A486 Fictional client ' || n), '+99600000' || lpad(n::TEXT, 4, '0'),
  platform_private.normalize_person_phone('+99600000' || lpad(n::TEXT, 4, '0')), 'active',
  clock_timestamp() - INTERVAL '30 days', clock_timestamp() - INTERVAL '30 days'
FROM generate_series(1, 10) n;

INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at)
SELECT pg_temp.a486_id(700 + l.n), pg_temp.a486_id(1), pg_temp.a486_id(500 + l.n), pg_temp.a486_id(l.owner), l.stage,
  'whatsapp', 'open', clock_timestamp() - INTERVAL '20 days', clock_timestamp() - INTERVAL '2 days'
FROM (VALUES (1, 302, 'qualified'), (2, 302, 'qualified'), (3, 303, 'qualified'), (6, 302, 'qualified'),
  (7, 302, 'qualified'), (8, 302, 'qualified'), (9, 302, 'qualified'), (10, 302, 'qualified')) AS l(n, owner, stage);
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at)
VALUES (pg_temp.a486_id(704), pg_temp.a486_id(1), pg_temp.a486_id(504), NULL, 'new', 'whatsapp', 'open',
  clock_timestamp() - INTERVAL '20 days', clock_timestamp() - INTERVAL '2 days');

-- A pending case is not handed off yet, a closed one carries its closing time (student_cases_state_shape_check).
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, pipeline_stage, canonical_client_id, canonical_lead_id)
SELECT pg_temp.a486_id(800 + c.n), pg_temp.a486_id(1), pg_temp.a486_id(302),
  CASE WHEN c.curator IS NULL THEN NULL ELSE pg_temp.a486_id(c.curator) END, 'synthetic:a486:' || c.n,
  'A486 Fictional student ' || c.n, 'MY', 'Bachelor', 'contract_confirmed', c.state::platform.student_case_state,
  CASE WHEN c.state <> 'pending' THEN clock_timestamp() - INTERVAL '10 days' END,
  CASE WHEN c.state = 'closed' THEN clock_timestamp() - INTERVAL '1 day' END,
  pg_temp.a486_id(401), 1, 'new', pg_temp.a486_id(500 + c.n), pg_temp.a486_id(700 + c.n)
FROM (VALUES (6, 304, 'active'), (7, 304, 'active'), (9, NULL::INTEGER, 'pending'), (10, 304, 'closed'))
  AS c(n, curator, state);

INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue,
  student_case_id, current_curator_membership_id, subject, current_scope_id, current_scope_version,
  created_from_webhook_event_id, canonical_client_id, canonical_lead_id, created_at, updated_at, sales_authority_source,
  wazzup_channel_id, amocrm_account_id, amocrm_lead_id, amocrm_contact_id)
SELECT pg_temp.a486_id(1000 + c.n), pg_temp.a486_id(1), pg_temp.a486_id(301),
  CASE WHEN c.n = 7 THEN 'curator' ELSE 'sales' END::platform.communication_queue,
  CASE WHEN c.n = 7 THEN pg_temp.a486_id(807) END, CASE WHEN c.n = 7 THEN pg_temp.a486_id(304) END,
  'A486 chat ' || c.n, pg_temp.a486_id(401), 1, pg_temp.a486_id(3000 + c.n), pg_temp.a486_id(500 + c.n),
  CASE WHEN c.n <> 5 THEN pg_temp.a486_id(700 + c.n) END,
  (SELECT t0 FROM a486_clock), (SELECT t0 FROM a486_clock),
  CASE WHEN c.n = 7 THEN 'provider_linked' ELSE 'platform_intake' END,
  CASE WHEN c.n = 8 THEN pg_temp.a486_id(9002) ELSE pg_temp.a486_id(9001) END,
  CASE WHEN c.n = 7 THEN 486 END, CASE WHEN c.n = 7 THEN 4860007 END, CASE WHEN c.n = 7 THEN 4869007 END
FROM generate_series(1, 10) AS c(n);

INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction,
  body_text, language, source_webhook_event_id, created_at, message_identity_source)
SELECT pg_temp.a486_id(20000 + m.ord), pg_temp.a486_id(1), pg_temp.a486_id(1000 + m.chat), pg_temp.a486_id(9999),
  m.direction::platform.communication_direction, 'A486 secret message text ' || m.ord, 'ru', pg_temp.a486_id(30000 + m.ord),
  (SELECT t0 FROM a486_clock) + m.minute * INTERVAL '1 minute', 'private_waha_history_binding'
FROM (VALUES (1, 1, 1, 'inbound'), (2, 1, 2, 'outbound'), (3, 1, 3, 'inbound'), (4, 1, 4, 'inbound'),
  (5, 2, 1, 'inbound'), (6, 2, 5, 'outbound'), (7, 3, 6, 'inbound'), (8, 4, 7, 'inbound'), (9, 5, 8, 'inbound'),
  (10, 6, 9, 'inbound'), (11, 7, 10, 'inbound'), (12, 8, 11, 'inbound'), (13, 9, 12, 'inbound'),
  (14, 10, 13, 'inbound')) AS m(ord, chat, minute, direction);

SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.a486_waiting(p_claims TEXT, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a486_call('authenticated', p_claims,
    format('SELECT platform.staff_waiting_chats_v1(%L)', pg_temp.a486_id(p_org)))
$$;
-- Chat numbers in the answer, ascending.
CREATE FUNCTION pg_temp.a486_nums(p_result JSONB) RETURNS INTEGER[] LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE result INTEGER[];
BEGIN
  IF p_result ? 'error' THEN RAISE EXCEPTION 'A486: the call failed: %', p_result; END IF;
  SELECT COALESCE(array_agg(right(c ->> 'conversation_id', 12)::INTEGER - 1000 ORDER BY 1), ARRAY[]::INTEGER[]) INTO result
  FROM jsonb_array_elements(p_result -> 'chats') AS c;
  RETURN ARRAY(SELECT unnest(result) ORDER BY 1);
END
$$;
CREATE FUNCTION pg_temp.a486_chat(p_result JSONB, p_n INTEGER) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT c FROM jsonb_array_elements(p_result -> 'chats') AS c WHERE c ->> 'conversation_id' = pg_temp.a486_id(1000 + p_n)::TEXT
$$;

SELECT pg_temp.a486_waiting(:'a486_admin') AS a486_a \gset
SELECT pg_temp.a486_waiting(:'a486_m2') AS a486_2 \gset
SELECT pg_temp.a486_waiting(:'a486_m3') AS a486_3 \gset
SELECT pg_temp.a486_waiting(:'a486_cur') AS a486_c \gset

-- 1. Every unanswered chat for someone who reads everything; the answered one is not there.
SELECT pg_temp.a486_assert(pg_temp.a486_nums(:'a486_a'::JSONB) = ARRAY[1,3,4,5,6,7,8,9,10]
  AND NOT (:'a486_a'::JSONB ->> 'truncated')::BOOLEAN, 'the admin gets every unanswered chat: ' || :'a486_a');
-- The same chats, and the same waiting_since, as «Сообщения» calls unanswered.
SELECT pg_temp.a486_assert(
  (SELECT array_agg((c ->> 'conversation_id') || ' ' || ((c ->> 'waiting_since')::TIMESTAMPTZ)::TEXT
      ORDER BY c ->> 'conversation_id')
    FROM jsonb_array_elements(:'a486_a'::JSONB -> 'chats') c)
  = (SELECT array_agg((r ->> 'conversation_id') || ' ' || ((r ->> 'waiting_since')::TIMESTAMPTZ)::TEXT
      ORDER BY r ->> 'conversation_id')
    FROM jsonb_array_elements(pg_temp.a486_call('authenticated', :'a486_admin', format(
      'SELECT jsonb_agg(to_jsonb(p)) FROM platform.staff_communication_page(%L, 100, NULL, NULL, NULL, NULL, NULL, NULL, true) AS p',
      pg_temp.a486_id(1)))) r),
  'the same waiting chats as the Messages list');
SELECT pg_temp.a486_assert((pg_temp.a486_chat(:'a486_a'::JSONB, 1) ->> 'waiting_since')::TIMESTAMPTZ
  = (SELECT t0 + INTERVAL '3 minutes' FROM a486_clock), 'waiting since the first unanswered message, not the last one');

-- 2. Who is responsible.
SELECT pg_temp.a486_assert(pg_temp.a486_chat(:'a486_a'::JSONB, 1) @> jsonb_build_object('section', 'sales',
  'owner_membership_id', pg_temp.a486_id(302), 'owner_display_name', 'A486 Actor 2', 'lead_id', pg_temp.a486_id(701),
  'channel', 'whatsapp'), 'the lead owner, not the intake default: ' || pg_temp.a486_chat(:'a486_a'::JSONB, 1)::TEXT);
SELECT pg_temp.a486_assert(pg_temp.a486_chat(:'a486_a'::JSONB, 4) @> jsonb_build_object('section', 'sales',
  'lead_id', pg_temp.a486_id(704)) AND pg_temp.a486_chat(:'a486_a'::JSONB, 4) ->> 'owner_membership_id' IS NULL
  AND pg_temp.a486_chat(:'a486_a'::JSONB, 5) ->> 'lead_id' IS NULL
  AND pg_temp.a486_chat(:'a486_a'::JSONB, 5) ->> 'owner_membership_id' IS NULL, 'nobody is responsible: no owner');
SELECT pg_temp.a486_assert(pg_temp.a486_chat(:'a486_a'::JSONB, 6) @> jsonb_build_object('section', 'admissions',
  'owner_membership_id', pg_temp.a486_id(304), 'student_case_id', pg_temp.a486_id(806))
  AND pg_temp.a486_chat(:'a486_a'::JSONB, 7) @> jsonb_build_object('section', 'admissions',
  'owner_membership_id', pg_temp.a486_id(304), 'student_case_id', pg_temp.a486_id(807))
  AND pg_temp.a486_chat(:'a486_a'::JSONB, 9) @> jsonb_build_object('section', 'admissions')
  AND pg_temp.a486_chat(:'a486_a'::JSONB, 9) ->> 'owner_membership_id' IS NULL,
  'a student belongs to the curator, wherever the chat sits');
SELECT pg_temp.a486_assert(pg_temp.a486_chat(:'a486_a'::JSONB, 8) ->> 'channel' = 'instagram'
  AND pg_temp.a486_chat(:'a486_a'::JSONB, 10) @> jsonb_build_object('section', 'sales',
  'owner_membership_id', pg_temp.a486_id(302)), 'Instagram is named; a closed case leaves the chat with sales');

-- 3. Sales managers: their own, the nobody's chats and the new one nobody has taken; never another department's lead.
SELECT pg_temp.a486_assert(pg_temp.a486_nums(:'a486_2'::JSONB) = ARRAY[1,4,5,8,10],
  'manager 302 gets own, unsorted and lead-less chats: ' || :'a486_2');
SELECT pg_temp.a486_assert(pg_temp.a486_nums(:'a486_3'::JSONB) = ARRAY[3,4,5],
  'manager 303 gets own, unsorted and lead-less chats: ' || :'a486_3');
SELECT pg_temp.a486_assert(pg_temp.a486_chat(:'a486_2'::JSONB, 4) ->> 'lead_id' = pg_temp.a486_id(704)::TEXT,
  'the unsorted lead is named to someone who may take it');
-- 4. The curator: own students, plus the sales chats everyone reads (261) whose lead is not hidden from them: the one with no
-- lead and the one of their own closed case. Never another manager's lead, the unsorted pool or a student without a curator.
SELECT pg_temp.a486_assert(pg_temp.a486_nums(:'a486_c'::JSONB) = ARRAY[5,6,7,10],
  'the curator gets own students and only the sales chats they may read: ' || :'a486_c');

-- 5. No client names, numbers or message texts anywhere in the answer.
SELECT pg_temp.a486_assert(:'a486_a' !~ 'Fictional client|Fictional student|secret message text|\+99600000',
  'no names, numbers or texts');

-- 6. Access.
SELECT pg_temp.a486_assert(pg_temp.a486_waiting(:'a486_none') ->> 'error' = '42501', 'no chat access: refused');
SELECT pg_temp.a486_assert(pg_temp.a486_waiting(:'a486_other') ->> 'error' = '42501', 'an admin of another organization is refused');
SELECT pg_temp.a486_assert(pg_temp.a486_waiting(:'a486_admin', 2) ->> 'error' = '42501',
  'the member is refused in an organization that is not theirs');
SELECT pg_temp.a486_assert(pg_temp.a486_call('anon', '{"role":"anon"}', format('SELECT platform.staff_waiting_chats_v1(%L)',
  pg_temp.a486_id(1))) ->> 'error' = '42501', 'anon is refused');
SELECT pg_temp.a486_assert(pg_temp.a486_call('service_role', '{"role":"service_role"}', format(
  'SELECT platform.staff_waiting_chats_v1(%L)', pg_temp.a486_id(1))) ->> 'error' = '42501', 'service_role is refused');
SELECT pg_temp.a486_assert(has_function_privilege('authenticated', 'platform.staff_waiting_chats_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.staff_waiting_chats_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.staff_waiting_chats_v1(uuid)', 'EXECUTE'),
  'EXECUTE goes to authenticated only');

SELECT 'A486_TODAY_WAITING_CHATS_SUITE_PASSED' AS a486_suite_marker;
ROLLBACK;
