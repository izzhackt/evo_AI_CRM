-- 491: «Заявки» — прежние версии чтения очереди удаляются (решение владельца 28.12.2026).
--
-- Было: рядом с `platform.staff_requests_queue_v5` (489) лежали v1 (221), v2 (250), v3 (300, 368) и v4 (377, 419). Каждая
-- оставалась на время выпуска для приложения прежней версии. С 28.12.2026 приложение читает только v5.
--
-- Стало: v1–v4 удалены. v5 не меняется: её тело собрано из текста v4 при применении 489, саму v4 она не вызывает.
--
-- Защита: нет v5 или прежнюю версию упоминает другая функция — миграция падает и ничего не меняет. Повтор —
-- requests_queue_old_reads_already_dropped. Откат только вперёд: приложению старше #1887 нужна новая миграция, которая
-- вернёт v4 (377, 419).

DO $guard$
DECLARE callers TEXT;
BEGIN
  IF to_regprocedure('platform.staff_requests_queue_v4(uuid,text,text,integer,jsonb,integer)') IS NULL THEN
    RAISE EXCEPTION 'requests_queue_old_reads_already_dropped' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.staff_requests_queue_v5(uuid,text,text,integer,jsonb,integer)') IS NULL THEN
    RAISE EXCEPTION 'requests_queue_v5_missing' USING ERRCODE = '55000';
  END IF;
  -- Вызов из тела другой функции база при удалении не видит, поэтому его ищем сами.
  SELECT string_agg(p.oid::REGPROCEDURE::TEXT, ', ') INTO callers
  FROM pg_catalog.pg_proc AS p
  WHERE p.prosrc ~ 'staff_requests_queue_v[1-4]' AND p.proname !~ '^staff_requests_queue_v[1-4]$';
  IF callers IS NOT NULL THEN
    RAISE EXCEPTION 'requests_queue_old_reads_caller: %', callers USING ERRCODE = '55000';
  END IF;
END
$guard$;

DROP FUNCTION
  platform.staff_requests_queue_v1(UUID, TEXT, TEXT, TEXT, INTEGER, JSONB),
  platform.staff_requests_queue_v2(UUID, TEXT, TEXT, INTEGER, JSONB),
  platform.staff_requests_queue_v3(UUID, TEXT, TEXT, INTEGER, JSONB),
  platform.staff_requests_queue_v4(UUID, TEXT, TEXT, INTEGER, JSONB, INTEGER);

NOTIFY pgrst, 'reload schema';
