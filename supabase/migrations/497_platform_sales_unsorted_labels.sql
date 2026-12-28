-- 497: «Неразобранное» — фильтр «Этап» в «Маркетинге» и слово этапа в досье ИИ-агентов (28.12.2026).
--
-- Было: лид первого этапа без ответственного (по воронке — «Неразобранное», 470) в фильтре «Этап» и в досье агентов
-- назывался «Лид распределён», хотя его никому не дали.
--
-- Стало:
--  1. `platform.marketing_leads_v1` принимает значение этапа 'unsorted' (первый этап без ответственного), а 'new'
--     отдаёт только лидов первого этапа с ответственным. Строки списка и их ключ 'stage' не меняются.
--  2. Досье лида и дела (`ai_agent_lead_dossier_build`, `ai_agent_case_dossier_build`) называют такого лида словом
--     «Неразобранное». Ключи (`keys.sales_stage`, этап в базе) не меняются.
--
-- Как: тела трёх функций самопроверяемой заменой (как 377, 419, 489) — кусок должен найтись ровно один раз, иначе
-- падает и ничего не меняет. Права и владельцы функций не меняются.
--
-- Порядок выпуска: веб, вышедший вместе с этой миграцией, шлёт p_stage = 'unsorted' — сначала журнал схемы
-- (evo-schema-ledger), потом веб. Прежний веб этого значения не шлёт.

DO $unsorted$
DECLARE
  marketing CONSTANT REGPROCEDURE :=
    'platform.marketing_leads_v1(date,date,text,text,text,boolean,boolean,boolean,timestamptz,uuid,integer)'::REGPROCEDURE;
  lead_dossier CONSTANT REGPROCEDURE := 'platform_private.ai_agent_lead_dossier_build(uuid,uuid,integer)'::REGPROCEDURE;
  case_dossier CONSTANT REGPROCEDURE := 'platform_private.ai_agent_case_dossier_build(uuid,uuid,integer)'::REGPROCEDURE;
  -- Список принимаемых значений фильтра и сам отбор.
  stages_was CONSTANT TEXT := $x$p_stage NOT IN ('new', $x$;
  stages_becomes CONSTANT TEXT := $x$p_stage NOT IN ('unsorted', 'new', $x$;
  filter_was CONSTANT TEXT := $x$      AND (p_stage IS NULL OR c.stage=p_stage)
$x$;
  -- «Неразобранное» — первый этап без ответственного; «Лид распределён» — только те, кому он есть.
  filter_becomes CONSTANT TEXT := $x$      AND (p_stage IS NULL
        OR (p_stage='unsorted' AND c.stage='new' AND c.owner_membership_id IS NULL)
        OR (c.stage=p_stage AND (p_stage<>'new' OR c.owner_membership_id IS NOT NULL)))
$x$;
  lead_word_was CONSTANT TEXT :=
    $x$      'sales_stage', platform_private.ai_agent_dossier_word('sales_stage', v_stage),
$x$;
  lead_word_becomes CONSTANT TEXT :=
    $x$      'sales_stage', CASE WHEN v_stage = 'new' AND l.current_owner_membership_id IS NULL THEN 'Неразобранное'
        ELSE platform_private.ai_agent_dossier_word('sales_stage', v_stage) END,
$x$;
  case_word_was CONSTANT TEXT := $x$      'sales_stage', platform_private.ai_agent_dossier_word('sales_stage',
        platform_private.sales_lead_stage(v_lead.lifecycle_state, v_lead.stage_key, v_hand.lead_id IS NOT NULL)),
$x$;
  case_word_becomes CONSTANT TEXT := $x$      'sales_stage', CASE WHEN v_lead.current_owner_membership_id IS NULL
          AND platform_private.sales_lead_stage(v_lead.lifecycle_state, v_lead.stage_key, v_hand.lead_id IS NOT NULL) = 'new'
        THEN 'Неразобранное'
        ELSE platform_private.ai_agent_dossier_word('sales_stage',
          platform_private.sales_lead_stage(v_lead.lifecycle_state, v_lead.stage_key, v_hand.lead_id IS NOT NULL)) END,
$x$;
  body TEXT;
  target REGPROCEDURE;
  anchors TEXT[];
  replacements TEXT[];
BEGIN
  IF strpos(pg_get_functiondef(marketing), $x$p_stage='unsorted'$x$) > 0 THEN
    RAISE EXCEPTION 'sales_unsorted_labels_already_applied' USING ERRCODE = '55000';
  END IF;

  FOREACH target IN ARRAY ARRAY[marketing, lead_dossier, case_dossier] LOOP
    IF target = marketing THEN
      anchors := ARRAY[stages_was, filter_was];
      replacements := ARRAY[stages_becomes, filter_becomes];
    ELSIF target = lead_dossier THEN
      anchors := ARRAY[lead_word_was];
      replacements := ARRAY[lead_word_becomes];
    ELSE
      anchors := ARRAY[case_word_was];
      replacements := ARRAY[case_word_becomes];
    END IF;
    body := pg_get_functiondef(target);
    FOR i IN 1 .. array_length(anchors, 1) LOOP
      IF (length(body) - length(replace(body, anchors[i], ''))) / length(anchors[i]) <> 1 THEN
        RAISE EXCEPTION 'sales_unsorted_labels_anchor_drift in %', target USING ERRCODE = '55000';
      END IF;
      body := replace(body, anchors[i], replacements[i]);
    END LOOP;
    EXECUTE body;
  END LOOP;
END
$unsorted$;

NOTIFY pgrst, 'reload schema';
