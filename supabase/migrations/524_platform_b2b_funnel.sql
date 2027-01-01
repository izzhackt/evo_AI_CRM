-- B2B-партнёры в «Воронке продаж» (владелец 01.01.2027): «эти b2b база должна быть в воронке ОП под сотрудничество».
-- Лиды и клиенты не создаются: карточки колонки «Сотрудничество» читаются из b2b_partners, поэтому отчёты, конверсия,
-- «Сегодня», закрытые лиды и рассылка партнёров не видят.
--
-- Кто работает с партнёрами (владелец: «Файзидин и админы»): админ или руководитель продаж — роль с постоянным кодом
-- workflow_key = 'sales_manager' (208), а не имя и не подпись. Им открыты чтение и команды «Партнёров». Агент
-- «Партнёры (B2B)» (поручения, настройки, запуски) остаётся только у админа: это решает ai_agent_role_keys (515).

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
-- 3. Права и самопроверка.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION platform_private.b2b_worker(UUID), platform.b2b_access_v1(UUID), platform.b2b_funnel_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.b2b_access_v1(UUID), platform.b2b_funnel_v1(UUID) TO authenticated;

DO $b2b_funnel_verify$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.pronamespace = 'platform'::regnamespace AS exposed, p.prosecdef, p.proconfig, p.proacl
    FROM pg_catalog.pg_proc p
    WHERE p.oid IN ('platform_private.b2b_worker(uuid)'::regprocedure, 'platform_private.b2b_actor(uuid)'::regprocedure,
      'platform.b2b_access_v1(uuid)'::regprocedure, 'platform.b2b_funnel_v1(uuid)'::regprocedure)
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
