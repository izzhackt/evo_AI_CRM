\set ON_ERROR_STOP on
-- Boundary suite for the B2B Gmail connection (plan §6.2.3). Runs right after its migration, matched by name, in one
-- transaction that is rolled back; synthetic organization, members, partners and letters on .invalid addresses. Nothing
-- is sent anywhere and no Google is called. Every "PRIVATE-" marker is text of the owner's own mail that the CRM must
-- never store.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo B2B_GMAIL_SUITE_START

CREATE FUNCTION pg_temp.m_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5b2d0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.m_org() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.m_id(1) $$;
CREATE FUNCTION pg_temp.m_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'B2B gmail: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.m_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.m_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.m_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE TEMP TABLE m_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.m_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.m_call('authenticated', (SELECT claims FROM m_claims WHERE actor = p_actor), p_sql)
$$;
CREATE TEMP SEQUENCE m_req START 8000;
CREATE FUNCTION pg_temp.m_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.m_id(nextval('m_req')::INTEGER) $$;
GRANT EXECUTE ON FUNCTION pg_temp.m_id(INTEGER), pg_temp.m_org() TO authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- Fixture: actors 1 and 2 are system admins, 3 is sales. Partners A, B; letters are invented.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE m_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO m_actors VALUES (1, 'admin', TRUE), (2, 'admin', TRUE), (3, 'sales', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.m_id(1), 'B2B gmail fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.m_id(100 + n), 'b2bg-' || n || '@example.invalid', '{}'::JSONB FROM m_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.m_id(200 + n), pg_temp.m_id(100 + n), 'B2B Gmail Actor ' || n, 'active', 1 FROM m_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.m_id(300 + a.n), pg_temp.m_id(1), pg_temp.m_id(200 + a.n), 'active', a.coarse,
    (SELECT b.id FROM platform.role_bundle_versions b WHERE b.role = a.coarse AND b.status = 'published' ORDER BY b.version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM m_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.m_id(300 + n) FROM m_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.m_id(401), pg_temp.m_id(1), 'organization', pg_temp.m_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.m_id(1), pg_temp.m_id(300 + n), pg_temp.m_id(401), 1, 1, TRUE, 'system', 'B2B synthetic scope',
    pg_temp.m_id(600 + n) FROM m_actors;
INSERT INTO m_claims SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.m_id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.m_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM m_actors;

INSERT INTO platform_private.b2b_partners (id, organization_id, name, name_key, kind, source, stage)
VALUES (pg_temp.m_id(501), pg_temp.m_org(), 'Partner A', platform_private.b2b_name_key('Partner A'), 'other', 'manual', 'contacted'),
  (pg_temp.m_id(502), pg_temp.m_org(), 'Partner B', platform_private.b2b_name_key('Partner B'), 'other', 'manual', 'found');
INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys, added_by_agent)
SELECT pg_temp.m_org(), pg_temp.m_id(c.n), 'email', c.value, platform_private.b2b_contact_keys('email', c.value), c.agent
FROM (VALUES (501, 'office@a.invalid', FALSE), (501, 'second@a.invalid', FALSE), (502, 'hello@b.invalid', FALSE),
  -- Ни свой ящик, ни домен EVO, ни адрес от агента не открывают почту.
  (501, 'evoadmissions@gmail.com', FALSE), (501, 'staff@evoadmissions.com', FALSE), (502, 'found-by-agent@c.invalid', TRUE)
) AS c(n, value, agent);

CREATE FUNCTION pg_temp.m_targets() RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT string_agg(address, ',' ORDER BY address) FROM platform_private.b2b_gmail_targets(pg_temp.m_org())
$$;
SELECT pg_temp.m_assert(pg_temp.m_targets() = 'hello@b.invalid,office@a.invalid,second@a.invalid',
  'only partner addresses: ' || pg_temp.m_targets());
SELECT pg_temp.m_assert(platform_private.b2b_gmail_own('evo.admissions+x@GMAIL.com'), 'dots and +tags are the same mailbox');
SELECT pg_temp.m_assert(platform_private.b2b_gmail_own('someone@mail.evoadmissions.com'), 'EVO subdomain is own');
SELECT pg_temp.m_assert(NOT platform_private.b2b_gmail_own('evoadmissions@partner.invalid'), 'only gmail and EVO domain');

-- ---------------------------------------------------------------------------
-- 1. Rights. Admin only in the browser, the server only for sync, the agent nothing.
-- ---------------------------------------------------------------------------
SELECT pg_temp.m_assert(NOT has_function_privilege(r, f, 'EXECUTE'), r || ' must not run ' || f)
FROM unnest(ARRAY['anon', 'evo_ai_agent', 'authenticated']) AS r
CROSS JOIN unnest(ARRAY['platform.b2b_gmail_connect_v1(uuid,uuid,text,text)', 'platform.b2b_gmail_token_v1(uuid)',
  'platform.b2b_gmail_sync_claim_v1(uuid)', 'platform.b2b_gmail_store_v1(uuid,uuid,jsonb)',
  'platform.b2b_gmail_sync_finish_v1(uuid,uuid,jsonb)']) AS f;
SELECT pg_temp.m_assert(NOT has_function_privilege(r, f, 'EXECUTE'), r || ' must not run ' || f)
FROM unnest(ARRAY['anon', 'evo_ai_agent', 'service_role']) AS r
CROSS JOIN unnest(ARRAY['platform.b2b_gmail_status_v1(uuid)', 'platform.b2b_gmail_oauth_start_v1(uuid,text,text)',
  'platform.b2b_gmail_oauth_take_v1(uuid,text)', 'platform.b2b_gmail_disconnect_v1(uuid)',
  'platform.b2b_gmail_send_options_v1(uuid,uuid)', 'platform.b2b_gmail_send_begin_v1(uuid,uuid,text,text,text)',
  'platform.b2b_gmail_send_finish_v1(uuid,uuid,uuid,text,text,text)', 'platform.b2b_gmail_may_send_v1(uuid)']) AS f;
SELECT pg_temp.m_assert(pg_temp.m_as(3, format('SELECT to_jsonb(platform.b2b_gmail_may_send_v1(%L))', pg_temp.m_org()))
  ->> 'error' = '42501', 'sales may not send');
SELECT pg_temp.m_assert(pg_temp.m_as(3, format('SELECT platform.b2b_gmail_status_v1(%L)', pg_temp.m_org())) ->> 'error'
  = '42501', 'sales cannot see the connection');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_status_v1(%L)', pg_temp.m_org())) ->> 'state'
  = 'none', 'nothing is connected yet');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform_private.b2b_gmail_targets(%L)', pg_temp.m_org())) ->> 'error'
  = '42501', 'even an admin cannot read the private address list directly');

-- ---------------------------------------------------------------------------
-- 2. OAuth state: one use, the same admin, ten minutes.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE m_state AS SELECT repeat('a', 64) AS hash, repeat('v', 64) AS verifier;
GRANT SELECT ON m_state TO authenticated;
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_oauth_start_v1(%L, %L, %L)', pg_temp.m_org(),
  (SELECT hash FROM m_state), (SELECT verifier FROM m_state))) ->> 'status' = 'ok', 'an admin starts the sign-in');
SELECT pg_temp.m_assert(pg_temp.m_as(2, format('SELECT platform.b2b_gmail_oauth_take_v1(%L, %L)', pg_temp.m_org(),
  (SELECT hash FROM m_state))) ->> 'status' = 'expired', 'another admin cannot finish it');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_oauth_take_v1(%L, %L)', pg_temp.m_org(),
  (SELECT hash FROM m_state))) ->> 'codeVerifier' = (SELECT verifier FROM m_state), 'the same admin gets the verifier');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_oauth_take_v1(%L, %L)', pg_temp.m_org(),
  (SELECT hash FROM m_state))) ->> 'status' = 'expired', 'a state works once');
SELECT pg_temp.m_as(1, format('SELECT platform.b2b_gmail_oauth_start_v1(%L, %L, %L)', pg_temp.m_org(),
  (SELECT hash FROM m_state), (SELECT verifier FROM m_state)));
UPDATE platform_private.b2b_gmail_oauth_states SET created_at = clock_timestamp() - INTERVAL '11 minutes';
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_oauth_take_v1(%L, %L)', pg_temp.m_org(),
  (SELECT hash FROM m_state))) ->> 'status' = 'expired', 'an old state is refused');

-- ---------------------------------------------------------------------------
-- 3. Connect: only the shared mailbox, only for an admin.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.m_connect(p_actor INTEGER, p_address TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.m_svc(format('SELECT platform.b2b_gmail_connect_v1(%L, %L, %L, %L)', pg_temp.m_org(),
    pg_temp.m_id(300 + p_actor), p_address, 'ciphertext-of-a-fictional-token'))
$$;
SELECT pg_temp.m_assert(pg_temp.m_connect(1, 'someone.else@gmail.com') ->> 'status' = 'wrong_account', 'another account');
SELECT pg_temp.m_assert(pg_temp.m_connect(3, 'evoadmissions@gmail.com') ->> 'error' = '42501', 'sales cannot connect');
SELECT pg_temp.m_assert(NOT EXISTS (SELECT 1 FROM platform_private.b2b_gmail_accounts), 'nothing was written');
SELECT pg_temp.m_assert(pg_temp.m_connect(1, 'evoadmissions@gmail.com') ->> 'status' = 'connected', 'the admin connects');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_status_v1(%L)', pg_temp.m_org()))
  - ARRAY['connectedAt'] = jsonb_build_object('state', 'connected', 'address', 'evoadmissions@gmail.com', 'errorCode', NULL,
    'syncedAt', NULL, 'checkedAt', NULL, 'loading', TRUE, 'addresses', 3, 'letters', 0), 'status shows no token');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_token_v1(%L)', pg_temp.m_org())) ->> 'error'
  = '42501', 'no browser call returns the token');
-- Письма до подключения — история; всё, что позже, новое.
UPDATE platform_private.b2b_gmail_accounts SET connected_at = TIMESTAMPTZ '2026-06-01 00:00:00+00';

-- ---------------------------------------------------------------------------
-- 4. Sync claim: one pass at a time.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE m_lease(lease TEXT);
CREATE FUNCTION pg_temp.m_claim() RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.m_svc(format('SELECT platform.b2b_gmail_sync_claim_v1(%L)', pg_temp.m_org()));
  IF r ->> 'status' = 'claimed' THEN
    DELETE FROM m_lease;
    INSERT INTO m_lease VALUES (r ->> 'lease');
  END IF;
  RETURN r;
END
$$;
SELECT pg_temp.m_assert(pg_temp.m_claim() -> 'addresses' = '["hello@b.invalid","office@a.invalid","second@a.invalid"]',
  'the server gets the addresses to search');
SELECT pg_temp.m_assert(pg_temp.m_claim() ->> 'status' = 'busy', 'a second pass waits');

CREATE FUNCTION pg_temp.m_letter(p_gmail TEXT, p_at TEXT, p_from TEXT, p_to TEXT, p_subject TEXT, p_body TEXT,
  p_more JSONB DEFAULT '{}'::JSONB) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('gmailId', p_gmail, 'threadId', p_gmail, 'at', p_at, 'from', p_from, 'to', jsonb_build_array(p_to),
    'subject', p_subject, 'body', p_body, 'sender', p_from, 'recipients', p_to, 'sent', p_from = 'evoadmissions@gmail.com',
    'bulk', FALSE) || p_more
$$;
CREATE FUNCTION pg_temp.m_store(VARIADIC p_letters JSONB[]) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.m_svc(format('SELECT platform.b2b_gmail_store_v1(%L, %L, %L::jsonb)', pg_temp.m_org(),
    (SELECT lease FROM m_lease), to_jsonb(p_letters)))
$$;
CREATE FUNCTION pg_temp.m_row(p_gmail TEXT) RETURNS platform_private.b2b_messages LANGUAGE SQL STABLE AS $$
  SELECT m.* FROM platform_private.b2b_messages m WHERE m.gmail_message_id = p_gmail ORDER BY m.partner_id LIMIT 1
$$;
CREATE FUNCTION pg_temp.m_partner(n INTEGER) RETURNS platform_private.b2b_partners LANGUAGE SQL STABLE AS $$
  SELECT p.* FROM platform_private.b2b_partners p WHERE p.id = pg_temp.m_id(n)
$$;

-- ---------------------------------------------------------------------------
-- 5. A letter without a partner address is never stored or counted as anything but refused.
-- ---------------------------------------------------------------------------
SELECT pg_temp.m_assert(pg_temp.m_store(
  pg_temp.m_letter('a1', '2026-01-10T10:00:00Z', 'bank@money.invalid', 'evoadmissions@gmail.com', 'PRIVATE-subject',
    'PRIVATE-body', '{"messageId":"<private@money.invalid>"}'),
  pg_temp.m_letter('a2', '2026-01-10T11:00:00Z', 'evoadmissions@gmail.com', 'mum@family.invalid', 'PRIVATE-family', 'PRIVATE-family'),
  -- Свой ящик и домен EVO не считаются партнёрскими адресами, хотя они заведены у партнёра.
  pg_temp.m_letter('a3', '2026-01-10T12:00:00Z', 'staff@evoadmissions.com', 'evoadmissions@gmail.com', 'PRIVATE-staff', 'PRIVATE-staff'),
  pg_temp.m_letter('a4', '2026-01-10T13:00:00Z', 'found-by-agent@c.invalid', 'evoadmissions@gmail.com', 'PRIVATE-agent', 'PRIVATE-agent')
) = '{"stored":0,"linked":0,"skipped":0,"refused":4}'::JSONB, 'nothing of the private mail is stored');
SELECT pg_temp.m_assert((SELECT count(*) FROM platform_private.b2b_messages WHERE organization_id = pg_temp.m_org()) = 0
  AND NOT EXISTS (SELECT 1 FROM platform.audit_events a WHERE a.organization_id = pg_temp.m_org()
    AND a.after_state::TEXT LIKE '%PRIVATE%'), 'no row, no audit trace');

-- ---------------------------------------------------------------------------
-- 6. Partner letters: history is stored as history; a second sync changes nothing.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE m_hist AS SELECT ARRAY[
  pg_temp.m_letter('b1', '2026-02-01T08:00:00Z', 'evoadmissions@gmail.com', 'office@a.invalid', 'Offer', 'Our offer text'),
  pg_temp.m_letter('b2', '2026-02-03T09:00:00Z', 'office@a.invalid', 'evoadmissions@gmail.com', 'Re: Offer', 'Thank you, sounds good',
    '{"messageId":"<a-1@a.invalid>","attachments":["prices.pdf"]}')
] AS letters;
SELECT pg_temp.m_assert(pg_temp.m_store(VARIADIC (SELECT letters FROM m_hist)) = '{"stored":2,"linked":0,"skipped":0,"refused":0}',
  'both letters stored');
SELECT pg_temp.m_assert(pg_temp.m_store(VARIADIC (SELECT letters FROM m_hist)) = '{"stored":0,"linked":0,"skipped":2,"refused":0}',
  'a second sync adds nothing');
SELECT pg_temp.m_assert((pg_temp.m_row('b1')).direction = 'out' AND (pg_temp.m_row('b1')).status = 'sent'
  AND (pg_temp.m_row('b1')).sent_via = 'gmail' AND (pg_temp.m_row('b1')).imported AND (pg_temp.m_row('b1')).mailbox
  AND (pg_temp.m_row('b2')).direction = 'in' AND (pg_temp.m_row('b2')).status = 'received'
  AND (pg_temp.m_row('b2')).attachments = ARRAY['prices.pdf'], 'directions and names of attachments');
-- История не двигает этап и не запускает «не пишите».
SELECT pg_temp.m_assert((pg_temp.m_partner(501)).stage = 'contacted' AND NOT (pg_temp.m_partner(501)).do_not_contact,
  'history does not change the process');

-- ---------------------------------------------------------------------------
-- 7. The imported archive and the mailbox do not double a letter.
-- ---------------------------------------------------------------------------
SELECT pg_temp.m_assert(platform_private.b2b_import_partner(pg_temp.m_org(), jsonb_build_object('importKey', 'arch-b',
  'name', 'Partner B', 'kind', 'other', 'stage', 'found', 'answered', TRUE, 'messages', jsonb_build_array(
    jsonb_build_object('at', '2026-03-01T10:00:00+06:00', 'direction', 'in', 'subject', 'Partnership', 'body', 'Archive text',
      'from', 'hello@b.invalid', 'to', 'evoadmissions@gmail.com')))) ->> 'messagesAdded' = '1', 'the archive is imported');
SELECT pg_temp.m_assert(pg_temp.m_store(
  pg_temp.m_letter('c1', '2026-03-01T04:00:30Z', 'hello@b.invalid', 'evoadmissions@gmail.com', 'Partnership', 'Archive text, as Gmail sends it',
    '{"messageId":"<b-1@b.invalid>"}')) = '{"stored":0,"linked":1,"skipped":0,"refused":0}', 'same letter found by time and subject');
SELECT pg_temp.m_assert((SELECT count(*) FROM platform_private.b2b_messages WHERE partner_id = pg_temp.m_id(502)) = 1
  AND (pg_temp.m_row('c1')).body = 'Archive text' AND (pg_temp.m_row('c1')).mail_message_id = '<b-1@b.invalid>'
  AND NOT (pg_temp.m_row('c1')).mailbox, 'the archive row stays and gets its ids');
-- Повторная загрузка архива после синхронизации письмо из ящика не дублирует и не гасит «ждёт ответа».
SELECT pg_temp.m_store(pg_temp.m_letter('c2', '2026-03-05T04:00:00Z', 'hello@b.invalid', 'evoadmissions@gmail.com', 'Question',
  'Only in the mailbox'));
SELECT pg_temp.m_assert(platform_private.b2b_import_partner(pg_temp.m_org(), jsonb_build_object('importKey', 'arch-b',
  'name', 'Partner B', 'kind', 'other', 'stage', 'found', 'answered', TRUE, 'messages', jsonb_build_array(
    jsonb_build_object('at', '2026-03-05T04:00:10Z', 'direction', 'in', 'subject', 'Question', 'body', 'Only in the mailbox',
      'from', 'hello@b.invalid', 'to', 'evoadmissions@gmail.com')))) ->> 'messagesSkipped' = '1', 'the later export skips it');
SELECT pg_temp.m_assert((pg_temp.m_partner(502)).answered_through < TIMESTAMPTZ '2026-03-05T00:00:00Z',
  'an unanswered mailbox letter is not silenced by a re-import');

-- ---------------------------------------------------------------------------
-- 8. A new letter moves the partner on; bulk mail and quoted stop words do not.
-- ---------------------------------------------------------------------------
UPDATE platform_private.b2b_partners SET stage = 'contacted', next_reminder_on = CURRENT_DATE + 4 WHERE id = pg_temp.m_id(501);
SELECT pg_temp.m_assert(pg_temp.m_store(
  pg_temp.m_letter('d1', '2026-07-01T10:00:00Z', 'office@a.invalid', 'evoadmissions@gmail.com', 'News', 'Newsletter. Unsubscribe here.',
    '{"bulk":true}')) ->> 'stored' = '1', 'bulk mail is stored');
SELECT pg_temp.m_assert((pg_temp.m_partner(501)).stage = 'contacted' AND (pg_temp.m_partner(501)).next_reminder_on IS NOT NULL
  AND NOT (pg_temp.m_partner(501)).do_not_contact AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_thread(pg_temp.m_org(),
    pg_temp.m_id(501)) t WHERE t.body LIKE 'Newsletter%'), 'a newsletter moves nothing and is not in the process');
SELECT pg_temp.m_assert(pg_temp.m_store(pg_temp.m_letter('d2', '2026-07-02T10:00:00Z', 'office@a.invalid',
  'evoadmissions@gmail.com', 'Re: Offer', E'Interesting, call me.\n> Если не хотите писем, напишите «не пишите».',
  '{"ownText":"Interesting, call me."}')) ->> 'stored' = '1', 'a real reply');
SELECT pg_temp.m_assert((pg_temp.m_partner(501)).stage = 'replied' AND (pg_temp.m_partner(501)).next_reminder_on IS NULL
  AND NOT (pg_temp.m_partner(501)).do_not_contact, 'reply moves the stage; quoted stop words are not a stop');
SELECT pg_temp.m_store(pg_temp.m_letter('d3', '2026-07-03T10:00:00Z', 'office@a.invalid', 'evoadmissions@gmail.com', 'Re: Offer',
  'Please unsubscribe us.', '{"ownText":"Please unsubscribe us."}'));
SELECT pg_temp.m_assert((pg_temp.m_partner(501)).do_not_contact AND (pg_temp.m_partner(501)).do_not_contact_reason = 'asked',
  'the partner''s own stop words stop us');

-- A copy of someone else's letter that only mentions a partner in Cc is kept, but does not move the process.
UPDATE platform_private.b2b_partners SET stage = 'found' WHERE id = pg_temp.m_id(502);
SELECT pg_temp.m_assert(pg_temp.m_store(pg_temp.m_letter('d4', '2026-07-04T10:00:00Z', 'someone@else.invalid',
  'evoadmissions@gmail.com', 'Intro', 'Meet our friends', '{"cc":["hello@b.invalid"]}')) ->> 'stored' = '1', 'copy kept');
SELECT pg_temp.m_assert((pg_temp.m_partner(502)).stage = 'found', 'only the partner''s own address moves the stage');

-- ---------------------------------------------------------------------------
-- 9. A lost lease writes nothing; a finished pass records the position; an expired history asks for a full load.
-- ---------------------------------------------------------------------------
SELECT pg_temp.m_assert(pg_temp.m_svc(format('SELECT platform.b2b_gmail_store_v1(%L, %L, ''[]''::jsonb)', pg_temp.m_org(),
  pg_temp.m_rq())) ->> 'message' = 'b2b_gmail_lease_lost', 'a wrong lease is refused');
CREATE FUNCTION pg_temp.m_finish(p_result JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.m_svc(format('SELECT platform.b2b_gmail_sync_finish_v1(%L, %L, %L::jsonb)', pg_temp.m_org(),
    (SELECT lease FROM m_lease), p_result))
$$;
SELECT pg_temp.m_assert(pg_temp.m_finish('{"ok":true,"historyId":"1000","syncedAddresses":["office@a.invalid"],"pendingLoad":null}')
  ->> 'status' = 'ok', 'pass finished');
SELECT pg_temp.m_assert(pg_temp.m_claim() ->> 'historyId' = '1000', 'the next pass starts from the saved position');
SELECT pg_temp.m_assert(pg_temp.m_finish('{"ok":false,"errorCode":"history_expired","historyId":null,"pendingLoad":null}')
  ->> 'status' = 'ok', 'expired history recorded');
SELECT pg_temp.m_assert(pg_temp.m_claim() ->> 'historyId' IS NULL, 'the next pass loads everything again');
SELECT pg_temp.m_assert(pg_temp.m_finish('{"ok":false,"errorCode":"token_revoked","reconnect":true}') ->> 'status' = 'ok',
  'revoked token recorded');
SELECT pg_temp.m_assert(pg_temp.m_claim() ->> 'status' = 'reconnect', 'sync stops until an admin reconnects');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_status_v1(%L)', pg_temp.m_org()))
  ->> 'errorCode' = 'token_revoked', 'the admin sees why');
SELECT pg_temp.m_assert(pg_temp.m_connect(1, 'evoadmissions@gmail.com') ->> 'status' = 'connected', 'reconnected');

-- ---------------------------------------------------------------------------
-- 10. Sending: a person's click, exactly the text they saw, once.
-- ---------------------------------------------------------------------------
UPDATE platform_private.b2b_partners SET stage = 'qualified', do_not_contact = FALSE, do_not_contact_reason = NULL,
  stop_cleared_at = clock_timestamp(), answered_through = NULL WHERE id = pg_temp.m_id(501);
CREATE FUNCTION pg_temp.m_draft(p_partner INTEGER, p_kind TEXT, p_subject TEXT, p_body TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.m_as(1, format('SELECT platform.b2b_command_v1(%L, ''draft.save'', %L::jsonb, %L)', pg_temp.m_org(),
    jsonb_build_object('partnerId', pg_temp.m_id(p_partner), 'channel', 'email', 'kind', p_kind, 'subject', p_subject,
      'body', p_body), pg_temp.m_rq()));
  IF r ->> 'status' IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION 'draft.save: %', r; END IF;
  RETURN (SELECT m.id FROM platform_private.b2b_messages m WHERE m.partner_id = pg_temp.m_id(p_partner) AND m.status = 'draft');
END
$$;
CREATE FUNCTION pg_temp.m_begin(p_message UUID, p_to TEXT, p_subject TEXT, p_body TEXT, p_actor INTEGER DEFAULT 1)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.m_as(p_actor, format('SELECT platform.b2b_gmail_send_begin_v1(%L, %L, %L, %L, %L)', pg_temp.m_org(),
    p_message, p_to, p_subject, p_body))
$$;
CREATE FUNCTION pg_temp.m_end(p_message UUID, p_attempt TEXT, p_outcome TEXT, p_gmail TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE SQL AS $$
  SELECT pg_temp.m_as(1, format('SELECT platform.b2b_gmail_send_finish_v1(%L, %L, %L, %L, %L, %L)', pg_temp.m_org(),
    p_message, p_attempt, p_outcome, p_gmail, p_gmail))
$$;
CREATE TEMP TABLE m_send(id UUID, first JSONB);
GRANT SELECT ON m_send TO authenticated;
-- Последнее письмо партнёра — без ответа, значит это ответ.
INSERT INTO m_send(id) SELECT pg_temp.m_draft(501, 'reply', '', 'Здравствуйте! Вот условия.');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_send_options_v1(%L, %L)', pg_temp.m_org(),
  pg_temp.m_id(501))) = jsonb_build_object('connected', TRUE, 'addresses', '["office@a.invalid","second@a.invalid"]'::JSONB,
  'defaultTo', 'office@a.invalid', 'subject', 'Re: Offer', 'attempt', NULL, 'attemptTo', NULL, 'unconfirmed', '[]'::JSONB),
  'options name the last writer and the subject');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_send_options_v1(%L, %L)', pg_temp.m_org(),
  pg_temp.m_id(502))) -> 'unconfirmed' = '["found-by-agent@c.invalid"]'::JSONB,
  'an address added by the agent is offered only for confirmation');
SELECT pg_temp.m_assert(pg_temp.m_begin((SELECT id FROM m_send), 'office@a.invalid', 'Re: Offer', 'Здравствуйте!', 3) ->> 'error'
  = '42501', 'sales cannot send');
SELECT pg_temp.m_assert(pg_temp.m_begin((SELECT id FROM m_send), 'stranger@x.invalid', 'Re: Offer', 'Здравствуйте! Вот условия.')
  ->> 'reason' = 'no_address', 'only this partner''s addresses');
SELECT pg_temp.m_assert(pg_temp.m_begin((SELECT id FROM m_send), 'office@a.invalid', 'Re: Offer', 'Другой текст')
  ->> 'reason' = 'changed', 'a text the person did not see is refused');
SELECT pg_temp.m_assert((SELECT status FROM platform_private.b2b_messages WHERE id = (SELECT id FROM m_send)) = 'draft',
  'refusals approve nothing');
UPDATE m_send SET first = pg_temp.m_begin(id, 'office@a.invalid', 'Re: Offer', 'Здравствуйте! Вот условия.');
SELECT pg_temp.m_assert((SELECT first ->> 'status' = 'ok' AND first ->> 'subject' = 'Re: Offer' AND first ->> 'inReplyTo' IS NULL
  AND first ->> 'threadId' IS NOT NULL FROM m_send), 'the server gets what to send, in the same thread');
SELECT pg_temp.m_assert(pg_temp.m_begin((SELECT id FROM m_send), 'office@a.invalid', 'Re: Offer', 'Здравствуйте! Вот условия.')
  ->> 'reason' = 'sending', 'a second click does not send twice');
-- Изменить одобренный текст нельзя незаметно.
UPDATE platform_private.b2b_messages SET body = 'Подменённый текст' WHERE id = (SELECT id FROM m_send);
SELECT pg_temp.m_assert((SELECT status = 'draft' AND decided_at IS NULL FROM platform_private.b2b_messages
  WHERE id = (SELECT id FROM m_send)), 'editing an approved text cancels the approval');
UPDATE platform_private.b2b_messages SET body = 'Здравствуйте! Вот условия.' WHERE id = (SELECT id FROM m_send);
SELECT pg_temp.m_assert(pg_temp.m_end((SELECT id FROM m_send), (SELECT first ->> 'attempt' FROM m_send), 'failed')
  ->> 'status' = 'failed', 'Google refused: can be retried');
UPDATE m_send SET first = pg_temp.m_begin(id, 'second@a.invalid', 'Re: Offer', 'Здравствуйте! Вот условия.');
SELECT pg_temp.m_assert((SELECT first ->> 'status' = 'ok' AND first ->> 'to' = 'second@a.invalid' FROM m_send), 'retried');
SELECT pg_temp.m_assert(pg_temp.m_end((SELECT id FROM m_send), pg_temp.m_rq()::TEXT, 'sent', 'e1') ->> 'status' = 'stale',
  'another attempt cannot finish this one');
SELECT pg_temp.m_assert(pg_temp.m_end((SELECT id FROM m_send), (SELECT first ->> 'attempt' FROM m_send), 'sent', 'e1')
  ->> 'status' = 'sent', 'sent');
SELECT pg_temp.m_assert((pg_temp.m_row('e1')).status = 'sent' AND (pg_temp.m_row('e1')).sent_via = 'gmail'
  AND (pg_temp.m_row('e1')).recipients = 'second@a.invalid' AND NOT (pg_temp.m_row('e1')).imported,
  'the CRM row itself is the sent letter');
SELECT pg_temp.m_assert(COALESCE((pg_temp.m_row('e1')).subject, '') = '' AND (SELECT subject = 'Re: Offer'
  FROM platform_private.b2b_gmail_outbox WHERE message_id = (SELECT id FROM m_send)),
  'a partner''s subject is sent but not copied into the row the agent reads');
SELECT pg_temp.m_assert((pg_temp.m_partner(501)).next_reminder_on = (now() AT TIME ZONE 'Asia/Bishkek')::DATE + 4,
  'the reminder starts');
SELECT pg_temp.m_claim();
SELECT pg_temp.m_assert(pg_temp.m_store(pg_temp.m_letter('e1', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'evoadmissions@gmail.com', 'second@a.invalid', 'Re: Offer', 'Здравствуйте! Вот условия.'))
  = '{"stored":0,"linked":0,"skipped":1,"refused":0}', 'the sync does not double the sent letter');

-- Message-ID письма из CRM знает только ящик: синхронизация дописывает его, и напоминание уходит ответом на это письмо.
SAVEPOINT reminder;
INSERT INTO platform_private.b2b_partners (id, organization_id, name, name_key, kind, source, stage)
VALUES (pg_temp.m_id(505), pg_temp.m_org(), 'Partner E', platform_private.b2b_name_key('Partner E'), 'other', 'manual', 'found');
INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys, added_by_agent)
VALUES (pg_temp.m_org(), pg_temp.m_id(505), 'email', 'desk@e.invalid',
  platform_private.b2b_contact_keys('email', 'desk@e.invalid'), FALSE);
CREATE TEMP TABLE m_first(id UUID, first JSONB);
GRANT SELECT ON m_first TO authenticated;
INSERT INTO m_first(id) SELECT pg_temp.m_draft(505, 'offer', 'Programs of EVO', 'Здравствуйте! Предлагаем сотрудничество.');
UPDATE m_first SET first = pg_temp.m_begin(id, 'desk@e.invalid', 'Programs of EVO', 'Здравствуйте! Предлагаем сотрудничество.');
SELECT pg_temp.m_assert(pg_temp.m_end((SELECT id FROM m_first), (SELECT first ->> 'attempt' FROM m_first), 'sent', 'c505')
  ->> 'status' = 'sent', 'the first letter went out');
SELECT pg_temp.m_assert(pg_temp.m_store(pg_temp.m_letter('c505', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'evoadmissions@gmail.com', 'desk@e.invalid', 'Programs of EVO', 'Здравствуйте! Предлагаем сотрудничество.',
  '{"messageId":"<first@mail.gmail.invalid>"}')) ->> 'skipped' = '1', 'the sync sees the letter it already knows');
UPDATE platform_private.b2b_messages SET sent_at = now() - INTERVAL '5 days', decided_at = now() - INTERVAL '5 days',
  created_at = now() - INTERVAL '5 days' WHERE partner_id = pg_temp.m_id(505);
CREATE TEMP TABLE m_next(id UUID, first JSONB);
GRANT SELECT ON m_next TO authenticated;
INSERT INTO m_next(id) SELECT pg_temp.m_draft(505, 'reminder', 'Re: Programs of EVO', 'Напоминаем о нашем письме.');
UPDATE m_next SET first = pg_temp.m_begin(id, 'desk@e.invalid', 'Re: Programs of EVO', 'Напоминаем о нашем письме.');
SELECT pg_temp.m_assert((SELECT first ->> 'status' = 'ok' AND first ->> 'threadId' = 'c505'
  AND first ->> 'inReplyTo' = '<first@mail.gmail.invalid>' FROM m_next), 'the reminder answers the first letter');
ROLLBACK TO SAVEPOINT reminder;

-- ---------------------------------------------------------------------------
-- 11. Unknown outcome: never resent by itself; the mailbox tells the truth.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE m_send2(id UUID, first JSONB);
GRANT SELECT ON m_send2 TO authenticated;
INSERT INTO m_send2(id) SELECT pg_temp.m_draft(502, 'reply', 'Programs', 'Список программ во вложении на сайте.');
UPDATE m_send2 SET first = pg_temp.m_begin(id, 'hello@b.invalid', 'Programs', 'Список программ во вложении на сайте.');
SELECT pg_temp.m_assert((SELECT first ->> 'status' = 'ok' FROM m_send2), 'second letter started');
SELECT pg_temp.m_assert(pg_temp.m_end((SELECT id FROM m_send2), (SELECT first ->> 'attempt' FROM m_send2), 'unknown')
  ->> 'status' = 'unknown', 'the connection dropped');
SELECT pg_temp.m_assert(pg_temp.m_begin((SELECT id FROM m_send2), 'hello@b.invalid', 'Programs',
  'Список программ во вложении на сайте.') ->> 'reason' = 'unknown_outcome', 'no blind resend');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_send_options_v1(%L, %L)', pg_temp.m_org(),
  pg_temp.m_id(502))) ->> 'attemptTo' = 'hello@b.invalid', 'the card says where the doubtful letter went');
SELECT pg_temp.m_assert(pg_temp.m_store(pg_temp.m_letter('f1', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'evoadmissions@gmail.com', 'hello@b.invalid', 'Programs', 'Список программ во вложении на сайте.')) ->> 'linked' = '1',
  'found in Sent');
SELECT pg_temp.m_assert((SELECT status = 'sent' AND sent_via = 'gmail' AND gmail_message_id = 'f1'
  FROM platform_private.b2b_messages WHERE id = (SELECT id FROM m_send2))
  AND (SELECT state = 'sent' FROM platform_private.b2b_gmail_outbox WHERE message_id = (SELECT id FROM m_send2)),
  'the row becomes sent, once');

-- Письмо не нашлось после следующего прохода — можно повторить.
UPDATE platform_private.b2b_partners SET answered_through = NULL WHERE id = pg_temp.m_id(502);
SELECT pg_temp.m_store(pg_temp.m_letter('f2', to_char(now() AT TIME ZONE 'UTC' + INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'hello@b.invalid', 'evoadmissions@gmail.com', 'Programs', 'Ещё вопрос'));
CREATE TEMP TABLE m_send3(id UUID, first JSONB);
GRANT SELECT ON m_send3 TO authenticated;
INSERT INTO m_send3(id) SELECT pg_temp.m_draft(502, 'reply', 'Programs', 'Отвечаю на вопрос.');
UPDATE m_send3 SET first = pg_temp.m_begin(id, 'hello@b.invalid', 'Programs', 'Отвечаю на вопрос.');
SELECT pg_temp.m_end((SELECT id FROM m_send3), (SELECT first ->> 'attempt' FROM m_send3), 'unknown');
UPDATE platform_private.b2b_gmail_outbox SET started_at = clock_timestamp() - INTERVAL '10 minutes'
  WHERE message_id = (SELECT id FROM m_send3);
-- Адрес ещё не проверен целиком (его только что добавили): исход остаётся неизвестным.
SELECT pg_temp.m_claim();
SELECT pg_temp.m_assert(pg_temp.m_finish('{"ok":true,"historyId":"1001","syncedAddresses":["office@a.invalid"],"pendingLoad":null}')
  ->> 'status' = 'ok', 'a pass that has not searched the address yet');
SELECT pg_temp.m_assert((SELECT state = 'unknown' FROM platform_private.b2b_gmail_outbox
  WHERE message_id = (SELECT id FROM m_send3)), 'no verdict without a search');
SELECT pg_temp.m_claim();
SELECT pg_temp.m_assert(pg_temp.m_finish('{"ok":true,"historyId":"1001","syncedAddresses":["office@a.invalid","hello@b.invalid"],"pendingLoad":null}')
  ->> 'status' = 'ok', 'next pass');
SELECT pg_temp.m_assert((SELECT state = 'failed' FROM platform_private.b2b_gmail_outbox
  WHERE message_id = (SELECT id FROM m_send3)), 'not in the mailbox: safe to retry');

-- ---------------------------------------------------------------------------
-- 12. Что ловит независимая проверка: автоответы, метка попытки, чужое письмо с той же темой, отклонение во время
--     отправки, поздний «не пишите», неверные значения.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.b2b_partners (id, organization_id, name, name_key, kind, source, stage)
VALUES (pg_temp.m_id(503), pg_temp.m_org(), 'Partner C', platform_private.b2b_name_key('Partner C'), 'other', 'manual', 'contacted'),
  (pg_temp.m_id(504), pg_temp.m_org(), 'Partner D', platform_private.b2b_name_key('Partner D'), 'other', 'manual', 'contacted');
INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys, added_by_agent)
SELECT pg_temp.m_org(), pg_temp.m_id(n), 'email', v, platform_private.b2b_contact_keys('email', v), FALSE
FROM (VALUES (503, 'desk@c.invalid'), (504, 'desk@d.invalid')) AS c(n, v);
CREATE FUNCTION pg_temp.m_at(p_seconds INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char(now() AT TIME ZONE 'UTC' + make_interval(secs => p_seconds), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
CREATE FUNCTION pg_temp.m_message(p_id UUID) RETURNS platform_private.b2b_messages LANGUAGE SQL STABLE AS $$
  SELECT m.* FROM platform_private.b2b_messages m WHERE m.id = p_id
$$;

-- Автоответ нашего ящика не считается нашим письмом: ответить и предложить по-прежнему можно.
SELECT pg_temp.m_claim();
SELECT pg_temp.m_store(pg_temp.m_letter('a10', '2026-08-01T10:00:00Z', 'desk@c.invalid', 'evoadmissions@gmail.com', 'Hello', 'Question'));
SELECT pg_temp.m_store(pg_temp.m_letter('a11', '2026-08-01T10:01:00Z', 'evoadmissions@gmail.com', 'desk@c.invalid',
  'Out of office', 'We are away', '{"bulk":true}'));
SELECT pg_temp.m_assert(platform_private.b2b_refusal(pg_temp.m_org(), pg_temp.m_id(503), 'email', k, NULL) IS NULL,
  'our auto-reply does not block a ' || k) FROM unnest(ARRAY['reply', 'offer']) AS k;

-- Письмо из CRM находится по метке попытки, даже когда в ящике его текст замаскирован.
CREATE TEMP TABLE m_send4(id UUID, first JSONB);
GRANT SELECT ON m_send4 TO authenticated;
INSERT INTO m_send4(id) SELECT pg_temp.m_draft(503, 'reply', 'Access', 'Пароль: Qwerty12345 для входа на сайт.');
UPDATE m_send4 SET first = pg_temp.m_begin(id, 'desk@c.invalid', 'Access', 'Пароль: Qwerty12345 для входа на сайт.');
SELECT pg_temp.m_end((SELECT id FROM m_send4), (SELECT first ->> 'attempt' FROM m_send4), 'unknown');
SELECT pg_temp.m_assert(pg_temp.m_store(pg_temp.m_letter('a12', pg_temp.m_at(0), 'evoadmissions@gmail.com', 'desk@c.invalid',
  'Access', 'Пароль: [скрыто] для входа на сайт.', jsonb_build_object('attempt', (SELECT first ->> 'attempt' FROM m_send4))))
  ->> 'linked' = '1', 'found by the attempt mark');
SELECT pg_temp.m_assert((pg_temp.m_message((SELECT id FROM m_send4))).status = 'sent'
  AND (pg_temp.m_message((SELECT id FROM m_send4))).body = 'Пароль: Qwerty12345 для входа на сайт.', 'the sent text stays');

-- Неудачная отправка и другое письмо с той же темой: черновик не становится «отправленным», письмо сохраняется само.
SELECT pg_temp.m_store(pg_temp.m_letter('a13', pg_temp.m_at(2), 'desk@c.invalid', 'evoadmissions@gmail.com', 'More', 'More?'));
CREATE TEMP TABLE m_send5(id UUID, first JSONB);
GRANT SELECT ON m_send5 TO authenticated;
INSERT INTO m_send5(id) SELECT pg_temp.m_draft(503, 'reply', 'More', 'Первый вариант ответа по программам.');
UPDATE m_send5 SET first = pg_temp.m_begin(id, 'desk@c.invalid', 'More', 'Первый вариант ответа по программам.');
SELECT pg_temp.m_end((SELECT id FROM m_send5), (SELECT first ->> 'attempt' FROM m_send5), 'failed');
SELECT pg_temp.m_assert(pg_temp.m_store(pg_temp.m_letter('a14', pg_temp.m_at(1), 'evoadmissions@gmail.com', 'desk@c.invalid',
  'More', 'Совсем другое письмо, написанное в Gmail.')) ->> 'stored' = '1', 'another letter is stored on its own');
SELECT pg_temp.m_assert((pg_temp.m_message((SELECT id FROM m_send5))).status = 'approved', 'the draft is not claimed sent');

-- Отклонили (или «не пишите»), пока Gmail отправлял: письмо всё равно записано как отправленное.
UPDATE m_send5 SET first = pg_temp.m_begin(id, 'desk@c.invalid', 'More', 'Первый вариант ответа по программам.');
SELECT pg_temp.m_assert((SELECT first ->> 'status' = 'ok' FROM m_send5), 'retried after a refused send');
SELECT platform_private.b2b_apply_stop(pg_temp.m_org(), pg_temp.m_id(503), 'manual');
SELECT pg_temp.m_assert((pg_temp.m_message((SELECT id FROM m_send5))).status = 'discarded', 'the stop discards the draft');
SELECT pg_temp.m_assert(pg_temp.m_end((SELECT id FROM m_send5), (SELECT first ->> 'attempt' FROM m_send5), 'sent', 'a15')
  ->> 'status' = 'sent', 'Gmail had sent it');
SELECT pg_temp.m_assert((pg_temp.m_row('a15')).status = 'sent' AND (pg_temp.m_row('a15')).discard_reason IS NULL
  AND (pg_temp.m_row('a15')).id = (SELECT id FROM m_send5) AND (pg_temp.m_partner(503)).do_not_contact
  AND (pg_temp.m_partner(503)).next_reminder_on IS NULL, 'the truth is recorded, the stop stays');

-- «Не пишите» от партнёра действует, даже если после него мы уже отправили письмо.
SELECT pg_temp.m_store(pg_temp.m_letter('a16', '2026-08-10T10:00:00Z', 'evoadmissions@gmail.com', 'desk@d.invalid', 'News', 'Hi'));
SELECT pg_temp.m_store(pg_temp.m_letter('a17', '2026-08-09T10:00:00Z', 'desk@d.invalid', 'evoadmissions@gmail.com', 'Stop',
  'Please unsubscribe us.', '{"ownText":"Please unsubscribe us."}'));
SELECT pg_temp.m_assert((pg_temp.m_partner(504)).do_not_contact AND (pg_temp.m_partner(504)).stage = 'contacted',
  'a late stop still stops; nothing else moves');

-- Неверные значения отклоняются без текста строки; пустой замок ничего не пишет.
SELECT pg_temp.m_assert(pg_temp.m_end((SELECT id FROM m_send5), (SELECT first ->> 'attempt' FROM m_send5), 'sent', 'not-hex')
  = '{"error":"22023","message":"b2b_gmail_invalid"}', 'a bad id leaks nothing');
SELECT pg_temp.m_assert(pg_temp.m_svc(format('SELECT platform.b2b_gmail_store_v1(%L, NULL, ''[]''::jsonb)', pg_temp.m_org()))
  ->> 'message' = 'b2b_gmail_lease_lost', 'no lease, no writing');
SELECT pg_temp.m_assert(pg_temp.m_svc(format('SELECT platform.b2b_gmail_sync_finish_v1(%L, NULL, ''{"ok":true}''::jsonb)',
  pg_temp.m_org())) ->> 'status' = 'lease_lost', 'no lease, no finishing');
SELECT pg_temp.m_assert(pg_temp.m_finish('{"ok":false,"errorCode":"http_503"}') ->> 'status' = 'ok', 'an odd code is accepted');
SELECT pg_temp.m_assert((SELECT error_code = 'failed' FROM platform_private.b2b_gmail_accounts
  WHERE organization_id = pg_temp.m_org()), 'and stored as a known one');

-- ---------------------------------------------------------------------------
-- 13. «Отключить»: токен и загруженные из ящика письма удаляются, архив и письма из CRM остаются.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE m_before AS SELECT
  (SELECT count(*) FROM platform_private.b2b_messages WHERE organization_id = pg_temp.m_org() AND mailbox) AS mailbox,
  (SELECT count(*) FROM platform_private.b2b_messages WHERE organization_id = pg_temp.m_org() AND NOT mailbox) AS own;
GRANT SELECT ON m_before TO authenticated;
SELECT pg_temp.m_assert((SELECT mailbox > 5 AND own > 5 FROM m_before), 'there is something of both kinds');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_status_v1(%L)', pg_temp.m_org())) -> 'letters'
  = (SELECT to_jsonb(mailbox) FROM m_before), 'the admin is told how many letters will be deleted');
SELECT pg_temp.m_assert(pg_temp.m_as(3, format('SELECT platform.b2b_gmail_disconnect_v1(%L)', pg_temp.m_org())) ->> 'error'
  = '42501', 'sales cannot disconnect');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_disconnect_v1(%L)', pg_temp.m_org()))
  = (SELECT jsonb_build_object('status', 'disconnected', 'letters', mailbox) FROM m_before), 'the admin disconnects');
SELECT pg_temp.m_assert((SELECT token_ciphertext IS NULL AND state = 'disconnected' AND history_id IS NULL
  AND synced_addresses = '{}' AND pending_load IS NULL
  FROM platform_private.b2b_gmail_accounts WHERE organization_id = pg_temp.m_org()), 'the token and the position are gone');
SELECT pg_temp.m_assert((SELECT count(*) FROM platform_private.b2b_messages WHERE organization_id = pg_temp.m_org()
  AND mailbox) = 0 AND (SELECT count(*) FROM platform_private.b2b_messages WHERE organization_id = pg_temp.m_org())
  = (SELECT own FROM m_before), 'only the mailbox letters are deleted');
SELECT pg_temp.m_assert((SELECT body = 'Archive text' AND imported AND gmail_message_id IS NULL
  AND gmail_thread_id IS NULL AND mail_message_id IS NULL FROM platform_private.b2b_messages
  WHERE partner_id = pg_temp.m_id(502) AND subject = 'Partnership'), 'the archive letter stays as it was imported');
SELECT pg_temp.m_assert((SELECT status = 'sent' AND sent_via = 'gmail' AND body = 'Здравствуйте! Вот условия.'
  FROM platform_private.b2b_messages WHERE id = (SELECT id FROM m_send)), 'a letter sent from the CRM stays');
SELECT pg_temp.m_assert((pg_temp.m_partner(504)).do_not_contact, '«do not write» stays');
SELECT pg_temp.m_assert((SELECT after_state FROM platform.audit_events WHERE organization_id = pg_temp.m_org()
  AND action = 'b2b.gmail.disconnect' ORDER BY created_at DESC LIMIT 1)
  = (SELECT jsonb_build_object('lettersDeleted', mailbox) FROM m_before), 'the journal keeps the count, no text');
SELECT pg_temp.m_assert(pg_temp.m_as(1, format('SELECT platform.b2b_gmail_status_v1(%L)', pg_temp.m_org())) ->> 'state' = 'none'
  AND pg_temp.m_svc(format('SELECT platform.b2b_gmail_token_v1(%L)', pg_temp.m_org())) ->> 'status' = 'not_connected',
  'shown as not connected, no token to give');
SELECT pg_temp.m_assert(pg_temp.m_claim() ->> 'status' = 'not_connected', 'no more sync');
SELECT pg_temp.m_assert(pg_temp.m_begin((SELECT id FROM m_send3), 'hello@b.invalid', 'Programs', 'Отвечаю на вопрос.')
  ->> 'reason' = 'gmail_not_connected', 'no more sending');
-- Новое подключение грузит ящик целиком: письма возвращаются, «не пишите» из них действует, дата первого
-- подключения осталась.
SELECT pg_temp.m_assert(pg_temp.m_connect(1, 'evoadmissions@gmail.com') ->> 'status' = 'connected', 'connected again');
UPDATE platform_private.b2b_partners SET do_not_contact = FALSE, do_not_contact_reason = NULL WHERE id = pg_temp.m_id(504);
SELECT pg_temp.m_assert(pg_temp.m_claim() ->> 'historyId' IS NULL, 'a full load again');
SELECT pg_temp.m_assert(pg_temp.m_store(pg_temp.m_letter('a18', '2026-08-20T10:00:00Z', 'desk@d.invalid',
  'evoadmissions@gmail.com', 'Stop', 'Не пишите нам.', '{"ownText":"Не пишите нам."}')) ->> 'stored' = '1',
  'the letter comes back');
SELECT pg_temp.m_assert((pg_temp.m_partner(504)).do_not_contact, 'the stop from the gap is not lost');

-- Круг тех, кто работает с партнёрами, расширен (руководитель продаж): отвечать ему можно, настройки ящика — нет.
CREATE OR REPLACE FUNCTION platform_private.b2b_actor(p_organization_id UUID)
RETURNS TABLE(profile_id UUID, membership_id UUID, auth_user_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT a.profile_id, a.membership_id, a.auth_user_id FROM platform.current_actor_authority() AS a
  WHERE a.organization_id = p_organization_id
$f$;
SELECT pg_temp.m_assert(pg_temp.m_as(3, format('SELECT to_jsonb(platform.b2b_gmail_may_send_v1(%L))', pg_temp.m_org()))
  = 'true'::JSONB, 'whoever answers partners may send');
SELECT pg_temp.m_assert(pg_temp.m_as(3, format('SELECT platform.%s(%L%s)', c.f, pg_temp.m_org(), c.args)) ->> 'error'
  = '42501', c.f || ' stays admin-only')
FROM (VALUES ('b2b_gmail_status_v1', ''), ('b2b_gmail_disconnect_v1', ''),
  ('b2b_gmail_oauth_start_v1', format(', %L, %L', repeat('b', 64), repeat('v', 64))),
  ('b2b_gmail_oauth_take_v1', format(', %L', repeat('b', 64)))) AS c(f, args);

\echo B2B_GMAIL_SUITE_PASSED
ROLLBACK;
