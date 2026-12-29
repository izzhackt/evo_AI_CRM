-- 509 «Курс EVO» в карточке студента (владелец 30.12.2026: рядом с оплатой мелко показать сумму в сомах).
-- Курс (427, platform_private.sales_fx_rates) до сих пор читали только те, у кого есть «Отчёт продаж»; кураторам он закрыт.
-- Новое чтение отдаёт только курс и только тому, кто уже видит блок «Оплата» этого дела: доступ решает staff_case_agreement_v1 (189),
-- своих правил здесь нет. Ничего не пишет, прежние функции и права не меняет; пересчёт — только подпись на экране.
-- Forward-only: повтор — a509_already_applied.
BEGIN;

DO $a509_guard$
BEGIN
  IF to_regprocedure('platform.staff_case_agreement_v1(uuid)') IS NULL
    OR to_regprocedure('platform_private.sales_fx_rates_payload(uuid)') IS NULL THEN
    RAISE EXCEPTION 'a509_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.staff_case_evo_rates_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a509_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a509_guard$;

CREATE FUNCTION platform.staff_case_evo_rates_v1(p_student_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  -- Отказ (42501) и неверный аргумент (22023) поднимает само чтение оплаты.
  agreement JSONB := platform.staff_case_agreement_v1(p_student_case_id);
BEGIN
  RETURN platform_private.sales_fx_rates_payload((agreement ->> 'organization_id')::UUID);
END
$$;

REVOKE ALL ON FUNCTION platform.staff_case_evo_rates_v1(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.staff_case_evo_rates_v1(UUID) TO authenticated;

COMMENT ON FUNCTION platform.staff_case_evo_rates_v1(UUID) IS
  'Migration 509: the organization EVO rates [{currency, kgs_per_unit, updated_at}] for whoever may read the payment block of this case (staff_case_agreement_v1 decides). Read only.';

NOTIFY pgrst, 'reload schema';
COMMIT;
