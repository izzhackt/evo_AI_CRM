\set ON_ERROR_STOP on
-- Boundary suite for the B2B mail history (owner 01.01.2027). Runs right after its migration, matched by name, in one
-- transaction that is rolled back; synthetic organization, members, partners and letters on .invalid addresses. Nothing is
-- sent anywhere and no Claude is called. Every "LEAK-" marker is text the agent must never receive.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo B2B_HISTORY_SUITE_START

CREATE FUNCTION pg_temp.h_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5b2c0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.h_org() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.h_id(1) $$;
CREATE FUNCTION pg_temp.h_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'B2B history: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.h_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.h_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.h_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE TEMP TABLE h_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.h_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.h_call('authenticated', (SELECT claims FROM h_claims WHERE actor = p_actor), p_sql)
$$;
CREATE TEMP SEQUENCE h_req START 8000;
CREATE FUNCTION pg_temp.h_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.h_id(nextval('h_req')::INTEGER) $$;
GRANT EXECUTE ON FUNCTION pg_temp.h_id(INTEGER), pg_temp.h_org() TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.h_tool(p_tool TEXT, p_args JSONB DEFAULT '{}'::JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.h_svc(format('SELECT platform.ai_agent_tool_%s_v1(%L, ''b2b'', %L::jsonb)', p_tool, pg_temp.h_org(), p_args))
$$;
CREATE FUNCTION pg_temp.h_do(p_operation TEXT, p_payload JSONB, p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.h_as(p_actor, format('SELECT platform.b2b_command_v1(%L, %L, %L::jsonb, %L)', pg_temp.h_org(), p_operation,
    p_payload, pg_temp.h_rq()))
$$;
CREATE FUNCTION pg_temp.h_board() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.h_as(1, format('SELECT platform.b2b_board_v1(%L)', pg_temp.h_org()))
$$;
CREATE FUNCTION pg_temp.h_card(p_partner UUID, p_limit INTEGER DEFAULT NULL) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.h_as(1, CASE WHEN p_limit IS NULL
    THEN format('SELECT platform.b2b_partner_v1(%L, %L)', pg_temp.h_org(), p_partner)
    ELSE format('SELECT platform.b2b_partner_v1(%L, %L, %s)', pg_temp.h_org(), p_partner, p_limit) END)
$$;
CREATE FUNCTION pg_temp.h_row(p_name TEXT) RETURNS platform_private.b2b_partners LANGUAGE SQL STABLE AS $$
  SELECT p.* FROM platform_private.b2b_partners p WHERE p.organization_id = pg_temp.h_org() AND p.name = p_name
$$;
CREATE FUNCTION pg_temp.h_in_board(p_name TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT x FROM jsonb_array_elements(pg_temp.h_board() -> 'partners') x WHERE x ->> 'name' = p_name
$$;
CREATE FUNCTION pg_temp.h_messages(p_name TEXT) RETURNS INTEGER LANGUAGE SQL STABLE AS $$
  SELECT count(*)::INTEGER FROM platform_private.b2b_messages m WHERE m.partner_id = (pg_temp.h_row(p_name)).id
$$;
-- The owner's call: no role switch, errors come back as data.
CREATE FUNCTION pg_temp.h_import(p_payload JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_state TEXT; v_message TEXT;
BEGIN
  RETURN platform_private.b2b_import_partner(pg_temp.h_org(), p_payload);
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
  RETURN jsonb_build_object('error', v_state, 'message', v_message);
END
$$;
CREATE FUNCTION pg_temp.h_letter(p_at TEXT, p_direction TEXT, p_body TEXT, p_more JSONB DEFAULT '{}'::JSONB)
RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('at', p_at, 'direction', p_direction, 'body', p_body) || p_more
$$;
CREATE FUNCTION pg_temp.h_payload(p_key TEXT, p_name TEXT, p_more JSONB DEFAULT '{}'::JSONB) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('importKey', p_key, 'name', p_name, 'kind', 'university', 'stage', 'talks', 'answered', TRUE,
    'messages', jsonb_build_array(pg_temp.h_letter('2026-01-10T10:00:00+06:00', 'out', 'Добрый день'))) || p_more
$$;

-- ---------------------------------------------------------------------------
-- Fixture: actor 1 - system admin, actor 3 - sales; the b2b agent is switched on.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE h_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO h_actors VALUES (1, 'admin', TRUE), (3, 'sales', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.h_id(1), 'B2B history fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.h_id(100 + n), 'b2bh-' || n || '@example.invalid', '{}'::JSONB FROM h_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.h_id(200 + n), pg_temp.h_id(100 + n), 'B2B History Actor ' || n, 'active', 1 FROM h_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.h_id(300 + a.n), pg_temp.h_id(1), pg_temp.h_id(200 + a.n), 'active', a.coarse,
    (SELECT b.id FROM platform.role_bundle_versions b WHERE b.role = a.coarse AND b.status = 'published' ORDER BY b.version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM h_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.h_id(300 + n) FROM h_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.h_id(401), pg_temp.h_id(1), 'organization', pg_temp.h_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.h_id(1), pg_temp.h_id(300 + n), pg_temp.h_id(401), 1, 1, TRUE, 'system', 'B2B synthetic scope',
    pg_temp.h_id(600 + n) FROM h_actors;
INSERT INTO h_claims SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.h_id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.h_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM h_actors;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.h_org());
SELECT pg_temp.h_assert(pg_temp.h_as(1, format('SELECT platform.ai_agents_update_v1(%L, ''b2b'', (SELECT 1), %L::jsonb, %L)',
    pg_temp.h_org(), '{"enabled":true}', pg_temp.h_rq())) ->> 'key' = 'b2b', 'the admin switches the agent on');

-- ---------------------------------------------------------------------------
-- 1. Only the database owner can import.
-- ---------------------------------------------------------------------------
SELECT pg_temp.h_assert(NOT has_function_privilege(r, 'platform_private.b2b_import_partner(uuid,jsonb)', 'EXECUTE'),
  'the import is granted to nobody: ' || r) FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r;
SELECT pg_temp.h_assert(pg_temp.h_svc(format('SELECT platform_private.b2b_import_partner(%L, ''{}''::jsonb)',
  pg_temp.h_org())) ->> 'error' = '42501', 'the service role cannot import');
SELECT pg_temp.h_assert(pg_temp.h_as(1, format('SELECT platform_private.b2b_import_partner(%L, ''{}''::jsonb)',
  pg_temp.h_org())) ->> 'error' = '42501', 'an admin in the browser cannot import');

-- ---------------------------------------------------------------------------
-- 2. Strict input: the error names the field, never the value; one bad letter writes nothing.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE h_bad(label TEXT, payload JSONB, path TEXT);
INSERT INTO h_bad VALUES
  ('unknown field', pg_temp.h_payload('bad', 'Bad One', '{"surprise":"SECRETVALUE"}'), 'payload'),
  ('unknown contact field', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('contacts', jsonb_build_array(
    jsonb_build_object('channel', 'email', 'value', 'a@bad.invalid', 'note', 'SECRETVALUE')))), 'contacts[0]'),
  ('unknown letter field', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('messages', jsonb_build_array(
    pg_temp.h_letter('2026-01-10T10:00:00+06:00', 'out', 'x', '{"cc":"SECRETVALUE"}')))), 'messages[0]'),
  ('no offset', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('messages', jsonb_build_array(
    pg_temp.h_letter('2026-01-10T10:00:00', 'out', 'x')))), 'messages[0].at'),
  ('impossible date', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('messages', jsonb_build_array(
    pg_temp.h_letter('2026-13-45T10:00:00+06:00', 'out', 'x')))), 'messages[0].at'),
  ('long body', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('messages', jsonb_build_array(
    pg_temp.h_letter('2026-01-10T10:00:00+06:00', 'out', repeat('a', 30001))))), 'messages[0].body'),
  ('empty body', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('messages', jsonb_build_array(
    pg_temp.h_letter('2026-01-10T10:00:00+06:00', 'out', '   ')))), 'messages[0].body'),
  ('direction', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('messages', jsonb_build_array(
    pg_temp.h_letter('2026-01-10T10:00:00+06:00', 'sideways', 'x')))), 'messages[0].direction'),
  ('attachment type', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('messages', jsonb_build_array(
    pg_temp.h_letter('2026-01-10T10:00:00+06:00', 'out', 'x', '{"attachments":[7]}')))), 'messages[0].attachments'),
  ('no answered', pg_temp.h_payload('bad', 'Bad One') - 'answered', 'answered'),
  ('no key', pg_temp.h_payload('bad', 'Bad One') - 'importKey', 'importKey'),
  ('kind', pg_temp.h_payload('bad', 'Bad One', '{"kind":"club"}'), 'kind'),
  ('stage', pg_temp.h_payload('bad', 'Bad One', '{"stage":"done"}'), 'stage'),
  ('website', pg_temp.h_payload('bad', 'Bad One', '{"website":"SECRET VALUE"}'), 'website'),
  ('contact value', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('contacts', jsonb_build_array(
    jsonb_build_object('channel', 'email', 'value', 'SECRETVALUE')))), 'contacts[0].value'),
  ('second letter', pg_temp.h_payload('bad', 'Bad One', jsonb_build_object('messages', jsonb_build_array(
    pg_temp.h_letter('2026-01-10T10:00:00+06:00', 'out', 'fine'), pg_temp.h_letter('soon', 'out', 'x')))), 'messages[1].at');
SELECT pg_temp.h_assert(r.result ->> 'error' = '22023' AND position(b.path IN r.result ->> 'message') > 0
    AND position('SECRET' IN r.result ->> 'message') = 0, 'refused: ' || b.label || ' ' || r.result::TEXT)
FROM h_bad AS b CROSS JOIN LATERAL (SELECT pg_temp.h_import(b.payload) AS result) AS r;
SELECT pg_temp.h_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partners WHERE name = 'Bad One'),
  'a refused payload writes nothing');

-- ---------------------------------------------------------------------------
-- 3. One partner with its history.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE h_a(payload JSONB);
INSERT INTO h_a VALUES (pg_temp.h_payload('uni-a', 'Fictional Testing University', jsonb_build_object(
  'country', 'Китай', 'website', 'testing-uni.invalid', 'priority', 'high',
  'summary', 'LEAK-SUMMARY приезжал студент Тестовый', 'agentSummary', 'Университет-партнёр, обсуждали набор на осень.',
  'contacts', jsonb_build_array(
    jsonb_build_object('channel', 'email', 'value', 'office@testing-uni.invalid', 'personName', 'Менеджер Тестовый',
      'roleTitle', 'International office'),
    jsonb_build_object('channel', 'phone', 'value', '+996 000 521 001'),
    jsonb_build_object('channel', 'whatsapp', 'value', '+996 000 521 001')),
  'messages', jsonb_build_array(
    pg_temp.h_letter('2025-10-01T10:00:00+06:00', 'out', 'LEAK-BODY-1 Добрый день', jsonb_build_object(
      'subject', 'LEAK-SUBJECT заявка', 'from', 'LEAK-FROM <team@evo.invalid>', 'to', 'LEAK-TO <office@testing-uni.invalid>',
      'attachments', jsonb_build_array('LEAK-ATTACH passport.pdf', 'LEAK-ATTACH photo.jpg'), 'threadKey', 'LEAK-THREAD-1')),
    pg_temp.h_letter('2025-10-03T12:00:00+06:00', 'in', 'LEAK-BODY-2 Не пишите нам больше до весны.',
      '{"subject":"Re: LEAK-SUBJECT заявка"}'),
    pg_temp.h_letter('2026-03-01T09:00:00+06:00', 'out', 'LEAK-BODY-3 Весна, как договорились'),
    pg_temp.h_letter('2026-03-05T09:00:00+06:00', 'in', 'LEAK-BODY-4 Спасибо, получили')))));
SELECT pg_temp.h_assert(platform_private.b2b_is_stop_message('LEAK-BODY-2 Не пишите нам больше до весны.'),
  'the old letter is a real stop phrase');
CREATE TEMP TABLE h_first AS SELECT pg_temp.h_import(payload) AS result FROM h_a;
SELECT pg_temp.h_assert(result ->> 'status' = 'created' AND (result ->> 'messagesAdded')::INT = 4
    AND (result ->> 'contactsAdded')::INT = 3 AND result -> 'skippedContacts' = '[]'::JSONB
    AND NOT (result ->> 'domainShared')::BOOLEAN, 'first import: ' || result::TEXT) FROM h_first;
SELECT pg_temp.h_assert(p.kind = 'university' AND p.country = 'Китай' AND p.stage = 'talks' AND p.priority = 'high'
    AND p.website = 'https://testing-uni.invalid' AND p.domain_key = 'testing-uni.invalid' AND NOT p.do_not_contact
    AND p.next_reminder_on IS NULL AND p.cold_contacted_on IS NULL
    AND p.updated_at = TIMESTAMPTZ '2026-03-05 09:00:00+06', 'the partner is stored as given, with no follow-up')
FROM pg_temp.h_row('Fictional Testing University') AS p;
SELECT pg_temp.h_assert(count(*) = 4 AND bool_and(m.imported AND m.channel = 'email' AND m.kind = 'reply')
    AND bool_and((m.sent_at IS NOT NULL) = (m.direction = 'out'))
    AND min(m.created_at) = TIMESTAMPTZ '2025-10-01 10:00:00+06', 'letters keep their date and direction')
FROM platform_private.b2b_messages m WHERE m.partner_id = (pg_temp.h_row('Fictional Testing University')).id;
SELECT pg_temp.h_assert(m.attachments = ARRAY['LEAK-ATTACH passport.pdf', 'LEAK-ATTACH photo.jpg']
    AND m.sender = 'LEAK-FROM <team@evo.invalid>' AND m.thread_key = 'LEAK-THREAD-1', 'sender, attachments and thread are kept')
FROM platform_private.b2b_messages m WHERE m.partner_id = (pg_temp.h_row('Fictional Testing University')).id
  AND m.attachments <> '{}';
SELECT pg_temp.h_assert(platform_private.b2b_new_contacts(pg_temp.h_org()) = 0, 'no daily limit is used up');
SELECT pg_temp.h_assert(x ->> 'awaitingUs' = 'false' AND x ->> 'country' = 'Китай'
    AND x -> 'addresses' @> '["office@testing-uni.invalid"]'::JSONB, 'answered history does not wait for us: ' || x::TEXT)
FROM pg_temp.h_in_board('Fictional Testing University') AS x;

-- Staff see everything.
CREATE TEMP TABLE h_card_a AS SELECT pg_temp.h_card((pg_temp.h_row('Fictional Testing University')).id) AS card;
SELECT pg_temp.h_assert(card -> 'partner' ->> 'summary' LIKE 'LEAK-SUMMARY%' AND (card ->> 'feedTotal')::INT = 4
    AND jsonb_array_length(card -> 'feed') = 4 AND card ->> 'awaitingSince' IS NULL
    AND card -> 'feed' -> 0 ->> 'body' LIKE 'LEAK-BODY-1%' AND card -> 'feed' -> 0 -> 'attachments' ->> 0 = 'LEAK-ATTACH passport.pdf'
    AND card -> 'feed' -> 0 ->> 'sender' LIKE 'LEAK-FROM%', 'the card shows the letters to staff') FROM h_card_a;
SELECT pg_temp.h_assert(jsonb_array_length(card -> 'feed') = 2 AND (card ->> 'feedTotal')::INT = 4
    AND card -> 'feed' -> 0 ->> 'body' LIKE 'LEAK-BODY-3%' AND card -> 'feed' -> 1 ->> 'body' LIKE 'LEAK-BODY-4%',
  'a smaller page holds the newest letters, oldest first')
FROM (SELECT pg_temp.h_card((pg_temp.h_row('Fictional Testing University')).id, 2) AS card) AS c;

-- ---------------------------------------------------------------------------
-- 4. The agent gets its own summary and counts: no letter, subject, address line, file name or staff summary, in any answer.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE h_answers(n SERIAL, tool TEXT, answer JSONB);
INSERT INTO h_answers(tool, answer) SELECT 'list_partners', pg_temp.h_tool('list_partners');
INSERT INTO h_answers(tool, answer) SELECT 'list_partners awaiting', pg_temp.h_tool('list_partners', '{"only":"awaiting_us"}');
INSERT INTO h_answers(tool, answer) SELECT 'list_partners query', pg_temp.h_tool('list_partners', '{"query":"Testing"}');
INSERT INTO h_answers(tool, answer) SELECT 'get_partner', pg_temp.h_tool('get_partner',
  jsonb_build_object('partner_id', (pg_temp.h_row('Fictional Testing University')).id));
INSERT INTO h_answers(tool, answer) SELECT 'add_partner again', pg_temp.h_tool('add_partner', jsonb_build_object(
  'name', 'Fictional Testing University', 'kind', 'university', 'source_url', 'https://testing-uni.invalid/about'));
INSERT INTO h_answers(tool, answer) SELECT 'add_partner_contact', pg_temp.h_tool('add_partner_contact', jsonb_build_object(
  'partner_id', (pg_temp.h_row('Fictional Testing University')).id, 'channel', 'email', 'value', 'second@testing-uni.invalid',
  'source_url', 'https://testing-uni.invalid/contacts'));
INSERT INTO h_answers(tool, answer) SELECT 'update_partner', pg_temp.h_tool('update_partner', jsonb_build_object(
  'partner_id', (pg_temp.h_row('Fictional Testing University')).id, 'summary', 'Сводка агента: обсуждали набор.'));
INSERT INTO h_answers(tool, answer) SELECT 'draft_partner_message offer', pg_temp.h_tool('draft_partner_message', jsonb_build_object(
  'partner_id', (pg_temp.h_row('Fictional Testing University')).id, 'channel', 'email', 'kind', 'offer', 'body', 'Черновик'));
INSERT INTO h_answers(tool, answer) SELECT 'draft_partner_message reply', pg_temp.h_tool('draft_partner_message', jsonb_build_object(
  'partner_id', (pg_temp.h_row('Fictional Testing University')).id, 'channel', 'email', 'kind', 'reply', 'body', 'Черновик'));
INSERT INTO h_answers(tool, answer) SELECT 'add_partner_note', pg_temp.h_tool('add_partner_note', jsonb_build_object(
  'partner_id', (pg_temp.h_row('Fictional Testing University')).id, 'body', 'Заметка агента'));
INSERT INTO h_answers(tool, answer) SELECT 'get_partner after', pg_temp.h_tool('get_partner',
  jsonb_build_object('partner_id', (pg_temp.h_row('Fictional Testing University')).id));
INSERT INTO h_answers(tool, answer) SELECT 'stop_partner', pg_temp.h_tool('stop_partner', jsonb_build_object(
  'partner_id', (pg_temp.h_row('Fictional Testing University')).id, 'reason', 'Проверка'));
INSERT INTO h_answers(tool, answer) SELECT 'get_partner stopped', pg_temp.h_tool('get_partner',
  jsonb_build_object('partner_id', (pg_temp.h_row('Fictional Testing University')).id));
SELECT pg_temp.h_assert(answer ->> 'error' IS NULL, tool || ' answered: ' || answer::TEXT) FROM h_answers;
SELECT pg_temp.h_assert(position('LEAK' IN answer::TEXT) = 0, 'nothing imported reaches the agent through ' || tool) FROM h_answers;
SELECT pg_temp.h_assert(answer -> 'partner' ->> 'summary' = 'Университет-партнёр, обсуждали набор на осень.'
    AND answer -> 'partner' ->> 'country' = 'Китай' AND answer -> 'feed' = '[]'::JSONB
    AND (answer -> 'imported_history' ->> 'letters_from_us')::INT = 2
    AND (answer -> 'imported_history' ->> 'letters_from_them')::INT = 2
    AND (answer -> 'imported_history' ->> 'first_at')::TIMESTAMPTZ = TIMESTAMPTZ '2025-10-01 10:00:00+06'
    AND (answer -> 'imported_history' ->> 'last_at')::TIMESTAMPTZ = TIMESTAMPTZ '2026-03-05 09:00:00+06',
  'get_partner gives the agent summary, counts and dates: ' || answer::TEXT) FROM h_answers WHERE tool = 'get_partner';
SELECT pg_temp.h_assert(answer ->> 'status' = 'draft_created' AND answer ->> 'refusal' = 'offer_exists',
  'no first offer to somebody we already wrote to: ' || answer::TEXT) FROM h_answers WHERE tool = 'draft_partner_message offer';
SELECT pg_temp.h_assert(answer ->> 'status' = 'draft_created' AND answer ->> 'refusal' IS NULL,
  'a reply can be drafted: ' || answer::TEXT) FROM h_answers WHERE tool = 'draft_partner_message reply';
SELECT pg_temp.h_assert(p.agent_summary = 'Сводка агента: обсуждали набор.' AND p.summary LIKE 'LEAK-SUMMARY%',
  'the agent writes its own summary and leaves the staff one') FROM pg_temp.h_row('Fictional Testing University') AS p;

-- Every other tool b2b has, searches asking for words of the hidden letters, and what resuming a run is told.
INSERT INTO h_answers(tool, answer) SELECT 'list_partners search ' || q.word,
  pg_temp.h_tool('list_partners', jsonb_build_object('query', q.word)) FROM unnest(ARRAY['LEAK', 'Весна', 'приезжал']) AS q(word);
INSERT INTO h_answers(tool, answer) SELECT 'get_my_settings', pg_temp.h_tool('get_my_settings');
INSERT INTO h_answers(tool, answer) SELECT 'search_knowledge', pg_temp.h_tool('search_knowledge', '{"query":"passport приезжал студент"}');
INSERT INTO h_answers(tool, answer) SELECT 'search_catalog', pg_temp.h_tool('search_catalog', '{"query":"приезжал студент"}');
INSERT INTO h_answers(tool, answer) SELECT 'get_company_facts', pg_temp.h_tool('get_company_facts');
INSERT INTO h_answers(tool, answer) SELECT 'notify_staff', pg_temp.h_tool('notify_staff',
  '{"title":"Проверка","body":"Посмотрите карточку партнёра"}');
INSERT INTO platform_private.ai_agent_runs (id, organization_id, agent_key, trigger_kind, status, cost_cents)
VALUES (pg_temp.h_id(900), pg_temp.h_org(), 'b2b', 'command', 'completed', 1);
INSERT INTO h_answers(tool, answer) SELECT 'follow-up run', pg_temp.h_svc(format(
  'SELECT platform.ai_agent_runtime_b2b_follow_up_v1(%L, %L)', pg_temp.h_org(), pg_temp.h_id(900)));
SELECT pg_temp.h_assert(answer ->> 'error' IS NULL, tool || ' answered: ' || answer::TEXT) FROM h_answers;
SELECT pg_temp.h_assert(position('LEAK' IN answer::TEXT) = 0, 'nothing imported reaches the agent through ' || tool) FROM h_answers;
SELECT pg_temp.h_assert((answer ->> 'total')::INT = 0, 'no partner is found by the words of a letter or a staff summary: ' || tool)
FROM h_answers WHERE tool LIKE 'list_partners search %';
-- A tool added to b2b later has to be checked here too: the gate says which tools it may call.
CREATE FUNCTION pg_temp.h_allowed(p_tool TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE saved TEXT := current_setting('request.jwt.claims', TRUE); v_allowed BOOLEAN := TRUE;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  BEGIN
    PERFORM platform_private.ai_agent_tool_begin(pg_temp.h_org(), 'b2b', p_tool, '{}'::JSONB);
  EXCEPTION
    WHEN insufficient_privilege THEN v_allowed := FALSE;
    WHEN OTHERS THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN v_allowed;
END
$$;
SELECT pg_temp.h_assert(
  (SELECT array_agg(x.tool::TEXT ORDER BY x.tool::TEXT) FROM platform_private.ai_agent_tool_schemas AS x WHERE pg_temp.h_allowed(x.tool))
  = (SELECT array_agg(DISTINCT split_part(a.tool, ' ', 1) ORDER BY split_part(a.tool, ' ', 1))
    FROM h_answers AS a WHERE a.tool <> 'follow-up run'),
  'the checked tools are all the tools b2b may call');

-- ---------------------------------------------------------------------------
-- 5. «Ждут вас» and «Ответ не нужен».
-- ---------------------------------------------------------------------------
SELECT pg_temp.h_assert(pg_temp.h_import(pg_temp.h_payload('uni-b', 'Fictional Second University', jsonb_build_object(
  'answered', FALSE, 'contacts', jsonb_build_array(jsonb_build_object('channel', 'email', 'value', 'b@second-uni.invalid')),
  'messages', jsonb_build_array(
    pg_temp.h_letter('2026-02-01T09:00:00+06:00', 'out', 'Письмо'),
    pg_temp.h_letter('2026-02-03T09:00:00+06:00', 'in', 'Не пишите нам больше.'))))) ->> 'status' = 'created', 'imported');
SELECT pg_temp.h_assert(x ->> 'awaitingUs' = 'true' AND x ->> 'doNotContact' = 'false', 'an unanswered old letter waits: ' || x::TEXT)
FROM pg_temp.h_in_board('Fictional Second University') AS x;
SELECT pg_temp.h_assert(NOT pg_temp.h_tool('list_partners', '{"only":"awaiting_us"}') -> 'items'
  @> '[{"name":"Fictional Second University"}]'::JSONB, 'the agent is not asked to answer a letter it cannot read');
SELECT pg_temp.h_assert(platform_private.b2b_refusal(pg_temp.h_org(), (pg_temp.h_row('Fictional Second University')).id,
  'email', 'reply', NULL) IS NULL, 'an old stop phrase does not block the reply');
CREATE TEMP TABLE h_since AS
  SELECT pg_temp.h_card((pg_temp.h_row('Fictional Second University')).id) ->> 'awaitingSince' AS at;
SELECT pg_temp.h_assert(at::TIMESTAMPTZ = TIMESTAMPTZ '2026-02-03 09:00:00+06', 'the card says since when') FROM h_since;
SELECT pg_temp.h_assert(pg_temp.h_do('reply.not_needed', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Fictional Second University')).id), 3) ->> 'error' = '42501', 'only the admin marks it');
SELECT pg_temp.h_assert(r ->> 'status' = 'saved', 'marked: ' || r::TEXT || ' through ' || at)
FROM (SELECT at, pg_temp.h_do('reply.not_needed', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Fictional Second University')).id, 'through', at)) AS r FROM h_since) AS x;
SELECT pg_temp.h_assert(x ->> 'awaitingUs' = 'false', 'it no longer waits') FROM pg_temp.h_in_board('Fictional Second University') AS x;
SELECT pg_temp.h_assert(pg_temp.h_card((pg_temp.h_row('Fictional Second University')).id) -> 'log' -> 0 ->> 'action'
  = 'b2b.reply.not.needed', 'the journal says who marked it');
SELECT pg_temp.h_assert(pg_temp.h_do('reply.log', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Fictional Second University')).id, 'channel', 'phone', 'body', 'Позвонили, ждут ответ'))
  ->> 'status' = 'saved', 'a new reply is logged');
SELECT pg_temp.h_assert(x ->> 'awaitingUs' = 'true', 'a newer word waits again') FROM pg_temp.h_in_board('Fictional Second University') AS x;
SELECT pg_temp.h_assert(pg_temp.h_tool('list_partners', '{"only":"awaiting_us"}') -> 'items'
  @> '[{"name":"Fictional Second University"}]'::JSONB, 'the agent sees a newer word it can read');
SELECT pg_temp.h_assert(pg_temp.h_do('reply.not_needed', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Fictional Second University')).id, 'through', at)) ->> 'status' = 'saved', 'marked to the old time')
FROM h_since;
SELECT pg_temp.h_assert(x ->> 'awaitingUs' = 'true', 'what came after the seen message still waits')
FROM pg_temp.h_in_board('Fictional Second University') AS x;
SELECT pg_temp.h_assert(pg_temp.h_do('reply.log', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Fictional Second University')).id, 'channel', 'email', 'body', 'Не пишите нам больше.'))
  ->> 'stopped' = 'true', 'a new stop phrase still stops');
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object('name', 'Silent Fictional School', 'kind', 'school'))
  ->> 'status' = 'created', 'added by hand');
SELECT pg_temp.h_assert(pg_temp.h_do('reply.not_needed', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Silent Fictional School')).id)) ->> 'reason' = 'nothing_to_answer', 'nothing to mark');

-- ---------------------------------------------------------------------------
-- 6. A repeated import adds nothing twice and keeps what people changed.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE h_again AS SELECT pg_temp.h_import(payload) AS result FROM h_a;
SELECT pg_temp.h_assert(result ->> 'status' = 'updated' AND (result ->> 'messagesAdded')::INT = 0
    AND (result ->> 'messagesSkipped')::INT = 4 AND (result ->> 'contactsAdded')::INT = 0, 'same again: ' || result::TEXT)
FROM h_again;
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Fictional Testing University')).id, 'summary', 'Сотрудник переписал', 'stage', 'partner',
  'priority', 'low')) ->> 'status' = 'saved', 'staff edit');
SELECT pg_temp.h_assert(pg_temp.h_do('contact.remove', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Fictional Testing University')).id, 'contactId', c.id)) ->> 'status' = 'removed', 'staff removes')
FROM platform_private.b2b_partner_contacts c
WHERE c.partner_id = (pg_temp.h_row('Fictional Testing University')).id AND c.channel = 'phone';
SELECT pg_temp.h_assert(pg_temp.h_import(payload || jsonb_build_object('stage', 'replied', 'priority', 'high',
    'summary', 'LEAK-SUMMARY второй раз', 'agentSummary', 'Новая сводка', 'country', 'КНР',
    'messages', (payload -> 'messages') || jsonb_build_array(
      pg_temp.h_letter('2026-04-01T09:00:00+06:00', 'out', 'LEAK-BODY-5 Новое письмо'))))
  ->> 'messagesAdded' = '1', 'only the new letter is added') FROM h_a;
SELECT pg_temp.h_assert(p.stage = 'partner' AND p.priority = 'low' AND p.summary = 'Сотрудник переписал'
    AND p.agent_summary = 'Сводка агента: обсуждали набор.' AND p.country = 'КНР',
  'people''s changes stay, untouched fields follow the import') FROM pg_temp.h_row('Fictional Testing University') AS p;
SELECT pg_temp.h_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts c
    WHERE c.partner_id = (pg_temp.h_row('Fictional Testing University')).id AND c.channel = 'phone')
  AND EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts c
    WHERE c.partner_id = (pg_temp.h_row('Fictional Testing University')).id AND c.channel = 'whatsapp'),
  'a removed contact does not come back, the same number in WhatsApp stays');
SELECT pg_temp.h_assert(pg_temp.h_messages('Fictional Testing University') = 9,
  'four old letters, one new, two drafts, two notes');

-- ---------------------------------------------------------------------------
-- 7. Names, sites and contacts that are already taken.
-- ---------------------------------------------------------------------------
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object('name', 'Fictional Lyceum', 'kind', 'school',
  'city', 'Бишкек')) ->> 'status' = 'created', 'added by hand');
SELECT pg_temp.h_assert(r ->> 'status' = 'updated' AND r ->> 'partnerId' = (pg_temp.h_row('Fictional Lyceum')).id::TEXT,
  'the import adopts it: ' || r::TEXT)
FROM (SELECT pg_temp.h_import(pg_temp.h_payload('lyceum', 'fictional lyceum', '{"agentSummary":"Лицей"}')) AS r) AS x;
SELECT pg_temp.h_assert(p.kind = 'school' AND p.stage = 'found' AND p.agent_summary = 'Лицей' AND p.import_key = 'lyceum',
  'its own fields stay, empty ones are filled') FROM pg_temp.h_row('Fictional Lyceum') AS p;
SELECT pg_temp.h_assert(r ->> 'status' = 'duplicate' AND (r ->> 'messagesAdded')::INT = 0, 'another key, same name: ' || r::TEXT)
FROM (SELECT pg_temp.h_import(pg_temp.h_payload('lyceum-2', 'Fictional Lyceum')) AS r) AS x;
SELECT pg_temp.h_assert(r ->> 'domainShared' = 'true' AND r -> 'skippedContacts' -> 0 ->> 'partnerId'
    = (pg_temp.h_row('Fictional Testing University')).id::TEXT, 'shared site and taken address: ' || r::TEXT)
FROM (SELECT pg_temp.h_import(pg_temp.h_payload('branch', 'Fictional Branch Campus', jsonb_build_object(
  'website', 'https://testing-uni.invalid', 'contacts', jsonb_build_array(
    jsonb_build_object('channel', 'email', 'value', 'Office@testing-uni.invalid'))))) AS r) AS x;
SELECT pg_temp.h_assert(domain_key IS NULL AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts c
    WHERE c.partner_id = p.id), 'the branch has no domain key and no taken contact')
FROM pg_temp.h_row('Fictional Branch Campus') AS p;
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Fictional Branch Campus')).id, 'summary', 'Филиал', 'website', 'https://testing-uni.invalid'))
  ->> 'status' = 'saved', 'a shared site does not block editing');

-- Stray line breaks in contacts; a field a person cleared; a value the import never wrote.
SELECT pg_temp.h_assert(pg_temp.h_import(pg_temp.h_payload('tidy', 'Tidy Fictional Institute', jsonb_build_object(
    'country', 'Китай', 'website', 'tidy.invalid', 'contacts', jsonb_build_array(jsonb_build_object('channel', 'email',
    'value', E'office@tidy.invalid\n', 'personName', E'\n Лин Тестовая \n', 'roleTitle', E'\tДекан\r\n',
    'sourceUrl', E'\nhttps://tidy.invalid/about'))))) ->> 'status' = 'created', 'stray line breaks are accepted');
SELECT pg_temp.h_assert(c.value = 'office@tidy.invalid' AND c.person_name = 'Лин Тестовая' AND c.role_title = 'Декан'
    AND c.source_url = 'https://tidy.invalid/about', 'and stored clean')
FROM platform_private.b2b_partner_contacts c WHERE c.partner_id = (pg_temp.h_row('Tidy Fictional Institute')).id;
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Tidy Fictional Institute')).id, 'website', '', 'country', '', 'stage', 'partner'))
  ->> 'status' = 'saved', 'staff clears the site and the country and moves the stage');
SELECT pg_temp.h_assert(pg_temp.h_import(pg_temp.h_payload('tidy', 'Tidy Fictional Institute',
  '{"country":"Китай","website":"tidy.invalid","stage":"replied"}')) ->> 'status' = 'updated', 'again');
SELECT pg_temp.h_assert(p.website IS NULL AND p.domain_key IS NULL AND p.country IS NULL AND p.stage = 'partner',
  'cleared stays cleared') FROM pg_temp.h_row('Tidy Fictional Institute') AS p;
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Tidy Fictional Institute')).id, 'stage', 'replied')) ->> 'status' = 'saved', 'by hand');
SELECT pg_temp.h_assert(pg_temp.h_import(pg_temp.h_payload('tidy', 'Tidy Fictional Institute', '{"stage":"contacted"}'))
  ->> 'status' = 'updated', 'once more');
SELECT pg_temp.h_assert((pg_temp.h_row('Tidy Fictional Institute')).stage = 'replied',
  'a value the import never wrote is not treated as its own');

-- An unanswered word logged in the CRM stays on the list when later imported letters need no reply.
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object('name', 'Waiting Fictional Academy', 'kind', 'school'))
  ->> 'status' = 'created', 'added by hand');
SELECT pg_temp.h_assert(pg_temp.h_do('reply.log', jsonb_build_object(
  'partnerId', (pg_temp.h_row('Waiting Fictional Academy')).id, 'channel', 'phone', 'body', 'Ждём ваш ответ'))
  ->> 'status' = 'saved', 'an unanswered word is logged');
UPDATE platform_private.b2b_messages SET created_at = TIMESTAMPTZ '2025-12-01 10:00:00+06', sent_at = NULL
  WHERE partner_id = (pg_temp.h_row('Waiting Fictional Academy')).id;
SELECT pg_temp.h_assert(pg_temp.h_import(pg_temp.h_payload('academy', 'Waiting Fictional Academy', jsonb_build_object(
  'messages', jsonb_build_array(pg_temp.h_letter('2025-12-15T10:00:00+06:00', 'in', 'Письмо')))))
  ->> 'status' = 'updated', 'adopted with a later letter');
SELECT pg_temp.h_assert(x ->> 'awaitingUs' = 'true', 'the import does not take the logged word off the list')
FROM pg_temp.h_in_board('Waiting Fictional Academy') AS x;

-- ---------------------------------------------------------------------------
-- 8. New kinds and the country, by hand and by the agent.
-- ---------------------------------------------------------------------------
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object('name', 'Fictional Ministry', 'kind', 'government',
  'country', 'Кыргызстан')) ->> 'status' = 'created', 'government by hand');
SELECT pg_temp.h_assert((pg_temp.h_row('Fictional Ministry')).country = 'Кыргызстан', 'country saved');
SELECT pg_temp.h_assert(pg_temp.h_tool('add_partner', jsonb_build_object('name', 'Fictional Platform', 'kind', 'platform',
  'country', 'Малайзия', 'summary', 'Площадка', 'source_url', 'https://platform.invalid')) ->> 'status' = 'created',
  'platform by the agent');
SELECT pg_temp.h_assert(p.country = 'Малайзия' AND p.summary = 'Площадка' AND p.agent_summary = 'Площадка',
  'the agent''s own partner has both summaries') FROM pg_temp.h_row('Fictional Platform') AS p;
SELECT pg_temp.h_assert(pg_temp.h_tool('update_partner', jsonb_build_object(
  'partner_id', (pg_temp.h_row('Fictional Platform')).id, 'kind', 'marketing', 'summary', 'Агентство рекламы'))
  ->> 'status' = 'saved', 'kind and summary changed by the agent');
SELECT pg_temp.h_assert(p.kind = 'marketing' AND p.summary = 'Агентство рекламы' AND p.agent_summary = 'Агентство рекламы',
  'an untouched summary follows the agent') FROM pg_temp.h_row('Fictional Platform') AS p;
SELECT pg_temp.h_assert(pg_temp.h_do('partner.save', jsonb_build_object('name', 'Fictional Club', 'kind', 'club'))
  ->> 'error' = '23514', 'unknown kinds stay refused');
SELECT pg_temp.h_assert(pg_temp.h_tool('list_partners', '{"query":"Platform"}') -> 'items' -> 0 ->> 'country' = 'Малайзия',
  'the list shows the country');
SELECT pg_temp.h_assert(count(*) >= 6 AND bool_and(a.actor_kind = 'service'), 'every import is in the journal')
FROM platform.audit_events a WHERE a.organization_id = pg_temp.h_org() AND a.action = 'b2b.import';

\echo B2B_HISTORY_SUITE_PASSED
ROLLBACK;
