-- 487: «Взять себе» из «Неразобранного» пишет квитанцию, как любая правка лида (28.12.2026).
--
-- Было: `platform.staff_sales_unsorted_take_v1` (470) поднимала версию лида и писала своё событие журнала, но не строку в
-- `platform_private.sales_lead_workflow_receipts`. Чтения воронки (`private.staff_sales_lead_page`) и «Заявок»
-- (`platform_private.staff_requests_ledger_guard_v1`) сверяют версию каждого лида с квитанциями и при расхождении отказывают
-- целиком (`sales_stage_entry_evidence_inconsistent`). Поэтому первое же «Взять себе» закрывало воронку, лидов в «Сегодня» и
-- «Заявки» всем, кто этот лид читает: взявшему, старшему продаж, администратору.
--
-- Стало: команда записывает то же, что `platform.mutate_sales_lead_workflow`: одно событие `lead.sales.workflow.changed` и
-- квитанцию с той же версией и тем же временем. Кто может взять, замок, отказы и ответ — как в 470.
--
-- Лиды, взятые прежней командой, чинятся здесь же: каждому добавляется недостающая квитанция с событием от имени взявшего.
-- Прежнее событие `lead.sales.unsorted.taken` остаётся: журнал только дополняется.
BEGIN;

DO $guard$
BEGIN
  IF to_regprocedure('platform.staff_sales_unsorted_take_v1(uuid,uuid)') IS NULL
    OR to_regclass('platform_private.sales_lead_workflow_receipts') IS NULL THEN
    RAISE EXCEPTION 'unsorted_take_receipt_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.record_unsorted_lead_taken(uuid,uuid,uuid,text,uuid,timestamptz)') IS NOT NULL THEN
    RAISE EXCEPTION 'unsorted_take_receipt_already_applied' USING ERRCODE = '55000';
  END IF;
END
$guard$;

-- Событие и квитанция о том, что лид только что взяли: лид уже изменён, прежнее состояние — без ответственного и на версию меньше.
CREATE FUNCTION platform_private.record_unsorted_lead_taken(p_lead_id UUID, p_membership_id UUID, p_profile_id UUID,
  p_principal TEXT, p_request_id UUID, p_taken_at TIMESTAMPTZ)
RETURNS VOID
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  lead_record platform.leads%ROWTYPE;
  v_after JSONB;
  v_reason CONSTANT TEXT := 'Взят из «Неразобранного»';
BEGIN
  SELECT l.* INTO STRICT lead_record FROM platform.leads AS l WHERE l.id = p_lead_id;
  v_after := jsonb_build_object('stage_key', lead_record.stage_key, 'current_owner_membership_id', p_membership_id,
    'next_action_text', lead_record.next_action_text, 'next_action_due_date', lead_record.next_action_due_date,
    'workflow_version', lead_record.workflow_version);
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, before_state, after_state, reason, request_id, created_at, resulting_version)
  VALUES (lead_record.organization_id, 'user', p_profile_id, p_principal, p_membership_id,
    'lead.sales.workflow.changed', 'lead', p_lead_id,
    v_after || jsonb_build_object('current_owner_membership_id', NULL, 'workflow_version', lead_record.workflow_version - 1),
    v_after, v_reason, p_request_id, p_taken_at, lead_record.workflow_version);
  INSERT INTO platform_private.sales_lead_workflow_receipts(request_id, organization_id, actor_membership_id, actor_profile_id,
    lead_id, expected_workflow_version, desired_stage_key, desired_owner_membership_id, desired_next_action_text,
    desired_next_action_due_date, clear_next_action, requested_reason, resulting_workflow_version, result, created_at)
  VALUES (p_request_id, lead_record.organization_id, p_membership_id, p_profile_id,
    p_lead_id, lead_record.workflow_version - 1, lead_record.stage_key, p_membership_id, lead_record.next_action_text,
    lead_record.next_action_due_date, lead_record.next_action_text IS NULL, v_reason, lead_record.workflow_version,
    v_after || jsonb_build_object('request_id', p_request_id, 'organization_id', lead_record.organization_id,
      'lead_id', p_lead_id, 'changed_at', p_taken_at), p_taken_at);
END
$$;
REVOKE ALL ON FUNCTION platform_private.record_unsorted_lead_taken(UUID, UUID, UUID, TEXT, UUID, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

CREATE OR REPLACE FUNCTION platform.staff_sales_unsorted_take_v1(p_lead_id UUID, p_request_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  lead_record platform.leads%ROWTYPE;
  v_version BIGINT;
  v_taken_at TIMESTAMPTZ;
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
  RETURNING l.workflow_version, l.updated_at INTO v_version, v_taken_at;
  PERFORM platform_private.record_unsorted_lead_taken(p_lead_id, actor.membership_id, actor.profile_id,
    'auth:' || actor.auth_user_id::TEXT, p_request_id, v_taken_at);
  RETURN jsonb_build_object('lead_id', p_lead_id, 'workflow_version', v_version);
END
$$;

-- Взятые прежней командой: последнее изменение лида — это «Взять себе», а квитанции о нём нет.
DO $repair$
DECLARE
  taken RECORD;
BEGIN
  FOR taken IN
    SELECT l.id, e.actor_membership_id, e.actor_profile_id, e.actor_principal, e.created_at
    FROM platform.audit_events AS e
    JOIN platform.leads AS l ON l.organization_id = e.organization_id AND l.id = e.resource_id
    WHERE e.action = 'lead.sales.unsorted.taken' AND e.resource_type = 'lead' AND e.resulting_version = l.workflow_version
      AND e.actor_membership_id = l.current_owner_membership_id
      AND NOT EXISTS (SELECT 1 FROM platform_private.sales_lead_workflow_receipts AS r
        WHERE r.organization_id = l.organization_id AND r.lead_id = l.id AND r.resulting_workflow_version = l.workflow_version)
  LOOP
    PERFORM platform_private.record_unsorted_lead_taken(taken.id, taken.actor_membership_id, taken.actor_profile_id,
      taken.actor_principal, gen_random_uuid(), taken.created_at);
  END LOOP;
END
$repair$;

COMMIT;
