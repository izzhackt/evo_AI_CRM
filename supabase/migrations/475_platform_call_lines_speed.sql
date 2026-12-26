-- ============================================================
-- 475: «Заявки» открываются быстрее — звонки лида берутся по первичному ключу
-- (владелец 27.12.2026: «можем еще быстрее сделать?» → «да, делай»).
--
-- platform.telephony_lead_calls_batch_v1 (368, 416) брала звонки лида условием «c.lead_id = лид ИЛИ
-- (c.lead_id IS NULL И c.client_id из дублей клиента)» с ORDER BY … LIMIT. На такое «ИЛИ» планировщик читал все
-- звонки организации по дате и отбрасывал чужие: на лида с одним старым звонком около 100 мс, на странице «Заявки»
-- с 38 такими лидами — 4 секунды (замер на боевой базе). Теперь сначала отбираются id звонков двумя поисками по
-- индексам (свои звонки лида; звонки без лида у клиента и его дублей), сами звонки читаются по первичному ключу, и
-- только потом сортировка и лимит: около 10 мс. Ветки не пересекаются (lead_id = лид против lead_id IS NULL), поэтому
-- набор звонков тот же.
--
-- Меняется только поиск звонков: подпись, права, STABLE, SECURITY DEFINER и форма ответа прежние. Чтение звонков одного
-- лида (telephony_lead_calls_v1) не меняется, а набор 475 сверяет с ним новый ответ лид за лидом.
-- Защита: тело сверяется по md5 с определением 416; подстановка — по pg_get_functiondef, каждое место ровно один раз.
-- Forward-only: повтор — a475_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан
-- к имени файла.
-- ============================================================

BEGIN;

DO $a475_guard$
BEGIN
  IF obj_description('platform.telephony_lead_calls_batch_v1(uuid,uuid[],integer)'::regprocedure, 'pg_proc') LIKE 'Migration 475:%' THEN
    RAISE EXCEPTION 'a475_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.telephony_lead_calls_batch_v1(uuid,uuid[],integer)'::regprocedure)
     IS DISTINCT FROM 'c6e26b4031f3d65fc1684d1d0565cc90' THEN
    RAISE EXCEPTION 'a475_body_drift: platform.telephony_lead_calls_batch_v1 is not the 416 definition'
      USING ERRCODE = '55000';
  END IF;
END
$a475_guard$;

-- Подстановка в живое определение функции: ровно p_count совпадений, иначе откат (как a416_replace).
CREATE FUNCTION pg_temp.a475_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a475_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- 1. Откуда читаются звонки: только найденные по id (OFFSET 0 не даёт планировщику слить это с сортировкой).
SELECT pg_temp.a475_replace('platform.telephony_lead_calls_batch_v1(uuid,uuid[],integer)',
  $old$        FROM platform_private.telephony_calls c
$old$,
  $new$        FROM (
          -- 475: свои звонки лида и звонки без лида у клиента и его дублей; ветки не пересекаются.
          SELECT k.* FROM platform_private.telephony_calls k
          WHERE k.id = ANY (ARRAY(
            SELECT linked.id FROM platform_private.telephony_calls linked
            WHERE linked.organization_id = p_organization_id AND linked.lead_id = lead.id
            UNION ALL
            SELECT unlinked.id FROM platform_private.telephony_calls unlinked
            WHERE unlinked.organization_id = p_organization_id AND unlinked.lead_id IS NULL
              AND unlinked.client_id = ANY (platform_private.client_merged_ids(p_organization_id, lead.client_id))))
          OFFSET 0
        ) c
$new$, 1);

-- 2. Прежнее «ИЛИ» больше не нужно: звонки уже отобраны выше.
SELECT pg_temp.a475_replace('platform.telephony_lead_calls_batch_v1(uuid,uuid[],integer)',
  $old$
          AND (c.lead_id = lead.id OR (c.lead_id IS NULL
            AND c.client_id = ANY (platform_private.client_merged_ids(p_organization_id, lead.client_id))))$old$,
  $new$$new$, 1);

COMMENT ON FUNCTION platform.telephony_lead_calls_batch_v1(UUID, UUID[], INTEGER) IS
  'Migration 475: telephony_lead_calls_v1 for up to 50 leads in one answer (lead id to that function''s object); a lead without lead.read is absent. Mirrors telephony_lead_calls_v1: change together (475 finds the same calls by id first, for speed).';

COMMIT;
