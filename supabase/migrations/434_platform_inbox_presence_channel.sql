-- ============================================================
-- 434_platform_inbox_presence_channel.sql
--
-- «WhatsApp» в CRM: «Айкуль С. смотрит / печатает…» в шапке диалога, чтобы двое не отвечали одному клиенту сразу.
-- Присутствие идёт ЧЕРЕЗ СЕРВЕР (решение владельца 11.12.2026): браузер ничего не пишет в Realtime. Он вызывает
-- `platform.inbox_presence_ping_v1(диалог, состояние)`, база проверяет право и сама рассылает закрытое сообщение
-- `presence` в тему `inbox:<организация>:<диалог>` через `realtime.send` (тот же приём, что у командного чата 141 и чата по делу 191).
-- Миграция 063 («получатель, не отправитель») не ослабляется: INSERT в realtime.messages для authenticated не возвращается.
--
-- Что решает база, а не клиент:
--  * вызывает только сотрудник (не студент, не anon, не service_role) с правом `communication.read.full` на ЭТОТ диалог
--    (`membership_can_read_communication`); чужая организация, чужой и несуществующий диалог дают 42501;
--  * номер участия и имя (короткое «Айкуль С.» и полное) берутся из базы по сессии, не из аргументов;
--  * состояние только viewing / typing / left, иначе 22023; в сообщении нет текста ответа;
--  * частота: по одной строке на (участие, диалог) в закрытой таблице; то же состояние чаще раза в 3 с не рассылается,
--    смена состояния рассылается сразу; `left` строку удаляет;
--  * получать тему может тот же круг: политика чтения `realtime.messages` проверяет `inbox_presence_can_join`.
-- Миграция аддитивная, forward-only; повторное применение отказывает (a434_already_applied).
-- ============================================================
BEGIN;

DO $guard$
BEGIN
  IF to_regprocedure('platform.inbox_presence_ping_v1(uuid,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'a434_already_applied' USING ERRCODE = '55000';
  END IF;
END
$guard$;

CREATE TABLE platform_private.inbox_presence_throttle (
  membership_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  organization_id UUID NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('viewing', 'typing')),
  last_sent_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (membership_id, conversation_id)
);
ALTER TABLE platform_private.inbox_presence_throttle ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.inbox_presence_throttle FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.inbox_presence_throttle FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Получатель темы: сотрудник организации с полным чтением этого диалога (то же право, что читает переписку).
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

CREATE POLICY inbox_presence_broadcast_read ON realtime.messages FOR SELECT TO authenticated
USING (extension = 'broadcast' AND topic = (SELECT realtime.topic())
  AND (SELECT platform_private.inbox_presence_can_join((SELECT realtime.topic()))));

CREATE FUNCTION private.inbox_presence_ping(p_conversation_id UUID, p_state TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD; prior platform_private.inbox_presence_throttle%ROWTYPE; topic TEXT;
  short_name TEXT; parts TEXT[]; tick TIMESTAMPTZ := clock_timestamp();
BEGIN
  SELECT * INTO actor FROM platform.current_actor_authority();
  IF actor.membership_id IS NULL OR actor.platform_role = 'student' THEN
    RAISE EXCEPTION 'inbox_presence_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_conversation_id IS NULL OR p_state IS NULL OR p_state NOT IN ('viewing', 'typing', 'left') THEN
    RAISE EXCEPTION 'inbox_presence_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT platform_private.membership_can_read_communication(actor.organization_id, actor.membership_id, p_conversation_id) THEN
    RAISE EXCEPTION 'inbox_presence_forbidden' USING ERRCODE = '42501';
  END IF;
  topic := 'inbox:' || actor.organization_id::TEXT || ':' || p_conversation_id::TEXT;
  -- «Имя Ф.»: как shortPersonName в интерфейсе; одно слово или вторая часть не с буквы остаются как есть.
  parts := regexp_match(btrim(actor.display_name), '^(\S+)\s+([[:alpha:]])');
  short_name := CASE WHEN parts IS NULL THEN btrim(actor.display_name) ELSE parts[1] || ' ' || parts[2] || '.' END;

  SELECT * INTO prior FROM platform_private.inbox_presence_throttle t
  WHERE t.membership_id = actor.membership_id AND t.conversation_id = p_conversation_id FOR UPDATE;
  IF p_state = 'left' THEN
    DELETE FROM platform_private.inbox_presence_throttle t
    WHERE t.membership_id = actor.membership_id AND t.conversation_id = p_conversation_id;
  ELSE
    IF FOUND AND prior.state = p_state AND tick - prior.last_sent_at < interval '3 seconds' THEN
      RETURN FALSE;
    END IF;
    INSERT INTO platform_private.inbox_presence_throttle (membership_id, conversation_id, organization_id, state, last_sent_at)
    VALUES (actor.membership_id, p_conversation_id, actor.organization_id, p_state, tick)
    ON CONFLICT (membership_id, conversation_id) DO UPDATE SET state = EXCLUDED.state, last_sent_at = EXCLUDED.last_sent_at;
    -- Забытые строки (закрытая вкладка без «left») не копятся.
    DELETE FROM platform_private.inbox_presence_throttle t
    WHERE t.membership_id = actor.membership_id AND t.last_sent_at < tick - interval '1 day';
  END IF;
  PERFORM realtime.send(jsonb_build_object('membershipId', actor.membership_id, 'shortName', short_name,
    'fullName', btrim(actor.display_name), 'state', p_state, 'at', (extract(epoch FROM tick) * 1000)::BIGINT),
    'presence', topic, TRUE);
  RETURN TRUE;
END
$$;

CREATE FUNCTION platform.inbox_presence_ping_v1(p_conversation_id UUID, p_state TEXT)
RETURNS BOOLEAN LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.inbox_presence_ping(p_conversation_id, p_state)
$$;

REVOKE ALL ON FUNCTION platform_private.inbox_presence_can_join(TEXT), private.inbox_presence_ping(UUID, TEXT),
  platform.inbox_presence_ping_v1(UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
-- Политики и обёртка привязаны к OID функций; у platform_private нет USAGE для authenticated, нужен EXECUTE.
GRANT EXECUTE ON FUNCTION platform_private.inbox_presence_can_join(TEXT), private.inbox_presence_ping(UUID, TEXT),
  platform.inbox_presence_ping_v1(UUID, TEXT) TO authenticated;
COMMENT ON FUNCTION platform.inbox_presence_ping_v1(UUID, TEXT) IS
  'Staff presence in an inbox conversation: private broadcast on inbox:<org>:<conversation>; name from the session, throttled, no text.';
NOTIFY pgrst, 'reload schema';
COMMIT;
