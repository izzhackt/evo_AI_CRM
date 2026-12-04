\set ON_ERROR_STOP on
-- Boundary suite for migration 391: «Факты компании» по Италии для агента «Куратор Европа» (решение владельца 04.12.2026).
-- Runs on the real chain right after 391 inside one transaction that is rolled back, with its own synthetic organizations.
-- No provider, no Claude/Anthropic call, no real person, no production action.
--
-- Proves:
--  1. posture: the seed helper is SECURITY DEFINER with an empty search_path and nobody may execute it;
--  2. seed: an organization gets all 15 Italy facts (owner source, document reference, dates, audiences), a second run
--     adds nothing, another organization is untouched until it is seeded, a topic already kept on the «Факты» screen is
--     left as it is;
--  3. the real tool `get_company_facts` returns them to an enabled «Куратор Европа» by prefix, internal ones included.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A391_COMPANY_FACTS_ITALY_SUITE_START

CREATE FUNCTION pg_temp.a391_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('39100000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a391_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A391: %', message; END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a391_assert(
  (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
     FROM pg_catalog.pg_proc p WHERE p.oid = 'platform_private.company_facts_seed_it(uuid)'::REGPROCEDURE)
  AND NOT has_function_privilege('anon', 'platform_private.company_facts_seed_it(uuid)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.company_facts_seed_it(uuid)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.company_facts_seed_it(uuid)'::REGPROCEDURE, 'EXECUTE')
  AND NOT has_function_privilege('evo_ai_agent', 'platform_private.company_facts_seed_it(uuid)'::REGPROCEDURE, 'EXECUTE'),
  'the Italy seed helper is a closed definer function');

-- ---------------------------------------------------------------------------
-- 2. Seed.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a391_id(1), 'A391 Fictional organization', 'active'),
  (pg_temp.a391_id(2), 'A391 Other fictional organization', 'active'),
  (pg_temp.a391_id(3), 'A391 Organization with its own fact', 'active');

SELECT platform_private.company_facts_seed_it(pg_temp.a391_id(1)) AS a391_seeded \gset
SELECT pg_temp.a391_assert(:a391_seeded = 15
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a391_id(1)) = 15,
  'the seed inserts the 15 Italy facts for the organization');
SELECT platform_private.company_facts_seed_it(pg_temp.a391_id(1)) AS a391_seeded_again \gset
SELECT pg_temp.a391_assert(:a391_seeded_again = 0
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a391_id(1)) = 15,
  'a second seed adds nothing');
SELECT pg_temp.a391_assert((SELECT count(*) = 0 FROM platform_private.company_facts WHERE organization_id = pg_temp.a391_id(2)),
  'another organization is untouched until it is seeded');
SELECT pg_temp.a391_assert(
  (SELECT bool_and(source = 'owner' AND status = 'active' AND topic LIKE '%.it.%'
      AND (source_ref LIKE 'Регламент отдела продаж: Италия%' OR source_ref LIKE 'SOP куратора: Италия%')
      AND (valid_until IS NULL) = (topic LIKE 'promise.%') AND (valid_until IS NULL OR valid_until >= verified_at)
      AND verified_at IN (DATE '2026-10-01', DATE '2026-10-22') AND verified_by_membership_id IS NULL AND supersedes_id IS NULL
      AND audience IN ('client', 'internal'))
   FROM platform_private.company_facts WHERE organization_id = pg_temp.a391_id(1))
  AND (SELECT statement_ru LIKE '%20 января 2027%' AND audience = 'client' AND valid_until = DATE '2027-10-31'
       FROM platform_private.company_facts WHERE organization_id = pg_temp.a391_id(1)
         AND topic = 'calendar.it.intake_2027.documents_deadline')
  AND (SELECT audience = 'internal' AND valid_until = DATE '2027-06-30' AND statement_ru LIKE '%1350%'
       FROM platform_private.company_facts WHERE organization_id = pg_temp.a391_id(1) AND topic = 'docs.it.apostille')
  AND NOT EXISTS (SELECT 1 FROM platform_private.company_facts WHERE organization_id = pg_temp.a391_id(1)
    AND (statement_ru ~ '[0-9]{9,}' OR statement_ru ~* '@[a-z0-9.-]+\.[a-z]{2,}|https?://|\+996')),
  'seed rows: owner source and document reference, dates and audiences, no phone, e-mail or link');

-- A topic the staff already keeps on the «Факты» screen stays as it is.
INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, verified_at, status)
VALUES (pg_temp.a391_id(3), 'docs.it.insurance', 'A391 own wording', 'internal', 'owner', DATE '2026-12-01', 'active');
SELECT platform_private.company_facts_seed_it(pg_temp.a391_id(3)) AS a391_seeded_3 \gset
SELECT pg_temp.a391_assert(:a391_seeded_3 = 14
  AND (SELECT statement_ru = 'A391 own wording' FROM platform_private.company_facts
       WHERE organization_id = pg_temp.a391_id(3) AND topic = 'docs.it.insurance' AND status = 'active'),
  'an existing active topic is kept, the other 14 are added');

-- ---------------------------------------------------------------------------
-- 3. The real agent tool returns them to an enabled «Куратор Европа» by the prefixes its instruction names.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a391_tool(p_args TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  EXECUTE format('SELECT platform.ai_agent_tool_get_company_facts_v1(%L, %L, %L::jsonb)', pg_temp.a391_id(1), 'curator-eu', p_args)
    INTO result;
  RESET ROLE;
  RETURN result;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a391_id(INTEGER) TO service_role;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a391_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.a391_id(1) AND key = 'curator-eu';
SELECT pg_temp.a391_assert(
  jsonb_array_length(pg_temp.a391_tool('{"topic_prefix":"calendar.it."}') -> 'facts') = 3
  AND jsonb_array_length(pg_temp.a391_tool('{"topic_prefix":"promise.it."}') -> 'facts') = 2
  AND (SELECT bool_and(f ->> 'topic' LIKE 'process.it.%')
       FROM jsonb_array_elements(pg_temp.a391_tool('{"topic_prefix":"process.it."}') -> 'facts') f)
  AND jsonb_array_length(pg_temp.a391_tool('{"topic_prefix":"process.it."}') -> 'facts') = 3
  AND jsonb_array_length(pg_temp.a391_tool('{"topic_prefix":"docs.it."}') -> 'facts') = 3,
  'the enabled Europe curator reads the Italy facts by prefix, internal ones included');

\echo A391_COMPANY_FACTS_ITALY_SUITE_PASSED
ROLLBACK;
