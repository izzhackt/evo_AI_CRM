\set ON_ERROR_STOP on
-- Boundary suite for migration 396: company facts have no expiry (owner decision 04.12.2026). Runs on the real chain right
-- after 396 inside one transaction that is rolled back, with its own synthetic organization and members; sessions are the
-- real custom_access_token_hook claims. No provider, no Claude/Anthropic call, no real person, no production action.
--
-- Proves:
--  1. posture: the expiry column, its date check, the 381 seed and the dated JSON helper are gone; the staff functions are
--     still authenticated-only, the tool service_role-only, the helper nobody's;
--  2. the tool gives agents every active fact, however old its verification date; drafts, retired facts and another
--     organization never; a fact carries no `valid_until`;
--  3. the staff list carries no `validUntil` / `validity` / `daysLeft`, and `counts` is the number of active facts;
--  4. save: create and edit work without a date, `validUntil` in a patch is refused as an unknown key, an edited fact is
--     the one agents get, and the journal row carries no expiry.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A396_COMPANY_FACTS_NO_EXPIRY_SUITE_START

CREATE FUNCTION pg_temp.a396_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('39600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a396_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A396: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a396_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE a396_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a396_claims TO authenticated;
CREATE FUNCTION pg_temp.a396_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a396_call('authenticated', (SELECT claims FROM a396_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a396_list(p_actor INTEGER, p_prefix TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a396_staff(p_actor, format('SELECT platform.ai_company_facts_list_v1(%L, %L, %L)', pg_temp.a396_id(1), p_prefix, 'all'))
$$;
CREATE FUNCTION pg_temp.a396_save(p_actor INTEGER, p_fact UUID, p_patch TEXT, p_request UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a396_staff(p_actor, format('SELECT platform.ai_company_facts_save_v1(%L, %L, %L::jsonb, %L)',
    pg_temp.a396_id(1), p_fact, p_patch, p_request))
$$;
CREATE FUNCTION pg_temp.a396_tool(p_key TEXT, p_args TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a396_call('service_role', '{"role":"service_role"}',
    format('SELECT platform.ai_agent_tool_get_company_facts_v1(%L, %L, %L::jsonb)', pg_temp.a396_id(1), p_key, p_args))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a396_id(INTEGER) TO authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- Fixture: organization 1 (its Admin, actor 1) and organization 2 (its Admin, actor 2).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a396_actors(n INTEGER PRIMARY KEY, org INTEGER);
INSERT INTO a396_actors VALUES (1, 1), (2, 2);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a396_id(1), 'A396 Fictional organization', 'active'),
  (pg_temp.a396_id(2), 'A396 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a396_id(100 + n), 'a396-' || n || '@example.invalid', '{}'::JSONB FROM a396_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a396_id(200 + n), pg_temp.a396_id(100 + n), 'A396 Actor ' || n, 'active', 1 FROM a396_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a396_id(300 + a.n), pg_temp.a396_id(a.org), pg_temp.a396_id(200 + a.n), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a396_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a396_id(300 + n) FROM a396_actors);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a396_id(401), pg_temp.a396_id(1), 'organization', pg_temp.a396_id(1), 1),
  (pg_temp.a396_id(402), pg_temp.a396_id(2), 'organization', pg_temp.a396_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a396_id(1), pg_temp.a396_id(301), pg_temp.a396_id(401), 1, 1, TRUE, 'system', 'A396 synthetic scope', pg_temp.a396_id(601)),
  (pg_temp.a396_id(2), pg_temp.a396_id(302), pg_temp.a396_id(402), 1, 1, TRUE, 'system', 'A396 synthetic scope', pg_temp.a396_id(602));
INSERT INTO a396_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a396_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a396_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a396_actors a;
SELECT pg_temp.a396_assert(
  (SELECT count(*) = 2 AND bool_and(claims IS NOT NULL AND claims::JSONB ? 'platform_membership_id') FROM a396_claims),
  'fixture: both Admins got real hook claims');

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a396_assert(
  NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'platform_private.company_facts'::REGCLASS
    AND a.attname = 'valid_until' AND NOT a.attisdropped)
  AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'platform_private.company_facts'::REGCLASS
    AND c.conname = 'company_facts_dates_check')
  AND to_regprocedure('platform_private.company_facts_seed(uuid)') IS NULL
  AND to_regprocedure('platform_private.company_fact_json(platform_private.company_facts,date)') IS NULL
  AND to_regprocedure('platform_private.company_fact_json(platform_private.company_facts)') IS NOT NULL,
  'the expiry column, its date check, the 381 seed and the dated helper are gone');
SELECT pg_temp.a396_assert(
  (SELECT count(*) = 3 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'))
   FROM pg_proc p WHERE p.pronamespace = 'platform'::REGNAMESPACE AND p.proname LIKE 'ai\_company\_facts\_%')
  AND has_function_privilege('service_role', 'platform.ai_agent_tool_get_company_facts_v1(uuid,text,jsonb)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_agent_tool_get_company_facts_v1(uuid,text,jsonb)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.company_fact_json(platform_private.company_facts)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.company_fact_json(platform_private.company_facts)'::REGPROCEDURE, 'EXECUTE'),
  'the staff functions stay authenticated-only, the tool service_role-only, the helper nobody''s');

-- ---------------------------------------------------------------------------
-- 2. The tool: every active fact, however old.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, verified_at, status) VALUES
  (pg_temp.a396_id(1), 'old.price', 'Цена, проверенная давно', 'client', 'owner', DATE '2020-01-15', 'active'),
  (pg_temp.a396_id(1), 'old.rule', 'Правило для своих', 'internal', 'owner', DATE '2021-06-01', 'active'),
  (pg_temp.a396_id(1), 'old.draft', 'Черновик', 'client', 'owner', DATE '2020-01-15', 'draft'),
  (pg_temp.a396_id(1), 'old.retired', 'Снято', 'client', 'owner', DATE '2020-01-15', 'retired'),
  (pg_temp.a396_id(2), 'old.other', 'Чужая организация', 'client', 'owner', DATE '2020-01-15', 'active');
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a396_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.a396_id(1) AND key IN ('sales', 'curator-cn');
SELECT pg_temp.a396_assert(
  (SELECT string_agg(f ->> 'topic', ',' ORDER BY f ->> 'topic') = 'old.price,old.rule'
     FROM jsonb_array_elements(pg_temp.a396_tool('curator-cn', '{"topic_prefix":"old."}') -> 'facts') f)
  AND (SELECT string_agg(f ->> 'topic', ',' ORDER BY f ->> 'topic') = 'old.price'
     FROM jsonb_array_elements(pg_temp.a396_tool('sales', '{"topic_prefix":"old."}') -> 'facts') f)
  AND (SELECT f ->> 'verified_at' = '2020-01-15'
     FROM jsonb_array_elements(pg_temp.a396_tool('sales', '{"topic_prefix":"old."}') -> 'facts') f),
  'tool: a fact verified years ago is still given to agents; drafts, retired facts and another organization never');
SELECT pg_temp.a396_assert(
  (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(f) k)
      = ARRAY['audience', 'fact_id', 'source', 'statement', 'topic', 'verified_at'])
     FROM jsonb_array_elements(pg_temp.a396_tool('curator-cn', '{"topic_prefix":"old."}') -> 'facts') f)
  AND pg_temp.a396_tool('sales', '{"topic_prefix":"old."}') ?& ARRAY['facts', 'today', 'truncated']
  AND (pg_temp.a396_tool('sales', '{"valid_until":"2020-01-01"}') ->> 'error') = '22023',
  'tool: a fact is fact_id, topic, statement, audience, source and verified_at, with no valid_until');

-- ---------------------------------------------------------------------------
-- 3. The staff list.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a396_assert(
  (SELECT bool_and(NOT (f ?| ARRAY['validUntil', 'validity', 'daysLeft']) AND f ? 'verifiedAt')
     FROM jsonb_array_elements(pg_temp.a396_list(1, 'old.') -> 'facts') f)
  AND (SELECT count(*) = 4 FROM jsonb_array_elements(pg_temp.a396_list(1, 'old.') -> 'facts') f)
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(pg_temp.a396_list(1, 'old.') -> 'counts') k) = ARRAY['active']
  AND (pg_temp.a396_list(1, 'old.') -> 'counts' ->> 'active')::INTEGER
    = (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a396_id(1) AND status = 'active')
  AND (pg_temp.a396_list(1, 'old.') ->> 'today') = platform_private.company_facts_today()::TEXT,
  'list: facts carry no expiry keys and counts is the number of active facts');

-- ---------------------------------------------------------------------------
-- 4. Save without a date; `validUntil` is an unknown key.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a396_assert(
  (pg_temp.a396_save(1, NULL, '{"topic":"new.fact","audience":"client","statementRu":"Новый факт","markVerified":true,"validUntil":"2099-01-01"}',
     pg_temp.a396_id(7001)) ->> 'message') = 'company_fact_invalid_patch'
  AND (pg_temp.a396_save(1, NULL, '{"topic":"new.fact","audience":"client","statementRu":"Новый факт","markVerified":true,"validUntil":null}',
     pg_temp.a396_id(7002)) ->> 'error') = '22023'
  AND NOT EXISTS (SELECT 1 FROM platform_private.company_facts WHERE topic = 'new.fact'),
  'save: validUntil, even null, is refused as an unknown key and writes nothing');
SELECT pg_temp.a396_save(1, NULL, '{"topic":"new.fact","audience":"client","statementRu":"Новый факт","markVerified":true}',
  pg_temp.a396_id(7003)) ->> 'factId' AS a396_new \gset
SELECT id AS a396_old_price FROM platform_private.company_facts WHERE organization_id = pg_temp.a396_id(1) AND topic = 'old.price' \gset
SELECT pg_temp.a396_save(1, :'a396_old_price', '{"statementRu":"Цена, исправленная сегодня","markVerified":true}',
  pg_temp.a396_id(7004)) ->> 'factId' AS a396_edited \gset
SELECT pg_temp.a396_assert(
  :'a396_new'::UUID IS NOT NULL AND :'a396_edited'::UUID IS NOT NULL
  AND (SELECT string_agg(f ->> 'statement', '|' ORDER BY f ->> 'topic') = '{"ru": "Новый факт"}|{"ru": "Цена, исправленная сегодня"}'
     FROM jsonb_array_elements((pg_temp.a396_tool('sales', '{"topic_prefix":"new."}') -> 'facts')
       || (pg_temp.a396_tool('sales', '{"topic_prefix":"old.price"}') -> 'facts')) f)
  AND (SELECT status = 'retired' FROM platform_private.company_facts WHERE id = :'a396_old_price'::UUID)
  AND (SELECT verified_at = platform_private.company_facts_today() FROM platform_private.company_facts WHERE id = :'a396_edited'::UUID),
  'save: create and edit work without a date, and agents get the edited text');
SELECT pg_temp.a396_assert(
  (SELECT count(*) = 2 FROM platform.audit_events e WHERE e.organization_id = pg_temp.a396_id(1) AND e.action = 'ai.fact.change')
  AND NOT EXISTS (SELECT 1 FROM platform.audit_events e WHERE e.organization_id = pg_temp.a396_id(1) AND e.action = 'ai.fact.change'
    AND (e.after_state ? 'validUntil' OR COALESCE(e.before_state, '{}'::JSONB) ? 'validUntil')),
  'journal: one row per saved change, refused saves write none, and no row carries an expiry');

\echo A396_COMPANY_FACTS_NO_EXPIRY_SUITE_PASSED
ROLLBACK;
