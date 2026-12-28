-- 490 «Смотреть как» (решение владельца 28.12; docs/design/v3/product.md «28.12»). Администратор (CEO, CTO) открывает CRM
-- глазами выбранного сотрудника и видит всё, что видит тот, только без возможности что-то изменить. Это не вход под чужим
-- именем: пароль не нужен, дата входа сотрудника не меняется.
--
-- Как. PostgREST перед КАЖДЫМ запросом зовёт public.evo_pre_request() (pgrst.db_pre_request). Без заголовка x-evo-view-as
-- функция выходит сразу. С заголовком:
--   * настоящий администратор с действующим просмотром (start_view_as_v1, 8 часов): claims подменяются на те, что получил бы
--     сам сотрудник при входе (тот же custom_access_token_hook), и транзакция становится только читающей;
--   * администратор без действующего просмотра (кончился, заменён, сотрудник отключён): только чтение, без подмены, чтобы
--     кнопка со старой вкладки не записала что-то уже от имени администратора;
--   * service_role: только чтение (запись служебным ключом из режима просмотра тоже отклоняется);
--   * все остальные: заголовок ничего не даёт.
-- Откат: ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';
BEGIN;

DO $a490_anchor$
BEGIN
  IF to_regprocedure('platform_private.custom_access_token_hook(jsonb)') IS NULL
    OR to_regprocedure('platform_private.staff_membership_identity(uuid,uuid)') IS NULL
    OR to_regclass('platform.audit_events') IS NULL
  THEN
    RAISE EXCEPTION 'a490_anchor_drift' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.view_as_grants') IS NOT NULL OR to_regprocedure('public.evo_pre_request()') IS NOT NULL THEN
    RAISE EXCEPTION 'a490_already_applied' USING ERRCODE = '55000';
  END IF;
  -- Чужой уже настроенный перехватчик запросов не перезаписываем молча.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_db_role_setting s JOIN pg_catalog.pg_roles r ON r.oid = s.setrole,
      LATERAL unnest(s.setconfig) AS option WHERE r.rolname = 'authenticator' AND option LIKE 'pgrst.db_pre_request=%') THEN
    RAISE EXCEPTION 'a490_pre_request_taken' USING ERRCODE = '55000';
  END IF;
END
$a490_anchor$;

-- Начатые просмотры: они и дают право подменить личность, пока не истекли. По строке на пару, чтобы просмотр в другом
-- браузере не обрывал этот.
CREATE TABLE platform_private.view_as_grants (
  admin_membership_id UUID NOT NULL REFERENCES platform.organization_memberships(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE CASCADE,
  target_membership_id UUID NOT NULL REFERENCES platform.organization_memberships(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (admin_membership_id, target_membership_id),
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
-- Перехватчик выполняется под ролью каждого запроса, поэтому он открыт ролям API и никому больше. Если API умеет
-- переключаться в роль, которой здесь нет, миграция останавливается: иначе все запросы этой роли перестали бы проходить.
REVOKE ALL ON FUNCTION public.evo_pre_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.evo_pre_request() TO anon, authenticated, service_role;
DO $a490_api_roles$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r ON r.oid = m.roleid
    WHERE m.member = 'authenticator'::REGROLE AND NOT r.rolsuper
      AND NOT pg_catalog.has_function_privilege(r.oid, 'public.evo_pre_request()', 'EXECUTE')) THEN
    RAISE EXCEPTION 'a490_api_role_without_pre_request' USING ERRCODE = '55000';
  END IF;
END
$a490_api_roles$;

-- Начать просмотр на 8 часов. След в журнале: кто, чьими глазами, до какого времени.
CREATE FUNCTION platform.start_view_as_v1(p_membership_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_admin RECORD;
  v_target RECORD;
  v_expires TIMESTAMPTZ := clock_timestamp() + INTERVAL '8 hours';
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
  ON CONFLICT (admin_membership_id, target_membership_id) DO UPDATE SET organization_id = EXCLUDED.organization_id,
    started_at = clock_timestamp(), expires_at = EXCLUDED.expires_at;
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, after_state, reason, request_id)
  VALUES (v_admin.organization_id, 'user', v_admin.profile_id, 'auth:' || v_admin.auth_user_id::TEXT, 'staff.viewas.start',
    'organization_membership', p_membership_id, jsonb_build_object('expiresAt', v_expires), 'view as staff member',
    gen_random_uuid());
  RETURN jsonb_build_object('membershipId', p_membership_id, 'displayName', v_target.display_name, 'expiresAt', v_expires);
END
$$;

-- Для меню администратора: кого можно смотреть и подменена ли личность в этом запросе. Не администратору — NULL.
CREATE FUNCTION platform.view_as_state_v1()
RETURNS JSONB LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- Настоящий администратор: во время просмотра его помнит evo.view_as_admin, иначе это сам вызывающий.
  WITH admin AS (
    SELECT i.organization_id, i.membership_id
    FROM platform.profiles p
    JOIN platform.organization_memberships m ON m.profile_id = p.id
    JOIN LATERAL platform_private.staff_membership_identity(m.organization_id, m.id) i ON TRUE
    WHERE p.auth_user_id::TEXT = COALESCE(NULLIF(current_setting('evo.view_as_admin', TRUE), ''), auth.uid()::TEXT)
      AND i.system_role = 'admin'
    LIMIT 1
  )
  SELECT jsonb_build_object(
    'viewing', CASE WHEN NULLIF(current_setting('evo.view_as_admin', TRUE), '') IS NOT NULL
      THEN jsonb_build_object('authUserId', auth.uid(), 'email', auth.jwt() ->> 'email') END,
    'people', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', t.display_name) ORDER BY t.display_name, m.id)
      FROM platform.organization_memberships m
      JOIN LATERAL platform_private.view_as_target(a.organization_id, m.id, a.membership_id) t ON TRUE
      WHERE m.organization_id = a.organization_id), '[]'::JSONB))
  FROM admin a
$$;
REVOKE ALL ON FUNCTION platform.start_view_as_v1(UUID), platform.view_as_state_v1() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION platform.start_view_as_v1(UUID), platform.view_as_state_v1() TO authenticated;

-- Три чтения по пути что-то записывают (напоминания о сроках, строки настроек при первом открытии). В транзакции только для
-- чтения сама запись падает, даже пустая, поэтому там её пропускаем и отдаём то, что есть.
DO $a490_reads$
DECLARE
  -- функция, место (встречается ровно один раз), чем его заменить
  v_edits CONSTANT TEXT[][] := ARRAY[
    ['platform.staff_notifications_page_v2(uuid,timestamptz,uuid)',
     E'\n  INSERT INTO platform.staff_notifications (organization_id, recipient_membership_id, event_key, kind, staff_task_id)\n',
     E'\n  IF current_setting(''transaction_read_only'') <> ''on'' THEN\n  INSERT INTO platform.staff_notifications (organization_id, recipient_membership_id, event_key, kind, staff_task_id)\n'],
    ['platform.staff_notifications_page_v2(uuid,timestamptz,uuid)',
     E'\n  SELECT count(*) INTO unread_count',
     E'\n  END IF;\n  SELECT count(*) INTO unread_count'],
    ['platform.telephony_manage_overview_v1(uuid)',
     E'\n  INSERT INTO platform_private.telephony_settings (organization_id) VALUES (p_organization_id)\n  ON CONFLICT (organization_id) DO NOTHING;\n',
     E'\n  IF current_setting(''transaction_read_only'') <> ''on'' THEN\n  INSERT INTO platform_private.telephony_settings (organization_id) VALUES (p_organization_id)\n  ON CONFLICT (organization_id) DO NOTHING;\n  END IF;\n'],
    -- Общая проверка права берёт блокировку строк на случай записи; чтению под просмотром запись не грозит.
    ['platform_private.require_domain_actor(uuid,text)',
     E'\n PERFORM 1 FROM platform.organizations WHERE id=p_organization_id FOR UPDATE;\n',
     E'\n IF current_setting(''transaction_read_only'') <> ''on'' THEN\n PERFORM 1 FROM platform.organizations WHERE id=p_organization_id FOR UPDATE;\n'],
    ['platform_private.require_domain_actor(uuid,text)',
     E'\n RETURN QUERY SELECT * FROM platform_private.require_domain_actor_read(',
     E'\n END IF;\n RETURN QUERY SELECT * FROM platform_private.require_domain_actor_read('],
    ['platform_private.ai_agents_ensure_rows(uuid)',
     E'\n  IF p_organization_id IS NULL THEN\n    RETURN;\n  END IF;\n',
     E'\n  IF p_organization_id IS NULL OR current_setting(''transaction_read_only'') = ''on'' THEN\n    RETURN;\n  END IF;\n']
  ];
  v_def TEXT;
  i INTEGER;
BEGIN
  FOR i IN 1 .. array_length(v_edits, 1) LOOP
    IF i = 1 OR v_edits[i][1] <> v_edits[i - 1][1] THEN
      v_def := pg_catalog.pg_get_functiondef(v_edits[i][1]::REGPROCEDURE);
    END IF;
    IF (length(v_def) - length(replace(v_def, v_edits[i][2], ''))) / length(v_edits[i][2]) <> 1 THEN
      RAISE EXCEPTION 'a490_anchor_drift' USING ERRCODE = '55000', DETAIL = v_edits[i][1];
    END IF;
    v_def := replace(v_def, v_edits[i][2], v_edits[i][3]);
    IF i = array_length(v_edits, 1) OR v_edits[i][1] <> v_edits[i + 1][1] THEN
      EXECUTE v_def;
    END IF;
  END LOOP;
END
$a490_reads$;

-- Эти строки настроек заводит первое открытие страницы, а под просмотром записать нельзя: заводим их сразу.
INSERT INTO platform_private.ai_settings (organization_id) SELECT id FROM platform.organizations
ON CONFLICT (organization_id) DO NOTHING;
INSERT INTO platform_private.ai_autosend_settings (organization_id) SELECT id FROM platform.organizations
ON CONFLICT (organization_id) DO NOTHING;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.evo_pre_request';
NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
COMMIT;
