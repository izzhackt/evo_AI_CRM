-- «Страна» при оформлении продажи решает, в какую воронку поступления попадает дело (владелец 29.12.2026:
-- «договорго страну field добавить чтобы лид кетеери чечилсин, в ОП когда заключают договор»).
--
-- Было: «Оформить продажу» → «Добавить продажу» открывала дело без страны и направления (handoff_lead_to_admissions, 088;
-- в ветке дела из Портала оставалась прежняя страна), поэтому новое дело не стояло ни на одной доске страны «Воронки
-- поступления», только во «Всех странах».
--
-- platform.create_sales_report_handoff_v3(…, p_country): та же продажа, что у v2 (права, проверки и замки — там), и страна
-- обязательна: один из кодов platform_private.study_country_codes(). В той же транзакции:
--  * дело получает target_country и admissions_direction этой страны (как «Добавить студента», 281), версия сопровождения
--    растёт; в журнале — case.route.change с прежним и новым значением (как 458);
--  * строка отчёта продаж получает fields.country — название страны из platform.study_countries (второго словаря нет);
--  * повтор того же request_id с той же страной ничего не меняет, с другой — sales_register_request_id_conflict.
-- Лид, шаги воронок, права и прежние функции v1/v2 не меняются: прежняя версия приложения продолжает сохранять продажи,
-- пока новая не выкачена. Forward-only. Повторный запуск: sale_country_already_applied (55000).
BEGIN;

DO $sale_country_guard$
BEGIN
  IF to_regprocedure('platform.create_sales_report_handoff_v3(uuid,uuid,uuid,uuid,date,jsonb,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'sale_country_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.create_sales_report_handoff_v2(uuid,uuid,uuid,uuid,date,jsonb)') IS NULL
    OR to_regprocedure('platform_private.sales_register_actor(uuid)') IS NULL
    OR to_regprocedure('platform_private.study_country_codes()') IS NULL
    OR to_regprocedure('platform_private.student_application_direction(text)') IS NULL
    OR to_regclass('platform.study_countries') IS NULL
    OR to_regclass('platform_private.sales_register_requests') IS NULL THEN
    RAISE EXCEPTION 'sale_country_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$sale_country_guard$;

CREATE FUNCTION platform.create_sales_report_handoff_v3(p_organization_id UUID, p_request_id UUID, p_lead_id UUID,
  p_curator_membership_id UUID, p_report_month DATE, p_details JSONB, p_country TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  receipt JSONB;
  marker UUID;
  seen TEXT;
  direction TEXT;
  before_case platform.student_cases%ROWTYPE;
BEGIN
  -- Чужому отказ по праву, а не по значению; сами проверки продажи — в v1 внутри v2.
  SELECT * INTO actor FROM platform_private.sales_register_actor(p_organization_id);
  IF p_country IS NULL OR p_country <> ALL (platform_private.study_country_codes()) THEN
    RAISE EXCEPTION 'sales_register_country_required' USING ERRCODE = '22023';
  END IF;
  receipt := platform.create_sales_report_handoff_v2(p_organization_id, p_request_id, p_lead_id, p_curator_membership_id,
    p_report_month, p_details);

  -- v1 уже сериализовал запрос, поэтому отметка страны читается и пишется без гонки.
  marker := md5(p_request_id::TEXT || ':sales-register-country')::UUID;
  SELECT r.fingerprint INTO seen FROM platform_private.sales_register_requests r
    WHERE r.organization_id = p_organization_id AND r.request_id = marker;
  IF FOUND THEN
    IF seen <> p_country THEN RAISE EXCEPTION 'sales_register_request_id_conflict' USING ERRCODE = '22023'; END IF;
    RETURN receipt;
  END IF;

  direction := platform_private.student_application_direction(p_country);
  SELECT * INTO before_case FROM platform.student_cases c
    WHERE c.organization_id = p_organization_id AND c.id = (receipt ->> 'student_case_id')::UUID FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE = '42501'; END IF;
  IF before_case.target_country IS DISTINCT FROM p_country OR before_case.admissions_direction IS DISTINCT FROM direction THEN
    UPDATE platform.student_cases c SET target_country = p_country, admissions_direction = direction,
      admissions_version = c.admissions_version + 1
    WHERE c.organization_id = p_organization_id AND c.id = before_case.id;
    INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
      action, resource_type, resource_id, before_state, after_state, reason, request_id)
    VALUES (p_organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, actor.membership_id,
      'case.route.change', 'student_case', before_case.id,
      jsonb_build_object('target_country', before_case.target_country, 'admissions_direction', before_case.admissions_direction),
      jsonb_build_object('target_country', p_country, 'admissions_direction', direction),
      'Destination country chosen when the sale was recorded', public.uuid_generate_v5(p_request_id, 'sales-report:country'));
  END IF;

  -- Строка отчёта создана в этой же транзакции: версия строки и квитанция не меняются.
  UPDATE platform_private.sales_register r SET
    fields = r.fields || jsonb_build_object('country',
      (SELECT s.name_ru FROM platform.study_countries s WHERE s.country_code = p_country)),
    updated_at = now()
  WHERE r.organization_id = p_organization_id AND r.id = (receipt ->> 'record_id')::UUID;

  INSERT INTO platform_private.sales_register_requests VALUES (p_organization_id, marker, actor.membership_id, p_country,
    jsonb_build_object('record_id', receipt ->> 'record_id', 'request_id', p_request_id), 'Sale destination country');
  RETURN receipt;
END
$$;
COMMENT ON FUNCTION platform.create_sales_report_handoff_v3(UUID, UUID, UUID, UUID, DATE, JSONB, TEXT) IS
  '«Добавить продажу» with a required destination country (a study_country_codes value). Same checks and receipt as v2, plus the case country and direction and the report row country. A replay with another country is refused.';

REVOKE ALL ON FUNCTION platform.create_sales_report_handoff_v3(UUID, UUID, UUID, UUID, DATE, JSONB, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.create_sales_report_handoff_v3(UUID, UUID, UUID, UUID, DATE, JSONB, TEXT)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
