\set ON_ERROR_STOP on
-- Suite of «platform_sales_unsorted_labels»: a first-stage lead nobody has is «Неразобранное» (28.12.2026). Runs right after its
-- migration on the real chain inside one rolled-back transaction. Proven: the «Этап» filter of «Маркетинг» splits the first stage
-- by owner ('unsorted' = no owner, 'new' = has one) and leaves every other value as it was; an unknown value is still refused;
-- the rows keep the raw stage 'new'; the lead and case dossiers say «Неразобранное» only for an open first-stage lead with no
-- owner, while `keys.sales_stage` stays 'new'. Synthetic data only.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo SALES_UNSORTED_LABELS_SUITE_START

CREATE FUNCTION pg_temp.sul_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('49600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.sul_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'SUL: %', message; END IF;
END
$$;
-- The «Заявки» list of «Маркетинг» as the Admin with one stage filter: {ids: [lead numbers], stages: [raw stages]} or {error}.
CREATE FUNCTION pg_temp.sul_list(p_stage TEXT, p_no_owner BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_claims TEXT; v_state TEXT;
BEGIN
  v_claims := (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.sul_id(101),
    'claims', jsonb_build_object('sub', pg_temp.sul_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT;
  BEGIN
    PERFORM set_config('request.jwt.claims', v_claims, TRUE);
    SET LOCAL ROLE authenticated;
    result := platform.marketing_leads_v1(DATE '2026-12-01', DATE '2026-12-31', p_stage => p_stage, p_no_owner => p_no_owner);
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    RESET ROLE;
    RETURN jsonb_build_object('error', v_state);
  END;
  RETURN jsonb_build_object(
    'ids', COALESCE((SELECT jsonb_agg(right(e ->> 'lead_id', 3)::INTEGER ORDER BY right(e ->> 'lead_id', 3)::INTEGER)
      FROM jsonb_array_elements(result -> 'rows') e), '[]'::JSONB),
    'stages', COALESCE((SELECT jsonb_agg(DISTINCT e ->> 'stage') FROM jsonb_array_elements(result -> 'rows') e), '[]'::JSONB),
    'total', result -> 'total');
END
$$;
-- A dossier tool as the service role (the only caller).
CREATE FUNCTION pg_temp.sul_dossier(p_tool TEXT, p_agent TEXT, p_args TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
  v_call CONSTANT TEXT := format('SELECT platform.%I(%L, %L, %L::jsonb)', p_tool, pg_temp.sul_id(1), p_agent, p_args);
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  BEGIN
    EXECUTE v_call INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.sul_lead(p_lead INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.sul_dossier('ai_agent_tool_get_lead_dossier_v1', 'sales', format('{"lead_id":"%s"}', pg_temp.sul_id(p_lead)))
$$;
CREATE FUNCTION pg_temp.sul_case(p_case INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.sul_dossier('ai_agent_tool_get_case_dossier_v1', 'curator-my', format('{"case_id":"%s"}', pg_temp.sul_id(p_case)))
$$;

-- 1 — the Admin, 2 — a curator, 3 — a sales person who owns leads.
CREATE TEMP TABLE sul_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO sul_actors VALUES (1, 'admin', TRUE), (2, 'curator', FALSE), (3, 'sales', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.sul_id(1), 'SUL Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.sul_id(100 + n), 'sul-' || n || '@example.invalid', '{}'::JSONB FROM sul_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.sul_id(200 + n), pg_temp.sul_id(100 + n), 'SUL Actor ' || n, 'active', 1 FROM sul_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.sul_id(300 + a.n), pg_temp.sul_id(1), pg_temp.sul_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin
  FROM sul_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.sul_id(401), pg_temp.sul_id(1), 'organization', pg_temp.sul_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.sul_id(1), pg_temp.sul_id(301), pg_temp.sul_id(401), 1, 1, TRUE, 'system', 'SUL synthetic scope', pg_temp.sul_id(601));

SELECT platform_private.ai_agents_ensure_rows(pg_temp.sul_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.sul_id(1) AND key IN ('sales', 'curator-my');

-- Replica mode skips triggers; every CHECK applies. Leads: 701 first stage, nobody; 702 first stage, a sales person;
-- 703 a later stage, nobody; 704 first stage, nobody, closed.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name)
  SELECT pg_temp.sul_id(500 + n), pg_temp.sul_id(1), 'SUL Client ' || n, 'sul client ' || n FROM generate_series(1, 4) n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state, created_at, updated_at) VALUES
  (pg_temp.sul_id(701), pg_temp.sul_id(1), pg_temp.sul_id(501), NULL, 'new', 'whatsapp', 'open', '2026-12-05 10:00+06', '2026-12-05 10:00+06'),
  (pg_temp.sul_id(702), pg_temp.sul_id(1), pg_temp.sul_id(502), pg_temp.sul_id(303), 'new', 'whatsapp', 'open', '2026-12-06 10:00+06', '2026-12-06 10:00+06'),
  (pg_temp.sul_id(703), pg_temp.sul_id(1), pg_temp.sul_id(503), NULL, 'qualified', 'website', 'open', '2026-12-07 10:00+06', '2026-12-07 10:00+06'),
  (pg_temp.sul_id(704), pg_temp.sul_id(1), pg_temp.sul_id(504), NULL, 'new', 'manual', 'disqualified', '2026-12-08 10:00+06', '2026-12-08 10:00+06');
-- Cases still waiting for a curator (a self-registered student: the lead is not handed off yet) for the unassigned lead 701
-- and the assigned lead 702, for the lead block of the case dossier.
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, source_key, student_display_name, target_country, target_degree,
  program_direction, operational_stage, state, current_scope_id, current_scope_version, admissions_direction, pipeline_stage,
  canonical_client_id, canonical_lead_id, created_at, updated_at)
  SELECT pg_temp.sul_id(800 + x.n), pg_temp.sul_id(1), pg_temp.sul_id(303), 'sul-case-' || x.n, 'SUL Student ' || x.n, 'Malaysia', 'bachelor',
    'MY', 'new', 'pending', pg_temp.sul_id(401), 1, 'MY', 'new',
    pg_temp.sul_id(500 + x.n), pg_temp.sul_id(700 + x.n), clock_timestamp(), clock_timestamp()
  FROM (VALUES (1), (2)) AS x(n);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. The «Этап» filter of «Маркетинг».
-- ---------------------------------------------------------------------------
SELECT pg_temp.sul_assert(pg_temp.sul_list('unsorted') -> 'ids' = '[701]' AND pg_temp.sul_list('unsorted') -> 'stages' = '["new"]',
  'unsorted: only the open first-stage lead with no owner; its row keeps the raw stage: ' || pg_temp.sul_list('unsorted')::TEXT);
SELECT pg_temp.sul_assert(pg_temp.sul_list('new') -> 'ids' = '[702]' AND (pg_temp.sul_list('new') ->> 'total')::INTEGER = 1,
  'new: only the first-stage lead that has an owner: ' || pg_temp.sul_list('new')::TEXT);
SELECT pg_temp.sul_assert(pg_temp.sul_list('qualified') -> 'ids' = '[703]', 'a later stage without an owner is still that stage');
SELECT pg_temp.sul_assert(pg_temp.sul_list('closed') -> 'ids' = '[704]', 'a closed lead with no owner is closed, not unsorted');
SELECT pg_temp.sul_assert(pg_temp.sul_list(NULL) -> 'ids' = '[701, 702, 703, 704]', 'no stage filter: every lead');
SELECT pg_temp.sul_assert(pg_temp.sul_list('new', TRUE) -> 'ids' = '[]' AND pg_temp.sul_list(NULL, TRUE) -> 'ids' = '[701, 703, 704]',
  '«Без ответственного» still works, alone and with the stage');
SELECT pg_temp.sul_assert(pg_temp.sul_list('won') ->> 'error' = '22023' AND pg_temp.sul_list('Неразобранное') ->> 'error' = '22023',
  'only the codes are accepted');

-- ---------------------------------------------------------------------------
-- 2. The dossiers the agents read.
-- ---------------------------------------------------------------------------
SELECT pg_temp.sul_lead(701) AS sul_l1 \gset
SELECT pg_temp.sul_assert(NOT (:'sul_l1'::JSONB ? 'error'), 'the lead dossier is returned: ' || :'sul_l1');
SELECT pg_temp.sul_assert(:'sul_l1'::JSONB #>> '{lead,sales_stage}' = 'Неразобранное' AND :'sul_l1'::JSONB #>> '{keys,sales_stage}' = 'new',
  'an unassigned first-stage lead is «Неразобранное», the key stays new: ' || :'sul_l1');
SELECT pg_temp.sul_assert(pg_temp.sul_lead(702) #>> '{lead,sales_stage}' = 'Лид распределён', 'an assigned first-stage lead keeps «Лид распределён»');
SELECT pg_temp.sul_assert(pg_temp.sul_lead(703) #>> '{lead,sales_stage}' = 'Лид квалифицирован', 'a later stage keeps its own word');
SELECT pg_temp.sul_assert(pg_temp.sul_lead(704) #>> '{lead,sales_stage}' = 'Закрыт', 'a closed lead keeps «Закрыт»');
SELECT pg_temp.sul_case(801) AS sul_c1 \gset
SELECT pg_temp.sul_assert(NOT (:'sul_c1'::JSONB ? 'error'), 'the case dossier is returned: ' || :'sul_c1');
SELECT pg_temp.sul_assert(:'sul_c1'::JSONB #>> '{lead,sales_stage}' = 'Неразобранное', 'the case dossier says the same about its lead: ' || :'sul_c1');
SELECT pg_temp.sul_assert(pg_temp.sul_case(802) #>> '{lead,sales_stage}' = 'Лид распределён', 'and keeps «Лид распределён» for an assigned one');

\echo SALES_UNSORTED_LABELS_SUITE_PASSED
ROLLBACK;
