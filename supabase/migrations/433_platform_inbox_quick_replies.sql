-- 433_platform_inbox_quick_replies: «/» в поле ответа WhatsApp берёт короткие тексты из папки «Базы знаний».
-- Папка опознаётся постоянным кодом source_key = 'inbox.quick_replies', а не названием (его можно менять).
-- Forward-only: повтор - a433_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- Аддитивно: новых таблиц нет; читает только сотрудник с правом communication.read.full (им открывается /inbox: capability messaging.read).
BEGIN;

DO $a433_guard$
BEGIN
  IF to_regprocedure('platform.inbox_quick_replies_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a433_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.kb_nodes') IS NULL OR to_regprocedure('platform_private.staff_has_permission(uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'a433_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a433_guard$;

-- Пустая папка в «Внутренней базе EVO» каждой организации с активным администратором (у администратора нет другого
-- способа задать source_key: интерфейс «Базы знаний» его не показывает). Тексты в неё кладёт администратор.
-- Повторный вызов ничего не меняет и возвращает число созданных папок.
CREATE FUNCTION platform_private.inbox_quick_replies_seed_v1()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE made INTEGER;
BEGIN
  INSERT INTO platform_private.kb_nodes(organization_id, area, kind, title, source_key, updated_by)
  SELECT o.id, 'internal', 'folder', 'Быстрые ответы', 'inbox.quick_replies', m.id
  FROM platform.organizations o
  CROSS JOIN LATERAL (
    SELECT id FROM platform.organization_memberships
    WHERE organization_id = o.id AND "current_role" = 'admin'::platform.business_role AND status = 'active'
    ORDER BY created_at, id LIMIT 1
  ) m
  ON CONFLICT (organization_id, source_key) DO NOTHING;
  GET DIAGNOSTICS made = ROW_COUNT;
  RETURN made;
END;
$$;
REVOKE ALL ON FUNCTION platform_private.inbox_quick_replies_seed_v1() FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
SELECT platform_private.inbox_quick_replies_seed_v1();

CREATE FUNCTION platform.inbox_quick_replies_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; folder UUID;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.read.full') THEN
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
