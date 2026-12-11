-- 432_platform_inbox_quick_replies: «/» в поле ответа WhatsApp берёт короткие тексты из папки «Базы знаний».
-- Папка опознаётся постоянным кодом source_key = 'inbox.quick_replies', а не названием (его можно менять).
-- Аддитивно: новых таблиц нет; читает только сотрудник с правом messaging.read (то же, что у /inbox).
BEGIN;

-- Пустая папка в «Внутренней базе EVO» каждой организации (у администратора нет другого способа
-- задать source_key: интерфейс «Базы знаний» его не показывает). Тексты в неё кладёт администратор.
INSERT INTO platform_private.kb_nodes(organization_id, area, kind, title, source_key, updated_by)
SELECT o.id, 'internal', 'folder', 'Быстрые ответы', 'inbox.quick_replies', m.id
FROM platform.organizations o
CROSS JOIN LATERAL (
  SELECT id FROM platform.organization_memberships
  WHERE organization_id = o.id AND "current_role" = 'admin'::platform.business_role AND status = 'active'
  ORDER BY created_at LIMIT 1
) m
ON CONFLICT (organization_id, source_key) DO NOTHING;

CREATE FUNCTION platform.inbox_quick_replies_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; folder UUID;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT platform_private.staff_has_permission(p_organization_id, a.membership_id, 'messaging.read') THEN
    RAISE EXCEPTION 'inbox_quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT n.id INTO folder FROM platform_private.kb_nodes n
  WHERE n.organization_id = p_organization_id AND n.source_key = 'inbox.quick_replies'
    AND n.area = 'internal' AND n.kind = 'folder' AND n.deleted_at IS NULL AND n.archived_at IS NULL;
  IF folder IS NULL THEN RETURN '[]'::JSONB; END IF;
  -- Только короткие страницы прямо в этой папке; файлы и вложенные папки не читаются.
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'body', p.body) ORDER BY p.title, p.id)
    FROM (
      SELECT k.id, k.title, k.body FROM platform_private.kb_nodes k
      WHERE k.organization_id = p_organization_id AND k.parent_id = folder AND k.area = 'internal'
        AND k.kind = 'page' AND k.deleted_at IS NULL AND k.archived_at IS NULL
        AND btrim(k.body) <> '' AND length(k.body) <= 3000
      ORDER BY k.title, k.id LIMIT 100
    ) p
  ), '[]'::JSONB);
END;
$$;
REVOKE ALL ON FUNCTION platform.inbox_quick_replies_v1(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.inbox_quick_replies_v1(UUID) TO authenticated;

COMMIT;
