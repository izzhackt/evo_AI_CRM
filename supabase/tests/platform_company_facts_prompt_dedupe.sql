\set ON_ERROR_STOP on
-- Boundary suite for migration 403: «Факты компании» забирают данные из инструкций кураторов Малайзии и Китая (решение
-- владельца 07.12.2026). Runs on the real chain right after 403 inside one transaction that is rolled back, with its own
-- synthetic organizations. No provider, no Claude/Anthropic call, no real person, no production action.
--
-- Proves:
--  1. posture: both helpers are SECURITY DEFINER with an empty search_path and nobody may execute them;
--  2. versioning: a topic with the 381 seed wording gets a new active version that supersedes it (old one retired; audience,
--     source and verified date kept), a second run changes nothing, a topic edited on «Факты» is kept as it is, a retired or
--     missing topic is not recreated, another organization is untouched;
--  3. the real tool `get_company_facts` returns the new wording to an enabled «Куратор Малайзия» (internal facts included)
--     and «Куратор Китай».
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A403_COMPANY_FACTS_PROMPT_DEDUPE_SUITE_START

CREATE FUNCTION pg_temp.a403_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a403_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A403: %', message; END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a403_assert(
  (SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE'))
   FROM pg_catalog.pg_proc p
   WHERE p.oid IN ('platform_private.company_facts_prompt_dedupe(uuid)'::REGPROCEDURE,
     'platform_private.company_facts_prompt_dedupe_rows()'::REGPROCEDURE)),
  'both helpers are closed definer functions');
SELECT pg_temp.a403_assert(
  (SELECT count(*) = 8 AND count(DISTINCT topic) = 8
      AND bool_and(char_length(statement_ru) <= 1500 AND char_length(source_ref) <= 300)
      AND bool_and(statement_ru <> previous_ru AND position(left(previous_ru, 20) IN statement_ru) = 1)
      AND count(*) FILTER (WHERE topic LIKE 'uni.my.%' AND audience = 'internal') = 7
      AND count(*) FILTER (WHERE topic = 'docs.cn.medical' AND audience = 'client') = 1
   FROM platform_private.company_facts_prompt_dedupe_rows()),
  'eight topics, same audiences as the 381 seed, each new text starts like the old one and fits the limits');

-- ---------------------------------------------------------------------------
-- 2. Versioning.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a403_id(1), 'A403 Fictional organization', 'active'),
  (pg_temp.a403_id(2), 'A403 Organization with its own facts', 'active'),
  (pg_temp.a403_id(3), 'A403 Untouched organization', 'active');

-- Org 1 and org 3 hold the eight topics with the 381 seed wording.
INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, source_ref, verified_at, status)
SELECT o.id, r.topic, r.previous_ru, r.audience, 'agent_instruction', 'A403 seed ref', DATE '2026-10-23', 'active'
FROM platform_private.company_facts_prompt_dedupe_rows() r
CROSS JOIN (VALUES (pg_temp.a403_id(1)), (pg_temp.a403_id(3))) AS o(id);

SELECT platform_private.company_facts_prompt_dedupe(pg_temp.a403_id(1)) AS a403_moved \gset
SELECT pg_temp.a403_assert(:a403_moved = 8
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a403_id(1)) = 16
  AND (SELECT count(*) FROM platform_private.company_facts n
       JOIN platform_private.company_facts_prompt_dedupe_rows() r ON r.topic = n.topic AND r.audience = n.audience
       JOIN platform_private.company_facts o ON o.id = n.supersedes_id
       WHERE n.organization_id = pg_temp.a403_id(1) AND n.status = 'active' AND n.statement_ru = r.statement_ru
         AND n.source_ref = r.source_ref AND n.source = 'agent_instruction' AND n.verified_at = DATE '2026-10-23'
         AND o.status = 'retired' AND o.statement_ru = r.previous_ru AND o.organization_id = n.organization_id
         AND o.topic = n.topic AND o.audience = n.audience) = 8,
  'each topic gets a new active version that supersedes the retired seed wording');
SELECT pg_temp.a403_assert(
  (SELECT statement_ru LIKE '%без пальцев в кадре%' AND statement_ru LIKE '%более поздняя переписка не принимается%'
     FROM platform_private.company_facts
     WHERE organization_id = pg_temp.a403_id(1) AND topic = 'uni.my.mmu' AND status = 'active')
  AND (SELECT statement_ru LIKE '%International Welfare (служба встречи в аэропорту)%' AND statement_ru LIKE '%Acceptance%'
     FROM platform_private.company_facts
     WHERE organization_id = pg_temp.a403_id(1) AND topic = 'uni.my.sunway' AND status = 'active')
  AND (SELECT statement_ru LIKE '%сифилис%' AND statement_ru LIKE '%Healthy%'
     FROM platform_private.company_facts
     WHERE organization_id = pg_temp.a403_id(1) AND topic = 'docs.cn.medical' AND status = 'active'),
  'the moved details are in the new wording');

SELECT platform_private.company_facts_prompt_dedupe(pg_temp.a403_id(1)) AS a403_moved_again \gset
SELECT pg_temp.a403_assert(:a403_moved_again = 0
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a403_id(1)) = 16,
  'a second run changes nothing');
SELECT pg_temp.a403_assert(
  (SELECT count(*) = 8 AND bool_and(status = 'active' AND supersedes_id IS NULL)
   FROM platform_private.company_facts WHERE organization_id = pg_temp.a403_id(3)),
  'another organization is untouched until its own run');

-- Org 2: MMU rewritten on the screen, INTI retired on the screen, Sunway with the seed wording, the rest missing.
INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, verified_at, status)
SELECT pg_temp.a403_id(2), r.topic,
  CASE r.topic WHEN 'uni.my.mmu' THEN 'A403 own wording' ELSE r.previous_ru END,
  r.audience, 'owner', DATE '2026-11-01',
  CASE r.topic WHEN 'uni.my.inti' THEN 'retired' ELSE 'active' END
FROM platform_private.company_facts_prompt_dedupe_rows() r
WHERE r.topic IN ('uni.my.mmu', 'uni.my.inti', 'uni.my.sunway');
SELECT platform_private.company_facts_prompt_dedupe(pg_temp.a403_id(2)) AS a403_moved_2 \gset
SELECT pg_temp.a403_assert(:a403_moved_2 = 1
  AND (SELECT statement_ru = 'A403 own wording' AND supersedes_id IS NULL FROM platform_private.company_facts
       WHERE organization_id = pg_temp.a403_id(2) AND topic = 'uni.my.mmu' AND status = 'active')
  AND NOT EXISTS (SELECT 1 FROM platform_private.company_facts
       WHERE organization_id = pg_temp.a403_id(2) AND topic = 'uni.my.inti' AND status = 'active')
  AND (SELECT source = 'owner' AND verified_at = DATE '2026-11-01' AND supersedes_id IS NOT NULL
         AND statement_ru LIKE '%Acceptance%'
       FROM platform_private.company_facts
       WHERE organization_id = pg_temp.a403_id(2) AND topic = 'uni.my.sunway' AND status = 'active')
  AND (SELECT count(*) FROM platform_private.company_facts WHERE organization_id = pg_temp.a403_id(2)) = 4,
  'an edited topic is kept, a retired or missing one is not recreated, a seed-worded one moves keeping its source and date');

-- ---------------------------------------------------------------------------
-- 3. The real agent tool returns the new wording to the enabled curators.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a403_tool(p_agent TEXT, p_args TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  EXECUTE format('SELECT platform.ai_agent_tool_get_company_facts_v1(%L, %L, %L::jsonb)', pg_temp.a403_id(1), p_agent, p_args)
    INTO result;
  RESET ROLE;
  RETURN result;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a403_id(INTEGER) TO service_role;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a403_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE
  WHERE organization_id = pg_temp.a403_id(1) AND key IN ('curator-my', 'curator-cn');
SELECT pg_temp.a403_assert(
  jsonb_array_length(pg_temp.a403_tool('curator-my', '{"topic_prefix":"uni.my."}') -> 'facts') = 7
  AND (SELECT bool_and(f -> 'statement' ->> 'ru' = r.statement_ru)
       FROM jsonb_array_elements(pg_temp.a403_tool('curator-my', '{"topic_prefix":"uni.my."}') -> 'facts') f
       JOIN platform_private.company_facts_prompt_dedupe_rows() r ON r.topic = f ->> 'topic')
  AND (SELECT count(*) = 1 AND bool_and(f ->> 'topic' = 'docs.cn.medical' AND f -> 'statement' ->> 'ru' LIKE '%сифилис%')
       FROM jsonb_array_elements(pg_temp.a403_tool('curator-cn', '{"topic_prefix":"docs.cn."}') -> 'facts') f),
  'the enabled curators read the new wording by prefix, the Malaysia curator sees the internal university facts');

\echo A403_COMPANY_FACTS_PROMPT_DEDUPE_SUITE_PASSED
ROLLBACK;
