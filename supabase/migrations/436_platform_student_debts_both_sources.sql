-- 436 «Долги студентов» из двух источников: дела и «Отчёта продаж» (владелец 11.12.2026: «брать оплаты из отчёта продаж и из дела,
-- оба же, и тогда правильнее будет»).
-- Новая функция чтения platform.student_debts_v2; student_debts_v1 (332 + 430) остаётся как есть, чтобы уже открытые страницы не
-- ломались, пока выходит новый код. Ничего не пишет, не удаляет и не переименовывает.
--
-- Почему не «сложить»: одна и та же оплата записана в двух местах. Продажа, переданная в дело (307), копирует свою оплату в дело,
-- а оплату в другой валюте кладёт отдельным «полностью оплаченным» взносом этой валюты; поэтому сумма двух источников вычла бы
-- одну оплату дважды, а прежнее чтение (по валюте взноса) не вычитало сомы из долларового долга вовсе.
--
-- Правило: один студент — одна строка в валюте договора.
--  * Дело. Валюта договора — валюта условий продажи его лида (lead_sale_conditions), если у дела есть взнос EVO в ней; тогда
--    взносы в другой валюте — это полученные оплаты: их платежи пересчитываются в валюту договора по «Курсу EVO» (427, KGS за
--    единицу, KGS = 1; round как salesConvertMinor), а их сумма в стоимость не входит. Без условий продажи — как в 430: строка на
--    валюту взноса. Стоимость — сумма взносов в валюте договора; оплачено — платежи минус возвраты.
--  * Продажа (не архив и не отказ, 307) находит своё дело: по лиду (linked_lead_id, иначе lead_id = canonical_lead_id дела),
--    иначе по телефону (последние 9 цифр телефона студента или родителя в анкете ровно одного дела), иначе по полному имени
--    ровно одного дела. Оплата продажи в валюте договора — сумма менеджера «Оплачено в валюте договора» (253), иначе по курсу EVO.
--  * Продажа и дело одного студента: оплачено = большее из двух (это две записи одних и тех же денег; в деле бывают и поздние
--    платежи). У дела без взносов стоимость берётся из продажи.
--  * Продажа без дела — своя строка (kind = 'sale'), если известны стоимость и оплата (как в «Отчёте продаж»).
--  * Оплата в другой валюте без курса в долг не вычитается, строка помечена (has_unconverted_payments).
-- Только долг > 0, по убыванию, не больше 500 строк, итоги по каждой валюте отдельно (валюты не складываются).
-- Читают Admin и finance.read.full на всю организацию, как v1; остальные — 42501.
BEGIN;

DO $a436_guard$
BEGIN
  IF to_regprocedure('platform.student_debts_v1(uuid)') IS NULL OR to_regclass('platform_private.sales_fx_rates') IS NULL
    OR to_regclass('platform_private.sales_register') IS NULL OR to_regclass('platform_private.lead_sale_conditions') IS NULL
    OR to_regprocedure('platform_private.report_link_finance_org_access(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a436_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.student_debts_v2(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a436_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a436_guard$;

CREATE FUNCTION platform.student_debts_v2(p_organization_id UUID)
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
    SELECT 'KGS'::TEXT AS currency, 1::NUMERIC AS kgs_per_unit
    UNION ALL
    SELECT r.currency, r.kgs_per_unit FROM platform_private.sales_fx_rates r WHERE r.organization_id = p_organization_id
  ), fee AS (
    SELECT o.id, o.student_case_id, o.currency, o.amount_minor FROM platform.payment_obligations o
    WHERE o.organization_id = p_organization_id AND o.category = 'evo_service_fee' AND o.archived_at IS NULL
  ), case_contract AS (
    SELECT DISTINCT sc.id AS case_id, lsc.fields->>'service_cost_currency' AS currency
    FROM platform.student_cases sc
    JOIN platform_private.lead_sale_conditions lsc ON lsc.organization_id = sc.organization_id AND lsc.lead_id = sc.canonical_lead_id
    WHERE sc.organization_id = p_organization_id
      AND EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = sc.id AND f.currency = lsc.fields->>'service_cost_currency')
  ), fee_row AS (
    SELECT f.id, f.student_case_id, f.currency, f.amount_minor, coalesce(cc.currency, f.currency) AS row_currency
    FROM fee f LEFT JOIN case_contract cc ON cc.case_id = f.student_case_id
  ), case_cost AS (
    SELECT fr.student_case_id AS case_id, fr.row_currency AS currency,
      sum(fr.amount_minor) FILTER (WHERE fr.currency = fr.row_currency)::BIGINT AS cost_minor
    FROM fee_row fr GROUP BY 1, 2
  ), case_events AS (
    SELECT fr.student_case_id AS case_id, fr.row_currency AS currency,
      CASE e.event_type WHEN 'payment' THEN 1 WHEN 'refund' THEN -1 ELSE 0 END AS sign,
      CASE WHEN e.currency = fr.row_currency THEN e.amount_minor::NUMERIC
        ELSE round(e.amount_minor * rf.kgs_per_unit / NULLIF(rt.kgs_per_unit, 0)) END AS amount
    FROM platform.payment_events e
    JOIN fee_row fr ON fr.id = e.payment_obligation_id
    LEFT JOIN rates rf ON rf.currency = e.currency
    LEFT JOIN rates rt ON rt.currency = fr.row_currency
    WHERE e.organization_id = p_organization_id
  ), case_paid AS (
    SELECT ce.case_id, ce.currency,
      coalesce(sum(ce.sign * ce.amount) FILTER (WHERE ce.amount IS NOT NULL), 0)::BIGINT AS paid_minor,
      coalesce(bool_or(ce.amount IS NULL AND ce.sign <> 0), FALSE) AS unconverted
    FROM case_events ce GROUP BY 1, 2
  ), sales AS (
    SELECT r.id AS sale_id, sc.id AS case_id, r.fields,
      NULLIF(r.fields->>'service_cost_currency', '') AS currency,
      (NULLIF(r.fields->>'service_cost_minor', ''))::BIGINT AS cost_minor,
      CASE WHEN r.paid_contract_minor IS NOT NULL AND r.paid_contract_currency = r.fields->>'service_cost_currency'
          AND r.fields->>'paid_currency' IS DISTINCT FROM r.fields->>'service_cost_currency'
        THEN r.paid_contract_minor ELSE (NULLIF(r.fields->>'paid_minor', ''))::BIGINT END AS paid_amount,
      CASE WHEN r.paid_contract_minor IS NOT NULL AND r.paid_contract_currency = r.fields->>'service_cost_currency'
          AND r.fields->>'paid_currency' IS DISTINCT FROM r.fields->>'service_cost_currency'
        THEN r.paid_contract_currency ELSE NULLIF(r.fields->>'paid_currency', '') END AS paid_currency
    FROM platform_private.sales_register r
    LEFT JOIN platform.student_cases sc ON sc.organization_id = r.organization_id
      AND sc.canonical_lead_id = coalesce(r.linked_lead_id, r.lead_id)
    WHERE r.organization_id = p_organization_id AND NOT r.archived AND r.withdrawal_kind IS NULL
  ), case_phones AS (
    -- Телефоны анкеты дела (студент и родители), последние 9 цифр: по ним продажа без связи с делом находит своё дело.
    SELECT DISTINCT f.student_case_id AS case_id, right(regexp_replace(f.value, '[^0-9]', '', 'g'), 9) AS phone9
    FROM platform.student_profile_fields f
    WHERE f.organization_id = p_organization_id AND f.field_key LIKE '%mobile_phone' AND f.value IS NOT NULL
      AND length(regexp_replace(f.value, '[^0-9]', '', 'g')) >= 9
  ), sales_matched AS (
    SELECT s.sale_id, coalesce(s.case_id, (
        SELECT CASE WHEN count(DISTINCT cp.case_id) = 1 THEN min(cp.case_id::TEXT)::UUID END
        FROM case_phones cp
        WHERE length(regexp_replace(coalesce(s.fields->>'phone', ''), '[^0-9]', '', 'g')) >= 9
          AND cp.phone9 = right(regexp_replace(s.fields->>'phone', '[^0-9]', '', 'g'), 9)), (
        SELECT CASE WHEN count(*) = 1 THEN min(sc.id::TEXT)::UUID END
        FROM platform.student_cases sc
        WHERE sc.organization_id = p_organization_id AND btrim(coalesce(s.fields->>'applicant_name', '')) <> ''
          AND lower(regexp_replace(btrim(sc.student_display_name), '\s+', ' ', 'g'))
            = lower(regexp_replace(btrim(s.fields->>'applicant_name'), '\s+', ' ', 'g')))) AS case_id,
      s.fields, s.currency, s.cost_minor, s.paid_amount, s.paid_currency
    FROM sales s
  ), sale_paid AS (
    SELECT s.sale_id, s.case_id, s.fields, s.currency, s.cost_minor, s.paid_amount,
      CASE WHEN s.paid_amount IS NULL THEN NULL
        WHEN s.paid_amount = 0 OR s.paid_currency = s.currency THEN s.paid_amount::NUMERIC
        ELSE round(s.paid_amount * rf.kgs_per_unit / NULLIF(rt.kgs_per_unit, 0)) END AS paid_minor,
      (s.paid_amount IS NOT NULL AND s.paid_amount <> 0 AND s.paid_currency IS DISTINCT FROM s.currency
        AND (rf.kgs_per_unit IS NULL OR rt.kgs_per_unit IS NULL)) AS unconverted
    FROM sales_matched s
    LEFT JOIN rates rf ON rf.currency = s.paid_currency
    LEFT JOIN rates rt ON rt.currency = s.currency
  ), sale_by_case AS (
    SELECT sp.case_id, sp.currency, max(sp.cost_minor) AS cost_minor, max(sp.paid_minor) AS paid_minor,
      bool_or(sp.unconverted) AS unconverted, (array_agg(sp.sale_id ORDER BY sp.sale_id))[1] AS sale_id
    FROM sale_paid sp WHERE sp.case_id IS NOT NULL AND sp.currency IS NOT NULL GROUP BY 1, 2
  ), case_rows AS (
    SELECT c.case_id, c.currency, c.cost_minor, coalesce(p.paid_minor, 0) AS paid_minor, coalesce(p.unconverted, FALSE) AS unconverted
    FROM case_cost c LEFT JOIN case_paid p ON p.case_id = c.case_id AND p.currency = c.currency
    UNION ALL
    SELECT sb.case_id, sb.currency, sb.cost_minor, 0, FALSE FROM sale_by_case sb
    WHERE sb.cost_minor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = sb.case_id)
  ), merged AS (
    SELECT 'case'::TEXT AS kind, cr.case_id, sb.sale_id, cr.currency, cr.cost_minor,
      greatest(cr.paid_minor, sb.paid_minor)::BIGINT AS paid_minor,
      cr.unconverted OR coalesce(sb.unconverted, FALSE) AS unconverted
    FROM case_rows cr LEFT JOIN sale_by_case sb ON sb.case_id = cr.case_id AND sb.currency = cr.currency
    UNION ALL
    SELECT 'sale', NULL::UUID, sp.sale_id, sp.currency, sp.cost_minor, coalesce(sp.paid_minor, 0)::BIGINT, sp.unconverted
    FROM sale_paid sp
    WHERE sp.case_id IS NULL AND sp.cost_minor IS NOT NULL AND sp.currency IS NOT NULL AND sp.paid_amount IS NOT NULL
  ), debts AS (
    SELECT m.*, m.cost_minor - m.paid_minor AS debt_minor FROM merged m WHERE m.cost_minor - m.paid_minor > 0
  )
  , top_rows AS (
    SELECT * FROM debts ORDER BY debt_minor DESC, coalesce(case_id, sale_id) LIMIT 500
  )
  SELECT
    (SELECT count(*) FROM debts),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'cost_minor', t.cost, 'paid_minor', t.paid,
        'debt_minor', t.debt, 'row_count', t.cnt) ORDER BY t.currency), '[]'::JSONB)
      FROM (SELECT currency, sum(cost_minor)::BIGINT cost, sum(paid_minor)::BIGINT paid, sum(debt_minor)::BIGINT debt, count(*) cnt
            FROM debts GROUP BY currency) t),
    (SELECT coalesce(jsonb_agg(x.row ORDER BY x.debt DESC, x.name, x.id), '[]'::JSONB) FROM (
      SELECT r.debt_minor AS debt, coalesce(sc.student_display_name, sp.fields->>'applicant_name', '') AS name,
        coalesce(r.case_id, r.sale_id) AS id,
        jsonb_build_object('kind', r.kind, 'case_id', r.case_id, 'sale_id', r.sale_id,
          'student_name', CASE WHEN r.kind = 'case' THEN sc.student_display_name
            ELSE NULLIF(btrim(left(sp.fields->>'applicant_name', 300)), '') END,
          'country', CASE WHEN r.kind = 'case' THEN sc.target_country ELSE NULLIF(btrim(left(sp.fields->>'country', 200)), '') END,
          'direction', CASE WHEN r.kind = 'case' THEN sc.program_direction ELSE NULLIF(btrim(left(sp.fields->>'program', 300)), '') END,
          'curator', cp.display_name, 'currency', r.currency,
          'cost_minor', r.cost_minor, 'paid_minor', r.paid_minor, 'debt_minor', r.debt_minor,
          'has_unconverted_payments', r.unconverted) AS row
      FROM top_rows r
      LEFT JOIN platform.student_cases sc ON sc.organization_id = p_organization_id AND sc.id = r.case_id
      LEFT JOIN sale_paid sp ON r.kind = 'sale' AND sp.sale_id = r.sale_id
      LEFT JOIN platform.organization_memberships cm ON cm.organization_id = p_organization_id AND cm.id = sc.current_curator_membership_id
      LEFT JOIN platform.profiles cp ON cp.id = cm.profile_id) x)
  INTO v_count, v_totals, v_rows;

  RETURN jsonb_build_object('schema_version', 2, 'organization_id', p_organization_id,
    'rows', v_rows, 'totals', v_totals, 'row_count', v_count, 'truncated', v_count > 500);
END
$$;
REVOKE ALL ON FUNCTION platform.student_debts_v2(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.student_debts_v2(UUID) TO authenticated;
COMMENT ON FUNCTION platform.student_debts_v2(UUID) IS
  'Migration 436: student debts from both the cases and the sales report, one row per student in the contract currency (the case''s lead sale conditions currency; other-currency fee tranches are payments converted by the EVO rate, platform_private.sales_fx_rates). A working sale (not archived, not withdrawn) joins its case by lead, else by a unique last-9-digit phone of the case questionnaire, else by a unique full name; paid = the larger of the case and the sale records; a sale without a case is its own row when cost and payment are known. Without a rate a payment is not subtracted and the row is flagged. Debt > 0, largest first, at most 500 rows, totals per currency. Read only. Admin or finance.read.full over the WHOLE organization; others 42501.';

COMMIT;
