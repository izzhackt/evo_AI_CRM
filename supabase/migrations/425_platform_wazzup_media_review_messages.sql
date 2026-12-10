-- ============================================================
-- 425: вложения Wazzup и у сообщений «на проверке» (владелец 10.12.2026: «все другие файлы же тоже должны сработать»)
--
-- Миграция 423 заводит очередь скачивания только для событий в состоянии `projected`. Входящее сообщение от номера, который
-- совпал с несколькими людьми CRM, миграция 325 тоже кладёт в чат (сообщение есть, сотрудник его видит), но помечает событие
-- `needs_review` с кодом `identity_ambiguous`. Его фото и голосовые оставались строкой «откройте в WhatsApp продаж».
--
-- Что меняется: `platform_private.wazzup_media_enqueue` берёт и `needs_review`, если у события уже есть сообщение и чат
-- (`message_id` и `conversation_id` не пусты; другие причины `needs_review` их не пишут). Доступ к файлу не меняется: его
-- выдаёт прежний путь сотрудника по чату (062 / 325). Частичный индекс 423 расширен на то же состояние.
--
-- Заменяется под md5-якорем (приём 303/316/320/325/326/424); повторный запуск - `a425_already_applied`.
-- ============================================================

BEGIN;

DO $a425_anchor$
BEGIN
  IF to_regclass('platform_private.wazzup_event_projections_media_v2_idx') IS NOT NULL THEN
    RAISE EXCEPTION 'a425_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.wazzup_media_enqueue(uuid,integer)') IS NULL
    OR to_regclass('platform_private.wazzup_event_projections_media_idx') IS NULL THEN
    RAISE EXCEPTION 'a425_anchor_drift: migration 423 (Wazzup media) is not applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = 'platform_private.wazzup_media_enqueue(uuid,integer)'::REGPROCEDURE)
    IS DISTINCT FROM '204f69748da5e69fa2ef60783358bf48' THEN
    RAISE EXCEPTION 'a425_anchor_drift: wazzup_media_enqueue is not the 423 definition' USING ERRCODE = '55000';
  END IF;
END
$a425_anchor$;

CREATE TEMP TABLE a425_before ON COMMIT DROP AS
  SELECT p.prosecdef, p.provolatile, p.proconfig, p.proacl::TEXT AS acl, p.proowner
  FROM pg_catalog.pg_proc p WHERE p.oid = 'platform_private.wazzup_media_enqueue(uuid,integer)'::REGPROCEDURE;

DO $a425_replace$
DECLARE
  body TEXT := pg_get_functiondef('platform_private.wazzup_media_enqueue(uuid,integer)'::REGPROCEDURE);
  old_text CONSTANT TEXT := 'AND pr.state = ''projected'' AND pr.message_id IS NOT NULL';
  new_text CONSTANT TEXT := 'AND pr.state IN (''projected'', ''needs_review'') AND pr.message_id IS NOT NULL';
BEGIN
  IF (length(body) - length(replace(body, old_text, ''))) / length(old_text) <> 1 THEN
    RAISE EXCEPTION 'a425_replace_drift: the state filter of wazzup_media_enqueue was not found exactly once' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, old_text, new_text);
END
$a425_replace$;

-- CREATE OR REPLACE keeps owner, grants, SECURITY DEFINER and settings; prove it.
DO $a425_posture$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM a425_before b JOIN pg_catalog.pg_proc p
      ON p.oid = 'platform_private.wazzup_media_enqueue(uuid,integer)'::REGPROCEDURE
    WHERE p.prosecdef = b.prosecdef AND p.provolatile = b.provolatile AND p.proconfig IS NOT DISTINCT FROM b.proconfig
      AND p.proacl::TEXT IS NOT DISTINCT FROM b.acl AND p.proowner = b.proowner) THEN
    RAISE EXCEPTION 'a425_posture_drift: wazzup_media_enqueue changed posture' USING ERRCODE = '55000';
  END IF;
END
$a425_posture$;

DROP INDEX platform_private.wazzup_event_projections_media_idx;
CREATE INDEX wazzup_event_projections_media_v2_idx
  ON platform_private.wazzup_event_projections (organization_id, updated_at, event_id)
  WHERE state IN ('projected', 'needs_review') AND message_id IS NOT NULL;

COMMIT;
