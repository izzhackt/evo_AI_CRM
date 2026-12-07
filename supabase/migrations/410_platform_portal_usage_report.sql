-- 410 «Порталы и приложение» — вкладка страницы «Отчёты» (решение владельца 08.12.2026: «в отчёты добавить отчёты про Порталы/Приложения»).
-- Что добавляется: одна функция чтения platform.portal_usage_report_v1(организация) -> JSONB. Она ничего не пишет и ничего не меняет,
-- возвращает только числа (ни имён, ни почт, ни логинов).
-- Откуда цифры:
--  * порталы — дела организации. «Портал открыт» — как на доске поступления (397): дело активно, портал включён (portal_activated_at),
--    к делу привязан живой студент (platform_private.student_case_bound_auth_user). «Закрыт» — дело закрыто. «Не открыт» — остальные
--    дела (ждут передачи куратору, портал ещё не включён). Три числа в сумме дают все дела.
--  * входы — auth.users.last_sign_in_at привязанного студента (388): «ни разу не входил», «входил за 7 дней», «за 30 дней» считаются
--    только по открытым порталам. Продление сессии дату не меняет, поэтому это «входил заново», а не «был на сайте».
--  * регистрации — platform_private.student_applications (177): сколько ждёт решения сейчас и сколько прислано за 30 дней.
--  * «Где студент принял условия» — platform_private.student_privacy_consents.source (356: portal_web, ios, android), разные студенты
--    (новая версия политики даёт вторую строку того же студента, она не считается дважды). Это одно действие
--    при первом входе, а не вход: сайт и приложение по входам база НЕ различает (Auth не хранит, откуда вошли), поэтому «входы с сайта
--    и из приложения» не считаются.
-- Кто читает: только системный Admin этой организации. Остальные — 42501 (`portal_usage_report_forbidden`). Просмотр роли — это
-- режим интерфейса, на базе его нет: сессия настоящая.
-- Таблицы клиентским ролям не открываются: читает только определитель функции. EXECUTE — только authenticated.
-- Forward-only, ничего не удаляет и не переименовывает.
BEGIN;

DO $a410_guard$
BEGIN
  IF to_regclass('platform.student_cases') IS NULL OR to_regclass('platform_private.student_applications') IS NULL
    OR to_regclass('platform_private.student_privacy_consents') IS NULL
    OR to_regprocedure('platform_private.student_case_bound_auth_user(uuid,uuid)') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL THEN
    RAISE EXCEPTION 'a410_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.portal_usage_report_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a410_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a410_guard$;

CREATE FUNCTION platform.portal_usage_report_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
  v_cases JSONB;
  v_regs JSONB;
  v_consents JSONB;
BEGIN
  SELECT a.organization_id INTO v_actor
  FROM platform.current_actor_authority() a
  WHERE p_organization_id IS NOT NULL AND a.organization_id = p_organization_id
    AND a.membership_id IS NOT NULL AND a.platform_role = 'admin'::platform.business_role
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'portal_usage_report_forbidden' USING ERRCODE = '42501';
  END IF;

  WITH base AS (
    SELECT c.id, c.state, c.portal_activated_at,
      platform_private.student_case_bound_auth_user(c.organization_id, c.id) AS auth_user_id
    FROM platform.student_cases c
    WHERE c.organization_id = p_organization_id
  ), facts AS (
    SELECT b.*, (SELECT u.last_sign_in_at FROM auth.users u WHERE u.id = b.auth_user_id) AS last_sign_in_at,
      (b.state = 'active' AND b.portal_activated_at IS NOT NULL AND b.auth_user_id IS NOT NULL) AS is_open
    FROM base b
  )
  SELECT jsonb_build_object(
    'total', count(*),
    'open', count(*) FILTER (WHERE is_open),
    'closed', count(*) FILTER (WHERE state = 'closed'),
    'none', count(*) FILTER (WHERE NOT is_open AND state <> 'closed'),
    'never_signed_in', count(*) FILTER (WHERE is_open AND last_sign_in_at IS NULL),
    'signed_in_7d', count(*) FILTER (WHERE is_open AND last_sign_in_at >= statement_timestamp() - INTERVAL '7 days'),
    'signed_in_30d', count(*) FILTER (WHERE is_open AND last_sign_in_at >= statement_timestamp() - INTERVAL '30 days'))
  INTO v_cases FROM facts;

  SELECT jsonb_build_object(
    'pending', count(*) FILTER (WHERE status = 'pending'),
    'submitted_30d', count(*) FILTER (WHERE submitted_at >= statement_timestamp() - INTERVAL '30 days'))
  INTO v_regs FROM platform_private.student_applications WHERE organization_id = p_organization_id;

  SELECT jsonb_build_object(
    'web', count(DISTINCT auth_user_id) FILTER (WHERE source = 'portal_web'),
    'ios', count(DISTINCT auth_user_id) FILTER (WHERE source = 'ios'),
    'android', count(DISTINCT auth_user_id) FILTER (WHERE source = 'android'))
  INTO v_consents FROM platform_private.student_privacy_consents WHERE organization_id = p_organization_id;

  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id,
    'cases', v_cases, 'registrations', v_regs, 'terms_accepted_in', v_consents);
END
$$;
REVOKE ALL ON FUNCTION platform.portal_usage_report_v1(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.portal_usage_report_v1(UUID) TO authenticated;
COMMENT ON FUNCTION platform.portal_usage_report_v1(UUID) IS
  'Migration 410: counts only. Student portals (open / not open / closed), sign-ins of open portals (never, 7 days, 30 days), self-registrations (waiting, last 30 days) and where students accepted the terms (web, iOS, Android). Sign-ins are not split by web/app: the data does not say. System Admin of the organization only; others 42501.';

NOTIFY pgrst, 'reload schema';

COMMIT;
