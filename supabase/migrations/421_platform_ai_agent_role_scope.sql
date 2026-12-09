-- 421: «ИИ-агенты» — агент роли проверяется в самой базе, а не только в интерфейсе (пакет безопасности «Г», пункт 3, 09.12.2026).
--
-- Было: `platform.ai_agents_*_v1` (317, 318) проверяли только право `ai.agent.use` / `ai.agent.manage` и у «Директора» —
-- системного администратора. Какие агенты видит и кому поручает роль, решало приложение
-- (`src/lib/server/ai-agents/agent-access.ts`). Сотрудник с правом, который обращался к PostgREST напрямую со своим входом,
-- видел и одобрял черновики и запуски чужих направлений (куратор Малайзии — черновики куратора Китая и продаж).
--
-- Стало: то же правило роли живёт в базе. Один набор правил на оба слоя (владелец, «Один источник правды»):
--   * системный администратор — все агенты (в приложении то же; просмотр роли администратором — только вид интерфейса);
--   * «Директор / Аналитик» — только системный администратор (как было);
--   * «Продажи (Closer)» — право «Работа с лидами» (`lead.sales.workflow.manage`);
--   * агенты-кураторы — право полного просмотра дела или анкеты (`case.read.full`, `profile.read.full`); если у куратора есть
--     назначения с областью «направление», то только агенты его направлений (CN, MY, EUROPE, AE, TR), иначе все агенты-кураторы
--     (запасное правило владельца, как в приложении);
--   * сотрудник без этих прав агентов не видит, даже с `ai.agent.use`.
-- Расхождение с приложением ловит тест `tests/ai-agents-role-scope-sql.test.mjs`: он читает этот файл и сверяет ключи агентов,
-- направления и права с `contract.ts` и `agent-access.ts`.
--
-- Что закрыто (одно условие в каждую функцию; права, владелец и сигнатуры не меняются):
--   ai_agents_list_v1          — хаб: в списке и сводке только разрешённые агенты;
--   ai_agents_get_v1           — страница агента;
--   ai_agents_runs_list_v1     — запуски агента;
--   ai_agents_run_get_v1       — один запуск (с действиями и черновиками);
--   ai_agents_drafts_list_v1   — черновики (список и счётчики только разрешённых агентов);
--   ai_agents_draft_decide_v1  — одобрить / отклонить черновик чужого агента нельзя;
--   ai_agents_digests_list_v1  — сводки агентов;
--   ai_agents_run_authorize_v1 — поручение и чат (запуск агента роли).
-- `ai_agents_update_v1` уже только для системного администратора. Функции рантайма (service_role) не меняются.
--
-- Тела меняются самопроверяемой заменой над ТЕКУЩИМ определением в базе (как 379): каждый якорь должен встретиться ровно
-- столько раз, сколько указано, иначе миграция падает (a421_anchor_drift:<функция>:<номер>). Повтор — a421_already_applied.

BEGIN;

DO $a421_guard$
BEGIN
  IF to_regprocedure('platform_private.ai_agent_role_keys(uuid,uuid,boolean)') IS NOT NULL THEN
    RAISE EXCEPTION 'a421_already_applied';
  END IF;
  IF to_regprocedure('platform_private.ai_staff_actor(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.staff_has_permission(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_key_known(text)') IS NULL
    OR to_regclass('platform.staff_role_assignments') IS NULL
    OR to_regprocedure('platform.ai_agents_list_v1(uuid)') IS NULL
    OR to_regprocedure('platform.ai_agents_get_v1(uuid,text)') IS NULL
    OR to_regprocedure('platform.ai_agents_runs_list_v1(uuid,text,integer,timestamp with time zone)') IS NULL
    OR to_regprocedure('platform.ai_agents_run_get_v1(uuid,uuid)') IS NULL
    OR to_regprocedure('platform.ai_agents_drafts_list_v1(uuid,text,text,integer)') IS NULL
    OR to_regprocedure('platform.ai_agents_draft_decide_v1(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform.ai_agents_digests_list_v1(uuid,text,integer)') IS NULL
    OR to_regprocedure('platform.ai_agents_run_authorize_v1(uuid,text,boolean)') IS NULL THEN
    RAISE EXCEPTION 'a421_function_missing';
  END IF;
END
$a421_guard$;

-- ---------------------------------------------------------------------------
-- Правило роли: ключи агентов, которых сотрудник видит и которым поручает.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_agent_role_keys(p_organization_id UUID, p_membership_id UUID, p_is_admin BOOLEAN)
RETURNS TEXT[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_all CONSTANT TEXT[] := ARRAY['director', 'sales', 'curator-cn', 'curator-my', 'curator-eu', 'curator-ae', 'curator-tr'];
  v_directions TEXT[];
  v_keys TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_is_admin IS TRUE THEN
    RETURN v_all;
  END IF;
  IF p_organization_id IS NULL OR p_membership_id IS NULL THEN
    RETURN ARRAY[]::TEXT[];
  END IF;
  IF platform_private.staff_has_permission(p_organization_id, p_membership_id, 'case.read.full')
    OR platform_private.staff_has_permission(p_organization_id, p_membership_id, 'profile.read.full') THEN
    v_directions := ARRAY(SELECT DISTINCT a.scope_key FROM platform.staff_role_assignments a
      JOIN platform.staff_role_definitions r ON r.organization_id = a.organization_id AND r.id = a.role_id
        AND r.status = 'active' AND r.current_bundle_id = a.bundle_id
      WHERE a.organization_id = p_organization_id AND a.membership_id = p_membership_id AND a.revoked_at IS NULL
        AND a.scope_kind = 'direction' AND a.scope_key IS NOT NULL);
    -- Направление куратора: ключ агента -> направление. Без назначений направления — все агенты-кураторы.
    v_keys := ARRAY(SELECT m.key FROM (VALUES ('curator-cn', 'CN'), ('curator-my', 'MY'), ('curator-eu', 'EUROPE'),
        ('curator-ae', 'AE'), ('curator-tr', 'TR')) AS m(key, direction)
      WHERE cardinality(v_directions) = 0 OR m.direction = ANY (v_directions));
  END IF;
  IF platform_private.staff_has_permission(p_organization_id, p_membership_id, 'lead.sales.workflow.manage') THEN
    v_keys := array_prepend('sales', v_keys);
  END IF;
  RETURN v_keys;
END
$$;

-- Агент разрешён роли: известный ключ чужого агента — отказ; пустой или неизвестный ключ пропускает проверка ключа вызывающей функции.
CREATE FUNCTION platform_private.ai_agent_role_require(p_organization_id UUID, p_membership_id UUID, p_is_admin BOOLEAN,
  p_key TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_key IS NOT NULL AND platform_private.ai_agent_key_known(p_key)
    AND NOT (p_key = ANY (platform_private.ai_agent_role_keys(p_organization_id, p_membership_id, p_is_admin))) THEN
    RAISE EXCEPTION 'ai_agent_forbidden' USING ERRCODE = '42501';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION platform_private.ai_agent_role_keys(UUID, UUID, BOOLEAN),
  platform_private.ai_agent_role_require(UUID, UUID, BOOLEAN, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- Условие в каждой функции сотрудника.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a421_patch(p_sig TEXT, p_label TEXT, p_pairs TEXT[][]) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; n INTEGER; found_count INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_sig));
  IF position('ai_agent_role_' IN body) > 0 THEN
    RAISE EXCEPTION 'a421_already_applied';
  END IF;
  FOR n IN 1 .. array_length(p_pairs, 1) LOOP
    found_count := (length(body) - length(replace(body, p_pairs[n][1], ''))) / length(p_pairs[n][1]);
    IF found_count <> p_pairs[n][3]::INTEGER THEN
      RAISE EXCEPTION 'a421_anchor_drift:%:%', p_label, n;
    END IF;
    body := replace(body, p_pairs[n][1], p_pairs[n][2]);
  END LOOP;
  EXECUTE body;
END
$$;

-- Хаб: в списке (а значит и в сводке) только агенты роли.
SELECT pg_temp.a421_patch('platform.ai_agents_list_v1(uuid)', 'list', ARRAY[
  ARRAY[$o$FROM platform_private.ai_agents a WHERE a.organization_id = p_organization_id;$o$,
        $n$FROM platform_private.ai_agents a WHERE a.organization_id = p_organization_id
    AND a.key IN (SELECT unnest(platform_private.ai_agent_role_keys(p_organization_id, v_actor.membership_id, v_actor.is_admin)));$n$,
        '1']]);

-- Страница агента.
SELECT pg_temp.a421_patch('platform.ai_agents_get_v1(uuid,text)', 'get', ARRAY[
  ARRAY[$o$  PERFORM platform_private.ai_agents_ensure_rows(p_organization_id);$o$,
        $n$  PERFORM platform_private.ai_agent_role_require(p_organization_id, v_actor.membership_id, v_actor.is_admin, p_key);
  PERFORM platform_private.ai_agents_ensure_rows(p_organization_id);$n$,
        '1']]);

-- Запуски агента.
SELECT pg_temp.a421_patch('platform.ai_agents_runs_list_v1(uuid,text,integer,timestamp with time zone)', 'runs_list', ARRAY[
  ARRAY[$o$  IF p_key = 'director' AND NOT v_actor.is_admin THEN$o$,
        $n$  PERFORM platform_private.ai_agent_role_require(p_organization_id, v_actor.membership_id, v_actor.is_admin, p_key);
  IF p_key = 'director' AND NOT v_actor.is_admin THEN$n$,
        '1']]);

-- Один запуск.
SELECT pg_temp.a421_patch('platform.ai_agents_run_get_v1(uuid,uuid)', 'run_get', ARRAY[
  ARRAY[$o$  IF r.agent_key = 'director' AND NOT v_actor.is_admin THEN$o$,
        $n$  PERFORM platform_private.ai_agent_role_require(p_organization_id, v_actor.membership_id, v_actor.is_admin, r.agent_key);
  IF r.agent_key = 'director' AND NOT v_actor.is_admin THEN$n$,
        '1']]);

-- Черновики: фильтр по ключу и счётчики — только агенты роли.
SELECT pg_temp.a421_patch('platform.ai_agents_drafts_list_v1(uuid,text,text,integer)', 'drafts_list', ARRAY[
  ARRAY[$o$  IF (p_key IS NOT NULL AND NOT platform_private.ai_agent_key_known(p_key))$o$,
        $n$  PERFORM platform_private.ai_agent_role_require(p_organization_id, v_actor.membership_id, v_actor.is_admin, p_key);
  IF (p_key IS NOT NULL AND NOT platform_private.ai_agent_key_known(p_key))$n$,
        '1'],
  ARRAY[$o$(p_key IS NULL OR x.agent_key = p_key)$o$,
        $n$(p_key IS NULL OR x.agent_key = p_key)
          AND x.agent_key IN (SELECT unnest(platform_private.ai_agent_role_keys(p_organization_id, v_actor.membership_id, v_actor.is_admin)))$n$,
        '2']]);

-- Решение по черновику: чужого агента нельзя одобрить и отклонить.
SELECT pg_temp.a421_patch('platform.ai_agents_draft_decide_v1(uuid,uuid,text,text,uuid)', 'draft_decide', ARRAY[
  ARRAY[$o$  v_edit_sha := platform_private.ai_agent_sha256(COALESCE(p_edited_text, ''));$o$,
        $n$  PERFORM platform_private.ai_agent_role_require(p_organization_id, v_actor.membership_id, v_actor.is_admin, d.agent_key);
  v_edit_sha := platform_private.ai_agent_sha256(COALESCE(p_edited_text, ''));$n$,
        '1']]);

-- Сводки агентов.
SELECT pg_temp.a421_patch('platform.ai_agents_digests_list_v1(uuid,text,integer)', 'digests_list', ARRAY[
  ARRAY[$o$  IF p_key IS NOT NULL AND NOT platform_private.ai_agent_key_known(p_key) THEN$o$,
        $n$  PERFORM platform_private.ai_agent_role_require(p_organization_id, v_actor.membership_id, v_actor.is_admin, p_key);
  IF p_key IS NOT NULL AND NOT platform_private.ai_agent_key_known(p_key) THEN$n$,
        '1'],
  ARRAY[$o$(p_key IS NULL OR x.agent_key = p_key)$o$,
        $n$(p_key IS NULL OR x.agent_key = p_key)
        AND x.agent_key IN (SELECT unnest(platform_private.ai_agent_role_keys(p_organization_id, v_actor.membership_id, v_actor.is_admin)))$n$,
        '1']]);

-- Поручение и чат: запуск агента, которого роль не видит, не разрешается.
SELECT pg_temp.a421_patch('platform.ai_agents_run_authorize_v1(uuid,text,boolean)', 'run_authorize', ARRAY[
  ARRAY[$o$  IF p_key = 'director' AND NOT v_actor.is_admin THEN$o$,
        $n$  PERFORM platform_private.ai_agent_role_require(p_organization_id, v_actor.membership_id, v_actor.is_admin, p_key);
  IF p_key = 'director' AND NOT v_actor.is_admin THEN$n$,
        '1']]);

DROP FUNCTION pg_temp.a421_patch(TEXT, TEXT, TEXT[][]);

NOTIFY pgrst, 'reload schema';

COMMIT;
