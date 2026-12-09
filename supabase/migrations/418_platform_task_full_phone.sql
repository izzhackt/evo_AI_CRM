-- ============================================================
-- 418_platform_task_full_phone.sql
--
-- Полный номер клиента в строках задач-перезвонов («Сегодня», «Задачи», панель задачи): продолжение 416 (решение владельца
-- 09.12.2026: номер целиком везде, где сотрудник и так читает строку). Имя клиента-неизвестного звонящего база записала с маской
-- («Звонок +996 ••• 53 78»), а читатели задач отдавали только это имя, поэтому строка писала «Номер +996 ••• 53 78».
--
-- Меняются две функции, в каждой одна строка:
--   1. platform.staff_task_lead_context (147 + правка прав 156): к ответу добавлено поле client_phone — номер клиента лида,
--      как он записан в platform.clients.phone (null, если номера нет). Проверка доступа внутри функции не тронута:
--      номер получает только тот, кому можно читать лид (private.platform_can_read_canonical_lead и lead.read), то есть тот,
--      кто и так читает имя этого клиента;
--   2. platform.staff_task_lead_refs_v1 (367): передаёт то же поле в строках списков. Она по-прежнему решает доступ вызовом
--      staff_task_context и staff_task_lead_context, поэтому задача или лид, которых сотрудник не читает, записи не получают.
-- Форматирует номер код (src/lib/phone-display.ts, то же правило, что whatsapp_full_phone в 415): в базе поле хранит запись как есть.
--
-- Не меняется: тексты уже созданных задач (названия «Перезвонить клиенту…» маски не содержат; описание задачи «Проверить звонок» (298)
-- несёт маску, но у неё нет лида — номер для замены взять неоткуда), имена клиентов в базе, маска для ИИ-агента.
--
-- Защита: тела обеих функций сверяются по md5 с живыми определениями (прод 09.12.2026); если хоть одна разошлась, миграция
-- падает и ничего не меняет. Подстановка идёт по pg_get_functiondef с точным числом совпадений. Forward-only: повтор —
-- a418_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- ============================================================

BEGIN;

DO $a418_guard$
BEGIN
  IF obj_description('platform.staff_task_lead_context(uuid,uuid)'::regprocedure, 'pg_proc') LIKE 'Migration 418:%' THEN
    RAISE EXCEPTION 'a418_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.staff_task_lead_context(uuid,uuid)'::regprocedure)
     IS DISTINCT FROM 'f8941b6260505b4c9912d019e1739630' THEN
    RAISE EXCEPTION 'a418_body_drift: platform.staff_task_lead_context is not the 147+156 definition'
      USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.staff_task_lead_refs_v1(uuid,uuid[])'::regprocedure)
     IS DISTINCT FROM '516d0311300739b7a43f6343b987e4e5' THEN
    RAISE EXCEPTION 'a418_body_drift: platform.staff_task_lead_refs_v1 is not the 367 definition'
      USING ERRCODE = '55000';
  END IF;
END
$a418_guard$;

-- Подстановка в живое определение функции: ровно p_count совпадений, иначе откат (как a416_replace).
CREATE FUNCTION pg_temp.a418_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a418_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

SELECT pg_temp.a418_replace('platform.staff_task_lead_context(uuid,uuid)',
  $old$'client_name',coalesce(c.display_name,'Имя клиента не указано'),$old$,
  $new$'client_name',coalesce(c.display_name,'Имя клиента не указано'),'client_phone',c.phone,$new$, 1);

SELECT pg_temp.a418_replace('platform.staff_task_lead_refs_v1(uuid,uuid[])',
  $old$'client_name', lead ->> 'client_name'));$old$,
  $new$'client_name', lead ->> 'client_name', 'client_phone', lead ->> 'client_phone'));$new$, 1);

COMMENT ON FUNCTION platform.staff_task_lead_context(UUID, UUID) IS
  'Migration 418: lead of a staff task: client name, client_phone (as stored), next action. Only for a member who may read the lead.';
COMMENT ON FUNCTION platform.staff_task_lead_refs_v1(UUID, UUID[]) IS
  '367 + 418: lead id, client name and client phone of up to 50 staff tasks in one read. Decides by calling staff_task_context and staff_task_lead_context per task, so authorization is exactly theirs; a task they refuse has no entry.';

COMMIT;
