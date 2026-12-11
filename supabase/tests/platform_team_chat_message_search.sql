\set ON_ERROR_STOP on
-- Boundary suite for migration 435 («Командный чат»: поиск по тексту сообщений, владелец 11.12.2026). Runs right after 435 on
-- the real chain with its own synthetic organizations; every name and message is invented and the transaction is rolled back.
--
-- Proves:
--  1. contract: pg_trgm and its GIN index on lower(body) exist, one reader per schema, definer/invoker split, empty
--     search_path, EXECUTE for authenticated only, the six result keys;
--  2. the index is usable by the reader's predicate (plan with sequential scans off names it);
--  3. behaviour: a text match returns the newest messages first across the channels the member may read; the snippet holds
--     the match, has no line breaks and is at most 120 characters; case does not matter; `%` and `_` are plain characters;
--     the author is a short name («Имя Ф.»), the full name is returned beside it;
--  4. channel scope: Sales sees «Общий» and «Продажи» only, Admissions «Общий» and «Поступление» only, the Admin every
--     channel, a member with no chat role nothing; another organization's messages never appear;
--  5. input limits: shorter than 3 or longer than 100 characters and a limit outside 1..50 are 22023; the limit narrows;
--  6. refusals: another organization's Admin and a student (42501), anon and the service role.
BEGIN;

DO $n435_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$n435_auth_role$;

CREATE FUNCTION pg_temp.n435_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('43400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n435_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N435: %', message; END IF;
END
$$;

SELECT 'N435_TEAM_CHAT_MESSAGE_SEARCH_SUITE_START' AS n435_suite_marker;

-- ---------------------------------------------------------------------------
-- 1. Contract.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n435_assert((SELECT count(*) = 1 FROM pg_extension WHERE extname = 'pg_trgm'), 'pg_trgm is installed');
SELECT pg_temp.n435_assert((SELECT i.indisvalid AND pg_get_indexdef(i.indexrelid) ~ 'USING gin \(lower\(body\) \w+\.?gin_trgm_ops\)|USING gin \(lower\(body\) gin_trgm_ops\)'
  FROM pg_index i WHERE i.indexrelid = 'platform.team_chat_messages_body_trgm_idx'::regclass),
  'a valid GIN trigram index on lower(body)');
SELECT pg_temp.n435_assert((SELECT count(*) = 2 FROM pg_proc r JOIN pg_namespace n ON n.oid = r.pronamespace
    WHERE r.proname = 'team_chat_message_search' AND n.nspname IN ('platform', 'private')),
  'one reader per schema');
SELECT pg_temp.n435_assert((SELECT r.prosecdef AND r.provolatile = 's' AND r.proconfig @> ARRAY['search_path=""']::TEXT[]
    AND pg_get_userbyid(r.proowner) = 'postgres' AND r.pronargs = 3 AND r.pronargdefaults = 1
    AND has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM aclexplode(r.proacl) a WHERE a.grantee = 0)
  FROM pg_proc r WHERE r.oid = 'private.team_chat_message_search(uuid,text,integer)'::regprocedure),
  'the private reader: a stable definer, empty search_path, EXECUTE for authenticated only');
SELECT pg_temp.n435_assert((SELECT NOT r.prosecdef AND r.provolatile = 's' AND r.proconfig @> ARRAY['search_path=""']::TEXT[]
    AND r.pronargs = 3 AND r.pronargdefaults = 1
    AND has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM aclexplode(r.proacl) a WHERE a.grantee = 0)
  FROM pg_proc r WHERE r.oid = 'platform.team_chat_message_search(uuid,text,integer)'::regprocedure),
  'the public reader: a stable invoker wrapper, empty search_path, EXECUTE for authenticated only');
SELECT pg_temp.n435_assert(
  (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, NULL), ',' ORDER BY a.ordinality)
   FROM unnest((SELECT proargnames FROM pg_proc WHERE oid = 'platform.team_chat_message_search(uuid,text,integer)'::regprocedure)[4:9],
               (SELECT proallargtypes FROM pg_proc WHERE oid = 'platform.team_chat_message_search(uuid,text,integer)'::regprocedure)[4:9])
     WITH ORDINALITY AS a(attname, atttypid, ordinality))
  = 'message_id:uuid,channel_key:text,created_at:timestamp with time zone,author_short_name:text,author_name:text,snippet:text',
  'the six result keys and types');

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 Admin (system), 2 Sales «Айгерим Макетова» (Общий + Продажи), 3 Admissions «Тимур Образцов»
-- (Общий + Поступление), 4 a member with no chat role «Лейла (тест)», 5 a student. Organization 2: 6 Admin.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n435_actors(n INTEGER, org INTEGER, coarse platform.business_role, name TEXT, claims TEXT);
INSERT INTO n435_actors(n, org, coarse, name) VALUES
  (1, 1, 'admin', 'Админ'), (2, 1, NULL, 'Айгерим Макетова'), (3, 1, NULL, 'Тимур Образцов'),
  (4, 1, NULL, 'Лейла (тест)'), (5, 1, 'student', 'Студент Проверочный'), (6, 2, 'admin', 'Админ Другой');
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n435_id(1), 'N435 Fictional organization'),
  (pg_temp.n435_id(2), 'N435 Other fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n435_id(100 + n), 'n435-' || n || '@example.invalid', '{}'::JSONB FROM n435_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n435_id(200 + n), pg_temp.n435_id(100 + n), name, 'active', 1 FROM n435_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n435_id(300 + a.n), pg_temp.n435_id(a.org), pg_temp.n435_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM n435_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.n435_id(301), pg_temp.n435_id(306));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.n435_id(401), pg_temp.n435_id(1), 'organization', pg_temp.n435_id(1), 1),
  (pg_temp.n435_id(402), pg_temp.n435_id(2), 'organization', pg_temp.n435_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.n435_id(1), pg_temp.n435_id(301), pg_temp.n435_id(401), 1, 1, TRUE, 'system', 'N435 synthetic scope', pg_temp.n435_id(601)),
  (pg_temp.n435_id(2), pg_temp.n435_id(306), pg_temp.n435_id(402), 1, 1, TRUE, 'system', 'N435 synthetic other scope', pg_temp.n435_id(602));

-- Roles with the production keys of the «общие разделы» roles (173): Sales and Admissions.
CREATE TEMP TABLE n435_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO n435_roles VALUES
 (pg_temp.n435_id(1101), 'Sales chat', '["team.chat.general","team.chat.sales"]', 1110),
 (pg_temp.n435_id(1102), 'Admissions chat', '["team.chat.admissions","team.chat.general"]', 1120);
CREATE TEMP TABLE n435_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO n435_grants VALUES
 (302, pg_temp.n435_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.n435_id(1), 'resourceKind', NULL)),
 (303, pg_temp.n435_id(1102), jsonb_build_object('kind', 'organization', 'key', pg_temp.n435_id(1), 'resourceKind', NULL));
GRANT SELECT ON n435_roles, n435_grants TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n435_id(101),
  'claims', jsonb_build_object('sub', pg_temp.n435_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS n435_admin_setup \gset
GRANT EXECUTE ON FUNCTION pg_temp.n435_id(INTEGER) TO authenticated;
SET LOCAL request.jwt.claims TO :'n435_admin_setup';
SET LOCAL ROLE authenticated;
DO $n435_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM n435_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.n435_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'N435 ' || r.label, 'description', 'Migration 435 synthetic role',
        'permissionKeys', r.keys), 'N435 create role', pg_temp.n435_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.n435_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.n435_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'N435 publish role', pg_temp.n435_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM n435_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM n435_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.n435_id(1), pg_temp.n435_id(m), 1, items, bindings,
      'N435 grant roles', pg_temp.n435_id(2000 + m));
  END LOOP;
END
$n435_roles$;
RESET ROLE;
UPDATE n435_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n435_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n435_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- Messages (direct inserts by the owner; the team chat writes only through its own RPCs). Every message is dated T + minute.
CREATE FUNCTION pg_temp.n435_t(p_minute INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL IMMUTABLE AS $$
  SELECT '2031-02-07 09:00:00+00'::TIMESTAMPTZ + p_minute * INTERVAL '1 minute'
$$;
CREATE FUNCTION pg_temp.n435_msg(p_org INTEGER, p_channel TEXT, p_author INTEGER, p_minute INTEGER, p_body TEXT) RETURNS UUID LANGUAGE SQL AS $$
  INSERT INTO platform.team_chat_messages(organization_id, channel_key, author_membership_id, body, created_at)
  VALUES (pg_temp.n435_id(p_org), p_channel, pg_temp.n435_id(300 + p_author), p_body, pg_temp.n435_t(p_minute)) RETURNING id
$$;
--   general   min 1  (Айгерим): «Общежитие нужно в сентябре»      min 30 (Тимур): «Кто берёт\nобщежитие для группы?»
--   sales     min 10 (Айгерим): «Скидка 100% на курс; общежитие тоже»  min 11: «номер_заказа 77»
--   admissions min 20 (Тимур): «Общежитие: список документов у куратора»  min 40: a long text with line breaks and MagicWord
--   organization 2 general min 5: «общежитие в другой организации»
SELECT pg_temp.n435_msg(1, 'general', 2, 1, 'Общежитие нужно в сентябре') AS g1,
  pg_temp.n435_msg(1, 'general', 3, 30, E'Кто берёт\nобщежитие для группы?') AS g2,
  pg_temp.n435_msg(1, 'sales', 2, 10, 'Скидка 100% на курс; общежитие тоже') AS s1,
  pg_temp.n435_msg(1, 'sales', 2, 11, 'номер_заказа 77') AS s2,
  pg_temp.n435_msg(1, 'admissions', 3, 20, 'Общежитие: список документов у куратора') AS a1,
  pg_temp.n435_msg(1, 'admissions', 3, 40, repeat('слово ', 40) || E'\n\n' || 'MagicWord' || repeat(' и ещё слова', 40)) AS a2,
  pg_temp.n435_msg(2, 'general', 6, 5, 'общежитие в другой организации') AS o1 \gset

-- The reader as one actor: a JSON array of result rows, or the SQLSTATE of the refusal.
CREATE FUNCTION pg_temp.n435_search(p_role TEXT, p_claims TEXT, p_org UUID, p_query TEXT, p_limit INTEGER DEFAULT NULL) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE result TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(hit) ORDER BY hit.ord), '[]'::JSONB)::TEXT INTO result
    FROM (SELECT s.*, row_number() OVER () AS ord
          FROM platform.team_chat_message_search(p_org, p_query, COALESCE(p_limit, 20)) AS s) AS hit;
  EXCEPTION WHEN OTHERS THEN
    result := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.n435_as(p_n INTEGER, p_query TEXT, p_limit INTEGER DEFAULT NULL) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.n435_search('authenticated', (SELECT claims FROM n435_actors WHERE n = p_n), pg_temp.n435_id(CASE WHEN p_n = 6 THEN 2 ELSE 1 END), p_query, p_limit)
$$;
CREATE FUNCTION pg_temp.n435_ids(p_json TEXT) RETURNS UUID[] LANGUAGE SQL AS $$
  SELECT array_agg((e ->> 'message_id')::UUID ORDER BY ord) FROM jsonb_array_elements(p_json::JSONB) WITH ORDINALITY AS t(e, ord)
$$;

-- ---------------------------------------------------------------------------
-- 3. Behaviour (the Admin reads every channel of organization 1).
-- ---------------------------------------------------------------------------
SELECT pg_temp.n435_as(1, 'общежитие') AS r_hostel \gset
SELECT pg_temp.n435_assert(pg_temp.n435_ids(:'r_hostel') = ARRAY[:'g2', :'a1', :'s1', :'g1']::UUID[],
  'a text match returns the messages of every channel, the newest first, and nothing of another organization');
SELECT pg_temp.n435_assert((:'r_hostel'::JSONB -> 0 ->> 'channel_key') = 'general'
  AND (:'r_hostel'::JSONB -> 1 ->> 'channel_key') = 'admissions' AND (:'r_hostel'::JSONB -> 2 ->> 'channel_key') = 'sales'
  AND (:'r_hostel'::JSONB -> 0 ->> 'created_at')::TIMESTAMPTZ = pg_temp.n435_t(30),
  'each row carries its channel and its time');
SELECT pg_temp.n435_assert((:'r_hostel'::JSONB -> 0 ->> 'snippet') = 'Кто берёт общежитие для группы?',
  'the snippet is the matching text with the line break collapsed');
SELECT pg_temp.n435_assert((:'r_hostel'::JSONB -> 0 ->> 'author_short_name') = 'Тимур О.'
  AND (:'r_hostel'::JSONB -> 0 ->> 'author_name') = 'Тимур Образцов'
  AND (:'r_hostel'::JSONB -> 3 ->> 'author_short_name') = 'Айгерим М.',
  'the author is a short name «Имя Ф.» with the full name beside it');
-- A one-word name and a second part that is not a letter are not shortened.
SELECT pg_temp.n435_msg(1, 'general', 4, 50, 'Лейла пишет про общежитие') AS g3 \gset
SELECT pg_temp.n435_msg(1, 'general', 1, 51, 'Админ тоже про общежитие') AS g4 \gset
SELECT pg_temp.n435_as(1, 'пишет про') AS r_leila, pg_temp.n435_as(1, 'тоже про') AS r_admin \gset
SELECT pg_temp.n435_assert((:'r_leila'::JSONB -> 0 ->> 'author_short_name') = 'Лейла (тест)'
  AND (:'r_admin'::JSONB -> 0 ->> 'author_short_name') = 'Админ',
  'a name of one word, or with a second part that is not a letter, stays whole');
DELETE FROM platform.team_chat_messages WHERE id IN (:'g3'::UUID, :'g4'::UUID);
-- Case does not matter.
SELECT pg_temp.n435_assert(pg_temp.n435_ids(pg_temp.n435_as(1, 'ОБЩЕЖИТИЕ')) = ARRAY[:'g2', :'a1', :'s1', :'g1']::UUID[]
  AND pg_temp.n435_ids(pg_temp.n435_as(1, '  ОбЩеЖиТи  ')) = ARRAY[:'g2', :'a1', :'s1', :'g1']::UUID[],
  'the match ignores letter case and surrounding spaces');
SELECT pg_temp.n435_assert(pg_temp.n435_ids(pg_temp.n435_as(1, 'сентябре')) = ARRAY[:'g1']::UUID[], 'a rarer word finds one message');
SELECT pg_temp.n435_assert(pg_temp.n435_as(1, 'нет такого слова') = '[]', 'no match is an empty answer');
-- `%` and `_` are plain characters.
SELECT pg_temp.n435_assert(pg_temp.n435_ids(pg_temp.n435_as(1, '100%')) = ARRAY[:'s1']::UUID[]
  AND pg_temp.n435_ids(pg_temp.n435_as(1, 'номер_зак')) = ARRAY[:'s2']::UUID[]
  AND pg_temp.n435_as(1, '%%%') = '[]' AND pg_temp.n435_as(1, '___') = '[]' AND pg_temp.n435_as(1, '\\\') = '[]',
  'LIKE wildcards and the escape character in the query are literal');
-- Snippet: at most 120 characters, no line break, the match inside, ellipses on cut sides.
SELECT pg_temp.n435_as(1, 'magicword') AS r_magic \gset
SELECT pg_temp.n435_assert(pg_temp.n435_ids(:'r_magic') = ARRAY[:'a2']::UUID[]
  AND length(:'r_magic'::JSONB -> 0 ->> 'snippet') <= 120
  AND (:'r_magic'::JSONB -> 0 ->> 'snippet') !~ E'[\\n\\r]'
  AND lower(:'r_magic'::JSONB -> 0 ->> 'snippet') LIKE '%magicword%'
  AND (:'r_magic'::JSONB -> 0 ->> 'snippet') LIKE '…%…',
  'a long message is cut to at most 120 characters around the match, without line breaks, with ellipses');
SELECT pg_temp.n435_assert(pg_temp.n435_ids(pg_temp.n435_as(1, 'и ещё слова')) = ARRAY[:'a2']::UUID[]
  AND length(pg_temp.n435_as(1, 'и ещё слова')::JSONB -> 0 ->> 'snippet') <= 120,
  'a match in the tail still gives a snippet within 120 characters');

-- ---------------------------------------------------------------------------
-- 4. Channel scope.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n435_assert(pg_temp.n435_ids(pg_temp.n435_as(2, 'общежитие')) = ARRAY[:'g2', :'s1', :'g1']::UUID[],
  'Sales finds «Общий» and «Продажи», not «Поступление»');
SELECT pg_temp.n435_assert(pg_temp.n435_ids(pg_temp.n435_as(3, 'общежитие')) = ARRAY[:'g2', :'a1', :'g1']::UUID[],
  'Admissions finds «Общий» and «Поступление», not «Продажи»');
SELECT pg_temp.n435_assert(pg_temp.n435_as(2, 'magicword') = '[]' AND pg_temp.n435_as(3, '100%') = '[]',
  'a word only in a channel the member cannot read finds nothing');
SELECT pg_temp.n435_assert(pg_temp.n435_as(4, 'общежитие') = '[]',
  'a member with no chat role finds nothing (an empty answer, no channel is readable)');

-- ---------------------------------------------------------------------------
-- 5. Limits.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n435_assert(pg_temp.n435_as(1, 'ab') = '22023' AND pg_temp.n435_as(1, '  ab  ') = '22023'
  AND pg_temp.n435_as(1, '') = '22023' AND pg_temp.n435_as(1, NULL) = '22023'
  AND pg_temp.n435_as(1, repeat('я', 101)) = '22023',
  'a query shorter than 3 or longer than 100 characters is refused (22023)');
SELECT pg_temp.n435_assert(pg_temp.n435_as(1, repeat('я', 100)) = '[]' AND pg_temp.n435_ids(pg_temp.n435_as(1, 'сен')) = ARRAY[:'g1']::UUID[],
  '100 characters and exactly 3 are accepted');
SELECT pg_temp.n435_assert(pg_temp.n435_as(1, 'общежитие', 0) = '22023' AND pg_temp.n435_as(1, 'общежитие', 51) = '22023'
  AND pg_temp.n435_as(1, 'общежитие', -1) = '22023', 'a limit outside 1..50 is refused (22023)');
SELECT pg_temp.n435_assert(pg_temp.n435_ids(pg_temp.n435_as(1, 'общежитие', 1)) = ARRAY[:'g2']::UUID[]
  AND jsonb_array_length(pg_temp.n435_as(1, 'общежитие', 50)::JSONB) = 4,
  'the limit keeps the newest messages');

-- ---------------------------------------------------------------------------
-- 6. Refusals.
-- ---------------------------------------------------------------------------
SELECT pg_temp.n435_assert(
  pg_temp.n435_search('authenticated', (SELECT claims FROM n435_actors WHERE n = 6), pg_temp.n435_id(1), 'общежитие') = '42501'
  AND pg_temp.n435_search('authenticated', (SELECT claims FROM n435_actors WHERE n = 1), pg_temp.n435_id(2), 'общежитие') = '42501'
  AND pg_temp.n435_search('anon', '{"role":"anon"}', pg_temp.n435_id(1), 'общежитие') = '42501'
  AND pg_temp.n435_search('service_role', '{"role":"service_role"}', pg_temp.n435_id(1), 'общежитие') = '42501',
  'another organization''s Admin asking for this organization is refused (and this Admin for theirs), as are anon and the service role');
SELECT pg_temp.n435_assert(pg_temp.n435_ids(pg_temp.n435_as(6, 'общежитие')) = ARRAY[:'o1']::UUID[],
  'another organization''s Admin finds only their own message');
SELECT pg_temp.n435_assert(
  pg_temp.n435_search('authenticated', (SELECT claims FROM n435_actors WHERE n = 5), pg_temp.n435_id(1), 'общежитие') IN ('42501', '[]'),
  'a student gets no team chat message');

-- ---------------------------------------------------------------------------
-- 2. The index serves the predicate (a handful of rows would use a scan otherwise).
-- ---------------------------------------------------------------------------
SET LOCAL enable_seqscan = off;
SET LOCAL enable_indexscan = off;
DO $n435_plan$
DECLARE plan_line TEXT; plan_text TEXT := ''; other RECORD;
BEGIN
  -- Со стопкой строк планировщик берёт любой другой индекс таблицы; уберём их до отката, чтобы проверить именно этот.
  FOR other IN SELECT i.indexrelid::regclass AS name FROM pg_index i
    WHERE i.indrelid = 'platform.team_chat_messages'::regclass AND NOT i.indisprimary AND NOT i.indisunique
      AND i.indexrelid::regclass::text NOT LIKE '%team_chat_messages_body_trgm_idx' LOOP
    EXECUTE format('DROP INDEX %s', other.name);
  END LOOP;
  FOR plan_line IN EXECUTE $q$EXPLAIN SELECT m.id FROM platform.team_chat_messages m
    WHERE m.deleted_at IS NULL AND lower(m.body) LIKE '%общежитие%'$q$ LOOP
    plan_text := plan_text || plan_line || E'\n';
  END LOOP;
  IF plan_text NOT LIKE '%team_chat_messages_body_trgm_idx%' THEN
    RAISE EXCEPTION 'N435: the trigram index is not used: %', plan_text;
  END IF;
END
$n435_plan$;

SELECT 'N435_TEAM_CHAT_MESSAGE_SEARCH_SUITE_PASSED' AS n435_suite_result;

ROLLBACK;
