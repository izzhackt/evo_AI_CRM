-- 489: «Заявки» — лиды из Instagram; очередь читает только администратор (владелец 28.12.2026).
--
-- Было: `platform.staff_requests_queue_v4` (377, 419) берёт лиды с источником `website`, `whatsapp`, `chinese_lesson`
-- и `phone_call` (когда включена телефония). Лиды из Instagram (источник `instagram`, 472) в «Заявки» не попадали.
-- Раздел с 28.12.2026 открыт только администратору, и проверяла это страница.
--
-- Стало: `platform.staff_requests_queue_v5` — текущее тело v4 самопроверяемой заменой (как 377 и 419): каждый кусок
-- текста должен найтись ровно один раз, иначе миграция падает. Меняется только это:
--   * источник `instagram` допустим в `p_source` и в курсоре (это лид), входит в чтение и получает число в `counts`;
--   * очередь читает только администратор, остальным — 42501 `requests_queue_forbidden`;
--   * в ответе `version: 5`. Курсоры прежние (`v: 3`).
-- v4 не меняется и остаётся для приложения прежней версии, пока оно не обновлено.

DO $queue$
DECLARE body TEXT; part RECORD;
BEGIN
  IF to_regprocedure('platform.staff_requests_queue_v4(uuid,text,text,integer,jsonb,integer)') IS NULL THEN
    RAISE EXCEPTION 'requests_queue_v5_source_missing';
  END IF;
  IF to_regprocedure('platform.staff_requests_queue_v5(uuid,text,text,integer,jsonb,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'requests_queue_v5_exists';
  END IF;
  body := pg_get_functiondef('platform.staff_requests_queue_v4(uuid,text,text,integer,jsonb,integer)'::REGPROCEDURE);
  FOR part IN SELECT p.label, p.was, p.becomes FROM (VALUES
    ('name', $x$FUNCTION platform.staff_requests_queue_v4($x$, $x$FUNCTION platform.staff_requests_queue_v5($x$),
    ('admin', $x$actor.platform_role IS NOT DISTINCT FROM 'student'$x$, $x$actor.platform_role IS DISTINCT FROM 'admin'$x$),
    ('source', $x$'whatsapp','phone_call','chinese_lesson','platform_application','portal_consultation')$x$,
      $x$'whatsapp','instagram','phone_call','chinese_lesson','platform_application','portal_consultation')$x$),
    ('cursor', $x$p_source IN ('website','whatsapp','phone_call','chinese_lesson') THEN 'lead'$x$,
      $x$p_source IN ('website','whatsapp','instagram','phone_call','chinese_lesson') THEN 'lead'$x$),
    ('scope', $x$l.source_key IN ('website','whatsapp','chinese_lesson') OR (telephony_ui$x$,
      $x$l.source_key IN ('website','whatsapp','instagram','chinese_lesson') OR (telephony_ui$x$),
    ('count', $x$'phone_call',CASE WHEN telephony_ui THEN (SELECT count(*) FROM scoped s$x$,
      $x$'instagram',CASE WHEN lead_state='ready' THEN (SELECT count(*) FROM scoped s
        WHERE s.source='instagram' AND (p_status='all' OR s.waiting)) END,
      'phone_call',CASE WHEN telephony_ui THEN (SELECT count(*) FROM scoped s$x$),
    ('version', $x$jsonb_build_object('version',4,$x$, $x$jsonb_build_object('version',5,$x$)
  ) AS p(label, was, becomes) LOOP
    IF (length(body) - length(replace(body, part.was, ''))) / length(part.was) <> 1 THEN
      RAISE EXCEPTION 'requests_queue_v5_anchor_drift: %', part.label;
    END IF;
    body := replace(body, part.was, part.becomes);
  END LOOP;
  EXECUTE body;
END
$queue$;

REVOKE ALL ON FUNCTION platform.staff_requests_queue_v5(UUID, TEXT, TEXT, INTEGER, JSONB, INTEGER)
  FROM PUBLIC, anon, service_role, supabase_auth_admin;
DO $agent$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'evo_ai_agent') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION platform.staff_requests_queue_v5(UUID, TEXT, TEXT, INTEGER, JSONB, INTEGER) FROM evo_ai_agent';
  END IF;
END
$agent$;
GRANT EXECUTE ON FUNCTION platform.staff_requests_queue_v5(UUID, TEXT, TEXT, INTEGER, JSONB, INTEGER) TO authenticated;
COMMENT ON FUNCTION platform.staff_requests_queue_v5(UUID, TEXT, TEXT, INTEGER, JSONB, INTEGER) IS
  'Очередь «Заявок»: тело v4 (377, 419) и лиды источника instagram; читает только администратор, в ответе version 5.';

-- Самопроверка: та же осанка, что у v4 в 377.
DO $verify$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
  f CONSTANT REGPROCEDURE := 'platform.staff_requests_queue_v5(uuid,text,text,integer,jsonb,integer)'::REGPROCEDURE;
BEGIN
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = f;
  IF NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR p.provolatile <> 's'
    OR pg_get_userbyid(p.proowner) <> 'postgres'
    OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('service_role', f, 'EXECUTE')
    OR has_function_privilege('supabase_auth_admin', f, 'EXECUTE')
    OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'evo_ai_agent') AND has_function_privilege('evo_ai_agent', f, 'EXECUTE'))
    OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
    OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'requests_queue_v5_posture' USING ERRCODE = '55000';
  END IF;
END
$verify$;

NOTIFY pgrst, 'reload schema';
