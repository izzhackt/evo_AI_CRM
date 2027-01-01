-- ============================================================
-- 523_platform_student_debts_one_case_per_sale.sql
--
-- Проверка CRM 30.12.2026, №74: «Долги студентов» соединяли продажу со всеми делами её лида. У лида с закрытым и новым
-- делом долг одной продажи стоял двумя строками и дважды входил в итог по валюте.
--
-- Теперь у лида с одной продажей она считается в одном деле: где записана оплата по договору (взносы evo_service_fee), из
-- таких и из остальных — открытое, из равных — последнее. Взносы второго дела, если они есть, остаются его собственной
-- строкой. У лида с несколькими продажами соединение прежнее: какая продажа чьё дело, по данным не определить.
--
-- Меняется только соединение в platform.student_debts_v2: тело правится по фрагменту, который обязан встретиться ровно
-- один раз (как 499); подпись, права, владелец и форма ответа прежние, поэтому порядок «миграция — приложение» не важен.
-- Forward-only: повтор отказывает student_debts_one_case_already_applied.
-- ============================================================

BEGIN;

DO $student_debts_one_case$
DECLARE
  target CONSTANT REGPROCEDURE := 'platform.student_debts_v2(uuid)'::REGPROCEDURE;
  was CONSTANT TEXT := $x$    LEFT JOIN platform.student_cases sc ON sc.organization_id = r.organization_id
      AND sc.canonical_lead_id = coalesce(r.linked_lead_id, r.lead_id)$x$;
  becomes CONSTANT TEXT := $x$    -- Одна продажа лида считается в одном его деле: где записаны деньги, затем открытое, затем последнее.
    -- Когда у лида несколько продаж, какая из них чьё дело, по данным не определить — соединение прежнее, ничего не прячем.
    LEFT JOIN LATERAL (
      SELECT lead_case.id, row_number() OVER (ORDER BY EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = lead_case.id) DESC,
          (lead_case.state <> 'closed') DESC, lead_case.created_at DESC, lead_case.id) AS place
      FROM platform.student_cases lead_case
      WHERE lead_case.organization_id = r.organization_id
        AND lead_case.canonical_lead_id = coalesce(r.linked_lead_id, r.lead_id)
    ) sc ON sc.place = 1 OR EXISTS (
      SELECT 1 FROM platform_private.sales_register other
      WHERE other.organization_id = r.organization_id AND other.id <> r.id AND NOT other.archived AND other.withdrawal_kind IS NULL
        AND coalesce(other.linked_lead_id, other.lead_id) = coalesce(r.linked_lead_id, r.lead_id))$x$;
  definition TEXT := pg_catalog.pg_get_functiondef(target);
BEGIN
  IF pg_catalog.strpos(definition, 'lead_case.canonical_lead_id') > 0 THEN
    RAISE EXCEPTION 'student_debts_one_case_already_applied' USING ERRCODE = '55000';
  END IF;
  IF pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, was, '')) <> pg_catalog.length(was) THEN
    RAISE EXCEPTION 'student_debts_one_case_anchor_missing' USING ERRCODE = '55000';
  END IF;
  EXECUTE pg_catalog.replace(definition, was, becomes);
END
$student_debts_one_case$;

COMMIT;
