-- ============================================================
-- 431_platform_lead_timeline_events.sql
--
-- «События CRM в ленте чата» (владелец 11.12.2026: «Inline System Events … Stage changed to Consultation by Bermet • 14:20»).
-- Только чтение, ничего нового не записывается: функция собирает уже существующие журнальные записи одного лида.
--
--  a) private.lead_timeline_events(org, lead, from, to) - SECURITY DEFINER, search_path пуст. Право - то же, что чтение лида
--     (platform_can_read_canonical_lead, как у карточки лида); нет права или лид чужой организации - пустой список.
--     Источники (ничего не выводится из updated_at):
--       stage_changed          platform.audit_events 'lead.sales.workflow.changed', stage_key до и после различаются
--       owner_changed          тот же журнал, current_owner_membership_id до и после различаются
--       task_created / task_done  platform.staff_task_events через staff_lead_task_links; только если у читающего есть
--                              staff.task.read на эту задачу (текст задачи не шире права на неё)
--       handoff_completed      platform.audit_events 'lead.admissions.handoff.completed' (resource student_case, after_state.lead_id
--                              is this lead; written by the 088 handoff and the 258 sales-report handoff)
--       sale_conditions_saved  platform.audit_events 'lead.sale.conditions.save' (сумма в журнале не хранится - не отдаётся)
--     Окно [from, to] по времени записи; не больше 200 самых свежих в окне, отдаются по возрастанию времени.
--  b) platform.staff_lead_timeline_events_v1 - SECURITY INVOKER обёртка для PostgREST.
--
-- Ответ: JSONB-массив {code, occurredAt, actorMembershipId, actorName, payload}; code - постоянный машинный код.
-- Forward-only: повтор - a431_already_applied.
-- ============================================================

BEGIN;

DO $a431_guard$
BEGIN
  IF to_regprocedure('private.lead_timeline_events(uuid,uuid,timestamptz,timestamptz)') IS NOT NULL THEN
    RAISE EXCEPTION 'a431_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform.audit_events') IS NULL
    OR to_regclass('platform.staff_task_events') IS NULL
    OR to_regclass('platform_private.staff_lead_task_links') IS NULL
    OR to_regprocedure('private.platform_can_read_canonical_lead(uuid,uuid)') IS NULL
    OR to_regprocedure('private.platform_staff_can_access(uuid,text,text,uuid)') IS NULL
  THEN
    RAISE EXCEPTION 'a431_anchor_drift: the objects this migration reads are missing or changed' USING ERRCODE = '55000';
  END IF;
END
$a431_guard$;

CREATE FUNCTION private.lead_timeline_events(
  p_organization_id UUID, p_lead_id UUID, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ
) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result JSONB;
BEGIN
  IF p_organization_id IS NULL OR p_lead_id IS NULL
    OR NOT private.platform_can_read_canonical_lead(p_organization_id, p_lead_id)
  THEN
    RETURN '[]'::JSONB;
  END IF;

  WITH raw AS (
    -- Этап и ответственный: журнал изменения воронки (086), до/после в одной записи.
    SELECT 'stage_changed'::TEXT AS code, a.created_at AS at, a.id::TEXT AS ord,
      COALESCE(a.actor_membership_id, am.id) AS actor_id,
      jsonb_build_object('stageKey', a.after_state->>'stage_key') AS payload
    FROM platform.audit_events a
    LEFT JOIN platform.organization_memberships am
      ON am.organization_id = a.organization_id AND am.profile_id = a.actor_profile_id
    WHERE a.organization_id = p_organization_id AND a.resource_type = 'lead' AND a.resource_id = p_lead_id
      AND a.action = 'lead.sales.workflow.changed'
      AND a.after_state->>'stage_key' IS NOT NULL
      AND a.before_state->>'stage_key' IS DISTINCT FROM a.after_state->>'stage_key'
    UNION ALL
    SELECT 'owner_changed', a.created_at, a.id::TEXT,
      COALESCE(a.actor_membership_id, am.id),
      jsonb_build_object('ownerName', (
        SELECT op.display_name FROM platform.organization_memberships om
        JOIN platform.profiles op ON op.id = om.profile_id
        WHERE om.organization_id = a.organization_id AND om.id::TEXT = a.after_state->>'current_owner_membership_id'))
    FROM platform.audit_events a
    LEFT JOIN platform.organization_memberships am
      ON am.organization_id = a.organization_id AND am.profile_id = a.actor_profile_id
    WHERE a.organization_id = p_organization_id AND a.resource_type = 'lead' AND a.resource_id = p_lead_id
      AND a.action = 'lead.sales.workflow.changed'
      AND a.after_state->>'current_owner_membership_id' IS NOT NULL
      AND a.before_state->>'current_owner_membership_id' IS DISTINCT FROM a.after_state->>'current_owner_membership_id'
    UNION ALL
    SELECT 'sale_conditions_saved', a.created_at, a.id::TEXT,
      COALESCE(a.actor_membership_id, am.id), '{}'::JSONB
    FROM platform.audit_events a
    LEFT JOIN platform.organization_memberships am
      ON am.organization_id = a.organization_id AND am.profile_id = a.actor_profile_id
    WHERE a.organization_id = p_organization_id AND a.resource_type = 'lead' AND a.resource_id = p_lead_id
      AND a.action = 'lead.sale.conditions.save'
    UNION ALL
    SELECT 'handoff_completed', a.created_at, a.id::TEXT,
      COALESCE(a.actor_membership_id, am.id), '{}'::JSONB
    FROM platform.audit_events a
    LEFT JOIN platform.organization_memberships am
      ON am.organization_id = a.organization_id AND am.profile_id = a.actor_profile_id
    WHERE a.organization_id = p_organization_id AND a.resource_type = 'student_case'
      AND a.action = 'lead.admissions.handoff.completed'
      AND a.after_state->>'lead_id' = p_lead_id::TEXT
    UNION ALL
    -- Задачи, созданные из карточки этого лида (147), и их выполнение (140).
    SELECT CASE WHEN e.action = 'create' THEN 'task_created' ELSE 'task_done' END, e.created_at, e.id::TEXT,
      e.actor_membership_id,
      jsonb_build_object('title', left(btrim(e.after_state->>'title'), 120))
    FROM platform_private.staff_lead_task_links k
    JOIN platform.staff_task_events e
      ON e.organization_id = k.organization_id AND e.staff_task_id = k.staff_task_id
    WHERE k.organization_id = p_organization_id AND k.lead_id = p_lead_id
      AND (e.action = 'create'
        OR (e.action = 'status' AND e.after_state->>'status' = 'done'
          AND e.before_state->>'status' IS DISTINCT FROM 'done'))
      AND private.platform_staff_can_access(k.organization_id, 'staff.task.read', 'staff_task', k.staff_task_id)
  ), windowed AS (
    SELECT r.* FROM raw r
    WHERE (p_from IS NULL OR r.at >= p_from) AND (p_to IS NULL OR r.at <= p_to)
    ORDER BY r.at DESC, r.ord DESC LIMIT 200
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'code', w.code,
      'occurredAt', to_char(w.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'actorMembershipId', w.actor_id,
      'actorName', (SELECT p.display_name FROM platform.organization_memberships m
        JOIN platform.profiles p ON p.id = m.profile_id
        WHERE m.organization_id = p_organization_id AND m.id = w.actor_id),
      'payload', w.payload) ORDER BY w.at, w.ord), '[]'::JSONB)
  INTO result FROM windowed w;
  RETURN result;
END $$;

CREATE FUNCTION platform.staff_lead_timeline_events_v1(
  p_organization_id UUID, p_lead_id UUID, p_from TIMESTAMPTZ DEFAULT NULL, p_to TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.lead_timeline_events(p_organization_id, p_lead_id, p_from, p_to)
$$;

REVOKE ALL ON FUNCTION private.lead_timeline_events(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION private.lead_timeline_events(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
REVOKE ALL ON FUNCTION platform.staff_lead_timeline_events_v1(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.staff_lead_timeline_events_v1(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
