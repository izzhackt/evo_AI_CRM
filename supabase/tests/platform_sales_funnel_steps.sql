\set ON_ERROR_STOP on
-- Boundary suite for migration 459 «шаги воронки продаж — как в amoCRM».
-- Runs on the real chain right after 459 inside one transaction that is rolled back. Synthetic people only.
--
-- Proves:
--  1. the staff command moves a lead through every step of the new funnel, one receipt per step; the removed step «Связались» and
--     an unknown step are refused by the command and by the table;
--  2. the board read returns the lead on a new step and filters by it; an unknown filter is refused;
--  3. the funnel numbers list the steps in the new order and count the lead once;
--  4. «Маркетинг» filters by a new step;
--  5. the AI dossier knows a word for every step the table allows.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A459_SALES_FUNNEL_STEPS_SUITE_START

CREATE FUNCTION pg_temp.a459_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('45900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a459_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A459: %', message; END IF;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a459_id(INTEGER), pg_temp.a459_assert(BOOLEAN, TEXT) TO authenticated;

INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a459_id(1), 'A459 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a459_id(101), 'a459-101@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a459_id(201), pg_temp.a459_id(101), 'A459 Person 1', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.a459_id(301), pg_temp.a459_id(1), pg_temp.a459_id(201), 'active', 'admin'::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a459_id(501), pg_temp.a459_id(1), 'organization', pg_temp.a459_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a459_id(1), pg_temp.a459_id(301), pg_temp.a459_id(501), 1, 1, TRUE, 'system', 'A459 synthetic organization scope', pg_temp.a459_id(601));
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone)
  VALUES (pg_temp.a459_id(701), pg_temp.a459_id(1), 'A459 Applicant', 'a459 applicant', '+996000459001', '+996000459001');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  VALUES (pg_temp.a459_id(801), pg_temp.a459_id(1), pg_temp.a459_id(701), pg_temp.a459_id(301), 'new', 'manual', 'open');

-- The funnel of the board, in order (PLATFORM_SALES_STAGES): `tests/sales-pipeline-steps.test.mjs` compares it with the TypeScript list.
CREATE TEMP TABLE a459_steps(position INTEGER, key TEXT);
INSERT INTO a459_steps VALUES (1, 'new'), (2, 'no_answer'), (3, 'qualified'), (4, 'region'), (5, 'meeting_scheduled'),
  (6, 'meeting_completed'), (7, 'meeting_no_show'), (8, 'potential'), (9, 'partnership');
GRANT SELECT ON a459_steps TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a459_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a459_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a459_claims \gset
SET LOCAL request.jwt.claims TO :'a459_claims';
SET LOCAL ROLE authenticated;

-- ---------------------------------------------------------------------------
-- 1. Every step by the staff command; 2–4. what the board, the numbers and «Маркетинг» read on that step.
-- ---------------------------------------------------------------------------
DO $a459_walk$
DECLARE step RECORD; answer JSONB; version BIGINT := 1; stages JSONB;
BEGIN
  FOR step IN SELECT * FROM a459_steps WHERE key <> 'new' ORDER BY position LOOP
    answer := to_jsonb(platform.mutate_sales_lead_workflow(pg_temp.a459_id(801), version, pg_temp.a459_id(9000 + step.position),
      step.key, pg_temp.a459_id(301), NULL, NULL, TRUE, NULL));
    version := version + 1;
    PERFORM pg_temp.a459_assert(answer::TEXT LIKE '%' || step.key || '%', 'the command answers with the step ' || step.key);
    PERFORM pg_temp.a459_assert((SELECT count(*) = 1 AND bool_and(page.lead_id = pg_temp.a459_id(801) AND page.stage_key = step.key)
      FROM platform.staff_sales_lead_page(25, NULL, NULL, 'all', step.key) AS page), 'the board filters by ' || step.key);
    PERFORM pg_temp.a459_assert((SELECT count(*) = 0 FROM platform.staff_sales_lead_page(25, NULL, NULL, 'all', 'new') AS page),
      'the lead has left the first step');
    stages := platform.current_sales_funnel(pg_temp.a459_id(1)) -> 'stages';
    PERFORM pg_temp.a459_assert((SELECT array_agg(item ->> 'key' ORDER BY ordinality) FROM jsonb_array_elements(stages) WITH ORDINALITY AS t(item, ordinality))
      = (SELECT array_agg(s.key ORDER BY s.position) FROM a459_steps s), 'the numbers keep the order of the funnel: ' || stages::TEXT);
    PERFORM pg_temp.a459_assert((SELECT bool_and((item ->> 'count')::INTEGER = CASE item ->> 'key' WHEN step.key THEN 1 ELSE 0 END)
      FROM jsonb_array_elements(stages) AS item), 'the lead is counted once, on ' || step.key || ': ' || stages::TEXT);
  END LOOP;

  BEGIN
    PERFORM platform.mutate_sales_lead_workflow(pg_temp.a459_id(801), version, pg_temp.a459_id(9100), 'a459_unknown', pg_temp.a459_id(301), NULL, NULL, TRUE, NULL);
    RAISE EXCEPTION 'A459: an unknown step was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM platform.mutate_sales_lead_workflow(pg_temp.a459_id(801), version, pg_temp.a459_id(9101), 'contacting', pg_temp.a459_id(301), NULL, NULL, TRUE, NULL);
    RAISE EXCEPTION 'A459: the removed step «Связались» was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM * FROM platform.staff_sales_lead_page(25, NULL, NULL, 'all', 'a459_unknown');
    RAISE EXCEPTION 'A459: an unknown board filter was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END
$a459_walk$;

-- The lead stands on the last step now.
SELECT pg_temp.a459_assert(platform.marketing_leads_v1(current_date - 1, current_date + 1, p_stage => 'partnership')::TEXT LIKE '%' || pg_temp.a459_id(801) || '%'
  AND platform.marketing_leads_v1(current_date - 1, current_date + 1, p_stage => 'region')::TEXT NOT LIKE '%' || pg_temp.a459_id(801) || '%',
  '«Маркетинг» filters by a new step');
RESET ROLE;
SET LOCAL request.jwt.claims TO '';

SELECT pg_temp.a459_assert((SELECT array_agg(receipt.desired_stage_key ORDER BY receipt.resulting_workflow_version)
    FROM platform_private.sales_lead_workflow_receipts receipt WHERE receipt.lead_id = pg_temp.a459_id(801))
  = (SELECT array_agg(s.key ORDER BY s.position) FROM a459_steps s WHERE s.key <> 'new'), 'one receipt per step');
DO $a459_table$
BEGIN
  UPDATE platform.leads SET stage_key = 'a459_unknown' WHERE id = pg_temp.a459_id(801);
  RAISE EXCEPTION 'A459: the table accepted an unknown step';
EXCEPTION WHEN check_violation THEN NULL;
END
$a459_table$;

DO $a459_removed$
BEGIN
  UPDATE platform.leads SET stage_key = 'contacting' WHERE id = pg_temp.a459_id(801);
  RAISE EXCEPTION 'A459: the table accepted the removed step «Связались»';
EXCEPTION WHEN check_violation THEN NULL;
END
$a459_removed$;

-- ---------------------------------------------------------------------------
-- 5. A word for every step.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a459_assert(count(DISTINCT platform_private.ai_agent_dossier_word('sales_stage', s.key)) = 9
  AND bool_and(platform_private.ai_agent_dossier_word('sales_stage', s.key) <> s.key), 'every step has its own word') FROM a459_steps s;
SELECT pg_temp.a459_assert(platform_private.ai_agent_dossier_word('sales_stage', 'no_answer') = 'Недозвон'
  AND platform_private.ai_agent_dossier_word('sales_stage', 'contacting') = 'Связались', '«Недозвон», and history still has its word');

\echo A459_SALES_FUNNEL_STEPS_SUITE_PASSED
ROLLBACK;
