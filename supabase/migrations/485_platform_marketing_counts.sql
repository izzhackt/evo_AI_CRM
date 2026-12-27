-- 485 «Маркетинг»: «Квалифицированы» и «Переданы» считаются по тому, что с лидом сейчас (решение владельца 28.12.2026).
--
-- Что было не так. «Квалифицированы» не считали лидов, уже стоящих на «Лид квалифицирован» или дальше: считался только
-- записанный переход, а перенос из amoCRM ставил карточку сразу на её шаг. «Переданы» не считали дела, открытые из
-- открытого лида («Добавить студента», 378): записи передачи они не создают.
--
-- Что меняется в `platform_private.marketing_cohort` (только она; сигнатура, владелец и права прежние):
--  * «Переданы» — завершённая передача, как раньше, дело лида, которое уже взял куратор, или дело лида, ставшего
--    студентом. Дело саморегистрации, которое ещё ждёт куратора (лид открыт), передачей не считается;
--  * «Квалифицированы» — лид на шаге «Лид квалифицирован» или дальше, либо переход в этот шаг был записан, либо передан;
--  * этап в списке заявок: переданный лид, ставший студентом (`converted`), — «Переданы», а не «Закрыт».
-- Воронка «Отчётов» (src/lib/v3/funnel-source.ts) не меняется.
--
-- Тело заменяется целиком (CREATE OR REPLACE), но только если действующее тело ровно то, на которое написана миграция
-- (md5 исходника): иначе миграция падает, а не затирает чужую правку. Повторное применение тоже падает.

BEGIN;

DO $a485_anchor$
BEGIN
  IF to_regprocedure('platform_private.marketing_cohort(uuid,date,date)') IS NULL THEN
    RAISE EXCEPTION 'a485_missing' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform_private.marketing_cohort(uuid,date,date)'::regprocedure)
      IS DISTINCT FROM '9a714f8debc265157cf4253dc37a9a33' THEN
    RAISE EXCEPTION 'a485_cohort_anchor_drift: the function is not the definition 485 was written against'
      USING ERRCODE = '55000';
  END IF;
END
$a485_anchor$;

CREATE OR REPLACE FUNCTION platform_private.marketing_cohort(p_organization_id uuid, p_from date, p_to date)
 RETURNS TABLE(lead_id uuid, created_at timestamp with time zone, lifecycle_state platform.lead_lifecycle_state, source_key text, client_name text, client_phone text, owner_membership_id uuid, stage text, channel text, basis text, corrected boolean, ai_assistant boolean, campaign text, landing_path text, qualified boolean, handed_off boolean, contract_signed_on date, contract_linked boolean, paid boolean, paid_amount_minor bigint, paid_currency text, paid_source text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = ''
AS $function$
  WITH cohort AS MATERIALIZED (
    SELECT l.id,l.created_at,l.lifecycle_state,l.stage_key,l.source_key,l.current_owner_membership_id,
      c.display_name,c.normalized_phone
    FROM platform.leads l LEFT JOIN platform.clients c ON c.organization_id=l.organization_id AND c.id=l.client_id
    WHERE l.organization_id=p_organization_id
      AND l.source_key NOT IN ('admissions_direct','sales_report')
      AND l.created_at>=p_from::TIMESTAMP AT TIME ZONE 'Asia/Bishkek'
      AND l.created_at<(p_to+1)::TIMESTAMP AT TIME ZONE 'Asia/Bishkek'
  ), ids AS MATERIALIZED (SELECT coalesce(array_agg(c.id),ARRAY[]::UUID[]) AS ids FROM cohort c),
  handoffs AS MATERIALIZED (
    SELECT h.lead_id FROM platform_private.sales_lead_handoffs(p_organization_id,(SELECT ids.ids FROM ids)) h
  ), transferred AS MATERIALIZED (
    -- 485: «передан» — завершённая передача, дело лида, которое уже взял куратор (handoff_at), или дело лида, ставшего
    -- студентом: «Добавить студента» из открытого лида (378) записи передачи не делает, а куратора может ещё не быть.
    -- Дело саморегистрации, ждущее куратора (лид открыт), передачей не считается: его никто не передавал.
    SELECT h.lead_id FROM handoffs h
    UNION
    SELECT cc.id FROM cohort cc
      JOIN platform.student_cases sc ON sc.organization_id=p_organization_id AND sc.canonical_lead_id=cc.id
    WHERE sc.handoff_at IS NOT NULL OR cc.lifecycle_state='converted'
  ), channels AS MATERIALIZED (
    SELECT * FROM platform_private.lead_channels(p_organization_id,(SELECT ids.ids FROM ids))
  ), entered_qualified AS MATERIALIZED (
    SELECT DISTINCT r.lead_id FROM platform_private.sales_lead_workflow_receipts r
    JOIN platform.audit_events ae ON ae.request_id=r.request_id AND ae.action='lead.sales.workflow.changed'
      AND ae.resource_id=r.lead_id
    WHERE r.organization_id=p_organization_id AND r.lead_id IN (SELECT cc.id FROM cohort cc)
      AND r.desired_stage_key='qualified'
      AND ae.before_state->>'stage_key' IS DISTINCT FROM ae.after_state->>'stage_key'
  ), sale AS MATERIALIZED (
    SELECT DISTINCT ON (x.lead_id) x.lead_id,x.signing_date,x.linked FROM (
      SELECT r.lead_id,NULLIF(r.fields->>'signing_date','')::DATE AS signing_date,FALSE AS linked
        FROM platform_private.sales_register r
        WHERE r.organization_id=p_organization_id AND NOT r.archived AND r.withdrawal_kind IS NULL AND r.lead_id IN (SELECT cc.id FROM cohort cc)
      UNION ALL
      SELECT r.linked_lead_id,NULLIF(r.fields->>'signing_date','')::DATE,TRUE
        FROM platform_private.sales_register r
        WHERE r.organization_id=p_organization_id AND NOT r.archived AND r.withdrawal_kind IS NULL AND r.linked_lead_id IN (SELECT cc.id FROM cohort cc)
    ) x WHERE x.signing_date IS NOT NULL
    ORDER BY x.lead_id,x.linked,x.signing_date
  ), case_money_by_currency AS MATERIALIZED (
    -- Net of payments minus refunds per currency: currencies are never added together, so one
    -- currency's refund cannot cancel another currency's payment.
    SELECT sc.canonical_lead_id AS lead_id,e.currency,
      coalesce(sum(e.amount_minor) FILTER (WHERE e.event_type='payment'),0)
        -coalesce(sum(e.amount_minor) FILTER (WHERE e.event_type='refund'),0) AS net
    FROM platform.student_cases sc
    JOIN platform.payment_events e ON e.organization_id=sc.organization_id AND e.student_case_id=sc.id
    JOIN platform.payment_obligations o ON o.organization_id=e.organization_id AND o.id=e.payment_obligation_id
      AND o.category='evo_service_fee' AND o.archived_at IS NULL
    WHERE sc.organization_id=p_organization_id AND sc.canonical_lead_id IN (SELECT cc.id FROM cohort cc)
    GROUP BY sc.canonical_lead_id,e.currency
  ), case_money AS MATERIALIZED (
    -- paid: some currency has a positive net; the amount is named only when exactly one does.
    SELECT m.lead_id,count(*) FILTER (WHERE m.net>0) AS paid_currencies,
      sum(m.net) FILTER (WHERE m.net>0) AS net,min(m.currency) FILTER (WHERE m.net>0) AS currency
    FROM case_money_by_currency m GROUP BY m.lead_id
  ), gate AS MATERIALIZED (
    SELECT g.lead_id,g.first_payment_amount,g.first_payment_currency FROM platform.lead_admissions_gates g
    WHERE g.organization_id=p_organization_id AND g.lead_id IN (SELECT cc.id FROM cohort cc)
      AND g.first_payment_received_date IS NOT NULL
  ), report_paid AS MATERIALIZED (
    SELECT p.lead_id,p.minor,p.currency FROM (
      SELECT r.lead_id,
        CASE WHEN r.fields->>'paid_minor' ~ '^[0-9]{1,13}$' AND r.fields->>'paid_currency' ~ '^[A-Z]{3}$'
          THEN (r.fields->>'paid_minor')::BIGINT END AS minor,
        r.fields->>'paid_currency' AS currency
      FROM platform_private.sales_register r
      WHERE r.organization_id=p_organization_id AND NOT r.archived AND r.lead_id IN (SELECT cc.id FROM cohort cc)
    ) p WHERE p.minor>0
  )
  SELECT c.id,c.created_at,c.lifecycle_state,c.source_key,left(c.display_name,300),c.normalized_phone,
    c.current_owner_membership_id,
    -- 485: переданный лид, ставший студентом, — «Переданы», а не «Закрыт».
    CASE WHEN c.lifecycle_state='converted' AND tr.lead_id IS NOT NULL THEN 'handed_off'
      ELSE platform_private.sales_lead_stage(c.lifecycle_state,c.stage_key,tr.lead_id IS NOT NULL) END,
    ch.channel,ch.basis,ch.corrected,ch.ai_assistant,
    (SELECT t.utm_campaign FROM platform_private.lead_attribution_touches t
      WHERE t.organization_id=p_organization_id AND t.lead_id=c.id AND t.touch_kind='website_form' AND NOT t.is_repeat
        AND t.utm_campaign IS NOT NULL ORDER BY t.created_at,t.id LIMIT 1),
    (SELECT t.landing_path FROM platform_private.lead_attribution_touches t
      WHERE t.organization_id=p_organization_id AND t.lead_id=c.id AND t.touch_kind='website_form' AND NOT t.is_repeat
        AND t.landing_path IS NOT NULL ORDER BY t.created_at,t.id LIMIT 1),
    -- 485: квалифицирован тот, кто стоит на «Лид квалифицирован» или дальше (порядок шагов — миграция 459), чей переход
    -- в него был записан раньше, или кто передан. Переданных поэтому не бывает больше, чем квалифицированных.
    c.stage_key IN ('qualified','region','meeting_scheduled','meeting_completed','meeting_no_show','potential','partnership')
      OR eq.lead_id IS NOT NULL OR tr.lead_id IS NOT NULL,
    tr.lead_id IS NOT NULL,
    s.signing_date,
    coalesce(s.linked,FALSE),
    coalesce(cm.paid_currencies,0)>0 OR g.lead_id IS NOT NULL OR rp.lead_id IS NOT NULL,
    CASE WHEN coalesce(cm.paid_currencies,0)>0 THEN CASE WHEN cm.paid_currencies=1 THEN cm.net END
      WHEN g.lead_id IS NOT NULL THEN round(g.first_payment_amount*100)::BIGINT
      WHEN rp.lead_id IS NOT NULL THEN rp.minor END,
    CASE WHEN coalesce(cm.paid_currencies,0)>0 THEN CASE WHEN cm.paid_currencies=1 THEN cm.currency END
      WHEN g.lead_id IS NOT NULL THEN g.first_payment_currency
      WHEN rp.lead_id IS NOT NULL THEN rp.currency END,
    CASE WHEN coalesce(cm.paid_currencies,0)>0 THEN 'case' WHEN g.lead_id IS NOT NULL THEN 'gate'
      WHEN rp.lead_id IS NOT NULL THEN 'report' END
  FROM cohort c
  LEFT JOIN transferred tr ON tr.lead_id=c.id
  LEFT JOIN channels ch ON ch.lead_id=c.id
  LEFT JOIN entered_qualified eq ON eq.lead_id=c.id
  LEFT JOIN sale s ON s.lead_id=c.id
  LEFT JOIN case_money cm ON cm.lead_id=c.id
  LEFT JOIN gate g ON g.lead_id=c.id
  LEFT JOIN report_paid rp ON rp.lead_id=c.id
$function$;

COMMIT;
