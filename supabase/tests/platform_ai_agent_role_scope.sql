\set ON_ERROR_STOP on
-- Boundary suite for migration 421: «ИИ-агенты» — агент роли проверяется в самой базе (пакет безопасности «Г», пункт 3).
-- Runs on the real chain right after 421 inside one transaction that is rolled back, with its own synthetic organization and
-- members whose sessions are the real custom_access_token_hook claims. No provider, no Claude / Anthropic call, no real
-- person, no production action.
--
-- Proves:
--  1. posture: the two private helpers exist, are not executable by any API role, and the eight staff functions keep their
--     grants (authenticated only);
--  2. the hub list shows each role only its own agents (and the summary counts only them): the system admin all seven, Sales only
--     «sales», a curator of one direction only that direction's curator, a curator without a direction all five curators, a
--     curator of two directions those two, a member with only ai.agent.use none;
--  3. drafts: the list and its counters carry only the role's agents, a named foreign agent is refused (42501), and a draft of a
--     foreign agent can be neither approved nor discarded; the owner's own draft can;
--  4. runs: the run list and one run of a foreign agent are refused, the own ones are read;
--  5. digests, the agent page and the run authorization (assignment, chat) refuse a foreign agent; «director» only for the
--     system admin; an unknown key keeps its «not found» answer.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A421_AI_AGENT_ROLE_SCOPE_SUITE_START

CREATE FUNCTION pg_temp.a421_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42100000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a421_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A421: %', message; END IF;
END
$$;
-- The JSONB result of a statement run as a role with the given JWT claims, or {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.a421_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE a421_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a421_claims TO authenticated;
CREATE FUNCTION pg_temp.a421_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a421_call('authenticated', (SELECT claims FROM a421_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a421_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT p_result ->> 'error'
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a421_id(INTEGER) TO authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- Fixture: one organization.
--   1 system Admin            2 Sales                      3 curator of Malaysia (direction MY)
--   4 curator without direction   5 curator of China and Europe (CN, EUROPE)   6 member with only ai.agent.use
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a421_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a421_actors VALUES (1, 'admin', TRUE), (2, NULL, FALSE), (3, NULL, FALSE), (4, NULL, FALSE), (5, NULL, FALSE), (6, NULL, FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a421_id(1), 'A421 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a421_id(100 + n), 'a421-' || n || '@example.invalid', '{}'::JSONB FROM a421_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a421_id(200 + n), pg_temp.a421_id(100 + n), 'A421 Actor ' || n, 'active', 1 FROM a421_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a421_id(300 + a.n), pg_temp.a421_id(1), pg_temp.a421_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a421_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a421_id(300 + n) FROM a421_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a421_id(401), pg_temp.a421_id(1), 'organization', pg_temp.a421_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a421_id(1), pg_temp.a421_id(301), pg_temp.a421_id(401), 1, 1, TRUE, 'system', 'A421 synthetic scope', pg_temp.a421_id(601));

CREATE FUNCTION pg_temp.a421_claims_for(p_n INTEGER) RETURNS TEXT LANGUAGE SQL VOLATILE AS $$
  SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a421_id(100 + p_n),
    'claims', jsonb_build_object('sub', pg_temp.a421_id(100 + p_n), 'role', 'authenticated'))) -> 'claims')::TEXT
$$;
INSERT INTO a421_claims(actor, claims) SELECT a.n, pg_temp.a421_claims_for(a.n) FROM a421_actors a;

-- Three published roles: the AI right (organization scope), Sales («Работа с лидами»), curator (full case view, direction scope).
CREATE TEMP TABLE a421_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a421_roles VALUES
  (pg_temp.a421_id(1101), 'AI use', '["ai.agent.manage","ai.agent.use","organization.read"]', 1120),
  (pg_temp.a421_id(1102), 'Sales', '["lead.read","lead.sales.workflow.manage"]', 1130),
  (pg_temp.a421_id(1103), 'Curator', '["case.read.full","case.read.summary"]', 1140);
CREATE TEMP TABLE a421_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a421_grants VALUES
  (2, pg_temp.a421_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a421_id(1), 'resourceKind', NULL)),
  (3, pg_temp.a421_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a421_id(1), 'resourceKind', NULL)),
  (4, pg_temp.a421_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a421_id(1), 'resourceKind', NULL)),
  (5, pg_temp.a421_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a421_id(1), 'resourceKind', NULL)),
  (6, pg_temp.a421_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a421_id(1), 'resourceKind', NULL)),
  (2, pg_temp.a421_id(1102), jsonb_build_object('kind', 'organization', 'key', pg_temp.a421_id(1), 'resourceKind', NULL)),
  (3, pg_temp.a421_id(1103), jsonb_build_object('kind', 'direction', 'key', 'MY', 'resourceKind', NULL)),
  (4, pg_temp.a421_id(1103), jsonb_build_object('kind', 'organization', 'key', pg_temp.a421_id(1), 'resourceKind', NULL)),
  (5, pg_temp.a421_id(1103), jsonb_build_object('kind', 'direction', 'key', 'CN', 'resourceKind', NULL)),
  (5, pg_temp.a421_id(1103), jsonb_build_object('kind', 'direction', 'key', 'EUROPE', 'resourceKind', NULL));
CREATE TEMP TABLE a421_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a421_id(1);
GRANT SELECT ON a421_roles, a421_grants, a421_versions TO authenticated;

SELECT claims AS a421_admin_claims FROM a421_claims WHERE actor = 1 \gset
SET LOCAL request.jwt.claims TO :'a421_admin_claims';
SET LOCAL ROLE authenticated;
DO $a421_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a421_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a421_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A421 ' || r.label, 'description', 'Migration 421 synthetic role',
        'permissionKeys', r.keys), 'A421 create role', pg_temp.a421_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a421_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a421_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A421 publish role', pg_temp.a421_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a421_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id, g.scope::TEXT),
      jsonb_agg(DISTINCT jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1))
      INTO items, bindings FROM a421_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a421_id(1), pg_temp.a421_id(300 + m),
      (SELECT access_version FROM a421_versions WHERE membership_id = pg_temp.a421_id(300 + m)), items, bindings,
      'A421 grant roles', pg_temp.a421_id(2000 + m));
  END LOOP;
END
$a421_roles$;
RESET ROLE;
UPDATE a421_claims c SET claims = pg_temp.a421_claims_for(c.actor);

SELECT pg_temp.a421_assert(
  platform_private.staff_has_permission(pg_temp.a421_id(1), pg_temp.a421_id(302), 'lead.sales.workflow.manage')
  AND NOT platform_private.staff_has_permission(pg_temp.a421_id(1), pg_temp.a421_id(302), 'case.read.full')
  AND platform_private.staff_has_permission(pg_temp.a421_id(1), pg_temp.a421_id(303), 'case.read.full')
  AND NOT platform_private.staff_has_permission(pg_temp.a421_id(1), pg_temp.a421_id(303), 'lead.sales.workflow.manage')
  AND platform_private.staff_has_permission(pg_temp.a421_id(1), pg_temp.a421_id(306), 'ai.agent.use')
  AND NOT platform_private.staff_has_permission(pg_temp.a421_id(1), pg_temp.a421_id(306), 'case.read.full'),
  'fixture: Sales holds the leads right, curators the case view, member 6 only the AI right');
SELECT pg_temp.a421_assert((SELECT count(*) = 3 FROM platform.staff_role_assignments a
    WHERE a.membership_id IN (pg_temp.a421_id(303), pg_temp.a421_id(305)) AND a.scope_kind = 'direction' AND a.revoked_at IS NULL),
  'fixture: direction assignments exist for the Malaysia curator and the China/Europe curator');

SELECT platform_private.ai_agents_ensure_rows(pg_temp.a421_id(1));
-- Drafts and runs of four agents, written directly (the runtime does this in production).
INSERT INTO platform_private.ai_agent_runs (organization_id, agent_key, trigger_kind, status, id)
  VALUES (pg_temp.a421_id(1), 'curator-cn', 'command', 'completed', pg_temp.a421_id(7001)),
         (pg_temp.a421_id(1), 'curator-my', 'command', 'completed', pg_temp.a421_id(7002)),
         (pg_temp.a421_id(1), 'sales', 'command', 'completed', pg_temp.a421_id(7003)),
         (pg_temp.a421_id(1), 'director', 'command', 'completed', pg_temp.a421_id(7004));
INSERT INTO platform_private.ai_agent_drafts (organization_id, id, agent_key, run_id, channel, conversation_id, text, status)
  VALUES (pg_temp.a421_id(1), pg_temp.a421_id(8001), 'curator-cn', pg_temp.a421_id(7001), 'whatsapp', pg_temp.a421_id(9001), 'Черновик Китая', 'pending'),
         (pg_temp.a421_id(1), pg_temp.a421_id(8002), 'curator-my', pg_temp.a421_id(7002), 'whatsapp', pg_temp.a421_id(9002), 'Черновик Малайзии', 'pending'),
         (pg_temp.a421_id(1), pg_temp.a421_id(8003), 'sales', pg_temp.a421_id(7003), 'whatsapp', pg_temp.a421_id(9003), 'Черновик продаж', 'pending'),
         (pg_temp.a421_id(1), pg_temp.a421_id(8004), 'director', pg_temp.a421_id(7004), 'whatsapp', pg_temp.a421_id(9004), 'Черновик директора', 'pending'),
         (pg_temp.a421_id(1), pg_temp.a421_id(8005), 'curator-my', pg_temp.a421_id(7002), 'whatsapp', pg_temp.a421_id(9005), 'Второй черновик Малайзии', 'pending');

-- Agent keys of a hub list / a draft list as a sorted text, or the SQLSTATE of the refusal.
CREATE FUNCTION pg_temp.a421_hub(p_actor INTEGER) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v_res JSONB := pg_temp.a421_staff(p_actor, format('SELECT platform.ai_agents_list_v1(%L)', pg_temp.a421_id(1)));
BEGIN
  IF v_res ? 'error' THEN RETURN 'ERR:' || (v_res ->> 'error') || ':' || (v_res ->> 'message'); END IF;
  RETURN COALESCE((SELECT string_agg(e ->> 'key', ',' ORDER BY e ->> 'key') FROM jsonb_array_elements(v_res -> 'agents') e), '');
END
$$;
CREATE FUNCTION pg_temp.a421_draft_keys(p_actor INTEGER, p_key TEXT DEFAULT NULL) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(
    (SELECT string_agg(e ->> 'agentKey', ',' ORDER BY e ->> 'agentKey', e ->> 'id')
       FROM jsonb_array_elements(pg_temp.a421_staff(p_actor, format('SELECT platform.ai_agents_drafts_list_v1(%L, %L)',
         pg_temp.a421_id(1), p_key)) -> 'drafts') e),
    '')
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a421_assert(
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'platform_private' AND p.proname IN ('ai_agent_role_keys', 'ai_agent_role_require')
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')) = 2
  AND (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'platform' AND p.proname IN ('ai_agents_list_v1', 'ai_agents_get_v1', 'ai_agents_runs_list_v1',
      'ai_agents_run_get_v1', 'ai_agents_drafts_list_v1', 'ai_agents_draft_decide_v1', 'ai_agents_digests_list_v1',
      'ai_agents_run_authorize_v1')
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND pg_get_functiondef(p.oid) LIKE '%ai_agent_role_%') = 8,
  'two private helpers closed to API roles; the eight staff functions keep their grants and carry the role check');

-- ---------------------------------------------------------------------------
-- 2. The hub: each role sees only its agents.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a421_assert(pg_temp.a421_hub(1) = 'curator-ae,curator-cn,curator-eu,curator-my,curator-tr,director,sales',
  'the system admin sees all seven agents: ' || pg_temp.a421_hub(1));
SELECT pg_temp.a421_assert(pg_temp.a421_hub(2) = 'sales', 'Sales sees only the sales agent');
SELECT pg_temp.a421_assert(pg_temp.a421_hub(3) = 'curator-my', 'the Malaysia curator sees only the Malaysia curator agent');
SELECT pg_temp.a421_assert(pg_temp.a421_hub(4) = 'curator-ae,curator-cn,curator-eu,curator-my,curator-tr',
  'a curator without a direction sees all five curator agents, not sales and not the director');
SELECT pg_temp.a421_assert(pg_temp.a421_hub(5) = 'curator-cn,curator-eu', 'the China/Europe curator sees those two');
SELECT pg_temp.a421_assert(pg_temp.a421_hub(6) = '', 'a member with only ai.agent.use sees no agent');
SELECT pg_temp.a421_assert((pg_temp.a421_staff(3, format('SELECT platform.ai_agents_list_v1(%L)', pg_temp.a421_id(1))) -> 'summary' ->> 'draftsPending')::INTEGER = 2
  AND (pg_temp.a421_staff(1, format('SELECT platform.ai_agents_list_v1(%L)', pg_temp.a421_id(1))) -> 'summary' ->> 'draftsPending')::INTEGER = 5,
  'the summary counts only the role''s agents (curator MY: 2 pending drafts, admin: all 5)');

-- ---------------------------------------------------------------------------
-- 3. Drafts: list, counters, a named foreign agent, decisions.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a421_assert(pg_temp.a421_draft_keys(1) = 'curator-cn,curator-my,curator-my,director,sales', 'admin: all drafts');
SELECT pg_temp.a421_assert(pg_temp.a421_draft_keys(2) = 'sales', 'Sales: only the sales draft');
SELECT pg_temp.a421_assert(pg_temp.a421_draft_keys(3) = 'curator-my,curator-my', 'curator MY: only the two Malaysia drafts');
SELECT pg_temp.a421_assert(pg_temp.a421_draft_keys(5) = 'curator-cn', 'curator CN/EU: only the China draft');
SELECT pg_temp.a421_assert(pg_temp.a421_draft_keys(6) = '', 'the AI-only member sees no drafts');
SELECT pg_temp.a421_assert((pg_temp.a421_staff(3, format('SELECT platform.ai_agents_drafts_list_v1(%L)', pg_temp.a421_id(1))) -> 'counts' ->> 'pending')::INTEGER = 2
  AND (pg_temp.a421_staff(1, format('SELECT platform.ai_agents_drafts_list_v1(%L)', pg_temp.a421_id(1))) -> 'counts' ->> 'pending')::INTEGER = 5,
  'the status counters carry only the role''s agents');
SELECT pg_temp.a421_assert(
  pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_drafts_list_v1(%L, %L)', pg_temp.a421_id(1), 'curator-cn'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_drafts_list_v1(%L, %L)', pg_temp.a421_id(1), 'sales'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(2, format('SELECT platform.ai_agents_drafts_list_v1(%L, %L)', pg_temp.a421_id(1), 'director'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_drafts_list_v1(%L, %L)', pg_temp.a421_id(1), 'curator-my'))) IS NULL,
  'a named foreign agent is refused (42501), the own one is read');
SELECT pg_temp.a421_assert(
  pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_draft_decide_v1(%L, %L, ''approve'', NULL, %L)',
    pg_temp.a421_id(1), pg_temp.a421_id(8001), pg_temp.a421_id(9101)))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_draft_decide_v1(%L, %L, ''approve'', NULL, %L)',
    pg_temp.a421_id(1), pg_temp.a421_id(8003), pg_temp.a421_id(9102)))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(2, format('SELECT platform.ai_agents_draft_decide_v1(%L, %L, ''discard'', NULL, %L)',
    pg_temp.a421_id(1), pg_temp.a421_id(8004), pg_temp.a421_id(9103)))) = '42501'
  AND (SELECT count(*) = 5 AND bool_and(status = 'pending') FROM platform_private.ai_agent_drafts),
  'a Malaysia curator cannot approve the China or sales draft, Sales cannot discard the director draft; nothing changed');
SELECT pg_temp.a421_assert(
  pg_temp.a421_staff(3, format('SELECT platform.ai_agents_draft_decide_v1(%L, %L, ''discard'', NULL, %L)',
    pg_temp.a421_id(1), pg_temp.a421_id(8002), pg_temp.a421_id(9104))) ->> 'status' = 'discarded'
  AND pg_temp.a421_staff(1, format('SELECT platform.ai_agents_draft_decide_v1(%L, %L, ''discard'', NULL, %L)',
    pg_temp.a421_id(1), pg_temp.a421_id(8004), pg_temp.a421_id(9105))) ->> 'status' = 'discarded',
  'the owner of the direction decides its own draft; the system admin decides any');

-- ---------------------------------------------------------------------------
-- 4. Runs.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a421_assert(
  pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_runs_list_v1(%L, %L)', pg_temp.a421_id(1), 'curator-cn'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_runs_list_v1(%L, %L)', pg_temp.a421_id(1), 'sales'))) = '42501'
  AND jsonb_array_length(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_runs_list_v1(%L, %L)', pg_temp.a421_id(1), 'curator-my')) -> 'runs') = 1
  AND jsonb_array_length(pg_temp.a421_staff(1, format('SELECT platform.ai_agents_runs_list_v1(%L, %L)', pg_temp.a421_id(1), 'curator-cn')) -> 'runs') = 1,
  'the run list of a foreign agent is refused, the own one and the admin''s read work');
SELECT pg_temp.a421_assert(
  pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_run_get_v1(%L, %L)', pg_temp.a421_id(1), pg_temp.a421_id(7001)))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_run_get_v1(%L, %L)', pg_temp.a421_id(1), pg_temp.a421_id(7003)))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_run_get_v1(%L, %L)', pg_temp.a421_id(1), pg_temp.a421_id(7002)))) IS NULL
  AND pg_temp.a421_err(pg_temp.a421_staff(1, format('SELECT platform.ai_agents_run_get_v1(%L, %L)', pg_temp.a421_id(1), pg_temp.a421_id(7001)))) IS NULL,
  'one run: a foreign agent''s is refused (with its actions and drafts), the own and the admin''s are read');

-- ---------------------------------------------------------------------------
-- 5. Digests, the agent page, the run authorization.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a421_assert(
  pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_digests_list_v1(%L, %L)', pg_temp.a421_id(1), 'curator-cn'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_digests_list_v1(%L, %L)', pg_temp.a421_id(1), 'curator-my'))) IS NULL
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_digests_list_v1(%L)', pg_temp.a421_id(1)))) IS NULL,
  'digests: a foreign agent is refused, the own one and the unfiltered list work');
SELECT pg_temp.a421_assert(
  pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_get_v1(%L, %L)', pg_temp.a421_id(1), 'curator-cn'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(6, format('SELECT platform.ai_agents_get_v1(%L, %L)', pg_temp.a421_id(1), 'sales'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(2, format('SELECT platform.ai_agents_get_v1(%L, %L)', pg_temp.a421_id(1), 'director'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_get_v1(%L, %L)', pg_temp.a421_id(1), 'curator-my'))) IS NULL
  AND pg_temp.a421_err(pg_temp.a421_staff(1, format('SELECT platform.ai_agents_get_v1(%L, %L)', pg_temp.a421_id(1), 'director'))) IS NULL
  AND pg_temp.a421_err(pg_temp.a421_staff(1, format('SELECT platform.ai_agents_get_v1(%L, %L)', pg_temp.a421_id(1), 'nobody'))) = 'P0002',
  'the agent page: foreign agents refused (even the director for a non-admin), own and admin work, an unknown key is "not found"');
-- The seeded agents are disabled: an allowed agent answers "disabled" (55000), a foreign one is refused before that (42501).
SELECT pg_temp.a421_assert(
  pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_run_authorize_v1(%L, %L)', pg_temp.a421_id(1), 'curator-cn'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_run_authorize_v1(%L, %L, TRUE)', pg_temp.a421_id(1), 'sales'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(2, format('SELECT platform.ai_agents_run_authorize_v1(%L, %L)', pg_temp.a421_id(1), 'director'))) = '42501'
  AND pg_temp.a421_err(pg_temp.a421_staff(3, format('SELECT platform.ai_agents_run_authorize_v1(%L, %L)', pg_temp.a421_id(1), 'curator-my'))) = '55000'
  AND pg_temp.a421_err(pg_temp.a421_staff(2, format('SELECT platform.ai_agents_run_authorize_v1(%L, %L)', pg_temp.a421_id(1), 'sales'))) = '55000'
  AND pg_temp.a421_err(pg_temp.a421_staff(1, format('SELECT platform.ai_agents_run_authorize_v1(%L, %L)', pg_temp.a421_id(1), 'director'))) = '55000',
  'the assignment / chat authorization refuses a foreign agent before anything else; allowed agents reach the "disabled" check');

\echo A421_AI_AGENT_ROLE_SCOPE_SUITE_PASSED
ROLLBACK;
