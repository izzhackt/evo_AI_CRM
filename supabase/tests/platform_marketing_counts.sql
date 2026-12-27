\set ON_ERROR_STOP on
-- Boundary suite for migration 485 «„Квалифицированы“ и „Переданы“ в „Маркетинге“». Runs on the real chain right after
-- 485 inside one transaction that is rolled back. Synthetic data only; rows are written directly (triggers off), because
-- only the read is under test.
--
-- Proves, lead by lead, what platform_private.marketing_cohort answers (этап / квалифицирован / передан):
--  * квалифицирован тот, кто стоит на «Лид квалифицирован» или дальше, без записи перехода (так переносила amoCRM), и тот,
--    чей переход был записан, хотя потом лид вернули назад;
--  * передан тот, у кого завершённая передача, дело, уже взятое куратором, или кто уже стал студентом и имеет дело;
--    дело саморегистрации, ждущее куратора, — не передача;
--  * переданный лид, ставший студентом, — «Переданы», а не «Закрыт»; отказ остаётся «Закрыт»;
--  * переданных не бывает без квалификации (иначе экран не разберёт ответ), права функции прежние.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A485_MARKETING_COUNTS_SUITE_START

CREATE FUNCTION pg_temp.a485_id(n INTEGER) RETURNS UUID LANGUAGE sql IMMUTABLE AS $$
  SELECT ('48500000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a485_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A485: %', message; END IF;
END
$$;

-- One row per lead: what it is, then what «Маркетинг» must say about it.
--   dela:  NULL — дела нет; 'pending' — ждёт куратора; 'active' / 'closed' — у куратора / завершено
--   entry: переход в «qualified» был записан раньше
CREATE TEMP TABLE a485_leads(k INTEGER, lifecycle TEXT, stage_key TEXT, source TEXT, dela TEXT, record BOOLEAN, entry BOOLEAN,
  stage TEXT, qualified BOOLEAN, handed_off BOOLEAN);
INSERT INTO a485_leads VALUES
  (11, 'open',         'new',               'website',              NULL,      FALSE, FALSE, 'new',               FALSE, FALSE),
  (12, 'open',         'meeting_scheduled', 'other',                NULL,      FALSE, FALSE, 'meeting_scheduled', TRUE,  FALSE),
  (13, 'open',         'qualified',         'whatsapp',             NULL,      FALSE, FALSE, 'qualified',         TRUE,  FALSE),
  (14, 'open',         'no_answer',         'phone_call',           NULL,      FALSE, FALSE, 'no_answer',         FALSE, FALSE),
  (15, 'converted',    'new',               'phone_call',           'active',  FALSE, FALSE, 'handed_off',        TRUE,  TRUE),
  (16, 'open',         'new',               'platform_application', 'pending', FALSE, FALSE, 'new',               FALSE, FALSE),
  (17, 'disqualified', 'meeting_completed', 'other',                NULL,      FALSE, FALSE, 'closed',            TRUE,  FALSE),
  (18, 'open',         'new',               'website',              'active',  TRUE,  FALSE, 'handed_off',        TRUE,  TRUE),
  (19, 'converted',    'potential',         'other',                'closed',  FALSE, FALSE, 'handed_off',        TRUE,  TRUE),
  (20, 'open',         'no_answer',         'website',              NULL,      FALSE, TRUE,  'no_answer',         TRUE,  FALSE),
  (21, 'disqualified', 'new',               'other',                'active',  FALSE, FALSE, 'closed',            TRUE,  TRUE),
  (22, 'open',         'partnership',       'other',                NULL,      FALSE, FALSE, 'partnership',       TRUE,  FALSE),
  (23, 'converted',    'new',               'instagram',            NULL,      FALSE, FALSE, 'closed',            FALSE, FALSE),
  (24, 'open',         'region',            'other',                NULL,      FALSE, FALSE, 'region',            TRUE,  FALSE),
  (25, 'open',         'meeting_no_show',   'other',                NULL,      FALSE, FALSE, 'meeting_no_show',   TRUE,  FALSE),
  (26, 'open',         'potential',         'other',                NULL,      FALSE, FALSE, 'potential',         TRUE,  FALSE),
  (27, 'open',         'new',               'website',              'pending', TRUE,  FALSE, 'handed_off',        TRUE,  TRUE),
  (28, 'converted',    'new',               'other',                'pending', FALSE, FALSE, 'handed_off',        TRUE,  TRUE);

SET LOCAL session_replication_role = replica;
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a485_id(1), 'A485 Fictional organization');
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone)
SELECT pg_temp.a485_id(100 + k), pg_temp.a485_id(1), 'A485 Client ' || k,
  platform_private.normalize_person_name('A485 Client ' || k), '+99655520' || lpad(k::TEXT, 4, '0'),
  platform_private.normalize_person_phone('+99655520' || lpad(k::TEXT, 4, '0'))
FROM a485_leads;
INSERT INTO platform.leads(id, organization_id, client_id, stage_key, source_key, lifecycle_state, created_at, updated_at)
SELECT pg_temp.a485_id(200 + k), pg_temp.a485_id(1), pg_temp.a485_id(100 + k), stage_key, source,
  lifecycle::platform.lead_lifecycle_state, TIMESTAMPTZ '2026-09-10 10:00+06', TIMESTAMPTZ '2026-09-10 10:00+06'
FROM a485_leads;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, state, handoff_at, closed_at, current_scope_id, current_scope_version,
  canonical_lead_id, canonical_client_id)
SELECT pg_temp.a485_id(300 + k), pg_temp.a485_id(1), pg_temp.a485_id(2),
  CASE WHEN dela = 'pending' THEN NULL ELSE pg_temp.a485_id(3) END, 'synthetic:a485:' || k, 'A485 Student ' || k,
  dela::platform.student_case_state,
  CASE WHEN dela = 'pending' THEN NULL ELSE TIMESTAMPTZ '2026-09-11 10:00+06' END,
  CASE WHEN dela = 'closed' THEN TIMESTAMPTZ '2026-09-20 10:00+06' END,
  pg_temp.a485_id(400 + k), 1, pg_temp.a485_id(200 + k), pg_temp.a485_id(100 + k)
FROM a485_leads WHERE dela IS NOT NULL;
INSERT INTO platform.sales_admissions_handoffs(id, organization_id, lead_id, client_id, student_case_id, source_key,
  handoff_mode, reason, actor_membership_id, actor_profile_id, admissions_owner_membership_id, gate_version,
  gate_state, workflow_version, sales_context, client_context, provenance, conversation_links, handed_off_at)
SELECT pg_temp.a485_id(500 + k), pg_temp.a485_id(1), pg_temp.a485_id(200 + k), pg_temp.a485_id(100 + k),
  pg_temp.a485_id(300 + k), 'canonical-lead:' || pg_temp.a485_id(200 + k)::TEXT, 'normal', 'A485 synthetic handoff',
  pg_temp.a485_id(2), pg_temp.a485_id(4), pg_temp.a485_id(3), 1, 'satisfied', 1, '{}'::JSONB, '{}'::JSONB,
  '[]'::JSONB, '[]'::JSONB, TIMESTAMPTZ '2026-09-11 10:00+06'
FROM a485_leads WHERE record;
INSERT INTO platform_private.sales_lead_workflow_receipts(request_id, organization_id, actor_membership_id,
  actor_profile_id, lead_id, expected_workflow_version, desired_stage_key, clear_next_action,
  resulting_workflow_version, result)
SELECT pg_temp.a485_id(600 + k), pg_temp.a485_id(1), pg_temp.a485_id(2), pg_temp.a485_id(4), pg_temp.a485_id(200 + k),
  1, 'qualified', TRUE, 2, '{}'::JSONB
FROM a485_leads WHERE entry;
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id)
SELECT pg_temp.a485_id(1), 'system', 'a485-suite', 'lead.sales.workflow.changed', 'lead', pg_temp.a485_id(200 + k),
  '{"stage_key":"new"}'::JSONB, '{"stage_key":"qualified"}'::JSONB, 'A485 synthetic move', pg_temp.a485_id(600 + k)
FROM a485_leads WHERE entry;
SET LOCAL session_replication_role = origin;

-- 1. Every lead answers exactly what the table above says.
WITH answered AS (
  SELECT c.lead_id, c.stage, c.qualified, c.handed_off
  FROM platform_private.marketing_cohort(pg_temp.a485_id(1), DATE '2026-09-01', DATE '2026-09-30') AS c
), expected AS (
  SELECT pg_temp.a485_id(200 + k) AS lead_id, k, stage, qualified, handed_off FROM a485_leads
)
SELECT pg_temp.a485_assert(count(*) = 0, 'wrong answers: ' || coalesce(string_agg(format('L%s answered %s/%s/%s, expected %s/%s/%s',
    e.k, a.stage, a.qualified, a.handed_off, e.stage, e.qualified, e.handed_off), '; ' ORDER BY e.k), ''))
FROM expected AS e FULL JOIN answered AS a USING (lead_id)
WHERE (a.stage, a.qualified, a.handed_off) IS DISTINCT FROM (e.stage, e.qualified, e.handed_off);

-- 2. The screen refuses an answer where more leads are handed off than qualified.
SELECT pg_temp.a485_assert(count(*) FILTER (WHERE c.handed_off AND c.qualified IS NOT TRUE) = 0 AND count(*) = 18,
  'a handed-off lead is not qualified, or a lead is missing')
FROM platform_private.marketing_cohort(pg_temp.a485_id(1), DATE '2026-09-01', DATE '2026-09-30') AS c;

-- 3. Rights and safety properties are as before: the read stays private.
SELECT pg_temp.a485_assert(p.prosecdef AND p.proconfig = ARRAY['search_path=""']
  AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'),
  'marketing_cohort must stay SECURITY DEFINER, empty search_path, closed to client roles')
FROM pg_catalog.pg_proc AS p WHERE p.oid = 'platform_private.marketing_cohort(uuid,date,date)'::regprocedure;

\echo A485_MARKETING_COUNTS_SUITE_PASSED
ROLLBACK;
