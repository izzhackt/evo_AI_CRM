-- ============================================================
-- 523_platform_student_debts_one_case_per_sale.sql
--
-- Проверка CRM 30.12.2026, №74: «Долги студентов» соединяют продажу лида с каждым его делом, и у лида с двумя делами без
-- взносов долг одной продажи стоял двумя одинаковыми строками и дважды входил в итог по валюте.
--
-- Убираются только копии: дело без взносов evo_service_fee, на котором кроме этой продажи других нет, даёт ту же строку, что и
-- другое такое дело, — остаётся одна (у открытого дела, затем у последнего). Соединение и цифры остальных строк не меняются,
-- поэтому ни одна сумма долга не пропадает. Дела со взносами и дела, где есть ещё другая продажа, считаются как раньше: по
-- данным не отличить новый договор от прежнего, а долг прятать нельзя.
--
-- Меняется только отбор строк долга (CTE debts) в platform.student_debts_v2: тело правится по фрагменту, который обязан
-- встретиться ровно один раз (как 499); подпись, права, владелец и форма ответа прежние, поэтому порядок «миграция —
-- приложение» не важен.
-- Forward-only: повтор отказывает student_debts_one_case_already_applied.
-- ============================================================

BEGIN;

DO $student_debts_one_case$
DECLARE
  target CONSTANT REGPROCEDURE := 'platform.student_debts_v2(uuid)'::REGPROCEDURE;
  was CONSTANT TEXT := $x$  ), debts AS (
    SELECT m.*, m.cost_minor - m.paid_minor AS debt_minor FROM merged m WHERE m.cost_minor - m.paid_minor > 0
  )$x$;
  becomes CONSTANT TEXT := $x$  ), copied AS (
    -- №74: дело без взносов, где других продаж нет, повторяет строку своей продажи: из таких дел остаётся одно.
    SELECT m.case_id, m.currency,
      row_number() OVER (PARTITION BY m.sale_id, m.currency
        ORDER BY (sc.state <> 'closed') DESC, sc.created_at DESC, sc.id) AS place
    FROM merged m
    JOIN platform.student_cases sc ON sc.organization_id = p_organization_id AND sc.id = m.case_id
    WHERE NOT EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = m.case_id)
      AND NOT EXISTS (SELECT 1 FROM sale_paid other
        WHERE other.case_id = m.case_id AND other.currency = m.currency AND other.sale_id <> m.sale_id)
  ), debts AS (
    SELECT m.*, m.cost_minor - m.paid_minor AS debt_minor FROM merged m
    WHERE m.cost_minor - m.paid_minor > 0
      AND NOT EXISTS (SELECT 1 FROM copied c WHERE c.case_id = m.case_id AND c.currency = m.currency AND c.place > 1)
  )$x$;
  definition TEXT := pg_catalog.pg_get_functiondef(target);
BEGIN
  IF pg_catalog.strpos(definition, '), copied AS (') > 0 THEN
    RAISE EXCEPTION 'student_debts_one_case_already_applied' USING ERRCODE = '55000';
  END IF;
  IF pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, was, '')) <> pg_catalog.length(was) THEN
    RAISE EXCEPTION 'student_debts_one_case_anchor_missing' USING ERRCODE = '55000';
  END IF;
  EXECUTE pg_catalog.replace(definition, was, becomes);
END
$student_debts_one_case$;

COMMIT;
