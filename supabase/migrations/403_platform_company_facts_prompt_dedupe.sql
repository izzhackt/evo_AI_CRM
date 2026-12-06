-- 403: «Факты компании» забирают данные, которые оставались только в инструкциях кураторов Малайзии и Китая.
--
-- Решение владельца 07.12.2026: «убери дубли вузов из правил куратора Малайзии, в целом посмотри и убери дубли». Правило
-- 381 и CLAUDE.md (один источник правды): данные о вузах, документах и сроках живут в `platform_private.company_facts` и
-- доходят до агентов через `get_company_facts`, в инструкциях остаётся поведение. В `curator-my/rules.md` после 381 остались
-- подробности по университетам «в дополнение к фактам» (что INTI присылает с Offer Letter, вкладки портала UCSI, первое
-- сообщение для MMU, Acceptance и International Welfare у Sunway, страница паспорта для теста Taylor's, неподтверждённые
-- интейки и скидки), а в `curator-cn/rules.md` — семь пунктов проверки медицинской справки. Инструкции в этом же PR их
-- больше не держат, поэтому эта миграция дописывает их в действующие факты, ничего не теряя:
--   uni.my.inti, uni.my.sunway, uni.my.taylors, uni.my.mmu, uni.my.ucsi, uni.my.alfa, uni.my.subject_guide (internal, как
--   были) и docs.cn.medical (client, как был). Новых тем и новых аудиторий нет, цен и обещаний не добавлено.
--
-- Как пишется. Закрытый помощник `platform_private.company_facts_prompt_dedupe(организация)` (SECURITY DEFINER, пустой
-- search_path, EXECUTE никому) делает то же, что правка на экране «Настройки → Факты»: прежняя действующая строка темы
-- становится `retired`, новая `active` ссылается на неё (`supersedes_id`), сохраняет источник, аудиторию, переводы и дату
-- проверки (содержание из тех же утверждённых 23.10.2026 документов, заново не проверялось). Правит тему, только если её
-- действующий текст совпадает с посевом 381 слово в слово. Тему, которую уже переписали на экране, не трогает и пишет
-- WARNING `a403_fact_kept` (подробности тогда добавляют руками); снятую или не заведённую тему не создаёт заново. Повтор по
-- уже обновлённой теме ничего не делает. Применён к каждой организации. На проде 07.12.2026 все восемь тем совпадают с
-- посевом (проверено чтением).
--
-- Порядок выката: миграция может идти до или после приложения. Если выкатить приложение без неё, агенты Малайзии и Китая
-- не увидят этих подробностей, пока она не применена. Агенты получают новые инструкции автоматической синхронизацией после
-- выпуска. Повторный запуск: a403_already_applied (55000).

BEGIN;

DO $a403_guard$
BEGIN
  IF to_regclass('platform_private.company_facts') IS NULL THEN
    RAISE EXCEPTION 'a403_company_facts_missing' USING ERRCODE = '55000';
  END IF;
  -- 396 убрал срок годности; эта миграция пишет факты без него.
  IF EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'platform_private' AND table_name = 'company_facts' AND column_name = 'valid_until') THEN
    RAISE EXCEPTION 'a403_company_facts_pre_396' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.company_facts_prompt_dedupe(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a403_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a403_guard$;

-- Новые версии фактов. `previous_ru` — текст посева 381, по нему узнаётся, что тему не правили на экране.
CREATE FUNCTION platform_private.company_facts_prompt_dedupe_rows()
RETURNS TABLE (topic TEXT, audience TEXT, source_ref TEXT, previous_ru TEXT, statement_ru TEXT)
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.topic, s.audience, s.source_ref, s.previous_ru, s.statement_ru
  FROM jsonb_to_recordset($seed$[
  {"topic": "uni.my.inti", "audience": "internal", "source_ref": "src/content/ai-agents/curator-my/rules.md#Каналы подачи по университетам; дополнено из инструкции 07.12.2026", "previous_ru": "INTI: сначала транскрипт или аттестат, затем Eligibility Letter, структура сборов и брошюра; потом полный пакет (паспорт, фото, заверенные копии аттестата, английский, Application Form от INTI, HDF, платёж сбора за подачу). INTI выдаёт Offer Letter, студент подписывает его и форму политики сборов. После eVAL: авансовый платёж; SEV за 1 месяц до прилёта; отправка SEV в INTI; билет не позже чем за 5 дней до прилёта; номер WhatsApp студента; MDAC за 3 дня до прилёта. Порядок «SEV, затем билет» в регламенте записан наоборот общему порядку: уточнять у сотрудника. Платёж с кодом назначения «услуги образования»: точный код уточнять.", "statement_ru": "INTI: сначала транскрипт или аттестат, затем Eligibility Letter, структура сборов и брошюра; потом полный пакет (паспорт, фото, заверенные копии аттестата или транскрипта — Certified True Copy, английский, Application Form от INTI, HDF, платёж сбора за подачу). После полного пакета INTI выдаёт Offer Letter, письмо о начале пути студента, квитанцию визового платежа и форму политики сборов; студент подписывает Offer Letter и форму политики сборов. Затем визовый процесс и eVAL. После eVAL: авансовый платёж; SEV за 1 месяц до прилёта; отправка SEV в INTI; билет не позже чем за 5 дней до прилёта; номер WhatsApp студента; MDAC за 3 дня до прилёта; в чек-листе после eVAL есть ещё форма INTI. Порядок «SEV, затем билет» в регламенте записан наоборот общему порядку: уточнять у сотрудника. Платёж с кодом назначения «услуги образования»: точный код уточнять."},
  {"topic": "uni.my.sunway", "audience": "internal", "source_ref": "src/content/ai-agents/curator-my/rules.md#Каналы подачи по университетам; дополнено из инструкции 07.12.2026", "previous_ru": "Sunway: Eligibility Check бесплатный, по письму. Затем Application Form онлайн (отдельные формы для колледжа, университета и магистратуры), HDF, паспорт, фото, аттестат. Offer Letter приходит в течение 3-5 рабочих дней после полного пакета и платежей. Визовая заявка начинается за 3 месяца до интейка, процесс 6-8 недель. Платить только напрямую в университет, переводы третьих лиц запрещены. Общежитие через портал Sunway. Перед вылетом не менее чем за 1 неделю уведомить International Welfare и Residence team. После прилёта явиться в International Office на следующий рабочий день с паспортом.", "statement_ru": "Sunway: Eligibility Check бесплатный, по письму: страница паспорта, высшее достижение, английский, желаемая программа. Затем Application Form онлайн (отдельные формы для колледжа, университета и магистратуры), HDF, паспорт, фото, аттестат. Offer Letter приходит в течение 3-5 рабочих дней после полного пакета и платежей; после него студент подписывает Acceptance. Визовая заявка начинается за 3 месяца до интейка, процесс 6-8 недель. Платить только напрямую в университет, переводы третьих лиц запрещены. Общежитие бронируется через портал Sunway с указанием e-mail агентства. Перед вылетом: подать SEV, не менее чем за 1 неделю уведомить International Welfare (служба встречи в аэропорту) и Residence team, внести авансовый платёж. После прилёта явиться в International Office на следующий рабочий день (в будни, в рабочее время) с паспортом."},
  {"topic": "uni.my.taylors", "audience": "internal", "source_ref": "src/content/ai-agents/curator-my/rules.md#Каналы подачи по университетам; дополнено из инструкции 07.12.2026", "previous_ru": "Taylor's: документы отправляются куратору по приёму, университет проверяет соответствие. При необходимости английский вступительный тест: слоты ограничены, участие подтвердить минимум за сутки до слота, иначе слот сдвигается на неделю. Сбор оплачивается до зачисления через платёжный сервис университета. Полный пакет, HDF и affidavit загружаются в TOPAS, после чего приходит номер заявки, затем EMGS. MDAC обязательно с PIN. Перед прилётом форма прилёта и письмо в службу встречи в аэропорту.", "statement_ru": "Taylor's: документы отправляются куратору по приёму, университет проверяет соответствие и подтверждает программу. При необходимости английский вступительный тест: для него нужна страница паспорта; слоты ограничены, участие подтвердить минимум за сутки до слота, иначе слот сдвигается на неделю. Сбор оплачивается до зачисления через платёжный сервис университета. Полный пакет, HDF и affidavit загружаются в TOPAS, после чего приходит номер заявки, затем EMGS. MDAC обязательно с PIN. Перед прилётом подтвердить время прилёта: форма прилёта и письмо в службу встречи в аэропорту. Не подтверждены: интейки Taylor's, цены бакалавриата и скидка в зависимости от среднего балла при переходе с Foundation (порог и формула): уточнять у сотрудника."},
  {"topic": "uni.my.mmu", "audience": "internal", "source_ref": "src/content/ai-agents/curator-my/rules.md#Каналы подачи по университетам; дополнено из инструкции 07.12.2026", "previous_ru": "MMU: заявку подаёт сотрудник через агентский портал университета. Если студент подал сам до EVO, заявка числится individual: студент пишет в MMU со своей почты и прикладывает скриншот первого сообщения в EVO. В личных данных обязательно заполнить религию, инвалидность и домашний адрес, иначе заявка висит как incomplete. После Offer Letter для визовой заявки: квитанция первоначального платежа, HDF, копия паспорта (все страницы, срок больше 18 месяцев), академические документы, фото 4.5x3.5 см, affidavit только при расхождении имени или даты рождения. Платёж в EMGS отражается через 14 рабочих дней; квитанцию отправить в MMU. Duolingo не принимается: без IELTS или TOEFL может потребоваться подготовительная программа английского (EPP). Статус агентского соглашения и платежи визового этапа не подтверждены.", "statement_ru": "MMU: заявку подаёт сотрудник через агентский портал университета. При открытии дела выяснить, не подавал ли студент в MMU сам. Если подал сам до EVO, заявка числится individual: студент пишет в MMU со своей почты и прикладывает скриншот именно первого сообщения в EVO, где видно, когда он впервые обратился; более поздняя переписка не принимается. В личных данных обязательно заполнить религию, инвалидность и домашний адрес, иначе заявка висит как incomplete. После Offer Letter для визовой заявки: квитанция первоначального платежа, HDF, копия паспорта (все страницы, срок больше 18 месяцев, без пальцев в кадре), академические документы, фото 4.5x3.5 см, affidavit только при расхождении имени или даты рождения; в визовой заявке указывается страна подачи SEV. Платёж в EMGS отражается через 14 рабочих дней; квитанцию отправить в MMU. Duolingo не принимается: без IELTS или TOEFL может потребоваться подготовительная программа английского (EPP), её и тест проходят после регистрации. Не подтверждены: статус агентского соглашения и требования к числу зачислений, отдельный платёж на визовом этапе и его связь с разовыми сборами."},
  {"topic": "uni.my.ucsi", "audience": "internal", "source_ref": "src/content/ai-agents/curator-my/rules.md#Каналы подачи по университетам; дополнено из инструкции 07.12.2026", "previous_ru": "UCSI: первичный пакет (транскрипт, аттестат, паспорт, английский) отправляется куратору университета и дублируется в WhatsApp. UCSI присылает Eligibility Letter и расчёт; возможна заявка на грант университета (Trust Scholarship): условия и процент уточнять в базе знаний, ничего не обещать. Регистрацию студента в портале делает сотрудник через агентский аккаунт (6 вкладок). Только после оплаты выдаётся Offer Letter и начинается визовый процесс на 1-1,5 месяца. Возврат при ситуации «оплатили, а предложения нет» в регламенте не указан: возврат не обещать.", "statement_ru": "UCSI: первичный пакет (транскрипт, аттестат, паспорт, английский) отправляется куратору университета и дублируется в WhatsApp. UCSI присылает Eligibility Letter и расчёт; возможна заявка на грант университета (Trust Scholarship): условия и процент уточнять в базе знаний, ничего не обещать. Регистрацию студента в портале делает сотрудник через агентский аккаунт, 6 вкладок: личные данные и программа; данные родителей или опекуна; результаты школы; документы (паспорт обязателен для старта, остальное можно догрузить позже); подтверждение правил; онлайн-оплата заявки. Только после оплаты выдаётся Offer Letter и начинается визовый процесс на 1-1,5 месяца. Возврат при ситуации «оплатили, а предложения нет» в регламенте не указан: возврат не обещать."},
  {"topic": "uni.my.alfa", "audience": "internal", "source_ref": "src/content/ai-agents/curator-my/rules.md#Каналы подачи по университетам; дополнено из инструкции 07.12.2026", "previous_ru": "Alfa (AUC): заявка по e-mail, Application Form запрашивается у университета; форма редакции 2018 года требует физических заверенных копий (две копии паспорта и академических документов, две копии свидетельства об окончании школы, 8 фото), для дизайнерских программ рисунок карандашом на листе A4. Первый платёж по телеграфному переводу. Для Foundation сертификат английского не требовался на момент запроса. Условия оплаты и интейки уточнять у сотрудника.", "statement_ru": "Alfa (AUC): заявка по e-mail, Application Form запрашивается у университета; форма редакции 2018 года требует физических заверенных копий (две копии паспорта и академических документов, две копии свидетельства об окончании школы, 8 фото), для дизайнерских программ рисунок карандашом на листе A4. Первый платёж по телеграфному переводу. Для Foundation сертификат английского не требовался на момент запроса, но требования зависят от программы. Условия оплаты и интейки уточнять у сотрудника."},
  {"topic": "uni.my.subject_guide", "audience": "internal", "source_ref": "src/content/ai-agents/curator-my/rules.md#Каналы подачи по университетам; дополнено из инструкции 07.12.2026", "previous_ru": "Ориентиры из регламента (проверять в каталоге и базе знаний; подбор делает менеджер): IT: INTI, APU, MMU, UCSI, Sunway, Alfa; инженерия: APU, Taylor's, MMU; биотехнологии и науки о жизни: UCSI; гостеприимство: Sunway, APU; архитектура и дизайн: APU, Alfa, UCSI; психология: APU, MMU; актуарные науки: UCSI, APU; программа 2+2 с переводом в США: INTI. Общежитие университета: Sunway и APU; гибкая дата старта: INTI.", "statement_ru": "Ориентиры из регламента (проверять в каталоге и базе знаний; подбор делает менеджер): бизнес и менеджмент есть почти во всех университетах; IT: INTI, APU, MMU, UCSI, Sunway, Alfa; инженерия: APU, Taylor's, MMU; биотехнологии и науки о жизни: UCSI; гостеприимство: Sunway, APU; архитектура и дизайн: APU, Alfa, UCSI; психология: APU, MMU; актуарные науки: UCSI, APU; программа 2+2 с переводом в США: INTI. Общежитие университета: Sunway и APU; гибкая дата старта: INTI."},
  {"topic": "docs.cn.medical", "audience": "client", "source_ref": "src/content/ai-agents/curator-cn/rules.md#Документы; дополнено из инструкции 07.12.2026", "previous_ru": "Медицинская справка на бланке Foreigner Physical Examination Form, строго по образцу. Анализы сдаются утром натощак: общий анализ крови, ВИЧ, группа крови, флюорография (снимок хранит студент); врач может назначить дополнительное. На готовой справке: имя латиницей и дата рождения как в паспорте, фото с печатью, заключение «Healthy», подпись врача, дата и печать. Срок действия справки не подтверждён.", "statement_ru": "Медицинская справка на бланке Foreigner Physical Examination Form, строго по образцу. Анализы сдаются утром натощак: общий анализ крови, ВИЧ, группа крови, флюорография (снимок хранит студент); врач может назначить дополнительное. Готовую справку проверить по семи пунктам: имя латиницей и дата рождения как в паспорте; фото вклеено и скреплено печатью; на каждый вопрос о болезнях отмечено «No» или «Yes», пустых строк нет; заполнены рост, вес, давление, зрение и все органы, рентген и ЭКГ; указаны номер и дата справки на ВИЧ и результат на сифилис; внизу заключение «Healthy»; подпись врача, дата и печать. Срок действия справки не подтверждён."}
]$seed$::JSONB) AS s(topic TEXT, audience TEXT, source_ref TEXT, previous_ru TEXT, statement_ru TEXT)
$$;

CREATE FUNCTION platform_private.company_facts_prompt_dedupe(p_organization_id UUID)
RETURNS INTEGER LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r RECORD;
  cur platform_private.company_facts;
  v_done INTEGER := 0;
BEGIN
  FOR r IN SELECT * FROM platform_private.company_facts_prompt_dedupe_rows() LOOP
    SELECT * INTO cur FROM platform_private.company_facts f
      WHERE f.organization_id = p_organization_id AND f.topic = r.topic AND f.audience = r.audience AND f.status = 'active'
      FOR UPDATE;
    -- Темы нет (снята на экране или не заводилась): не создаём.
    IF NOT FOUND THEN CONTINUE; END IF;
    -- Уже новая версия: повтор ничего не делает.
    IF cur.statement_ru = r.statement_ru THEN CONTINUE; END IF;
    -- Текст переписали на экране: правка сотрудника главнее, подробности добавляют руками.
    IF cur.statement_ru IS DISTINCT FROM r.previous_ru THEN
      RAISE WARNING 'a403_fact_kept: topic % of organization % was edited on the facts screen, add the moved details by hand',
        r.topic, p_organization_id;
      CONTINUE;
    END IF;
    UPDATE platform_private.company_facts f SET status = 'retired', updated_at = clock_timestamp() WHERE f.id = cur.id;
    INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, statement_ky, statement_en, audience,
      source, source_ref, verified_at, supersedes_id, verified_by_membership_id, status)
    VALUES (p_organization_id, cur.topic, r.statement_ru, cur.statement_ky, cur.statement_en, cur.audience,
      cur.source, r.source_ref, cur.verified_at, cur.id, cur.verified_by_membership_id, 'active');
    v_done := v_done + 1;
  END LOOP;
  RETURN v_done;
END
$$;

REVOKE ALL ON FUNCTION platform_private.company_facts_prompt_dedupe_rows()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform_private.company_facts_prompt_dedupe(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Каждая организация (идемпотентно).
SELECT platform_private.company_facts_prompt_dedupe(o.id) FROM platform.organizations o;

-- Проверка в конце: помощники закрыты; ни у одной организации не осталось действующей темы с прежним текстом посева.
DO $a403_verify$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid, p.prosecdef, p.proconfig FROM pg_catalog.pg_proc p
      WHERE p.oid IN ('platform_private.company_facts_prompt_dedupe(uuid)'::REGPROCEDURE,
        'platform_private.company_facts_prompt_dedupe_rows()'::REGPROCEDURE) LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('authenticated', f.oid, 'EXECUTE')
      OR has_function_privilege('service_role', f.oid, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'a403_verify_function' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM platform_private.company_facts c
      JOIN platform_private.company_facts_prompt_dedupe_rows() r
        ON r.topic = c.topic AND r.audience = c.audience AND r.previous_ru = c.statement_ru
      WHERE c.status = 'active') THEN
    RAISE EXCEPTION 'a403_verify_moved' USING ERRCODE = '55000';
  END IF;
END
$a403_verify$;

COMMIT;
