-- 388: карточка дела знает, входил ли студент в кабинет и когда в последний раз.
--
-- Решение владельца 03.12.2026, шаг «Починить данные» ряда «Кабинет студента». Сейчас карточка (343/344) говорит только
-- «кабинет открыт»: открыт он или нет, видно, а дошёл ли студент до него, нет. На 03.12.2026 в боевой базе из 72
-- кабинетов 60 ни разу не открывали, и сотрудник в карточке этого не видит.
--
-- Стало: у `platform.staff_student_case_cabinet_v1` в ответе есть ещё одно поле,
--   "last_sign_in_at": TEXT (время в формате ISO 8601) | null
-- из `auth.users.last_sign_in_at` того студента, который привязан к делу (тот же отбор, что у логина и почты). Пока
-- студент ни разу не входил, у дела нет студента или кабинета нет, значение null; так же null у студента, которого карточка
-- не читает как привязанного (профиль заблокирован, членство не активно): логина у него в ответе тоже нет. Входом считается
-- любой новый вход, который записывает сам Auth (по паролю, по ссылке или через внешнего провайдера); продление уже
-- открытой сессии (refresh) дату не меняет.
--
-- Кто видит, не меняется: проверка в начале функции прежняя (System Admin с правами приглашения или назначенный
-- куратор этого дела, 363). Новых прав, таблиц, функций и действий журнала нет; права, владелец, SECURITY DEFINER,
-- search_path и сигнатура функции прежние (`CREATE OR REPLACE` их не трогает). Остальные поля ответа прежние
-- (`state`, `refusal`, `login`, `email`).
--
-- Тело меняется самопроверяемой заменой, как в 302/376: якорь (конец поля `email`) должен встретиться ровно один раз,
-- иначе миграция падает, а не тихо пропускает изменение. Повторное применение отказывает a388_already_applied.
-- Хук набора в `scripts/test-runners/test-postgres-authorization.sh` привязан к имени файла.

BEGIN;

DO $a388_cabinet$
DECLARE original TEXT; body TEXT;
  anchor CONSTANT TEXT := $old$NOT LIKE '%@students.evoadmissions.invalid')
  );$old$;
  patched CONSTANT TEXT := $new$NOT LIKE '%@students.evoadmissions.invalid'),
    'last_sign_in_at', (SELECT auth_user.last_sign_in_at FROM auth.users AS auth_user
      WHERE auth_user.id = student_auth_user_id)
  );$new$;
BEGIN
  IF to_regprocedure('platform.staff_student_case_cabinet_v1(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a388_cabinet_missing' USING ERRCODE = '55000';
  END IF;
  original := pg_get_functiondef('platform.staff_student_case_cabinet_v1(uuid,uuid)'::regprocedure);
  IF position($chk$'last_sign_in_at'$chk$ IN original) <> 0 THEN
    RAISE EXCEPTION 'a388_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (length(original) - length(replace(original, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'a388_cabinet_anchor_drift' USING ERRCODE = '55000';
  END IF;
  body := replace(original, anchor, patched);
  IF body = original
    OR (length(body) - length(replace(body, $chk$'last_sign_in_at'$chk$, ''))) / length($chk$'last_sign_in_at'$chk$) <> 1
  THEN
    RAISE EXCEPTION 'a388_cabinet_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE body;
END
$a388_cabinet$;

COMMENT ON FUNCTION platform.staff_student_case_cabinet_v1(UUID, UUID)
  IS 'System Admin or the assigned curator of the case: its cabinet state, how the student signs in, when the student last signed in (null before the first sign-in) and why a temporary-password cabinet cannot be opened there.';

NOTIFY pgrst, 'reload schema';

COMMIT;
