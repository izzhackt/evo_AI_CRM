\set ON_ERROR_STOP on
-- Boundary suite for the «Партнёры (B2B)» agent. Runs right after its migration, matched by name, in one transaction that
-- is rolled back; synthetic organization, members, partners and facts. Nothing is sent anywhere and no Claude is called.
-- A STABLE helper reads the statement-start snapshot, so every write and its check are separate statements.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo B2B_AGENT_SUITE_START

CREATE FUNCTION pg_temp.a_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5b2a0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a_org() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a_id(1) $$;
CREATE FUNCTION pg_temp.a_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'B2B agent: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE TEMP TABLE a_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.a_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a_call('authenticated', (SELECT claims FROM a_claims WHERE actor = p_actor), p_sql)
$$;
CREATE TEMP SEQUENCE a_req START 8000;
CREATE FUNCTION pg_temp.a_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.a_id(nextval('a_req')::INTEGER) $$;
GRANT EXECUTE ON FUNCTION pg_temp.a_id(INTEGER), pg_temp.a_org() TO authenticated, service_role, anon;
-- One agent tool call, exactly as the MCP server makes it.
CREATE FUNCTION pg_temp.a_tool(p_tool TEXT, p_args JSONB DEFAULT '{}'::JSONB, p_key TEXT DEFAULT 'b2b') RETURNS JSONB
LANGUAGE SQL AS $$
  SELECT pg_temp.a_svc(format('SELECT platform.ai_agent_tool_%s_v1(%L, %L, %L::jsonb)', p_tool, pg_temp.a_org(), p_key, p_args))
$$;
-- A settings change by the admin, with the current version.
CREATE FUNCTION pg_temp.a_set(p_patch JSONB, p_version BIGINT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a_as(1, format('SELECT platform.ai_agents_update_v1(%L, ''b2b'', %s, %L::jsonb, %L)', pg_temp.a_org(),
    p_version, p_patch, pg_temp.a_rq()))
$$;
CREATE FUNCTION pg_temp.a_version() RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT config_version FROM platform_private.ai_agents WHERE organization_id = pg_temp.a_org() AND key = 'b2b'
$$;
CREATE FUNCTION pg_temp.a_partner(p_name TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT p.id FROM platform_private.b2b_partners p WHERE p.organization_id = pg_temp.a_org() AND p.name = p_name
$$;
CREATE FUNCTION pg_temp.a_authorize() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a_as(1, format('SELECT platform.ai_agents_run_authorize_v1(%L, ''b2b'', FALSE)', pg_temp.a_org()))
$$;
CREATE FUNCTION pg_temp.a_reserve(p_trigger TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a_svc(format(
    'SELECT platform.ai_agent_runtime_run_reserve_v1(%L, ''b2b'', %L, NULL, %L, NULL, ''Проверка'', NULL, NULL)',
    pg_temp.a_org(), p_trigger, pg_temp.a_id(301)))
$$;
CREATE FUNCTION pg_temp.a_run(p_status TEXT, p_cost INTEGER, p_trigger TEXT DEFAULT 'command') RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.ai_agent_runs (organization_id, agent_key, trigger_kind, status, cost_cents)
  VALUES (pg_temp.a_org(), 'b2b', p_trigger, p_status, p_cost)
$$;

-- ---------------------------------------------------------------------------
-- Fixture: actor 1 - system admin, actor 3 - sales.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a_actors VALUES (1, 'admin', TRUE), (3, 'sales', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a_id(1), 'B2B agent fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a_id(100 + n), 'b2ba-' || n || '@example.invalid', '{}'::JSONB FROM a_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a_id(200 + n), pg_temp.a_id(100 + n), 'B2B Agent Actor ' || n, 'active', 1 FROM a_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a_id(300 + a.n), pg_temp.a_id(1), pg_temp.a_id(200 + a.n), 'active', a.coarse,
    (SELECT b.id FROM platform.role_bundle_versions b WHERE b.role = a.coarse AND b.status = 'published' ORDER BY b.version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a_id(300 + n) FROM a_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a_id(401), pg_temp.a_id(1), 'organization', pg_temp.a_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a_id(1), pg_temp.a_id(300 + n), pg_temp.a_id(401), 1, 1, TRUE, 'system', 'B2B synthetic scope',
    pg_temp.a_id(600 + n) FROM a_actors;
INSERT INTO a_claims SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a_id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.a_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM a_actors;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a_org());

-- ---------------------------------------------------------------------------
-- 1. Восьмой агент: выключен, без «Авто» и событий, виден только администратору.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a_assert(count(*) = 8, 'eight agents are seeded') FROM platform_private.ai_agents
WHERE organization_id = pg_temp.a_org();
SELECT pg_temp.a_assert(NOT enabled AND NOT auto_send AND NOT trigger_website_lead AND NOT trigger_whatsapp_inbound
    AND schedule_cron IS NULL AND run_budget_usd = 1.50 AND direction IS NULL AND title = 'Партнёры (B2B)'
    AND role_line = 'Ищет школы, курсы и агентства, готовит предложения и черновики ответов; отправляет человек',
  'b2b is seeded switched off with a small budget') FROM platform_private.ai_agents
WHERE organization_id = pg_temp.a_org() AND key = 'b2b';
SELECT pg_temp.a_assert('b2b' = ANY (platform_private.ai_agent_role_keys(pg_temp.a_org(), pg_temp.a_id(301), TRUE)),
  'the admin role includes b2b');
SELECT pg_temp.a_assert(NOT ('b2b' = ANY (platform_private.ai_agent_role_keys(pg_temp.a_org(), pg_temp.a_id(303), FALSE))),
  'other roles never include b2b');
SELECT pg_temp.a_assert(pg_temp.a_as(3, format('SELECT platform.ai_agents_run_authorize_v1(%L, ''b2b'', FALSE)',
    pg_temp.a_org())) ->> 'error' = '42501', 'a salesperson cannot command b2b');

-- ---------------------------------------------------------------------------
-- 2. Что агенту открыто: партнёрские инструменты только ему, лиды и отправка ему закрыты.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a_assert(pg_temp.a_tool('list_partners') ->> 'error' = '55000', 'a switched-off agent cannot use its tools');
SELECT pg_temp.a_assert(pg_temp.a_tool('get_my_settings') ->> 'agent_key' = 'b2b', 'settings are readable when off');
SELECT pg_temp.a_assert(pg_temp.a_tool('list_partners', '{}', 'director') ->> 'error' = '42501',
  'another agent cannot use partner tools');
SELECT pg_temp.a_assert(pg_temp.a_tool('add_partner', jsonb_build_object('name', 'X', 'kind', 'school',
    'source_url', 'https://example.invalid'), 'sales') ->> 'error' = '42501', 'the sales agent cannot add partners');
SELECT pg_temp.a_assert(pg_temp.a_tool('list_leads') ->> 'error' = '42501', 'b2b cannot read leads');
SELECT pg_temp.a_assert(pg_temp.a_tool('send_message') ->> 'error' = '42501', 'b2b cannot send');

-- Настройки: «Авто», события, частое расписание и бюджет выше суточного лимита не включаются.
SELECT pg_temp.a_assert(pg_temp.a_set('{"enabled":true,"autoSend":true}', pg_temp.a_version()) ->> 'error' = '22023',
  'auto send stays off');
SELECT pg_temp.a_assert(pg_temp.a_set('{"triggerWhatsappInbound":true}', pg_temp.a_version()) ->> 'error' = '22023',
  'event triggers stay off');
SELECT pg_temp.a_assert(pg_temp.a_set('{"runBudgetUsd":5}', pg_temp.a_version()) ->> 'error' = '22023',
  'a run budget above the daily limit is refused');
SELECT pg_temp.a_assert(pg_temp.a_set('{"scheduleCron":"*/10 * * * *"}', pg_temp.a_version()) ->> 'error' = '22023',
  'a schedule more often than daily is refused');
SELECT pg_temp.a_assert(pg_temp.a_set('{"enabled":true}', pg_temp.a_version()) ->> 'key' = 'b2b', 'the admin switches it on');

-- ---------------------------------------------------------------------------
-- 3. Инструменты партнёров: источник обязателен, двойник не добавляется, контакты замаскированы.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a_assert(pg_temp.a_tool('add_partner', jsonb_build_object('name', 'Школа «Вымышленная»', 'kind', 'school',
    'city', 'Бишкек', 'source_url', 'example.invalid/school')) ->> 'error' = '22023', 'a source must be a web page');
SELECT pg_temp.a_assert(pg_temp.a_tool('add_partner', jsonb_build_object('name', 'Школа «Вымышленная»', 'kind', 'school',
    'city', 'Бишкек', 'website', 'school-514.example.invalid', 'source_url', 'https://school-514.example.invalid/about',
    'contacts', jsonb_build_array(jsonb_build_object('channel', 'email', 'value', 'info@school-514.example.invalid'),
      jsonb_build_object('channel', 'phone', 'value', '+996000051401')))) ->> 'status' = 'created', 'the partner is added');
SELECT pg_temp.a_assert(pg_temp.a_tool('add_partner', jsonb_build_object('name', 'школа  вымышленная', 'kind', 'school',
    'city', 'Бишкек', 'source_url', 'https://other.example.invalid')) ->> 'status' = 'duplicate', 'no second copy by name');
SELECT pg_temp.a_assert(source = 'agent_search' AND source_url = 'https://school-514.example.invalid/about',
  'the source page is kept') FROM platform_private.b2b_partners WHERE id = pg_temp.a_partner('Школа «Вымышленная»');
CREATE TEMP TABLE a_ids AS SELECT pg_temp.a_partner('Школа «Вымышленная»') AS school;
SELECT pg_temp.a_assert(v.card ->> 'error' IS NULL AND position('info@school-514' IN v.card::TEXT) = 0
    AND position('000051401' IN v.card::TEXT) = 0 AND position('i***@school-514.example.invalid' IN v.card::TEXT) > 0,
  'contacts are masked for the agent')
FROM (SELECT pg_temp.a_tool('get_partner', jsonb_build_object('partner_id', school)) AS card FROM a_ids) AS v;
SELECT pg_temp.a_assert(v.r ->> 'status' = 'saved', 'contact added: ' || v.r::TEXT)
FROM (SELECT pg_temp.a_tool('add_partner_contact', jsonb_build_object('partner_id', school, 'channel', 'instagram',
  'value', '@school514', 'source_url', 'https://school-514.example.invalid')) AS r FROM a_ids) AS v;
SELECT pg_temp.a_assert((SELECT bool_and(c.added_by_agent) FROM platform_private.b2b_partner_contacts c WHERE c.partner_id = school),
  'contacts the agent found wait for a person') FROM a_ids;

-- Черновик: письмо можно, в WhatsApp первым нельзя, черновик сотрудника агент не трогает.
SELECT pg_temp.a_assert(v.r ->> 'status' = 'draft_created' AND v.r -> 'refusal' = 'null'::JSONB, 'an e-mail offer is drafted')
FROM (SELECT pg_temp.a_tool('draft_partner_message', jsonb_build_object('partner_id', school, 'channel', 'email',
  'kind', 'offer', 'subject', 'Предложение о сотрудничестве', 'body', 'Здравствуйте! Выдуманное письмо.')) AS r FROM a_ids) AS v;
SELECT pg_temp.a_assert(pg_temp.a_tool('draft_partner_message', jsonb_build_object('partner_id', school, 'channel', 'whatsapp',
    'kind', 'offer', 'body', 'Здравствуйте!')) ->> 'refusal' = 'chat_not_started', 'no cold WhatsApp') FROM a_ids;
SELECT pg_temp.a_assert(pg_temp.a_as(1, format('SELECT platform.b2b_command_v1(%L, ''draft.save'', %L::jsonb, %L)',
    pg_temp.a_org(), jsonb_build_object('partnerId', school, 'channel', 'email', 'kind', 'offer', 'body', 'Пишу сам'),
    pg_temp.a_rq())) ->> 'status' = 'saved', 'the admin writes their own draft') FROM a_ids;
SELECT pg_temp.a_assert(pg_temp.a_tool('draft_partner_message', jsonb_build_object('partner_id', school, 'channel', 'email',
    'kind', 'offer', 'body', 'Поверх')) ->> 'reason' = 'staff_draft_exists', 'a staff draft is not overwritten') FROM a_ids;

-- Заметка, сортировка и граница этапов.
SELECT pg_temp.a_assert(pg_temp.a_tool('add_partner_note', jsonb_build_object('partner_id', school,
    'body', 'Подходит: старшие классы')) ->> 'status' = 'saved', 'note added') FROM a_ids;
SELECT pg_temp.a_assert(position('Подходит: старшие классы' IN
    pg_temp.a_tool('get_partner', jsonb_build_object('partner_id', school))::TEXT) > 0, 'the note is in the card') FROM a_ids;
SELECT pg_temp.a_assert(pg_temp.a_tool('update_partner', jsonb_build_object('partner_id', school, 'stage', 'qualified',
    'priority', 'high')) ->> 'status' = 'saved', 'sorting is allowed before contact') FROM a_ids;
UPDATE platform_private.b2b_partners SET stage = 'talks' WHERE id = (SELECT school FROM a_ids);
SELECT pg_temp.a_assert(pg_temp.a_tool('update_partner', jsonb_build_object('partner_id', school, 'stage', 'declined'))
    ->> 'reason' = 'stage_owned_by_staff', 'later stages belong to staff') FROM a_ids;

-- «Не пишите»: стоп, черновики отменены, новый не создаётся.
SELECT pg_temp.a_assert(pg_temp.a_tool('stop_partner', jsonb_build_object('partner_id', school, 'reason', 'Просят не писать'))
    ->> 'status' = 'stopped', 'the agent can stop') FROM a_ids;
SELECT pg_temp.a_assert(do_not_contact AND do_not_contact_reason = 'asked', 'stopped on the card')
FROM platform_private.b2b_partners WHERE id = (SELECT school FROM a_ids);
SELECT pg_temp.a_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages
    WHERE partner_id = (SELECT school FROM a_ids) AND status IN ('draft', 'approved')), 'pending drafts are discarded');
SELECT pg_temp.a_assert(pg_temp.a_tool('draft_partner_message', jsonb_build_object('partner_id', school, 'channel', 'email',
    'kind', 'reply', 'body', 'Ещё раз')) ->> 'reason' = 'do_not_contact', 'no draft after stop') FROM a_ids;

-- Суточный лимит новых контактов действует и на черновики агента.
INSERT INTO platform_private.b2b_settings (organization_id, daily_new_contact_limit) VALUES (pg_temp.a_org(), 0);
SELECT pg_temp.a_assert(pg_temp.a_tool('add_partner', jsonb_build_object('name', 'Курсы «Выдуманные»', 'kind', 'language_school',
    'source_url', 'https://courses-514.example.invalid', 'contacts', jsonb_build_array(jsonb_build_object('channel', 'email',
    'value', 'hello@courses-514.example.invalid')))) ->> 'status' = 'created', 'second partner');
SELECT pg_temp.a_assert(pg_temp.a_tool('draft_partner_message', jsonb_build_object('partner_id',
    pg_temp.a_partner('Курсы «Выдуманные»'), 'channel', 'email', 'kind', 'offer', 'body', 'Письмо'))
    ->> 'refusal' = 'daily_limit', 'the daily limit of new contacts is reported');
SELECT pg_temp.a_assert(pg_temp.a_tool('list_partners', '{"only":"pending_draft"}') ->> 'total' = '1', 'one draft waits');

-- Журнал на карточке и журнал инструментов без адресов.
SELECT pg_temp.a_assert(position('b2b.agent.partner.add' IN v.card::TEXT) > 0 AND position('b2b.agent.stop.set' IN v.card::TEXT) > 0,
  'agent actions are in the partner journal')
FROM (SELECT pg_temp.a_as(1, format('SELECT platform.b2b_partner_v1(%L, %L)', pg_temp.a_org(), school)) AS card FROM a_ids) AS v;
SELECT pg_temp.a_assert(position('a@b.example' IN platform_private.ai_agent_args_summary(
    '{"value":"a@b.example","person_name":"Выдуманная Айгуль","name":"Школа"}')) = 0
  AND position('Айгуль' IN platform_private.ai_agent_args_summary(
    '{"value":"a@b.example","person_name":"Выдуманная Айгуль","name":"Школа"}')) = 0, 'contacts stay out of the tool log');

-- ---------------------------------------------------------------------------
-- 4. Что агент читает из базы знаний и кому пишет уведомления.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, verified_at, status)
VALUES (pg_temp.a_org(), 'b2b.test.client', 'Клиентский выдуманный факт', 'client', 'owner', DATE '2026-12-31', 'active'),
  (pg_temp.a_org(), 'b2b.test.internal', 'Внутренний выдуманный факт', 'internal', 'owner', DATE '2026-12-31', 'active');
SELECT pg_temp.a_assert(position('Клиентский' IN v.r::TEXT) > 0 AND position('Внутренний' IN v.r::TEXT) = 0,
  'only client facts, even when internal is asked for')
FROM (SELECT pg_temp.a_tool('get_company_facts', '{"audience":"internal"}') AS r) AS v;
SELECT pg_temp.a_assert(pg_temp.a_tool('search_knowledge', '{"query":"партнёры школы"}') ? 'results', 'knowledge search runs');
SELECT pg_temp.a_assert(pg_temp.a_tool('notify_staff', jsonb_build_object('role', 'Продаж', 'title', 'Черновики готовы',
    'body', 'Два черновика ждут')) ->> 'error' IS NULL, 'a notification is accepted');
SELECT pg_temp.a_assert(count(*) = 1 AND bool_and(recipient_membership_id = pg_temp.a_id(301)),
  'only the responsible admin is notified')
FROM platform.staff_notifications WHERE organization_id = pg_temp.a_org() AND kind = 'ai_notice';

-- ---------------------------------------------------------------------------
-- 5. Суточный лимит расходов: $3 в сутки, $1.50 на запуск.
-- ---------------------------------------------------------------------------
UPDATE platform_private.ai_agents SET sync_status = 'ok', claude_agent_id = 'agent_b2bfictional01',
  claude_agent_version = 1, claude_environment_id = 'env_b2b_fictional', claude_vault_id = 'vlt_b2b_fictional'
WHERE organization_id = pg_temp.a_org() AND key = 'b2b';
SELECT pg_temp.a_assert((pg_temp.a_authorize() ->> 'runBudgetUsd')::NUMERIC = 1.50, 'full run budget');
SELECT pg_temp.a_run('completed', 200);
SELECT pg_temp.a_assert((pg_temp.a_authorize() ->> 'runBudgetUsd')::NUMERIC = 1.00, 'only what is left today');
SELECT pg_temp.a_run('running', 0);
SELECT pg_temp.a_assert(pg_temp.a_authorize() ->> 'message' = 'daily_limit', 'an open run is counted at its full budget');
SELECT pg_temp.a_assert(pg_temp.a_reserve('command') ->> 'reason' = 'daily_limit', 'a command is not reserved over the limit');
SELECT pg_temp.a_assert((pg_temp.a_reserve('schedule') ->> 'reserved')::BOOLEAN,
  'a schedule run Claude already made is recorded');
DELETE FROM platform_private.ai_agent_runs WHERE organization_id = pg_temp.a_org() AND agent_key = 'b2b';

-- Два поручения разом: бюджет второго — из остатка под замком, а не из того, что видела проверка права.
SELECT pg_temp.a_run('completed', 100);
SELECT pg_temp.a_assert((pg_temp.a_reserve('command') ->> 'budgetUsd')::NUMERIC = 1.50, 'the first order takes a full budget');
SELECT pg_temp.a_assert((pg_temp.a_reserve('command') ->> 'budgetUsd')::NUMERIC = 0.50, 'the second only what is left');
SELECT pg_temp.a_assert(pg_temp.a_reserve('command') ->> 'reason' = 'daily_limit', 'the third is refused');
DELETE FROM platform_private.ai_agent_runs WHERE organization_id = pg_temp.a_org() AND agent_key = 'b2b';

-- Тайм-аут при создании сессии: Claude мог её открыть, бюджет держится; обычный отказ не держит.
INSERT INTO platform_private.ai_agent_runs (organization_id, agent_key, trigger_kind, status, error_code, cost_cents)
VALUES (pg_temp.a_org(), 'b2b', 'command', 'failed', 'create_unconfirmed', 0),
  (pg_temp.a_org(), 'b2b', 'command', 'failed', 'anthropic_error', 0);
SELECT pg_temp.a_assert(platform_private.b2b_agent_budget_left_cents(pg_temp.a_org()) = 150, 'an unconfirmed session is held');
DELETE FROM platform_private.ai_agent_runs WHERE organization_id = pg_temp.a_org() AND agent_key = 'b2b';

-- Продолжить разговор: только сегодняшний и только пока остаток покрывает весь бюджет его сессии.
CREATE FUNCTION pg_temp.a_follow(p_run UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a_svc(format('SELECT platform.ai_agent_runtime_b2b_follow_up_v1(%L, %L)', pg_temp.a_org(), p_run))
$$;
INSERT INTO platform_private.ai_agent_runs (id, organization_id, agent_key, trigger_kind, status, cost_cents, started_at)
VALUES (pg_temp.a_id(900), pg_temp.a_org(), 'b2b', 'command', 'completed', 10, clock_timestamp()),
  (pg_temp.a_id(901), pg_temp.a_org(), 'b2b', 'command', 'completed', 10, clock_timestamp() - INTERVAL '2 days');
SELECT pg_temp.a_assert(pg_temp.a_as(1, format('SELECT platform.ai_agent_runtime_b2b_follow_up_v1(%L, %L)',
  pg_temp.a_org(), pg_temp.a_id(900))) ->> 'error' = '42501', 'only the server holds a follow-up');
SELECT pg_temp.a_assert(pg_temp.a_follow(pg_temp.a_id(901)) ->> 'reason' = 'daily_limit', 'an older talk is not resumed');
SELECT pg_temp.a_assert(pg_temp.a_follow(pg_temp.a_id(900)) = '{"reserved":true,"previousStatus":"completed"}'::JSONB,
  'today''s talk resumes');
SELECT pg_temp.a_assert((SELECT status = 'running' FROM platform_private.ai_agent_runs WHERE id = pg_temp.a_id(900))
  AND platform_private.b2b_agent_budget_left_cents(pg_temp.a_org()) = 150, 'and counts at the full budget at once');
INSERT INTO platform_private.ai_agent_runs (id, organization_id, agent_key, trigger_kind, status, cost_cents)
VALUES (pg_temp.a_id(902), pg_temp.a_org(), 'b2b', 'command', 'completed', 10),
  (pg_temp.a_id(903), pg_temp.a_org(), 'b2b', 'command', 'completed', 20);
SELECT pg_temp.a_assert(pg_temp.a_follow(pg_temp.a_id(902)) ->> 'reason' = 'daily_limit', 'no follow-up beyond what is left today');
SELECT pg_temp.a_assert((SELECT status = 'completed' FROM platform_private.ai_agent_runs WHERE id = pg_temp.a_id(902)),
  'the refused talk stays finished');
DELETE FROM platform_private.ai_agent_runs WHERE organization_id = pg_temp.a_org() AND agent_key = 'b2b';

-- Расписание держит место под сегодняшний запуск, пока он не записан.
SELECT pg_temp.a_assert(pg_temp.a_set('{"scheduleCron":"0 9 * * *"}', pg_temp.a_version()) ->> 'key' = 'b2b', 'daily schedule');
SELECT pg_temp.a_assert(platform_private.b2b_agent_budget_left_cents(pg_temp.a_org()) = 150, 'the schedule keeps its share');
SELECT pg_temp.a_run('completed', 10, 'schedule');
SELECT pg_temp.a_assert(platform_private.b2b_agent_budget_left_cents(pg_temp.a_org()) = 290, 'after it, the rest is free');
SELECT pg_temp.a_assert(pg_temp.a_set('{"enabled":false}', pg_temp.a_version()) ->> 'key' = 'b2b', 'it can always be switched off');

-- ---------------------------------------------------------------------------
-- 6. Своя среда Claude: агенты с клиентскими данными не делят её с агентом, у которого есть интернет.
-- ---------------------------------------------------------------------------
UPDATE platform_private.ai_agents SET claude_environment_id = NULL WHERE organization_id = pg_temp.a_org();
UPDATE platform_private.ai_agents SET claude_environment_id = 'env_shared', synced_at = clock_timestamp() - INTERVAL '1 hour'
WHERE organization_id = pg_temp.a_org() AND key = 'director';
SELECT pg_temp.a_assert(v.r ->> 'status' = 'claimed', 'b2b does not take the shared environment')
FROM (SELECT pg_temp.a_svc(format('SELECT platform.ai_agent_runtime_environment_claim_v1(%L, ''b2b'')', pg_temp.a_org())) AS r) AS v;
UPDATE platform_private.ai_agents SET claude_environment_id = 'env_b2b', synced_at = clock_timestamp()
WHERE organization_id = pg_temp.a_org() AND key = 'b2b';
SELECT pg_temp.a_assert(pg_temp.a_svc(format('SELECT platform.ai_agent_runtime_environment_claim_v1(%L, ''sales'')',
    pg_temp.a_org())) ->> 'environmentId' = 'env_shared', 'other agents keep the shared environment');
SELECT pg_temp.a_assert(pg_temp.a_svc(format('SELECT platform.ai_agent_runtime_environment_claim_v1(%L, ''b2b'')',
    pg_temp.a_org())) ->> 'environmentId' = 'env_b2b', 'b2b keeps its own');

\echo B2B_AGENT_SUITE_PASSED
ROLLBACK;
