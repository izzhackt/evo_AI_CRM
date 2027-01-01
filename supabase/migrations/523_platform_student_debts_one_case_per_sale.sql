-- ============================================================
-- 523_platform_student_debts_one_case_per_sale.sql
--
-- Проверка CRM 30.12.2026, №74: «Долги студентов» соединяли продажу со всеми делами её лида, и у лида с закрытым и новым
-- делом долг одной продажи стоял двумя строками и дважды входил в итог по валюте.
--
-- Убираем только то, что заведомо ничего не прячет: у дел лида без взносов evo_service_fee строка долга одна и та же (цена и
-- оплата продажи) — остаётся одно такое дело: открытое, затем последнее. Дела со взносами соединяются как раньше, лид с двумя
-- живыми продажами тоже. По взносам не понять, чей это договор (задаток, другая валюта, прежний договор на ту же сумму), а
-- долг прятать нельзя: с такими делами строк может остаться две.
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
  becomes CONSTANT TEXT := $x$    -- №74: дела лида без взносов дают одну и ту же строку долга — из них остаётся одно (открытое, затем последнее).
    LEFT JOIN LATERAL (
      SELECT numbered.id FROM (
        SELECT facts.id, facts.has_fee,
          row_number() OVER (PARTITION BY facts.has_fee ORDER BY facts.is_open DESC, facts.created_at DESC, facts.id) AS place
        FROM (
          SELECT lead_case.id, lead_case.created_at, lead_case.state <> 'closed' AS is_open,
            EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = lead_case.id) AS has_fee
          FROM platform.student_cases lead_case
          WHERE lead_case.organization_id = r.organization_id
            AND lead_case.canonical_lead_id = coalesce(r.linked_lead_id, r.lead_id)
        ) facts
      ) numbered
      WHERE numbered.has_fee OR numbered.place = 1
        OR EXISTS (SELECT 1 FROM platform_private.sales_register other
          WHERE other.organization_id = r.organization_id AND other.id <> r.id AND NOT other.archived
            AND other.withdrawal_kind IS NULL
            AND coalesce(other.linked_lead_id, other.lead_id) = coalesce(r.linked_lead_id, r.lead_id))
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
