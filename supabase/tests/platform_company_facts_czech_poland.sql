\set ON_ERROR_STOP on
-- Boundary suite for migration 402: «Факты компании» по Чехии и Польше (и добавки по Италии) для агента «Куратор Европа»
-- (решение владельца 05.12.2026). Runs on the real chain right after 402 inside one transaction that is rolled back, with its
-- own synthetic organizations. No provider, no Claude/Anthropic call, no real person, no production action.
--
-- Proves:
--  1. posture: the seed helper is SECURITY DEFINER with an empty search_path and nobody may execute it;
--  2. seed: an organization gets all 22 facts (13 Czech, 7 Polish, 2 Italian; owner source, document reference, date,
--     audiences, no phone, e-mail or personal contact), a second run adds nothing, another organization is untouched until it
--     is seeded, a topic already kept on the «Факты» screen is left as it is;
--  3. the real tool `get_company_facts` returns them to an enabled «Куратор Европа» by prefix, internal ones included.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A402_COMPANY_FACTS_CZECH_POLAND_SUITE_START

CREATE FUNCTION pg_temp.a402_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a402_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A402: %', message; END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a402_assert(
  (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
     FROM pg_catalog.pg_proc p WHERE p.oid = 'platform_private.company_facts_seed_eu_steps(uuid)'::REGPROCEDURE)
  AND NOT has_function_privilege('anon', 'platform_private.company_facts_seed_eu_steps(uuid)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.company_facts_seed_eu_steps(uuid)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.company_facts_seed_eu_steps(uuid)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('evo_ai_agent', 'platform_private.company_facts_seed_eu_steps(uuid)'::REGPROCEDURE, 'EXECUTE'),
  'the Czech and Poland seed helper is a closed definer function');

-- ---------------------------------------------------------------------------
-- 2. Seed.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a402_id(1), 'A402 Fictional organization', 'active'),
  (pg_temp.a402_id(2), 'A402 Other fictional organization', 'active'),
  (pg_temp.a402_id(3), 'A402 Organization with its own fact', 'active');

SELECT platform_private.company_facts_seed_eu_steps(pg_temp.a402_id(1)) AS a402_seeded \gset
SELECT pg_temp.a402_assert(:a402_seeded = 22
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1)) = 22
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1) AND topic LIKE '%.cz.%') = 13
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1) AND topic LIKE '%.pl.%') = 7
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1) AND topic LIKE '%.it.%') = 2,
  'the seed inserts the 22 facts for the organization');
SELECT platform_private.company_facts_seed_eu_steps(pg_temp.a402_id(1)) AS a402_seeded_again \gset
SELECT pg_temp.a402_assert(:a402_seeded_again = 0
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1)) = 22,
  'a second seed adds nothing');
SELECT pg_temp.a402_assert((SELECT count(*) = 0 FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(2)),
  'another organization is untouched until it is seeded');
SELECT pg_temp.a402_assert(
  (SELECT bool_and(source = 'owner' AND status = 'active'
      AND source_ref ~ '^(Шаги Чехия|Шаги Польша|SOP куратора: Италия), документ владельца'
      AND verified_at = DATE '2026-12-05' AND verified_by_membership_id IS NULL AND supersedes_id IS NULL
      AND audience IN ('client', 'internal'))
   FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1))
  AND (SELECT audience = 'internal' AND statement_ru LIKE '%5700%' AND statement_ru LIKE '%500 евро%'
       FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1) AND topic = 'payments.cz.contract')
  AND (SELECT audience = 'internal' AND statement_ru LIKE '%от 2800 до 3800%'
       FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1) AND topic = 'payments.pl.contract')
  AND (SELECT audience = 'internal' AND statement_ru LIKE '%300 евро%' AND statement_ru LIKE '%4–5 месяцев%'
       FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1) AND topic = 'docs.pl.nostrification')
  AND (SELECT audience = 'internal' AND statement_ru LIKE '%200 евро%' AND statement_ru LIKE '%5000 долларов%'
       FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1) AND topic = 'payments.pl.visa_costs')
  AND (SELECT audience = 'internal' AND statement_ru LIKE '%от 30 до 120 дней%' AND statement_ru LIKE '%100 евро%'
       FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1) AND topic = 'visa.cz.review_time')
  AND NOT EXISTS (SELECT 1 FROM platform_private.company_facts WHERE organization_id = pg_temp.a402_id(1)
    AND (statement_ru ~ '[0-9]{9,}' OR statement_ru ~* '@[a-z0-9.-]+\.[a-z]{2,}|\+[0-9]{3}|oca-praga')
    AND NOT (topic = 'visa.pl.booking')),
  'seed rows: owner source and document reference, amounts, audiences, no phone, e-mail or personal contact');
SELECT pg_temp.a402_assert(
  (SELECT count(*) = 1 FROM platform_private.company_facts
    WHERE organization_id = pg_temp.a402_id(1) AND statement_ru ~* 'https?://')
  AND (SELECT statement_ru LIKE '%secure.e-konsulat.gov.pl%' FROM platform_private.company_facts
    WHERE organization_id = pg_temp.a402_id(1) AND topic = 'visa.pl.booking'),
  'the only link is the public e-konsulat booking site');

-- A topic the staff already keeps on the «Факты» screen stays as it is.
INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, verified_at, status)
VALUES (pg_temp.a402_id(3), 'payments.pl.contract', 'A402 own wording', 'internal', 'owner', DATE '2026-12-01', 'active');
SELECT platform_private.company_facts_seed_eu_steps(pg_temp.a402_id(3)) AS a402_seeded_3 \gset
SELECT pg_temp.a402_assert(:a402_seeded_3 = 21
  AND (SELECT statement_ru = 'A402 own wording' FROM platform_private.company_facts
       WHERE organization_id = pg_temp.a402_id(3) AND topic = 'payments.pl.contract' AND status = 'active'),
  'an existing active topic is kept, the other 21 are added');

-- ---------------------------------------------------------------------------
-- 3. The real agent tool returns them to an enabled «Куратор Европа» by the prefixes its instruction names.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a402_tool(p_args TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  EXECUTE format('SELECT platform.ai_agent_tool_get_company_facts_v1(%L, %L, %L::jsonb)', pg_temp.a402_id(1), 'curator-eu', p_args)
    INTO result;
  RESET ROLE;
  RETURN result;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a402_id(INTEGER) TO service_role;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a402_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.a402_id(1) AND key = 'curator-eu';
SELECT pg_temp.a402_assert(
  jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"visa.cz."}') -> 'facts') = 3
  AND jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"docs.cz."}') -> 'facts') = 4
  AND jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"payments.cz."}') -> 'facts') = 3
  AND jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"process.cz."}') -> 'facts') = 2
  AND jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"housing.cz."}') -> 'facts') = 1
  AND jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"process.pl."}') -> 'facts') = 1
  AND jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"docs.pl."}') -> 'facts') = 2
  AND jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"payments.pl."}') -> 'facts') = 2
  AND jsonb_array_length(pg_temp.a402_tool('{"topic_prefix":"visa.pl."}') -> 'facts') = 2
  AND (SELECT bool_and(f ->> 'topic' LIKE 'visa.cz.%')
       FROM jsonb_array_elements(pg_temp.a402_tool('{"topic_prefix":"visa.cz."}') -> 'facts') f),
  'the enabled Europe curator reads the Czech and Poland facts by prefix, internal ones included');

\echo A402_COMPANY_FACTS_CZECH_POLAND_SUITE_PASSED
ROLLBACK;
