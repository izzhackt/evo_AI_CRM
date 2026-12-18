-- ============================================================
-- 453_platform_any_curator_student_portal.sql
--
-- Портал студенту открывает и пароль сбрасывает любой куратор, который видит дело целиком (решение владельца в чате
-- 18.12.2026, со скрином карточки дела: «почему у меня выходит для портала, а для Умут не выходит — любому другому куратору
-- должен выходить вот этот портал»). До сих пор (363, 374) это мог System Admin или куратор, назначенный на это дело:
-- руководитель поступления и другой куратор, открывшие чужое дело, карточки «Портал студента» не видели.
--
-- Правило стало одним условием на доступ: прежний System Admin ИЛИ сотрудник с доступом case.read.full к самому делу
-- (`staff_can_access`, права и область — как у чтения дела; продавец без полного доступа к делу, анонимный вход и сервис
-- по-прежнему получают отказ 42501). Меняются только два правила; их проверяют все прежние точки без правки тел:
--   platform_private.student_case_account_allowed (363) — authorize/complete_student_case_account_v1 и карточка
--     staff_student_case_cabinet_v1;
--   platform_private.student_password_reset_allowed (374) — authorize/complete_student_password_reset_v1.
-- Ветка администратора не меняется. Новых прав, таблиц и действий журнала нет; журнал и так хранит, кто открыл портал
-- или сбросил пароль. Forward-only: повтор отказывает a453_already_applied, чужое тело правила — a453_replace_drift.
-- ============================================================

BEGIN;

CREATE FUNCTION pg_temp.a453_replace(p_signature TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  IF body IS NULL THEN
    RAISE EXCEPTION 'a453_replace_drift: % is missing', p_signature USING ERRCODE = '55000';
  END IF;
  IF strpos(body, p_new) > 0 THEN
    RAISE EXCEPTION 'a453_already_applied' USING ERRCODE = '55000';
  END IF;
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF matches <> 1 THEN
    RAISE EXCEPTION 'a453_replace_drift: % expected 1, found %', p_signature, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- Ветка куратора: было «назначенный куратор этого дела с case.read.full к нему», стало «case.read.full к этому делу».
SELECT pg_temp.a453_replace(s.signature,
  $old$  ) OR (
    EXISTS (
      SELECT 1 FROM platform.student_cases AS student_case
      WHERE student_case.organization_id = p_organization_id
        AND student_case.id = p_student_case_id
        AND student_case.current_curator_membership_id = p_membership_id
    )
    AND platform_private.staff_can_access(p_organization_id, p_membership_id, 'case.read.full', 'student_case', p_student_case_id)
  ), FALSE)$old$,
  $new$  ) OR (
    -- 453: любой сотрудник, который видит это дело целиком (не только назначенный куратор).
    platform_private.staff_can_access(p_organization_id, p_membership_id, 'case.read.full', 'student_case', p_student_case_id)
  ), FALSE)$new$)
FROM (VALUES
  ('platform_private.student_case_account_allowed(uuid,uuid,uuid)'),
  ('platform_private.student_password_reset_allowed(uuid,uuid,uuid)')) AS s(signature);

-- CREATE OR REPLACE сохраняет владельца и права; повторяем отзыв, как 363 и 374.
REVOKE ALL ON FUNCTION
  platform_private.student_case_account_allowed(UUID, UUID, UUID),
  platform_private.student_password_reset_allowed(UUID, UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION platform_private.student_case_account_allowed(UUID, UUID, UUID) IS
  'Может ли сотрудник открыть портал студенту по делу и видеть его состояние: System Admin (343) или любой сотрудник с case.read.full к этому делу (453; до 453 — только назначенный куратор, 363).';
COMMENT ON FUNCTION platform_private.student_password_reset_allowed(UUID, UUID, UUID) IS
  'Может ли сотрудник сбросить пароль студента по делу: System Admin с membership.provision (344) или любой сотрудник с case.read.full к этому делу (453; до 453 — только назначенный куратор, 374).';

DO $a453_verify$
DECLARE routine RECORD;
BEGIN
  FOR routine IN SELECT p.oid::REGPROCEDURE AS signature, p.proconfig, p.prosecdef, pg_get_functiondef(p.oid) AS body
    FROM pg_catalog.pg_proc p
    WHERE p.oid IN ('platform_private.student_case_account_allowed(uuid,uuid,uuid)'::REGPROCEDURE,
      'platform_private.student_password_reset_allowed(uuid,uuid,uuid)'::REGPROCEDURE)
  LOOP
    IF strpos(routine.body, 'current_curator_membership_id') > 0
      OR strpos(routine.body, $s$'case.read.full', 'student_case', p_student_case_id$s$) = 0
      OR strpos(routine.body, $s$identity.system_role = 'admin'$s$) = 0
      OR routine.proconfig IS DISTINCT FROM ARRAY['search_path=""']
      OR NOT routine.prosecdef
      OR has_function_privilege('anon', routine.signature, 'EXECUTE')
      OR has_function_privilege('authenticated', routine.signature, 'EXECUTE')
      OR has_function_privilege('service_role', routine.signature, 'EXECUTE')
    THEN
      RAISE EXCEPTION 'a453_not_applied: %', routine.signature;
    END IF;
  END LOOP;
END
$a453_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
