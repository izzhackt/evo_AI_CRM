
-- ============================================================
-- platform_evi_answer_limits (номер временный)
--
-- Лимиты Эви переезжают из памяти процесса в базу: переживают перезапуск приложения и работают при нескольких копиях.
-- Числа прежние: ученик — не больше 40 ответов за 10 минут и 50 за сутки, весь Портал — не больше 200 за сутки. Сутки
-- календарные по Бишкеку (в памяти это были скользящие 24 часа). Это не учёт денег: жёсткий потолок расходов —
-- месячный лимит организации в Claude Console.
--
-- Одна бронь на ответ, атомарно, перед вызовом модели; неудачный вызов бронь не возвращает. В таблице только кто и
-- когда, без текстов и имён; строки старше нужных для счёта удаляются.
--
-- Forward-only: повтор отказывает evi_answer_limits_already_applied.
-- ============================================================

BEGIN;

DO $guard$
BEGIN
  IF pg_catalog.to_regclass('platform_private.evi_answer_reservations') IS NOT NULL THEN
    RAISE EXCEPTION 'evi_answer_limits_already_applied' USING ERRCODE = '55000';
  END IF;
  IF pg_catalog.to_regclass('platform.organization_memberships') IS NULL THEN
    RAISE EXCEPTION 'evi_answer_limits_prerequisites_missing' USING ERRCODE = '55000';
  END IF;
END
$guard$;

CREATE TABLE platform_private.evi_answer_reservations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  membership_id UUID NOT NULL,
  reserved_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX evi_answer_reservations_organization_time
  ON platform_private.evi_answer_reservations (organization_id, reserved_at);
ALTER TABLE platform_private.evi_answer_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.evi_answer_reservations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.evi_answer_reservations FROM PUBLIC, anon, authenticated, service_role;

-- Зовёт только сервер (service_role) после того, как сам установил ученика по сессии. Ученику функция не выдана: иначе
-- прямыми вызовами из своего браузера несколько учеников заняли бы все 200 ответов дня без единого ответа Эви.
CREATE FUNCTION platform.reserve_evi_answer_v1(p_organization_id UUID, p_membership_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  moment TIMESTAMPTZ;
  day_start TIMESTAMPTZ;
  everyone_today INTEGER;
  mine_today INTEGER;
  mine_recent INTEGER;
BEGIN
  -- Бронь — только действующему ученику этой организации.
  IF NOT EXISTS (
    SELECT 1 FROM platform.organization_memberships AS m
    WHERE m.organization_id = p_organization_id AND m.id = p_membership_id
      AND m.status = 'active' AND m."current_role" = 'student'
  ) THEN
    RAISE EXCEPTION 'evi_answer_unavailable' USING ERRCODE = '42501';
  END IF;

  -- Общий и личный счёт читаются и пишутся под одной блокировкой организации: два запроса не заберут один последний
  -- ответ. Время берётся после блокировки.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('evi_answer:' || p_organization_id::TEXT, 0));
  moment := pg_catalog.clock_timestamp();
  day_start := pg_catalog.date_trunc('day', moment AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek';

  -- Для счёта нужны строки с начала суток и за последние 10 минут (они могли начаться вчера).
  DELETE FROM platform_private.evi_answer_reservations AS r
  WHERE r.organization_id = p_organization_id AND r.reserved_at < LEAST(day_start, moment - INTERVAL '10 minutes');

  SELECT pg_catalog.count(*) FILTER (WHERE r.reserved_at >= day_start),
    pg_catalog.count(*) FILTER (WHERE r.membership_id = p_membership_id AND r.reserved_at >= day_start),
    pg_catalog.count(*) FILTER (WHERE r.membership_id = p_membership_id AND r.reserved_at > moment - INTERVAL '10 minutes')
  INTO everyone_today, mine_today, mine_recent
  FROM platform_private.evi_answer_reservations AS r
  WHERE r.organization_id = p_organization_id;

  -- Суточный отказ важнее короткого: после него повторять сегодня бессмысленно.
  IF mine_today >= 50 OR everyone_today >= 200 THEN
    RETURN pg_catalog.jsonb_build_object('reserved', FALSE, 'limit', 'day');
  END IF;
  IF mine_recent >= 40 THEN
    RETURN pg_catalog.jsonb_build_object('reserved', FALSE, 'limit', 'window');
  END IF;

  INSERT INTO platform_private.evi_answer_reservations (organization_id, membership_id, reserved_at)
  VALUES (p_organization_id, p_membership_id, moment);
  RETURN pg_catalog.jsonb_build_object('reserved', TRUE);
END
$$;

REVOKE ALL ON FUNCTION platform.reserve_evi_answer_v1(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION platform.reserve_evi_answer_v1(UUID, UUID) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
