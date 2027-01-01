-- ============================================================
-- 523_platform_student_debts_one_case_per_sale.sql
--
-- Проверка CRM 30.12.2026, №74: «Долги студентов» соединяли продажу со всеми делами её лида. У лида с закрытым и новым
-- делом долг одной продажи стоял двумя строками и дважды входил в итог по валюте.
--
-- Прятать долг нельзя (вернувшийся клиент: старый договор оплачен, новый ещё нет), поэтому продажу убираем с других дел
-- лида только тогда, когда известно, чьё она дело, и это дело не было закрыто в день подписания или раньше (иначе оно
-- от прежнего договора):
--   * продажа из передачи дела — дело записано в самой передаче (sales_admissions_handoffs);
--   * у лида одна живая продажа, а взносы дела evo_service_fee в её валюте равны её стоимости и заведены не раньше дня
--     подписания — дело записало этот самый договор.
-- Иначе дела со взносами соединяются как раньше, а из пустых дел продажа достаётся одному (открытому, затем
-- последнему). У лида с несколькими живыми продажами без передачи соединение прежнее: какая чьё дело, не определить.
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
  becomes CONSTANT TEXT := $x$    -- №74: продажу убираем с других дел лида, только когда это точно ничего не спрячет (правило — в 523).
    LEFT JOIN LATERAL (
      SELECT judged.id FROM (
        SELECT facts.id, facts.has_fee, facts.current_contract AND facts.handed AS handed,
          facts.current_contract AND facts.same_contract AS recorded,
          bool_or(facts.current_contract AND facts.handed) OVER () AS any_handed,
          bool_or(facts.current_contract AND facts.same_contract) OVER () AS any_recorded,
          row_number() OVER (PARTITION BY facts.has_fee ORDER BY facts.is_open DESC, facts.created_at DESC, facts.id) AS place
        FROM (
          SELECT lead_case.id, lead_case.created_at, lead_case.state <> 'closed' AS is_open,
            EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = lead_case.id) AS has_fee,
            NOT coalesce(to_char(lead_case.closed_at AT TIME ZONE 'Asia/Bishkek', 'YYYY-MM-DD')
              <= NULLIF(r.fields->>'signing_date', ''), FALSE) AS current_contract,
            EXISTS (SELECT 1 FROM platform.sales_admissions_handoffs h
              WHERE h.organization_id = r.organization_id AND h.lead_id = r.lead_id AND h.student_case_id = lead_case.id) AS handed,
            coalesce((SELECT sum(o.amount_minor) = NULLIF(r.fields->>'service_cost_minor', '')::BIGINT
                AND min(to_char(o.created_at AT TIME ZONE 'Asia/Bishkek', 'YYYY-MM-DD')) >= NULLIF(r.fields->>'signing_date', '')
              FROM platform.payment_obligations o
              WHERE o.organization_id = r.organization_id AND o.student_case_id = lead_case.id
                AND o.category = 'evo_service_fee' AND o.archived_at IS NULL
                AND o.currency = r.fields->>'service_cost_currency'), FALSE) AS same_contract
          FROM platform.student_cases lead_case
          WHERE lead_case.organization_id = r.organization_id
            AND lead_case.canonical_lead_id = coalesce(r.linked_lead_id, r.lead_id)
        ) facts
      ) judged
      WHERE CASE
          WHEN judged.any_handed THEN judged.handed
          WHEN EXISTS (SELECT 1 FROM platform_private.sales_register other
              WHERE other.organization_id = r.organization_id AND other.id <> r.id AND NOT other.archived
                AND other.withdrawal_kind IS NULL
                AND coalesce(other.linked_lead_id, other.lead_id) = coalesce(r.linked_lead_id, r.lead_id)) THEN TRUE
          WHEN judged.any_recorded THEN judged.recorded
          ELSE judged.has_fee OR judged.place = 1
        END
    ) sc ON TRUE$x$;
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
