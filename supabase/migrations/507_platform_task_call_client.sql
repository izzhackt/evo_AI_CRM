-- ============================================================
-- 507_platform_task_call_client.sql
--
-- «Задачи»: клиент у задачи-звонка, которую телефония создала без лида (решение владельца 29.12.2026: «fix page» — показать имя и номер).
--
-- Почему. Задача «Перезвонить клиенту» узнавала клиента только по связи с лидом (platform_private.staff_lead_task_links, 147). Если в
-- момент звонка открытого лида не было, телефония (298) такой связи не пишет, но клиента и звонок хранит в своей записи
-- (platform_private.telephony_task_links). Строка оставалась без имени и номера, хотя база их знает.
--
-- Что меняется (две читающие функции, данные и таблицы не трогаются):
--   1. platform.staff_task_context (147 + 156): у задачи БЕЗ связи с лидом клиент берётся из записи телефонии. Есть открытый лид, который
--      сотрудник читает, — lead_id называет его, а новое поле lead_linked = false говорит, что записи связи нет (список «Все задачи по
--      лиду» читает только её и этой задачи не покажет). Нет лида — новое поле client: {"name","phone"} этого клиента или null;
--   2. platform.staff_task_lead_refs_v1 (367 + 418): рядом с refs новый список clients: [{"task_id","client_name","client_phone"}] —
--      клиенты без лида. В refs они не попадают: прежний код требует там lead_id и отбросил бы всю пачку.
--
-- Права. Новых нет. Задачу по-прежнему решает staff.task.read, лид — private.platform_can_read_canonical_lead, клиента без лида —
-- client.read на этого клиента. Если у задачи есть связь с лидом, а лид сотруднику закрыт, имени нет, как и раньше: запись телефонии
-- отказа не обходит.
--
-- Защита: обе функции сверяются по md5 с живыми определениями (прод 29.12.2026). Forward-only: повтор — task_call_client_already_applied.
-- ============================================================

BEGIN;

DO $task_call_client_guard$
BEGIN
  IF obj_description('platform.staff_task_context(uuid,uuid)'::regprocedure, 'pg_proc') LIKE 'Task call client:%' THEN
    RAISE EXCEPTION 'task_call_client_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.staff_task_context(uuid,uuid)'::regprocedure)
     IS DISTINCT FROM 'ccda398a73d083c0bbfde167b68c4af7' THEN
    RAISE EXCEPTION 'task_call_client_drift: platform.staff_task_context is not the 147+156 definition' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.staff_task_lead_refs_v1(uuid,uuid[])'::regprocedure)
     IS DISTINCT FROM '98fbb3602523ae3a5644c563b1c5e32e' THEN
    RAISE EXCEPTION 'task_call_client_drift: platform.staff_task_lead_refs_v1 is not the 367+418 definition' USING ERRCODE = '55000';
  END IF;
END
$task_call_client_guard$;

CREATE OR REPLACE FUNCTION platform.staff_task_context(p_organization_id UUID, p_task_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; source UUID; outcomes JSONB; linked BOOLEAN; call_client UUID; call_lead UUID; contact JSONB;
BEGIN
  SELECT * INTO actor FROM platform.current_actor_authority() a
    WHERE a.organization_id=p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND THEN RAISE EXCEPTION 'staff_task_forbidden' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM platform.staff_tasks t WHERE t.organization_id=p_organization_id AND t.id=p_task_id
    AND platform_private.staff_can_access(t.organization_id, actor.membership_id, 'staff.task.read', 'staff_task', t.id))
  THEN RAISE EXCEPTION 'staff_task_forbidden' USING ERRCODE='42501'; END IF;
  SELECT l.lead_id INTO source FROM platform_private.staff_lead_task_links l
    WHERE l.organization_id=p_organization_id AND l.staff_task_id=p_task_id
      AND private.platform_can_read_canonical_lead(p_organization_id,l.lead_id);
  -- A telephony task created while the client had no open lead. An existing lead link always decides, even when the
  -- actor may not read that lead: the telephony record must not go around the refusal.
  linked := EXISTS(SELECT 1 FROM platform_private.staff_lead_task_links l
    WHERE l.organization_id=p_organization_id AND l.staff_task_id=p_task_id);
  IF NOT linked THEN
    SELECT platform_private.resolve_canonical_client_id(k.organization_id,k.client_id), k.lead_id INTO call_client, call_lead
      FROM platform_private.telephony_task_links k
      WHERE k.organization_id=p_organization_id AND k.task_id=p_task_id AND k.client_id IS NOT NULL;
    IF call_client IS NOT NULL THEN
      -- The lead of the call first, then the latest one, as telephony_current_lead picks it, but only among leads the actor may read.
      SELECT l.id INTO source FROM platform.leads l
        WHERE l.organization_id=p_organization_id AND l.client_id=call_client AND l.lifecycle_state='open'
          AND private.platform_can_read_canonical_lead(p_organization_id,l.id)
        ORDER BY (l.id IS NOT DISTINCT FROM call_lead) DESC, l.updated_at DESC, l.id LIMIT 1;
      IF source IS NULL AND platform_private.staff_can_access(p_organization_id, actor.membership_id, 'client.read', 'client', call_client) THEN
        SELECT jsonb_build_object('name',COALESCE(c.display_name,'Имя клиента не указано'),'phone',c.phone) INTO contact
          FROM platform.clients c WHERE c.organization_id=p_organization_id AND c.id=call_client;
      END IF;
    END IF;
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('request_id',o.request_id,'version',o.task_version::TEXT,
    'note',o.note,'created_at',o.created_at,'author',p.display_name) ORDER BY o.task_version DESC),'[]') INTO outcomes
  FROM (SELECT * FROM platform_private.staff_task_outcomes n WHERE n.organization_id=p_organization_id
    AND n.staff_task_id=p_task_id ORDER BY n.task_version DESC LIMIT 30) o
    JOIN platform.organization_memberships m ON m.organization_id=o.organization_id AND m.id=o.actor_membership_id
    JOIN platform.profiles p ON p.id=m.profile_id;
  RETURN jsonb_build_object('lead_id',source,'lead_linked',linked,'client',contact,'outcomes',outcomes,'outcomes_truncated',
    (SELECT count(*)>30 FROM platform_private.staff_task_outcomes n WHERE n.organization_id=p_organization_id AND n.staff_task_id=p_task_id));
END $$;

CREATE OR REPLACE FUNCTION platform.staff_task_lead_refs_v1(p_organization_id UUID, p_task_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  task_id UUID;
  context JSONB;
  lead JSONB;
  refs JSONB := '[]'::JSONB;
  clients JSONB := '[]'::JSONB;
BEGIN
  IF p_organization_id IS NULL OR p_task_ids IS NULL OR cardinality(p_task_ids) > 50
    OR EXISTS (SELECT 1 FROM unnest(p_task_ids) AS id WHERE id IS NULL)
    OR (SELECT count(DISTINCT id) FROM unnest(p_task_ids) AS id) <> cardinality(p_task_ids) THEN
    RAISE EXCEPTION 'staff_task_lead_refs_invalid' USING ERRCODE = '22023';
  END IF;
  FOREACH task_id IN ARRAY p_task_ids LOOP
    BEGIN
      -- The two reads below decide, exactly as the page's per-task reads did (147, 156): a task the actor may not read or a
      -- lead the actor may not read raises 42501 and the task simply has no entry.
      context := platform.staff_task_context(p_organization_id, task_id);
      IF context ->> 'lead_id' IS NULL THEN
        IF jsonb_typeof(context -> 'client') = 'object' THEN
          clients := clients || jsonb_build_array(jsonb_build_object(
            'task_id', task_id, 'client_name', context -> 'client' ->> 'name', 'client_phone', context -> 'client' ->> 'phone'));
        END IF;
        CONTINUE;
      END IF;
      lead := platform.staff_task_lead_context(p_organization_id, (context ->> 'lead_id')::UUID);
      refs := refs || jsonb_build_array(jsonb_build_object(
        'task_id', task_id, 'lead_id', lead ->> 'lead_id', 'client_name', lead ->> 'client_name', 'client_phone', lead ->> 'client_phone'));
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;
    END;
  END LOOP;
  RETURN jsonb_build_object('refs', refs, 'clients', clients);
END
$$;

COMMENT ON FUNCTION platform.staff_task_context(UUID, UUID) IS
  'Task call client: lead and results of a staff task. A telephony task without a lead link names its client''s open lead, or the client itself (name, phone) for a member with client.read.';
COMMENT ON FUNCTION platform.staff_task_lead_refs_v1(UUID, UUID[]) IS
  'Lead id, client name and client phone of up to 50 staff tasks in one read; clients lists telephony tasks whose client has no readable open lead. Decides by calling staff_task_context and staff_task_lead_context per task, so authorization is exactly theirs; a task they refuse has no entry.';

DO $task_call_client_verify$
DECLARE routine REGPROCEDURE;
BEGIN
  FOREACH routine IN ARRAY ARRAY['platform.staff_task_context(uuid,uuid)'::REGPROCEDURE,
    'platform.staff_task_lead_refs_v1(uuid,uuid[])'::REGPROCEDURE] LOOP
    IF NOT has_function_privilege('authenticated', routine, 'EXECUTE') OR has_function_privilege('anon', routine, 'EXECUTE')
      OR has_function_privilege('service_role', routine, 'EXECUTE')
      OR NOT (SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = routine) THEN
      RAISE EXCEPTION 'task_call_client_verification_failed: %', routine USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$task_call_client_verify$;

COMMIT;
