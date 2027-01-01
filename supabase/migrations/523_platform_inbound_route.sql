-- Номер временный: окончательный даёт ведущая сессия. «Кто отвечает на входящее»: одно место в базе для WhatsApp и
-- Instagram. Только читает.
--
-- platform_private.inbound_route_v1(organization, conversation) → jsonb или NULL (чата в организации нет):
--   {"route": "student"|"partner"|"sales", "channel": "whatsapp"|"instagram", "reason": код,
--    "leadId": uuid|null, "caseId": uuid|null, "partnerId": uuid|null}
-- Порядок (первое совпавшее):
--   1. student — незакрытое дело этого чата или человека (open_case), чат в очереди поступления (admissions_queue),
--      незакрытое дело карточки с тем же номером (case_phone: общий номер или двойник карточки), продажа без дела
--      (sold_client);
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
    OR to_regclass('platform_private.waha_direct_chat_bindings') IS NULL
    OR to_regprocedure('platform_private.person_phone_match_keys(text)') IS NULL
    OR to_regprocedure('platform_private.b2b_partner_chat(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.lead_is_partner(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.wazzup_is_instagram_conversation(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.require_p2g_service()') IS NULL THEN
    RAISE EXCEPTION 'inbound_route_prerequisite_missing';
  END IF;
END
$inbound_route_guard$;

-- Партнёрский ли чат: открытый лид на этапе «Сотрудничество», привязанный чат партнёра, не ставший клиентским (правило
-- 514), или лид, закрытый кнопкой «Это партнёр». Закрытый лид не считается, пока у человека есть другой открытый лид
-- продаж: иначе продажи этот лид по чату не увидят.
CREATE FUNCTION platform_private.inbound_partner_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = c.organization_id AND l.stage_key = 'partnership'
        AND ((l.lifecycle_state = 'open' AND (l.id = c.canonical_lead_id OR l.client_id = person.client_id))
          OR (l.id = c.canonical_lead_id AND NOT person.sells)))
      THEN jsonb_build_object('partnerId', linked.partner_id, 'reason', 'partnership_stage')
    WHEN linked.partner_id IS NOT NULL
        OR (NOT person.sells AND platform_private.lead_is_partner(c.organization_id, c.canonical_lead_id))
      THEN jsonb_build_object('partnerId', linked.partner_id, 'reason', 'partner_chat')
  END
  FROM platform.communication_conversations AS c
  CROSS JOIN LATERAL (SELECT who.client_id, EXISTS (SELECT 1 FROM platform.leads AS o
      WHERE o.organization_id = c.organization_id AND (o.id = c.canonical_lead_id OR o.client_id = who.client_id)
        AND o.lifecycle_state = 'open' AND o.stage_key <> 'partnership') AS sells
    FROM (SELECT COALESCE(c.canonical_client_id, (SELECT l.client_id FROM platform.leads AS l
      WHERE l.organization_id = c.organization_id AND l.id = c.canonical_lead_id)) AS client_id) AS who) AS person
  LEFT JOIN LATERAL (SELECT pc.partner_id FROM platform_private.b2b_partner_conversations AS pc
    WHERE pc.organization_id = c.organization_id AND pc.conversation_id = c.id
      AND platform_private.b2b_partner_chat(c.organization_id, c.id)) AS linked ON TRUE
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id
$$;

CREATE FUNCTION platform_private.inbound_route_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c platform.communication_conversations%ROWTYPE;
  v_client UUID; v_lead UUID; v_people UUID[]; v_case UUID; v_direct BOOLEAN; v_route TEXT; v_reason TEXT; v_partner JSONB;
BEGIN
  SELECT * INTO c FROM platform.communication_conversations AS x
    WHERE x.organization_id = p_organization_id AND x.id = p_conversation_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_client := COALESCE(c.canonical_client_id, (SELECT l.client_id FROM platform.leads AS l
    WHERE l.organization_id = c.organization_id AND l.id = c.canonical_lead_id));
  -- Лид, который открыть: открытый лид чата, иначе новый открытый лид человека, иначе лид чата.
  v_lead := COALESCE(
    (SELECT l.id FROM platform.leads AS l WHERE l.organization_id = c.organization_id AND l.id = c.canonical_lead_id
      AND l.lifecycle_state = 'open'),
    (SELECT l.id FROM platform.leads AS l WHERE l.organization_id = c.organization_id AND l.client_id = v_client
      AND l.lifecycle_state = 'open' ORDER BY l.created_at DESC, l.id LIMIT 1),
    c.canonical_lead_id);
  -- Карточки, которыми может быть этот человек: своя и активные с номером чата. Общий номер на двух карточках (ученики с
  -- номером родителя) и двойник карточки не должны делать из студента клиента продаж.
  v_people := ARRAY(
    SELECT v_client WHERE v_client IS NOT NULL
    UNION
    SELECT p.id FROM platform.clients AS p
    WHERE p.organization_id = c.organization_id AND p.lifecycle_state = 'active' AND p.normalized_phone = ANY (ARRAY(
      SELECT k FROM (
        SELECT b.chat_digits AS digits FROM platform_private.wazzup_chat_bindings AS b
          WHERE b.organization_id = c.organization_id AND b.conversation_id = c.id AND b.chat_digits NOT LIKE 'ig:%'
        UNION ALL
        SELECT split_part(w.normalized_chat_id, '@', 1) FROM platform_private.waha_direct_chat_bindings AS w
          WHERE w.organization_id = c.organization_id AND w.conversation_id = c.id AND w.normalized_chat_id LIKE '%@c.us'
      ) AS number, unnest(platform_private.person_phone_match_keys('+' || number.digits)) AS k)));

  -- 1. Студент: незакрытое дело чата или человека (v_direct), иначе дело по номеру.
  SELECT s.id, (s.id = c.student_case_id) IS TRUE OR (s.canonical_lead_id = c.canonical_lead_id) IS TRUE
      OR (s.canonical_client_id = v_client) IS TRUE OR EXISTS (SELECT 1 FROM platform.leads AS l
        WHERE l.organization_id = s.organization_id AND l.id = s.canonical_lead_id AND l.client_id = v_client)
    INTO v_case, v_direct
  FROM platform.student_cases AS s
  WHERE s.organization_id = c.organization_id AND s.state <> 'closed'
    AND (s.id = c.student_case_id OR s.canonical_lead_id = c.canonical_lead_id OR s.canonical_client_id = ANY (v_people)
      OR EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = s.organization_id AND l.id = s.canonical_lead_id
        AND l.client_id = ANY (v_people)))
  ORDER BY 2 DESC, s.created_at DESC, s.id LIMIT 1;
  v_reason := CASE
    WHEN v_direct THEN 'open_case'
    WHEN c.queue <> 'sales' THEN 'admissions_queue'
    WHEN v_case IS NOT NULL THEN 'case_phone'
    -- Продажа есть, а дела ещё нет ни одного: человек уже клиент, а не новый.
    WHEN EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = c.organization_id AND l.lifecycle_state = 'converted'
        AND (l.id = c.canonical_lead_id OR l.client_id = ANY (v_people)))
      AND NOT EXISTS (SELECT 1 FROM platform.student_cases AS s WHERE s.organization_id = c.organization_id
        AND (s.id = c.student_case_id OR s.canonical_lead_id = c.canonical_lead_id OR s.canonical_client_id = ANY (v_people)))
      THEN 'sold_client'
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
