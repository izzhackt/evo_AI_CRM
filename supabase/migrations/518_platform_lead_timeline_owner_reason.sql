-- Причина передачи лида в ленте (проверка CRM 31.12.2026, п. 16: «причину передачи, которую просят написать, нигде не
-- показывает»). Причину уже пишет команда воронки в `platform.audit_events.reason` (086); лента (432, 471) её не
-- отдавала. Меняется только тело `private.lead_timeline_events`: у смены ответственного в `payload` есть `reason`
-- (причины нет — null), и снятие ответственного («Не назначен») тоже строка ленты (`ownerRemoved`). Права прежние:
-- причину видит тот, кому виден сам лид. CREATE OR REPLACE права на функцию не меняет.
BEGIN;

DO $a518_guard$
DECLARE target REGPROCEDURE := to_regprocedure('private.lead_timeline_events(uuid,uuid,timestamptz,timestamptz)');
BEGIN
  IF target IS NULL THEN
    RAISE EXCEPTION 'a518_anchor_drift: the 471 timeline function is missing' USING ERRCODE = '55000';
  END IF;
  IF position('sales_workflow_update' IN pg_get_functiondef(target)) > 0 THEN
    RAISE EXCEPTION 'a518_already_applied' USING ERRCODE = '55000';
  END IF;
  -- Тело заменяется, только если оно ровно то, на которое написана миграция (471).
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p WHERE p.oid = target)
    IS DISTINCT FROM '371ebc7592f919c32eda606977a05801' THEN
    RAISE EXCEPTION 'a518_anchor_drift: private.lead_timeline_events' USING ERRCODE = '55000';
  END IF;
END
$a518_guard$;

CREATE OR REPLACE FUNCTION private.lead_timeline_events(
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
        WHERE om.organization_id = a.organization_id AND om.id::TEXT = a.after_state->>'current_owner_membership_id'),
        -- Ответственного сняли («Не назначен»): имени нет, строка ленты всё равно есть.
        'ownerRemoved', CASE WHEN a.after_state->>'current_owner_membership_id' IS NULL THEN 'true' END,
        -- Причина передачи (086, 487): то, что написал сотрудник. Значение по умолчанию команды — код, а не слова.
        'reason', NULLIF(left(btrim(NULLIF(a.reason, 'sales_workflow_update')), 500), ''))
    FROM platform.audit_events a
    LEFT JOIN platform.organization_memberships am
      ON am.organization_id = a.organization_id AND am.profile_id = a.actor_profile_id
    WHERE a.organization_id = p_organization_id AND a.resource_type = 'lead' AND a.resource_id = p_lead_id
      AND a.action = 'lead.sales.workflow.changed'
      AND a.after_state ? 'current_owner_membership_id'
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
      jsonb_build_object('title', left(btrim(e.after_state->>'title'), 120),
        -- «Результат», записанный при выполнении (147): та же версия задачи, что у записи о выполнении.
        'result', (SELECT o.note FROM platform_private.staff_task_outcomes o
          WHERE o.organization_id = e.organization_id AND o.staff_task_id = e.staff_task_id
            AND o.task_version = e.version ORDER BY o.created_at DESC LIMIT 1))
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

COMMIT;
