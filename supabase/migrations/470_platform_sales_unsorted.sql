-- «Неразобранное» в воронке продаж (владелец 26.12.2026, «как в amoCRM»). Три вещи:
--  1. Новый чат без раздачи по очереди даёт лид БЕЗ ответственного (раньше не давал никакого). Открытый лид того же клиента
--     привязывается всегда, даже когда очередь пуста: раньше пустая очередь выключала и привязку к карточке.
--  2. platform.staff_sales_unsorted_v1: лиды из чатов, которые никто не взял. Их видят все, кому можно отдать лид продаж, —
--     сами лиды без ответственного менеджеру по-прежнему не видны, только эта короткая выжимка. Чаты он и так видит.
--  3. platform.staff_sales_unsorted_take_v1: «Взять себе». Только чатовый лид на первом этапе без ответственного.
BEGIN;
DO $a470_guard$
BEGIN
  IF to_regprocedure('platform.staff_sales_unsorted_v1()') IS NOT NULL THEN
    RAISE EXCEPTION 'a470_already_applied';
  END IF;
  IF to_regclass('platform_private.sales_lead_rotation') IS NULL
    OR to_regprocedure('platform_private.wazzup_auto_lead(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.staff_can_receive_assignment(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.is_eligible_staff_responsibility(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.staff_has_permission(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL THEN
    RAISE EXCEPTION 'a470_prerequisite_missing';
  END IF;
END
$a470_guard$;

CREATE OR REPLACE FUNCTION platform_private.wazzup_auto_lead(p_organization_id UUID, p_conversation_id UUID, p_event_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  bind platform_private.wazzup_chat_bindings%ROWTYPE;
  conv platform.communication_conversations%ROWTYPE;
  v_key TEXT;
  v_lead UUID;
  v_owner UUID;
  v_status TEXT := 'linked';
  v_observed TIMESTAMPTZ;
BEGIN
  SELECT b.* INTO bind FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = p_organization_id AND b.conversation_id = p_conversation_id;
  -- matched_case - это студент; ambiguous ждёт, пока человек скажет, кто это.
  IF NOT FOUND OR bind.identity_state NOT IN ('new_client', 'matched_phone') THEN
    RETURN;
  END IF;
  -- Тот же замок по номеру, что у ручного лида и кнопки в чате (464). Не ждём: занявший замок сам заведёт этого человека.
  FOR v_key IN SELECT value FROM unnest(platform_private.person_phone_match_keys('+' || bind.chat_digits)) value
               WHERE value IS NOT NULL ORDER BY value LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended('manual-lead-contact:' || p_organization_id::TEXT || ':' || v_key, 0)) THEN
      RETURN;
    END IF;
  END LOOP;
  SELECT c.* INTO conv FROM platform.communication_conversations c
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id FOR UPDATE;
  IF conv.canonical_lead_id IS NOT NULL OR conv.canonical_client_id IS NULL OR conv.queue <> 'sales' THEN
    RETURN;
  END IF;
  -- Студент (открытое дело или уже проданный лид) - не новое обращение.
  IF EXISTS (SELECT 1 FROM platform.student_cases s WHERE s.organization_id = p_organization_id
               AND s.canonical_client_id = conv.canonical_client_id AND s.state <> 'closed')
    OR EXISTS (SELECT 1 FROM platform.leads l WHERE l.organization_id = p_organization_id
               AND l.client_id = conv.canonical_client_id AND l.lifecycle_state = 'converted') THEN
    RETURN;
  END IF;
  SELECT l.id INTO v_lead FROM platform.leads l
  WHERE l.organization_id = p_organization_id AND l.client_id = conv.canonical_client_id AND l.lifecycle_state = 'open'
  ORDER BY l.updated_at DESC, l.id LIMIT 1;
  IF v_lead IS NULL THEN
    -- Следующий по очереди: давно не получавший. Занятый параллельным чатом пропускается, а не получает второй. Очередь
    -- пуста или в ней никого доступного - лид без ответственного, он ждёт в «Неразобранном».
    SELECT r.membership_id INTO v_owner FROM platform_private.sales_lead_rotation r
    JOIN platform.organization_memberships m ON m.organization_id = r.organization_id AND m.id = r.membership_id
    JOIN platform.profiles p ON p.id = m.profile_id
    WHERE r.organization_id = p_organization_id AND m.status = 'active' AND p.status = 'active'
      AND platform_private.is_eligible_staff_responsibility(p_organization_id, r.membership_id, 'sales')
      AND platform_private.staff_can_receive_assignment(p_organization_id, r.membership_id, 'lead.sales.workflow.manage', 'lead', NULL)
    ORDER BY r.last_assigned_at NULLS FIRST, r.position
    LIMIT 1 FOR UPDATE OF r SKIP LOCKED;
    SELECT e.provider_occurred_at INTO v_observed FROM platform_private.provider_webhook_events e
    WHERE e.organization_id = p_organization_id AND e.id = p_event_id;
    v_lead := platform_private.create_or_link_lead(p_organization_id, conv.canonical_client_id, v_owner, 'new', 'whatsapp',
      'wazzup', 'direct_chat_lead', 'wazzup:' || bind.channel_id::TEXT || ':' || bind.chat_digits, 'webhook_verified',
      COALESCE(v_observed, statement_timestamp()), NULL, 'wazzup-event:' || p_event_id::TEXT);
    IF v_owner IS NULL THEN
      v_status := 'unsorted';
    ELSE
      v_status := 'created';
      UPDATE platform_private.sales_lead_rotation r SET last_assigned_at = clock_timestamp()
      WHERE r.organization_id = p_organization_id AND r.membership_id = v_owner;
    END IF;
  END IF;
  UPDATE platform.communication_conversations c SET canonical_lead_id = v_lead
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id;
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
    after_state, reason, request_id)
  VALUES (p_organization_id, 'service', 'service:wazzup-auto-lead', 'conversation.lead.auto', 'lead', v_lead,
    jsonb_build_object('lead_id', v_lead, 'conversation_id', p_conversation_id, 'owner_membership_id', v_owner,
      'status', v_status),
    'New WhatsApp chat given a lead', gen_random_uuid());
END $$;
REVOKE ALL ON FUNCTION platform_private.wazzup_auto_lead(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Кто смотрит «Неразобранное» и берёт из него: сотрудник, которому можно отдать лид продаж, и он читает переписку.
CREATE FUNCTION platform_private.sales_unsorted_actor()
RETURNS TABLE(organization_id UUID, membership_id UUID, profile_id UUID, auth_user_id UUID)
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.organization_id, a.membership_id, a.profile_id, a.auth_user_id
  FROM platform.current_actor_authority() AS a
  WHERE platform_private.is_eligible_staff_responsibility(a.organization_id, a.membership_id, 'sales')
    AND platform_private.staff_can_receive_assignment(a.organization_id, a.membership_id, 'lead.sales.workflow.manage', 'lead', NULL)
    AND platform_private.staff_has_permission(a.organization_id, a.membership_id, 'communication.read.full')
$$;
REVOKE ALL ON FUNCTION platform_private.sales_unsorted_actor() FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Лиды из чатов на первом этапе, за которые никто не отвечает. Звонки и заявки без чата сюда не входят.
CREATE FUNCTION platform.staff_sales_unsorted_v1()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  v_result JSONB;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_unsorted_actor();
  IF NOT FOUND THEN
    RETURN jsonb_build_object('eligible', FALSE, 'total', 0, 'rows', '[]'::JSONB);
  END IF;
  WITH pool AS (
    SELECT l.id AS lead_id, cl.display_name AS name, chat.id AS conversation_id,
      COALESCE(message.created_at, l.created_at) AS last_at, left(message.body_text, 160) AS last_text
    FROM platform.leads AS l
    JOIN platform.clients AS cl ON cl.organization_id = l.organization_id AND cl.id = l.client_id
    CROSS JOIN LATERAL (
      SELECT c.id FROM platform.communication_conversations AS c
      JOIN platform_private.wazzup_chat_bindings AS b ON b.organization_id = c.organization_id AND b.conversation_id = c.id
      WHERE c.organization_id = l.organization_id AND c.canonical_lead_id = l.id AND c.canonical_client_id = l.client_id
        AND c.queue = 'sales'
      ORDER BY c.updated_at DESC, c.id DESC
      LIMIT 1
    ) AS chat
    LEFT JOIN LATERAL (
      SELECT m.body_text, m.created_at FROM platform.communication_messages AS m
      WHERE m.organization_id = l.organization_id AND m.conversation_id = chat.id AND m.direction = 'inbound'
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) AS message ON TRUE
    WHERE l.organization_id = actor.organization_id AND l.current_owner_membership_id IS NULL
      AND l.lifecycle_state = 'open' AND l.stage_key = 'new'
  ), page AS (
    SELECT * FROM pool ORDER BY last_at DESC, lead_id LIMIT 200
  )
  SELECT jsonb_build_object('eligible', TRUE, 'total', (SELECT count(*) FROM pool),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('lead_id', p.lead_id, 'name', p.name,
      'conversation_id', p.conversation_id, 'last_at', p.last_at, 'last_text', p.last_text) ORDER BY p.last_at DESC, p.lead_id)
      FROM page AS p), '[]'::JSONB))
  INTO v_result;
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION platform.staff_sales_unsorted_v1() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION platform.staff_sales_unsorted_v1() TO authenticated;

-- «Взять себе». Повтор того же человека - тот же ответ; занятый другим, закрытый или сдвинутый дальше лид - отказ.
CREATE FUNCTION platform.staff_sales_unsorted_take_v1(p_lead_id UUID, p_request_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  lead_record platform.leads%ROWTYPE;
  v_version BIGINT;
BEGIN
  IF p_lead_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'unsorted_invalid_request' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM platform_private.sales_unsorted_actor();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unsorted_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT l.* INTO lead_record FROM platform.leads AS l
  WHERE l.organization_id = actor.organization_id AND l.id = p_lead_id
  FOR UPDATE;
  -- Только чатовый лид: чужой и несуществующий отвечают одинаково.
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM platform.communication_conversations AS c
    JOIN platform_private.wazzup_chat_bindings AS b ON b.organization_id = c.organization_id AND b.conversation_id = c.id
    WHERE c.organization_id = lead_record.organization_id AND c.canonical_lead_id = lead_record.id
      AND c.canonical_client_id = lead_record.client_id AND c.queue = 'sales'
  ) THEN
    RAISE EXCEPTION 'unsorted_forbidden' USING ERRCODE = '42501';
  END IF;
  IF lead_record.current_owner_membership_id = actor.membership_id THEN
    RETURN jsonb_build_object('lead_id', p_lead_id, 'workflow_version', lead_record.workflow_version);
  END IF;
  IF lead_record.current_owner_membership_id IS NOT NULL OR lead_record.lifecycle_state <> 'open'
    OR lead_record.stage_key <> 'new' THEN
    RAISE EXCEPTION 'unsorted_already_taken' USING ERRCODE = 'PT409';
  END IF;
  IF NOT platform_private.staff_can_receive_assignment(actor.organization_id, actor.membership_id, 'lead.read', 'lead', p_lead_id)
    OR NOT platform_private.staff_can_receive_assignment(actor.organization_id, actor.membership_id,
      'lead.sales.workflow.manage', 'lead', p_lead_id) THEN
    RAISE EXCEPTION 'unsorted_forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE platform.leads AS l
  SET current_owner_membership_id = actor.membership_id, workflow_version = l.workflow_version + 1
  WHERE l.organization_id = actor.organization_id AND l.id = p_lead_id
  RETURNING l.workflow_version INTO v_version;
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, before_state, after_state, reason, request_id, resulting_version)
  VALUES (actor.organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, actor.membership_id,
    'lead.sales.unsorted.taken', 'lead', p_lead_id,
    jsonb_build_object('current_owner_membership_id', NULL, 'workflow_version', lead_record.workflow_version),
    jsonb_build_object('current_owner_membership_id', actor.membership_id, 'workflow_version', v_version),
    'Взят из «Неразобранного»', p_request_id, v_version);
  RETURN jsonb_build_object('lead_id', p_lead_id, 'workflow_version', v_version);
END
$$;
REVOKE ALL ON FUNCTION platform.staff_sales_unsorted_take_v1(UUID, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION platform.staff_sales_unsorted_take_v1(UUID, UUID) TO authenticated;
COMMIT;
