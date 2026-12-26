-- ============================================================
-- 464_platform_conversation_open_lead.sql
--
-- «WhatsApp»: из чата сразу открывается карточка лида (26.12.2026, слова владельца: «лиды должны нажиматься и чтобы
-- сразу открывался карточка лида»).
--
-- Приём Wazzup заводит клиента, но не лида, поэтому у большинства чатов карточки нет, а форма «Добавить лида» такого
-- человека отклоняет как дубликат. Команда по нажатию сотрудника:
--   1) у чата уже есть лид — возвращает его;
--   2) у этого клиента или у клиента с тем же номером есть лид — привязывает чат к нему (сначала открытый, потом свежий);
--   3) лида нет — заводит нового («Новый», источник «WhatsApp (вручную)», ответственный — нажавший) и привязывает чат.
-- Права: чтение переписки + `lead.sales.workflow.manage`, как у ручного лида. Клиенту ничего не отправляется.
--
-- Forward-only: повтор отказывает a464_already_applied.
-- ============================================================

BEGIN;

DO $a464_guard$
BEGIN
  IF to_regprocedure('platform.open_conversation_lead_v1(uuid,uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a464_already_applied';
  END IF;
  IF to_regprocedure('platform_private.create_or_link_lead(uuid,uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz,text)') IS NULL
    OR to_regprocedure('platform_private.staff_can_create_for_owner(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.person_phone_match_keys(text)') IS NULL
    OR to_regprocedure('private.platform_can_read_communication_full(uuid,uuid)') IS NULL
    OR to_regclass('platform_private.wazzup_chat_bindings') IS NULL THEN
    RAISE EXCEPTION 'a464_prerequisite_missing';
  END IF;
END
$a464_guard$;

CREATE FUNCTION platform.open_conversation_lead_v1(
  p_organization_id UUID,
  p_conversation_id UUID,
  p_request_id UUID
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  conv platform.communication_conversations%ROWTYPE;
  v_keys TEXT[] := '{}';
  v_key TEXT;
  v_lead UUID;
  v_client UUID;
  v_status TEXT := 'linked';
BEGIN
  IF p_organization_id IS NULL OR p_conversation_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'conversation_lead_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
  WHERE a.organization_id = p_organization_id
    AND platform_private.staff_can_create_for_owner(a.organization_id, a.membership_id,
      'lead.sales.workflow.manage', 'lead', a.membership_id);
  IF NOT FOUND OR NOT private.platform_can_read_communication_full(p_organization_id, p_conversation_id) THEN
    RAISE EXCEPTION 'conversation_lead_forbidden' USING ERRCODE = '42501';
  END IF;

  -- Замки контакта — те же, что у ручного лида (143, 281): два сотрудника не заведут одного человека дважды.
  SELECT platform_private.person_phone_match_keys(COALESCE('+' || b.chat_digits, cl.normalized_phone)) INTO v_keys
  FROM platform.communication_conversations c
  LEFT JOIN platform_private.wazzup_chat_bindings b
    ON b.organization_id = c.organization_id AND b.conversation_id = c.id
  LEFT JOIN platform.clients cl ON cl.organization_id = c.organization_id AND cl.id = c.canonical_client_id
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id
  LIMIT 1;
  v_keys := COALESCE(v_keys, '{}');
  FOR v_key IN SELECT value FROM unnest(v_keys) value WHERE value IS NOT NULL ORDER BY value LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('manual-lead-contact:' || p_organization_id::TEXT || ':' || v_key, 0));
  END LOOP;

  SELECT c.* INTO conv FROM platform.communication_conversations c
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'conversation_lead_forbidden' USING ERRCODE = '42501'; END IF;
  -- Чат дела открывает дело: второго пути к нему здесь нет.
  IF conv.student_case_id IS NOT NULL AND conv.canonical_lead_id IS NULL THEN
    RAISE EXCEPTION 'conversation_lead_has_case' USING ERRCODE = '55000';
  END IF;

  IF conv.canonical_lead_id IS NOT NULL THEN
    v_lead := conv.canonical_lead_id;
    v_status := 'existing';
  ELSE
    SELECT l.id, l.client_id INTO v_lead, v_client
    FROM platform.leads l
    JOIN platform.clients cl ON cl.organization_id = l.organization_id AND cl.id = l.client_id
    WHERE l.organization_id = p_organization_id AND cl.lifecycle_state = 'active'
      AND (cl.id = conv.canonical_client_id OR cl.normalized_phone = ANY (v_keys))
    ORDER BY (l.lifecycle_state = 'open') DESC, (cl.id = conv.canonical_client_id) DESC NULLS LAST, l.updated_at DESC, l.id
    LIMIT 1;
  END IF;
  -- Лид есть, но сотруднику он закрыт: чужую карточку не привязываем и второй не заводим.
  IF v_lead IS NOT NULL AND NOT private.platform_can_read_canonical_lead(p_organization_id, v_lead) THEN
    RAISE EXCEPTION 'conversation_lead_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_status = 'existing' THEN
    RETURN jsonb_build_object('status', v_status, 'lead_id', v_lead, 'request_id', p_request_id);
  END IF;

  IF v_lead IS NULL THEN
    v_client := conv.canonical_client_id;
    IF v_client IS NULL THEN
      RAISE EXCEPTION 'conversation_lead_no_client' USING ERRCODE = '55000';
    END IF;
    v_lead := platform_private.create_or_link_lead(p_organization_id, v_client, actor.membership_id, 'new', 'whatsapp_manual',
      'evo_manual', 'lead', p_request_id::TEXT, 'staff_recorded', statement_timestamp(), NULL, NULL);
    v_status := 'created';
  END IF;

  UPDATE platform.communication_conversations c
  SET canonical_client_id = v_client, canonical_lead_id = v_lead
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id;

  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
    resource_id, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, 'conversation.lead.open', 'lead',
    v_lead, jsonb_build_object('lead_id', v_lead, 'client_id', v_client, 'conversation_id', p_conversation_id, 'status', v_status),
    'Lead card opened from a WhatsApp conversation', p_request_id);
  RETURN jsonb_build_object('status', v_status, 'lead_id', v_lead, 'request_id', p_request_id);
END $$;

REVOKE ALL ON FUNCTION platform.open_conversation_lead_v1(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.open_conversation_lead_v1(UUID, UUID, UUID) TO authenticated;

COMMENT ON FUNCTION platform.open_conversation_lead_v1(UUID, UUID, UUID) IS
  '464: карточка лида из чата WhatsApp — существующий лид, привязка найденного или новый; права как у ручного лида.';

COMMIT;
