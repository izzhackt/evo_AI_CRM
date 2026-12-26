-- Migration 459: шаги «Воронки продаж» — как в воронке «Новая база» amoCRM.
--
-- Просьба владельца 25.12.2026 (переписка, пересказ): скопировать шаги воронки amoCRM и поставить такие же; только раздел продаж.
--
-- Что меняется (данные; экран — тот же PR):
--  * четыре новых этапа лида: no_answer «Недозвон», region «Регион», meeting_no_show «Не пришёл на встречу»,
--    partnership «Сотрудничество». Остальные ключи прежние, у них меняется только подпись (файл
--    src/content/pipelines/sales/default.json);
--  * порядок воронки: new, no_answer, qualified, region, meeting_scheduled, meeting_completed, meeting_no_show, potential,
--    partnership;
--  * шаг contacting («Связались») убран (владелец, 25.12.2026): его нет в amoCRM. Лид на нём стоять больше не может; если такой
--    есть, миграция отказывается (a459_contacting_not_empty) и ничего не меняет. Квитанции прошлых переходов и слово для
--    истории остаются.
--
-- Не меняется: права, передача в поступление (по-прежнему из qualified, 088/174), контракт процесса OP v1 (051) и история.
-- Список этапов стоит в двух CHECK и в телах функций; тела правятся заменой одного места, а если текст уже другой —
-- a459_definition_changed. CREATE OR REPLACE сохраняет владельца и права.
-- Forward-only. Повторный запуск: a459_already_applied (55000).
BEGIN;

DO $a459_guard$
BEGIN
  IF to_regprocedure('platform.current_sales_funnel(uuid)') IS NULL
    OR to_regprocedure('platform.mutate_sales_lead_workflow(uuid,bigint,uuid,text,uuid,text,date,boolean,text)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_dossier_word(text,text)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform.leads'::regclass AND conname = 'leads_u4_stage_key_check')
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_private.sales_lead_workflow_receipts'::regclass
      AND conname = 'sales_lead_workflow_receipts_desired_stage_key_check') THEN
    RAISE EXCEPTION 'a459_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform.leads'::regclass AND conname = 'leads_u4_stage_key_check'
    AND position('no_answer' IN pg_get_constraintdef(oid)) > 0) THEN
    RAISE EXCEPTION 'a459_already_applied' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform.leads WHERE stage_key = 'contacting') THEN
    RAISE EXCEPTION 'a459_contacting_not_empty' USING ERRCODE = '55000';
  END IF;
END
$a459_guard$;

-- 1. Разрешённые этапы лида и квитанции смены этапа. Квитанции — история: прежний «Связались» в них остаётся.
ALTER TABLE platform.leads
  DROP CONSTRAINT leads_u4_stage_key_check,
  ADD CONSTRAINT leads_u4_stage_key_check CHECK (
    stage_key IN (
      'new',
      'no_answer',
      'qualified',
      'region',
      'meeting_scheduled',
      'meeting_completed',
      'meeting_no_show',
      'potential',
      'partnership'
    )
  );
ALTER TABLE platform_private.sales_lead_workflow_receipts
  DROP CONSTRAINT sales_lead_workflow_receipts_desired_stage_key_check,
  ADD CONSTRAINT sales_lead_workflow_receipts_desired_stage_key_check CHECK (
    desired_stage_key IN (
      'new',
      'no_answer',
      'contacting',
      'qualified',
      'region',
      'meeting_scheduled',
      'meeting_completed',
      'meeting_no_show',
      'potential',
      'partnership'
    )
  );

-- 2. Тот же список в функциях: смена этапа, чтение доски, «Маркетинг», числа воронки, слова для ИИ-агента.
DO $a459_functions$
DECLARE
  v_edit RECORD;
  v_definition TEXT;
BEGIN
  FOR v_edit IN
    SELECT * FROM (VALUES
      ('platform.mutate_sales_lead_workflow(uuid,bigint,uuid,text,uuid,text,date,boolean,text)',
        $re$'new',\s*'contacting',\s*'qualified',\s*'meeting_scheduled',\s*'meeting_completed',\s*'potential'$re$,
        $new$'new', 'no_answer', 'qualified', 'region', 'meeting_scheduled', 'meeting_completed', 'meeting_no_show', 'potential', 'partnership'$new$),
      ('private.staff_sales_lead_page(integer,timestamptz,uuid,text,text,text,uuid,text,text)',
        $re$'new',\s*'contacting',\s*'qualified',\s*'meeting_scheduled',\s*'meeting_completed',\s*'potential'$re$,
        $new$'new', 'no_answer', 'qualified', 'region', 'meeting_scheduled', 'meeting_completed', 'meeting_no_show', 'potential', 'partnership'$new$),
      ('platform.marketing_leads_v1(date,date,text,text,text,boolean,boolean,boolean,timestamptz,uuid,integer)',
        $re$'new',\s*'contacting',\s*'qualified',\s*'meeting_scheduled',\s*'meeting_completed',\s*'potential'$re$,
        $new$'new', 'no_answer', 'qualified', 'region', 'meeting_scheduled', 'meeting_completed', 'meeting_no_show', 'potential', 'partnership'$new$),
      ('platform.current_sales_funnel(uuid)',
        $re$\(1, 'new'\), \(2, 'contacting'\), \(3, 'qualified'\),\s*\(4, 'meeting_scheduled'\), \(5, 'meeting_completed'\), \(6, 'potential'\)$re$,
        $new$(1, 'new'), (2, 'no_answer'), (3, 'qualified'), (4, 'region'), (5, 'meeting_scheduled'),
    (6, 'meeting_completed'), (7, 'meeting_no_show'), (8, 'potential'), (9, 'partnership')$new$),
      ('platform_private.ai_agent_dossier_word(text,text)',
        $re$\('sales_stage', 'new', 'Новый'\),\s*\('sales_stage', 'contacting', 'Связались'\),\s*\('sales_stage', 'qualified', 'Квалифицирован'\),\s*\('sales_stage', 'meeting_scheduled', 'Встреча назначена'\),\s*\('sales_stage', 'meeting_completed', 'Встреча проведена'\),\s*\('sales_stage', 'potential', 'Потенциальный клиент'\)$re$,
        $new$('sales_stage', 'new', 'Лид распределён'),
    ('sales_stage', 'no_answer', 'Недозвон'),
    ('sales_stage', 'contacting', 'Связались'),
    ('sales_stage', 'qualified', 'Лид квалифицирован'),
    ('sales_stage', 'region', 'Регион'),
    ('sales_stage', 'meeting_scheduled', 'Назначена встреча'),
    ('sales_stage', 'meeting_completed', 'Встреча проведена'),
    ('sales_stage', 'meeting_no_show', 'Не пришёл на встречу'),
    ('sales_stage', 'potential', 'Потенциальные лиды'),
    ('sales_stage', 'partnership', 'Сотрудничество')$new$)
    ) AS edit(signature, old_pattern, new_text)
  LOOP
    v_definition := pg_get_functiondef(v_edit.signature::regprocedure);
    IF regexp_count(v_definition, v_edit.old_pattern) <> 1 THEN
      RAISE EXCEPTION 'a459_definition_changed: %', v_edit.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE regexp_replace(v_definition, v_edit.old_pattern, v_edit.new_text);
  END LOOP;
END
$a459_functions$;

NOTIFY pgrst, 'reload schema';
COMMIT;
