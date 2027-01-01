\set ON_ERROR_STOP on
-- Boundary suite for migration platform_b2b_funnel («партнёры в воронке ОП», владелец 01.01.2027). Runs right after its
-- migration, matched by name, in one transaction that is rolled back; synthetic organization, staff, partners and texts,
-- nothing is sent to a provider. Proves: partners are worked by the admin and by the Sales Manager role (workflow_key,
-- not a permission: a salesperson with the same permissions is refused, and so are a curator and a student); «Смотреть
-- как» reads as that person and cannot write; the funnel read has no letter text or contacts and agrees with «Партнёры»
-- about who waits; the Sales Manager can answer in a partner chat; the B2B agent stays the admin's; partners are never
-- leads, so the sales reports do not change with 120 of them loaded.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo B2B_FUNNEL_SUITE_START

CREATE FUNCTION pg_temp.f_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5b2f0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.f_org() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.f_id(1) $$;
CREATE FUNCTION pg_temp.f_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'B2B funnel: %', message; END IF;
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
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.f_id(1), 'B2B funnel fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.f_id(100 + n), 'b2bf-' || n || '@example.invalid', '{}'::JSONB FROM f_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.f_id(200 + n), pg_temp.f_id(100 + n), 'B2BF Actor ' || n, 'active', 1 FROM f_actors;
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
  VALUES (pg_temp.f_id(1), pg_temp.f_id(301), pg_temp.f_id(401), 1, 1, TRUE, 'system', 'B2BF synthetic scope', pg_temp.f_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES (pg_temp.f_id(901), pg_temp.f_id(1), 'B2BF Sales');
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
      jsonb_build_object('label', 'B2BF ' || r.label, 'description', 'B2B funnel synthetic role', 'permissionKeys', r.keys),
      'B2BF create role', pg_temp.f_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.f_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.f_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'B2BF publish role', pg_temp.f_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM f_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM f_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.f_id(1), pg_temp.f_id(m),
      (SELECT access_version FROM f_versions WHERE membership_id = pg_temp.f_id(m)), items, bindings,
      'B2BF grant roles', pg_temp.f_id(2000 + m));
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
-- 1. Партнёры и переписка.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.f_wa() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.f_id(9001) $$;
SELECT pg_temp.f_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0082'', %L, %L)',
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
  IF r ? 'error' THEN RAISE EXCEPTION 'B2BF ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.f_org() AND e.provider = 'wazzup' AND e.payload_id = p_id;
  r := pg_temp.f_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.f_org(), v_event,
    pg_temp.f_id(301), gen_random_uuid()));
  IF r ->> 'outcome' IS DISTINCT FROM 'projected' THEN RAISE EXCEPTION 'B2BF project: %', r; END IF;
END
$$;

SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленный университет «Орхидея»","kind":"university",
    "country":"Малайзия","contacts":[{"channel":"whatsapp","value":"+996000052401"}]}') ->> 'status' = 'created',
  'the university is added');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленные курсы «Ромашка»","kind":"language_school",
    "country":"Кыргызстан","contacts":[{"channel":"whatsapp","value":"+996000052402"}]}', 2) ->> 'status' = 'created',
  'the Sales Manager adds a partner');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', '{"name":"Вымышленное агентство «Заря»","kind":"agency"}')
  ->> 'status' = 'created', 'a partner without any letter');
CREATE TEMP TABLE f_partners AS SELECT p.name, p.id FROM platform_private.b2b_partners p WHERE p.organization_id = pg_temp.f_org();
CREATE FUNCTION pg_temp.f_partner(p_pattern TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT id FROM f_partners WHERE name LIKE '%' || p_pattern || '%'
$$;

SELECT pg_temp.f_ingest('b2bf-1', '996000052401', 'Уникальный вопрос партнёра про набор');
SELECT pg_temp.f_ingest('b2bf-2', '996000052402', 'Уникальное письмо тех, кому больше не писать');
SELECT pg_temp.f_assert(pg_temp.f_do('stop.set', jsonb_build_object('partnerId', pg_temp.f_partner('Ромашка'))) ->> 'status'
  = 'stopped', 'stop for the second one');
SELECT pg_temp.f_assert((SELECT count(*) = 2 AND bool_and(c.canonical_lead_id IS NULL)
    FROM platform_private.b2b_partner_conversations pc
    JOIN platform.communication_conversations c ON c.id = pc.conversation_id
    WHERE pc.organization_id = pg_temp.f_org()), 'both partner chats are linked and made no lead');

-- ---------------------------------------------------------------------------
-- 2. Кто может: админ и Sales Manager — читать и писать; продавец с теми же правами, куратор, студент, аноним — нет.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(pg_temp.f_may(1) = 'true'::JSONB AND pg_temp.f_may(2) = 'true'::JSONB
  AND pg_temp.f_may(3) = 'false'::JSONB AND pg_temp.f_may(4) = 'false'::JSONB AND pg_temp.f_may(5) = 'false'::JSONB,
  'only the admin and the Sales Manager may work with partners');
SELECT pg_temp.f_assert(pg_temp.f_request('{"role":"anon"}', NULL,
    format('SELECT to_jsonb(platform.b2b_access_v1(%L))', pg_temp.f_org())) ->> 'error' = '42501', 'anon cannot ask');
SELECT pg_temp.f_assert(jsonb_array_length(pg_temp.f_funnel(1) -> 'partners') = 3
  AND pg_temp.f_funnel(2) = pg_temp.f_funnel(1), 'the Sales Manager gets the same cards as the admin');
SELECT pg_temp.f_assert(pg_temp.f_funnel(n) ->> 'error' = '42501' AND pg_temp.f_funnel(n) ->> 'message' = 'b2b_forbidden',
  'no count and no names for actor ' || n) FROM unnest(ARRAY[3, 4, 5]) AS n;
SELECT pg_temp.f_assert(pg_temp.f_as(n, format('SELECT platform.b2b_board_v1(%L)', pg_temp.f_org())) ->> 'error' = '42501'
  AND pg_temp.f_as(n, format('SELECT platform.b2b_partner_v1(%L, %L)', pg_temp.f_org(), pg_temp.f_partner('Орхидея')))
    ->> 'error' = '42501' AND pg_temp.f_do('note.add', jsonb_build_object('partnerId', pg_temp.f_partner('Орхидея'),
    'body', 'Заметка'), n) ->> 'error' = '42501', 'no screen, card or command for actor ' || n)
  FROM unnest(ARRAY[3, 4, 5]) AS n;
SELECT pg_temp.f_assert(pg_temp.f_as(2, format('SELECT platform.b2b_partner_v1(%L, %L)', pg_temp.f_org(),
    pg_temp.f_partner('Орхидея'))) -> 'partner' ->> 'name' LIKE '%Орхидея%', 'the Sales Manager opens the card');

-- ---------------------------------------------------------------------------
-- 3. Что видит воронка: без текстов и контактов; «ждёт» — как в «Партнёрах», но не у «Не писать».
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_funnel(2) AS f_cards \gset
SELECT pg_temp.f_as(2, format('SELECT platform.b2b_board_v1(%L)', pg_temp.f_org())) AS f_board \gset
SELECT pg_temp.f_assert((SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) AS k)
    = ARRAY['country', 'id', 'kind', 'lastAt', 'name', 'stage', 'waiting'])
  FROM jsonb_array_elements(:'f_cards'::JSONB -> 'partners') AS p)
  AND position('Уникальн' IN :'f_cards') = 0 AND position('00005240' IN :'f_cards') = 0,
  'a card carries no letter text and no contacts');
SELECT pg_temp.f_assert((SELECT count(*) = 3 AND bool_and((f.v ->> 'waiting')::BOOLEAN
      = ((b.v ->> 'awaitingUs')::BOOLEAN AND NOT (b.v ->> 'doNotContact')::BOOLEAN)
    AND f.v -> 'lastAt' = b.v -> 'lastAt')
  FROM jsonb_array_elements(:'f_cards'::JSONB -> 'partners') AS f(v)
  JOIN jsonb_array_elements(:'f_board'::JSONB -> 'partners') AS b(v) ON b.v ->> 'id' = f.v ->> 'id'),
  'the funnel and «Партнёры» agree on who waits and when');
SELECT pg_temp.f_assert((SELECT jsonb_object_agg(p ->> 'name', p -> 'waiting') FROM jsonb_array_elements(:'f_cards'::JSONB -> 'partners') AS p)
  = jsonb_build_object('Вымышленный университет «Орхидея»', TRUE, 'Вымышленные курсы «Ромашка»', FALSE,
    'Вымышленное агентство «Заря»', FALSE), 'who waits for an answer: ' || :'f_cards');

-- ---------------------------------------------------------------------------
-- 4. «Смотреть как»: читает с правами сотрудника, писать нельзя.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, format('SELECT platform.start_view_as_v1(%L)', pg_temp.f_id(300 + n))) ? 'error'),
  'the admin starts viewing actor ' || n) FROM unnest(ARRAY[2, 3]) AS n;
SELECT pg_temp.f_assert(pg_temp.f_may(1, 2) = 'true'::JSONB AND pg_temp.f_funnel(1, 2) = pg_temp.f_funnel(2),
  'viewing the Sales Manager shows what they see');
SELECT pg_temp.f_assert(pg_temp.f_do('note.add', jsonb_build_object('partnerId', pg_temp.f_partner('Орхидея'),
    'body', 'Запись из просмотра'), 1, 2) ->> 'error' = '25006', 'a view cannot write');
SELECT pg_temp.f_assert(pg_temp.f_may(1, 3) = 'false'::JSONB AND pg_temp.f_funnel(1, 3) ->> 'error' = '42501',
  'viewing a salesperson shows no partners');

-- ---------------------------------------------------------------------------
-- 5. Sales Manager отвечает: черновик, одобрение, обычная отправка из Inbox; эхо провайдера снимает «ждёт».
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_assert(pg_temp.f_do('draft.save', jsonb_build_object('partnerId', pg_temp.f_partner('Орхидея'),
    'channel', 'whatsapp', 'kind', 'reply', 'body', 'Здравствуйте, расскажем'), 2) ->> 'status' = 'saved', 'reply drafted');
SELECT pg_temp.f_assert(pg_temp.f_do('draft.approve', jsonb_build_object('messageId', (SELECT m.id
    FROM platform_private.b2b_messages m WHERE m.partner_id = pg_temp.f_partner('Орхидея') AND m.status = 'draft')), 2)
  ->> 'status' = 'approved', 'reply approved');
SELECT pg_temp.f_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, TRUE, %L)', pg_temp.f_org(), pg_temp.f_rq()))
  AS f_send_on \gset
CREATE TEMP TABLE f_chat AS SELECT pc.conversation_id AS conversation_id,
    (SELECT m.id FROM platform.communication_messages m WHERE m.conversation_id = pc.conversation_id
      AND m.direction = 'inbound' ORDER BY m.created_at DESC LIMIT 1) AS message_id
  FROM platform_private.b2b_partner_conversations pc WHERE pc.partner_id = pg_temp.f_partner('Орхидея');
SELECT pg_temp.f_as(2, format($q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL,
    'Здравствуйте, расскажем', 'staff_chat_reply', %L, %L)$q$, pg_temp.f_org(), c.conversation_id, c.message_id,
    encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.f_org()::TEXT,
      c.conversation_id::TEXT, c.message_id::TEXT, 'staff-authored', pg_temp.f_id(7777)::TEXT])::TEXT, 'UTF8')), 'hex'),
    pg_temp.f_id(7777))) AS f_send
  FROM f_chat c \gset
SELECT pg_temp.f_assert(NOT (:'f_send'::JSONB ? 'error') AND :'f_send'::JSONB ->> 'work_item_id' IS NOT NULL,
  'the Sales Manager is authorized to send in the partner chat: ' || :'f_send');
SELECT pg_temp.f_ingest('b2bf-echo', '996000052401', 'Здравствуйте, расскажем', TRUE);
SELECT pg_temp.f_assert(pg_temp.f_do('message.sent', jsonb_build_object('messageId', (SELECT m.id
    FROM platform_private.b2b_messages m WHERE m.partner_id = pg_temp.f_partner('Орхидея') AND m.status = 'approved'),
    'via', 'inbox'), 2) ->> 'status' = 'sent', 'the reply is marked as sent');
SELECT pg_temp.f_assert((SELECT NOT (p ->> 'waiting')::BOOLEAN FROM jsonb_array_elements(pg_temp.f_funnel(2) -> 'partners') AS p
  WHERE p ->> 'id' = pg_temp.f_partner('Орхидея')::TEXT), 'an answered partner no longer waits');

-- ---------------------------------------------------------------------------
-- 6. Агент «Партнёры (B2B)» — только у админа: ни поручения, ни настроек, ни запусков.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_as(2, format('SELECT platform.ai_agents_get_v1(%L, ''sales'')', pg_temp.f_org())) AS f_own_agent \gset
SELECT pg_temp.f_assert(:'f_own_agent'::JSONB ->> 'key' = 'sales',
  'fixture: the Sales Manager does use the sales agent: ' || :'f_own_agent');
SELECT pg_temp.f_assert(pg_temp.f_as(2, format(s, pg_temp.f_org())) ->> 'error' = '42501', 'agent closed: ' || s)
  FROM unnest(ARRAY['SELECT platform.ai_agents_run_authorize_v1(%L, ''b2b'', FALSE)',
    'SELECT platform.ai_agents_get_v1(%L, ''b2b'')',
    'SELECT platform.ai_agents_update_v1(%L, ''b2b'', 1, ''{"enabled":true}'', ''5b2f0000-0000-4000-8000-000000007001'')',
    'SELECT platform.ai_agents_runs_list_v1(%L, ''b2b'')']) AS s;

-- ---------------------------------------------------------------------------
-- 7. 120 партнёров не меняют отчёты продаж: ни одного лида, клиента или числа.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f_ingest('b2bf-client', '996000052499', 'Обычный клиент');
CREATE FUNCTION pg_temp.f_numbers() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object('leads', (SELECT count(*) FROM platform.leads), 'clients', (SELECT count(*) FROM platform.clients),
    'report', pg_temp.f_as(1, format('SELECT platform.department_reports_v1(%L, %L, %L, %L)', pg_temp.f_org(),
      current_date - 30, current_date + 1, current_date)))
$$;
SELECT pg_temp.f_numbers() AS f_before \gset
SELECT pg_temp.f_assert(:'f_before'::JSONB #>> '{report,error}' IS NULL AND (:'f_before'::JSONB ->> 'leads')::INTEGER >= 1,
  'fixture: a lead and a readable report: ' || :'f_before');
SELECT pg_temp.f_assert(pg_temp.f_do('partner.save', jsonb_build_object('name', 'Вымышленный партнёр ' || n, 'kind', 'school'))
  ->> 'status' = 'created', 'partner ' || n) FROM generate_series(1, 120) AS n;
SELECT pg_temp.f_assert(jsonb_array_length(pg_temp.f_funnel(2) -> 'partners') = 123, '123 partner cards');
SELECT pg_temp.f_assert(pg_temp.f_numbers() = :'f_before'::JSONB, 'leads, clients and the report are unchanged');

-- ---------------------------------------------------------------------------
-- 8. «Это партнёр» у Sales Manager: новый лид без ответственного вне охвата «отдел», но команда его закрывает.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.f_early(p_message TEXT, p_digits TEXT, p_name TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.f_ingest(p_message, p_digits, 'Пишем впервые');
  PERFORM pg_temp.f_assert(pg_temp.f_do('partner.save', jsonb_build_object('name', p_name, 'kind', 'school', 'contacts',
    jsonb_build_array(jsonb_build_object('channel', 'whatsapp', 'value', '+' || p_digits)))) ->> 'status' = 'created',
    'partner added after its first message: ' || p_name);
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
SELECT pg_temp.f_early('b2bf-early', '996000052403', 'Вымышленный колледж «Берег»');
SELECT pg_temp.f_assert((SELECT l.stage_key = 'new' AND l.current_owner_membership_id IS NULL AND l.lifecycle_state = 'open'
  FROM pg_temp.f_lead_of('996000052403') AS l), 'fixture: an untouched lead without an owner');
SELECT pg_temp.f_assert(pg_temp.f_as(2, format('SELECT platform.set_lead_closed_v1(%L, %L, %s, TRUE, ''other'', ''x'', %L)',
    pg_temp.f_org(), l.id, l.workflow_version, pg_temp.f_rq())) ->> 'error' = '42501',
  'fixture: the normal close refuses the Sales Manager on an unowned lead') FROM pg_temp.f_lead_of('996000052403') AS l;
SELECT pg_temp.f_do('chat.claim', jsonb_build_object('partnerId',
    (SELECT id FROM platform_private.b2b_partners WHERE name = 'Вымышленный колледж «Берег»'),
    'conversationId', pg_temp.f_chat_of('996000052403')), 2) AS f_claim \gset
SELECT pg_temp.f_assert(:'f_claim'::JSONB = '{"status":"linked","leadClosed":true,"leadKept":false}'::JSONB,
  'the Sales Manager closes the untouched lead: ' || :'f_claim');
SELECT pg_temp.f_assert((SELECT l.lifecycle_state = 'disqualified' AND l.stage_key = 'new'
    AND platform_private.lead_is_partner(pg_temp.f_org(), l.id)
    AND EXISTS (SELECT 1 FROM platform.audit_events AS a WHERE a.resource_id = l.id AND a.action = 'lead.lifecycle.change'
      AND a.actor_membership_id = pg_temp.f_id(302) AND a.after_state ->> 'reason' = 'other'
      AND a.after_state ->> 'lifecycle' = 'closed')
  FROM pg_temp.f_lead_of('996000052403') AS l), 'closed, journalled and counted as a partner lead');
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(n, 'SELECT platform.staff_sales_lead_pages_v1(25, 4)') ? 'error'),
  'the sales board still reads for actor ' || n) FROM unnest(ARRAY[1, 2]) AS n;
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, format(
    'SELECT platform.staff_requests_queue_v5(%L::UUID, ''all'', ''waiting'', 50, NULL, 0)', pg_temp.f_org())) ? 'error'),
  'the requests queue still reads');

-- Возврат в работу цел (этап и версия не тронуты: доска и очередь читают открытый лид), «Это партнёр» снова закрывает.
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, format('SELECT platform.set_lead_closed_v1(%L, %L, %s, FALSE, NULL, NULL, %L)',
    pg_temp.f_org(), l.id, l.workflow_version, pg_temp.f_rq())) ? 'error'), 'the admin returns the lead to work')
  FROM pg_temp.f_lead_of('996000052403') AS l;
SELECT pg_temp.f_assert((SELECT l.lifecycle_state = 'open' AND NOT platform_private.lead_is_partner(pg_temp.f_org(), l.id)
  FROM pg_temp.f_lead_of('996000052403') AS l), 'a returned lead counts as a lead again');
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, 'SELECT platform.staff_sales_lead_pages_v1(25, 4)') ? 'error')
  AND NOT (pg_temp.f_as(1, format('SELECT platform.staff_requests_queue_v5(%L::UUID, ''all'', ''waiting'', 50, NULL, 0)',
    pg_temp.f_org())) ? 'error'), 'the board and the queue read the returned lead');
SELECT pg_temp.f_do('chat.claim', jsonb_build_object('partnerId',
    (SELECT id FROM platform_private.b2b_partners WHERE name = 'Вымышленный колледж «Берег»'),
    'conversationId', pg_temp.f_chat_of('996000052403')), 2) AS f_again \gset
SELECT pg_temp.f_assert(:'f_again'::JSONB ->> 'leadClosed' = 'true' AND (SELECT l.lifecycle_state = 'disqualified'
    AND platform_private.lead_is_partner(pg_temp.f_org(), l.id) FROM pg_temp.f_lead_of('996000052403') AS l),
  'claimed again, closed again: ' || :'f_again');

-- Лид с ответственным: свой отдел руководитель продаж закрывает; чужой остаётся и называется прямо, админ закрывает.
SELECT pg_temp.f_early('b2bf-own', '996000052405', 'Вымышленная гимназия «Дуб»');
SELECT pg_temp.f_early('b2bf-else', '996000052406', 'Вымышленный фонд «Кедр»');
SELECT pg_temp.f_assert(NOT (pg_temp.f_as(1, format(
    'SELECT platform.mutate_sales_lead_workflow(%L, %s, %L, ''new'', %L, NULL, NULL, TRUE, NULL)',
    l.id, l.workflow_version, pg_temp.f_rq(), pg_temp.f_id(x.owner))) ? 'error'), 'fixture: an owner for ' || x.digits)
  FROM (VALUES ('996000052405', 303), ('996000052406', 301)) AS x(digits, owner)
  CROSS JOIN LATERAL pg_temp.f_lead_of(x.digits) AS l;
SELECT pg_temp.f_do('chat.claim', jsonb_build_object('partnerId',
    (SELECT id FROM platform_private.b2b_partners WHERE name = 'Вымышленная гимназия «Дуб»'),
    'conversationId', pg_temp.f_chat_of('996000052405')), 2) AS f_own \gset
SELECT pg_temp.f_assert(:'f_own'::JSONB = '{"status":"linked","leadClosed":true,"leadKept":false}'::JSONB,
  'a lead owned inside the department is closed: ' || :'f_own');
SELECT pg_temp.f_do('chat.claim', jsonb_build_object('partnerId',
    (SELECT id FROM platform_private.b2b_partners WHERE name = 'Вымышленный фонд «Кедр»'),
    'conversationId', pg_temp.f_chat_of('996000052406')), 2) AS f_else \gset
SELECT pg_temp.f_assert(:'f_else'::JSONB = '{"status":"linked","leadClosed":false,"leadKept":false,"leadNotClosed":true}'::JSONB
  AND (SELECT l.lifecycle_state = 'open' FROM pg_temp.f_lead_of('996000052406') AS l),
  'a colleague outside the department keeps their lead: ' || :'f_else');
SELECT pg_temp.f_do('chat.claim', jsonb_build_object('partnerId',
    (SELECT id FROM platform_private.b2b_partners WHERE name = 'Вымышленный фонд «Кедр»'),
    'conversationId', pg_temp.f_chat_of('996000052406')), 1) AS f_admin \gset
SELECT pg_temp.f_assert(:'f_admin'::JSONB ->> 'leadClosed' = 'true', 'the admin closes it: ' || :'f_admin');

-- Лид, на который заведено дело, команда не закрывает даже на первом этапе (как 308).
SELECT pg_temp.f_early('b2bf-case', '996000052407', 'Вымышленная платформа «Парус»');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.f_id(402), pg_temp.f_org(), 'student_case', pg_temp.f_id(507), 1);
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  target_country, target_degree, operational_stage, state, current_scope_id, current_scope_version, pipeline_stage,
  canonical_lead_id, canonical_client_id)
SELECT pg_temp.f_id(507), pg_temp.f_org(), pg_temp.f_id(302), 'synthetic:b2bf:case', 'B2BF Student', 'MY', 'Bachelor',
  'contract_confirmed', 'pending', pg_temp.f_id(402), 1, 'new', l.id, l.client_id
FROM pg_temp.f_lead_of('996000052407') AS l;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.f_assert(platform_private.b2b_close_new_lead(pg_temp.f_org(), l.id, pg_temp.f_id(201), pg_temp.f_id(301),
    pg_temp.f_id(101), pg_temp.f_rq()) IS NULL, 'a lead with a case is kept on purpose')
  FROM pg_temp.f_lead_of('996000052407') AS l;
SELECT pg_temp.f_assert((SELECT l.lifecycle_state = 'open' FROM pg_temp.f_lead_of('996000052407') AS l),
  'and stays open');

-- Закрыть не вышло (здесь — сбой записи): чат всё равно отнесён, а итог называет это прямо, а не «уже в работе».
CREATE FUNCTION pg_temp.f_refuse() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'b2bf_refused';
END
$$;
CREATE TRIGGER f_refuse BEFORE UPDATE ON platform.leads FOR EACH ROW
  WHEN (NEW.lifecycle_state = 'disqualified') EXECUTE FUNCTION pg_temp.f_refuse();
SELECT pg_temp.f_early('b2bf-stuck', '996000052404', 'Вымышленный лицей «Маяк»');
SELECT pg_temp.f_do('chat.claim', jsonb_build_object('partnerId',
    (SELECT id FROM platform_private.b2b_partners WHERE name = 'Вымышленный лицей «Маяк»'),
    'conversationId', pg_temp.f_chat_of('996000052404')), 2) AS f_stuck \gset
SELECT pg_temp.f_assert(:'f_stuck'::JSONB = '{"status":"linked","leadClosed":false,"leadKept":false,"leadNotClosed":true}'::JSONB
  AND (SELECT l.lifecycle_state = 'open' FROM pg_temp.f_lead_of('996000052404') AS l)
  AND EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations AS pc
    WHERE pc.conversation_id = pg_temp.f_chat_of('996000052404')),
  'a lead that could not be closed is said so, and the chat is still linked: ' || :'f_stuck');
DROP TRIGGER f_refuse ON platform.leads;

\echo B2B_FUNNEL_SUITE_PASSED
ROLLBACK;
