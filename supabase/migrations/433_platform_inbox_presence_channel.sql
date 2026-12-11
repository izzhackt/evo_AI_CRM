-- ============================================================
-- 433_platform_inbox_presence_channel.sql
--
-- «WhatsApp» в CRM: «Айкуль С. смотрит / печатает…» в шапке диалога, чтобы двое не отвечали одному клиенту сразу.
-- Присутствие идёт по Supabase Realtime Presence на закрытом канале `inbox:<организация>:<диалог>`; текст ответа по каналу
-- не передаётся, только состояние («смотрит» / «печатает») и имя сотрудника.
--
-- Доступ решает база, а не интерфейс (правило безопасности 6): в канал входит и пишет в него только сотрудник организации
-- с правом `communication.read.full` на ЭТОТ диалог (то же право, что читает переписку, `membership_can_read_communication`).
-- Студент, чужая организация и сотрудник без доступа к диалогу не проходят ни на чтение, ни на запись присутствия.
--
-- Миграция 063 отняла у authenticated INSERT в realtime.messages («получатель, не отправитель»). Presence в Realtime
-- проверяет право ЗАПИСИ тем же INSERT-ом (в откатываемой транзакции), поэтому здесь возвращается только право INSERT на
-- таблицу, а строки пропускает единственная политика: extension = 'presence' на теме, которую одобряет функция ниже.
-- Любой другой INSERT (broadcast, чужая тема) остаётся закрытым политикой RLS. Существующие политики чтения не меняются.
-- Аддитивная, forward-only.
-- ============================================================
BEGIN;

CREATE FUNCTION platform_private.inbox_presence_can_join(p_topic TEXT)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM platform.current_actor_authority() a
    WHERE a.platform_role IS DISTINCT FROM 'student'
      AND split_part(p_topic, ':', 3) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND p_topic = 'inbox:' || a.organization_id::TEXT || ':' || split_part(p_topic, ':', 3)
      AND platform_private.membership_can_read_communication(
        a.organization_id, a.membership_id, split_part(p_topic, ':', 3)::UUID)
  )
$$;

CREATE POLICY inbox_presence_read ON realtime.messages FOR SELECT TO authenticated
USING (extension = 'presence' AND topic = (SELECT realtime.topic())
  AND (SELECT platform_private.inbox_presence_can_join((SELECT realtime.topic()))));

CREATE POLICY inbox_presence_write ON realtime.messages FOR INSERT TO authenticated
WITH CHECK (extension = 'presence' AND topic = (SELECT realtime.topic())
  AND (SELECT platform_private.inbox_presence_can_join((SELECT realtime.topic()))));

GRANT INSERT ON TABLE realtime.messages TO authenticated;

REVOKE ALL ON FUNCTION platform_private.inbox_presence_can_join(TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
-- Политики привязаны к OID функции; у platform_private нет USAGE для authenticated, нужен EXECUTE (как у case_chat_can_subscribe).
GRANT EXECUTE ON FUNCTION platform_private.inbox_presence_can_join(TEXT) TO authenticated;
COMMENT ON FUNCTION platform_private.inbox_presence_can_join(TEXT) IS
  'Realtime Presence authorization for inbox:<org>:<conversation>: staff with communication.read.full on that conversation only.';
COMMIT;
