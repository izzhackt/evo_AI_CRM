-- 442_platform_case_chat_quick_replies: «/» в поле ответа «Переписки» (чат дела /messages) берёт те же короткие тексты
-- из папки «Базы знаний» с кодом inbox.quick_replies (433, решение владельца 11.12.2026).
-- Читатель 433 (platform.inbox_quick_replies_v1) не меняется: он требует communication.read.full, а куратор «Переписки» может
-- иметь только case.read.full. Новый читатель отдаёт ту же папку в той же форме и пускает сотрудника, у которого есть
-- case.read.full или communication.read.full в организации. Студенты, участники без обоих прав, anon и service_role получают отказ.
-- Forward-only: повтор - a442_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
BEGIN;

DO $a442_guard$
BEGIN
  IF to_regprocedure('platform.case_chat_quick_replies_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a442_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.inbox_quick_replies_v1(uuid)') IS NULL
     OR to_regclass('platform_private.kb_nodes') IS NULL
     OR to_regprocedure('platform_private.staff_has_permission(uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'a442_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a442_guard$;

CREATE FUNCTION platform.case_chat_quick_replies_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; folder UUID;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT (
       platform_private.staff_has_permission(p_organization_id, a.membership_id, 'case.read.full')
    OR platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.read.full')) THEN
    RAISE EXCEPTION 'case_chat_quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT n.id INTO folder FROM platform_private.kb_nodes n
  WHERE n.organization_id = p_organization_id AND n.source_key = 'inbox.quick_replies'
    AND n.area = 'internal' AND n.kind = 'folder' AND n.deleted_at IS NULL AND n.archived_at IS NULL;
  IF folder IS NULL THEN RETURN '[]'::JSONB; END IF;
  -- Только короткие страницы прямо в этой папке (как в 433); файлы и вложенные папки не читаются.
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
REVOKE ALL ON FUNCTION platform.case_chat_quick_replies_v1(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.case_chat_quick_replies_v1(UUID) TO authenticated;

COMMIT;
