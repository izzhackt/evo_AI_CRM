-- 488: заявка с формы сайта создаёт лид без ответственного (28.12.2026).
--
-- Было: `platform.receive_website_lead` (170 … 303) сразу ставила ответственным сотрудника из настройки приёмника
-- (`EVO_WEBSITE_INTAKE_OWNER_MEMBERSHIP_ID`). Лид с ответственным считается разобранным, поэтому заявка с сайта никогда
-- не попадала в «Ждут разбора» «Заявок» и в «Сегодня», и о ней никто не узнавал.
--
-- Стало: новый лид с сайта — без ответственного, как лид из чата (456, 470, 472): он ждёт, пока его возьмут или назначат.
-- Меняется один аргумент в текущем теле функции, самопроверяемой заменой (как 377): кусок текста должен найтись ровно один
-- раз, иначе миграция падает. Прежними остаются подпись функции, права, проверка сотрудника из настройки, повтор с тем же
-- номером (заявка присоединяется к открытому лиду, ответственный у него не меняется), пределы частоты и согласие.
-- Уже созданные лиды миграция не трогает.

DO $intake$
DECLARE body TEXT;
  f CONSTANT REGPROCEDURE := to_regprocedure(
    'platform.receive_website_lead(uuid,uuid,uuid,text,text,integer,text,text,boolean,text,jsonb,jsonb)');
  was CONSTANT TEXT := 'create_or_link_lead(p_organization_id,resolved_client,p_owner_membership_id,';
  becomes CONSTANT TEXT := 'create_or_link_lead(p_organization_id,resolved_client,NULL,';
BEGIN
  IF f IS NULL THEN RAISE EXCEPTION 'website_lead_unassigned_source_missing'; END IF;
  body := pg_get_functiondef(f);
  IF (length(body) - length(replace(body, was, ''))) / length(was) <> 1 THEN
    RAISE EXCEPTION 'website_lead_unassigned_anchor_drift';
  END IF;
  EXECUTE replace(body, was, becomes);
END
$intake$;

-- Самопроверка: осанка функции прежняя — вызывает только service_role.
DO $verify$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
  f CONSTANT REGPROCEDURE :=
    'platform.receive_website_lead(uuid,uuid,uuid,text,text,integer,text,text,boolean,text,jsonb,jsonb)'::REGPROCEDURE;
BEGIN
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = f;
  IF NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
    OR pg_get_userbyid(p.proowner) <> 'postgres'
    OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
    OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
    OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'website_lead_unassigned_posture' USING ERRCODE = '55000';
  END IF;
END
$verify$;

NOTIFY pgrst, 'reload schema';
