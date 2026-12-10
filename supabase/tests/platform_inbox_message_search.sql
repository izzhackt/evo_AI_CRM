\set ON_ERROR_STOP on
-- Boundary suite for migration 430 («WhatsApp» в CRM: поиск чата по тексту сообщения, владелец 11.12.2026). Runs right after
-- 430 on the real chain with its own synthetic organizations; every number and message is invented and the transaction is
-- rolled back. Chats come from the REAL WAHA projection chain (verified event -> enqueue -> claim -> project -> finish).
--
-- Proves:
--  1. contract: pg_trgm and its GIN index on lower(body_text) exist, one reader per schema, definer/invoker split, empty
--     search_path, EXECUTE for authenticated only, six result keys;
--  2. the index is usable by the reader's predicate (plan with sequential scans off names it);
--  3. behaviour: a text match returns the chat with its NEWEST matching message, newest chat first; the snippet holds the
--     match, has no line breaks and is at most 120 characters; case does not matter; `%` and `_` are plain characters;
--  4. a member with a record scope on one chat gets only that chat, although others match too;
--  5. input limits: shorter than 3 or longer than 100 characters and a limit outside 1..50 are 22023; the limit and the
--     queue argument narrow the answer;
--  6. refusals: a member without communication.read.full, another organization's Admin (42501, reading nothing of this
--     organization), anon and the service role.
BEGIN;

DO $n430_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$n430_auth_role$;

CREATE FUNCTION pg_temp.n430_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('43000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n430_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N430: %', message; END IF;
END
$$;

SELECT 'N430_INBOX_MESSAGE_SEARCH_SUITE_START' AS n430_suite_marker;

-- ---------------------------------------------------------------------------
-- 1. Contract.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n430_assert((SELECT count(*) = 1 FROM pg_extension WHERE extname = 'pg_trgm'), 'pg_trgm is installed');
SELECT pg_temp.n430_assert((SELECT i.indisvalid AND pg_get_indexdef(i.indexrelid) ~ 'USING gin \(lower\(body_text\) \w+\.?gin_trgm_ops\)|USING gin \(lower\(body_text\) gin_trgm_ops\)'
  FROM pg_index i WHERE i.indexrelid = 'platform.communication_messages_body_trgm_idx'::regclass),
  'a valid GIN trigram index on lower(body_text)');
SELECT pg_temp.n430_assert((SELECT count(*) = 2 FROM pg_proc r JOIN pg_namespace n ON n.oid = r.pronamespace
    WHERE r.proname = 'staff_communication_message_search' AND n.nspname IN ('platform', 'private')),
  'one reader per schema');
SELECT pg_temp.n430_assert((SELECT r.prosecdef AND r.provolatile = 's' AND r.proconfig @> ARRAY['search_path=""']::TEXT[]
    AND pg_get_userbyid(r.proowner) = 'postgres' AND r.pronargs = 4 AND r.pronargdefaults = 2
    AND has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM aclexplode(r.proacl) a WHERE a.grantee = 0)
  FROM pg_proc r WHERE r.oid = 'private.staff_communication_message_search(uuid,text,integer,platform.communication_queue)'::regprocedure),
  'the private reader: a stable definer, empty search_path, EXECUTE for authenticated only');
SELECT pg_temp.n430_assert((SELECT NOT r.prosecdef AND r.provolatile = 's' AND r.proconfig @> ARRAY['search_path=""']::TEXT[]
    AND r.pronargs = 4 AND r.pronargdefaults = 2
    AND has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM aclexplode(r.proacl) a WHERE a.grantee = 0)
  FROM pg_proc r WHERE r.oid = 'platform.staff_communication_message_search(uuid,text,integer,platform.communication_queue)'::regprocedure),
  'the public reader: a stable invoker wrapper, empty search_path, EXECUTE for authenticated only');
SELECT pg_temp.n430_assert(
  (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, NULL), ',' ORDER BY a.ordinality)
   FROM unnest((SELECT proargnames FROM pg_proc WHERE oid = 'platform.staff_communication_message_search(uuid,text,integer,platform.communication_queue)'::regprocedure)[5:10],
               (SELECT proallargtypes FROM pg_proc WHERE oid = 'platform.staff_communication_message_search(uuid,text,integer,platform.communication_queue)'::regprocedure)[5:10])
     WITH ORDINALITY AS a(attname, atttypid, ordinality))
  = 'conversation_id:uuid,message_id:uuid,message_at:timestamp with time zone,subject:text,queue:platform.communication_queue,snippet:text',
  'the six result keys and types');

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 Admin (system; the intake owner), 2 a member without any permission, 3 a member who may read
-- ONE conversation. Organization 2: 5 Admin.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n430_actors(n INTEGER, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO n430_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (3, 1, NULL), (5, 2, 'admin');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n430_id(1), 'N430 Fictional organization'),
  (pg_temp.n430_id(2), 'N430 Other fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n430_id(100 + n), 'n430-' || n || '@example.invalid', '{}'::JSONB FROM n430_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n430_id(200 + n), pg_temp.n430_id(100 + n), 'N430 Actor ' || n, 'active', 1 FROM n430_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n430_id(300 + a.n), pg_temp.n430_id(a.org), pg_temp.n430_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM n430_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.n430_id(301), pg_temp.n430_id(305));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.n430_id(401), pg_temp.n430_id(1), 'organization', pg_temp.n430_id(1), 1),
  (pg_temp.n430_id(402), pg_temp.n430_id(2), 'organization', pg_temp.n430_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.n430_id(1), pg_temp.n430_id(301), pg_temp.n430_id(401), 1, 1, TRUE, 'system',
    'N430 synthetic organization scope', pg_temp.n430_id(601)),
  (pg_temp.n430_id(2), pg_temp.n430_id(305), pg_temp.n430_id(402), 1, 1, TRUE, 'system',
    'N430 synthetic other-organization scope', pg_temp.n430_id(602));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n430_id(101),
  'claims', jsonb_build_object('sub', pg_temp.n430_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS n430_admin_setup \gset

-- The live chain (as in the 259/260/266/278/279 suites). Every message is dated T + p_minute.
UPDATE pgmq.q_platform_work_v1 SET vt = pg_catalog.clock_timestamp() + INTERVAL '1 day'
  WHERE vt <= pg_catalog.clock_timestamp();
CREATE FUNCTION pg_temp.n430_t(p_minute INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL IMMUTABLE AS $$
  SELECT '2031-02-07 09:00:00+00'::TIMESTAMPTZ + p_minute * INTERVAL '1 minute'
$$;
CREATE FUNCTION pg_temp.n430_live(p_n INTEGER, p_minute INTEGER, p_payload JSONB) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE
  org CONSTANT UUID := pg_temp.n430_id(1);
  event_id CONSTANT UUID := pg_temp.n430_id(1000 + p_n);
  enq JSONB; claim JSONB; proj JSONB; fin JSONB; work UUID; attempt UUID;
BEGIN
  INSERT INTO platform_private.provider_webhook_events (id, organization_id, provider, provider_account_ref,
    provider_conversation_ref, provider_event_variant_ref, provider_request_id, waha_session_name, payload_id,
    event_type, provider_occurred_at, verification_status, raw_payload, verification_headers,
    verification_evidence_ref, payload_sha256, request_id)
  VALUES (event_id, org, 'waha', 'waha:crm_primary', NULL, NULL, 'n430-' || p_n, 'crm_primary',
    p_payload ->> 'id', 'message.any', pg_temp.n430_t(p_minute),
    'verified', jsonb_build_object('event', 'message.any', 'session', 'crm_primary', 'payload', p_payload),
    '{"hmac_verified":true}', 'synthetic:n430:' || p_n, lpad(to_hex(p_n + 430000), 64, '0'), pg_temp.n430_id(1500 + p_n));
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  enq := platform.enqueue_verified_webhook_work(org, event_id,
    encode(sha256(convert_to('n430-message.any-' || (p_payload ->> 'id'), 'UTF8')), 'hex'), 8, pg_temp.n430_id(2000 + p_n * 10 + 1));
  work := (enq ->> 'work_item_id')::UUID;
  claim := platform.claim_waha_webhook_work_item(org, work, 60, 'n430', pg_temp.n430_id(2000 + p_n * 10 + 2));
  attempt := (claim ->> 'attempt_id')::UUID;
  proj := platform.project_claimed_waha_event(org, work, attempt, pg_temp.n430_id(301), pg_temp.n430_id(2000 + p_n * 10 + 3));
  fin := platform.finish_waha_webhook_work(org, work, attempt, (proj ->> 'disposition')::platform.durable_work_finish_outcome,
    proj ->> 'error_code', proj ->> 'evidence_ref', NULL, pg_temp.n430_id(2000 + p_n * 10 + 4));
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN proj ->> 'disposition' = 'succeeded' AND fin ->> 'state' = 'succeeded';
END
$$;
CREATE FUNCTION pg_temp.n430_in(p_n INTEGER, p_chat TEXT, p_minute INTEGER, p_body TEXT) RETURNS BOOLEAN LANGUAGE SQL AS $$
  SELECT pg_temp.n430_live(p_n, p_minute, jsonb_build_object('id', 'n430-in-' || p_n, 'timestamp', 1788343200,
    'from', p_chat, 'fromMe', false, 'source', 'app', 'body', p_body, '_data', '{}'::JSONB))
$$;
CREATE FUNCTION pg_temp.n430_conv(p_chat TEXT) RETURNS UUID LANGUAGE SQL AS $$
  SELECT b.conversation_id FROM platform_private.waha_direct_chat_bindings b
  WHERE b.organization_id = pg_temp.n430_id(1) AND b.normalized_chat_id = p_chat
$$;

-- Three chats (synthetic numbers). Texts:
--   a  min 1:  «Хочу узнать про общежитие и визу»                     min 30: «Спасибо, общежитие нужно в сентябре»
--   b  min 10: «Скидка 100% на курс английского» (a `%`)              min 11: «номер_заказа 77» (an `_`)
--   c  min 20: «Общежитие рядом с университетом?»                       (the chat the record-scoped member may read)
--   d  min 40: a long text with line breaks and the word MagicWord in the middle
SELECT pg_temp.n430_in(1, '996700430001@c.us', 1, 'Хочу узнать про общежитие и визу') AS m1,
  pg_temp.n430_in(2, '996700430001@c.us', 30, E'Спасибо,\nобщежитие нужно в сентябре') AS m2,
  pg_temp.n430_in(3, '996700430002@c.us', 10, 'Скидка 100% на курс английского') AS m3,
  pg_temp.n430_in(4, '996700430002@c.us', 11, 'номер_заказа 77') AS m4,
  pg_temp.n430_in(5, '996700430003@c.us', 20, 'Общежитие рядом с университетом?') AS m5,
  pg_temp.n430_in(6, '996700430004@c.us', 40, repeat('слово ', 40) || E'\n\n' || 'MagicWord' || repeat(' и ещё слова', 40)) AS m6 \gset
SELECT pg_temp.n430_assert(:'m1'::BOOLEAN AND :'m2'::BOOLEAN AND :'m3'::BOOLEAN AND :'m4'::BOOLEAN AND :'m5'::BOOLEAN AND :'m6'::BOOLEAN,
  'fixture: four chats projected through the real WAHA chain');
SELECT pg_temp.n430_conv('996700430001@c.us') AS ca, pg_temp.n430_conv('996700430002@c.us') AS cb,
  pg_temp.n430_conv('996700430003@c.us') AS cc, pg_temp.n430_conv('996700430004@c.us') AS cd \gset
SELECT m.id AS ma_new FROM platform.communication_messages m
  WHERE m.conversation_id = :'ca' AND m.body_text LIKE 'Спасибо%' \gset

GRANT EXECUTE ON FUNCTION pg_temp.n430_id(INTEGER) TO authenticated;
-- A member who may read conversation c only (the Admin grants a record-scoped role).
SELECT set_config('n430.cc', :'cc', TRUE);
SET LOCAL request.jwt.claims TO :'n430_admin_setup';
SET LOCAL ROLE authenticated;
DO $n430_record$
DECLARE published JSONB; bundle UUID;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.n430_id(1), pg_temp.n430_id(1108), 0, 'create',
    jsonb_build_object('label', 'N430 WhatsApp one conversation', 'description', 'Migration 430 synthetic role',
      'permissionKeys', '["communication.read.full"]'::JSONB), 'N430 create role', pg_temp.n430_id(1181));
  published := platform.staff_role_publish(pg_temp.n430_id(1), pg_temp.n430_id(1108), 1,
    platform.staff_role_impact(pg_temp.n430_id(1), pg_temp.n430_id(1108), 1) ->> 'impactFingerprint',
    'N430 publish role', pg_temp.n430_id(1182));
  bundle := (published ->> 'bundleId')::UUID;
  PERFORM platform.staff_role_assignments_save(pg_temp.n430_id(1), pg_temp.n430_id(303), 1,
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.n430_id(1108), 'scope',
      jsonb_build_object('kind', 'record', 'key', current_setting('n430.cc'), 'resourceKind', 'conversation'))),
    jsonb_build_array(jsonb_build_object('roleId', pg_temp.n430_id(1108), 'roleVersion', 2, 'bundleId', bundle, 'bundleVersion', 1)),
    'N430 grant one conversation', pg_temp.n430_id(2303));
END
$n430_record$;
RESET ROLE;
UPDATE n430_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n430_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n430_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- The reader as one actor: a JSON array of result rows, or the SQLSTATE of the refusal.
CREATE FUNCTION pg_temp.n430_search(p_role TEXT, p_claims TEXT, p_org UUID, p_query TEXT,
  p_limit INTEGER DEFAULT NULL, p_queue platform.communication_queue DEFAULT NULL) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE result TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(hit) ORDER BY hit.ord), '[]'::JSONB)::TEXT INTO result
    FROM (SELECT s.*, row_number() OVER () AS ord
          FROM platform.staff_communication_message_search(p_org, p_query,
            COALESCE(p_limit, 20), p_queue) AS s) AS hit;
  EXCEPTION WHEN OTHERS THEN
    result := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.n430_admin(p_query TEXT, p_limit INTEGER DEFAULT NULL, p_queue platform.communication_queue DEFAULT NULL)
RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.n430_search('authenticated', (SELECT claims FROM n430_actors WHERE n = 1), pg_temp.n430_id(1), p_query, p_limit, p_queue)
$$;
CREATE FUNCTION pg_temp.n430_ids(p_json TEXT) RETURNS UUID[] LANGUAGE SQL AS $$
  SELECT array_agg((e ->> 'conversation_id')::UUID ORDER BY ord) FROM jsonb_array_elements(p_json::JSONB) WITH ORDINALITY AS t(e, ord)
$$;

-- ---------------------------------------------------------------------------
-- 3. Behaviour (the Admin reads every chat).
-- ---------------------------------------------------------------------------
-- «общежитие»: chats a (newest message min 30) and c (min 20) — newest chat first, a with its NEWEST message.
SELECT pg_temp.n430_admin('общежитие') AS r_hostel \gset
SELECT pg_temp.n430_assert(pg_temp.n430_ids(:'r_hostel') = ARRAY[:'ca', :'cc']::UUID[],
  'a text match returns the chats that contain it, the newest chat first, once each');
SELECT pg_temp.n430_assert((:'r_hostel'::JSONB -> 0 ->> 'message_id')::UUID = :'ma_new'::UUID
  AND (:'r_hostel'::JSONB -> 0 ->> 'message_at')::TIMESTAMPTZ = pg_temp.n430_t(30),
  'a chat shows its NEWEST matching message and its time');
SELECT pg_temp.n430_assert((:'r_hostel'::JSONB -> 0 ->> 'snippet') = 'Спасибо, общежитие нужно в сентябре',
  'the snippet is the matching text with the line break collapsed');
SELECT pg_temp.n430_assert((SELECT bool_and(e ->> 'queue' = 'sales') FROM jsonb_array_elements(:'r_hostel'::JSONB) e),
  'the rows carry the chat queue (kept for scope, not shown)');
-- Case does not matter.
SELECT pg_temp.n430_assert(pg_temp.n430_ids(pg_temp.n430_admin('ОБЩЕЖИТИЕ')) = ARRAY[:'ca', :'cc']::UUID[]
  AND pg_temp.n430_ids(pg_temp.n430_admin('  ОбЩеЖиТи  ')) = ARRAY[:'ca', :'cc']::UUID[],
  'the match ignores letter case and surrounding spaces');
-- A word of a chat that has only one hit.
SELECT pg_temp.n430_assert(pg_temp.n430_ids(pg_temp.n430_admin('визу')) = ARRAY[:'ca']::UUID[], 'a rarer word finds one chat');
SELECT pg_temp.n430_assert(pg_temp.n430_admin('нет такого слова') = '[]', 'no match is an empty answer');
-- `%` and `_` are plain characters.
SELECT pg_temp.n430_assert(pg_temp.n430_ids(pg_temp.n430_admin('100%')) = ARRAY[:'cb']::UUID[]
  AND pg_temp.n430_ids(pg_temp.n430_admin('номер_зак')) = ARRAY[:'cb']::UUID[]
  AND pg_temp.n430_admin('%%%') = '[]' AND pg_temp.n430_admin('___') = '[]' AND pg_temp.n430_admin('\\\') = '[]',
  'LIKE wildcards and the escape character in the query are literal');
-- Snippet: at most 120 characters, no line break, the match inside, ellipses on cut sides.
SELECT pg_temp.n430_admin('magicword') AS r_magic \gset
SELECT pg_temp.n430_assert(pg_temp.n430_ids(:'r_magic') = ARRAY[:'cd']::UUID[]
  AND length(:'r_magic'::JSONB -> 0 ->> 'snippet') <= 120
  AND (:'r_magic'::JSONB -> 0 ->> 'snippet') !~ E'[\\n\\r]'
  AND lower(:'r_magic'::JSONB -> 0 ->> 'snippet') LIKE '%magicword%'
  AND (:'r_magic'::JSONB -> 0 ->> 'snippet') LIKE '…%…',
  'a long message is cut to at most 120 characters around the match, without line breaks, with ellipses');
SELECT pg_temp.n430_assert(pg_temp.n430_ids(pg_temp.n430_admin('и ещё слова')) = ARRAY[:'cd']::UUID[]
  AND length(pg_temp.n430_admin('и ещё слова')::JSONB -> 0 ->> 'snippet') <= 120,
  'a match in the tail still gives a snippet within 120 characters');

-- ---------------------------------------------------------------------------
-- 5. Limits and the queue argument.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n430_assert(pg_temp.n430_admin('ab') = '22023' AND pg_temp.n430_admin('  ab  ') = '22023'
  AND pg_temp.n430_admin('') = '22023' AND pg_temp.n430_admin(NULL) = '22023'
  AND pg_temp.n430_admin(repeat('я', 101)) = '22023',
  'a query shorter than 3 or longer than 100 characters is refused (22023)');
SELECT pg_temp.n430_assert(pg_temp.n430_admin(repeat('я', 100)) = '[]' AND pg_temp.n430_ids(pg_temp.n430_admin('виз')) = ARRAY[:'ca']::UUID[],
  '100 characters and exactly 3 are accepted');
SELECT pg_temp.n430_assert(pg_temp.n430_admin('общежитие', 0) = '22023' AND pg_temp.n430_admin('общежитие', 51) = '22023'
  AND pg_temp.n430_admin('общежитие', -1) = '22023', 'a limit outside 1..50 is refused (22023)');
SELECT pg_temp.n430_assert(pg_temp.n430_ids(pg_temp.n430_admin('общежитие', 1)) = ARRAY[:'ca']::UUID[]
  AND jsonb_array_length(pg_temp.n430_admin('общежитие', 50)::JSONB) = 2,
  'the limit keeps the newest chats');
SELECT pg_temp.n430_assert(pg_temp.n430_admin('общежитие', NULL, 'curator') = '[]'
  AND pg_temp.n430_ids(pg_temp.n430_admin('общежитие', NULL, 'sales')) = ARRAY[:'ca', :'cc']::UUID[],
  'the queue argument narrows the answer like the list''s');

-- ---------------------------------------------------------------------------
-- 4. A record-scoped reader of chat c gets only c, though a matches too.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n430_search('authenticated', (SELECT claims FROM n430_actors WHERE n = 3), pg_temp.n430_id(1), 'общежитие') AS r_scoped \gset
SELECT pg_temp.n430_assert(pg_temp.n430_ids(:'r_scoped') = ARRAY[:'cc']::UUID[],
  'a record-scoped member finds only the chat granted to them; chats they cannot read stay out');
SELECT pg_temp.n430_assert(pg_temp.n430_search('authenticated', (SELECT claims FROM n430_actors WHERE n = 3), pg_temp.n430_id(1), 'визу') = '[]'
  AND pg_temp.n430_search('authenticated', (SELECT claims FROM n430_actors WHERE n = 3), pg_temp.n430_id(1), 'MagicWord') = '[]',
  'a word only in unreadable chats finds nothing');

-- ---------------------------------------------------------------------------
-- 6. Refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n430_assert(
  pg_temp.n430_search('authenticated', (SELECT claims FROM n430_actors WHERE n = 2), pg_temp.n430_id(1), 'общежитие') = '42501'
  AND pg_temp.n430_search('authenticated', (SELECT claims FROM n430_actors WHERE n = 5), pg_temp.n430_id(1), 'общежитие') = '42501'
  AND pg_temp.n430_search('authenticated', (SELECT claims FROM n430_actors WHERE n = 5), pg_temp.n430_id(2), 'общежитие') = '[]'
  AND pg_temp.n430_search('anon', '{"role":"anon"}', pg_temp.n430_id(1), 'общежитие') = '42501'
  AND pg_temp.n430_search('service_role', '{"role":"service_role"}', pg_temp.n430_id(1), 'общежитие') = '42501',
  'a member without communication.read.full, another organization''s Admin, anon and the service role are refused; another organization reads nothing of this one');

-- ---------------------------------------------------------------------------
-- 2. The index serves the predicate (a six-row table would use a scan otherwise).
-- ---------------------------------------------------------------------------
SET LOCAL enable_seqscan = off;
SET LOCAL enable_indexscan = off;
DO $n430_plan$
DECLARE plan_line TEXT; plan_text TEXT := '';
BEGIN
  FOR plan_line IN EXECUTE $q$EXPLAIN SELECT m.conversation_id FROM platform.communication_messages m
    WHERE lower(m.body_text) LIKE '%общежитие%'$q$ LOOP
    plan_text := plan_text || plan_line || E'\n';
  END LOOP;
  IF plan_text NOT LIKE '%communication_messages_body_trgm_idx%' THEN
    RAISE EXCEPTION 'N430: the trigram index is not used: %', plan_text;
  END IF;
END
$n430_plan$;

SELECT 'N430_INBOX_MESSAGE_SEARCH_SUITE_PASSED' AS n430_suite_result;

ROLLBACK;
