\set ON_ERROR_STOP on
-- Boundary suite for migration 443 («Переписка»: поиск дела по тексту сообщения, владелец 11.12.2026). Runs right after 443 on
-- the real chain with its own synthetic organizations; every name and message is invented and the transaction is rolled back.
--
-- Proves:
--  1. contract: pg_trgm and the GIN index on lower(body) exist, one definer reader, empty search_path, EXECUTE for
--     authenticated only, five result keys (no full message body);
--  2. the index is usable by the reader's predicate (plan with sequential scans off names it);
--  3. behaviour: a match returns the case with its NEWEST matching message, newest case first, once each; the snippet holds
--     the match, has no line breaks and is at most 120 characters; case does not matter; `%` and `_` are plain characters;
--  4. scope: a curator finds only own cases, another curator only theirs, the Admin every case of the organization, closed
--     cases and another organization's cases never; a member without any permission finds nothing;
--  5. the queue argument narrows like the list's; invalid input (short, long, queue, limit) is 22023, the limit keeps the newest;
--  6. refusals: a student, anon and the service role.
BEGIN;

CREATE FUNCTION pg_temp.a443_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('44300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a443_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A443: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a443_t(p_minute INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL IMMUTABLE AS $$
  SELECT '2031-02-07 09:00:00+00'::TIMESTAMPTZ + p_minute * INTERVAL '1 minute'
$$;

SELECT 'A443_CASE_CHAT_MESSAGE_SEARCH_SUITE_START' AS a443_suite_marker;

-- ---------------------------------------------------------------------------
-- 1. Contract.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a443_assert((SELECT count(*) = 1 FROM pg_extension WHERE extname = 'pg_trgm'), 'pg_trgm is installed');
SELECT pg_temp.a443_assert((SELECT i.indisvalid AND pg_get_indexdef(i.indexrelid) ~ 'USING gin \(lower\(body\) \w+\.?gin_trgm_ops\)|USING gin \(lower\(body\) gin_trgm_ops\)'
  FROM pg_index i WHERE i.indexrelid = 'platform.case_chat_messages_body_trgm_idx'::regclass),
  'a valid GIN trigram index on lower(body)');
SELECT pg_temp.a443_assert((SELECT count(*) = 1 FROM pg_proc r JOIN pg_namespace n ON n.oid = r.pronamespace
    WHERE r.proname = 'staff_case_chat_message_search_v1' AND n.nspname IN ('platform', 'private')),
  'one reader');
SELECT pg_temp.a443_assert((SELECT r.prosecdef AND r.provolatile = 's' AND r.proconfig @> ARRAY['search_path=""']::TEXT[]
    AND pg_get_userbyid(r.proowner) = 'postgres' AND r.pronargs = 3 AND r.pronargdefaults = 2
    AND has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM aclexplode(r.proacl) a WHERE a.grantee = 0)
  FROM pg_proc r WHERE r.oid = 'platform.staff_case_chat_message_search_v1(text,text,integer)'::regprocedure),
  'a stable definer, empty search_path, EXECUTE for authenticated only (no PUBLIC, anon or service_role)');
SELECT pg_temp.a443_assert(
  (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, NULL), ',' ORDER BY a.ordinality)
   FROM unnest((SELECT proargnames FROM pg_proc WHERE oid = 'platform.staff_case_chat_message_search_v1(text,text,integer)'::regprocedure)[4:8],
               (SELECT proallargtypes FROM pg_proc WHERE oid = 'platform.staff_case_chat_message_search_v1(text,text,integer)'::regprocedure)[4:8])
     WITH ORDINALITY AS a(attname, atttypid, ordinality))
  = 'student_case_id:uuid,student_display_name:text,message_id:uuid,message_at:timestamp with time zone,snippet:text',
  'the five result keys and types: no full message body');

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 Admin (system), 2 curator A, 3 curator B, 4 student, 5 member without any permission.
-- Organization 2: 6 Admin. Cases: 501 curator A active, 502 curator B active, 503 curator A CLOSED, 504 curator A active and
-- «needs reply»; 601 in organization 2.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a443_actors(n INTEGER, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO a443_actors(n, org, coarse) VALUES
  (1, 1, 'admin'), (2, 1, 'curator'), (3, 1, 'curator'), (4, 1, 'student'), (5, 1, NULL), (6, 2, 'admin');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a443_id(1), 'A443 Fictional organization'),
  (pg_temp.a443_id(2), 'A443 Other fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a443_id(100 + n), 'a443-' || n || '@example.invalid', '{}'::JSONB FROM a443_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a443_id(200 + n), pg_temp.a443_id(100 + n), 'A443 Actor ' || n, 'active', 1 FROM a443_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a443_id(300 + a.n), pg_temp.a443_id(a.org), pg_temp.a443_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a443_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.a443_id(301), pg_temp.a443_id(306));

INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a443_id(401), pg_temp.a443_id(1), 'organization', pg_temp.a443_id(1), 1),
  (pg_temp.a443_id(402), pg_temp.a443_id(2), 'organization', pg_temp.a443_id(2), 1),
  (pg_temp.a443_id(410), pg_temp.a443_id(1), 'student_case', pg_temp.a443_id(501), 1),
  (pg_temp.a443_id(411), pg_temp.a443_id(1), 'student_case', pg_temp.a443_id(502), 1),
  (pg_temp.a443_id(412), pg_temp.a443_id(1), 'student_case', pg_temp.a443_id(503), 1),
  (pg_temp.a443_id(413), pg_temp.a443_id(1), 'student_case', pg_temp.a443_id(504), 1),
  (pg_temp.a443_id(414), pg_temp.a443_id(2), 'student_case', pg_temp.a443_id(601), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a443_id(1), pg_temp.a443_id(301), pg_temp.a443_id(401), 1, 1, TRUE, 'system', 'A443 synthetic organization scope', pg_temp.a443_id(601)),
  (pg_temp.a443_id(2), pg_temp.a443_id(306), pg_temp.a443_id(402), 1, 1, TRUE, 'system', 'A443 synthetic other organization scope', pg_temp.a443_id(602)),
  (pg_temp.a443_id(1), pg_temp.a443_id(302), pg_temp.a443_id(410), 1, 1, TRUE, 'system', 'A443 curator A case 501', pg_temp.a443_id(620)),
  (pg_temp.a443_id(1), pg_temp.a443_id(303), pg_temp.a443_id(411), 1, 1, TRUE, 'system', 'A443 curator B case 502', pg_temp.a443_id(621)),
  (pg_temp.a443_id(1), pg_temp.a443_id(302), pg_temp.a443_id(412), 1, 1, TRUE, 'system', 'A443 curator A case 503', pg_temp.a443_id(622)),
  (pg_temp.a443_id(1), pg_temp.a443_id(302), pg_temp.a443_id(413), 1, 1, TRUE, 'system', 'A443 curator A case 504', pg_temp.a443_id(623));

SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version)
SELECT pg_temp.a443_id(c.id), pg_temp.a443_id(c.org), pg_temp.a443_id(CASE WHEN c.org = 1 THEN 301 ELSE 306 END),
  pg_temp.a443_id(c.curator), 'synthetic:a443:' || c.id, c.name, 'CZ', 'Bachelor', 'documents',
  c.state::platform.student_case_state, clock_timestamp(),
  CASE WHEN c.state = 'closed' THEN clock_timestamp() END, pg_temp.a443_id(c.scope), 1
FROM (VALUES
  (501, 1, 302, 'Аружан Примерова', 'active', 410),
  (502, 1, 303, 'Тимур Образцов', 'active', 411),
  (503, 1, 302, 'Лейла Закрытова', 'closed', 412),
  (504, 1, 302, 'Айгерим Макетова', 'active', 413),
  (601, 2, 306, 'Другая Организация', 'active', 414)
) AS c(id, org, curator, name, state, scope);
SET LOCAL session_replication_role = origin;

-- Messages (as the table owner; the append-only trigger only blocks later updates). The texts:
--   501  min 1: «Хочу узнать про общежитие и визу»    min 30: «Спасибо,\nобщежитие нужно в сентябре»   min 5: a long text with MagicWord
--   502  min 20: «Общежитие рядом с университетом?»    min 10: «Скидка 100% на курс английского»    min 11: «номер_заказа 77»
--   503  min 35: «Общежитие закрытого дела» (closed)    504  min 40: «общежитие и выезд»    601 min 50: «Общежитие другой организации»
INSERT INTO platform.case_chat_messages(id, organization_id, student_case_id, author_membership_id, body, created_at)
SELECT pg_temp.a443_id(m.id), pg_temp.a443_id(m.org), pg_temp.a443_id(m.case_id), pg_temp.a443_id(m.author),
  m.body, pg_temp.a443_t(m.minute)
FROM (VALUES
  (801, 1, 501, 301, 'Хочу узнать про общежитие и визу', 1),
  (802, 1, 501, 301, E'Спасибо,\nобщежитие нужно в сентябре', 30),
  (803, 1, 501, 301, repeat('слово ', 40) || E'\n\n' || 'MagicWord' || repeat(' и ещё слова', 40), 5),
  (804, 1, 502, 301, 'Общежитие рядом с университетом?', 20),
  (805, 1, 502, 301, 'Скидка 100% на курс английского', 10),
  (806, 1, 502, 301, 'номер_заказа 77', 11),
  (807, 1, 503, 301, 'Общежитие закрытого дела', 35),
  (808, 1, 504, 301, 'общежитие и выезд', 40),
  (809, 2, 601, 306, 'Общежитие другой организации', 50)
) AS m(id, org, case_id, author, body, minute);
INSERT INTO platform.case_chat_threads(organization_id, student_case_id, await_state)
  VALUES (pg_temp.a443_id(1), pg_temp.a443_id(504), 'needs_reply')
  ON CONFLICT (organization_id, student_case_id) DO UPDATE SET await_state = 'needs_reply';

-- Curators read their own cases (case.read.full at own scope); granted through the role commands.
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a443_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a443_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a443_admin_setup \gset
GRANT EXECUTE ON FUNCTION pg_temp.a443_id(INTEGER) TO authenticated;
SET LOCAL request.jwt.claims TO :'a443_admin_setup';
SET LOCAL ROLE authenticated;
DO $a443_roles$
DECLARE published JSONB; bundle UUID; m INTEGER;
BEGIN
  PERFORM platform.staff_role_command(pg_temp.a443_id(1), pg_temp.a443_id(1101), 0, 'create',
    jsonb_build_object('label', 'A443 Case chat reader', 'description', 'Migration 443 synthetic role',
      'permissionKeys', '["case.read.full"]'::JSONB), 'A443 create role', pg_temp.a443_id(1181));
  published := platform.staff_role_publish(pg_temp.a443_id(1), pg_temp.a443_id(1101), 1,
    platform.staff_role_impact(pg_temp.a443_id(1), pg_temp.a443_id(1101), 1) ->> 'impactFingerprint',
    'A443 publish role', pg_temp.a443_id(1182));
  bundle := (published ->> 'bundleId')::UUID;
  FOR m IN SELECT unnest(ARRAY[302, 303]) LOOP
    PERFORM platform.staff_role_assignments_save(pg_temp.a443_id(1), pg_temp.a443_id(m), 1,
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a443_id(1101), 'scope',
        jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a443_id(1101), 'roleVersion', 2, 'bundleId', bundle, 'bundleVersion', 1)),
      'A443 grant case reading', pg_temp.a443_id(2000 + m));
  END LOOP;
END
$a443_roles$;
RESET ROLE;
UPDATE a443_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a443_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a443_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- The reader as one actor: a JSON array of result rows, or the SQLSTATE of the refusal.
CREATE FUNCTION pg_temp.a443_search(p_role TEXT, p_claims TEXT, p_query TEXT, p_await TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 20) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE result TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(hit) ORDER BY hit.ord), '[]'::JSONB)::TEXT INTO result
    FROM (SELECT s.*, row_number() OVER () AS ord
          FROM platform.staff_case_chat_message_search_v1(p_query, p_await, p_limit) AS s) AS hit;
  EXCEPTION WHEN OTHERS THEN
    result := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.a443_as(p_n INTEGER, p_query TEXT, p_await TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 20)
RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.a443_search('authenticated', (SELECT claims FROM a443_actors WHERE n = p_n), p_query, p_await, p_limit)
$$;
-- The case numbers (501, 502, ...) of an answer, in order.
CREATE FUNCTION pg_temp.a443_cases(p_json TEXT) RETURNS INTEGER[] LANGUAGE SQL AS $$
  SELECT array_agg(right(e ->> 'student_case_id', 12)::INTEGER ORDER BY ord)
  FROM jsonb_array_elements(p_json::JSONB) WITH ORDINALITY AS t(e, ord)
$$;

-- ---------------------------------------------------------------------------
-- 3. Behaviour (the Admin reads every active case of the organization).
-- ---------------------------------------------------------------------------
SELECT pg_temp.a443_as(1, 'общежитие') AS r_hostel \gset
SELECT pg_temp.a443_assert(pg_temp.a443_cases(:'r_hostel') = ARRAY[504, 501, 502],
  'a text match returns the active cases that contain it, the newest first, once each; the closed case and another organization stay out');
SELECT pg_temp.a443_assert((:'r_hostel'::JSONB -> 1 ->> 'message_id')::UUID = pg_temp.a443_id(802)
  AND (:'r_hostel'::JSONB -> 1 ->> 'message_at')::TIMESTAMPTZ = pg_temp.a443_t(30),
  'a case shows its NEWEST matching message and its time');
SELECT pg_temp.a443_assert((:'r_hostel'::JSONB -> 1 ->> 'snippet') = 'Спасибо, общежитие нужно в сентябре'
  AND (:'r_hostel'::JSONB -> 1 ->> 'student_display_name') = 'Аружан Примерова',
  'the snippet is the matching text with the line break collapsed; the student is named');
SELECT pg_temp.a443_assert(pg_temp.a443_cases(pg_temp.a443_as(1, 'ОБЩЕЖИТИЕ')) = ARRAY[504, 501, 502]
  AND pg_temp.a443_cases(pg_temp.a443_as(1, '  ОбЩеЖиТи  ')) = ARRAY[504, 501, 502],
  'the match ignores letter case and surrounding spaces');
SELECT pg_temp.a443_assert(pg_temp.a443_cases(pg_temp.a443_as(1, 'визу')) = ARRAY[501] AND pg_temp.a443_as(1, 'нет такого слова') = '[]',
  'a rarer word finds one case; no match is an empty answer');
SELECT pg_temp.a443_assert(pg_temp.a443_cases(pg_temp.a443_as(1, '100%')) = ARRAY[502]
  AND pg_temp.a443_cases(pg_temp.a443_as(1, 'номер_зак')) = ARRAY[502]
  AND pg_temp.a443_as(1, '%%%') = '[]' AND pg_temp.a443_as(1, '___') = '[]' AND pg_temp.a443_as(1, '\\\') = '[]',
  'LIKE wildcards and the escape character in the query are literal');
SELECT pg_temp.a443_as(1, 'magicword') AS r_magic \gset
SELECT pg_temp.a443_assert(pg_temp.a443_cases(:'r_magic') = ARRAY[501]
  AND length(:'r_magic'::JSONB -> 0 ->> 'snippet') <= 120
  AND (:'r_magic'::JSONB -> 0 ->> 'snippet') !~ E'[\\n\\r]'
  AND lower(:'r_magic'::JSONB -> 0 ->> 'snippet') LIKE '%magicword%'
  AND (:'r_magic'::JSONB -> 0 ->> 'snippet') LIKE '…%…',
  'a long message is cut to at most 120 characters around the match, without line breaks, with ellipses');
SELECT pg_temp.a443_assert(length(pg_temp.a443_as(1, 'и ещё слова')::JSONB -> 0 ->> 'snippet') <= 120,
  'a match in the tail still gives a snippet within 120 characters');

-- ---------------------------------------------------------------------------
-- 4. Scope.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a443_assert(pg_temp.a443_cases(pg_temp.a443_as(2, 'общежитие')) = ARRAY[504, 501],
  'curator A finds only their own active cases: not curator B''s, not their closed one');
SELECT pg_temp.a443_assert(pg_temp.a443_cases(pg_temp.a443_as(3, 'общежитие')) = ARRAY[502]
  AND pg_temp.a443_as(3, 'визу') = '[]' AND pg_temp.a443_as(3, 'MagicWord') = '[]',
  'curator B finds only their case; a word that is only in cases they cannot read finds nothing');
SELECT pg_temp.a443_assert(pg_temp.a443_as(5, 'общежитие') IN ('[]', '42501'),
  'a member without case.read.full finds nothing (or is refused)');
SELECT pg_temp.a443_assert(pg_temp.a443_cases(pg_temp.a443_as(6, 'общежитие')) = ARRAY[601]
  AND pg_temp.a443_as(6, 'визу') = '[]',
  'another organization''s Admin finds only that organization''s case, nothing of this one');

-- ---------------------------------------------------------------------------
-- 5. Queue argument, limits, invalid input.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a443_assert(pg_temp.a443_cases(pg_temp.a443_as(1, 'общежитие', 'needs_reply')) = ARRAY[504]
  AND pg_temp.a443_as(1, 'общежитие', 'awaiting_student') = '[]',
  'the queue argument narrows the answer like the list''s');
SELECT pg_temp.a443_assert(pg_temp.a443_as(1, 'общежитие', 'none') = '22023' AND pg_temp.a443_as(1, 'общежитие', 'whatever') = '22023',
  'a queue outside the two awaiting states is refused (22023)');
SELECT pg_temp.a443_assert(pg_temp.a443_as(1, 'ab') = '22023' AND pg_temp.a443_as(1, '  ab  ') = '22023'
  AND pg_temp.a443_as(1, '') = '22023' AND pg_temp.a443_as(1, NULL) = '22023'
  AND pg_temp.a443_as(1, repeat('я', 101)) = '22023',
  'a query shorter than 3 or longer than 100 characters is refused (22023)');
SELECT pg_temp.a443_assert(pg_temp.a443_as(1, repeat('я', 100)) = '[]' AND pg_temp.a443_cases(pg_temp.a443_as(1, 'виз')) = ARRAY[501],
  '100 characters and exactly 3 are accepted');
SELECT pg_temp.a443_assert(pg_temp.a443_as(1, 'общежитие', NULL, 0) = '22023' AND pg_temp.a443_as(1, 'общежитие', NULL, 51) = '22023'
  AND pg_temp.a443_as(1, 'общежитие', NULL, -1) = '22023',
  'a limit outside 1..50 is refused (22023)');
SELECT pg_temp.a443_assert(pg_temp.a443_cases(pg_temp.a443_as(1, 'общежитие', NULL, 1)) = ARRAY[504]
  AND jsonb_array_length(pg_temp.a443_as(1, 'общежитие', NULL, 50)::JSONB) = 3,
  'the limit keeps the newest cases');

-- ---------------------------------------------------------------------------
-- 6. Refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a443_assert(pg_temp.a443_as(4, 'общежитие') = '42501', 'a student is refused');
SELECT pg_temp.a443_assert(pg_temp.a443_search('anon', '{"role":"anon"}', 'общежитие') = '42501'
  AND pg_temp.a443_search('service_role', '{"role":"service_role"}', 'общежитие') = '42501',
  'anon and the service role are refused');

-- ---------------------------------------------------------------------------
-- 2. The index serves the predicate (a nine-row table would use a scan otherwise).
-- ---------------------------------------------------------------------------
SET LOCAL enable_seqscan = off;
SET LOCAL enable_indexscan = off;
DO $a443_plan$
DECLARE plan_line TEXT; plan_text TEXT := '';
BEGIN
  FOR plan_line IN EXECUTE $q$EXPLAIN SELECT m.student_case_id FROM platform.case_chat_messages m
    WHERE lower(m.body) LIKE '%общежитие%'$q$ LOOP
    plan_text := plan_text || plan_line || E'\n';
  END LOOP;
  IF plan_text NOT LIKE '%case_chat_messages_body_trgm_idx%' THEN
    RAISE EXCEPTION 'A443: the trigram index is not used: %', plan_text;
  END IF;
END
$a443_plan$;

SELECT 'A443_CASE_CHAT_MESSAGE_SEARCH_SUITE_PASSED' AS a443_suite_result;

ROLLBACK;
