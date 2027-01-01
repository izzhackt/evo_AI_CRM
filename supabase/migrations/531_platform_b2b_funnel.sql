-- B2B-партнёры в «Воронке продаж» (владелец 01.01.2027): «эти b2b база должна быть в воронке ОП под сотрудничество».
-- Лиды и клиенты не создаются: карточки колонки «Сотрудничество» читаются из b2b_partners, поэтому отчёты, конверсия,
-- «Сегодня», закрытые лиды и рассылка партнёров не видят.
--
-- Кто работает с партнёрами (владелец: «Файзидин и админы»): админ или руководитель продаж — роль с постоянным кодом
-- workflow_key = 'sales_manager' (208), а не имя и не подпись. Им открыты чтение и команды «Партнёров». Агент
-- «Партнёры (B2B)» (поручения, настройки, запуски) остаётся только у админа: это решает ai_agent_role_keys (515).
-- «Это партнёр» (514) теперь закрывает нетронутый лид самой командой: у руководителя продаж охват «отдел», а новый лид с
-- чата без ответственного в него не входит, поэтому общая команда закрытия ему отказывала (01.01.2027). Лид с
-- ответственным по-прежнему закрывает только тот, кому это разрешает общая команда.

BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';

DO $b2b_funnel_guard$
BEGIN
  IF to_regprocedure('platform.b2b_access_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'b2b_funnel_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.b2b_actor(uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_thread(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.staff_is_sales_manager(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.sales_lead_handoffs(uuid,uuid[])') IS NULL
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'platform_private'
      AND table_name = 'b2b_partners' AND column_name = 'answered_through') THEN
    RAISE EXCEPTION 'b2b_funnel_dependency_missing' USING ERRCODE = '55000';
  END IF;
END
$b2b_funnel_guard$;

-- ---------------------------------------------------------------------------
-- 1. Одно правило «может работать с партнёрами». Пустой ответ — не может. Проверяется тот, от чьего имени идёт запрос:
-- «Смотреть как» читает с правами сотрудника, чьими глазами смотрят, а писать там не даёт сама сессия.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.b2b_worker(p_organization_id UUID)
RETURNS TABLE(profile_id UUID, membership_id UUID, auth_user_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.profile_id, a.membership_id, a.auth_user_id FROM platform.current_actor_authority() AS a
  WHERE a.organization_id = p_organization_id
    AND (a.platform_role = 'admin' OR platform_private.staff_is_sales_manager(a.organization_id, a.membership_id))
$$;

CREATE OR REPLACE FUNCTION platform_private.b2b_actor(p_organization_id UUID)
RETURNS TABLE(profile_id UUID, membership_id UUID, auth_user_id UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY SELECT w.profile_id, w.membership_id, w.auth_user_id
    FROM platform_private.b2b_worker(p_organization_id) AS w;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'b2b_forbidden' USING ERRCODE = '42501';
  END IF;
END
$$;

-- Показывать ли экран, пункт меню и карточки в воронке. Ничего не пишет и никому не отказывает ошибкой.
CREATE FUNCTION platform.b2b_access_v1(p_organization_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.b2b_worker(p_organization_id))
$$;

-- ---------------------------------------------------------------------------
-- 2. Карточки колонки «Сотрудничество»: без текстов писем и без контактов. «Ждёт ответа» — то же, что в «Партнёрах»
-- (b2b_board_v1), а у «Не писать» не показывается. Расхождение ловит supabase/tests/platform_b2b_funnel.sql.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.b2b_funnel_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  RETURN jsonb_build_object('partners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'kind', p.kind, 'country', p.country, 'stage', p.stage,
        'waiting', NOT p.do_not_contact AND t.in_at IS NOT NULL AND (t.out_at IS NULL OR t.in_at > t.out_at)
          AND (p.answered_through IS NULL OR t.in_at > p.answered_through),
        'lastAt', GREATEST(t.in_at, t.out_at)) ORDER BY p.name, p.id)
    FROM platform_private.b2b_partners AS p
    CROSS JOIN LATERAL (SELECT max(h.at) FILTER (WHERE h.direction = 'in') AS in_at,
        max(h.at) FILTER (WHERE h.direction = 'out') AS out_at
      FROM platform_private.b2b_thread(p_organization_id, p.id) AS h) AS t
    WHERE p.organization_id = p_organization_id), '[]'::JSONB));
END
$$;

-- ---------------------------------------------------------------------------
-- 3. «Это партнёр»: нетронутый лид (этап new) закрывает сама команда — право уже проверил b2b_actor. Делается то же, что
-- в set_lead_closed_v1 (246) и 308: меняется только lifecycle_state и пишется событие lead.lifecycle.change; этап,
-- ответственный и версия остаются, поэтому квитанция этапа не нужна. Ничей лид закрывается без проверки охвата; лид с
-- ответственным — только с правами общей команды. Проданный лид и лид с делом остаются.
-- Ответ: TRUE — закрыт; NULL — оставлен намеренно (продан, есть дело, уже не новый); FALSE — этому человеку нельзя.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.b2b_close_new_lead(p_organization_id UUID, p_lead_id UUID, p_profile_id UUID,
  p_membership_id UUID, p_auth_user_id UUID, p_request_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_lead platform.leads%ROWTYPE;
  v_changed platform.leads%ROWTYPE;
BEGIN
  PERFORM 1 FROM platform.organizations AS o WHERE o.id = p_organization_id FOR KEY SHARE;
  SELECT l.* INTO v_lead FROM platform.leads AS l
    WHERE l.organization_id = p_organization_id AND l.id = p_lead_id FOR UPDATE;
  IF v_lead.id IS NULL OR v_lead.lifecycle_state <> 'open' OR v_lead.stage_key <> 'new'
    OR EXISTS (SELECT 1 FROM platform_private.sales_lead_handoffs(p_organization_id, ARRAY[p_lead_id]))
    OR EXISTS (SELECT 1 FROM platform.student_cases AS c
      WHERE c.organization_id = p_organization_id AND c.canonical_lead_id = p_lead_id) THEN
    RETURN NULL;
  END IF;
  IF v_lead.current_owner_membership_id IS NOT NULL AND NOT (
    platform_private.staff_can_access(p_organization_id, p_membership_id, 'lead.sales.workflow.manage', 'lead', p_lead_id)
    AND platform_private.staff_can_access(p_organization_id, p_membership_id, 'lead.read', 'lead', p_lead_id)) THEN
    RETURN FALSE;
  END IF;
  UPDATE platform.leads AS l SET lifecycle_state = 'disqualified'::platform.lead_lifecycle_state
    WHERE l.organization_id = p_organization_id AND l.id = p_lead_id
    RETURNING l.* INTO v_changed;
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_membership_id, actor_principal,
    action, resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', p_profile_id, p_membership_id, 'auth:' || p_auth_user_id::TEXT,
    'lead.lifecycle.change', 'lead', p_lead_id,
    jsonb_build_object('lifecycle', 'open', 'lifecycle_state', v_lead.lifecycle_state::TEXT,
      'workflow_version', v_lead.workflow_version::TEXT),
    jsonb_build_object('lifecycle', 'closed', 'lifecycle_state', v_changed.lifecycle_state::TEXT, 'reason', 'other',
      'note', 'B2B-партнёр, не клиент', 'stage_key', v_changed.stage_key,
      'workflow_version', v_changed.workflow_version::TEXT),
    'Lead closed', p_request_id);
  RETURN TRUE;
END
$$;

CREATE FUNCTION pg_temp.b2b_funnel_replace(p_signature TEXT, p_old TEXT, p_new TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT;
BEGIN
  body := pg_get_functiondef(p_signature::REGPROCEDURE);
  IF (length(body) - length(replace(body, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'b2b_funnel_anchor_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END
$$;

SELECT pg_temp.b2b_funnel_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$        PERFORM platform.set_lead_closed_v1(p_organization_id, v_lead.id, v_lead.workflow_version, TRUE, 'other',
          'B2B-партнёр, не клиент', platform_private.p3c_request_child_id(p_request_id, 'b2b.lead.close'));
        v_closed := TRUE;
        INSERT INTO platform_private.b2b_closed_leads (organization_id, lead_id, partner_id)
        VALUES (p_organization_id, v_lead.id, partner.id)
        ON CONFLICT (organization_id, lead_id) DO UPDATE SET partner_id = EXCLUDED.partner_id, closed_at = clock_timestamp();$old$,
  $new$        v_closed := platform_private.b2b_close_new_lead(p_organization_id, v_lead.id, actor.profile_id, actor.membership_id,
          actor.auth_user_id, platform_private.p3c_request_child_id(p_request_id, 'b2b.lead.close'));
        IF v_closed THEN
          INSERT INTO platform_private.b2b_closed_leads (organization_id, lead_id, partner_id)
          VALUES (p_organization_id, v_lead.id, partner.id)
          ON CONFLICT (organization_id, lead_id) DO UPDATE SET partner_id = EXCLUDED.partner_id, closed_at = clock_timestamp();
        END IF;$new$);
SELECT pg_temp.b2b_funnel_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$'leadKept', v_lead.id IS NOT NULL AND NOT v_closed);$old$,
  $new$'leadKept', v_lead.id IS NOT NULL AND (v_lead.stage_key <> 'new' OR v_closed IS NULL))
      -- Оставленный намеренно — «в работе»; новый лид, который закрыть нельзя или не вышло, называется отдельно.
      || CASE WHEN v_lead.id IS NOT NULL AND v_lead.stage_key = 'new' AND v_closed IS FALSE
        THEN jsonb_build_object('leadNotClosed', TRUE) ELSE '{}'::JSONB END;$new$);
SELECT pg_temp.b2b_funnel_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$'leadClosed', v_closed,$old$, $new$'leadClosed', COALESCE(v_closed, FALSE),$new$);

-- ---------------------------------------------------------------------------
-- 4. Права и самопроверка.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION platform_private.b2b_worker(UUID), platform.b2b_access_v1(UUID), platform.b2b_funnel_v1(UUID),
  platform_private.b2b_close_new_lead(UUID, UUID, UUID, UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.b2b_access_v1(UUID), platform.b2b_funnel_v1(UUID) TO authenticated;

DO $b2b_funnel_verify$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.pronamespace = 'platform'::regnamespace AS exposed, p.prosecdef, p.proconfig, p.proacl
    FROM pg_catalog.pg_proc p
    WHERE p.oid IN ('platform_private.b2b_worker(uuid)'::regprocedure, 'platform_private.b2b_actor(uuid)'::regprocedure,
      'platform.b2b_access_v1(uuid)'::regprocedure, 'platform.b2b_funnel_v1(uuid)'::regprocedure,
      'platform_private.b2b_close_new_lead(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure)
  LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE')
      OR has_function_privilege('service_role', f.oid, 'EXECUTE')
      OR EXISTS (SELECT 1 FROM aclexplode(f.proacl) a WHERE a.grantee = 0)
      OR has_function_privilege('authenticated', f.oid, 'EXECUTE') <> f.exposed
    THEN
      RAISE EXCEPTION 'b2b_funnel_verify_function: %', f.proname USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$b2b_funnel_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
