-- 393: сотрудник читает свои направления из карточки («Направления», `platform.staff_direction_assignments`).
--
-- Зачем (решение владельца 04.12.2026). «Воронка поступления» открывается со страной куратора: куратор Малайзии — Малайзия,
-- Китая — Китай. Страна куратора в продукте — направление в его карточке сотрудника (миграция 154); у куратора Малайзии
-- роли «Admissions» (свои записи) и «Сопровождение» (вся организация) направления не несут, оно есть только в карточке.
-- Карточку целиком читает только администратор (`staff_workspace_directory`, `membership.read`), поэтому сотрудник своих
-- направлений не видел.
--
-- Что добавляется. `platform.staff_own_directions_v1(p_organization_id)` → `{"schemaVersion": 1, "directions": [...]}`:
-- коды направлений (CN, MY, EUROPE, AE, TR) того, кто вызывает, в его организации, по алфавиту; нет направлений — пустой
-- список. Только свои: членство берётся из входа (`platform.current_actor_authority()`), чужое не запрашивается. Студент,
-- аноним и сотрудник другой организации получают 42501. Это не право и не область доступа (как и сама таблица в 154):
-- только подсказка экрану, какую страну открыть первой. Таблица, её RLS и чтения администратора не меняются.
--
-- Повторное применение падает (a393_already_applied), а не пересоздаёт функцию.

BEGIN;

DO $a393_guard$
BEGIN
  IF to_regprocedure('platform.staff_own_directions_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a393_already_applied';
  END IF;
  IF to_regclass('platform.staff_direction_assignments') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL THEN
    RAISE EXCEPTION 'a393_missing';
  END IF;
END
$a393_guard$;

CREATE FUNCTION platform.staff_own_directions_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_membership UUID;
BEGIN
  SELECT a.membership_id INTO v_membership
  FROM platform.current_actor_authority() AS a
  WHERE p_organization_id IS NOT NULL AND a.organization_id = p_organization_id
    AND a.platform_role IS DISTINCT FROM 'student'
  LIMIT 1;
  IF v_membership IS NULL THEN
    RAISE EXCEPTION 'staff_own_directions_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('schemaVersion', 1, 'directions', COALESCE((
    SELECT jsonb_agg(d.direction_code ORDER BY d.direction_code)
    FROM platform.staff_direction_assignments AS d
    WHERE d.organization_id = p_organization_id AND d.membership_id = v_membership
  ), '[]'::JSONB));
END
$$;

REVOKE ALL ON FUNCTION platform.staff_own_directions_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.staff_own_directions_v1(UUID) TO authenticated;

COMMENT ON FUNCTION platform.staff_own_directions_v1(UUID) IS
  'Own staff directions from the staff card (migration 393): a screen hint, not a permission or a scope.';

COMMIT;
