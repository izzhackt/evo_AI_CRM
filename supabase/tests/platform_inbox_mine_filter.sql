\set ON_ERROR_STOP on
-- Boundary suite for migration 440 «Мои» in the WhatsApp list. Runs on the real chain right after 440 inside one transaction that
-- is rolled back. Synthetic data only: no provider, no WhatsApp, no network, no real person or number.
--
-- Proves: «Мои» returns only chats whose responsible member is the caller (and never takes a membership from the arguments);
-- search, waiting-only, «Неотвеченные» order and the queue filter still apply; paging by the returned cursor is stable and
-- complete; the scan cap hands back a resume cursor instead of reading the whole table; no access, another organization, anon and
-- service_role are refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A440_INBOX_MINE_FILTER_SUITE_START

CREATE FUNCTION pg_temp.a440_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('44040000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a440_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A440: %', message; END IF;
END
$$;
-- The statement as another identity. The statement returns one JSONB; an error comes back as {"error": SQLSTATE}.
CREATE FUNCTION pg_temp.a440_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE a440_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a440_claims TO authenticated;
-- The rows of the page as a JSON array, in the order the function returned them.
CREATE FUNCTION pg_temp.a440_page(p_actor INTEGER, p_args TEXT, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a440_call('authenticated', (SELECT claims FROM a440_claims WHERE actor = p_actor),
    format('SELECT COALESCE(jsonb_agg(to_jsonb(p)), ''[]''::jsonb) FROM platform.staff_communication_mine_page(%L, %s) AS p',
      pg_temp.a440_id(p_org), p_args))
$$;
CREATE FUNCTION pg_temp.a440_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(p_result) = 'object' THEN p_result ->> 'error' END
$$;
-- Conversation numbers (the fixture index) of the real rows of a page, in order.
CREATE FUNCTION pg_temp.a440_nums(p_page JSONB) RETURNS INTEGER[] LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE result INTEGER[];
BEGIN
  IF jsonb_typeof(p_page) = 'object' THEN RAISE EXCEPTION 'A440: the call failed: %', p_page; END IF;
  SELECT COALESCE(array_agg(right(r ->> 'conversation_id', 12)::INTEGER - 5000 ORDER BY ord), ARRAY[]::INTEGER[]) INTO result
  FROM jsonb_array_elements(p_page) WITH ORDINALITY AS t(r, ord) WHERE r ->> 'conversation_id' IS NOT NULL;
  RETURN result;
END
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Org 1: actors 1 and 2 are system admins (both can read every chat), 3 is a curator without chat access.
-- Org 2: actor 4 admin. Org 3: actors 5 and 6 admins (the scan cap).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a440_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a440_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'admin', TRUE), (3, 1, 'curator', FALSE), (4, 2, 'admin', TRUE),
  (5, 3, 'admin', TRUE), (6, 3, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a440_id(1), 'A440 Fictional organization', 'active'), (pg_temp.a440_id(2), 'A440 Other fictional organization', 'active'),
  (pg_temp.a440_id(3), 'A440 Large fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a440_id(100 + n), 'a440-' || n || '@example.invalid', '{}'::JSONB FROM a440_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a440_id(200 + n), pg_temp.a440_id(100 + n), 'A440 Actor ' || n, 'active', 1 FROM a440_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin, created_at)
  SELECT pg_temp.a440_id(300 + a.n), pg_temp.a440_id(a.org), pg_temp.a440_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a440_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a440_id(401), pg_temp.a440_id(1), 'organization', pg_temp.a440_id(1), 1),
  (pg_temp.a440_id(402), pg_temp.a440_id(2), 'organization', pg_temp.a440_id(2), 1),
  (pg_temp.a440_id(403), pg_temp.a440_id(3), 'organization', pg_temp.a440_id(3), 1);
INSERT INTO a440_claims(actor, claims)
  SELECT n, jsonb_build_object('sub', pg_temp.a440_id(100 + n), 'role', 'authenticated',
    'platform_membership_id', pg_temp.a440_id(300 + n), 'platform_organization_id', pg_temp.a440_id(org))::TEXT FROM a440_actors;
-- Actor 1's session carrying actor 2's membership id: the database ties the membership to the signed-in user.
INSERT INTO a440_claims(actor, claims) VALUES (11, jsonb_build_object('sub', pg_temp.a440_id(101), 'role', 'authenticated',
  'platform_membership_id', pg_temp.a440_id(302), 'platform_organization_id', pg_temp.a440_id(1))::TEXT);

SET LOCAL session_replication_role = replica;

-- Org 1: 120 chats numbered 1..120. Actor 1 is responsible for the multiples of 4 (30 chats), actor 2 for the rest (90).
-- Every 5th chat is «curator», the rest «sales». The newest message of every 3rd chat is inbound (the client waits).
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name, phone, email)
  SELECT pg_temp.a440_id(5000 + n), pg_temp.a440_id(1), 'A440 Client ' || lpad(n::TEXT, 3, '0'), 'a440 client ' || lpad(n::TEXT, 3, '0'), NULL, NULL
  FROM generate_series(1, 120) n;
INSERT INTO platform.communication_conversations (id, organization_id, responsible_sales_membership_id, queue, student_case_id, current_curator_membership_id,
  subject, current_scope_id,
  current_scope_version, created_from_webhook_event_id, canonical_client_id, created_at, updated_at, sales_authority_source, waha_session_name,
  amocrm_account_id, amocrm_lead_id, amocrm_contact_id)
  SELECT pg_temp.a440_id(5000 + n), pg_temp.a440_id(1), pg_temp.a440_id(CASE WHEN n % 4 = 0 THEN 301 ELSE 302 END),
    CASE WHEN n % 5 = 0 THEN 'curator' ELSE 'sales' END::platform.communication_queue,
    CASE WHEN n % 5 = 0 THEN pg_temp.a440_id(7000 + n) END, CASE WHEN n % 5 = 0 THEN pg_temp.a440_id(303) END, 'A440 chat ' || n, pg_temp.a440_id(401), 1,
    pg_temp.a440_id(9000 + n), pg_temp.a440_id(5000 + n), TIMESTAMPTZ '2026-11-01 00:00:00+00' + n * INTERVAL '1 minute',
    TIMESTAMPTZ '2026-11-01 00:00:00+00' + n * INTERVAL '1 minute', CASE WHEN n % 5 = 0 THEN 'provider_linked' ELSE 'platform_intake' END, 'crm_primary',
    CASE WHEN n % 5 = 0 THEN 4290 END, CASE WHEN n % 5 = 0 THEN 429000 + n END, CASE WHEN n % 5 = 0 THEN 429500 + n END
  FROM generate_series(1, 120) n;
INSERT INTO platform.communication_messages (id, organization_id, conversation_id, sender_participant_id, direction, body_text, language,
  source_webhook_event_id, created_at, message_identity_source)
  SELECT pg_temp.a440_id(20000 + n), pg_temp.a440_id(1), pg_temp.a440_id(5000 + n), pg_temp.a440_id(9999),
    CASE WHEN n % 3 = 0 THEN 'inbound' ELSE 'outbound' END::platform.communication_direction, 'A440 message ' || n, 'ru',
    pg_temp.a440_id(9000 + n), TIMESTAMPTZ '2026-11-01 00:00:00+00' + n * INTERVAL '1 minute', 'private_waha_history_binding'
  FROM generate_series(1, 120) n;

-- Org 3: 2300 chats; only the OLDEST (number 1) belongs to actor 5, everything else to actor 6.
INSERT INTO platform.communication_conversations (id, organization_id, responsible_sales_membership_id, queue, subject, current_scope_id,
  current_scope_version, created_from_webhook_event_id, created_at, updated_at, sales_authority_source, waha_session_name)
  SELECT pg_temp.a440_id(100000 + n), pg_temp.a440_id(3), pg_temp.a440_id(CASE WHEN n = 1 THEN 305 ELSE 306 END), 'sales', 'A440 big chat ' || n,
    pg_temp.a440_id(403), 1, pg_temp.a440_id(200000 + n), TIMESTAMPTZ '2026-10-01 00:00:00+00' + n * INTERVAL '1 minute',
    TIMESTAMPTZ '2026-10-01 00:00:00+00' + n * INTERVAL '1 minute', 'platform_intake', 'crm_primary'
  FROM generate_series(1, 2300) n;

SET LOCAL session_replication_role = origin;

-- 1. «Мои» returns only the caller's chats; the other member sees the complement.
SELECT pg_temp.a440_page(1, '101') AS a440_p1 \gset
SELECT pg_temp.a440_page(2, '101') AS a440_p2 \gset
SELECT pg_temp.a440_assert(pg_temp.a440_nums(:'a440_p1') = (SELECT array_agg(n ORDER BY n DESC) FROM generate_series(1, 120) n WHERE n % 4 = 0 AND n % 5 <> 0),
  format('actor 1 gets exactly the 24 visible chats it is responsible for, newest first (got %s)', pg_temp.a440_nums(:'a440_p1')));
SELECT pg_temp.a440_assert(pg_temp.a440_nums(:'a440_p2') = (SELECT array_agg(n ORDER BY n DESC) FROM generate_series(1, 120) n WHERE n % 4 <> 0 AND n % 5 <> 0),
  'actor 2 gets exactly the other 72 visible chats');
SELECT pg_temp.a440_assert(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'a440_p1'::JSONB) r WHERE r ->> 'resume_conversation_id' IS NOT NULL),
  'no resume row when the scan finished');

-- 2. The caller cannot name another membership: there is no such argument, and the rows follow the session, not the call.
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_page(1, format('101, p_membership_id => %L', pg_temp.a440_id(302)))) = '42883',
  'a membership argument does not exist');
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_page(1, format('101, NULL, NULL, NULL, NULL, false, false, NULL, %L', pg_temp.a440_id(302)))) IS NOT NULL,
  'a ninth positional argument is refused');

SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_page(11, '101')) = '42501', 'a session that claims another member''s membership is refused');

-- 3. Search, waiting-only and the queue filter still apply inside «Мои».
SELECT pg_temp.a440_assert(pg_temp.a440_nums(pg_temp.a440_page(1, $$101, NULL, NULL, NULL, 'client 004'$$)) = ARRAY[4],
  'search finds the caller''s chat by the client name');
SELECT pg_temp.a440_assert(pg_temp.a440_nums(pg_temp.a440_page(1, $$101, NULL, NULL, NULL, 'client 005'$$)) = ARRAY[]::INTEGER[],
  'search does not reveal a chat of someone else');
SELECT pg_temp.a440_assert(pg_temp.a440_nums(pg_temp.a440_page(1, $$101, NULL, NULL, NULL, NULL, true$$))
  = (SELECT array_agg(n ORDER BY n DESC) FROM generate_series(1, 120) n WHERE n % 4 = 0 AND n % 3 = 0 AND n % 5 <> 0),
  'waiting-only keeps the caller''s chats whose client waits (multiples of 12)');
-- The «curator» chats are not in this actor's visible set (the existing visibility rule), so the filter leaves nothing; «sales» keeps the 24.
SELECT pg_temp.a440_assert(pg_temp.a440_nums(pg_temp.a440_page(1, $$101, NULL, NULL, 'curator'$$)) = ARRAY[]::INTEGER[], 'the queue filter applies: «curator» leaves nothing');
SELECT pg_temp.a440_assert(cardinality(pg_temp.a440_nums(pg_temp.a440_page(1, $$101, NULL, NULL, 'sales'$$))) = 24, 'and «sales» keeps the 24 visible chats');
-- «Неотвеченные»: waiting chats first, then the rest, each group newest first.
SELECT pg_temp.a440_page(1, $$101, NULL, NULL, NULL, NULL, false, true$$) AS a440_unans \gset
SELECT pg_temp.a440_assert(pg_temp.a440_nums(:'a440_unans')
  = (SELECT array_agg(n ORDER BY (n % 3 = 0) DESC, n DESC) FROM generate_series(1, 120) n WHERE n % 4 = 0 AND n % 5 <> 0),
  'unanswered-first puts the waiting chats of the caller before the rest');

-- 4. Paging is stable and complete: walk the pages by the cursor of the last row, in both orders.
CREATE FUNCTION pg_temp.a440_walk(p_actor INTEGER, p_unanswered BOOLEAN, p_size INTEGER) RETURNS INTEGER[] LANGUAGE plpgsql AS $$
DECLARE
  seen INTEGER[] := ARRAY[]::INTEGER[]; page JSONB; nums INTEGER[]; last_row JSONB; args TEXT; guard INTEGER := 0;
  cur_at TEXT := NULL; cur_id TEXT := NULL; cur_waiting TEXT := NULL;
BEGIN
  LOOP
    guard := guard + 1;
    IF guard > 50 THEN RAISE EXCEPTION 'A440: paging does not end'; END IF;
    args := format('%s, %s, %s, NULL, NULL, false, %s, %s', p_size, COALESCE(quote_literal(cur_at), 'NULL'), COALESCE(quote_literal(cur_id), 'NULL'),
      p_unanswered::TEXT, COALESCE(cur_waiting, 'NULL'));
    page := pg_temp.a440_page(p_actor, args);
    nums := pg_temp.a440_nums(page);
    EXIT WHEN cardinality(nums) = 0;
    seen := seen || nums;
    SELECT r INTO last_row FROM jsonb_array_elements(page) WITH ORDINALITY AS t(r, ord) WHERE r ->> 'conversation_id' IS NOT NULL ORDER BY ord DESC LIMIT 1;
    cur_at := last_row ->> 'sort_at';
    cur_id := last_row ->> 'conversation_id';
    cur_waiting := CASE WHEN p_unanswered THEN ((last_row ->> 'waiting_since') IS NOT NULL)::TEXT END;
  END LOOP;
  RETURN seen;
END
$$;
SELECT pg_temp.a440_assert(pg_temp.a440_walk(1, false, 7) = (SELECT array_agg(n ORDER BY n DESC) FROM generate_series(1, 120) n WHERE n % 4 = 0 AND n % 5 <> 0),
  'pages of 7 add up to the whole list, no gap, no repeat, same order');
SELECT pg_temp.a440_assert(pg_temp.a440_walk(1, true, 7) = pg_temp.a440_nums(:'a440_unans'),
  'pages of 7 in «Неотвеченные» add up to the same list as one big page');
SELECT pg_temp.a440_assert(pg_temp.a440_walk(2, false, 50) = pg_temp.a440_nums(:'a440_p2'), 'the other member pages the same way');

-- 5. The scan cap: actor 5's only chat is the oldest of 2300; one call reads at most 20 chunks (2020 chats), finds nothing and
-- returns a resume row; resuming from it finds the chat.
SELECT pg_temp.a440_page(5, '50', 3) AS a440_cap1 \gset
SELECT pg_temp.a440_assert(jsonb_array_length(:'a440_cap1'::JSONB) = 1 AND (:'a440_cap1'::JSONB -> 0 ->> 'conversation_id') IS NULL
    AND (:'a440_cap1'::JSONB -> 0 ->> 'resume_conversation_id') IS NOT NULL,
  'the cap returns one resume row and no chats');
SELECT pg_temp.a440_assert((:'a440_cap1'::JSONB -> 0 ->> 'resume_conversation_id')::UUID = pg_temp.a440_id(100000 + 2300 - 2019),
  'the resume cursor is the last scanned chat: exactly 2020 chats were read');
SELECT pg_temp.a440_page(5, format('50, %L, %L', :'a440_cap1'::JSONB -> 0 ->> 'resume_sort_at', :'a440_cap1'::JSONB -> 0 ->> 'resume_conversation_id'), 3) AS a440_cap2 \gset
SELECT pg_temp.a440_assert(jsonb_array_length(:'a440_cap2'::JSONB) = 1 AND (:'a440_cap2'::JSONB -> 0 ->> 'conversation_id')::UUID = pg_temp.a440_id(100001),
  'resuming from the cursor finds the oldest chat and ends');
SELECT pg_temp.a440_assert(cardinality(pg_temp.a440_nums(pg_temp.a440_page(6, '101', 3))) = 101, 'a member with many chats fills the page without hitting the cap');

-- 6. Access. A member without chat access, another organization, anon and service_role are refused.
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_page(3, '101')) = '42501', 'no chat access: refused');
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_page(4, '101', 1)) = '42501', 'an admin of another organization is refused');
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_page(1, '101', 2)) = '42501', 'the member is refused in an organization that is not theirs');
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_call('anon', '{"role":"anon"}',
  format('SELECT jsonb_agg(to_jsonb(p)) FROM platform.staff_communication_mine_page(%L, 101) AS p', pg_temp.a440_id(1)))) = '42501', 'anon is refused');
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_call('service_role', '{"role":"service_role"}',
  format('SELECT jsonb_agg(to_jsonb(p)) FROM platform.staff_communication_mine_page(%L, 101) AS p', pg_temp.a440_id(1)))) = '42501', 'service_role is refused');
-- The private function is granted like its 279 sibling (the invoker wrapper needs it) and checks access itself.
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_call('authenticated', (SELECT claims FROM a440_claims WHERE actor = 3),
  format('SELECT jsonb_agg(to_jsonb(p)) FROM private.staff_communication_mine_page(%L, 101) AS p', pg_temp.a440_id(1)))) = '42501',
  'the private function refuses a member without chat access too');
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_call('anon', '{"role":"anon"}',
  format('SELECT jsonb_agg(to_jsonb(p)) FROM private.staff_communication_mine_page(%L, 101) AS p', pg_temp.a440_id(1)))) = '42501',
  'the private function refuses anon');
SELECT pg_temp.a440_assert(pg_temp.a440_err(pg_temp.a440_page(1, '0')) = '22023' AND pg_temp.a440_err(pg_temp.a440_page(1, '102')) = '22023',
  'a page limit outside 1..101 is refused');
SELECT pg_temp.a440_assert(has_function_privilege('authenticated', 'platform.staff_communication_mine_page(uuid,integer,timestamptz,uuid,platform.communication_queue,text,boolean,boolean,boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'platform.staff_communication_mine_page(uuid,integer,timestamptz,uuid,platform.communication_queue,text,boolean,boolean,boolean)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'platform.staff_communication_mine_page(uuid,integer,timestamptz,uuid,platform.communication_queue,text,boolean,boolean,boolean)', 'EXECUTE'),
  'EXECUTE goes to authenticated only');

SELECT 'A440_INBOX_MINE_FILTER_SUITE_PASSED' AS a440_suite_marker;
ROLLBACK;
