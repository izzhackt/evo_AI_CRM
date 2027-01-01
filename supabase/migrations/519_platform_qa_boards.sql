-- ============================================================
-- Проверка CRM 30.12.2026, доски и «WhatsApp» (№17, №22, №46).
--
--  1. №46: «Тестовый лид» (385) считался в числах «Неразобранного», хотя подсказка обещает, что в воронке он не считается.
--     `staff_sales_unsorted_v1` теперь считает в `total` только нетестовые и помечает строку `is_test`: карточка остаётся
--     в колонке с меткой «Тест».
--  2. №17, №22: «Карточка лида» и «Заметка» у чата вели в «Профиль не найден», когда лид сотруднику не открыт.
--     `staff_conversation_lead_card_v1` отвечает тому, кто читает этот чат, откроется ли карточка по правилу страницы
--     профиля (открытый или проваленный лид с `lead.read`), а если нет — берут ли лида в воронке или он у другого
--     менеджера. У лида, который сотруднику открыт, но страницы не имеет (стал студентом, объединён), прячется только
--     ссылка: заметка и звонок по нему работают. Кто какие чаты читает, не меняется.
--
-- Права и владельцы функций прежние; новая функция только читает. Тело `staff_sales_unsorted_v1` заменяется, только если
-- оно ровно то, на которое написана миграция (md5), — иначе она падает. Повтор — qa_boards_already_applied.
-- Хук набора привязан к имени файла.
-- ============================================================

BEGIN;

DO $qa_boards_guard$
BEGIN
  IF to_regprocedure('platform.staff_conversation_lead_card_v1(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'qa_boards_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.staff_sales_unsorted_v1()') IS NULL
    OR to_regprocedure('platform_private.sales_unsorted_actor()') IS NULL
    OR to_regprocedure('private.platform_can_read_communication_full(uuid,uuid)') IS NULL
    OR to_regclass('platform_private.wazzup_chat_bindings') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = to_regclass('platform.leads') AND a.attname = 'is_test' AND NOT a.attisdropped) THEN
    RAISE EXCEPTION 'qa_boards_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p WHERE p.oid = 'platform.staff_sales_unsorted_v1()'::regprocedure)
    IS DISTINCT FROM 'a8e1371a7e4d81fdf0de6b1bb777c1f5' THEN
    RAISE EXCEPTION 'qa_boards_body_drift: platform.staff_sales_unsorted_v1' USING ERRCODE = '55000';
  END IF;
END
$qa_boards_guard$;

-- «Неразобранное» (470, 472): тестовые лиды стоят в колонке с меткой, но в `total` их нет (№46).
CREATE OR REPLACE FUNCTION platform.staff_sales_unsorted_v1()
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
    SELECT l.id AS lead_id, cl.display_name AS name, chat.id AS conversation_id, chat.instagram,
      COALESCE(message.created_at, l.created_at) AS last_at, left(message.body_text, 160) AS last_text, l.is_test
    FROM platform.leads AS l
    JOIN platform.clients AS cl ON cl.organization_id = l.organization_id AND cl.id = l.client_id
    CROSS JOIN LATERAL (
      SELECT c.id, b.chat_digits LIKE 'ig:%' AS instagram FROM platform.communication_conversations AS c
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
  SELECT jsonb_build_object('eligible', TRUE, 'total', (SELECT count(*) FROM pool WHERE NOT pool.is_test),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('lead_id', p.lead_id, 'name', p.name,
      'conversation_id', p.conversation_id, 'channel', CASE WHEN p.instagram THEN 'instagram' ELSE 'whatsapp' END, 'last_at', p.last_at, 'last_text', p.last_text, 'is_test', p.is_test) ORDER BY p.last_at DESC, p.lead_id)
      FROM page AS p), '[]'::JSONB))
  INTO v_result;
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION platform.staff_sales_unsorted_v1() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION platform.staff_sales_unsorted_v1() TO authenticated;

-- Откроется ли сотруднику карточка лида этого чата (№17, №22). `open` — да (то же правило, что у страницы профиля);
-- `no_page` — лид сотруднику открыт, но страницы карточки нет (стал студентом или объединён: 093 отдаёт только открытых);
-- `unowned` — лид без ответственного в «Неразобранном», этот сотрудник берёт его в воронке; `other_owner` — у другого
-- сотрудника; `unavailable` — не открыт по другой причине. Без лида — `card` NULL.
CREATE FUNCTION platform.staff_conversation_lead_card_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  v_lead RECORD;
  v_card TEXT;
BEGIN
  SELECT a.* INTO actor FROM platform.current_actor_authority() AS a WHERE a.organization_id = p_organization_id;
  IF NOT FOUND OR actor.platform_role IS NOT DISTINCT FROM 'student' OR p_conversation_id IS NULL
    OR private.platform_can_read_communication_full(p_organization_id, p_conversation_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'conversation_lead_card_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT l.id, l.client_id, l.lifecycle_state, l.stage_key, l.current_owner_membership_id INTO v_lead
  FROM platform.communication_conversations AS c
  JOIN platform.leads AS l ON l.organization_id = c.organization_id AND l.id = c.canonical_lead_id
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('lead_id', NULL, 'card', NULL);
  END IF;
  v_card := CASE
    WHEN platform_private.staff_can_access(p_organization_id, actor.membership_id, 'lead.read', 'lead', v_lead.id)
      THEN CASE WHEN v_lead.lifecycle_state IN ('open', 'disqualified') THEN 'open' ELSE 'no_page' END
    WHEN v_lead.lifecycle_state = 'open' AND v_lead.current_owner_membership_id IS NULL AND v_lead.stage_key = 'new'
      AND EXISTS (SELECT 1 FROM platform_private.sales_unsorted_actor())
      -- Тот же отбор, что у колонки и у «Взять себе» (470): чат продаж этого клиента.
      AND EXISTS (SELECT 1 FROM platform.communication_conversations AS pc
        JOIN platform_private.wazzup_chat_bindings AS b
          ON b.organization_id = pc.organization_id AND b.conversation_id = pc.id
        WHERE pc.organization_id = p_organization_id AND pc.canonical_lead_id = v_lead.id
          AND pc.canonical_client_id = v_lead.client_id AND pc.queue = 'sales')
      THEN 'unowned'
    WHEN v_lead.lifecycle_state IN ('open', 'disqualified') AND v_lead.current_owner_membership_id <> actor.membership_id
      THEN 'other_owner'
    ELSE 'unavailable'
  END;
  RETURN jsonb_build_object('lead_id', v_lead.id, 'card', v_card);
END
$$;
REVOKE ALL ON FUNCTION platform.staff_conversation_lead_card_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.staff_conversation_lead_card_v1(UUID, UUID) TO authenticated;

COMMIT;
