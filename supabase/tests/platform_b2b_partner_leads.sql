\set ON_ERROR_STOP on
-- Boundary suite for migration platform_b2b_partner_leads (план агентов 6.2 п. 1: «Сотрудничество» ↔ партнёр). Runs right
-- after its migration, matched by name, in one transaction that is rolled back; synthetic organization, staff and texts.
-- Proves: a salesperson's move to «Сотрудничество» creates or links one partner in the same transaction and opens the
-- chat to it; moving away or closing shuts the chat and the lead-made partner to the agent at once; moving back makes no
-- second partner; a phone taken from a lead never diverts later messages or calls from sales until a partnership is
-- confirmed by a person; only a direct refusal counts from a sales chat; a card nobody touched is deleted with the move;
-- a client or a client's family gets no card, and neither chats nor contacts of theirs open through a lead; a card whose
-- person became a client is closed to the agent until a person confirms the partnership; a new chat of a linked lead
-- opens to its partner; a failure inside the partners code never fails the move.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo B2B_LEADS_SUITE_START

CREATE FUNCTION pg_temp.f_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5b320000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.f_org() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.f_id(1) $$;
CREATE FUNCTION pg_temp.f_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'B2B lead link: %', message; END IF;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.f_id(INTEGER), pg_temp.f_org() TO authenticated, service_role, anon;

-- One request as a person, as PostgREST runs it: claims, the optional «Смотреть как» header, the API hook, the statement.
-- A viewed request is rolled back after its answer, so its read-only mode does not leak into the suite.
CREATE FUNCTION pg_temp.f_request(p_claims TEXT, p_view UUID, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_detail TEXT;
  saved TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  BEGIN
    PERFORM set_config('request.headers',
      CASE WHEN p_view IS NULL THEN '{}' ELSE jsonb_build_object('x-evo-view-as', p_view)::TEXT END, TRUE);
    PERFORM set_config('request.jwt.claims', p_claims, TRUE);
    EXECUTE format('SET LOCAL ROLE %I', p_claims::JSONB ->> 'role');
    PERFORM public.evo_pre_request();
    EXECUTE p_sql INTO result;
    IF p_view IS NOT NULL THEN
      RAISE EXCEPTION 'f_done' USING DETAIL = COALESCE(result, 'null'::JSONB)::TEXT;
    END IF;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    result := CASE WHEN v_message = 'f_done' THEN v_detail::JSONB
      ELSE jsonb_build_object('error', v_state, 'message', v_message) END;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  PERFORM set_config('request.headers', '{}', TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE FUNCTION pg_temp.f_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f_request('{"role":"service_role"}', NULL, p_sql)
$$;

-- ---------------------------------------------------------------------------
-- Fixture: actor 1 - system admin, 2 - Sales Manager, 3 - salesperson with the same permissions, 4 - curator,
-- 5 - student. The roles are published and granted through the role commands, as in production.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE f_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, claims TEXT);
INSERT INTO f_actors(n, coarse) VALUES (1, 'admin'), (2, NULL), (3, NULL), (4, NULL), (5, 'student');
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.f_id(1), 'B2B lead link fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.f_id(100 + n), 'b2bl-' || n || '@example.invalid', '{}'::JSONB FROM f_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.f_id(200 + n), pg_temp.f_id(100 + n), 'B2BL Actor ' || n, 'active', 1 FROM f_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.f_id(300 + a.n), pg_temp.f_id(1), pg_temp.f_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT b.id FROM platform.role_bundle_versions b
      WHERE b.role = a.coarse AND b.status = 'published' ORDER BY b.version DESC LIMIT 1) END,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM f_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.f_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.f_id(401), pg_temp.f_id(1), 'organization', pg_temp.f_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.f_id(1), pg_temp.f_id(301), pg_temp.f_id(401), 1, 1, TRUE, 'system', 'B2BL synthetic scope', pg_temp.f_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES (pg_temp.f_id(901), pg_temp.f_id(1), 'B2BL Sales');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.f_id(1), pg_temp.f_id(302), pg_temp.f_id(901)), (pg_temp.f_id(1), pg_temp.f_id(303), pg_temp.f_id(901));

CREATE TEMP TABLE f_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO f_roles VALUES
 (pg_temp.f_id(1101), 'Sales Manager', '["sales.register.manage","sales.register.read","lead.read","lead.sales.workflow.manage","lead.sales.owner.assign",
   "communication.read.full","communication.manual.send"]', 1110),
 (pg_temp.f_id(1102), 'Sales', '["sales.register.manage","sales.register.read","lead.read","lead.sales.workflow.manage","lead.sales.owner.assign",
   "communication.read.full","communication.manual.send"]', 1120),
 (pg_temp.f_id(1103), 'Common', '["organization.read","catalog.read","ai.agent.use"]', 1130),
 (pg_temp.f_id(1104), 'Curator', '["case.read.full","lead.read","communication.read.full","communication.manual.send"]', 1140);
CREATE TEMP TABLE f_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO f_grants
  SELECT m, pg_temp.f_id(r), jsonb_build_object('kind', kind, 'key', key, 'resourceKind', NULL)
  FROM (VALUES (302, 1101, 'department', pg_temp.f_id(901)::TEXT), (302, 1103, 'organization', pg_temp.f_id(1)::TEXT),
    (303, 1102, 'department', pg_temp.f_id(901)::TEXT), (303, 1103, 'organization', pg_temp.f_id(1)::TEXT),
    (304, 1104, 'own', NULL), (304, 1103, 'organization', pg_temp.f_id(1)::TEXT)) AS g(m, r, kind, key);
CREATE TEMP TABLE f_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.f_id(1);
GRANT SELECT ON f_roles, f_grants, f_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.f_id(101),
  'claims', jsonb_build_object('sub', pg_temp.f_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS f_setup \gset
SET LOCAL request.jwt.claims TO :'f_setup';
SET LOCAL ROLE authenticated;
DO $f_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM f_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.f_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'B2BL ' || r.label, 'description', 'B2B lead link synthetic role', 'permissionKeys', r.keys),
      'B2BL create role', pg_temp.f_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.f_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.f_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'B2BL publish role', pg_temp.f_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM f_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM f_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.f_id(1), pg_temp.f_id(m),
      (SELECT access_version FROM f_versions WHERE membership_id = pg_temp.f_id(m)), items, bindings,
      'B2BL grant roles', pg_temp.f_id(2000 + m));
  END LOOP;
END
$f_roles$;
RESET ROLE;
UPDATE platform.staff_role_definitions SET workflow_key = 'sales_manager' WHERE id = pg_temp.f_id(1101);
UPDATE f_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.f_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.f_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.f_org());

-- A request of actor N; `p_view` — the actor whose eyes the admin looks through.
CREATE FUNCTION pg_temp.f_as(p_actor INTEGER, p_sql TEXT, p_view INTEGER DEFAULT NULL) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f_request((SELECT claims FROM f_actors WHERE n = p_actor),
    CASE WHEN p_view IS NULL THEN NULL ELSE pg_temp.f_id(300 + p_view) END, p_sql)
$$;
CREATE TEMP SEQUENCE f_req START 8000;
CREATE FUNCTION pg_temp.f_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.f_id(nextval('f_req')::INTEGER) $$;
CREATE FUNCTION pg_temp.f_do(p_operation TEXT, p_payload JSONB, p_actor INTEGER DEFAULT 1, p_view INTEGER DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f_as(p_actor, format('SELECT platform.b2b_command_v1(%L, %L, %L::jsonb, %L)', pg_temp.f_org(), p_operation,
    p_payload, pg_temp.f_rq()), p_view)
$$;
CREATE FUNCTION pg_temp.f_funnel(p_actor INTEGER DEFAULT 1, p_view INTEGER DEFAULT NULL) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f_as(p_actor, format('SELECT platform.b2b_funnel_v1(%L)', pg_temp.f_org()), p_view)
$$;
CREATE FUNCTION pg_temp.f_may(p_actor INTEGER, p_view INTEGER DEFAULT NULL) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f_as(p_actor, format('SELECT to_jsonb(platform.b2b_access_v1(%L))', pg_temp.f_org()), p_view)
$$;

SELECT pg_temp.f_assert(platform_private.staff_is_sales_manager(pg_temp.f_org(), pg_temp.f_id(302))
  AND NOT platform_private.staff_is_sales_manager(pg_temp.f_org(), pg_temp.f_id(303))
  AND platform_private.staff_has_permission(pg_temp.f_org(), pg_temp.f_id(303), 'sales.register.manage'),
  'fixture: one Sales Manager; the salesperson has the same permission without the role');

-- ---------------------------------------------------------------------------
-- 1. Чат WhatsApp, лид и помощники.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.f_wa() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.f_id(9001) $$;
SELECT pg_temp.f_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0083'', %L, %L)',
  pg_temp.f_org(), pg_temp.f_wa(), repeat('d', 64), pg_temp.f_rq())) AS f_bind \gset
SELECT pg_temp.f_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.f_org(), pg_temp.f_wa(), clock_timestamp())) AS f_obs \gset
SELECT pg_temp.f_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.f_org(), pg_temp.f_rq())) AS f_cfg \gset
CREATE FUNCTION pg_temp.f_ingest(p_id TEXT, p_chat TEXT, p_text TEXT, p_echo BOOLEAN DEFAULT FALSE) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID; v_elements JSONB;
BEGIN
  v_elements := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', jsonb_build_object(
    'messageId', p_id, 'channelId', pg_temp.f_wa()::TEXT, 'chatType', 'whatsapp', 'chatId', p_chat,
    'dateTime', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'type', 'text',
    'isEcho', p_echo, 'text', p_text, 'status', CASE WHEN p_echo THEN 'sent' ELSE 'inbound' END)));
  r := pg_temp.f_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.f_org(), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'B2BL ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.f_org() AND e.provider = 'wazzup' AND e.payload_id = p_id;
  r := pg_temp.f_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.f_org(), v_event,
    pg_temp.f_id(301), gen_random_uuid()));
  IF r ->> 'outcome' IS DISTINCT FROM 'projected' THEN RAISE EXCEPTION 'B2BL project: %', r; END IF;
END
$$;

CREATE FUNCTION pg_temp.f_chat_of(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings AS b
  WHERE b.organization_id = pg_temp.f_org() AND b.chat_digits = p_digits
$$;
CREATE FUNCTION pg_temp.f_lead_of(p_digits TEXT) RETURNS platform.leads LANGUAGE SQL STABLE AS $$
  SELECT l.* FROM platform.communication_conversations AS c JOIN platform.leads AS l ON l.id = c.canonical_lead_id
  WHERE c.id = pg_temp.f_chat_of(p_digits)
$$;
-- The owner keeps their lead and changes its stage, as the board and the card do.
CREATE FUNCTION pg_temp.f_move(p_digits TEXT, p_stage TEXT, p_actor INTEGER DEFAULT 3, p_owner INTEGER DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f_as(p_actor, format('SELECT platform.mutate_sales_lead_workflow(%L, %s, %L, %L, %L, NULL, NULL, TRUE, NULL)',
    l.id, l.workflow_version, pg_temp.f_rq(), p_stage,
    COALESCE(pg_temp.f_id(300 + p_owner), l.current_owner_membership_id)))
  FROM pg_temp.f_lead_of(p_digits) AS l
$$;
-- A new WhatsApp person whose lead the admin gives to the salesperson.
CREATE FUNCTION pg_temp.f_person(p_message TEXT, p_digits TEXT, p_text TEXT, p_name TEXT DEFAULT NULL) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.f_ingest(p_message, p_digits, p_text);
  IF p_name IS NOT NULL THEN
    UPDATE platform.clients AS k SET display_name = p_name, normalized_name = platform_private.normalize_person_name(p_name)
    WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of(p_digits) AS l);
  END IF;
  PERFORM pg_temp.f_assert(NOT (pg_temp.f_move(p_digits, 'new', 1, 3) ? 'error'), 'fixture: a seller owns ' || p_digits);
END
$$;
CREATE FUNCTION pg_temp.f_linked(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT x.partner_id FROM platform_private.b2b_partner_leads AS x
  WHERE x.lead_id = (SELECT l.id FROM pg_temp.f_lead_of(p_digits) AS l)
$$;
CREATE FUNCTION pg_temp.f_allowed(p_address TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT a.partner_id FROM platform_private.b2b_allowed_emails(pg_temp.f_org()) AS a WHERE a.address = p_address
$$;
CREATE FUNCTION pg_temp.f_card(p_partner UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT p FROM jsonb_array_elements(pg_temp.f_funnel(2) -> 'partners') AS p WHERE p ->> 'id' = p_partner::TEXT
$$;
CREATE FUNCTION pg_temp.f_tool(p_tool TEXT, p_args JSONB DEFAULT '{}'::JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f_svc(format('SELECT platform.ai_agent_tool_%s_v1(%L, ''b2b'', %L::jsonb)', p_tool, pg_temp.f_org(), p_args))
$$;
CREATE FUNCTION pg_temp.f_agent(p_partner UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f_tool('get_partner', jsonb_build_object('partner_id', p_partner))
$$;
CREATE FUNCTION pg_temp.f_names(p_text TEXT) RETURNS BOOLEAN LANGUAGE SQL AS $$
  SELECT position(p_text IN pg_temp.f_tool('list_partners', '{"limit":100}')::TEXT) > 0
$$;
CREATE FUNCTION pg_temp.f_listed(p_partner UUID) RETURNS BOOLEAN LANGUAGE SQL AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.f_tool('list_partners', '{"limit":100}') -> 'items') AS i
    WHERE i ->> 'partner_id' = p_partner::TEXT)
$$;
SELECT pg_temp.f_assert(pg_temp.f_as(1, format('SELECT platform.ai_agents_update_v1(%L, ''b2b'', %s, %L::jsonb, %L)',
    pg_temp.f_org(), (SELECT config_version FROM platform_private.ai_agents WHERE organization_id = pg_temp.f_org()
      AND key = 'b2b'), '{"enabled":true}', pg_temp.f_rq())) ->> 'key' = 'b2b', 'fixture: the admin enables the agent');

-- ---------------------------------------------------------------------------
-- 2. Продавец переводит лид в «Сотрудничество»: партнёр, связь и чат — в той же транзакции.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_person('b2bl-a', '996000053001', 'Секретный вопрос вымышленной гимназии о наборе');
SELECT pg_temp.f_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partners WHERE organization_id = pg_temp.f_org())
  AND NOT platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053001')),
  'before the move there is no partner and the chat is closed');
SELECT pg_temp.f_move('996000053001', 'partnership') AS f_moved \gset
SELECT pg_temp.f_assert(NOT (:'f_moved'::JSONB ? 'error'), 'the salesperson moves the lead: ' || :'f_moved');
SELECT pg_temp.f_linked('996000053001') AS f_a \gset
SELECT pg_temp.f_assert((SELECT p.kind = 'other' AND p.stage = 'talks' AND p.source = 'inbound_chat'
    FROM platform_private.b2b_partners AS p WHERE p.id = :'f_a')
  AND (SELECT count(*) = 1 AND bool_and(c.channel = 'whatsapp' AND c.value = '+996000053001'
      AND c.lead_id = (SELECT l.id FROM pg_temp.f_lead_of('996000053001') AS l))
    FROM platform_private.b2b_partner_contacts AS c WHERE c.partner_id = :'f_a')
  AND (SELECT pc.linked_by = 'stage' AND pc.partner_id = :'f_a' FROM platform_private.b2b_partner_conversations AS pc
    WHERE pc.conversation_id = pg_temp.f_chat_of('996000053001'))
  AND platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053001')),
  'one partner, its contact from the lead, and the chat is open');
SELECT pg_temp.f_assert(EXISTS (SELECT 1 FROM platform.audit_events AS a WHERE a.resource_id = :'f_a'
    AND a.action = 'b2b.lead.add' AND a.actor_membership_id = pg_temp.f_id(303)), 'the journal names who moved it');
SELECT pg_temp.f_assert((SELECT l.stage_key = 'partnership' AND l.lifecycle_state = 'open' FROM pg_temp.f_lead_of('996000053001') AS l)
  AND NOT (pg_temp.f_as(2, 'SELECT platform.staff_sales_lead_pages_v1(25, 4)') ? 'error'), 'the lead stays on the board');
SELECT pg_temp.f_assert(pg_temp.f_card(:'f_a') -> 'leadIds' = (SELECT jsonb_build_array(l.id)
    FROM pg_temp.f_lead_of('996000053001') AS l) AND (pg_temp.f_card(:'f_a') ->> 'waiting')::BOOLEAN,
  'the funnel card names its lead and waits for an answer: ' || COALESCE(pg_temp.f_card(:'f_a')::TEXT, 'none'));
SELECT pg_temp.f_assert((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(pg_temp.f_card(:'f_a')) AS k)
    = ARRAY['country', 'id', 'kind', 'lastAt', 'leadIds', 'name', 'stage', 'waiting']
  AND position('Секретный' IN pg_temp.f_funnel(2)::TEXT) = 0 AND position('996000053001' IN pg_temp.f_funnel(2)::TEXT) = 0,
  'a funnel card still carries no letter text and no contacts');
SELECT pg_temp.f_assert(position('Секретный вопрос' IN pg_temp.f_agent(:'f_a')::TEXT) > 0 AND pg_temp.f_listed(:'f_a'),
  'the agent reads the partner and its chat');
SELECT pg_temp.f_assert(pg_temp.f_as(3, format('SELECT platform.b2b_partner_v1(%L, %L)', pg_temp.f_org(), :'f_a'))
  ->> 'error' = '42501', 'the salesperson who moved it still sees no partner');

-- ---------------------------------------------------------------------------
-- 3. Лид ушёл с этапа: агенту закрыто всё сразу; вернулся — открыто снова и без второй карточки.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_tool('draft_partner_message', jsonb_build_object('partner_id', :'f_a',
    'channel', 'whatsapp', 'kind', 'reply', 'body', 'Черновик агента')) AS f_draft \gset
SELECT pg_temp.f_assert(:'f_draft'::JSONB ->> 'status' = 'draft_created', 'an agent draft: ' || :'f_draft');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053001', 'qualified') ? 'error'), 'moved back to sales');
SELECT pg_temp.f_assert(NOT platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053001'))
  AND pg_temp.f_agent(:'f_a') ->> 'message' = 'not_found' AND NOT pg_temp.f_listed(:'f_a')
  AND pg_temp.f_card(:'f_a') IS NULL, 'the chat, the partner and the funnel card are closed at once');
SELECT pg_temp.f_assert(pg_temp.f_tool('add_partner_note', jsonb_build_object('partner_id', :'f_a', 'body', 'x'))
  ->> 'message' = 'not_found', 'the agent cannot write there either');
SELECT pg_temp.f_do('draft.approve', jsonb_build_object('messageId', (SELECT m.id FROM platform_private.b2b_messages AS m
  WHERE m.partner_id = :'f_a' AND m.status = 'draft')), 1) AS f_approve \gset
SELECT pg_temp.f_assert(:'f_approve'::JSONB ->> 'reason' = 'access_closed', 'the agent draft is not approved: ' || :'f_approve');
SELECT pg_temp.f_as(1, format('SELECT platform.b2b_partner_v1(%L, %L)', pg_temp.f_org(), :'f_a')) AS f_screen \gset
SELECT pg_temp.f_assert(:'f_screen'::JSONB #>> '{chats,0,excluded}' = 'true'
  AND :'f_screen'::JSONB #>> '{chats,0,leftPartnership}' = 'true' AND position('Секретный' IN :'f_screen') = 0,
  '«Партнёры» say why the chat is not shown');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053001', 'partnership') ? 'error'), 'moved to partnership again');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053001') = :'f_a'::UUID
  AND (SELECT count(*) = 1 FROM platform_private.b2b_partners WHERE organization_id = pg_temp.f_org())
  AND (SELECT count(*) = 1 FROM platform_private.b2b_partner_contacts WHERE partner_id = :'f_a')
  AND pg_temp.f_agent(:'f_a') ->> 'error' IS NULL AND pg_temp.f_listed(:'f_a'), 'open again, still one partner');

-- Закрытие лида с этапа тоже закрывает; возврат в работу открывает.
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, format('SELECT platform.set_lead_closed_v1(%L, %L, %s, TRUE, ''other'', ''x'', %L)',
    pg_temp.f_org(), l.id, l.workflow_version, pg_temp.f_rq())) ? 'error'), 'the admin closes the lead')
  FROM pg_temp.f_lead_of('996000053001') AS l;
SELECT pg_temp.f_assert(pg_temp.f_agent(:'f_a') ->> 'message' = 'not_found' AND pg_temp.f_card(:'f_a') IS NULL
  AND NOT platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053001')), 'closed lead, closed access');
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, format('SELECT platform.set_lead_closed_v1(%L, %L, %s, FALSE, NULL, NULL, %L)',
    pg_temp.f_org(), l.id, l.workflow_version, pg_temp.f_rq())) ? 'error'), 'returned to work')
  FROM pg_temp.f_lead_of('996000053001') AS l;
SELECT pg_temp.f_assert(pg_temp.f_agent(:'f_a') ->> 'error' IS NULL
  AND platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053001')), 'open again');

-- ---------------------------------------------------------------------------
-- 4. Номер из воронки не уводит будущие сообщения и звонки, пока человек не подтвердил партнёрство.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(platform_private.b2b_phone_partner(pg_temp.f_org(), '+996000053001') IS NULL
  AND platform_private.b2b_partner_by_keys(pg_temp.f_org(), 'phone',
    platform_private.person_phone_match_keys('+996000053001')) = :'f_a'::UUID,
  'the lead''s number is known but diverts nothing');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', jsonb_build_object('partnerId', :'f_a', 'stage', 'partner'), 2)
  ->> 'status' = 'saved', 'the head of sales confirms the partnership');
SELECT pg_temp.f_assert(platform_private.b2b_phone_partner(pg_temp.f_org(), '+996000053001') = :'f_a'::UUID,
  'a confirmed partner''s number is a partner''s number');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053001', 'qualified') ? 'error'), 'the lead leaves again');
SELECT pg_temp.f_assert(pg_temp.f_agent(:'f_a') ->> 'error' IS NULL AND pg_temp.f_card(:'f_a') IS NOT NULL
  AND position('Секретный' IN pg_temp.f_agent(:'f_a')::TEXT) = 0
  AND position('3001' IN pg_temp.f_agent(:'f_a') ->> 'contacts') IS DISTINCT FROM 1
  AND pg_temp.f_agent(:'f_a') -> 'contacts' = '[]'::JSONB,
  'the confirmed partner stays, without the lead''s chat or number: ' || pg_temp.f_agent(:'f_a')::TEXT);

-- ---------------------------------------------------------------------------
-- 5. Уже известная организация: связывается по контакту или названию, а не заводится второй.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_person('b2bl-b', '996000053002', 'Тайный ответ вымышленного лицея');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленный лицей «Лотос»","kind":"school",
    "contacts":[{"channel":"whatsapp","value":"+996000053002"}]}') ->> 'status' = 'created', 'an organisation we know');
SELECT pg_temp.f_assert(NOT platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053002')),
  'its sales lead''s chat is not the partner''s yet');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053002', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_linked('996000053002') AS f_b \gset
SELECT pg_temp.f_assert((SELECT p.name = 'Вымышленный лицей «Лотос»' FROM platform_private.b2b_partners AS p
    WHERE p.id = :'f_b') AND (SELECT count(*) = 1 AND bool_and(c.lead_id IS NULL)
    FROM platform_private.b2b_partner_contacts AS c WHERE c.partner_id = :'f_b')
  AND (SELECT NOT x.created_partner FROM platform_private.b2b_partner_leads AS x WHERE x.partner_id = :'f_b')
  AND position('Тайный ответ' IN pg_temp.f_agent(:'f_b')::TEXT) > 0, 'linked by its number, the chat opens');

-- Название само по себе не связывает (одноимённые организации есть), почта — связывает.
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленный центр «Маяк»","kind":"learning_center",
    "contacts":[{"channel":"email","value":"center@b2bl.example.invalid"}]}') ->> 'status' = 'created', 'known by e-mail');
SELECT id AS f_c FROM platform_private.b2b_partners WHERE organization_id = pg_temp.f_org()
  AND name = 'Вымышленный центр «Маяк»' \gset
SELECT pg_temp.f_person('b2bl-n', '996000053007', 'Чужой вопрос тёзки', 'Вымышленный центр «Маяк»');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053007', 'partnership') ? 'error'), 'a namesake is moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053007') <> :'f_c'
  AND (SELECT p.name = 'Вымышленный центр «Маяк» (2)' FROM platform_private.b2b_partners AS p
    WHERE p.id = pg_temp.f_linked('996000053007'))
  AND position('Чужой вопрос' IN pg_temp.f_agent(:'f_c')::TEXT) = 0
  AND (SELECT count(*) = 1 FROM platform_private.b2b_partner_contacts WHERE partner_id = :'f_c'),
  'a matching name alone gives neither the chat nor the number to the known organisation');

SELECT pg_temp.f_person('b2bl-c', '996000053003', 'Пароль вымышленного центра');
UPDATE platform.clients AS k SET email = 'center@b2bl.example.invalid', normalized_email = 'center@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053003') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053003', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053003') = :'f_c'
  AND (SELECT count(*) = 2 AND count(c.lead_id) = 1 FROM platform_private.b2b_partner_contacts AS c
    WHERE c.partner_id = :'f_c') AND jsonb_array_length(pg_temp.f_agent(:'f_c') -> 'contacts') = 2
  AND position('Пароль' IN pg_temp.f_agent(:'f_c')::TEXT) > 0, 'linked by the e-mail; the number is recorded');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053003', 'potential') ? 'error'), 'moved away');
SELECT pg_temp.f_assert(pg_temp.f_agent(:'f_c') ->> 'error' IS NULL
  AND jsonb_array_length(pg_temp.f_agent(:'f_c') -> 'contacts') = 1
  AND position('Пароль' IN pg_temp.f_agent(:'f_c')::TEXT) = 0
  AND pg_temp.f_card(:'f_c') -> 'leadIds' = '[]'::JSONB,
  'the organisation and its own address stay; the lead''s number and chat are closed to the agent');

-- ---------------------------------------------------------------------------
-- 6. Два разных человека с одним именем — две карточки; чат родителя ученика не открывается; лид без чата.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_person('b2bl-d', '996000053004', 'Первый', 'Айгуль Вымышленная');
SELECT pg_temp.f_person('b2bl-e', '996000053005', 'Вторая', 'Айгуль Вымышленная');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053004', 'partnership') ? 'error')
  AND NOT (pg_temp.f_move('996000053005', 'partnership') ? 'error'), 'both moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053004') <> pg_temp.f_linked('996000053005')
  AND (SELECT p.name = 'Айгуль Вымышленная (2)' FROM platform_private.b2b_partners AS p
    WHERE p.id = pg_temp.f_linked('996000053005')), 'two people, two cards');

SELECT pg_temp.f_person('b2bl-f', '996000053006', 'Личный вопрос родителя ученика', 'Родитель Вымышленный');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.f_id(402), pg_temp.f_org(), 'student_case', pg_temp.f_id(507), 1);
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  target_country, target_degree, operational_stage, state, current_scope_id, current_scope_version, pipeline_stage,
  canonical_lead_id, canonical_client_id)
SELECT pg_temp.f_id(507), pg_temp.f_org(), pg_temp.f_id(302), 'synthetic:b2bl:case', 'B2BL Student', 'MY', 'Bachelor',
  'contract_confirmed', 'pending', pg_temp.f_id(402), 1, 'new', l.id, l.client_id
FROM pg_temp.f_lead_of('996000053006') AS l;
SET LOCAL session_replication_role = origin;
UPDATE platform.clients AS k SET email = 'family@b2bl.example.invalid', normalized_email = 'family@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053006') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053006', 'partnership') ? 'error'), 'a parent is moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053006') IS NULL AND NOT pg_temp.f_names('Родитель Вымышленный')
  AND NOT platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053006')),
  'a student''s parent gets no card, so the agent never reads the name');
-- То же у родственника с той же почтой: ни карточки, ни номера, ни почты, ни чата.
SELECT pg_temp.f_person('b2bl-f2', '996000053030', 'Вопрос тёти', 'Тётя Вымышленная');
UPDATE platform.clients AS k SET email = 'family@b2bl.example.invalid', normalized_email = 'family@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053030') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053030', 'partnership') ? 'error'), 'a relative is moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053030') IS NULL AND NOT pg_temp.f_names('Тётя Вымышленная')
  AND pg_temp.f_allowed('family@b2bl.example.invalid') IS NULL
  AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations AS pc
    WHERE pc.conversation_id = pg_temp.f_chat_of('996000053030')), 'nor does a relative');
-- Семья узнаётся по номеру в любом написании и по номеру чата.
SELECT k.id AS f_parent, k.phone AS f_parent_phone FROM platform.clients AS k
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053006') AS l) \gset
SELECT pg_temp.f_person('b2bl-fr', '996000053035', 'Вопрос дяди', 'Дядя Вымышленный');
UPDATE platform.clients SET phone = '0000053035', normalized_phone = '0000053035' WHERE id = :'f_parent';
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053035', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053035') IS NULL AND NOT pg_temp.f_names('Дядя Вымышленный'),
  'the same number written another way is family');
SELECT pg_temp.f_person('b2bl-fq', '996000053036', 'Вопрос колледжа', 'Колледж Вымышленный');
UPDATE platform.clients AS k SET phone = '+996000053037', normalized_phone = '+996000053037'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053036') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053036', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_linked('996000053036') AS f_q36 \gset
SELECT pg_temp.f_assert(position('Вопрос колледжа' IN pg_temp.f_agent(:'f_q36')::TEXT) > 0
  AND pg_temp.f_agent(:'f_q36') -> 'contacts' <> '[]'::JSONB, 'not family yet: chat and numbers open');
UPDATE platform.clients SET phone = '+996000053036', normalized_phone = '+996000053036' WHERE id = :'f_parent';
SELECT pg_temp.f_assert(NOT platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053036'))
  AND pg_temp.f_agent(:'f_q36') ->> 'message' = 'not_found' AND NOT pg_temp.f_names('Колледж Вымышленный'),
  'the chat number is a family''s now: the chat and the card close');
UPDATE platform.clients SET phone = :'f_parent_phone',
  normalized_phone = platform_private.normalize_person_phone(:'f_parent_phone') WHERE id = :'f_parent';
SELECT pg_temp.f_assert(pg_temp.f_listed(:'f_q36'), 'no longer family, open again');
-- С уже известной организацией родственник связывается, но ни имени, ни номера, ни чата ей не даёт.
SELECT pg_temp.f_person('b2bl-fo', '996000053041', 'Вопрос бабушки', 'Бабушка Вымышленная');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленный фонд «Очаг»","kind":"other",
    "contacts":[{"channel":"whatsapp","value":"+996000053041"}]}') ->> 'status' = 'created', 'an organisation with that number');
SELECT id AS f_o41 FROM platform_private.b2b_partners WHERE organization_id = pg_temp.f_org()
  AND name = 'Вымышленный фонд «Очаг»' \gset
UPDATE platform.clients AS k SET email = 'family@b2bl.example.invalid', normalized_email = 'family@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053041') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053041', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053041') = :'f_o41'::UUID
  AND position('Бабушка' IN pg_temp.f_agent(:'f_o41')::TEXT) = 0 AND NOT pg_temp.f_names('Бабушка')
  AND position('Вопрос бабушки' IN pg_temp.f_agent(:'f_o41')::TEXT) = 0
  AND jsonb_array_length(pg_temp.f_agent(:'f_o41') -> 'contacts') = 1,
  'linked to the organisation, which gets neither the name nor the chat: ' || pg_temp.f_agent(:'f_o41')::TEXT);
-- И в базу ничего его не записано: ни контакта из лида, ни привязки чата.
SELECT pg_temp.f_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts AS c
    WHERE c.partner_id = :'f_o41' AND c.lead_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations AS pc
    WHERE pc.partner_id = :'f_o41' AND pc.conversation_id = pg_temp.f_chat_of('996000053041')),
  'nothing of the relative is written onto the organisation');

-- Чат, привязанный автоматически по номеру, закрывается так же, когда лид оказался семьёй клиента.
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленный союз «Орда»","kind":"other",
    "contacts":[{"channel":"whatsapp","value":"+996000053042"}]}') ->> 'status' = 'created', 'a partner with a number');
SELECT id AS f_x FROM platform_private.b2b_partners WHERE organization_id = pg_temp.f_org()
  AND name = 'Вымышленный союз «Орда»' \gset
SELECT pg_temp.f_ingest('b2bl-x', '996000053042', 'Вопрос дедушки');
SELECT pg_temp.f_assert((SELECT pc.linked_by = 'auto' AND pc.partner_id = :'f_x'
    FROM platform_private.b2b_partner_conversations AS pc WHERE pc.conversation_id = pg_temp.f_chat_of('996000053042'))
  AND (pg_temp.f_lead_of('996000053042')).id IS NULL, 'the new chat goes to the partner, not to sales');
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, format('SELECT platform.open_conversation_lead_v1(%L, %L, %L)', pg_temp.f_org(),
    pg_temp.f_chat_of('996000053042'), pg_temp.f_rq())) ? 'error'), 'the admin opens a lead from the chat');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053042', 'partnership', 1) ? 'error'), 'and it is moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053042') = :'f_x'::UUID
  AND position('Вопрос дедушки' IN pg_temp.f_agent(:'f_x')::TEXT) > 0, 'open while the person is nobody''s family');
UPDATE platform.clients AS k SET email = 'family@b2bl.example.invalid', normalized_email = 'family@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053042') AS l);
SELECT pg_temp.f_assert(NOT platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053042'))
  AND position('Вопрос дедушки' IN pg_temp.f_agent(:'f_x')::TEXT) = 0, 'an auto-linked chat of a client family closes too');

-- Стал клиентом позже: карточка из лида закрывается агенту целиком, пока партнёрство не подтверждено.
SELECT pg_temp.f_person('b2bl-y', '996000053043', 'Вопрос директора школы', 'Директор Вымышленный');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053043', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_linked('996000053043') AS f_y \gset
SELECT pg_temp.f_assert(pg_temp.f_names('Директор Вымышленный')
  AND position('Директор Вымышленный' IN pg_temp.f_agent(:'f_y')::TEXT) > 0, 'before the sale the agent reads the card');
SELECT pg_temp.f_assert(pg_temp.f_tool('draft_partner_message', jsonb_build_object('partner_id', :'f_y',
    'channel', 'whatsapp', 'kind', 'reply', 'body', 'Черновик агента')) ->> 'status' = 'draft_created', 'an agent draft');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.f_id(404), pg_temp.f_org(), 'student_case', pg_temp.f_id(509), 1);
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  target_country, target_degree, operational_stage, state, current_scope_id, current_scope_version, pipeline_stage,
  canonical_lead_id, canonical_client_id)
SELECT pg_temp.f_id(509), pg_temp.f_org(), pg_temp.f_id(302), 'synthetic:b2bl:case3', 'B2BL Student 3', 'MY', 'Bachelor',
  'contract_confirmed', 'pending', pg_temp.f_id(404), 1, 'new', l.id, l.client_id
FROM pg_temp.f_lead_of('996000053043') AS l;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.f_assert(NOT pg_temp.f_names('Директор Вымышленный')
  AND pg_temp.f_agent(:'f_y') ->> 'message' = 'not_found'
  AND pg_temp.f_tool('update_partner', jsonb_build_object('partner_id', :'f_y', 'summary', 'x')) ->> 'message' = 'not_found'
  AND pg_temp.f_tool('add_partner_note', jsonb_build_object('partner_id', :'f_y', 'body', 'x')) ->> 'message' = 'not_found',
  'a client now: the card and its name are closed to the agent');
SELECT pg_temp.f_do('draft.approve', jsonb_build_object('messageId', (SELECT m.id FROM platform_private.b2b_messages AS m
  WHERE m.partner_id = :'f_y' AND m.status = 'draft')), 1) AS f_approve_y \gset
SELECT pg_temp.f_assert(:'f_approve_y'::JSONB ->> 'reason' = 'access_closed', 'its agent draft is not approved: ' || :'f_approve_y');
SELECT pg_temp.f_assert(pg_temp.f_card(:'f_y') ->> 'name' = 'Директор Вымышленный', 'staff still see the card');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', jsonb_build_object('partnerId', :'f_y', 'stage', 'partner'), 2)
  ->> 'status' = 'saved', 'the head of sales confirms the partnership');
SELECT pg_temp.f_assert(pg_temp.f_listed(:'f_y') AND pg_temp.f_agent(:'f_y') -> 'contacts' = '[]'::JSONB
  AND position('Вопрос директора школы' IN pg_temp.f_agent(:'f_y')::TEXT) = 0,
  'a confirmed partnership opens the card, without the client''s number or chat');

-- Семья узнаётся и по номеру чата клиента: ученик пишет с этого номера, а в карточке у него другой.
SELECT pg_temp.f_person('b2bl-g5', '996000053050', 'Вопрос ученика', 'Ученик Вымышленный');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.f_id(405), pg_temp.f_org(), 'student_case', pg_temp.f_id(510), 1);
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  target_country, target_degree, operational_stage, state, current_scope_id, current_scope_version, pipeline_stage,
  canonical_lead_id, canonical_client_id)
SELECT pg_temp.f_id(510), pg_temp.f_org(), pg_temp.f_id(302), 'synthetic:b2bl:case4', 'B2BL Student 4', 'MY', 'Bachelor',
  'contract_confirmed', 'pending', pg_temp.f_id(405), 1, 'new', l.id, l.client_id
FROM pg_temp.f_lead_of('996000053050') AS l;
SET LOCAL session_replication_role = origin;
UPDATE platform.clients AS k SET phone = '+996000053051', normalized_phone = '+996000053051'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053050') AS l);
SELECT pg_temp.f_as(1, format($q$SELECT platform.create_manual_sales_lead(%L, %L, 'Вымышленный репетитор', '+996000053050',
    NULL, 'office', %L)$q$, pg_temp.f_org(), pg_temp.f_rq(), pg_temp.f_id(303))) AS f_tutor \gset
SELECT pg_temp.f_assert(:'f_tutor'::JSONB ->> 'status' = 'saved', 'a person with the client''s chat number: ' || :'f_tutor');
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(3, format('SELECT platform.mutate_sales_lead_workflow(%L, %s, %L, ''partnership'', %L, NULL, NULL, TRUE, NULL)',
    l.id, l.workflow_version, pg_temp.f_rq(), l.current_owner_membership_id)) ? 'error'), 'moved')
  FROM platform.leads AS l WHERE l.id = (:'f_tutor'::JSONB ->> 'lead_id')::UUID;
SELECT pg_temp.f_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_leads AS x
    WHERE x.lead_id = (:'f_tutor'::JSONB ->> 'lead_id')::UUID) AND NOT pg_temp.f_names('Вымышленный репетитор'),
  'the client''s chat number marks the family');

-- Партнёрство подтверждено, а позже человек оказался семьёй клиента: номер из лида чатов не тянет, а привязанный по нему
-- чат закрывается.
SELECT pg_temp.f_as(1, format($q$SELECT platform.create_manual_sales_lead(%L, %L, 'Вымышленный директор гимназии',
    '+996000053052', NULL, 'office', %L)$q$, pg_temp.f_org(), pg_temp.f_rq(), pg_temp.f_id(303))) AS f_dir \gset
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(3, format('SELECT platform.mutate_sales_lead_workflow(%L, %s, %L, ''partnership'', %L, NULL, NULL, TRUE, NULL)',
    l.id, l.workflow_version, pg_temp.f_rq(), l.current_owner_membership_id)) ? 'error'), 'moved')
  FROM platform.leads AS l WHERE l.id = (:'f_dir'::JSONB ->> 'lead_id')::UUID;
SELECT x.partner_id AS f_dirp FROM platform_private.b2b_partner_leads AS x
  WHERE x.lead_id = (:'f_dir'::JSONB ->> 'lead_id')::UUID \gset
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', jsonb_build_object('partnerId', :'f_dirp', 'stage', 'partner'), 2)
  ->> 'status' = 'saved', 'confirmed');
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, format('SELECT platform.set_lead_closed_v1(%L, %L, %s, TRUE, ''other'', ''x'', %L)',
    pg_temp.f_org(), l.id, l.workflow_version, pg_temp.f_rq())) ? 'error'), 'the sales lead is closed')
  FROM platform.leads AS l WHERE l.id = (:'f_dir'::JSONB ->> 'lead_id')::UUID;
SELECT pg_temp.f_ingest('b2bl-dir', '996000053052', 'Вопрос от директора');
SELECT pg_temp.f_assert((SELECT pc.linked_by = 'auto' AND pc.partner_id = :'f_dirp'
    FROM platform_private.b2b_partner_conversations AS pc WHERE pc.conversation_id = pg_temp.f_chat_of('996000053052'))
  AND position('Вопрос от директора' IN pg_temp.f_agent(:'f_dirp')::TEXT) > 0, 'the confirmed partner''s new chat');
UPDATE platform.clients AS k SET email = 'family@b2bl.example.invalid', normalized_email = 'family@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM platform.leads AS l WHERE l.id = (:'f_dir'::JSONB ->> 'lead_id')::UUID);
SELECT pg_temp.f_assert(NOT platform_private.b2b_partner_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053052'))
  AND position('Вопрос от директора' IN pg_temp.f_agent(:'f_dirp')::TEXT) = 0,
  'a family now: the chat linked by the lead''s number closes');
DELETE FROM platform_private.b2b_partner_conversations WHERE conversation_id = pg_temp.f_chat_of('996000053052');
SELECT platform_private.b2b_link_existing_chats(pg_temp.f_org(), :'f_dirp') AS f_relink \gset
SELECT pg_temp.f_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations
    WHERE conversation_id = pg_temp.f_chat_of('996000053052'))
  AND platform_private.b2b_phone_partner(pg_temp.f_org(), '+996000053052') IS NULL,
  'nor does the number pull chats or calls to the partner again');

-- Родные и покупатели, записанные без своей карточки: анкета дела и отчёт продаж. Их лиду карточка не заводится.
CREATE FUNCTION pg_temp.f_new_lead(p_name TEXT, p_phone TEXT, p_email TEXT DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.f_as(1, format('SELECT platform.create_manual_sales_lead(%L, %L, %L, %L, %L, ''office'', %L)',
    pg_temp.f_org(), pg_temp.f_rq(), p_name, p_phone, p_email, pg_temp.f_id(303)));
  PERFORM pg_temp.f_assert(r ->> 'status' = 'saved', 'a new lead for ' || p_name || ': ' || r);
  RETURN (r ->> 'lead_id')::UUID;
END
$$;
-- Перевод в «Сотрудничество» и что после него: есть ли связь с партнёром и видит ли агент имя.
CREATE FUNCTION pg_temp.f_carded(p_lead UUID, p_name TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE r JSONB; l platform.leads%ROWTYPE;
BEGIN
  SELECT * INTO l FROM platform.leads WHERE id = p_lead;
  r := pg_temp.f_as(3, format('SELECT platform.mutate_sales_lead_workflow(%L, %s, %L, ''partnership'', %L, NULL, NULL, TRUE, NULL)',
    l.id, l.workflow_version, pg_temp.f_rq(), l.current_owner_membership_id));
  PERFORM pg_temp.f_assert(NOT (r ? 'error'), 'moved ' || p_name || ': ' || r);
  RETURN EXISTS (SELECT 1 FROM platform_private.b2b_partner_leads AS x WHERE x.lead_id = p_lead) OR pg_temp.f_names(p_name);
END
$$;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_profile_fields(organization_id, student_case_id, student_profile_id, field_key, value,
  review_state, profile_revision) VALUES
  (pg_temp.f_org(), pg_temp.f_id(509), pg_temp.f_id(601), 'mother_mobile_phone', '+996000053061', 'extracted', 1),
  (pg_temp.f_org(), pg_temp.f_id(509), pg_temp.f_id(601), 'father_personal_email', 'papa@b2bl.example.invalid',
    'extracted', 1),
  (pg_temp.f_org(), pg_temp.f_id(509), pg_temp.f_id(601), 'emergency_contact_phone_email', 'Тётя, 0000 053-063',
    'extracted', 1),
  (pg_temp.f_org(), pg_temp.f_id(509), pg_temp.f_id(601), 'mobile_phone', '+996000053068', 'extracted', 1),
  (pg_temp.f_org(), pg_temp.f_id(509), pg_temp.f_id(602), 'emergency_contact_phone_email',
    'Тётя: aunt@b2bl.example.invalid.', 'extracted', 1);
INSERT INTO platform_private.sales_register(organization_id, report_month, fields, parent_name)
  VALUES (pg_temp.f_org(), DATE '2027-01-01', '{}'::JSONB, 'Мама +996 000 05-30-69');
INSERT INTO platform_private.lead_sale_conditions(lead_id, organization_id, fields, updated_by_membership_id)
  SELECT s.canonical_lead_id, s.organization_id, jsonb_build_object('student_phones', '+996 000 05-30-71'), pg_temp.f_id(302)
  FROM platform.student_cases AS s WHERE s.id = pg_temp.f_id(509);
INSERT INTO platform_private.sales_register(organization_id, report_month, fields, parent_phone)
  VALUES (pg_temp.f_org(), DATE '2027-01-01', jsonb_build_object('phone', '+996 000 05-30-65'),
    '0000053064, +996000053066');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.f_new_lead('Мама Вымышленная', '+996000053061') AS f_kin1 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin1', 'Мама Вымышленная'), 'a mother''s phone from the anketa');
SELECT pg_temp.f_new_lead('Папа Вымышленный', NULL, 'papa@b2bl.example.invalid') AS f_kin2 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin2', 'Папа Вымышленный'), 'a father''s e-mail from the anketa');
SELECT pg_temp.f_new_lead('Тётя Вымышленная', '+996000053063') AS f_kin3 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin3', 'Тётя Вымышленная'), 'an emergency contact from the anketa');
SELECT pg_temp.f_new_lead('Родитель Из Отчёта', '+996000053064') AS f_kin4 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin4', 'Родитель Из Отчёта'), 'a parent''s phone from the sales report');
SELECT pg_temp.f_new_lead('Покупатель Из Отчёта', '+996000053065') AS f_kin5 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin5', 'Покупатель Из Отчёта'), 'a buyer''s phone from the sales report');
SELECT pg_temp.f_new_lead('Связанный Вымышленный', '+996000053067') AS f_kin6 \gset
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.sales_register(organization_id, report_month, fields, linked_lead_id)
  VALUES (pg_temp.f_org(), DATE '2027-01-01', '{}'::JSONB, :'f_kin6');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin6', 'Связанный Вымышленный'), 'a lead linked to a sales report row');
SELECT pg_temp.f_new_lead('Ученик Из Анкеты', '+996000053068') AS f_kin7 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin7', 'Ученик Из Анкеты'), 'the student''s own phone from the anketa');
SELECT pg_temp.f_new_lead('Тётя По Почте', NULL, 'aunt@b2bl.example.invalid') AS f_kin8 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin8', 'Тётя По Почте'), 'an e-mail inside free text');
SELECT pg_temp.f_new_lead('Мама Из Родителей', '+996000053069') AS f_kin9 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin9', 'Мама Из Родителей'), 'a phone written into «Родители»');
SELECT pg_temp.f_new_lead('Папа Из Карточки', '+996000053071') AS f_kin10 \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin10', 'Папа Из Карточки'), '«Доп. телефоны» of a client''s lead card');
-- Строка отчёта связана с одним лидом, а переводят другого лида того же человека.
SELECT pg_temp.f_new_lead('Покупатель Повторный', '+996000053072') AS f_kin11 \gset
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.sales_register(organization_id, report_month, fields, linked_lead_id)
  VALUES (pg_temp.f_org(), DATE '2027-01-01', '{}'::JSONB, :'f_kin11');
SET LOCAL session_replication_role = origin;
SELECT platform_private.create_or_link_lead(pg_temp.f_org(), l.client_id, pg_temp.f_id(303), 'new', 'whatsapp', 'wazzup',
    'direct_chat_lead', 'b2bl:kin12', 'webhook_verified', statement_timestamp(), NULL, 'b2bl:kin12') AS f_kin12
  FROM platform.leads AS l WHERE l.id = :'f_kin11' \gset
SELECT pg_temp.f_assert(NOT pg_temp.f_carded(:'f_kin12', 'Покупатель Повторный'), 'another lead of a buyer in the report');
-- Карточка уже заведена, а номер записали у клиента позже: из списка агента она уходит.
SELECT pg_temp.f_new_lead('Репетитор Позже Семья', '+996000053073') AS f_kin13 \gset
SELECT pg_temp.f_assert(pg_temp.f_carded(:'f_kin13', 'Репетитор Позже Семья')
  AND pg_temp.f_names('Репетитор Позже Семья'), 'not family yet: carded and listed');
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.sales_register(organization_id, report_month, fields, parent_phone)
  VALUES (pg_temp.f_org(), DATE '2027-01-01', '{}'::JSONB, '+996 000 05-30-73');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.f_assert(NOT pg_temp.f_names('Репетитор Позже Семья'), 'recorded later: gone from the agent''s list');

SELECT pg_temp.f_as(1, format($q$SELECT platform.create_manual_sales_lead(%L, %L, 'Вымышленный директор колледжа',
    '+996000053009', NULL, 'office', %L)$q$, pg_temp.f_org(), pg_temp.f_rq(), pg_temp.f_id(303))) AS f_manual \gset
SELECT pg_temp.f_assert(:'f_manual'::JSONB ->> 'status' = 'saved', 'a lead without a chat: ' || :'f_manual');
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(3, format('SELECT platform.mutate_sales_lead_workflow(%L, %s, %L, ''partnership'', %L, NULL, NULL, TRUE, NULL)',
    l.id, l.workflow_version, pg_temp.f_rq(), l.current_owner_membership_id)) ? 'error'), 'moved without a chat')
  FROM platform.leads AS l WHERE l.id = (:'f_manual'::JSONB ->> 'lead_id')::UUID;
SELECT pg_temp.f_assert((SELECT p.source = 'manual' AND p.name = 'Вымышленный директор колледжа'
    AND (SELECT count(*) = 1 FROM platform_private.b2b_partner_contacts AS c WHERE c.partner_id = p.id AND c.channel = 'phone')
  FROM platform_private.b2b_partner_leads AS x JOIN platform_private.b2b_partners AS p ON p.id = x.partner_id
  WHERE x.lead_id = (:'f_manual'::JSONB ->> 'lead_id')::UUID), 'a partner with the phone from the lead');

-- ---------------------------------------------------------------------------
-- 7. Новый чат уже связанного лида открывается его партнёру сам; номер лида, введённый человеком, — уже контакт партнёра.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053001', 'partnership') ? 'error'), 'the first lead is back');
DELETE FROM platform_private.b2b_partner_conversations WHERE conversation_id = pg_temp.f_chat_of('996000053001');
SELECT platform_private.b2b_auto_link_chat(pg_temp.f_org(), pg_temp.f_chat_of('996000053001')) AS f_auto \gset
SELECT pg_temp.f_assert(:'f_auto' = 'f' AND (SELECT pc.linked_by = 'stage' AND pc.partner_id = :'f_a'
    FROM platform_private.b2b_partner_conversations AS pc WHERE pc.conversation_id = pg_temp.f_chat_of('996000053001')),
  'a chat of a linked lead is linked to its partner and stays with sales');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', jsonb_build_object('partnerId', :'f_c', 'contacts',
    jsonb_build_array(jsonb_build_object('channel', 'whatsapp', 'value', '+996000053003'))), 2) ->> 'status' = 'saved',
  'the head of sales enters the same number');
SELECT pg_temp.f_assert((SELECT bool_and(c.lead_id IS NULL) FROM platform_private.b2b_partner_contacts AS c
    WHERE c.partner_id = :'f_c') AND jsonb_array_length(pg_temp.f_agent(:'f_c') -> 'contacts') = 2,
  'it is the partner''s own contact now');

-- Новый чат клиента с двумя открытыми лидами получает лида уже после привязки по номеру: если это связанный лид, чат
-- открывается его партнёру сразу.
SELECT pg_temp.f_as(1, format($q$SELECT platform.create_manual_sales_lead(%L, %L, 'Вымышленный ректор', '+996000053044', NULL,
    'office', %L)$q$, pg_temp.f_org(), pg_temp.f_rq(), pg_temp.f_id(303))) AS f_two \gset
SELECT platform_private.create_or_link_lead(pg_temp.f_org(), l.client_id, pg_temp.f_id(303), 'new', 'whatsapp', 'wazzup',
    'direct_chat_lead', 'b2bl:second', 'webhook_verified', statement_timestamp(), NULL, 'b2bl:second') AS f_second
  FROM platform.leads AS l WHERE l.id = (:'f_two'::JSONB ->> 'lead_id')::UUID \gset
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(3, format('SELECT platform.mutate_sales_lead_workflow(%L, %s, %L, ''partnership'', %L, NULL, NULL, TRUE, NULL)',
    l.id, l.workflow_version, pg_temp.f_rq(), l.current_owner_membership_id)) ? 'error'), 'the first of the two is moved')
  FROM platform.leads AS l WHERE l.id = (:'f_two'::JSONB ->> 'lead_id')::UUID;
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET updated_at = updated_at - INTERVAL '1 day' WHERE id = :'f_second';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.f_ingest('b2bl-z', '996000053044', 'Здравствуйте, вот наш вопрос');
SELECT x.partner_id AS f_z FROM platform_private.b2b_partner_leads AS x WHERE x.lead_id = (:'f_two'::JSONB ->> 'lead_id')::UUID \gset
SELECT pg_temp.f_assert((pg_temp.f_lead_of('996000053044')).id = (:'f_two'::JSONB ->> 'lead_id')::UUID
  AND (SELECT pc.linked_by = 'stage' AND pc.partner_id = :'f_z' FROM platform_private.b2b_partner_conversations AS pc
    WHERE pc.conversation_id = pg_temp.f_chat_of('996000053044'))
  AND position('вот наш вопрос' IN pg_temp.f_agent(:'f_z')::TEXT) > 0, 'the new chat opens to the lead''s partner');

-- ---------------------------------------------------------------------------
-- 8. Лид ушёл с этапа: из его чата действует только прямой отказ, и он виден в журнале.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.f_row(p_partner UUID) RETURNS platform_private.b2b_partners LANGUAGE SQL STABLE AS $$
  SELECT p.* FROM platform_private.b2b_partners AS p WHERE p.id = p_partner
$$;
CREATE FUNCTION pg_temp.f_noted(p_partner UUID, p_action TEXT) RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM platform.audit_events AS a WHERE a.resource_id = p_partner AND a.action = p_action)
$$;
SELECT pg_temp.f_person('b2bl-g', '996000053011', 'Здравствуйте, это вымышленный вопрос');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053011', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_linked('996000053011') AS f_g \gset
SELECT pg_temp.f_assert(pg_temp.f_do('note.add', jsonb_build_object('partnerId', :'f_g', 'body', 'Заметка'))
  ->> 'status' = 'saved', 'somebody works with the card, so it stays');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053011', 'qualified') ? 'error'), 'and back to sales');
SELECT pg_temp.f_ingest('b2bl-g2', '996000053011', 'Не звоните, я на уроке.');
SELECT pg_temp.f_assert(NOT (pg_temp.f_row(:'f_g')).do_not_contact AND (pg_temp.f_row(:'f_g')).stage = 'talks',
  'sales talk in a closed chat changes nothing');
SELECT pg_temp.f_ingest('b2bl-g3', '996000053011', 'Больше не пишите нам, пожалуйста');
SELECT pg_temp.f_assert((pg_temp.f_row(:'f_g')).do_not_contact
  AND (pg_temp.f_row(:'f_g')).do_not_contact_reason = 'asked' AND pg_temp.f_noted(:'f_g', 'b2b.lead.stop')
  AND pg_temp.f_agent(:'f_g') ->> 'message' = 'not_found',
  'a direct refusal in it is honoured and journaled, and the chat stays closed');

-- Лид вернули на этап: «не звоните», сказанное в закрытом чате, партнёра не останавливает и потом.
SELECT pg_temp.f_person('b2bl-u', '996000053033', 'Вопрос о партнёрстве');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053033', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_linked('996000053033') AS f_u \gset
SELECT pg_temp.f_assert(pg_temp.f_do('note.add', jsonb_build_object('partnerId', :'f_u', 'body', 'Заметка'))
  ->> 'status' = 'saved' AND NOT (pg_temp.f_move('996000053033', 'qualified') ? 'error'), 'and back to sales');
SELECT pg_temp.f_ingest('b2bl-u2', '996000053033', 'Не звоните, я на уроке.');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053033', 'partnership') ? 'error'), 'on the stage again');
SELECT pg_temp.f_assert(NOT (pg_temp.f_row(:'f_u')).do_not_contact
  AND platform_private.b2b_refusal(pg_temp.f_org(), :'f_u', 'whatsapp', 'reply', NULL) IS NULL,
  'the old phrase does not refuse the reply: '
    || COALESCE(platform_private.b2b_refusal(pg_temp.f_org(), :'f_u', 'whatsapp', 'reply', NULL), 'no refusal'));

-- ---------------------------------------------------------------------------
-- 9. История продажного чата не останавливает партнёра: «не звоните, я на уроке» — не отказ организации.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленная школа «Берег»","kind":"school",
    "contacts":[{"channel":"email","value":"bereg@b2bl.example.invalid"}]}') ->> 'status' = 'created', 'a known school');
SELECT id AS f_h FROM platform_private.b2b_partners WHERE organization_id = pg_temp.f_org()
  AND name = 'Вымышленная школа «Берег»' \gset
SELECT pg_temp.f_assert(pg_temp.f_do('draft.save', jsonb_build_object('partnerId', :'f_h', 'channel', 'email',
    'kind', 'offer', 'subject', 'Тема', 'body', 'Черновик менеджера')) ->> 'status' = 'saved', 'the manager drafts');
SELECT pg_temp.f_person('b2bl-h', '996000053012', 'Не звоните, я на уроке.');
UPDATE platform.clients AS k SET email = 'bereg@b2bl.example.invalid', normalized_email = 'bereg@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053012') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053012', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053012') = :'f_h' AND NOT (pg_temp.f_row(:'f_h')).do_not_contact
  AND platform_private.b2b_refusal(pg_temp.f_org(), :'f_h', 'email', 'offer', NULL) IS NULL
  AND (SELECT count(*) = 1 FROM platform_private.b2b_messages WHERE partner_id = :'f_h' AND status = 'draft'),
  'the old phrase neither stops the school nor discards the draft: '
    || COALESCE(platform_private.b2b_refusal(pg_temp.f_org(), :'f_h', 'email', 'offer', NULL), 'no refusal'));
SELECT pg_temp.f_person('b2bl-l', '996000053016', 'Прошу больше не писать нашей школе.');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053016', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_linked('996000053016') AS f_l \gset
SELECT pg_temp.f_assert((pg_temp.f_row(:'f_l')).do_not_contact AND (pg_temp.f_row(:'f_l')).do_not_contact_reason = 'asked'
  AND pg_temp.f_noted(:'f_l', 'b2b.lead.stop')
  AND platform_private.b2b_refusal(pg_temp.f_org(), :'f_l', 'whatsapp', 'reply', NULL) = 'do_not_contact',
  'a direct refusal said before the move stops the partner');

-- ---------------------------------------------------------------------------
-- 10. Почта ушедшего лида — не адрес партнёра: письмо на неё не готовят и не одобряют.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_person('b2bl-i', '996000053013', 'Вопрос о сотрудничестве');
UPDATE platform.clients AS k SET email = 'lead-i@b2bl.example.invalid', normalized_email = 'lead-i@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053013') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053013', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_linked('996000053013') AS f_i \gset
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', jsonb_build_object('partnerId', :'f_i', 'stage', 'partner'), 2)
  ->> 'status' = 'saved', 'confirmed, so the card will stay');
SELECT pg_temp.f_assert(pg_temp.f_do('draft.save', jsonb_build_object('partnerId', :'f_i', 'channel', 'email',
    'kind', 'offer', 'subject', 'Тема', 'body', 'Письмо')) ->> 'status' = 'saved'
  AND platform_private.b2b_refusal(pg_temp.f_org(), :'f_i', 'email', 'offer', NULL) IS NULL, 'the address works on the stage');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053013', 'qualified') ? 'error'), 'the lead leaves');
SELECT pg_temp.f_do('draft.approve', jsonb_build_object('messageId', (SELECT m.id FROM platform_private.b2b_messages AS m
  WHERE m.partner_id = :'f_i' AND m.status = 'draft'))) AS f_approve_i \gset
SELECT pg_temp.f_assert(:'f_approve_i'::JSONB ->> 'reason' = 'no_address', 'not approved: ' || :'f_approve_i');
SELECT pg_temp.f_assert((SELECT count(*) = 2 AND bool_and((c ->> 'closed')::BOOLEAN) FROM jsonb_array_elements(
    pg_temp.f_as(1, format('SELECT platform.b2b_partner_v1(%L, %L)', pg_temp.f_org(), :'f_i')) -> 'contacts') AS c),
  'the card still lists the addresses and marks them closed');

-- ---------------------------------------------------------------------------
-- 11. Перетащили по ошибке: нетронутая карточка удаляется вместе с уходом лида и ничего не занимает; тронутая и
-- остановленная остаются.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.f_on_board(p_partner UUID) RETURNS BOOLEAN LANGUAGE SQL AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.f_as(1,
    format('SELECT platform.b2b_board_v1(%L)', pg_temp.f_org())) -> 'partners') AS p WHERE p ->> 'id' = p_partner::TEXT)
$$;
SELECT pg_temp.f_person('b2bl-j', '996000053014', 'Перетащили по ошибке');
SELECT pg_temp.f_person('b2bl-k', '996000053015', 'С правкой');
SELECT pg_temp.f_person('b2bl-m', '996000053020', 'Вопрос');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053014', 'partnership') ? 'error')
  AND NOT (pg_temp.f_move('996000053015', 'partnership') ? 'error')
  AND NOT (pg_temp.f_move('996000053020', 'partnership') ? 'error'), 'all moved');
SELECT pg_temp.f_linked('996000053014') AS f_j \gset
SELECT pg_temp.f_linked('996000053015') AS f_k \gset
SELECT pg_temp.f_linked('996000053020') AS f_m \gset
SELECT pg_temp.f_assert(pg_temp.f_on_board(:'f_j') AND pg_temp.f_on_board(:'f_k'), 'listed on the stage');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', jsonb_build_object('partnerId', :'f_k', 'summary', 'Звонили'))
  ->> 'status' = 'saved', 'somebody edits the second');
SELECT pg_temp.f_ingest('b2bl-m2', '996000053020', 'Не пишите мне.');
SELECT pg_temp.f_assert((pg_temp.f_row(:'f_m')).do_not_contact, 'the third asks not to be written to on the stage');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053014', 'qualified') ? 'error')
  AND NOT (pg_temp.f_move('996000053015', 'qualified') ? 'error')
  AND NOT (pg_temp.f_move('996000053020', 'qualified') ? 'error'), 'all moved back');
SELECT pg_temp.f_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partners WHERE id = :'f_j')
  AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts WHERE partner_id = :'f_j')
  AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_leads WHERE partner_id = :'f_j')
  AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations WHERE partner_id = :'f_j')
  AND pg_temp.f_noted(:'f_j', 'b2b.lead.remove'), 'the untouched card is gone with its number and chat, and that is journaled');
SELECT pg_temp.f_assert(pg_temp.f_on_board(:'f_k') AND pg_temp.f_on_board(:'f_m'),
  'the edited card and the stopped one stay');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленное агентство «Ала»","kind":"agency",
    "contacts":[{"channel":"whatsapp","value":"+996000053014"}]}') ->> 'status' = 'created',
  'nothing hidden keeps the number from a real organisation');

-- ---------------------------------------------------------------------------
-- 12. Одноимённая организация в другом городе: новая карточка получает номер, обе сохраняются.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленный колледж «Кедр»","kind":"school","city":"Бишкек"}')
  ->> 'status' = 'created', 'a college in a city');
SELECT id AS f_n FROM platform_private.b2b_partners WHERE organization_id = pg_temp.f_org()
  AND name = 'Вымышленный колледж «Кедр»' \gset
SELECT pg_temp.f_person('b2bl-n2', '996000053021', 'Вопрос', 'Вымышленный колледж «Кедр»');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053021', 'partnership') ? 'error'), 'its namesake is moved');
SELECT pg_temp.f_linked('996000053021') AS f_o \gset
SELECT pg_temp.f_assert((pg_temp.f_row(:'f_o')).name = 'Вымышленный колледж «Кедр» (2)'
  AND pg_temp.f_do('partner.save', jsonb_build_object('partnerId', :'f_n', 'summary', 'Первый')) ->> 'status' = 'saved'
  AND pg_temp.f_do('partner.save', jsonb_build_object('partnerId', :'f_o', 'summary', 'Второй')) ->> 'status' = 'saved',
  'neither is reported as the other''s duplicate');

-- ---------------------------------------------------------------------------
-- 13. Два лида с одной почтой и одной карточкой: первый ушёл — почта остаётся, его номер закрыт.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_person('b2bl-q', '996000053022', 'Первый из двух', 'Вымышленный фонд');
SELECT pg_temp.f_person('b2bl-r', '996000053023', 'Второй из двух', 'Вымышленный фонд, бухгалтер');
UPDATE platform.clients AS k SET email = 'fond@b2bl.example.invalid', normalized_email = 'fond@b2bl.example.invalid'
  WHERE k.id IN ((SELECT l.client_id FROM pg_temp.f_lead_of('996000053022') AS l),
    (SELECT l.client_id FROM pg_temp.f_lead_of('996000053023') AS l));
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053022', 'partnership') ? 'error'), 'the first');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053023', 'partnership') ? 'error'), 'the second');
SELECT pg_temp.f_linked('996000053022') AS f_q \gset
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053023') = :'f_q'::UUID, 'one card by the e-mail');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053022', 'qualified') ? 'error'), 'the first leaves');
-- Инструмент отдаёт контакты с маской: видно канал и две последние цифры.
SELECT pg_temp.f_assert((SELECT count(*) = 2 AND bool_or(c ->> 'channel' = 'email')
      AND bool_and(c ->> 'channel' = 'email' OR c ->> 'value' LIKE '%23')
    FROM jsonb_array_elements(pg_temp.f_agent(:'f_q') -> 'contacts') AS c)
  AND platform_private.b2b_refusal(pg_temp.f_org(), :'f_q', 'email', 'offer', NULL) IS NULL,
  'the shared e-mail stays with the second lead: ' || pg_temp.f_agent(:'f_q')::TEXT);

-- ---------------------------------------------------------------------------
-- 14. Правило стопа после разделения: прямой отказ — всегда; «не пишите», «стоп» — стоп, но не прямой; остальное — нет.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(bool_and(platform_private.b2b_is_firm_stop(x) AND platform_private.b2b_is_stop_message(x)),
    'direct refusals')
  FROM unnest(ARRAY['Больше не пишите нам', 'Прошу не звонить', 'Хватит писать', 'Отпишите меня', 'Удалите мой номер',
    'Удалите нас из рассылки', 'unsubscribe', 'Stop emailing us', 'please stop.']) AS x;
SELECT pg_temp.f_assert(bool_and(platform_private.b2b_is_stop_message(x) AND NOT platform_private.b2b_is_firm_stop(x)),
    'a stop, but not a direct refusal')
  FROM unnest(ARRAY['Не пишите мне.', 'Не звоните, я на уроке.', 'Не присылайте ничего', 'Don''t email us',
    'Не надо звонить мне', 'Стоп.']) AS x;
SELECT pg_temp.f_assert(bool_and(NOT platform_private.b2b_is_stop_message(x) AND NOT platform_private.b2b_is_firm_stop(x)),
    'not a stop')
  FROM unnest(ARRAY['Не пишите в Telegram, напишите в WhatsApp', 'Пришлите программу, пожалуйста', 'Хорошо, до встречи',
    '']) AS x;

-- ---------------------------------------------------------------------------
-- 15. Какие адреса почты открыты агенту (и читаются из ящика): занесённые людьми; взятые у лида — пока лид с этим адресом
-- на этапе; найденные агентом — только пока на этапе лид с этим адресом.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(pg_temp.f_allowed('center@b2bl.example.invalid') = :'f_c'::UUID
  AND pg_temp.f_allowed('fond@b2bl.example.invalid') = :'f_q'::UUID
  AND pg_temp.f_allowed('lead-i@b2bl.example.invalid') IS NULL,
  'a person''s address stays; a lead''s address only while its lead is on the stage');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленный клуб «Юг»","kind":"school"}')
  ->> 'status' = 'created', 'a club');
SELECT id AS f_p FROM platform_private.b2b_partners WHERE organization_id = pg_temp.f_org()
  AND name = 'Вымышленный клуб «Юг»' \gset
INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys, added_by_agent)
VALUES (pg_temp.f_org(), :'f_p', 'email', 'found@b2bl.example.invalid', ARRAY['found@b2bl.example.invalid'], TRUE);
SELECT pg_temp.f_assert(pg_temp.f_allowed('found@b2bl.example.invalid') IS NULL, 'an address the agent found opens nothing');
SELECT pg_temp.f_person('b2bl-s', '996000053024', 'Вопрос');
UPDATE platform.clients AS k SET email = 'found@b2bl.example.invalid', normalized_email = 'found@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053024') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053024', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_assert(pg_temp.f_linked('996000053024') = :'f_p'::UUID
  AND pg_temp.f_allowed('found@b2bl.example.invalid') = :'f_p'::UUID, 'moving its lead confirms the found address');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053024', 'qualified') ? 'error'), 'moved away');
SELECT pg_temp.f_assert(pg_temp.f_allowed('found@b2bl.example.invalid') IS NULL, 'the found address is closed again');

-- Исправленный в лиде адрес прежний закрывает; лид, ставший учеником, закрывает свои контакты.
SELECT pg_temp.f_person('b2bl-v', '996000053032', 'Вопрос');
UPDATE platform.clients AS k SET email = 'tipo@b2bl.example.invalid', normalized_email = 'tipo@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053032') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053032', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_assert(pg_temp.f_allowed('tipo@b2bl.example.invalid') = pg_temp.f_linked('996000053032'), 'open');
UPDATE platform.clients AS k SET email = 'typo@b2bl.example.invalid', normalized_email = 'typo@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053032') AS l);
SELECT pg_temp.f_assert(pg_temp.f_allowed('tipo@b2bl.example.invalid') IS NULL, 'the corrected address closes the old one');
SELECT pg_temp.f_person('b2bl-t', '996000053031', 'Вопрос директора');
UPDATE platform.clients AS k SET email = 'dir@b2bl.example.invalid', normalized_email = 'dir@b2bl.example.invalid'
  WHERE k.id = (SELECT l.client_id FROM pg_temp.f_lead_of('996000053031') AS l);
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053031', 'partnership') ? 'error'), 'moved');
SELECT pg_temp.f_linked('996000053031') AS f_t \gset
SELECT pg_temp.f_assert(pg_temp.f_allowed('dir@b2bl.example.invalid') = :'f_t'::UUID, 'open before the sale');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.f_id(403), pg_temp.f_org(), 'student_case', pg_temp.f_id(508), 1);
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  target_country, target_degree, operational_stage, state, current_scope_id, current_scope_version, pipeline_stage,
  canonical_lead_id, canonical_client_id)
SELECT pg_temp.f_id(508), pg_temp.f_org(), pg_temp.f_id(302), 'synthetic:b2bl:case2', 'B2BL Student 2', 'MY', 'Bachelor',
  'contract_confirmed', 'pending', pg_temp.f_id(403), 1, 'new', l.id, l.client_id
FROM pg_temp.f_lead_of('996000053031') AS l;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.f_assert(pg_temp.f_allowed('dir@b2bl.example.invalid') IS NULL
  AND pg_temp.f_agent(:'f_t') ->> 'message' = 'not_found', 'a client now: the lead''s address closes, and the card with it');

-- ---------------------------------------------------------------------------
-- 16. Сбой внутри «Партнёров» не отменяет перевод лида; связь появляется при следующем переводе.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.b2b_suite_failure() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'suite: a failure inside the partners code';
END
$$;
CREATE TRIGGER b2b_suite_failure BEFORE INSERT ON platform_private.b2b_partner_leads
  FOR EACH ROW EXECUTE FUNCTION platform_private.b2b_suite_failure();
SELECT pg_temp.f_person('b2bl-w', '996000053034', 'Вопрос');
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053034', 'partnership') ? 'error'), 'the move succeeds');
SELECT pg_temp.f_assert((SELECT l.stage_key = 'partnership' FROM pg_temp.f_lead_of('996000053034') AS l)
  AND pg_temp.f_linked('996000053034') IS NULL, 'although linking failed');
DROP TRIGGER b2b_suite_failure ON platform_private.b2b_partner_leads;
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053034', 'qualified') ? 'error')
  AND NOT (pg_temp.f_move('996000053034', 'partnership') ? 'error'), 'moved away and back');
SELECT pg_temp.f_linked('996000053034') AS f_w \gset
SELECT pg_temp.f_assert(pg_temp.f_card(:'f_w') IS NOT NULL, 'the next move links it');
CREATE TRIGGER b2b_suite_failure BEFORE DELETE ON platform_private.b2b_partners
  FOR EACH ROW EXECUTE FUNCTION platform_private.b2b_suite_failure();
SELECT pg_temp.f_assert(NOT (pg_temp.f_move('996000053034', 'qualified') ? 'error'), 'the move away succeeds');
SELECT pg_temp.f_assert(EXISTS (SELECT 1 FROM platform_private.b2b_partners WHERE id = :'f_w')
  AND pg_temp.f_card(:'f_w') IS NULL AND pg_temp.f_agent(:'f_w') ->> 'message' = 'not_found',
  'although removing the card failed; it is closed anyway');
DROP TRIGGER b2b_suite_failure ON platform_private.b2b_partners;

\echo B2B_LEADS_SUITE_PASSED
ROLLBACK;
