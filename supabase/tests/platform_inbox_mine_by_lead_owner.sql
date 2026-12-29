\set ON_ERROR_STOP on
-- Boundary suite for migration 508 «Мои» by the lead's owner. Runs on the real chain right after 508 inside one transaction that
-- is rolled back. Synthetic data only: no provider, no WhatsApp, no network, no real person or number.
--
-- Proves: «Мои» holds the chats linked to a lead the caller leads, whoever the chat's intake owner is; reassigning the lead moves
-- the chat; a chat with no lead or an ownerless lead is nobody's; search, waiting-only, the queue filter, «Неотвеченные», paging
-- and the scan cap still work; a member who leads no chat gets an empty page without a resume row; access stays as it was.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A508_INBOX_MINE_BY_LEAD_SUITE_START

CREATE FUNCTION pg_temp.a508_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('50750700-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a508_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A508: %', message; END IF;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a508_id(INTEGER) TO authenticated;
-- The statement as another identity. The statement returns one JSONB; an error comes back as {"error": SQLSTATE}.
CREATE FUNCTION pg_temp.a508_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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

-- ---------------------------------------------------------------------------
-- People. 1 is the system admin the intake writes as the responsible member of every chat (325). 2, 3 and 4 work in sales with
-- the «own records» scope; 4 leads nothing. 5 has no right to read chats. Org 2: an admin of another organization. Org 3 (the
-- scan cap): 7 is the intake account, 8 leads the oldest chat, 9 the newest hundred, 10 leads nothing.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a508_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO a508_actors(n, org, coarse) VALUES
  (1, 1, 'admin'), (2, 1, NULL), (3, 1, NULL), (4, 1, NULL), (5, 1, NULL), (6, 2, 'admin'),
  (7, 3, 'admin'), (8, 3, NULL), (9, 3, NULL), (10, 3, NULL);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a508_id(1), 'A508 Fictional organization', 'active'), (pg_temp.a508_id(2), 'A508 Other fictional organization', 'active'),
  (pg_temp.a508_id(3), 'A508 Large fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a508_id(100 + n), 'a508-' || n || '@example.invalid', '{}'::JSONB FROM a508_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a508_id(200 + n), pg_temp.a508_id(100 + n), 'A508 Actor ' || n, 'active', 1 FROM a508_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a508_id(300 + a.n), pg_temp.a508_id(a.org), pg_temp.a508_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a508_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.a508_id(301), pg_temp.a508_id(306), pg_temp.a508_id(307));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a508_id(401), pg_temp.a508_id(1), 'organization', pg_temp.a508_id(1), 1),
  (pg_temp.a508_id(402), pg_temp.a508_id(2), 'organization', pg_temp.a508_id(2), 1),
  (pg_temp.a508_id(403), pg_temp.a508_id(3), 'organization', pg_temp.a508_id(3), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a508_id(1), pg_temp.a508_id(301), pg_temp.a508_id(401), 1, 1, TRUE, 'system', 'A508 synthetic scope', pg_temp.a508_id(601)),
  (pg_temp.a508_id(2), pg_temp.a508_id(306), pg_temp.a508_id(402), 1, 1, TRUE, 'system', 'A508 synthetic scope', pg_temp.a508_id(602)),
  (pg_temp.a508_id(3), pg_temp.a508_id(307), pg_temp.a508_id(403), 1, 1, TRUE, 'system', 'A508 synthetic scope', pg_temp.a508_id(603));

SET LOCAL session_replication_role = replica;

-- Org 1: chats 1..12, every one of them in the intake account's name. Lead owner by chat number: 1-5 and 12 -> actor 2, 6-7 -> actor 3,
-- 8 -> the intake account itself, 9 -> nobody, 10 has no lead at all, 11 -> actor 2 with a closed lead. Even chats wait for a reply.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, email)
  SELECT pg_temp.a508_id(6000 + n), pg_temp.a508_id(1), 'A508 Client ' || lpad(n::TEXT, 3, '0'), 'a508 client ' || lpad(n::TEXT, 3, '0'), NULL, NULL
  FROM generate_series(1, 12) n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  SELECT pg_temp.a508_id(7000 + n), pg_temp.a508_id(1), pg_temp.a508_id(6000 + n),
    CASE WHEN n IN (1, 2, 3, 4, 5, 11, 12) THEN pg_temp.a508_id(302) WHEN n IN (6, 7) THEN pg_temp.a508_id(303)
      WHEN n = 8 THEN pg_temp.a508_id(301) END,
    'new', 'whatsapp', CASE WHEN n = 11 THEN 'disqualified' ELSE 'open' END::platform.lead_lifecycle_state
  FROM generate_series(1, 12) n WHERE n <> 10;
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject, current_scope_id,
  current_scope_version, created_from_webhook_event_id, canonical_client_id, canonical_lead_id, created_at, updated_at,
  sales_authority_source, waha_session_name)
  SELECT pg_temp.a508_id(5000 + n), pg_temp.a508_id(1), pg_temp.a508_id(301), 'sales', 'A508 chat ' || n, pg_temp.a508_id(401), 1,
    pg_temp.a508_id(9000 + n), pg_temp.a508_id(6000 + n), CASE WHEN n <> 10 THEN pg_temp.a508_id(7000 + n) END,
    TIMESTAMPTZ '2026-11-01 00:00:00+00' + n * INTERVAL '1 minute', TIMESTAMPTZ '2026-11-01 00:00:00+00' + n * INTERVAL '1 minute',
    'platform_intake', 'crm_primary'
  FROM generate_series(1, 12) n;
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction, body_text, language,
  source_webhook_event_id, created_at, message_identity_source)
  SELECT pg_temp.a508_id(20000 + n), pg_temp.a508_id(1), pg_temp.a508_id(5000 + n), pg_temp.a508_id(9999),
    CASE WHEN n % 2 = 0 THEN 'inbound' ELSE 'outbound' END::platform.communication_direction, 'A508 message ' || n, 'ru',
    pg_temp.a508_id(9000 + n), TIMESTAMPTZ '2026-11-01 00:00:00+00' + n * INTERVAL '1 minute', 'private_waha_history_binding'
  FROM generate_series(1, 12) n;

-- Org 3: 2300 chats, all in the intake account's name; only the OLDEST (1) is on actor 8's lead, only the newest 101 on actor 9's.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, email)
  SELECT pg_temp.a508_id(600000 + n), pg_temp.a508_id(3), 'A508 Big client ' || n, 'a508 big client ' || n, NULL, NULL
  FROM generate_series(1, 2300) n WHERE n = 1 OR n > 2199;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  SELECT pg_temp.a508_id(700000 + n), pg_temp.a508_id(3), pg_temp.a508_id(600000 + n),
    pg_temp.a508_id(CASE WHEN n = 1 THEN 308 ELSE 309 END), 'new', 'whatsapp', 'open'
  FROM generate_series(1, 2300) n WHERE n = 1 OR n > 2199;
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject, current_scope_id,
  current_scope_version, created_from_webhook_event_id, canonical_client_id, canonical_lead_id, created_at, updated_at,
  sales_authority_source, waha_session_name)
  SELECT pg_temp.a508_id(100000 + n), pg_temp.a508_id(3), pg_temp.a508_id(307), 'sales', 'A508 big chat ' || n, pg_temp.a508_id(403), 1,
    pg_temp.a508_id(200000 + n), CASE WHEN n = 1 OR n > 2199 THEN pg_temp.a508_id(600000 + n) END,
    CASE WHEN n = 1 OR n > 2199 THEN pg_temp.a508_id(700000 + n) END,
    TIMESTAMPTZ '2026-10-01 00:00:00+00' + n * INTERVAL '1 minute', TIMESTAMPTZ '2026-10-01 00:00:00+00' + n * INTERVAL '1 minute',
    'platform_intake', 'crm_primary'
  FROM generate_series(1, 2300) n;

SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- The sales role, made and granted with the real commands of the staff section (as the system admin of each organization).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a508_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id;
GRANT SELECT ON a508_versions TO authenticated;
CREATE FUNCTION pg_temp.a508_grant_sales(p_org INTEGER, p_admin INTEGER, p_role INTEGER, VARIADIC p_members INTEGER[]) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE v_claims TEXT; published JSONB; v_member INTEGER; v_scope JSONB; v_version BIGINT;
BEGIN
  SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a508_id(100 + p_admin),
    'claims', jsonb_build_object('sub', pg_temp.a508_id(100 + p_admin), 'role', 'authenticated'))) -> 'claims')::TEXT INTO v_claims;
  PERFORM set_config('request.jwt.claims', v_claims, TRUE);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM platform.staff_role_command(pg_temp.a508_id(p_org), pg_temp.a508_id(p_role), 0, 'create',
    jsonb_build_object('label', 'A508 Sales ' || p_org, 'description', 'Migration 508 synthetic role', 'permissionKeys',
      '["client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","lead.sales.workflow.manage","sales.register.read","staff.task.read"]'::JSONB),
    'A508 create role', pg_temp.a508_id(p_role + 1));
  published := platform.staff_role_publish(pg_temp.a508_id(p_org), pg_temp.a508_id(p_role), 1,
    platform.staff_role_impact(pg_temp.a508_id(p_org), pg_temp.a508_id(p_role), 1) ->> 'impactFingerprint',
    'A508 publish role', pg_temp.a508_id(p_role + 2));
  FOREACH v_member IN ARRAY p_members LOOP
    SELECT access_version INTO v_version FROM a508_versions WHERE membership_id = pg_temp.a508_id(300 + v_member);
    v_scope := jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL);
    PERFORM platform.staff_role_assignments_save(pg_temp.a508_id(p_org), pg_temp.a508_id(300 + v_member), v_version,
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a508_id(p_role), 'scope', v_scope)),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a508_id(p_role), 'roleVersion', 2,
        'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'A508 grant role', pg_temp.a508_id(2000 + v_member));
  END LOOP;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', TRUE);
END
$$;
SELECT pg_temp.a508_grant_sales(1, 1, 1101, 2, 3, 4);
SELECT pg_temp.a508_grant_sales(3, 7, 1201, 8, 9, 10);
UPDATE a508_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a508_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a508_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- The rows of «Мои» as a JSON array, in the order the function returned them.
CREATE FUNCTION pg_temp.a508_page(p_actor INTEGER, p_args TEXT, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a508_call('authenticated', (SELECT claims FROM a508_actors WHERE n = p_actor),
    format('SELECT COALESCE(jsonb_agg(to_jsonb(p)), ''[]''::jsonb) FROM platform.staff_communication_mine_page(%L, %s) AS p',
      pg_temp.a508_id(p_org), p_args))
$$;
CREATE FUNCTION pg_temp.a508_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(p_result) = 'object' THEN p_result ->> 'error' END
$$;
-- Conversation numbers (the fixture index, p_base 5000 or 100000) of the real rows of a page, in order.
CREATE FUNCTION pg_temp.a508_nums(p_page JSONB, p_base INTEGER DEFAULT 5000) RETURNS INTEGER[] LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE result INTEGER[];
BEGIN
  IF jsonb_typeof(p_page) = 'object' THEN RAISE EXCEPTION 'A508: the call failed: %', p_page; END IF;
  SELECT COALESCE(array_agg(right(r ->> 'conversation_id', 12)::INTEGER - p_base ORDER BY ord), ARRAY[]::INTEGER[]) INTO result
  FROM jsonb_array_elements(p_page) WITH ORDINALITY AS t(r, ord) WHERE r ->> 'conversation_id' IS NOT NULL;
  RETURN result;
END
$$;

-- 1. The case on production: sales see every chat of the queue, and each chat is in the intake account's name.
SELECT pg_temp.a508_assert(jsonb_array_length(pg_temp.a508_call('authenticated', (SELECT claims FROM a508_actors WHERE n = 2),
  format('SELECT jsonb_agg(p.conversation_id) FROM platform.staff_communication_page(%L, 100) AS p', pg_temp.a508_id(1)))) = 12,
  'a salesperson reads all 12 chats of the sales queue');

-- 2. «Мои» is the chats of the caller's leads, newest first: a closed lead stays, the intake account gets only its own lead's chat.
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(2, '101')) = ARRAY[12, 11, 5, 4, 3, 2, 1],
  format('the seller of chats 1-5, 11 and 12 gets exactly them (got %s)', pg_temp.a508_nums(pg_temp.a508_page(2, '101'))));
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(3, '101')) = ARRAY[7, 6], 'the other seller gets chats 7 and 6');
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(1, '101')) = ARRAY[8],
  'the intake account is responsible for all 12 chats but only its own lead counts');
SELECT pg_temp.a508_assert(pg_temp.a508_page(4, '101') = '[]'::JSONB,
  'a seller who leads nothing gets an empty page, without a resume row');
SELECT pg_temp.a508_assert(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.a508_page(2, '101')) r
  WHERE r ->> 'resume_conversation_id' IS NOT NULL), 'no resume row when the scan finished');

-- 3. Search, waiting-only, the queue filter and «Неотвеченные» work inside «Мои».
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(2, $$101, NULL, NULL, NULL, 'client 004'$$)) = ARRAY[4],
  'search finds the seller''s own chat by the client name');
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(3, $$101, NULL, NULL, NULL, 'client 004'$$)) = ARRAY[]::INTEGER[],
  'search does not put someone else''s chat into «Мои»');
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(2, $$101, NULL, NULL, NULL, NULL, true$$)) = ARRAY[12, 4, 2],
  'waiting-only keeps the seller''s chats whose client waits');
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(2, $$101, NULL, NULL, 'curator'$$)) = ARRAY[]::INTEGER[],
  'the queue filter applies');
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(2, $$101, NULL, NULL, NULL, NULL, false, true$$))
  = ARRAY[12, 4, 2, 11, 5, 3, 1], 'unanswered-first puts the waiting chats of the seller first');

-- 4. Paging by the returned cursor is stable and complete, in both orders.
CREATE FUNCTION pg_temp.a508_walk(p_actor INTEGER, p_unanswered BOOLEAN, p_size INTEGER) RETURNS INTEGER[] LANGUAGE plpgsql AS $$
DECLARE
  seen INTEGER[] := ARRAY[]::INTEGER[]; page JSONB; nums INTEGER[]; last_row JSONB; args TEXT; guard INTEGER := 0;
  cur_at TEXT := NULL; cur_id TEXT := NULL; cur_waiting TEXT := NULL;
BEGIN
  LOOP
    guard := guard + 1;
    IF guard > 20 THEN RAISE EXCEPTION 'A508: paging does not end'; END IF;
    args := format('%s, %s, %s, NULL, NULL, false, %s, %s', p_size, COALESCE(quote_literal(cur_at), 'NULL'), COALESCE(quote_literal(cur_id), 'NULL'),
      p_unanswered::TEXT, COALESCE(cur_waiting, 'NULL'));
    page := pg_temp.a508_page(p_actor, args);
    nums := pg_temp.a508_nums(page);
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
SELECT pg_temp.a508_assert(pg_temp.a508_walk(2, FALSE, 2) = ARRAY[12, 11, 5, 4, 3, 2, 1], 'pages of 2 add up to the whole list');
SELECT pg_temp.a508_assert(pg_temp.a508_walk(2, TRUE, 2) = ARRAY[12, 4, 2, 11, 5, 3, 1], 'pages of 2 add up in «Неотвеченные» too');

-- 5. The lead decides: reassigning it moves the chat (the chat row is untouched), and a claimed ownerless lead appears.
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET current_owner_membership_id = pg_temp.a508_id(303) WHERE id = pg_temp.a508_id(7005);
UPDATE platform.leads SET current_owner_membership_id = pg_temp.a508_id(302) WHERE id = pg_temp.a508_id(7009);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(2, '101')) = ARRAY[12, 11, 9, 4, 3, 2, 1],
  'the reassigned chat 5 leaves and the claimed chat 9 comes');
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(3, '101')) = ARRAY[7, 6, 5], 'chat 5 is now the other seller''s');
SELECT pg_temp.a508_assert((SELECT responsible_sales_membership_id FROM platform.communication_conversations
  WHERE id = pg_temp.a508_id(5005)) = pg_temp.a508_id(301), 'the chat''s intake owner did not change');

-- 6. The scan cap. Actor 8's only chat is the oldest of 2300: one call reads at most 20 chunks (2020 chats), finds nothing and
-- returns a resume row; resuming finds the chat. Actor 9 fills a page; actor 10 and the intake account get nothing at all.
SELECT pg_temp.a508_page(8, '50', 3) AS a508_cap1 \gset
SELECT pg_temp.a508_assert(jsonb_array_length(:'a508_cap1'::JSONB) = 1 AND (:'a508_cap1'::JSONB -> 0 ->> 'conversation_id') IS NULL
    AND (:'a508_cap1'::JSONB -> 0 ->> 'resume_conversation_id') IS NOT NULL,
  'the cap returns one resume row and no chats');
SELECT pg_temp.a508_assert((:'a508_cap1'::JSONB -> 0 ->> 'resume_conversation_id')::UUID = pg_temp.a508_id(100000 + 2300 - 2019),
  'the resume cursor is the last scanned chat: exactly 2020 chats were read');
SELECT pg_temp.a508_page(8, format('50, %L, %L', :'a508_cap1'::JSONB -> 0 ->> 'resume_sort_at',
  :'a508_cap1'::JSONB -> 0 ->> 'resume_conversation_id'), 3) AS a508_cap2 \gset
SELECT pg_temp.a508_assert(pg_temp.a508_nums(:'a508_cap2'::JSONB, 100000) = ARRAY[1],
  'resuming from the cursor finds the oldest chat and ends');
SELECT pg_temp.a508_assert(pg_temp.a508_nums(pg_temp.a508_page(9, '101', 3), 100000)
  = (SELECT array_agg(n ORDER BY n DESC) FROM generate_series(2200, 2300) n), 'a seller with the newest hundred fills the page');
SELECT pg_temp.a508_assert(pg_temp.a508_page(10, '50', 3) = '[]'::JSONB, 'a seller without leads gets nothing, without a resume row');
SELECT pg_temp.a508_assert(pg_temp.a508_page(7, '50', 3) = '[]'::JSONB, 'being the intake owner of 2300 chats makes none of them «Мои»');

-- 7. Access is what it was: no chat right, another organization, anon and service_role are refused.
SELECT pg_temp.a508_assert(pg_temp.a508_err(pg_temp.a508_page(5, '101')) = '42501', 'no chat access: refused');
SELECT pg_temp.a508_assert(pg_temp.a508_err(pg_temp.a508_page(6, '101', 1)) = '42501', 'an admin of another organization is refused');
SELECT pg_temp.a508_assert(pg_temp.a508_err(pg_temp.a508_page(2, '101', 3)) = '42501', 'a seller is refused in an organization that is not theirs');
SELECT pg_temp.a508_assert(pg_temp.a508_err(pg_temp.a508_call('anon', '{"role":"anon"}',
  format('SELECT jsonb_agg(to_jsonb(p)) FROM platform.staff_communication_mine_page(%L, 101) AS p', pg_temp.a508_id(1)))) = '42501', 'anon is refused');
SELECT pg_temp.a508_assert(pg_temp.a508_err(pg_temp.a508_call('service_role', '{"role":"service_role"}',
  format('SELECT jsonb_agg(to_jsonb(p)) FROM platform.staff_communication_mine_page(%L, 101) AS p', pg_temp.a508_id(1)))) = '42501', 'service_role is refused');
SELECT pg_temp.a508_assert(pg_temp.a508_err(pg_temp.a508_page(2, '0')) = '22023' AND pg_temp.a508_err(pg_temp.a508_page(2, '102')) = '22023',
  'a page limit outside 1..101 is refused');
SELECT pg_temp.a508_assert(has_function_privilege('authenticated', 'platform.staff_communication_mine_page(uuid,integer,timestamptz,uuid,platform.communication_queue,text,boolean,boolean,boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'private.staff_communication_mine_page(uuid,integer,timestamptz,uuid,platform.communication_queue,text,boolean,boolean,boolean)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'private.staff_communication_mine_page(uuid,integer,timestamptz,uuid,platform.communication_queue,text,boolean,boolean,boolean)', 'EXECUTE'),
  'replacing the body kept EXECUTE for authenticated only');

SELECT 'A508_INBOX_MINE_BY_LEAD_SUITE_PASSED' AS a508_suite_marker;
ROLLBACK;
