-- ============================================================
-- 492: у куратора — только поступление: переписка своих студентов и агент своей страны (владелец 28.12.2026).
--
--  1. Inbox. С 261 каждый, кто читает чаты, видел всю общую очередь продаж, и куратор тоже. Теперь общая очередь — тем, кто
--     ведёт продажи (`staff_works_sales`), а чат клиента, у которого есть дело, открывается ещё и по правилам этого дела:
--     куратору дела («свои»), его отделу, направлению дела, выданной записи. Приём WhatsApp и Instagram к делу чат не
--     привязывает, поэтому дело ищется по клиенту (так же 486 находит ответственного). `staff_conversation_case_v1` называет
--     это дело странице чата — для ссылки «Открыть дело».
--  2. ИИ-агенты. 421 знала направление куратора только из области роли. У куратора с областью «свои» оно стоит в карточке
--     сотрудника (393), база его не учитывала и открывала всех агентов-кураторов. Теперь направления карточки и области роли
--     складываются; нет ни одного — нет и агента. 393 называла направление карточки подсказкой экрану: теперь оно ещё и
--     выбирает агентов, но доступа к делам, лидам и чатам по-прежнему не даёт.
--  3. «Помощник в чате ОП» — помощник отдела продаж (владелец 27.12.2026). Его страницу, настройки, материалы и ответы в чате
--     открывало общее право ИИ-агентов, а оно есть и у кураторов. Теперь все его команды требуют ещё и работы с продажами.
--  4. Поиск по тексту сообщений брал 200 последних совпадений во всех чатах и только потом отсекал чужие: у того, кто видит
--     несколько чатов, свои совпадения терялись. Теперь он сразу ищет по видимым чатам.
--
-- Не меняется: администратор, продажи, чаты очереди кураторов, роли с правом на всю организацию, подписи, владелец и права
-- функций. Построчная проверка (staff_access_evaluate) и множество (staff_visible_ids_v1) меняются вместе; их равенство
-- держат наборы 310 и supabase/tests/platform_curator_own_scope.sql. «Ведёт продажи» с приложением сверяет
-- tests/curator-own-scope-sql.test.mjs; чей агент, решает только база.
-- Тела меняются заменой проверенных фрагментов и только если тело ровно то, на которое написана миграция (md5): иначе она
-- падает, а не затирает чужую правку. Повтор — curator_own_scope_already_applied. Хук набора привязан к имени файла.
-- ============================================================

BEGIN;

DO $curator_own_scope_guard$
BEGIN
  IF to_regprocedure('platform_private.staff_works_sales(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'curator_own_scope_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform.staff_direction_assignments') IS NULL
    OR to_regprocedure('platform.staff_own_directions_v1(uuid)') IS NULL
    OR to_regprocedure('platform_private.staff_has_permission(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.staff_visible_ids_for_actor_v1(uuid,text,text,uuid[])') IS NULL
    OR to_regprocedure('platform_private.ai_staff_actor(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'curator_own_scope_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$curator_own_scope_guard$;

-- Замена фрагмента в живом определении: тело — ожидаемое (p_md5; NULL — эту функцию миграция уже начала менять), фрагмент в
-- нём ровно один.
CREATE FUNCTION pg_temp.curator_own_scope_replace(p_signature TEXT, p_md5 TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_function OID := to_regprocedure(p_signature);
  v_definition TEXT;
  v_matches INTEGER;
BEGIN
  IF v_function IS NULL THEN
    RAISE EXCEPTION 'curator_own_scope_missing: %', p_signature USING ERRCODE = '55000';
  END IF;
  IF p_md5 IS NOT NULL
    AND (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p WHERE p.oid = v_function) IS DISTINCT FROM p_md5 THEN
    RAISE EXCEPTION 'curator_own_scope_body_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  v_definition := pg_get_functiondef(v_function);
  v_matches := (length(v_definition) - length(replace(v_definition, p_old, ''))) / length(p_old);
  IF v_matches <> 1 THEN
    RAISE EXCEPTION 'curator_own_scope_replace_drift: % has the fragment % times', p_signature, v_matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_definition, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Кто ведёт продажи и чей чат.
-- ---------------------------------------------------------------------------
-- Ведёт продажи: право вести лиды или читать отчёт продаж (администратор проходит всегда). `lead.read` здесь не признак: он есть
-- и у куратора — для лида его студента. То же правило в приложении — `staffWorksSales` (src/lib/platform-access.ts).
CREATE FUNCTION platform_private.staff_works_sales(p_organization_id UUID, p_membership_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN platform_private.staff_has_permission(p_organization_id, p_membership_id, 'lead.sales.workflow.manage')
    OR platform_private.staff_has_permission(p_organization_id, p_membership_id, 'sales.register.read');
END
$$;

-- Чаты очереди продаж, чей клиент — студент: куратор, дело и направление каждого его дела. Состояние дела не важно: закрытое
-- дело куратор тоже читает. p_only_ids — только эти чаты; NULL — все.
CREATE FUNCTION platform_private.staff_chat_case_contexts(p_organization_id UUID, p_only_ids UUID[])
RETURNS TABLE (conversation_id UUID, owner_membership_id UUID, student_case_id UUID, direction TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' ROWS 50 AS $$
BEGIN
  RETURN QUERY
  SELECT chat.id, own_case.current_curator_membership_id, own_case.id, own_case.admissions_direction
  FROM platform.communication_conversations AS chat
  JOIN platform.student_cases AS own_case
    ON own_case.organization_id = chat.organization_id AND own_case.id = chat.student_case_id
  WHERE chat.organization_id = p_organization_id AND chat.queue = 'sales'
    AND (p_only_ids IS NULL OR chat.id = ANY (p_only_ids))
  UNION ALL
  SELECT chat.id, client_case.current_curator_membership_id, client_case.id, client_case.admissions_direction
  FROM platform.communication_conversations AS chat
  JOIN platform.student_cases AS client_case
    ON client_case.organization_id = chat.organization_id AND client_case.canonical_client_id = chat.canonical_client_id
  WHERE chat.organization_id = p_organization_id AND chat.queue = 'sales' AND chat.student_case_id IS NULL
    AND (p_only_ids IS NULL OR chat.id = ANY (p_only_ids));
END
$$;

-- Сотрудник, которому открыт «Помощник в чате ОП»: право ИИ-агентов (ai_staff_actor) и работа с продажами.
CREATE FUNCTION platform_private.ai_assistant_actor(p_organization_id UUID, p_permission_key TEXT)
RETURNS TABLE (membership_id UUID, profile_id UUID, auth_user_id UUID, is_admin BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
  SELECT actor.membership_id, actor.profile_id, actor.auth_user_id, actor.is_admin
  FROM platform_private.ai_staff_actor(p_organization_id, p_permission_key) AS actor
  WHERE platform_private.staff_works_sales(p_organization_id, actor.membership_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_agent_forbidden' USING ERRCODE = '42501';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION platform_private.staff_works_sales(UUID, UUID),
  platform_private.staff_chat_case_contexts(UUID, UUID[]),
  platform_private.ai_assistant_actor(UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 2. Inbox: построчная проверка и множество видимых чатов.
-- ---------------------------------------------------------------------------
SELECT pg_temp.curator_own_scope_replace(
  'platform_private.staff_access_evaluate(uuid,uuid,text,text,uuid,boolean)', 'c1ddc1812f1a49ddc1f108381b17128a',
  $old$   AND p_permission_key IN ('communication.read.full','communication.manual.send')
   AND EXISTS(SELECT 1 FROM platform.communication_conversations team_inbox
    WHERE team_inbox.organization_id=p_organization_id AND team_inbox.id=p_resource_id
    AND team_inbox.queue='sales')
$old$,
  $new$   AND p_permission_key IN ('communication.read.full','communication.manual.send')
   AND platform_private.staff_works_sales(p_organization_id,p_membership_id)
   AND EXISTS(SELECT 1 FROM platform.communication_conversations team_inbox
    WHERE team_inbox.organization_id=p_organization_id AND team_inbox.id=p_resource_id
    AND team_inbox.queue='sales')
  -- 492: чат клиента, у которого есть дело, открывается ещё и по правилам этого дела.
  UNION ALL SELECT chat.owner_membership_id,chat.student_case_id,chat.direction
   FROM platform_private.staff_chat_case_contexts(p_organization_id,ARRAY[p_resource_id]) chat
   WHERE NOT p_receiving_assignment AND p_resource_kind='conversation'
   AND p_permission_key IN ('communication.read.full','communication.manual.send')
$new$);

SELECT pg_temp.curator_own_scope_replace(
  'platform_private.staff_visible_ids_v1(uuid,uuid,text,text,uuid[])', 'ca9cf0d8e2a3599e37aa01fea0d6f733',
  $old$  v_owners UUID[] := ARRAY[]::UUID[];
BEGIN
$old$,
  $new$  v_owners UUID[] := ARRAY[]::UUID[];
  v_works_sales BOOLEAN;
BEGIN
$new$);
SELECT pg_temp.curator_own_scope_replace(
  'platform_private.staff_visible_ids_v1(uuid,uuid,text,text,uuid[])', NULL,
  $old$  ELSIF p_resource_kind = 'conversation' THEN
    RETURN QUERY
$old$,
  $new$  ELSIF p_resource_kind = 'conversation' THEN
    v_works_sales := platform_private.staff_works_sales(p_organization_id, p_membership_id);
    RETURN QUERY
$new$);
SELECT pg_temp.curator_own_scope_replace(
  'platform_private.staff_visible_ids_v1(uuid,uuid,text,text,uuid[])', NULL,
  $old$      -- (no case, no direction), so «свои» and «отдел» match as for the member's own records.
      SELECT conv.id, p_membership_id, NULL::UUID, NULL::TEXT
      FROM platform.communication_conversations AS conv
      WHERE conv.organization_id = p_organization_id AND conv.queue = 'sales'
        AND (p_only_ids IS NULL OR conv.id = ANY (p_only_ids))
$old$,
  $new$      -- (no case, no direction), so «свои» and «отдел» match as for the member's own records.
      -- 492: only for a member who works in sales.
      SELECT conv.id, p_membership_id, NULL::UUID, NULL::TEXT
      FROM platform.communication_conversations AS conv
      WHERE v_works_sales AND conv.organization_id = p_organization_id AND conv.queue = 'sales'
        AND (p_only_ids IS NULL OR conv.id = ANY (p_only_ids))
      UNION ALL
      -- 492: and one context per case of the chat's client (curator, case, direction), for everyone.
      SELECT chat.conversation_id, chat.owner_membership_id, chat.student_case_id, chat.direction
      FROM platform_private.staff_chat_case_contexts(p_organization_id, p_only_ids) AS chat
$new$);

-- Дело студента, чей это чат: ссылка «Открыть дело» в шапке чата. Только дело, которое сотрудник читает; открытое раньше
-- закрытого, затем новое. NULL — такого дела нет.
CREATE FUNCTION platform.staff_conversation_case_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_conversation_id IS NULL
    OR private.platform_can_read_communication_full(p_organization_id, p_conversation_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'conversation_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT own_case.id
    FROM platform_private.staff_chat_case_contexts(p_organization_id, ARRAY[p_conversation_id]) AS chat
    JOIN platform.student_cases AS own_case
      ON own_case.organization_id = p_organization_id AND own_case.id = chat.student_case_id
    WHERE private.platform_can_read_student_case(p_organization_id, own_case.id)
    ORDER BY own_case.state = 'closed', own_case.created_at DESC, own_case.id
    LIMIT 1);
END
$$;

REVOKE ALL ON FUNCTION platform.staff_conversation_case_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.staff_conversation_case_v1(UUID, UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Поиск по тексту: сразу по видимым чатам, а не по 200 последним совпадениям на всех.
-- ---------------------------------------------------------------------------
SELECT pg_temp.curator_own_scope_replace(
  'private.staff_communication_message_search(uuid,text,integer,platform.communication_queue)', '355f3da0b5af14521279631df8241416',
  $old$  WITH matched AS (
$old$,
  $new$  WITH visible AS MATERIALIZED (
    SELECT v.id FROM platform_private.staff_visible_ids_for_actor_v1(
      p_organization_id, 'communication.read.full', 'conversation') AS v(id)
  ),
  matched AS (
$new$);
SELECT pg_temp.curator_own_scope_replace(
  'private.staff_communication_message_search(uuid,text,integer,platform.communication_queue)', NULL,
  $old$      AND pg_catalog.lower(message.body_text) LIKE pattern
$old$,
  $new$      AND pg_catalog.lower(message.body_text) LIKE pattern
      AND message.conversation_id IN (SELECT visible.id FROM visible)
$new$);
SELECT pg_temp.curator_own_scope_replace(
  'private.staff_communication_message_search(uuid,text,integer,platform.communication_queue)', NULL,
  $old$    WHERE (p_queue IS NULL OR conversation.queue = p_queue)
      AND COALESCE(private.platform_can_read_communication_full(conversation.organization_id, conversation.id), FALSE)
$old$,
  $new$    WHERE (p_queue IS NULL OR conversation.queue = p_queue)
$new$);

-- ---------------------------------------------------------------------------
-- 4. ИИ-агенты: направления карточки сотрудника вместе с направлениями областей роли.
-- ---------------------------------------------------------------------------
SELECT pg_temp.curator_own_scope_replace(
  'platform_private.ai_agent_role_keys(uuid,uuid,boolean)', '057e305f7f596a4dfd8bf60a7d8cfbdf',
  $old$    v_directions := ARRAY(SELECT DISTINCT a.scope_key FROM platform.staff_role_assignments a
$old$,
  $new$    v_directions := ARRAY(SELECT d.direction_code FROM platform.staff_direction_assignments d
      WHERE d.organization_id = p_organization_id AND d.membership_id = p_membership_id
      UNION
      SELECT a.scope_key FROM platform.staff_role_assignments a
$new$);
SELECT pg_temp.curator_own_scope_replace(
  'platform_private.ai_agent_role_keys(uuid,uuid,boolean)', NULL,
  $old$    -- Направление куратора: ключ агента -> направление. Без назначений направления — все агенты-кураторы.
$old$,
  $new$    -- Направление куратора: ключ агента -> направление. 492: нет ни в карточке, ни в области роли — нет и агента.
$new$);
SELECT pg_temp.curator_own_scope_replace(
  'platform_private.ai_agent_role_keys(uuid,uuid,boolean)', NULL,
  $old$      WHERE cardinality(v_directions) = 0 OR m.direction = ANY (v_directions));
$old$,
  $new$      WHERE m.direction = ANY (v_directions));
$new$);

COMMENT ON FUNCTION platform.staff_own_directions_v1(UUID) IS
  'Own staff directions from the staff card (393). They choose the country a board opens with and, since 492, the curator AI agents; never access to cases, leads or chats.';

-- ---------------------------------------------------------------------------
-- 5. «Помощник в чате ОП»: каждая его команда — только тем, кто ведёт продажи.
-- ---------------------------------------------------------------------------
DO $curator_own_scope_assistant$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('platform.ai_agent_answer_current_v1(uuid,uuid,text)', 'c4580833527dd674a6d451a550eb2c4f'),
    ('platform.ai_agent_answer_insert_v1(uuid,uuid,text)', '901bd4ad9e1fd90b24c6691bbf9f2246'),
    ('platform.ai_agent_autosend_conversation_v1(uuid,uuid)', 'f100907da4eafaabe50a0de2ab8f643a'),
    ('platform.ai_agent_autosend_enable_v1(uuid,boolean,bigint,uuid)', '54be0c0d182feccf23b728011208b6f3'),
    ('platform.ai_agent_autosend_exclusion_v1(uuid,uuid,boolean,uuid)', 'c7c87a0ac44e2b4dcedc739d70b6d1d8'),
    ('platform.ai_agent_autosend_log_v1(uuid,jsonb)', '2add19d155888b4712dd0cff27817a45'),
    ('platform.ai_agent_autosend_pause_v1(uuid,text,bigint,uuid)', 'c636f9258f5854d2e0558af20d1c832e'),
    ('platform.ai_agent_autosend_save_v1(uuid,bigint,jsonb,uuid)', 'bd432efbb89b85778e6926231fc220cd'),
    ('platform.ai_agent_autosend_shadow_v1(uuid,boolean,bigint,uuid)', 'f770fb23951966baa8305711e907e9e8'),
    ('platform.ai_agent_autosend_summary_v1(uuid,uuid)', '389b891186a81929ac2aa3c58c45afc6'),
    ('platform.ai_agent_autosend_v1(uuid)', 'e5469799ae0cdf2c39ea219c701d3ebe'),
    ('platform.ai_agent_document_confirm_company_v1(uuid,uuid,bigint,uuid)', '9538082bbb286044d6217b9483a46f13'),
    ('platform.ai_agent_document_delete_v1(uuid,uuid,bigint,uuid)', 'a0859952c2c7ba1ea28248b926bbe381'),
    ('platform.ai_agent_document_page_v1(uuid,uuid,integer)', '2c7d1fa9e673d2a18b4fdb565309d55c'),
    ('platform.ai_agent_document_retry_v1(uuid,uuid,bigint,uuid)', 'f8aaf6c5a8a795afbf0a35a2d30f74a9'),
    ('platform.ai_agent_document_update_v1(uuid,uuid,bigint,jsonb,uuid)', '7360861de145ad882b336903251ee3fa'),
    ('platform.ai_agent_document_upload_v1(uuid,uuid,text,text,text,bigint,text,text,boolean,boolean,uuid,bigint,jsonb,uuid)', '54f3e5b23b7afb9d2e43b457976568a8'),
    ('platform.ai_agent_document_v1(uuid,uuid)', '854c7cfd4de25f02bab8c620b12502da'),
    ('platform.ai_agent_documents_v1(uuid,jsonb)', '0b94cbd56eea06b653eb558e49f94cf1'),
    ('platform.ai_agent_example_delete_v1(uuid,uuid,uuid)', '3d0e8cfc0a3eaf1071e8b47d2d585f8f'),
    ('platform.ai_agent_examples_v1(uuid,jsonb)', 'a60e2b27bcf2518af04764aaaad89f7a'),
    ('platform.ai_agent_lab_discard_v1(uuid)', '7c5e3a7bc99b8e0efea5ef79fe3fd1e0'),
    ('platform.ai_agent_lab_reject_v1(uuid,uuid,uuid)', '7b16bad88696db76e35d6b75a65c0aac'),
    ('platform.ai_agent_lab_v1(uuid)', '2319c87ae79ed9643003ee53a2f55652'),
    ('platform.ai_agent_memory_clear_v1(uuid,uuid,uuid)', '14734574e741b2cde2510cab752ac205'),
    ('platform.ai_agent_memory_toggle_v1(uuid,boolean,bigint,uuid)', 'bd8faab14be146bf6e9a510a04d6d696'),
    ('platform.ai_agent_memory_v1(uuid,uuid)', '3307e21760c98c01e6803697cc22b848'),
    ('platform.ai_agent_review_resolve_v1(uuid,uuid,text,text,text,uuid)', '5a229960e6b25be3d50b8e2dfaae676a'),
    ('platform.ai_agent_review_v1(uuid,jsonb)', 'ea384bfe22be69caf717e469c23beec4'),
    ('platform.ai_agent_rules_confirm_v1(uuid,uuid,uuid)', '20d03ac405f758d9c5999941761fe54f'),
    ('platform.ai_agent_rules_save_v1(uuid,text,integer,uuid)', '15b29a6cd81fc93025309b27230c978c'),
    ('platform.ai_agent_rules_v1(uuid,integer)', '0340c0ff3e906a85e8a7888290388019'),
    ('platform.ai_agent_settings_save_v1(uuid,bigint,jsonb,uuid)', '422c17aae884b312af75281c88be1827'),
    ('platform.ai_agent_settings_v1(uuid)', '156a79ea609b5c983c5072f9ed2a7a75'),
    ('platform.ai_agent_spend_v1(uuid)', '008b563d883a92d7a1f94c2aa575170f'),
    ('platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)', '60c066c1d5f5818a5ab56dd2df5db37b')
  ) AS x(signature, body_md5) LOOP
    PERFORM pg_temp.curator_own_scope_replace(f.signature, f.body_md5,
      'platform_private.ai_staff_actor(', 'platform_private.ai_assistant_actor(');
  END LOOP;
END
$curator_own_scope_assistant$;

COMMIT;
