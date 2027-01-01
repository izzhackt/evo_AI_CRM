-- Когорта продаж с отметками: одна на «Сегодня» отдела продаж и отчёт «Директора» (план исправлений ИИ-агентов 01.01.2027,
-- п. 5.2: одно определение на число). Кто «новый лид» и кто «квалифицирован» и «передан», решает только когорта
-- «Маркетинга» (platform_private.marketing_cohort, миграции 485 и 514: без карточек «admissions_direct» и «sales_report»
-- и без лидов, закрытых как партнёры). Здесь к ней добавлены только отметки, которых у неё нет. Только чтение.
--
--  * imported — карточку завёл перенос из amoCRM (дата карточки равна дате сделки). Сделка, дописанная в уже бывшую
--    карточку, не считается.
--  * from_calls — карточку завела телефония по звонку с незнакомого номера (не перенос).
--  * meeting и met — стоит на шаге встречи («Назначена», «Проведена», «Не пришёл»; met — только «Проведена») или записан
--    переход в такой шаг или из него («из» нужно перенесённым: на каком этапе карточка пришла, перенос не записывал).
--    Передача без отметки встречи встречей не считается.
--  * stage_changed — у лида есть хоть одна записанная смена этапа.
--
-- Прав функция не проверяет: она закрыта для всех ролей, вызывают её только функции со своей проверкой.

BEGIN;

DO $sales_cohort_guard$
BEGIN
  IF to_regprocedure('platform_private.sales_cohort_facts_v1(uuid,date,date)') IS NOT NULL THEN
    RAISE EXCEPTION 'sales_cohort_facts_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.marketing_cohort(uuid,date,date)') IS NULL THEN
    RAISE EXCEPTION 'sales_cohort_facts_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$sales_cohort_guard$;

-- День переноса из amoCRM — первый, когда перенос сам завёл карточку (дата карточки равна дате сделки); NULL — переноса
-- не было. Одно определение на дашборд и отчёт «Директора».
CREATE OR REPLACE FUNCTION platform_private.sales_transfer_day_v1(p_organization_id UUID)
RETURNS DATE LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (min(e.imported_at) AT TIME ZONE 'Asia/Bishkek')::DATE
  FROM platform.external_identifiers AS e
  JOIN platform.leads AS l ON l.organization_id = e.organization_id AND l.id = e.lead_id AND l.created_at = e.observed_at
  WHERE e.organization_id = p_organization_id AND e.source_system = 'amocrm' AND e.external_object_type = 'lead'
$$;
REVOKE ALL ON FUNCTION platform_private.sales_transfer_day_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Один лид когорты — одна строка. Дни считаются по Бишкеку, как в «Маркетинге».
CREATE FUNCTION platform_private.sales_cohort_facts_v1(p_organization_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE (lead_id UUID, created_at TIMESTAMPTZ, day DATE, owner_membership_id UUID, client_name TEXT, client_phone TEXT,
  source_key TEXT, stage TEXT, lead_stage_key TEXT, lifecycle_state TEXT, interest_direction TEXT, qualified BOOLEAN,
  handed_off BOOLEAN, meeting BOOLEAN, met BOOLEAN, stage_changed BOOLEAN, imported BOOLEAN, from_calls BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH cohort AS MATERIALIZED (
    SELECT c.lead_id, c.created_at, c.owner_membership_id, c.client_name, c.client_phone, c.source_key, c.stage,
      c.lifecycle_state::TEXT AS lifecycle_state, c.qualified, c.handed_off
    FROM platform_private.marketing_cohort(p_organization_id, p_from, p_to) AS c
  ), marks AS MATERIALIZED (
    SELECT e.lead_id,
      bool_or(e.source_system = 'amocrm' AND e.external_object_type = 'lead' AND e.observed_at = c.created_at) AS imported,
      bool_or(e.source_system = 'beeline_pbx' AND e.external_object_type = 'call_lead') AS auto_call
    FROM cohort AS c
    JOIN platform.external_identifiers AS e ON e.organization_id = p_organization_id AND e.lead_id = c.lead_id
    GROUP BY e.lead_id
  ), history AS MATERIALIZED (
    -- Записанные смены этапа: та же проверка «этап действительно сменился», что у квалификации в 485.
    SELECT r.lead_id,
      bool_or(r.desired_stage_key IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show')
        OR ae.before_state->>'stage_key' IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show')) AS meeting,
      bool_or(r.desired_stage_key = 'meeting_completed' OR ae.before_state->>'stage_key' = 'meeting_completed') AS completed
    FROM platform_private.sales_lead_workflow_receipts AS r
    JOIN platform.audit_events AS ae ON ae.request_id = r.request_id AND ae.action = 'lead.sales.workflow.changed'
      AND ae.resource_id = r.lead_id
    WHERE r.organization_id = p_organization_id AND r.lead_id IN (SELECT cc.lead_id FROM cohort AS cc)
      AND ae.before_state->>'stage_key' IS DISTINCT FROM ae.after_state->>'stage_key'
    GROUP BY r.lead_id
  )
  SELECT c.lead_id, c.created_at, (c.created_at AT TIME ZONE 'Asia/Bishkek')::DATE, c.owner_membership_id, c.client_name,
    c.client_phone, c.source_key, c.stage, l.stage_key, c.lifecycle_state, l.interest_direction, c.qualified, c.handed_off,
    coalesce(l.stage_key IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show'), FALSE) OR coalesce(h.meeting, FALSE),
    coalesce(l.stage_key = 'meeting_completed', FALSE) OR coalesce(h.completed, FALSE),
    h.lead_id IS NOT NULL,
    coalesce(m.imported, FALSE),
    coalesce(NOT coalesce(m.imported, FALSE) AND c.source_key = 'phone_call' AND m.auto_call, FALSE)
  FROM cohort AS c
  JOIN platform.leads AS l ON l.organization_id = p_organization_id AND l.id = c.lead_id
  LEFT JOIN marks AS m ON m.lead_id = c.lead_id
  LEFT JOIN history AS h ON h.lead_id = c.lead_id
$$;
REVOKE ALL ON FUNCTION platform_private.sales_cohort_facts_v1(UUID, DATE, DATE)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

COMMIT;
