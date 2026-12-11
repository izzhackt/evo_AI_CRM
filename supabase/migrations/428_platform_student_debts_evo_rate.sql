-- 428 «Долги студентов» по курсу EVO (владелец 11.12.2026: «да, и в «Долгах студентов» тоже»).
-- Что меняется: тело platform.student_debts_v1 (миграция 332). Подпись, права, форма ответа (schema_version 1, те же ключи) прежние.
-- Было: оплачено = платежи минус возвраты В ВАЛЮТЕ ВЗНОСА; оплата в другой валюте (обычно сомы по договору в долларах) в долг не
-- вычиталась, строка говорила «есть оплаты в другой валюте».
-- Стало: каждая оплата относится к своему взносу (payment_obligation_id) и считается в валюте взноса. Оплата в другой валюте
-- пересчитывается по «Курсу EVO» отчёта продаж (миграция 427, platform_private.sales_fx_rates: KGS за 1 USD / EUR; KGS = 1):
-- сумма × курс валюты оплаты / курс валюты взноса, с округлением до минимальной единицы (round, как Math.round в
-- src/lib/sales-evo-rate.ts → salesConvertMinor; одно правило проверяют оба набора тестов). Нет курса одной из валют — оплата в долг не
-- вычитается, и has_other_currency_payments = true (строка говорит, что есть оплата без курса).
-- Остальные правила 332 те же: только взносы EVO (evo_service_fee, не архивные), только долг > 0, строка — дело в одной валюте,
-- итоги по каждой валюте отдельно, не больше 500 строк, читают Admin и finance.read.full на всю организацию.
-- Forward-only: заменяет тело одной функции чтения, ничего не пишет, не удаляет и не переименовывает.
BEGIN;

DO $a428_guard$
BEGIN
  IF to_regprocedure('platform.student_debts_v1(uuid)') IS NULL OR to_regclass('platform_private.sales_fx_rates') IS NULL THEN
    RAISE EXCEPTION 'a428_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF position('sales_fx_rates' IN pg_get_functiondef('platform.student_debts_v1(uuid)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'a428_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a428_guard$;

CREATE OR REPLACE FUNCTION platform.student_debts_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
  v_rows JSONB;
  v_totals JSONB;
  v_count BIGINT;
BEGIN
  SELECT a.organization_id, a.membership_id, a.platform_role INTO v_actor
  FROM platform.current_actor_authority() a
  WHERE p_organization_id IS NOT NULL AND a.organization_id = p_organization_id
    AND a.membership_id IS NOT NULL AND a.platform_role IS DISTINCT FROM 'student'
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'student_debts_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_actor.platform_role IS DISTINCT FROM 'admin'::platform.business_role
    AND NOT platform_private.report_link_finance_org_access(v_actor.organization_id, v_actor.membership_id)
  THEN
    RAISE EXCEPTION 'student_debts_forbidden' USING ERRCODE = '42501';
  END IF;

  WITH rates AS (
    -- KGS за 1 единицу валюты: сом — 1, USD и EUR — «Курс EVO» организации; других курсов нет.
    SELECT 'KGS'::TEXT AS currency, 1::NUMERIC AS kgs_per_unit
    UNION ALL
    SELECT r.currency, r.kgs_per_unit FROM platform_private.sales_fx_rates r WHERE r.organization_id = p_organization_id
  ), events AS (
    -- Оплата и возврат — в валюте своего взноса; в другой валюте — по курсу EVO, без курса — NULL (не вычитается).
    SELECT e.student_case_id, o.currency,
      CASE e.event_type WHEN 'payment' THEN 1 WHEN 'refund' THEN -1 ELSE 0 END AS sign,
      CASE WHEN e.currency = o.currency THEN e.amount_minor::NUMERIC
        ELSE round(e.amount_minor * rf.kgs_per_unit / NULLIF(rt.kgs_per_unit, 0)) END AS amount
    FROM platform.payment_events e
    JOIN platform.payment_obligations o ON o.organization_id = e.organization_id AND o.id = e.payment_obligation_id
    LEFT JOIN rates rf ON rf.currency = e.currency
    LEFT JOIN rates rt ON rt.currency = o.currency
    WHERE e.organization_id = p_organization_id AND o.category = 'evo_service_fee' AND o.archived_at IS NULL
  ), paid AS (
    SELECT ev.student_case_id, ev.currency,
      coalesce(sum(ev.sign * ev.amount) FILTER (WHERE ev.amount IS NOT NULL), 0)::BIGINT AS paid_minor,
      bool_or(ev.amount IS NULL AND ev.sign <> 0) AS unconverted
    FROM events ev GROUP BY ev.student_case_id, ev.currency
  ), debts AS (
    SELECT c.student_case_id AS case_id, c.currency, c.cost_minor,
      coalesce(p.paid_minor, 0) AS paid_minor, c.cost_minor - coalesce(p.paid_minor, 0) AS debt_minor,
      coalesce(p.unconverted, FALSE) AS has_other_currency_payments
    FROM (
      SELECT o.student_case_id, o.currency, sum(o.amount_minor)::BIGINT AS cost_minor
      FROM platform.payment_obligations o
      WHERE o.organization_id = p_organization_id AND o.category = 'evo_service_fee' AND o.archived_at IS NULL
      GROUP BY o.student_case_id, o.currency
    ) c
    LEFT JOIN paid p ON p.student_case_id = c.student_case_id AND p.currency = c.currency
    WHERE c.cost_minor - coalesce(p.paid_minor, 0) > 0
  ), top_rows AS (
    SELECT * FROM debts ORDER BY debt_minor DESC, case_id LIMIT 500
  )
  SELECT
    (SELECT count(*) FROM debts),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'cost_minor', t.cost, 'paid_minor', t.paid,
        'debt_minor', t.debt, 'case_count', t.cnt) ORDER BY t.currency), '[]'::JSONB)
      FROM (SELECT currency, sum(cost_minor)::BIGINT cost, sum(paid_minor)::BIGINT paid, sum(debt_minor)::BIGINT debt, count(*) cnt
            FROM debts GROUP BY currency) t),
    (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'case_id', r.case_id, 'student_name', sc.student_display_name, 'country', sc.target_country,
        'direction', sc.program_direction, 'curator', cp.display_name, 'currency', r.currency,
        'cost_minor', r.cost_minor, 'paid_minor', r.paid_minor, 'debt_minor', r.debt_minor,
        'has_other_currency_payments', r.has_other_currency_payments)
        ORDER BY r.debt_minor DESC, sc.student_display_name, r.case_id), '[]'::JSONB)
      FROM top_rows r
      JOIN platform.student_cases sc ON sc.organization_id = p_organization_id AND sc.id = r.case_id
      LEFT JOIN platform.organization_memberships cm ON cm.organization_id = p_organization_id AND cm.id = sc.current_curator_membership_id
      LEFT JOIN platform.profiles cp ON cp.id = cm.profile_id)
  INTO v_count, v_totals, v_rows;

  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id,
    'rows', v_rows, 'totals', v_totals, 'case_row_count', v_count, 'truncated', v_count > 500);
END
$$;
REVOKE ALL ON FUNCTION platform.student_debts_v1(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.student_debts_v1(UUID) TO authenticated;
COMMENT ON FUNCTION platform.student_debts_v1(UUID) IS
  'Migrations 332 + 428: students with a debt (contract cost from evo_service_fee payment_obligations minus payments minus refunds on those fees, each payment in its fee''s currency, a payment in another currency converted by the organization''s EVO rate (platform_private.sales_fx_rates, KGS per unit), without a rate not subtracted and flagged; debt > 0, largest first, at most 500 rows, totals per currency, currencies never added). Read only. Admin or finance.read.full over the WHOLE organization; others 42501.';

COMMIT;
