-- 486 «Смотреть как» (решение владельца 28.12; docs/design/v3/product.md «28.12»). Администратор (CEO, CTO) открывает CRM
-- глазами выбранного сотрудника и видит всё, что видит тот, только без возможности что-то изменить. Это не вход под чужим
-- именем: пароль не нужен, дата входа сотрудника не меняется.
--
-- Как. PostgREST перед КАЖДЫМ запросом зовёт public.evo_pre_request() (pgrst.db_pre_request). Без заголовка x-evo-view-as
-- функция выходит сразу. С заголовком:
--   * настоящий администратор с действующим просмотром (start_view_as_v1, 1 час): claims подменяются на те, что получил бы
--     сам сотрудник при входе (тот же custom_access_token_hook), и транзакция становится только читающей;
--   * администратор без действующего просмотра (кончился, заменён, сотрудник отключён): только чтение, без подмены, чтобы
--     кнопка со старой вкладки не записала что-то уже от имени администратора;
--   * service_role: только чтение (запись служебным ключом из режима просмотра тоже отклоняется);
--   * все остальные: заголовок ничего не даёт.
-- Откат: ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';
BEGIN;

DO $a486_anchor$
BEGIN
  IF to_regprocedure('platform_private.custom_access_token_hook(jsonb)') IS NULL
    OR to_regprocedure('platform_private.staff_membership_identity(uuid,uuid)') IS NULL
    OR to_regclass('platform.audit_events') IS NULL
  THEN
    RAISE EXCEPTION 'a486_anchor_drift' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.view_as_grants') IS NOT NULL OR to_regprocedure('public.evo_pre_request()') IS NOT NULL THEN
    RAISE EXCEPTION 'a486_already_applied' USING ERRCODE = '55000';
  END IF;
  -- Чужой уже настроенный перехватчик запросов не перезаписываем молча.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_db_role_setting s JOIN pg_catalog.pg_roles r ON r.oid = s.setrole,
      LATERAL unnest(s.setconfig) AS option WHERE r.rolname = 'authenticator' AND option LIKE 'pgrst.db_pre_request=%') THEN
    RAISE EXCEPTION 'a486_pre_request_taken' USING ERRCODE = '55000';
  END IF;
END
$a486_anchor$;

-- Один действующий просмотр на администратора; он и даёт право подменить личность, пока не истёк.
CREATE TABLE platform_private.view_as_grants (
  admin_membership_id UUID PRIMARY KEY REFERENCES platform.organization_memberships(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE CASCADE,
  target_membership_id UUID NOT NULL REFERENCES platform.organization_memberships(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  CHECK (admin_membership_id <> target_membership_id)
);
ALTER TABLE platform_private.view_as_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.view_as_grants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.view_as_grants FROM PUBLIC, anon, authenticated, service_role;

-- Настоящий администратор по claims вызывающего, или пусто.
CREATE FUNCTION platform_private.view_as_admin(p_claims JSONB)
RETURNS TABLE(auth_user_id UUID, profile_id UUID, membership_id UUID, organization_id UUID)
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.auth_user_id, i.profile_id, i.membership_id, i.organization_id
  FROM platform.organization_memberships m
  JOIN platform_private.staff_membership_identity(m.organization_id, m.id) i ON TRUE
  WHERE p_claims ->> 'role' = 'authenticated' AND i.system_role = 'admin'
    AND i.auth_user_id::TEXT = p_claims ->> 'sub'
    AND i.membership_id::TEXT = p_claims ->> 'platform_membership_id'
    AND i.organization_id::TEXT = p_claims ->> 'platform_organization_id'
$$;

-- Кого можно смотреть: действующий сотрудник той же организации со своим входом, не сам администратор.
CREATE FUNCTION platform_private.view_as_target(p_organization_id UUID, p_membership_id UUID, p_admin_membership_id UUID)
RETURNS TABLE(auth_user_id UUID, display_name TEXT, email TEXT)
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.auth_user_id, i.display_name, u.email::TEXT
  FROM platform_private.staff_membership_identity(p_organization_id, p_membership_id) i
  JOIN auth.users u ON u.id = i.auth_user_id
  WHERE i.membership_id <> p_admin_membership_id AND u.email IS NOT NULL
$$;
REVOKE ALL ON FUNCTION platform_private.view_as_admin(JSONB), platform_private.view_as_target(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.evo_pre_request()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_wanted TEXT := NULLIF(current_setting('request.headers', TRUE), '')::JSONB ->> 'x-evo-view-as';
  v_claims JSONB;
  v_admin RECORD;
  v_target RECORD;
BEGIN
  -- Обычный запрос выходит здесь: ни одной таблицы не читается.
  IF v_wanted IS NULL OR NULLIF(current_setting('evo.view_as_admin', TRUE), '') IS NOT NULL THEN
    RETURN;
  END IF;
  v_claims := NULLIF(current_setting('request.jwt.claims', TRUE), '')::JSONB;
  IF v_claims ->> 'role' = 'service_role' THEN
    PERFORM set_config('transaction_read_only', 'on', TRUE);
    RETURN;
  END IF;
  SELECT * INTO v_admin FROM platform_private.view_as_admin(v_claims);
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT t.* INTO v_target
  FROM platform_private.view_as_grants g
  JOIN LATERAL platform_private.view_as_target(g.organization_id, g.target_membership_id, g.admin_membership_id) t ON TRUE
  WHERE g.admin_membership_id = v_admin.membership_id AND g.organization_id = v_admin.organization_id
    AND g.target_membership_id::TEXT = v_wanted AND g.expires_at > clock_timestamp();
  IF FOUND THEN
    -- Те же claims, что сотрудник получил бы при входе.
    v_claims := platform_private.custom_access_token_hook(jsonb_build_object('user_id', v_target.auth_user_id,
      'claims', jsonb_build_object('sub', v_target.auth_user_id, 'role', 'authenticated', 'aud', 'authenticated',
        'email', v_target.email))) -> 'claims';
    PERFORM set_config('request.jwt.claims', v_claims::TEXT, TRUE);
    PERFORM set_config('request.jwt.claim.sub', v_target.auth_user_id::TEXT, TRUE);
    PERFORM set_config('evo.view_as_admin', v_admin.auth_user_id::TEXT, TRUE);
  END IF;
  PERFORM set_config('transaction_read_only', 'on', TRUE);
END
$$;
-- Перехватчик выполняется под ролью каждого запроса: закрыть его значило бы закрыть весь API.
GRANT EXECUTE ON FUNCTION public.evo_pre_request() TO PUBLIC;

-- Начать просмотр (или сменить сотрудника) на час. След в журнале: кто, чьими глазами, до какого времени.
CREATE FUNCTION platform.start_view_as_v1(p_membership_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_admin RECORD;
  v_target RECORD;
  v_expires TIMESTAMPTZ := clock_timestamp() + INTERVAL '1 hour';
BEGIN
  SELECT * INTO v_admin FROM platform_private.view_as_admin(auth.jwt());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'view_as_denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_target FROM platform_private.view_as_target(v_admin.organization_id, p_membership_id, v_admin.membership_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'view_as_target_unavailable' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform_private.view_as_grants(admin_membership_id, organization_id, target_membership_id, expires_at)
  VALUES (v_admin.membership_id, v_admin.organization_id, p_membership_id, v_expires)
  ON CONFLICT (admin_membership_id) DO UPDATE SET organization_id = EXCLUDED.organization_id,
    target_membership_id = EXCLUDED.target_membership_id, started_at = clock_timestamp(), expires_at = EXCLUDED.expires_at;
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, after_state, reason, request_id)
  VALUES (v_admin.organization_id, 'user', v_admin.profile_id, 'auth:' || v_admin.auth_user_id::TEXT, 'staff.viewas.start',
    'organization_membership', p_membership_id, jsonb_build_object('expiresAt', v_expires), 'view as staff member',
    gen_random_uuid());
  RETURN jsonb_build_object('membershipId', p_membership_id, 'displayName', v_target.display_name, 'expiresAt', v_expires);
END
$$;

-- Что приложению знать в режиме просмотра: кто смотрит и чьими глазами. NULL — подмены в этом запросе нет.
CREATE FUNCTION platform.view_as_context_v1()
RETURNS JSONB LANGUAGE SQL STABLE SET search_path = '' AS $$
  SELECT CASE WHEN NULLIF(current_setting('evo.view_as_admin', TRUE), '') IS NULL THEN NULL
    ELSE jsonb_build_object('adminAuthUserId', current_setting('evo.view_as_admin', TRUE),
      'authUserId', auth.uid(), 'email', auth.jwt() ->> 'email') END
$$;
REVOKE ALL ON FUNCTION platform.start_view_as_v1(UUID), platform.view_as_context_v1() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION platform.start_view_as_v1(UUID), platform.view_as_context_v1() TO authenticated;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.evo_pre_request';
NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
COMMIT;
