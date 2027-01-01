-- Номер временный: окончательный даёт ведущая сессия. «Кто отвечает на входящее»: одно место в базе для WhatsApp и
-- Instagram. Только читает.
--
-- platform_private.inbound_route_v1(organization, conversation) → jsonb или NULL (чата в организации нет):
--   {"route": "student"|"partner"|"sales", "channel": "whatsapp"|"instagram", "reason": код,
--    "leadId": uuid|null, "caseId": uuid|null, "partnerId": uuid|null}
-- Порядок (первое совпавшее):
--   1. student — у человека или чата незакрытое дело (open_case), чат в очереди поступления (admissions_queue) или номер
--      совпал с делом при приёме (case_phone);
--   2. partner — ответ inbound_partner_v1: лид на этапе «Сотрудничество» (partnership_stage) или чат партнёра
--      (partner_chat);
--   3. sales — всё остальное: есть лид (lead) или это новый человек (new_contact).
-- Переключатели каналов и агентов функция не читает: их накладывает вызывающий. platform.inbound_route_v1 — то же для
-- сервера приложения (только service_role). Тело inbound_partner_v1 заменит «B2B-агент» своим предикатом видимости.

BEGIN;

DO $inbound_route_guard$
BEGIN
  IF to_regprocedure('platform_private.inbound_route_v1(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'inbound_route_already_applied';
  END IF;
  IF to_regclass('platform_private.b2b_partner_conversations') IS NULL
    OR to_regclass('platform_private.wazzup_chat_bindings') IS NULL
    OR to_regprocedure('platform_private.b2b_partner_chat(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.lead_is_partner(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.wazzup_is_instagram_conversation(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.require_p2g_service()') IS NULL THEN
    RAISE EXCEPTION 'inbound_route_prerequisite_missing';
  END IF;
END
$inbound_route_guard$;

-- Партнёрский ли чат: лид чата (или открытый лид клиента) на этапе «Сотрудничество», привязанный чат партнёра, не ставший
-- клиентским (правило 514), или лид, закрытый кнопкой «Это партнёр».
CREATE FUNCTION platform_private.inbound_partner_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = c.organization_id
        AND (l.id = c.canonical_lead_id OR (l.client_id = c.canonical_client_id AND l.lifecycle_state = 'open'))
        AND l.stage_key = 'partnership')
      THEN jsonb_build_object('partnerId', linked.partner_id, 'reason', 'partnership_stage')
    WHEN linked.partner_id IS NOT NULL OR platform_private.lead_is_partner(c.organization_id, c.canonical_lead_id)
      THEN jsonb_build_object('partnerId', linked.partner_id, 'reason', 'partner_chat')
  END
  FROM platform.communication_conversations AS c
  LEFT JOIN LATERAL (SELECT pc.partner_id FROM platform_private.b2b_partner_conversations AS pc
    WHERE pc.organization_id = c.organization_id AND pc.conversation_id = c.id
      AND platform_private.b2b_partner_chat(c.organization_id, c.id)) AS linked ON TRUE
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id
$$;

CREATE FUNCTION platform_private.inbound_route_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c platform.communication_conversations%ROWTYPE;
  v_client UUID; v_lead UUID; v_case UUID; v_route TEXT; v_reason TEXT; v_partner JSONB;
BEGIN
  SELECT * INTO c FROM platform.communication_conversations AS x
    WHERE x.organization_id = p_organization_id AND x.id = p_conversation_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_client := COALESCE(c.canonical_client_id, (SELECT l.client_id FROM platform.leads AS l
    WHERE l.organization_id = c.organization_id AND l.id = c.canonical_lead_id));
  v_lead := COALESCE(c.canonical_lead_id, (SELECT l.id FROM platform.leads AS l
    WHERE l.organization_id = c.organization_id AND l.client_id = v_client AND l.lifecycle_state = 'open'
    ORDER BY l.created_at DESC, l.id LIMIT 1));

  -- 1. Студент: незакрытое дело этого чата или этого человека.
  SELECT s.id INTO v_case FROM platform.student_cases AS s
    WHERE s.organization_id = c.organization_id AND s.state <> 'closed'
      AND (s.id = c.student_case_id OR s.canonical_client_id = v_client OR s.canonical_lead_id = c.canonical_lead_id)
    ORDER BY (s.id = c.student_case_id) IS TRUE DESC, s.created_at DESC, s.id LIMIT 1;
  v_reason := CASE
    WHEN v_case IS NOT NULL THEN 'open_case'
    WHEN c.queue <> 'sales' THEN 'admissions_queue'
    WHEN EXISTS (SELECT 1 FROM platform_private.wazzup_chat_bindings AS b WHERE b.organization_id = c.organization_id
      AND b.conversation_id = c.id AND b.identity_state = 'matched_case') THEN 'case_phone'
  END;

  IF v_reason IS NOT NULL THEN
    v_route := 'student';
    v_case := COALESCE(v_case, c.student_case_id);
  ELSE
    -- 2. Партнёр. 3. Продажи.
    v_partner := platform_private.inbound_partner_v1(p_organization_id, p_conversation_id);
    IF v_partner IS NOT NULL THEN
      v_route := 'partner';
      v_reason := v_partner ->> 'reason';
    ELSE
      v_route := 'sales';
      v_reason := CASE WHEN v_lead IS NULL THEN 'new_contact' ELSE 'lead' END;
    END IF;
  END IF;

  RETURN jsonb_build_object('route', v_route,
    'channel', CASE WHEN platform_private.wazzup_is_instagram_conversation(p_organization_id, c.id)
      THEN 'instagram' ELSE 'whatsapp' END,
    'reason', v_reason, 'leadId', v_lead, 'caseId', v_case, 'partnerId', v_partner ->> 'partnerId');
END
$$;

CREATE FUNCTION platform.inbound_route_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.require_p2g_service();
  RETURN platform_private.inbound_route_v1(p_organization_id, p_conversation_id);
END
$$;

REVOKE ALL ON FUNCTION platform_private.inbound_partner_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform_private.inbound_route_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform.inbound_route_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.inbound_route_v1(UUID, UUID) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
