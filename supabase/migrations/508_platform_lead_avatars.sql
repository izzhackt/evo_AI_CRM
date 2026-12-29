-- ============================================================
-- 508_platform_lead_avatars.sql
--
-- Фото лида на карточке воронки продаж (владелец 29.12.2026: «чтобы аватарки лидов стояли в воронке ОП»).
--
-- Фото уже хранятся по чатам (482): platform_private.wazzup_contact_avatars. Доске нужен обратный вопрос: у каких из
-- этих лидов есть чат с сохранённой копией, который сотрудник читает, и какая у копии версия. Эта миграция добавляет
-- только чтение: новых таблиц, столбцов и записей нет, ничего из прежнего не меняется.
--
-- Связь «лид — чат» та же, что у карточки лида: conversation.canonical_lead_id = лид и тот же клиент
-- (conversation.canonical_client_id = lead.client_id). Из нескольких чатов лида берётся обновлённый последним среди
-- видимых сотруднику. Права и видимость - как у фото в списке чатов (482): communication.read.full и
-- staff_visible_ids_for_actor_v1 по чату. Байты по-прежнему отдаёт только маршрут
-- /api/v3/inbox/conversations/<id>/avatar, который перепроверяет то же самое.
--
-- Forward-only: повтор - a508_already_applied. Набор supabase/tests/platform_lead_avatars.sql привязан к имени файла
-- в scripts/test-runners/test-postgres-authorization.sh.
-- ============================================================

BEGIN;

DO $a508_guard$
BEGIN
  IF to_regprocedure('platform.staff_lead_avatars_v1(uuid,uuid[])') IS NOT NULL THEN
    RAISE EXCEPTION 'a508_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.wazzup_contact_avatars') IS NULL
    OR to_regprocedure('platform_private.require_domain_actor_read(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.staff_visible_ids_for_actor_v1(uuid,text,text,uuid[])') IS NULL
  THEN
    RAISE EXCEPTION 'a508_anchor_drift: the 310 / 482 objects this migration builds on are missing'
      USING ERRCODE = '55000';
  END IF;
END
$a508_guard$;

-- Приём 438/482: закрытый definer и invoker-обёртка.
CREATE FUNCTION private.staff_lead_avatars_v1(p_organization_id UUID, p_lead_ids UUID[])
RETURNS TABLE (lead_id UUID, conversation_id UUID, version TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_organization_id IS NULL
    OR p_lead_ids IS NULL
    OR pg_catalog.cardinality(p_lead_ids) < 1
    OR pg_catalog.cardinality(p_lead_ids) > 500
    OR pg_catalog.array_position(p_lead_ids, NULL) IS NOT NULL
  THEN
    RAISE EXCEPTION 'Organization and 1..500 lead ids are required' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM platform_private.require_domain_actor_read(p_organization_id, 'communication.read.full');

  RETURN QUERY
  WITH candidate AS MATERIALIZED (
    SELECT lead.id AS lead_id, conversation.id AS conversation_id, conversation.updated_at,
      pg_catalog.left(avatar.stored_sha256, 16) AS version
    FROM platform.leads AS lead
    JOIN platform.communication_conversations AS conversation
      ON conversation.organization_id = lead.organization_id
     AND conversation.canonical_lead_id = lead.id
     AND conversation.canonical_client_id = lead.client_id
    JOIN platform_private.wazzup_contact_avatars AS avatar
      ON avatar.organization_id = conversation.organization_id
     AND avatar.conversation_id = conversation.id
     AND avatar.stored_sha256 IS NOT NULL
    WHERE lead.organization_id = p_organization_id AND lead.id = ANY (p_lead_ids)
  ),
  visible AS MATERIALIZED (
    SELECT visible_id.id
    FROM platform_private.staff_visible_ids_for_actor_v1(
      p_organization_id, 'communication.read.full', 'conversation',
      ARRAY(SELECT listed.conversation_id FROM candidate AS listed)) AS visible_id(id)
  )
  SELECT DISTINCT ON (candidate.lead_id) candidate.lead_id, candidate.conversation_id, candidate.version
  FROM candidate
  WHERE candidate.conversation_id IN (SELECT visible.id FROM visible)
  ORDER BY candidate.lead_id, candidate.updated_at DESC, candidate.conversation_id;
END
$$;

CREATE FUNCTION platform.staff_lead_avatars_v1(p_organization_id UUID, p_lead_ids UUID[])
RETURNS TABLE (lead_id UUID, conversation_id UUID, version TEXT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT photo.*
  FROM private.staff_lead_avatars_v1(p_organization_id, p_lead_ids) AS photo
$$;

REVOKE ALL ON FUNCTION
  private.staff_lead_avatars_v1(UUID, UUID[]),
  platform.staff_lead_avatars_v1(UUID, UUID[])
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  private.staff_lead_avatars_v1(UUID, UUID[]),
  platform.staff_lead_avatars_v1(UUID, UUID[])
TO authenticated;

COMMENT ON FUNCTION platform.staff_lead_avatars_v1(UUID, UUID[]) IS
  '508: for up to 500 leads, the chat of each lead that the member reads in full and has a stored profile photo (482): lead, conversation, version.';

NOTIFY pgrst, 'reload schema';
COMMIT;
