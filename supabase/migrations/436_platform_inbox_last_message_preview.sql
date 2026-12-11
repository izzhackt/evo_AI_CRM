-- ============================================================
-- 436_platform_inbox_last_message_preview.sql
--
-- «WhatsApp» в CRM (/inbox): the list row shows the start of the chat's last
-- message, like a messenger (owner decision 11.12.2026, product.md «11.12 —
-- «WhatsApp» в CRM: чат на весь экран и панель лида»).
--
-- Additive only. Nothing existing is re-created: the queue reader
-- (platform.staff_communication_page, md5-anchored by 279 and 310) is not
-- touched. One new reader gives, for up to 101 chats of a list page, the
-- direction and a short excerpt of the chat's last message plus the kind of
-- its first attachment. The excerpt is cut in the database (whitespace
-- collapsed, at most 120 characters), so the full text of a message never
-- leaves the database for the list.
--
-- «The last message» is the queue reader's own `latest_message` (279):
-- ORDER BY created_at DESC, id DESC over the chat's messages with no other
-- filter, so the preview and the time of the row always describe the same
-- message.
--
-- Access is the queue reader's own: communication.read.full of the
-- organization (platform_private.require_domain_actor_read) and only chats in
-- platform_private.staff_visible_ids_for_actor_v1(..., 'conversation') (310);
-- any other id yields no row.
--
-- A Wazzup media message stores the marker «📎 Фото — откройте в WhatsApp
-- продаж» (325) as its text: the marker is cut off the excerpt (a caption on
-- the next line stays), and when nothing else is left the text is NULL and
-- the kind comes from the attachment row, else from the marker's word.
-- ============================================================

BEGIN;

DO $n436_pre$
BEGIN
  IF pg_catalog.to_regprocedure('platform.staff_communication_last_messages(uuid,uuid[])') IS NOT NULL
    OR pg_catalog.to_regprocedure('private.staff_communication_last_messages(uuid,uuid[])') IS NOT NULL
  THEN
    RAISE EXCEPTION 'a436_already_applied: migration 436 objects already exist' USING ERRCODE = '55000';
  END IF;
END
$n436_pre$;

CREATE FUNCTION private.staff_communication_last_messages(
  p_organization_id UUID,
  p_conversation_ids UUID[]
)
RETURNS TABLE (
  conversation_id UUID,
  direction platform.communication_direction,
  excerpt TEXT,
  media_kind TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_organization_id IS NULL
    OR p_conversation_ids IS NULL
    OR pg_catalog.cardinality(p_conversation_ids) < 1
    OR pg_catalog.cardinality(p_conversation_ids) > 101
    OR pg_catalog.array_position(p_conversation_ids, NULL) IS NOT NULL
  THEN
    RAISE EXCEPTION 'Organization and 1..101 conversation ids are required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM platform_private.require_domain_actor_read(
    p_organization_id,
    'communication.read.full'
  );

  RETURN QUERY
  WITH visible AS MATERIALIZED (
    SELECT visible_id.id
    FROM platform_private.staff_visible_ids_for_actor_v1(
      p_organization_id, 'communication.read.full', 'conversation',
      p_conversation_ids) AS visible_id(id)
  )
  SELECT
    conversation.id,
    latest.direction,
    NULLIF(
      pg_catalog.left(
        pg_catalog.btrim(pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(
            latest.body_text,
            '^📎 [^' || pg_catalog.chr(10) || ']* — откройте в WhatsApp продаж' || pg_catalog.chr(10) || '?',
            ''
          ),
          '\s+', ' ', 'g'
        )),
        120
      ),
      ''
    ),
    COALESCE(
      attachment.kind,
      CASE substring(latest.body_text FROM '^📎 (Фото|Видео|Голосовое сообщение|Файл)')
        WHEN 'Фото' THEN 'image'
        WHEN 'Видео' THEN 'video'
        WHEN 'Голосовое сообщение' THEN 'audio'
        WHEN 'Файл' THEN 'file'
      END
    )
  FROM platform.communication_conversations AS conversation
  CROSS JOIN LATERAL (
    SELECT message.id, message.direction, message.body_text
    FROM platform.communication_messages AS message
    WHERE message.organization_id = conversation.organization_id
      AND message.conversation_id = conversation.id
    ORDER BY message.created_at DESC, message.id DESC
    LIMIT 1
  ) AS latest
  LEFT JOIN LATERAL (
    SELECT CASE media.media_kind::TEXT
      WHEN 'image' THEN 'image'
      WHEN 'audio' THEN 'audio'
      WHEN 'video' THEN 'video'
      ELSE 'file'
    END AS kind
    FROM platform.communication_message_media AS media
    WHERE media.organization_id = conversation.organization_id
      AND media.communication_message_id = latest.id
    ORDER BY media.ordinal ASC, media.id ASC
    LIMIT 1
  ) AS attachment ON TRUE
  WHERE conversation.organization_id = p_organization_id
    AND conversation.id = ANY (p_conversation_ids)
    AND conversation.id IN (SELECT visible.id FROM visible AS visible)
  ORDER BY conversation.id;
END
$$;

CREATE FUNCTION platform.staff_communication_last_messages(
  p_organization_id UUID,
  p_conversation_ids UUID[]
)
RETURNS TABLE (
  conversation_id UUID,
  direction platform.communication_direction,
  excerpt TEXT,
  media_kind TEXT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT preview.*
  FROM private.staff_communication_last_messages(
    p_organization_id,
    p_conversation_ids
  ) AS preview
$$;

REVOKE ALL ON FUNCTION platform.staff_communication_last_messages(UUID, UUID[])
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION private.staff_communication_last_messages(UUID, UUID[])
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION private.staff_communication_last_messages(UUID, UUID[])
  TO authenticated;
GRANT EXECUTE ON FUNCTION platform.staff_communication_last_messages(UUID, UUID[])
  TO authenticated;

COMMENT ON FUNCTION platform.staff_communication_last_messages(UUID, UUID[]) IS
  'Migration 436: for up to 101 chats the member reads in full (communication.read.full, the queue reader''s own visibility), the direction and a 120-character excerpt (whitespace collapsed, the Wazzup media marker removed) of the chat''s last message (the queue reader''s latest_message) and the kind of its first attachment (image, audio, video, file) for the «WhatsApp» list rows.';

NOTIFY pgrst, 'reload schema';
COMMIT;
