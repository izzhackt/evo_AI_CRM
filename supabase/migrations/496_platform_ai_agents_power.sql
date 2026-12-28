-- ============================================================
-- 496: общий выключатель ИИ-агентов и Closer не для рядовых продажников (владелец 28.12.2026).
--
--  1. «Выключить всех агентов» — одна настройка организации; переключает только системный администратор. Пока выключено:
--     сотрудники не видят агентов CRM, не поручают им, не одобряют их черновики и не получают ответы помощника в чате ОП;
--     события (заявка сайта, входящий WhatsApp) их не запускают; расписание в Claude снимает синхронизация (для рантайма
--     расписания нет); автоответчик и фоновые вызовы помощника молчат; агент сам ничего не отправляет. Администратор может
--     дальше проверять агентов вручную, чтобы их доделать. Настройки самих агентов не меняются: после включения всё, как было.
--  2. «Продажи (Closer)» — только администратору и руководителю отдела продаж (право `lead.sales.owner.assign`), а не каждому,
--     кто работает с лидами.
--
-- Тела меняются самопроверяемой заменой текущего определения: тело — ровно то, на которое написана миграция (md5), и фрагмент
-- в нём один. Иначе миграция падает, а не затирает чужую правку. Повтор — ai_agents_power_already_applied.
-- ============================================================

BEGIN;

DO $agents_power_guard$
BEGIN
  IF to_regclass('platform_private.ai_agents_power') IS NOT NULL THEN
    RAISE EXCEPTION 'ai_agents_power_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.ai_agent_role_keys(uuid,uuid,boolean)') IS NULL
    OR to_regprocedure('platform_private.ai_staff_actor(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.ai_admin_actor(uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_assistant_actor(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_audit(uuid,uuid,text,text,text,uuid,jsonb,jsonb,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_member_name(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.staff_membership_identity(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'ai_agents_power_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$agents_power_guard$;

CREATE FUNCTION pg_temp.agents_power_replace(p_signature TEXT, p_md5 TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_function OID := to_regprocedure(p_signature);
  v_definition TEXT;
  v_matches INTEGER;
BEGIN
  IF v_function IS NULL THEN
    RAISE EXCEPTION 'ai_agents_power_missing: %', p_signature USING ERRCODE = '55000';
  END IF;
  IF p_md5 IS NOT NULL
    AND (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p WHERE p.oid = v_function) IS DISTINCT FROM p_md5 THEN
    RAISE EXCEPTION 'ai_agents_power_body_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  v_definition := pg_get_functiondef(v_function);
  v_matches := (length(v_definition) - length(replace(v_definition, p_old, ''))) / length(p_old);
  IF v_matches <> 1 THEN
    RAISE EXCEPTION 'ai_agents_power_replace_drift: % has the fragment % times', p_signature, v_matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_definition, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Настройка организации. Нет строки — агенты включены.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.ai_agents_power (
  organization_id UUID PRIMARY KEY REFERENCES platform.organizations(id) ON DELETE CASCADE,
  agents_off BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_membership_id UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE platform_private.ai_agents_power ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_agents_power FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.ai_agents_power
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

CREATE FUNCTION platform_private.ai_agents_off(p_organization_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT s.agents_off FROM platform_private.ai_agents_power s WHERE s.organization_id = p_organization_id), FALSE)
$$;

-- Что видит сотрудник: выключено ли, когда и кем, и может ли он переключать.
CREATE FUNCTION platform.ai_agents_power_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD; v_row platform_private.ai_agents_power;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_staff_actor(p_organization_id, 'ai.agent.use');
  SELECT * INTO v_row FROM platform_private.ai_agents_power s WHERE s.organization_id = p_organization_id;
  RETURN jsonb_build_object('off', COALESCE(v_row.agents_off, FALSE), 'changedAt', v_row.updated_at,
    'changedByName', platform_private.ai_agent_member_name(p_organization_id, v_row.updated_by_membership_id),
    'canSwitch', v_actor.is_admin);
END
$$;

-- Переключает только системный администратор. Повтор того же значения ничего не пишет.
CREATE FUNCTION platform.ai_agents_power_set_v1(p_organization_id UUID, p_off BOOLEAN)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD; v_was BOOLEAN;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_admin_actor(p_organization_id);
  IF p_off IS NULL THEN
    RAISE EXCEPTION 'ai_agents_power_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_agents_power:' || p_organization_id::TEXT, 496));
  v_was := platform_private.ai_agents_off(p_organization_id);
  IF v_was IS DISTINCT FROM p_off THEN
    INSERT INTO platform_private.ai_agents_power AS s (organization_id, agents_off, updated_by_membership_id, updated_at)
    VALUES (p_organization_id, p_off, v_actor.membership_id, clock_timestamp())
    ON CONFLICT (organization_id) DO UPDATE SET agents_off = EXCLUDED.agents_off,
      updated_by_membership_id = EXCLUDED.updated_by_membership_id, updated_at = EXCLUDED.updated_at;
    PERFORM platform_private.ai_agent_audit(p_organization_id, v_actor.membership_id, NULL, 'ai.agent.config.change',
      'ai_agent', p_organization_id, jsonb_build_object('agentsOff', v_was), jsonb_build_object('agentsOff', p_off),
      CASE WHEN p_off THEN 'Все ИИ-агенты выключены' ELSE 'Все ИИ-агенты включены' END);
  END IF;
  RETURN platform.ai_agents_power_v1(p_organization_id);
END
$$;

REVOKE ALL ON FUNCTION platform_private.ai_agents_off(UUID),
  platform.ai_agents_power_v1(UUID), platform.ai_agents_power_set_v1(UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agents_power_v1(UUID), platform.ai_agents_power_set_v1(UUID, BOOLEAN) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Какие агенты открыты сотруднику (хаб, страницы, запуски, черновики, поручения).
-- ---------------------------------------------------------------------------
SELECT pg_temp.agents_power_replace(
  'platform_private.ai_agent_role_keys(uuid,uuid,boolean)', '3e16fb1eb79a31c6252515449a7c09f5',
  $old$  IF p_organization_id IS NULL OR p_membership_id IS NULL THEN
    RETURN ARRAY[]::TEXT[];
  END IF;
$old$,
  $new$  IF p_organization_id IS NULL OR p_membership_id IS NULL THEN
    RETURN ARRAY[]::TEXT[];
  END IF;
  -- Все агенты выключены администратором: сотрудникам не открыт ни один.
  IF platform_private.ai_agents_off(p_organization_id) THEN
    RETURN ARRAY[]::TEXT[];
  END IF;
$new$);
SELECT pg_temp.agents_power_replace(
  'platform_private.ai_agent_role_keys(uuid,uuid,boolean)', NULL,
  $old$  IF platform_private.staff_has_permission(p_organization_id, p_membership_id, 'lead.sales.workflow.manage') THEN
$old$,
  $new$  -- «Продажи (Closer)» — руководителю отдела продаж (право назначать продажника), не рядовым продажникам.
  IF platform_private.staff_has_permission(p_organization_id, p_membership_id, 'lead.sales.owner.assign') THEN
$new$);

-- ---------------------------------------------------------------------------
-- 3. Агенты CRM: события их не запускают, вручную поручает только администратор, сами они ничего не отправляют.
-- ---------------------------------------------------------------------------
SELECT pg_temp.agents_power_replace(
  'platform.ai_agent_runtime_dispatch_targets_v1(uuid,text)', '2fde92cee25776430fe9494c88f87ea6',
  $old$    WHERE a.organization_id = p_organization_id AND a.enabled AND platform_private.ai_agent_claude_usable(a)
$old$,
  $new$    WHERE a.organization_id = p_organization_id AND a.enabled AND platform_private.ai_agent_claude_usable(a)
      AND NOT platform_private.ai_agents_off(p_organization_id)
$new$);

SELECT pg_temp.agents_power_replace(
  'platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)',
  '143b89c30d27367cf68c7403107e64f2',
  $old$      RETURN jsonb_build_object('reserved', FALSE, 'reason', 'duplicate', 'existingRunId', v_existing);
    END IF;
  END IF;
$old$,
  $new$      RETURN jsonb_build_object('reserved', FALSE, 'reason', 'duplicate', 'existingRunId', v_existing);
    END IF;
  END IF;
  -- Все агенты выключены: сами они не запускаются, вручную поручает только администратор (проверяет агента). Запуски по
  -- расписанию, уже прошедшие в Claude, всё равно записываются в историю.
  IF platform_private.ai_agents_off(p_organization_id) AND p_trigger_kind <> 'schedule' AND NOT EXISTS (
      SELECT 1 FROM platform_private.staff_membership_identity(p_organization_id, p_started_by_membership_id) i
      WHERE i.system_role = 'admin') THEN
    RETURN jsonb_build_object('reserved', FALSE, 'reason', 'agents_off');
  END IF;
$new$);

SELECT pg_temp.agents_power_replace(
  'platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)', 'c56f6eb9ffe760ab935f71ef82b6bf63',
  $old$  IF v_direct THEN
    -- Отправитель: инициатор запуска с кодом полномочия, иначе ответственный.
$old$,
  $new$  -- Все агенты выключены: сам агент ничего не отправляет, сообщение ждёт одобрения.
  IF v_direct AND platform_private.ai_agents_off(p_organization_id) THEN
    v_direct := FALSE;
  END IF;

  IF v_direct THEN
    -- Отправитель: инициатор запуска с кодом полномочия, иначе ответственный.
$new$);

-- Расписание: для рантайма его нет, пока всё выключено, — синхронизация ставит расписание в Claude на паузу и снимает паузу
-- после включения. Настройка расписания у агента не меняется, и на странице агента она остаётся.
SELECT pg_temp.agents_power_replace(
  'platform.ai_agent_runtime_get_v1(uuid,text)', 'dedd07f73e2d54a588258a39bdaac6cb',
  $old$    'tokenFingerprint', left(a.mcp_token_sha256, 12), 'syncStatus', a.sync_status);
$old$,
  $new$    'tokenFingerprint', left(a.mcp_token_sha256, 12), 'syncStatus', a.sync_status)
    || CASE WHEN platform_private.ai_agents_off(p_organization_id) THEN jsonb_build_object('scheduleCron', NULL)
      ELSE '{}'::JSONB END;
$new$);
SELECT pg_temp.agents_power_replace(
  'platform.ai_agent_runtime_sync_states_v1(uuid)', '878bd033c709ca89f6bf71962a85b569',
  $old$'scheduleCron', a.schedule_cron, 'scheduleTz', a.schedule_tz,$old$,
  $new$'scheduleCron', CASE WHEN platform_private.ai_agents_off(p_organization_id) THEN NULL ELSE a.schedule_cron END,
      'scheduleTz', a.schedule_tz,$new$);

-- ---------------------------------------------------------------------------
-- 4. «Помощник в чате ОП»: ответы и Лаборатория — только администратору; фоновые вызовы и автоответчик молчат.
-- ---------------------------------------------------------------------------
SELECT pg_temp.agents_power_replace(
  'platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)', '0ba2ec8543ce1f1aef295164121e2e12',
  $old$    CASE WHEN p_purpose = 'lab_apply' THEN 'ai.agent.manage' ELSE 'ai.agent.use' END);
$old$,
  $new$    CASE WHEN p_purpose = 'lab_apply' THEN 'ai.agent.manage' ELSE 'ai.agent.use' END);
  IF platform_private.ai_agents_off(p_organization_id) AND NOT v_actor.is_admin THEN
    RAISE EXCEPTION 'ai_agents_off' USING ERRCODE = '42501';
  END IF;
$new$);
SELECT pg_temp.agents_power_replace(
  'platform.ai_agent_answer_insert_v1(uuid,uuid,text)', '6ba059c55e9462e401092cc063d31ddd',
  $old$  SELECT * INTO v_actor FROM platform_private.ai_assistant_actor(p_organization_id, 'ai.agent.use');
$old$,
  $new$  SELECT * INTO v_actor FROM platform_private.ai_assistant_actor(p_organization_id, 'ai.agent.use');
  IF platform_private.ai_agents_off(p_organization_id) AND NOT v_actor.is_admin THEN
    RAISE EXCEPTION 'ai_agents_off' USING ERRCODE = '42501';
  END IF;
$new$);
SELECT pg_temp.agents_power_replace(
  'platform_private.ai_autosend_gate(uuid)', '60cf6a8f9037dc5d329f974cdaab135f',
  $old$    WHERE s.organization_id = p_organization_id AND o.status = 'active'), FALSE)
$old$,
  $new$    WHERE s.organization_id = p_organization_id AND o.status = 'active'), FALSE)
    AND NOT platform_private.ai_agents_off(p_organization_id)
$new$);
SELECT pg_temp.agents_power_replace(
  'platform_ai_agent.budget_reserve_v1(uuid,text,numeric)', '24dd89307615136aa7ee8f42b1314fa7',
  $old$  PERFORM platform_private.ai_require_consent(v_settings);
$old$,
  $new$  PERFORM platform_private.ai_require_consent(v_settings);
  -- Все агенты выключены: память, сводки и автоответчик ничего не тратят. Ответы и Лабораторию пропускает билет
  -- администратора, файлы материалов читаются.
  IF p_purpose IN ('memory', 'summary', 'precompute', 'autosend', 'autosend_summary')
    AND platform_private.ai_agents_off(p_organization_id) THEN
    RAISE EXCEPTION 'ai_agents_off' USING ERRCODE = 'PT412';
  END IF;
$new$);

DO $agents_power_verify$
BEGIN
  IF NOT has_function_privilege('authenticated', 'platform.ai_agents_power_v1(uuid)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'platform.ai_agents_power_set_v1(uuid,boolean)', 'EXECUTE')
    OR has_function_privilege('anon', 'platform.ai_agents_power_set_v1(uuid,boolean)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'platform_private.ai_agents_off(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ai_agents_power_verify_failed' USING ERRCODE = '55000';
  END IF;
END
$agents_power_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
