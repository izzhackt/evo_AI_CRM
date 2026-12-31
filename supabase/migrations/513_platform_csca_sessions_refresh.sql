-- 513: календарь сессий CSCA сверен с csca.cn 31.12.2026 (решение владельца 31.12.2026:
-- «Да, добавить и выпустить»). Открылась регистрация на экзамен 23 и 24 января 2027.
--
-- Forward-only, только данные: четыре новые строки `platform_private.csca_exam_sessions`.
-- Строки таблицы неизменяемы (285), поправка есть новая строка того же `session_key`,
-- клиенты читают последнюю по `published_at, id`. Таблица, функции и права не меняются.
--
-- Что проверено 31.12.2026 на главной странице csca.cn (календарь экзаменов):
--   - 23 и 24.01.2027: окно регистрации 30.12.2026 15:00 - 06.01.2027 23:59 по Пекину
--     (UTC+8), то есть до 06.01.2027 21:59 по Бишкеку;
--   - 13 и 14.03, 24 и 25.04, 26 и 27.06.2027: даты прежние, «регистрация не началась»,
--     окно остаётся NULL (его нельзя угадывать);
--   - сессии ноября и декабря 2026 прошли, новых строк для них нет.
-- Файл-источник: docs/design/portal/content/csca/sessions.json (сверяет
-- scripts/portal/test-csca-content-seed.mjs).
--
-- Якоря: последняя строка каждой сессии несёт прежние даты и пустое окно, проверена раньше
-- 31.12.2026; повторный запуск останавливается на `p513_anchor_rerun`.
BEGIN;

SELECT 'P513_CSCA_SESSIONS_REFRESH_START' AS p513_marker;

DO $p513_anchor$
DECLARE
  expected RECORD;
  latest platform_private.csca_exam_sessions%ROWTYPE;
BEGIN
  FOR expected IN
    SELECT * FROM (VALUES
      ('2027-01', '2027-01-23'::DATE, '2027-01-24'::DATE),
      ('2027-03', '2027-03-13'::DATE, '2027-03-14'::DATE),
      ('2027-04', '2027-04-24'::DATE, '2027-04-25'::DATE),
      ('2027-06', '2027-06-26'::DATE, '2027-06-27'::DATE)
    ) AS value(session_key, exam_from, exam_to)
  LOOP
    SELECT session.* INTO latest FROM platform_private.csca_exam_sessions session
      WHERE session.session_key = expected.session_key
      ORDER BY session.published_at DESC, session.id DESC LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'p513_anchor_missing: session % has no published row', expected.session_key
        USING ERRCODE = '55000';
    END IF;
    IF latest.verified_on >= DATE '2026-12-31' THEN
      RAISE EXCEPTION 'p513_anchor_rerun: session % is already verified on %', expected.session_key, latest.verified_on
        USING ERRCODE = '55000';
    END IF;
    IF latest.exam_from IS DISTINCT FROM expected.exam_from
      OR latest.exam_to IS DISTINCT FROM expected.exam_to
      OR latest.registration_opens_at IS NOT NULL
      OR latest.registration_closes_at IS NOT NULL
    THEN
      RAISE EXCEPTION 'p513_anchor_drift: the calendar of session % changed after 313', expected.session_key
        USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$p513_anchor$;

INSERT INTO platform_private.csca_exam_sessions (id, session_key, exam_from, exam_to, registration_opens_at, registration_closes_at, source_url, verified_on)
VALUES
  ('7ed11b0b-75a9-5137-95d0-73d8259decbc', '2027-01', '2027-01-23'::DATE, '2027-01-24'::DATE, '2026-12-30T15:00:00+08:00'::TIMESTAMPTZ, '2027-01-06T23:59:00+08:00'::TIMESTAMPTZ, 'https://csca.cn/home', '2026-12-31'::DATE),
  ('80e30080-27d2-5c62-b2c1-f2efb554d631', '2027-03', '2027-03-13'::DATE, '2027-03-14'::DATE, NULL, NULL, 'https://csca.cn/home', '2026-12-31'::DATE),
  ('ffc3e525-824f-5dbe-aa87-898ace9e4e96', '2027-04', '2027-04-24'::DATE, '2027-04-25'::DATE, NULL, NULL, 'https://csca.cn/home', '2026-12-31'::DATE),
  ('2214be6d-d8b4-504c-8f98-1960c97f1347', '2027-06', '2027-06-26'::DATE, '2027-06-27'::DATE, NULL, NULL, 'https://csca.cn/home', '2026-12-31'::DATE);

DO $p513_verify$
DECLARE n INTEGER;
BEGIN
  SELECT count(*) INTO n FROM (
    SELECT DISTINCT ON (session.session_key) session.*
    FROM platform_private.csca_exam_sessions session
    ORDER BY session.session_key, session.published_at DESC, session.id DESC
  ) latest
  WHERE latest.verified_on = DATE '2026-12-31' AND latest.source_url = 'https://csca.cn/home'
    AND latest.session_key IN ('2027-01', '2027-03', '2027-04', '2027-06')
    AND CASE WHEN latest.session_key = '2027-01'
      THEN latest.registration_opens_at = '2026-12-30T15:00:00+08:00'::TIMESTAMPTZ
        AND latest.registration_closes_at = '2027-01-06T23:59:00+08:00'::TIMESTAMPTZ
      ELSE latest.registration_opens_at IS NULL AND latest.registration_closes_at IS NULL END;
  IF n <> 4 THEN
    RAISE EXCEPTION 'p513_verify_sessions: expected 4 refreshed sessions, found %', n USING ERRCODE = '55000';
  END IF;
END
$p513_verify$;

SELECT 'P513_CSCA_SESSIONS_REFRESH_ASSERTED' AS p513_marker;

COMMIT;
