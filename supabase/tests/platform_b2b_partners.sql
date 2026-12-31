\set ON_ERROR_STOP on
-- Boundary suite for «B2B-партнёры». Runs right after its migration, matched by name, in one transaction that is rolled
-- back; synthetic organization, members, organizations, numbers and texts. Nothing is sent anywhere: the provider is never
-- called, chats arrive through the webhook functions exactly as from Wazzup.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo B2B_PARTNERS_SUITE_START

CREATE FUNCTION pg_temp.b_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5b2b0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.b_org() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.b_id(1) $$;
CREATE FUNCTION pg_temp.b_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'B2B: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.b_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.b_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE TEMP TABLE b_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.b_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_call('authenticated', (SELECT claims FROM b_claims WHERE actor = p_actor), p_sql)
$$;
CREATE TEMP SEQUENCE b_req START 8000;
CREATE FUNCTION pg_temp.b_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.b_id(nextval('b_req')::INTEGER) $$;
GRANT EXECUTE ON FUNCTION pg_temp.b_id(INTEGER), pg_temp.b_org() TO authenticated, service_role, anon;
-- A command as the admin (actor 1) by default.
CREATE FUNCTION pg_temp.b_do(p_operation TEXT, p_payload JSONB, p_actor INTEGER DEFAULT 1, p_request UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_as(p_actor, format('SELECT platform.b2b_command_v1(%L, %L, %L::jsonb, %L)', pg_temp.b_org(), p_operation,
    p_payload, COALESCE(p_request, pg_temp.b_rq())))
$$;
CREATE FUNCTION pg_temp.b_board(p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_as(p_actor, format('SELECT platform.b2b_board_v1(%L)', pg_temp.b_org()))
$$;
CREATE FUNCTION pg_temp.b_card(p_partner UUID, p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_as(p_actor, format('SELECT platform.b2b_partner_v1(%L, %L)', pg_temp.b_org(), p_partner))
$$;
CREATE FUNCTION pg_temp.b_partner(p_name TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT p.id FROM platform_private.b2b_partners p WHERE p.organization_id = pg_temp.b_org() AND p.name = p_name
$$;
CREATE FUNCTION pg_temp.b_row(p_name TEXT) RETURNS platform_private.b2b_partners LANGUAGE SQL STABLE AS $$
  SELECT p.* FROM platform_private.b2b_partners p WHERE p.organization_id = pg_temp.b_org() AND p.name = p_name
$$;

-- ---------------------------------------------------------------------------
-- Fixture: actor 1 - system admin, actor 3 - sales.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE b_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO b_actors VALUES (1, 'admin', TRUE), (3, 'sales', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.b_id(1), 'B2B Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.b_id(100 + n), 'b2b-' || n || '@example.invalid', '{}'::JSONB FROM b_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.b_id(200 + n), pg_temp.b_id(100 + n), 'B2B Actor ' || n, 'active', 1 FROM b_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.b_id(300 + a.n), pg_temp.b_id(1), pg_temp.b_id(200 + a.n), 'active', a.coarse,
    (SELECT b.id FROM platform.role_bundle_versions b WHERE b.role = a.coarse AND b.status = 'published' ORDER BY b.version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM b_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.b_id(300 + n) FROM b_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.b_id(401), pg_temp.b_id(1), 'organization', pg_temp.b_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.b_id(1), pg_temp.b_id(300 + n), pg_temp.b_id(401), 1, 1, TRUE, 'system', 'B2B synthetic scope',
    pg_temp.b_id(600 + n) FROM b_actors;
INSERT INTO b_claims SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.b_id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.b_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM b_actors;

CREATE FUNCTION pg_temp.b_wa() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.b_id(9001) $$;
CREATE FUNCTION pg_temp.b_ig() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.b_id(9002) $$;
SELECT pg_temp.b_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0081'', %L, %L)',
  pg_temp.b_org(), pg_temp.b_wa(), repeat('c', 64), pg_temp.b_rq())) AS b_bind \gset
SELECT pg_temp.b_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.b_org(), pg_temp.b_wa(), clock_timestamp())) AS b_obs \gset
SELECT pg_temp.b_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.b_org(), pg_temp.b_rq())) AS b_cfg \gset
SELECT pg_temp.b_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.b_org(), pg_temp.b_ig(), pg_temp.b_rq())) AS b_ig_bind \gset
SELECT pg_temp.b_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.b_org(), pg_temp.b_ig(), clock_timestamp())) AS b_ig_obs \gset

CREATE FUNCTION pg_temp.b_digits(n INTEGER) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT '9960000513' || lpad(n::TEXT, 2, '0') $$;
CREATE FUNCTION pg_temp.b_msg(p_id TEXT, p_chat TEXT, p_text TEXT DEFAULT 'Здравствуйте',
  p_channel UUID DEFAULT pg_temp.b_wa(), p_type TEXT DEFAULT 'whatsapp') RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('messageId', p_id, 'channelId', p_channel::TEXT, 'chatType', p_type,
    'chatId', p_chat, 'dateTime', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'type', 'text',
    'isEcho', FALSE, 'text', p_text, 'status', 'inbound',
    'contact', CASE WHEN p_type = 'instagram' THEN jsonb_build_object('name', 'B2B Instagram') END))
$$;
CREATE FUNCTION pg_temp.b_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID; v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message));
BEGIN
  r := pg_temp.b_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.b_org(), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'B2B ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.b_org() AND e.provider = 'wazzup' AND e.payload_id = p_message ->> 'messageId';
  r := pg_temp.b_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.b_org(), v_event,
    pg_temp.b_id(301), gen_random_uuid()));
  IF r ->> 'outcome' IS DISTINCT FROM 'projected' THEN RAISE EXCEPTION 'B2B project: %', r; END IF;
  RETURN r;
END
$$;
CREATE FUNCTION pg_temp.b_conversation(p_chat TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.b_org() AND b.chat_digits = p_chat
$$;
CREATE FUNCTION pg_temp.b_lead_of(p_chat TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT c.canonical_lead_id FROM platform.communication_conversations c WHERE c.id = pg_temp.b_conversation(p_chat)
$$;

-- ---------------------------------------------------------------------------
-- 1. Стоп-слова и ключи сверки.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b_assert(bool_and(platform_private.b2b_is_stop_message(t)), 'stop phrases must be recognized: ' || string_agg(t, ' | ')
    FILTER (WHERE NOT platform_private.b2b_is_stop_message(t)))
FROM unnest(ARRAY['Please do not contact.', 'Don''t email!', 'Please stop.', 'Stop. Not interested.', 'STOP', 'стоп',
  'Please do not email us again', 'Don’t call', 'Stop sending these emails', 'unsubscribe',
  'Remove us from your list', 'Take me off your list please', 'No more emails, thank you', 'Please remove my number',
  'Не пишите мне', 'не писать', 'Пожалуйста, не беспокойте.', 'Не беспокоить', 'Мне писать не надо',
  'Звонить нам не нужно', 'Нам не надо писать', 'Больше не присылайте', 'Прошу не отправлять нам письма',
  'Уберите нас из рассылки', 'Удалите меня из вашей базы', 'Не присылайте рекламу', 'Не присылайте нам такие письма',
  'Не шлите спам', 'Не присылайте мне больше ничего.', 'Не отправляйте сюда.', 'Отпишите меня', 'Хочу отписаться',
  'Прошу меня отписать', 'отпишитесь от рассылки нас нельзя, отпишите нас', 'Прекратите рассылку',
  'Прекратите нам писать', 'Хватит нам писать', 'Просьба не беспокоить', 'Удалите наш номер', 'Жазбаңыз',
  'Жазбаңыздар, сураныч', 'Мага чалбаңыз', 'номеримди өчүрүңүз', 'Пожалуйста, не пишите нам', 'НЕ ПИШИТЕ!',
  'не пиши мне', 'Больше не присылайте ничего', 'Не беспокойте', 'Прекратите писать', 'удалите мой номер',
  'Мазалабаңыз', 'Stop', 'стоп.', 'please stop messaging us', 'Do not email me again', 'don''t contact us',
  'Не отправляйте нам это', 'Прошу не беспокоить', 'не беспокой нас', 'Больше не беспокойте, пожалуйста',
  'Не присылайте больше.', 'Не звоните нам', 'Не звоните больше', 'Не спамьте', 'Удалите этот номер',
  'Жазбай коюңуз', 'Чалбагыла', 'Do not send any emails', 'Не нужно присылать, спасибо', 'Нам не нужно присылать',
  'Перестаньте спамить']) AS t;
SELECT pg_temp.b_assert(bool_and(NOT platform_private.b2b_is_stop_message(t)), 'ordinary messages must pass: ' || string_agg(t, ' | ')
    FILTER (WHERE platform_private.b2b_is_stop_message(t)))
FROM unnest(ARRAY['Куда мне писать?', 'Вы можете мне писать в любое время', 'Мне пишите на эту почту',
  'Отпишите, пожалуйста, когда сможете', 'Напишите мне, пожалуйста', 'Не беспокойтесь, всё в порядке',
  'Не отправляйте оригиналы, хватит сканов', 'Мы не пишем договоры на бумаге',
  'Мы не против, присылайте предложение', 'We are near the bus stop.', 'Don''t hesitate to call us',
  'Don''t forget to send the file', 'Подскажите стоимость', 'Добрый день! Интересно, расскажите подробнее',
  'Не присылайте пока, я сам напишу позже на этой неделе', 'Если не успеем сегодня, напишу завтра',
  'Не смогу позвонить, напишу', 'Саламатсызбы, толугураак жазыңыз', 'Напишите, пожалуйста, подробнее',
  'Пишите на почту', 'Мы не писали вам раньше', 'Пришлите предложение', 'Можно позвонить в пятницу?',
  'Stop by our office tomorrow', 'Отправьте прайс', 'Здравствуйте, интересно', 'Не беспокойтесь, всё получили',
  'Не беспокойся, всё в порядке', 'Оригиналы не нужно присылать, хватит сканов',
  'Не пишите на почту, пишите в WhatsApp', 'Жазбай эле чалып коюңуз', 'Don''t email, WhatsApp is better',
  'Не звоните нам, напишите в WhatsApp', 'Не присылайте больше одного файла', 'Не нужно присылать оригиналы',
  'Не звоните до 15:00, мы на уроках', 'Не отправляйте сюда, пишите на почту директору']) AS t;
SELECT pg_temp.b_assert(platform_private.b2b_name_key('Школа «Пример» №1') = platform_private.b2b_name_key('школа пример 1'),
  'name key ignores quotes, case and punctuation');
SELECT pg_temp.b_assert(platform_private.b2b_name_key('Ёлки') = platform_private.b2b_name_key('елки'), 'ё equals е');
SELECT pg_temp.b_assert(platform_private.b2b_domain_key('https://www.Primer-School.kg/about?x=1') = 'primer-school.kg'
    AND platform_private.b2b_domain_key('https://instagram.com/primer') IS NULL
    AND platform_private.b2b_domain_key('https://2gis.kg/bishkek/firm/1') IS NULL AND platform_private.b2b_domain_key(NULL) IS NULL,
  'domain key: own domain only');
SELECT pg_temp.b_assert(platform_private.b2b_contact_keys('instagram', 'https://www.instagram.com/Primer.School/')
    = ARRAY['ig:primer.school'] AND platform_private.b2b_contact_keys('email', ' Info@Primer.KG ') = ARRAY['info@primer.kg']
    AND platform_private.b2b_contact_keys('email', 'not-an-address') IS NULL
    AND platform_private.b2b_contact_keys('email', 'a@school.kg?bcc=x%40evil.example') IS NULL
    AND platform_private.b2b_contact_keys('email', 'a@school.kg&cc=x@evil.kg') IS NULL
    AND '+996000051301' = ANY (platform_private.b2b_contact_keys('phone', '+996 000 051-301')),
  'contact keys normalize what a person types');

-- ---------------------------------------------------------------------------
-- 2. Доступ: только системный администратор; таблиц напрямую не видит никто.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b_assert(pg_temp.b_board(3) ->> 'error' = '42501' AND pg_temp.b_board(3) ->> 'message' = 'b2b_forbidden',
  'sales cannot list partners');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"X","kind":"school"}', 3) ->> 'error' = '42501', 'sales cannot write');
SELECT pg_temp.b_assert(pg_temp.b_card(pg_temp.b_id(1), 3) ->> 'error' = '42501', 'sales cannot open a card');
SELECT pg_temp.b_assert(pg_temp.b_as(1, 'SELECT to_jsonb(count(*)) FROM platform_private.b2b_partners') ->> 'error' = '42501',
  'no direct table access even for the admin');
SELECT pg_temp.b_assert(pg_temp.b_call('anon', '{"role":"anon"}', format('SELECT platform.b2b_board_v1(%L)', pg_temp.b_org()))
  ->> 'error' = '42501', 'anon cannot call');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"Школа","kind":"school","surprise":1}') ->> 'message' = 'b2b_invalid',
  'unknown fields are refused');

-- ---------------------------------------------------------------------------
-- 3. Партнёр, дубли, повтор запроса.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b_do('partner.save', '{"name":"Школа «Пример»","kind":"school","city":"Бишкек","website":"primer-school.kg",
  "contacts":[{"channel":"whatsapp","value":"+996000051301","personName":"Вымышленный Директор"},
  {"channel":"instagram","value":"@primer.school"},{"channel":"email","value":"info@primer-school.kg"}]}',
  1, pg_temp.b_id(7001)) AS b_first \gset
SELECT pg_temp.b_assert(:'b_first'::JSONB ->> 'status' = 'created', 'partner created: ' || :'b_first');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"Школа «Пример»","kind":"school","city":"Бишкек","website":"primer-school.kg",
  "contacts":[{"channel":"whatsapp","value":"+996000051301","personName":"Вымышленный Директор"},
  {"channel":"instagram","value":"@primer.school"},{"channel":"email","value":"info@primer-school.kg"}]}',
  1, pg_temp.b_id(7001)) = :'b_first'::JSONB, 'the same request replays its answer');
SELECT pg_temp.b_assert((SELECT count(*) FROM platform_private.b2b_partners) = 1, 'and makes no second partner');
SELECT pg_temp.b_assert(pg_temp.b_do('stop.set', '{"partnerId":"5b2b0000-0000-4000-8000-000000000001"}', 1, pg_temp.b_id(7001))
  ->> 'message' = 'b2b_request_conflict', 'a request id cannot be reused for another command');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"школа пример","kind":"other","city":"бишкек"}') ->> 'status' = 'duplicate',
  'same name and city');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"школа пример","kind":"school"}') ->> 'status' = 'duplicate',
  'an empty city still matches the same name');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"Другое название","kind":"school","website":"https://www.primer-school.kg"}')
  ->> 'status' = 'duplicate', 'same site');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"Ещё школа","kind":"school","contacts":[{"channel":"phone","value":"0000 051 301"}]}')
  ->> 'status' = 'duplicate', 'the same phone written locally');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"Курсы «Образец»","kind":"language_school","city":"Ош",
  "contacts":[{"channel":"email","value":"hello@obrazec.example.invalid"}]}') ->> 'status' = 'created', 'second partner');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"Дубль почты","kind":"school",
  "contacts":[{"channel":"email","value":"HELLO@obrazec.example.invalid"}]}') ->> 'status' = 'duplicate', 'same email');
SELECT pg_temp.b_assert((pg_temp.b_row('Школа «Пример»')).source = 'manual'
  AND (pg_temp.b_row('Школа «Пример»')).owner_membership_id = pg_temp.b_id(301), 'source and owner are kept');

-- ---------------------------------------------------------------------------
-- 4. Партнёр написал: чат привязывается, лида нет. Чужой чат — по-прежнему лид.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b_ingest(pg_temp.b_msg('b2b-wa-1', '996000051301', 'Здравствуйте, это школа')) AS b_wa1 \gset
SELECT pg_temp.b_assert(pg_temp.b_lead_of('996000051301') IS NULL, 'a partner chat creates no lead');
SELECT pg_temp.b_assert(EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
  WHERE pc.partner_id = pg_temp.b_partner('Школа «Пример»') AND pc.conversation_id = pg_temp.b_conversation('996000051301')),
  'the chat is linked to the partner');
SELECT pg_temp.b_assert((pg_temp.b_row('Школа «Пример»')).stage = 'replied', 'they wrote: stage replied');
SELECT pg_temp.b_ingest(pg_temp.b_msg('b2b-ig-1', 'primer.school', 'Привет', pg_temp.b_ig(), 'instagram')) AS b_ig1 \gset
SELECT pg_temp.b_assert(pg_temp.b_lead_of('ig:primer.school') IS NULL AND (SELECT count(*) FROM platform_private.b2b_partner_conversations) = 2,
  'the Instagram handle links too');
SELECT pg_temp.b_ingest(pg_temp.b_msg('client-1', pg_temp.b_digits(41))) AS b_client1 \gset
SELECT pg_temp.b_assert(pg_temp.b_lead_of(pg_temp.b_digits(41)) IS NOT NULL, 'an ordinary chat still becomes a lead');
SELECT pg_temp.b_assert((pg_temp.b_board() -> 'partners') @> jsonb_build_array(jsonb_build_object(
  'id', pg_temp.b_partner('Школа «Пример»'), 'awaitingUs', TRUE)), 'the board says they wait for our answer');
-- Строка списка: последнее сообщение, чьё оно и когда; у молчащего партнёра пусто.
CREATE FUNCTION pg_temp.b_last(p_name TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT concat_ws('|', COALESCE(r ->> 'lastText', '-'), r ->> 'lastFromUs', CASE WHEN r ->> 'lastAt' IS NULL THEN 'never' ELSE 'dated' END)
  FROM jsonb_array_elements(pg_temp.b_board() -> 'partners') AS r WHERE r ->> 'id' = pg_temp.b_partner(p_name)::TEXT
$$;
SELECT pg_temp.b_assert(pg_temp.b_last('Школа «Пример»') = 'Привет|false|dated', 'the list row shows the newest message: '
  || pg_temp.b_last('Школа «Пример»'));

-- ---------------------------------------------------------------------------
-- 5. WhatsApp и Instagram: только ответ написавшему первым, напоминания — только почтой.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b_assert(pg_temp.b_do('draft.save', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Образец»'),
  'channel', 'whatsapp', 'kind', 'offer', 'body', 'Предложение')) ->> 'refusal' = 'chat_not_started', 'no first message in WhatsApp');
SELECT pg_temp.b_assert(pg_temp.b_do('draft.save', jsonb_build_object('partnerId', pg_temp.b_partner('Школа «Пример»'),
  'channel', 'whatsapp', 'kind', 'reminder', 'body', 'Напоминаю')) ->> 'refusal' = 'reminder_email_only', 'no WhatsApp reminders');
SELECT pg_temp.b_assert(pg_temp.b_do('draft.save', jsonb_build_object('partnerId', pg_temp.b_partner('Школа «Пример»'),
  'channel', 'whatsapp', 'kind', 'reply', 'body', 'Добрый день!')) ->> 'status' = 'saved', 'reply draft');
SELECT pg_temp.b_assert((pg_temp.b_card(pg_temp.b_partner('Школа «Пример»')) -> 'pending' ->> 'kind') = 'reply'
  AND (pg_temp.b_card(pg_temp.b_partner('Школа «Пример»')) -> 'pending' -> 'refusal') = 'null'::JSONB
  AND (SELECT count(*) FROM platform_private.b2b_messages m WHERE m.status = 'discarded' AND m.discard_reason = 'replaced') = 1,
  'the newer draft replaced the older one and can be approved');
SELECT pg_temp.b_assert(pg_temp.b_do('draft.approve', jsonb_build_object('messageId',
  (pg_temp.b_card(pg_temp.b_partner('Школа «Пример»')) -> 'pending' ->> 'id'))) ->> 'status' = 'approved', 'reply approved');
SELECT pg_temp.b_assert((pg_temp.b_board() ->> 'newToday')::INTEGER = 0, 'answering someone is not a new contact');
-- A partner chat has no lead: the ordinary manual reply of the Inbox must still be authorized for it.
SELECT pg_temp.b_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, TRUE, %L)', pg_temp.b_org(), pg_temp.b_rq())) AS b_on \gset
CREATE FUNCTION pg_temp.b_manual(p_conv UUID, p_text TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_source UUID := platform_private.ai_latest_inbound(pg_temp.b_org(), p_conv); v_req UUID := pg_temp.b_rq();
BEGIN
  RETURN pg_temp.b_as(1, format($q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL, %L, 'staff_chat_reply', %L, %L)$q$,
    pg_temp.b_org(), p_conv, v_source, p_text, encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2',
      'manual_whatsapp_send', pg_temp.b_org()::TEXT, p_conv::TEXT, v_source::TEXT, 'staff-authored', v_req::TEXT])::TEXT, 'UTF8')), 'hex'), v_req));
END
$$;
SELECT pg_temp.b_manual(pg_temp.b_conversation('996000051301'), 'Добрый день!') AS b_send \gset
SELECT pg_temp.b_assert(NOT (:'b_send'::JSONB ? 'error') AND :'b_send'::JSONB ->> 'work_item_id' IS NOT NULL,
  'the chat reply is authorized: ' || :'b_send');
-- The provider is never called here: the sent text arrives in the chat as Wazzup's echo, as it would after a real send.
SELECT pg_temp.b_ingest(pg_temp.b_msg('b2b-wa-echo', '996000051301', 'Добрый день!')
  || '{"isEcho": true, "status": "sent"}'::JSONB) AS b_echo \gset
SELECT pg_temp.b_assert(pg_temp.b_do('message.sent', jsonb_build_object('messageId',
  (SELECT m.id FROM platform_private.b2b_messages m WHERE m.status = 'approved' AND m.partner_id = pg_temp.b_partner('Школа «Пример»')),
  'via', 'inbox')) ->> 'status' = 'sent', 'marked as sent through the inbox');
SELECT pg_temp.b_assert(jsonb_array_length(jsonb_path_query_array(pg_temp.b_card(pg_temp.b_partner('Школа «Пример»')) -> 'feed',
  '$[*] ? (@.conversationId != null)')) >= 2, 'the feed shows the linked chats');
SELECT pg_temp.b_assert((SELECT count(*) = 1 AND bool_and(item ->> 'conversationId' IS NOT NULL)
    FROM jsonb_array_elements(pg_temp.b_card(pg_temp.b_partner('Школа «Пример»')) -> 'feed') AS item
    WHERE item ->> 'body' = 'Добрый день!'), 'an inbox send is read from the chat, not twice');
SELECT pg_temp.b_assert((pg_temp.b_row('Школа «Пример»')).next_reminder_on IS NULL, 'a chat reply plans no reminder');

SELECT pg_temp.b_assert(pg_temp.b_do('note.add', jsonb_build_object('partnerId', pg_temp.b_partner('Школа «Пример»'),
  'body', 'Позвонить после каникул')) ->> 'status' = 'saved', 'a staff note');
SELECT pg_temp.b_assert(pg_temp.b_last('Школа «Пример»') = 'Добрый день!|true|dated', 'our answer is the last word, a newer note is not: '
  || pg_temp.b_last('Школа «Пример»'));
SELECT pg_temp.b_assert(pg_temp.b_do('contact.add', jsonb_build_object('partnerId', pg_temp.b_partner('Школа «Пример»'),
  'channel', 'whatsapp', 'value', '+996000051302')) ->> 'status' = 'saved', 'a second number');
SELECT pg_temp.b_ingest(pg_temp.b_msg('b2b-wa-3', '996000051302', 'Это менеджер школы, ответьте мне')) AS b_wa3 \gset
SELECT pg_temp.b_assert((pg_temp.b_card(pg_temp.b_partner('Школа «Пример»')) -> 'chats' -> 0 ->> 'label') = '+996000051302'
    AND (SELECT count(*) FILTER (WHERE item ->> 'channel' = 'whatsapp' AND item ->> 'linked' = 'true') = 2
      FROM jsonb_array_elements(pg_temp.b_card(pg_temp.b_partner('Школа «Пример»')) -> 'chats') AS item),
  'two chats of one channel: the newest first, each with its number');
SELECT pg_temp.b_assert((SELECT bool_and(item ->> 'chatLabel' LIKE '+996%' OR item ->> 'chatLabel' LIKE '@%')
    FROM jsonb_array_elements(pg_temp.b_card(pg_temp.b_partner('Школа «Пример»')) -> 'feed') AS item
    WHERE item ->> 'conversationId' IS NOT NULL), 'the feed says which number wrote');
SELECT pg_temp.b_assert(pg_temp.b_do('contact.remove', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Образец»'),
  'contactId', (SELECT c.id FROM platform_private.b2b_partner_contacts c WHERE c.value = '+996000051302'))) ->> 'error' = 'P0002',
  'another partner''s contact cannot be removed');
SELECT pg_temp.b_assert(pg_temp.b_do('contact.remove', jsonb_build_object('partnerId', pg_temp.b_partner('Школа «Пример»'),
  'contactId', (SELECT c.id FROM platform_private.b2b_partner_contacts c WHERE c.value = '+996000051302'))) ->> 'status' = 'removed',
  'the wrong number is removed');
SELECT pg_temp.b_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
      WHERE pc.conversation_id = pg_temp.b_conversation('996000051302'))
    AND EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
      WHERE pc.conversation_id = pg_temp.b_conversation('996000051301'))
    AND platform_private.b2b_phone_partner(pg_temp.b_org(), '+996000051302') IS NULL,
  'its chat is let go, the others stay');
SELECT platform_private.b2b_save_partner(pg_temp.b_org(), NULL, '{"name":"Найденные курсы","kind":"language_school",
  "sourceUrl":"https://example.invalid/list","contacts":[{"channel":"whatsapp","value":"+996000051302"}]}'::JSONB,
  'agent_search', pg_temp.b_id(301)) AS b_found \gset
SELECT pg_temp.b_assert(:'b_found'::JSONB ->> 'status' = 'created' AND NOT EXISTS (SELECT 1
    FROM platform_private.b2b_partner_conversations pc WHERE pc.conversation_id = pg_temp.b_conversation('996000051302')),
  'a number found by the agent opens no old chat');
SELECT pg_temp.b_assert(pg_temp.b_do('contact.add', jsonb_build_object('partnerId', pg_temp.b_partner('Найденные курсы'),
  'channel', 'email', 'value', 'info@naydennye.example')) ->> 'status' = 'saved', 'a person adds an address');
SELECT pg_temp.b_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
    WHERE pc.conversation_id = pg_temp.b_conversation('996000051302')), 'nor does another contact a person adds');
-- One number on several client records: even a person's contact links nothing by itself.
SET LOCAL session_replication_role = replica;
UPDATE platform_private.wazzup_chat_bindings SET identity_state = 'ambiguous'
  WHERE organization_id = pg_temp.b_org() AND chat_digits = '996000051302';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.b_assert(pg_temp.b_do('contact.add', jsonb_build_object('partnerId', pg_temp.b_partner('Найденные курсы'),
  'channel', 'whatsapp', 'value', '+996000051302')) ->> 'status' = 'saved', 'a person confirms an ambiguous number');
SELECT pg_temp.b_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
      WHERE pc.conversation_id = pg_temp.b_conversation('996000051302'))
    AND NOT platform_private.b2b_auto_link_chat(pg_temp.b_org(), pg_temp.b_conversation('996000051302')),
  'an ambiguous chat is left to a person');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.wazzup_chat_bindings SET identity_state = 'new_client'
  WHERE organization_id = pg_temp.b_org() AND chat_digits = '996000051302';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.b_assert(pg_temp.b_do('contact.add', jsonb_build_object('partnerId', pg_temp.b_partner('Найденные курсы'),
  'channel', 'whatsapp', 'value', '+996000051302')) ->> 'status' = 'saved', 'a person confirms the number');
SELECT pg_temp.b_assert(EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
    WHERE pc.partner_id = pg_temp.b_partner('Найденные курсы') AND pc.conversation_id = pg_temp.b_conversation('996000051302')),
  'and the chat is linked then');

-- ---------------------------------------------------------------------------
-- 6. Почта: первый контакт, суточный лимит, одно предложение, два напоминания.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.b2b_settings(organization_id, daily_new_contact_limit) VALUES (pg_temp.b_org(), 1);
SELECT pg_temp.b_assert(pg_temp.b_do('draft.save', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Образец»'),
  'channel', 'email', 'kind', 'offer', 'subject', 'EVO', 'body', 'Здравствуйте! Мы помогаем поступить за рубеж.'))
  ->> 'refusal' IS NULL, 'offer draft can be approved');
CREATE FUNCTION pg_temp.b_pending(p_name TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT m.id FROM platform_private.b2b_messages m WHERE m.partner_id = pg_temp.b_partner(p_name) AND m.status IN ('draft', 'approved')
  ORDER BY m.status = 'approved' DESC LIMIT 1
$$;
CREATE FUNCTION pg_temp.b_approve(p_name TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_do('draft.approve', jsonb_build_object('messageId', pg_temp.b_pending(p_name)))
$$;
CREATE FUNCTION pg_temp.b_sent(p_name TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_do('message.sent', jsonb_build_object('messageId', pg_temp.b_pending(p_name), 'via', 'manual'))
$$;
CREATE FUNCTION pg_temp.b_draft(p_name TEXT, p_kind TEXT, p_body TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_do('draft.save', jsonb_build_object('partnerId', pg_temp.b_partner(p_name), 'channel', 'email',
    'kind', p_kind, 'body', p_body))
$$;
SELECT pg_temp.b_assert(pg_temp.b_approve('Курсы «Образец»') ->> 'status' = 'approved', 'first cold contact approved');
SELECT pg_temp.b_assert((pg_temp.b_board() ->> 'newToday')::INTEGER = 1 AND (pg_temp.b_board() ->> 'newLimit')::INTEGER = 1,
  'the board counts the new contact');
SELECT pg_temp.b_assert(pg_temp.b_sent('Курсы «Образец»') ->> 'status' = 'sent', 'sent by the person');
SELECT pg_temp.b_assert((pg_temp.b_row('Курсы «Образец»')).stage = 'contacted'
  AND (pg_temp.b_row('Курсы «Образец»')).next_reminder_on = (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE + 4,
  'stage contacted, reminder in four days');
SELECT pg_temp.b_assert(pg_temp.b_draft('Курсы «Образец»', 'offer', 'Ещё предложение') ->> 'refusal' = 'offer_exists', 'one offer');
SELECT pg_temp.b_assert(pg_temp.b_draft('Курсы «Образец»', 'reply', 'Ответ в пустоту') ->> 'refusal' = 'nothing_to_answer',
  'nothing to answer');
SELECT pg_temp.b_assert(pg_temp.b_draft('Курсы «Образец»', 'reminder', 'Напоминание 1') ->> 'refusal' = 'too_early', 'too early');
SELECT pg_temp.b_assert(pg_temp.b_approve('Курсы «Образец»') ->> 'reason' = 'too_early', 'the refusal holds at approval');
UPDATE platform_private.b2b_messages SET sent_at = sent_at - INTERVAL '5 days', decided_at = decided_at - INTERVAL '5 days'
  WHERE partner_id = pg_temp.b_partner('Курсы «Образец»') AND status = 'sent';
SELECT pg_temp.b_assert(pg_temp.b_approve('Курсы «Образец»') ->> 'status' = 'approved', 'first reminder after four days');
SELECT pg_temp.b_assert(pg_temp.b_sent('Курсы «Образец»') ->> 'status' = 'sent', 'reminder 1 sent');
UPDATE platform_private.b2b_messages SET sent_at = sent_at - INTERVAL '5 days', decided_at = decided_at - INTERVAL '5 days'
  WHERE partner_id = pg_temp.b_partner('Курсы «Образец»') AND status = 'sent';
SELECT pg_temp.b_assert(pg_temp.b_draft('Курсы «Образец»', 'reminder', 'Напоминание 2') ->> 'refusal' IS NULL, 'second reminder');
SELECT pg_temp.b_assert(pg_temp.b_approve('Курсы «Образец»') ->> 'status' = 'approved'
  AND pg_temp.b_sent('Курсы «Образец»') ->> 'status' = 'sent', 'reminder 2 sent');
SELECT pg_temp.b_assert((pg_temp.b_row('Курсы «Образец»')).next_reminder_on IS NULL, 'no third reminder is planned');
UPDATE platform_private.b2b_messages SET sent_at = sent_at - INTERVAL '5 days', decided_at = decided_at - INTERVAL '5 days'
  WHERE partner_id = pg_temp.b_partner('Курсы «Образец»') AND status = 'sent';
SELECT pg_temp.b_assert(pg_temp.b_draft('Курсы «Образец»', 'reminder', 'Напоминание 3') ->> 'refusal' = 'reminders_done',
  'two reminders at most');

-- Лимит новых: третий партнёр сегодня не проходит, после повышения лимита проходит, отмена освобождает место.
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"Агентство «Вымысел»","kind":"agency",
  "contacts":[{"channel":"email","value":"office@agency.example.invalid"}]}') ->> 'status' = 'created', 'third partner');
SELECT pg_temp.b_assert(pg_temp.b_draft('Агентство «Вымысел»', 'offer', 'Здравствуйте!') ->> 'refusal' = 'daily_limit', 'limit reached');
SELECT pg_temp.b_assert(pg_temp.b_approve('Агентство «Вымысел»') ->> 'reason' = 'daily_limit', 'the limit holds at approval');
UPDATE platform_private.b2b_settings SET daily_new_contact_limit = 2;
SELECT pg_temp.b_assert(pg_temp.b_approve('Агентство «Вымысел»') ->> 'status' = 'approved'
  AND (pg_temp.b_board() ->> 'newToday')::INTEGER = 2, 'raised limit lets it through');
UPDATE platform_private.b2b_partners SET cold_contacted_on = cold_contacted_on - 1
  WHERE id = pg_temp.b_partner('Агентство «Вымысел»');
SELECT pg_temp.b_assert((pg_temp.b_board() ->> 'newToday')::INTEGER = 2, 'a letter waiting since yesterday still takes a place');
SELECT pg_temp.b_assert(pg_temp.b_do('draft.discard', jsonb_build_object('messageId', pg_temp.b_pending('Агентство «Вымысел»')))
  ->> 'status' = 'discarded' AND (pg_temp.b_board() ->> 'newToday')::INTEGER = 1, 'discarding before sending frees the slot');
-- Черновик и его одобрение — разными запросами: одним запросом помощник читает снимок «до черновика».
SELECT pg_temp.b_assert(pg_temp.b_draft('Агентство «Вымысел»', 'offer', 'Здравствуйте снова') ->> 'status' = 'saved', 'drafted again');
SELECT pg_temp.b_assert(pg_temp.b_approve('Агентство «Вымысел»') ->> 'status' = 'approved', 'approved again');
UPDATE platform_private.b2b_settings SET daily_new_contact_limit = 3;
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', '{"name":"Курсы «Вчера»","kind":"language_school",
  "contacts":[{"channel":"email","value":"vchera@example.invalid"}]}') ->> 'status' = 'created', 'a letter approved earlier');
SELECT pg_temp.b_assert(pg_temp.b_draft('Курсы «Вчера»', 'offer', 'Здравствуйте!') ->> 'status' = 'saved', 'drafted');
SELECT pg_temp.b_assert(pg_temp.b_approve('Курсы «Вчера»') ->> 'status' = 'approved', 'approved');
UPDATE platform_private.b2b_partners SET cold_contacted_on = cold_contacted_on - 1 WHERE id = pg_temp.b_partner('Курсы «Вчера»');
SELECT pg_temp.b_assert(pg_temp.b_sent('Курсы «Вчера»') ->> 'status' = 'sent', 'the waiting letter is sent');
SELECT pg_temp.b_assert((pg_temp.b_row('Курсы «Вчера»')).cold_contacted_on
  = (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE, 'it counts on the day it left');
SELECT pg_temp.b_assert(pg_temp.b_draft('Агентство «Вымысел»', 'reply', 'Дубль') ->> 'status' = 'saved', 'a second draft');
SELECT pg_temp.b_assert(pg_temp.b_do('draft.approve', jsonb_build_object('messageId', (SELECT m.id FROM platform_private.b2b_messages m
    WHERE m.partner_id = pg_temp.b_partner('Агентство «Вымысел»') AND m.status = 'draft'))) ->> 'reason' = 'already_queued',
  'one approved message at a time');

-- ---------------------------------------------------------------------------
-- 7. «Не пишите»: записанный ответ и сообщение из чата ставят стоп.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b_assert(pg_temp.b_do('reply.log', jsonb_build_object('partnerId', pg_temp.b_partner('Агентство «Вымысел»'),
  'channel', 'email', 'body', 'Пожалуйста, не пишите нам больше.')) ->> 'stopped' = 'true', 'the logged reply stops');
SELECT pg_temp.b_assert((pg_temp.b_row('Агентство «Вымысел»')).do_not_contact
  AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages m WHERE m.partner_id = pg_temp.b_partner('Агентство «Вымысел»')
    AND m.status IN ('draft', 'approved'))
  AND (pg_temp.b_board() ->> 'newToday')::INTEGER = 2, 'drafts cancelled and the slot freed');
SELECT pg_temp.b_assert(pg_temp.b_draft('Агентство «Вымысел»', 'offer', 'Всё равно напишем') ->> 'reason' = 'do_not_contact',
  'no drafts after a stop');
SELECT pg_temp.b_assert(pg_temp.b_do('stop.clear', jsonb_build_object('partnerId', pg_temp.b_partner('Агентство «Вымысел»')))
  ->> 'status' = 'cleared', 'a person lifts the stop');
SELECT pg_temp.b_assert(NOT (pg_temp.b_row('Агентство «Вымысел»')).do_not_contact
  AND pg_temp.b_draft('Агентство «Вымысел»', 'reply', 'Спасибо, поняли') ->> 'status' = 'saved'
  AND (pg_temp.b_card(pg_temp.b_partner('Агентство «Вымысел»')) -> 'pending' -> 'refusal') = 'null'::JSONB,
  'the old message does not block again');
SELECT pg_temp.b_ingest(pg_temp.b_msg('b2b-wa-2', '996000051301', 'Не пишите нам, пожалуйста')) AS b_stop \gset
SELECT pg_temp.b_assert((pg_temp.b_row('Школа «Пример»')).do_not_contact
  AND (pg_temp.b_row('Школа «Пример»')).do_not_contact_reason = 'asked', 'a chat stop phrase stops at once');
SELECT pg_temp.b_assert(pg_temp.b_do('stop.set', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Образец»')))
  ->> 'status' = 'stopped', 'manual stop');
SELECT pg_temp.b_assert((pg_temp.b_row('Курсы «Образец»')).do_not_contact_reason = 'manual', 'the reason is manual');

-- ---------------------------------------------------------------------------
-- 8. Звонок партнёра — не лид.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.b_call_row(p_k INTEGER, p_phone TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_start TIMESTAMPTZ := clock_timestamp() - INTERVAL '10 minutes';
BEGIN
  INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, state, outcome, outcome_source,
    started_at, answered_at, ended_at, settled_at, client_phone, match_state, created_via, needs_review)
  VALUES (pg_temp.b_id(7100 + p_k), pg_temp.b_org(), 'b2b-call-' || p_k, 'in', 'ended', 'missed', 'webhook', v_start, NULL,
    v_start + INTERVAL '30 seconds', v_start + INTERVAL '2 minutes', p_phone, 'unmatched', 'webhook', FALSE);
  RETURN pg_temp.b_id(7100 + p_k);
END
$$;
INSERT INTO platform_private.telephony_settings(organization_id) VALUES (pg_temp.b_org());
SELECT pg_temp.b_assert(platform_private.telephony_intake_decide(pg_temp.b_org(), pg_temp.b_call_row(1, '+996000051301'))
  = 'skipped_phone', 'a partner call creates nothing');
SELECT pg_temp.b_assert(platform_private.telephony_intake_decide(pg_temp.b_org(), pg_temp.b_call_row(2, '+996000051355'))
  = 'lead_created', 'an unknown caller still becomes a lead');

-- ---------------------------------------------------------------------------
-- 9. «Это партнёр»: лид из чата, написавшего до того как партнёра завели, закрывается и уходит из отчётов.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b_ingest(pg_temp.b_msg('early-1', pg_temp.b_digits(77), 'Здравствуйте, мы курсы')) AS b_early \gset
CREATE TEMP TABLE b_early AS SELECT pg_temp.b_lead_of(pg_temp.b_digits(77)) AS lead_id;
SELECT pg_temp.b_assert((SELECT lead_id IS NOT NULL FROM b_early), 'the early chat became a lead');
CREATE FUNCTION pg_temp.b_cohort() RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.marketing_cohort(pg_temp.b_org(),
    (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE - 1, (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE + 1) m
    WHERE m.lead_id = (SELECT lead_id FROM b_early))
$$;
CREATE FUNCTION pg_temp.b_report() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_as(1, format('SELECT platform.department_reports_v1(%L, %L, %L, %L)', pg_temp.b_org(),
    (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE - 1, (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE + 1,
    (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE))
$$;
CREATE FUNCTION pg_temp.b_open_total() RETURNS INTEGER LANGUAGE SQL AS $$
  SELECT (pg_temp.b_report() ->> 'leads_open_total')::INTEGER
$$;
-- The sales employee's line in the report (NULL when the report has nothing for them).
CREATE FUNCTION pg_temp.b_sales_line() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT item FROM jsonb_array_elements(pg_temp.b_report() -> 'sales') AS item WHERE item ->> 'membership_id' = pg_temp.b_id(303)::TEXT
$$;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.b_org());
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.b_org() AND key = 'director';
CREATE FUNCTION pg_temp.b_funnel() RETURNS INTEGER LANGUAGE SQL AS $$
  SELECT (pg_temp.b_svc(format('SELECT platform.ai_agent_tool_funnel_stats_v1(%L, ''director'', %L::jsonb)', pg_temp.b_org(),
    jsonb_build_object('from', ((statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE - 1)::TEXT,
      'to', ((statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE + 1)::TEXT))) ->> 'created_leads')::INTEGER
$$;
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET current_owner_membership_id = pg_temp.b_id(303) WHERE id = (SELECT lead_id FROM b_early);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.b_assert(pg_temp.b_sales_line() @> '{"leads_open":1,"leads_new":1}'::JSONB, 'the owner has the lead before');
SELECT pg_temp.b_assert(pg_temp.b_cohort(), 'marketing counts the lead before');
CREATE TEMP TABLE b_open AS SELECT pg_temp.b_open_total() AS n;
CREATE TEMP TABLE b_created AS SELECT pg_temp.b_funnel() AS n;
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', jsonb_build_object('name', 'Курсы «Раньше»', 'kind', 'language_school',
  'contacts', jsonb_build_array(jsonb_build_object('channel', 'whatsapp', 'value', '+' || pg_temp.b_digits(77))))) ->> 'status'
  = 'created', 'partner for the early chat');
SELECT pg_temp.b_assert(NOT platform_private.lead_is_partner(pg_temp.b_org(), (SELECT lead_id FROM b_early)),
  'a chat with a sales lead is never linked by itself');
SELECT pg_temp.b_assert((pg_temp.b_card(pg_temp.b_partner('Курсы «Раньше»')) -> 'chats') @> jsonb_build_array(jsonb_build_object(
  'conversationId', pg_temp.b_conversation(pg_temp.b_digits(77)), 'linked', FALSE, 'hasSalesLead', TRUE, 'leadStage', 'new')),
  'the card shows the sales lead');
SELECT pg_temp.b_assert(pg_temp.b_do('chat.claim', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Образец»'),
  'conversationId', pg_temp.b_conversation(pg_temp.b_digits(77)))) ->> 'message' = 'b2b_chat_not_matching',
  'only a chat from the partner''s own numbers');
SELECT pg_temp.b_assert(pg_temp.b_do('chat.claim', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Раньше»'),
  'conversationId', pg_temp.b_conversation(pg_temp.b_digits(77)))) = '{"status":"linked","leadClosed":true,"leadKept":false}'::JSONB,
  'the untouched lead is closed');
SELECT pg_temp.b_assert((SELECT l.lifecycle_state::TEXT FROM platform.leads l WHERE l.id = (SELECT lead_id FROM b_early))
  = 'disqualified', 'closed by the normal command');
SELECT pg_temp.b_assert(platform_private.lead_is_partner(pg_temp.b_org(), (SELECT lead_id FROM b_early)), 'it is a partner lead now');
SELECT pg_temp.b_assert(NOT pg_temp.b_cohort(), 'marketing no longer counts it');
SELECT pg_temp.b_assert(pg_temp.b_open_total() = (SELECT n - 1 FROM b_open), 'the sales report no longer counts it');
SELECT pg_temp.b_assert(pg_temp.b_sales_line() IS NULL, 'nor the employee''s new leads');
SELECT pg_temp.b_assert(pg_temp.b_funnel() = (SELECT n - 1 FROM b_created), 'the sales agent''s funnel no longer counts it');
SELECT pg_temp.b_assert(pg_temp.b_do('contact.remove', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Раньше»'),
  'contactId', (SELECT c.id FROM platform_private.b2b_partner_contacts c WHERE c.partner_id = pg_temp.b_partner('Курсы «Раньше»'))))
  ->> 'status' = 'removed', 'the number is removed');
SELECT pg_temp.b_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
      WHERE pc.conversation_id = pg_temp.b_conversation(pg_temp.b_digits(77)))
    AND platform_private.lead_is_partner(pg_temp.b_org(), (SELECT lead_id FROM b_early))
    AND NOT pg_temp.b_cohort() AND pg_temp.b_sales_line() IS NULL,
  'the closed lead stays out of the reports without the contact');
SELECT pg_temp.b_assert(pg_temp.b_do('contact.add', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Раньше»'),
  'channel', 'whatsapp', 'value', '+' || pg_temp.b_digits(77))) ->> 'status' = 'saved', 'the number is back');
SELECT pg_temp.b_assert(EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
    WHERE pc.partner_id = pg_temp.b_partner('Курсы «Раньше»') AND pc.conversation_id = pg_temp.b_conversation(pg_temp.b_digits(77))),
  'its closed-lead chat comes back to the partner');

-- A lead already in work stays with sales, even after the chat is marked as a partner's.
SELECT pg_temp.b_ingest(pg_temp.b_msg('early-2', pg_temp.b_digits(78), 'Здравствуйте, мы тоже курсы')) AS b_early2 \gset
CREATE TEMP TABLE b_busy AS SELECT pg_temp.b_lead_of(pg_temp.b_digits(78)) AS lead_id;
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET stage_key = 'qualified' WHERE id = (SELECT lead_id FROM b_busy);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', jsonb_build_object('name', 'Курсы «В работе»', 'kind', 'language_school',
  'contacts', jsonb_build_array(jsonb_build_object('channel', 'whatsapp', 'value', '+' || pg_temp.b_digits(78))))) ->> 'status'
  = 'created', 'partner with a lead in work');
SELECT pg_temp.b_assert(pg_temp.b_do('chat.claim', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «В работе»'),
  'conversationId', pg_temp.b_conversation(pg_temp.b_digits(78)))) = '{"status":"linked","leadClosed":false,"leadKept":true}'::JSONB,
  'the lead is kept');
SELECT pg_temp.b_assert((SELECT l.lifecycle_state::TEXT FROM platform.leads l WHERE l.id = (SELECT lead_id FROM b_busy)) = 'open'
  AND NOT platform_private.lead_is_partner(pg_temp.b_org(), (SELECT lead_id FROM b_busy)), 'it still counts in the reports');

-- Calls: a partner's number without a live relationship is skipped; a buyer is a client first.
SELECT pg_temp.b_assert(platform_private.b2b_partner_call(pg_temp.b_org(), '+' || pg_temp.b_digits(77),
  (SELECT l.client_id FROM platform.leads l WHERE l.id = (SELECT lead_id FROM b_early))), 'only a closed lead: a partner call');
SELECT pg_temp.b_assert(platform_private.telephony_automation_decide(pg_temp.b_org(), pg_temp.b_call_row(3, '+996000051301'))
  = 'nothing_to_do', 'no callback task for a partner''s missed call');
SELECT pg_temp.b_assert(platform_private.telephony_intake_decide(pg_temp.b_org(), pg_temp.b_call_row(4, '+' || pg_temp.b_digits(77)))
  = 'skipped_phone', 'no sales signal either');

-- Sales return the lead to work and close it for their own reason: it is theirs again.
SELECT pg_temp.b_as(1, format('SELECT platform.set_lead_closed_v1(%L, %L, %s, FALSE, NULL, NULL, %L)', pg_temp.b_org(), l.id,
  l.workflow_version, pg_temp.b_rq())) AS b_reopen FROM platform.leads l WHERE l.id = (SELECT lead_id FROM b_early) \gset
SELECT pg_temp.b_as(1, format('SELECT platform.set_lead_closed_v1(%L, %L, %s, TRUE, ''budget'', NULL, %L)', pg_temp.b_org(), l.id,
  l.workflow_version, pg_temp.b_rq())) AS b_reclose FROM platform.leads l WHERE l.id = (SELECT lead_id FROM b_early) \gset
SELECT pg_temp.b_assert((SELECT l.lifecycle_state = 'disqualified' FROM platform.leads l WHERE l.id = (SELECT lead_id FROM b_early))
    AND NOT platform_private.lead_is_partner(pg_temp.b_org(), (SELECT lead_id FROM b_early)) AND pg_temp.b_cohort(),
  'a lead reopened by sales counts again: ' || :'b_reopen' || ' ' || :'b_reclose');
SELECT pg_temp.b_assert(pg_temp.b_do('contact.remove', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Раньше»'),
  'contactId', (SELECT c.id FROM platform_private.b2b_partner_contacts c WHERE c.partner_id = pg_temp.b_partner('Курсы «Раньше»'))))
    ->> 'status' = 'removed', 'the number is removed again');
SELECT pg_temp.b_assert(pg_temp.b_do('contact.add', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Раньше»'),
  'channel', 'whatsapp', 'value', '+' || pg_temp.b_digits(77))) ->> 'status' = 'saved', 'and added once more');
SELECT pg_temp.b_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
    WHERE pc.conversation_id = pg_temp.b_conversation(pg_temp.b_digits(77))),
  'its chat does not come back to the partner by itself');
-- Reopened once more and marked as a partner's again: a partner lead again.
SELECT pg_temp.b_as(1, format('SELECT platform.set_lead_closed_v1(%L, %L, %s, FALSE, NULL, NULL, %L)', pg_temp.b_org(), l.id,
  l.workflow_version, pg_temp.b_rq())) AS b_reopen FROM platform.leads l WHERE l.id = (SELECT lead_id FROM b_early) \gset
SELECT pg_temp.b_assert(pg_temp.b_do('chat.claim', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Раньше»'),
  'conversationId', pg_temp.b_conversation(pg_temp.b_digits(77)))) ->> 'leadClosed' = 'true', 'closed again as a partner lead');
SELECT pg_temp.b_assert(platform_private.lead_is_partner(pg_temp.b_org(), (SELECT lead_id FROM b_early))
  AND NOT pg_temp.b_cohort(), 'and out of the reports again');

-- A sale that happened stays a sale, and a buyer's chat is never offered to a partner.
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET lifecycle_state = 'converted'
  WHERE id IN ((SELECT lead_id FROM b_early), pg_temp.b_lead_of(pg_temp.b_digits(41)));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.b_assert(NOT platform_private.lead_is_partner(pg_temp.b_org(), (SELECT lead_id FROM b_early)),
  'a converted lead counts as a sale again');
SELECT pg_temp.b_assert(NOT platform_private.b2b_partner_call(pg_temp.b_org(), '+' || pg_temp.b_digits(77),
  (SELECT l.client_id FROM platform.leads l WHERE l.id = (SELECT lead_id FROM b_early))), 'a buyer is a client first');
SELECT pg_temp.b_assert(pg_temp.b_do('partner.save', jsonb_build_object('name', 'Курсы «Покупатель»', 'kind', 'language_school',
  'contacts', jsonb_build_array(jsonb_build_object('channel', 'whatsapp', 'value', '+' || pg_temp.b_digits(41))))) ->> 'status'
  = 'created', 'a partner with a buyer''s number');
SELECT pg_temp.b_assert(NOT platform_private.b2b_partner_call(pg_temp.b_org(), '+' || pg_temp.b_digits(41), NULL),
  'an unmatched call from a buyer''s number still goes to sales');
SELECT pg_temp.b_assert(NOT (pg_temp.b_card(pg_temp.b_partner('Курсы «Покупатель»')) -> 'chats')
  @> jsonb_build_array(jsonb_build_object('conversationId', pg_temp.b_conversation(pg_temp.b_digits(41)))), 'not offered');
SELECT pg_temp.b_assert(pg_temp.b_do('chat.claim', jsonb_build_object('partnerId', pg_temp.b_partner('Курсы «Покупатель»'),
  'conversationId', pg_temp.b_conversation(pg_temp.b_digits(41)))) ->> 'message' = 'b2b_chat_not_matching', 'not claimable');

-- A chat linked earlier that became a buyer's: it is the family's, not the partner's.
INSERT INTO platform_private.b2b_partner_conversations (organization_id, conversation_id, partner_id, linked_by)
VALUES (pg_temp.b_org(), pg_temp.b_conversation(pg_temp.b_digits(41)), pg_temp.b_partner('Курсы «Покупатель»'), 'staff');
SELECT pg_temp.b_assert(NOT platform_private.b2b_partner_chat(pg_temp.b_org(), pg_temp.b_conversation(pg_temp.b_digits(41)))
  AND platform_private.b2b_partner_chat(pg_temp.b_org(), pg_temp.b_conversation('996000051301')),
  'a buyer''s chat is not a partner chat');
SELECT pg_temp.b_assert((pg_temp.b_card(pg_temp.b_partner('Курсы «Покупатель»')) -> 'chats') @> jsonb_build_array(
    jsonb_build_object('conversationId', pg_temp.b_conversation(pg_temp.b_digits(41)), 'linked', TRUE, 'excluded', TRUE))
  AND NOT (pg_temp.b_card(pg_temp.b_partner('Курсы «Покупатель»')) -> 'feed')
    @> jsonb_build_array(jsonb_build_object('conversationId', pg_temp.b_conversation(pg_temp.b_digits(41)))),
  'the card says so and shows none of its messages');
SELECT pg_temp.b_assert(pg_temp.b_last('Курсы «Покупатель»') = '-|false|never', 'nor does the list: '
  || pg_temp.b_last('Курсы «Покупатель»'));
SELECT pg_temp.b_ingest(pg_temp.b_msg('client-2', pg_temp.b_digits(41), 'Не пишите мне')) AS b_client2 \gset
SELECT pg_temp.b_assert(NOT (pg_temp.b_row('Курсы «Покупатель»')).do_not_contact
  AND (pg_temp.b_row('Курсы «Покупатель»')).stage = 'found', 'a client''s message never stops or moves a partner');
CREATE FUNCTION pg_temp.b_no_agent(p_conv UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_svc(format('SELECT to_jsonb(platform.ai_agent_runtime_event_lead_is_test_v1(%L, ''whatsapp_inbound'', %L))',
    pg_temp.b_org(), p_conv))
$$;
SELECT pg_temp.b_assert(pg_temp.b_no_agent(pg_temp.b_conversation('996000051301')) = 'true'::JSONB
  AND pg_temp.b_no_agent(pg_temp.b_conversation(pg_temp.b_digits(41))) = 'false'::JSONB,
  'no event agent in a partner chat; a client chat is as before');
CREATE FUNCTION pg_temp.b_agent_chats() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.b_svc(format('SELECT platform.ai_agent_tool_list_conversations_v1(%L, ''director'', %L::jsonb)',
    pg_temp.b_org(), '{"filter":"all","limit":100}')) -> 'items'
$$;
SELECT pg_temp.b_assert(pg_temp.b_agent_chats() @> jsonb_build_array(jsonb_build_object('conversation_id',
    pg_temp.b_conversation(pg_temp.b_digits(41))))
  AND NOT pg_temp.b_agent_chats() @> jsonb_build_array(jsonb_build_object('conversation_id',
    pg_temp.b_conversation('996000051301'))), 'the sales agents see client chats and no partner chats');
-- A chat the system linked itself, whose person now has an open sales lead, is theirs as a client until staff says otherwise.
SELECT pg_temp.b_assert(platform_private.b2b_partner_chat(pg_temp.b_org(), pg_temp.b_conversation(pg_temp.b_digits(78))),
  'staff-linked chat with a lead stays the partner''s');
UPDATE platform_private.b2b_partner_conversations SET linked_by = 'auto'
  WHERE conversation_id = pg_temp.b_conversation(pg_temp.b_digits(78));
SELECT pg_temp.b_assert(NOT platform_private.b2b_partner_chat(pg_temp.b_org(), pg_temp.b_conversation(pg_temp.b_digits(78))),
  'auto-linked chat with a lead does not');

-- ---------------------------------------------------------------------------
-- 10. Журнал и безопасность чтения.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b_assert((SELECT count(*) FROM platform.audit_events a WHERE a.organization_id = pg_temp.b_org()
  AND a.resource_type = 'b2b_partner' AND a.action IN ('b2b.partner.save', 'b2b.draft.approve', 'b2b.message.sent',
  'b2b.reply.log', 'b2b.stop.clear', 'b2b.chat.claim', 'b2b.contact.remove')) >= 7, 'commands are journalled');
SELECT pg_temp.b_assert(NOT EXISTS (SELECT 1 FROM platform.audit_events a WHERE a.organization_id = pg_temp.b_org()
  AND a.resource_type = 'b2b_partner' AND a.after_state -> 'result' ->> 'status' IN ('refused', 'duplicate')),
  'refusals and duplicates are not journalled');
SELECT pg_temp.b_assert(EXISTS (SELECT 1 FROM platform.audit_events a WHERE a.action = 'b2b.chat.link'
  AND a.actor_kind = 'service'), 'the automatic link is journalled as the system');
SELECT pg_temp.b_assert(jsonb_array_length(pg_temp.b_card(pg_temp.b_partner('Курсы «Образец»')) -> 'log') > 0, 'the card shows the journal');
SELECT pg_temp.b_assert(pg_temp.b_board() ? 'partners' AND pg_temp.b_board() -> 'partners' -> 0 ? 'name', 'board shape');

\echo B2B_PARTNERS_SUITE_PASSED
ROLLBACK;
