-- 477: ИИ-агенты видят настоящее состояние WhatsApp.
--
-- Было: с переходом продаж на Wazzup (325) прежняя сессия WAHA не работает, а `get_my_settings` брал состояние из неё и
-- отвечал агентам `disconnected`. Инструкция «Продаж» тогда велела не готовить ответ вовсе.
-- Стало: пока действует путь Wazzup, агент отправить не может (ворота 325), и состояние — `receive_only`, как уже отвечает
-- `get_conversation`; ответ агента сохраняется черновиком для сотрудника. Путь WAHA и без транспорта — по-прежнему по
-- здоровью сессии. Отправка этим не открывается.

DO $a477$
BEGIN
  IF to_regclass('platform_private.whatsapp_transport_state') IS NULL
    OR to_regprocedure('platform_private.ai_agent_whatsapp_state(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'a477_prerequisite_missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      WHERE p.oid = 'platform_private.ai_agent_whatsapp_state(uuid,text)'::REGPROCEDURE
        AND strpos(p.prosrc, 'receive_only') > 0) THEN
    RAISE EXCEPTION 'a477_already_applied';
  END IF;
END
$a477$;

-- Права и владелец функции при замене сохраняются.
CREATE OR REPLACE FUNCTION platform_private.ai_agent_whatsapp_state(p_organization_id UUID, p_session TEXT DEFAULT 'crm_primary')
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM platform_private.whatsapp_transport_state t
      WHERE t.organization_id = p_organization_id AND t.active_transport = 'wazzup') THEN 'receive_only'
    ELSE COALESCE((SELECT CASE WHEN h.status = 'WORKING' THEN 'connected' ELSE 'disconnected' END
      FROM platform.waha_session_health h
      WHERE h.organization_id = p_organization_id AND h.waha_session_name = p_session), 'unknown')
  END
$$;
