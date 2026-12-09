-- 419: «Заявки» видят лидов с источником «Китайский: урок» (решение владельца 09.12.2026).
--
-- Было: очередь `platform.staff_requests_queue_v4` (377) берёт лиды только с источником `website` и `whatsapp`
-- (и `phone_call`, когда включена телефония). Лид, которого миграция 417 создаёт при записи на бесплатный урок
-- китайского, в «Заявки» не попадал, и продажи его не видели.
--
-- Стало: v4 правится на месте самопроверяемой заменой (как 302/375/377): каждый кусок текста должен найтись ровно
-- один раз, иначе миграция падает. Меняется только отбор:
--   * источник `chinese_lesson` допустим в `p_source` и в проверке курсора (это лид);
--   * лиды `chinese_lesson` входят в чтение вместе с `website` и `whatsapp` (видимость, «Ждут разбора», права
--     остаются прежними: тот же список видимых лидов и та же проверка);
--   * в `counts` появляется ключ `chinese_lesson` (число вкладки, как у `website`).
-- v3 не меняется и остаётся для приложения прежней версии; сигнатура v4, права и версия ответа (4) прежние.

DO $a419_queue$
DECLARE
  f CONSTANT REGPROCEDURE := 'platform.staff_requests_queue_v4(uuid,text,text,integer,jsonb,integer)'::REGPROCEDURE;
  original TEXT; body TEXT;
  filter_old CONSTANT TEXT := $x$'whatsapp','phone_call','platform_application','portal_consultation')$x$;
  cursor_old CONSTANT TEXT := $x$p_source IN ('website','whatsapp','phone_call') THEN 'lead'$x$;
  scope_old CONSTANT TEXT := $x$l.source_key IN ('website','whatsapp') OR (telephony_ui$x$;
  count_old CONSTANT TEXT := $x$'application',CASE WHEN application_state='ready' THEN (SELECT count(*) FROM scoped s$x$;
BEGIN
  IF to_regprocedure('platform.staff_requests_queue_v4(uuid,text,text,integer,jsonb,integer)') IS NULL THEN
    RAISE EXCEPTION 'a419_queue_v4_missing';
  END IF;
  original := pg_get_functiondef(f);
  IF position('chinese_lesson' IN original) > 0 THEN
    RAISE EXCEPTION 'a419_already_applied';
  END IF;
  IF (length(original) - length(replace(original, filter_old, ''))) / length(filter_old) <> 1
    OR (length(original) - length(replace(original, cursor_old, ''))) / length(cursor_old) <> 1
    OR (length(original) - length(replace(original, scope_old, ''))) / length(scope_old) <> 1
    OR (length(original) - length(replace(original, count_old, ''))) / length(count_old) <> 1
  THEN
    RAISE EXCEPTION 'a419_queue_anchor_drift';
  END IF;
  body := replace(original, filter_old, $x$'whatsapp','phone_call','chinese_lesson','platform_application','portal_consultation')$x$);
  body := replace(body, cursor_old, $x$p_source IN ('website','whatsapp','phone_call','chinese_lesson') THEN 'lead'$x$);
  body := replace(body, scope_old, $x$l.source_key IN ('website','whatsapp','chinese_lesson') OR (telephony_ui$x$);
  body := replace(body, count_old,
    $x$'chinese_lesson',CASE WHEN lead_state='ready' THEN (SELECT count(*) FROM scoped s
        WHERE s.source='chinese_lesson' AND (p_status='all' OR s.waiting)) END,
      'application',CASE WHEN application_state='ready' THEN (SELECT count(*) FROM scoped s$x$);
  EXECUTE body;
END
$a419_queue$;

COMMENT ON FUNCTION platform.staff_requests_queue_v4(UUID, TEXT, TEXT, INTEGER, JSONB, INTEGER) IS
  'Очередь «Заявок» (377, 419): тело v3 (368), смещение p_offset для номеров страниц и лиды источника chinese_lesson (урок китайского).';

-- Самопроверка: та же осанка, что у v4 в 377 (CREATE OR REPLACE сохраняет права, но проверяем).
DO $a419_verify$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
  f CONSTANT REGPROCEDURE := 'platform.staff_requests_queue_v4(uuid,text,text,integer,jsonb,integer)'::REGPROCEDURE;
BEGIN
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = f;
  IF NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR p.provolatile <> 's'
    OR pg_get_userbyid(p.proowner) <> 'postgres'
    OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('service_role', f, 'EXECUTE')
    OR has_function_privilege('supabase_auth_admin', f, 'EXECUTE')
    OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'evo_ai_agent') AND has_function_privilege('evo_ai_agent', f, 'EXECUTE'))
    OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
    OR NOT has_function_privilege('authenticated', f, 'EXECUTE')
    OR position('chinese_lesson' IN pg_get_functiondef(f)) = 0 THEN
    RAISE EXCEPTION 'a419_function_posture' USING ERRCODE = '55000';
  END IF;
END
$a419_verify$;

NOTIFY pgrst, 'reload schema';
