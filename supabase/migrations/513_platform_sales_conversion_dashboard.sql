-- «Сегодня» отдела продаж: дашборд лидов и конверсии (слова владельца 31.12.2026: «ОП: это в сегодня — дешборд с конверсии по
-- воронкам/конверсия овералл/лиды»). Только чтение.
--
-- Определения «квалифицирован» и «передан» не заводятся заново: берутся из когорты «Маркетинга»
-- (platform_private.marketing_cohort, миграция 485). Здесь только то, чего у неё нет: встречи, источники для разбивки,
-- сравнение с прошлым периодом и права дашборда.
--
--  * Когорта — лиды, созданные за период по Бишкеку, без «admissions_direct» и «sales_report», как в «Маркетинге».
--  * «Назначена встреча» — стоит на шаге встречи («Назначена», «Проведена», «Не пришёл») или записан переход в такой шаг
--    или из него («из» нужно перенесённым: на каком этапе карточка пришла, перенос не записывал).
--    «Встреча проведена» — то же для «Встреча проведена». Передача без отметки встречи встречей не считается.
--  * Перенесён из amoCRM — карточку создал перенос (дата карточки равна дате сделки в amoCRM); сделка, дописанная в уже
--    существующую карточку, сюда не относится. Это обращения своего периода, в общий итог они входят. Лид телефонии —
--    карточку завёл звонок с незнакомого номера: отдельная группа вне итога.
--  * Прошлый период сравнивается, только если он начинается не раньше дня переноса из amoCRM: из сделок, закрытых до
--    переноса, в CRM есть не все, и сравнение с тем временем показывало бы рост, которого не было.
--  * Права: системный админ и тот, кому «назначать ответственных» выдано на всю организацию (руководитель продаж), видят весь
--    отдел; кто ведёт свои лиды продаж — только свои; кураторы и все прочие получают 42501. Проверка внутри функций.

BEGIN;

DO $sales_conversion_guard$
BEGIN
  IF to_regprocedure('platform.staff_sales_conversion_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'sales_conversion_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.marketing_cohort(uuid,date,date)') IS NULL
     OR to_regprocedure('platform_private.staff_works_sales(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'sales_conversion_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$sales_conversion_guard$;

-- Кто смотрит дашборд и отвечать ли ему всем отделом (team) или только его лидами.
CREATE FUNCTION platform_private.sales_conversion_actor(p_organization_id UUID)
RETURNS TABLE (membership_id UUID, team BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_membership UUID;
  v_team BOOLEAN;
BEGIN
  SELECT a.membership_id INTO v_membership FROM platform.current_actor_authority() AS a
  WHERE a.organization_id = p_organization_id AND a.membership_id IS NOT NULL;
  IF v_membership IS NULL
     OR platform_private.staff_works_sales(p_organization_id, v_membership) IS NOT TRUE
     OR platform_private.staff_has_permission(p_organization_id, v_membership, 'lead.read') IS NOT TRUE THEN
    RAISE EXCEPTION 'sales_conversion_forbidden' USING ERRCODE = '42501';
  END IF;
  v_team := EXISTS (
      SELECT 1 FROM platform_private.staff_membership_identity(p_organization_id, v_membership) AS i WHERE i.system_role = 'admin')
    OR EXISTS (
      SELECT 1 FROM platform.staff_role_assignments AS a
      JOIN platform.staff_role_definitions AS r ON r.organization_id = a.organization_id AND r.id = a.role_id
        AND r.status = 'active' AND r.current_bundle_id = a.bundle_id
      JOIN platform.role_bundle_versions AS b ON b.id = a.bundle_id AND b.status = 'published'
      JOIN platform.role_bundle_permissions AS bp ON bp.bundle_id = a.bundle_id AND bp.permission_key = 'lead.sales.owner.assign'
      WHERE a.organization_id = p_organization_id AND a.membership_id = v_membership AND a.revoked_at IS NULL
        AND a.scope_kind = 'organization' AND a.scope_key = p_organization_id::TEXT);
  IF NOT v_team
     AND platform_private.staff_has_permission(p_organization_id, v_membership, 'lead.sales.workflow.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'sales_conversion_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT v_membership, v_team;
END
$$;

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

-- Один лид когорты — одна строка: кто ответственный, откуда карточка и до чего дошёл. Без проверки прав: решают функции ниже.
CREATE FUNCTION platform_private.sales_conversion_facts(p_organization_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE (lead_id UUID, created_at TIMESTAMPTZ, day DATE, owner_membership_id UUID, client_name TEXT, client_phone TEXT,
  source_key TEXT, stage TEXT, source_group TEXT, qualified BOOLEAN, meeting BOOLEAN, met BOOLEAN, handed_off BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH cohort AS MATERIALIZED (
    SELECT c.lead_id, c.created_at, c.owner_membership_id, c.client_name, c.client_phone, c.stage, c.source_key, c.qualified,
      c.handed_off
    FROM platform_private.marketing_cohort(p_organization_id, p_from, p_to) AS c
  ), marks AS MATERIALIZED (
    SELECT e.lead_id,
      bool_or(e.source_system = 'amocrm' AND e.external_object_type = 'lead' AND e.observed_at = c.created_at) AS imported,
      bool_or(e.source_system = 'beeline_pbx' AND e.external_object_type = 'call_lead') AS auto_call
    FROM cohort AS c
    JOIN platform.external_identifiers AS e ON e.organization_id = p_organization_id AND e.lead_id = c.lead_id
    GROUP BY e.lead_id
  ), meetings AS MATERIALIZED (
    -- Записанные переходы в шаги встречи и из них: та же проверка «этап действительно сменился», что у квалификации в 485.
    SELECT r.lead_id,
      bool_or(r.desired_stage_key = 'meeting_completed' OR ae.before_state->>'stage_key' = 'meeting_completed') AS completed
    FROM platform_private.sales_lead_workflow_receipts AS r
    JOIN platform.audit_events AS ae ON ae.request_id = r.request_id AND ae.action = 'lead.sales.workflow.changed'
      AND ae.resource_id = r.lead_id
    WHERE r.organization_id = p_organization_id AND r.lead_id IN (SELECT cc.lead_id FROM cohort AS cc)
      AND (r.desired_stage_key IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show')
        OR ae.before_state->>'stage_key' IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show'))
      AND ae.before_state->>'stage_key' IS DISTINCT FROM ae.after_state->>'stage_key'
    GROUP BY r.lead_id
  )
  SELECT c.lead_id, c.created_at, (c.created_at AT TIME ZONE 'Asia/Bishkek')::DATE, c.owner_membership_id, c.client_name,
    c.client_phone, c.source_key, c.stage,
    CASE
      WHEN coalesce(m.imported, FALSE) THEN 'amocrm'
      WHEN c.source_key = 'phone_call' AND coalesce(m.auto_call, FALSE) THEN 'calls'
      WHEN c.source_key IN ('whatsapp', 'whatsapp_manual') THEN 'whatsapp'
      WHEN c.source_key IN ('instagram', 'website') THEN c.source_key
      ELSE 'other'
    END,
    c.qualified,
    coalesce(l.stage_key IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show'), FALSE) OR mt.lead_id IS NOT NULL,
    coalesce(l.stage_key = 'meeting_completed', FALSE) OR coalesce(mt.completed, FALSE),
    c.handed_off
  FROM cohort AS c
  JOIN platform.leads AS l ON l.organization_id = p_organization_id AND l.id = c.lead_id
  LEFT JOIN marks AS m ON m.lead_id = c.lead_id
  LEFT JOIN meetings AS mt ON mt.lead_id = c.lead_id
$$;

-- Цифры трёх периодов разом (сегодня, 7 дней, 30 дней) по ответственным и источникам: переключение периода и вкладки
-- человека не ходит на сервер. «previous» — лиды того же периода перед этим, к этому же часу; 0, если сравнивать не с чем.
CREATE FUNCTION platform.staff_sales_conversion_v1(p_organization_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  v_now TIMESTAMPTZ := statement_timestamp();
  v_today DATE := (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
  v_transfer DATE := platform_private.sales_transfer_day_v1(p_organization_id);
  v_rows JSONB;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_conversion_actor(p_organization_id);
  WITH facts AS MATERIALIZED (
    SELECT f.* FROM platform_private.sales_conversion_facts(p_organization_id, v_today - 59, v_today) AS f
    WHERE actor.team OR f.owner_membership_id = actor.membership_id
  ), periods (period, from_day, previous_from, previous_to, length) AS (VALUES
    ('today', v_today, v_today - 1, v_today - 1, INTERVAL '1 day'),
    ('week', v_today - 6, v_today - 13, v_today - 7, INTERVAL '7 days'),
    ('month', v_today - 29, v_today - 59, v_today - 30, INTERVAL '30 days')
  ), counted AS (
    SELECT p.period, f.owner_membership_id AS owner, f.source_group AS source, 1 AS leads,
      f.qualified::INTEGER AS qualified, f.meeting::INTEGER AS meeting, f.met::INTEGER AS met,
      f.handed_off::INTEGER AS handed, 0 AS previous
    FROM periods AS p JOIN facts AS f ON f.day BETWEEN p.from_day AND v_today
    UNION ALL
    SELECT p.period, f.owner_membership_id, f.source_group, 0, 0, 0, 0, 0, 1
    FROM periods AS p JOIN facts AS f ON f.day BETWEEN p.previous_from AND p.previous_to
      AND f.created_at <= v_now - p.length AND (v_transfer IS NULL OR p.previous_from >= v_transfer)
  ), grouped AS (
    SELECT period, owner, source, sum(leads) AS leads, sum(qualified) AS qualified, sum(meeting) AS meeting,
      sum(met) AS met, sum(handed) AS handed, sum(previous) AS previous
    FROM counted GROUP BY period, owner, source
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('period', g.period, 'owner', g.owner, 'source', g.source, 'leads', g.leads,
      'qualified', g.qualified, 'meeting', g.meeting, 'met', g.met, 'handed', g.handed, 'previous', g.previous)), '[]'::JSONB)
    INTO v_rows
  FROM grouped AS g;
  RETURN jsonb_build_object('scope', CASE WHEN actor.team THEN 'team' ELSE 'own' END, 'today', v_today, 'rows', v_rows);
END
$$;

-- Лиды за числом: тот же отбор, что у цифр выше, и только то, что смотрящему уже показано числом.
CREATE FUNCTION platform.staff_sales_conversion_leads_v1(p_organization_id UUID, p_period TEXT, p_source TEXT, p_step TEXT,
  p_owner_membership_id UUID DEFAULT NULL, p_unowned BOOLEAN DEFAULT FALSE, p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  v_today DATE := (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
  v_from DATE;
  v_result JSONB;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_conversion_actor(p_organization_id);
  v_from := CASE p_period WHEN 'today' THEN v_today WHEN 'week' THEN v_today - 6 WHEN 'month' THEN v_today - 29 END;
  IF v_from IS NULL
     OR p_source IS NULL OR p_source NOT IN ('total', 'whatsapp', 'instagram', 'website', 'other', 'amocrm', 'calls')
     OR p_step IS NULL OR p_step NOT IN ('leads', 'qualified', 'meeting', 'met', 'handed')
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
     OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'sales_conversion_invalid' USING ERRCODE = '22023';
  END IF;
  -- Свои лиды — только свои: чужого ответственного и ничьих не спросить.
  IF NOT actor.team
     AND (p_unowned IS TRUE OR (p_owner_membership_id IS NOT NULL AND p_owner_membership_id <> actor.membership_id)) THEN
    RAISE EXCEPTION 'sales_conversion_forbidden' USING ERRCODE = '42501';
  END IF;
  WITH picked AS MATERIALIZED (
    SELECT f.* FROM platform_private.sales_conversion_facts(p_organization_id, v_from, v_today) AS f
    WHERE (actor.team OR f.owner_membership_id = actor.membership_id)
      AND (p_owner_membership_id IS NULL OR f.owner_membership_id = p_owner_membership_id)
      AND (p_unowned IS NOT TRUE OR f.owner_membership_id IS NULL)
      AND (f.source_group = p_source OR (p_source = 'total' AND f.source_group <> 'calls'))
      AND CASE p_step WHEN 'leads' THEN TRUE WHEN 'qualified' THEN f.qualified WHEN 'meeting' THEN f.meeting
        WHEN 'met' THEN f.met WHEN 'handed' THEN f.handed_off END
  ), page AS (
    SELECT * FROM picked ORDER BY created_at DESC, lead_id LIMIT p_limit OFFSET p_offset
  )
  SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM picked),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('lead_id', g.lead_id, 'name', g.client_name,
          'phone', g.client_phone, 'source', g.source_key, 'created_at', g.created_at, 'stage', g.stage,
          'owner', (SELECT p.display_name FROM platform.organization_memberships AS m
                    JOIN platform.profiles AS p ON p.id = m.profile_id
                    WHERE m.organization_id = p_organization_id AND m.id = g.owner_membership_id))
        ORDER BY g.created_at DESC, g.lead_id) FROM page AS g), '[]'::JSONB))
    INTO v_result;
  RETURN v_result;
END
$$;

REVOKE ALL ON FUNCTION platform_private.sales_conversion_actor(UUID),
  platform_private.sales_conversion_facts(UUID, DATE, DATE)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform.staff_sales_conversion_v1(UUID),
  platform.staff_sales_conversion_leads_v1(UUID, TEXT, TEXT, TEXT, UUID, BOOLEAN, INTEGER, INTEGER)
  FROM PUBLIC, anon, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.staff_sales_conversion_v1(UUID),
  platform.staff_sales_conversion_leads_v1(UUID, TEXT, TEXT, TEXT, UUID, BOOLEAN, INTEGER, INTEGER)
  TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
