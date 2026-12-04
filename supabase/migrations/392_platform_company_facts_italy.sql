-- 392: «Факты компании» по Италии для агента «Куратор Европа».
--
-- Решение владельца 04.12.2026: собрать агента «Куратор Европа» по двум документам куратора по Италии — «Регламент отдела
-- продаж: Италия» (01.10.2026, набор на сентябрь 2027) и «SOP куратора: Италия» (22.10.2026). Инструкция агента
-- (`src/content/ai-agents/curator-eu/*.md`) хранит только порядок работы; даты набора, сроки и суммы по правилу 381 живут в
-- `platform_private.company_facts` и доходят до агента через `get_company_facts` (`calendar.it.`, `process.it.`, `visa.it.`,
-- `exam.it.`, `docs.it.`, `arrival.it.`, `promise.it.`). Правят их потом на экране «Настройки → Факты», без кода.
--
-- Forward-only. Новый объект: закрытый помощник `platform_private.company_facts_seed_it(организация)` (SECURITY DEFINER,
-- пустой search_path, EXECUTE никому, как `company_facts_seed` из 381): 15 фактов, `source = 'owner'`, `source_ref` называет
-- документ, идемпотентно (`ON CONFLICT DO NOTHING`: уже заведённую на экране тему не трогает). Применён к каждой организации.
-- Таблица, права, функции экрана и инструмента не меняются. Контактов, адресов, телефонов и ссылок в текстах нет: их знает
-- куратор. Сроки годности: суммы до 2027-06-30, сроки набора и порядок до 2027-10-31, обещания без срока (как promise.* в 381).
--
-- Порядок выката: миграция может идти до или после приложения; без неё агент получает пустой ответ фактов и по инструкции
-- спрашивает куратора. Повторный запуск: a392_already_applied (55000). Хук набора в
-- `scripts/test-runners/test-postgres-authorization.sh` привязан к имени файла.

BEGIN;

DO $a392_guard$
BEGIN
  IF to_regclass('platform_private.company_facts') IS NULL
    OR to_regprocedure('platform_private.company_facts_seed(uuid)') IS NULL THEN
    RAISE EXCEPTION 'a392_company_facts_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.company_facts_seed_it(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a392_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a392_guard$;

CREATE FUNCTION platform_private.company_facts_seed_it(p_organization_id UUID)
RETURNS INTEGER LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_inserted INTEGER;
BEGIN
  INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, source_ref,
    verified_at, valid_until, status)
  SELECT p_organization_id, s.topic, s.statement_ru, s.audience, 'owner', s.source_ref,
    s.verified_at, s.valid_until, 'active'
  FROM jsonb_to_recordset($seed$[
  {"topic":"calendar.it.intake_2027.documents_deadline","audience":"client","source_ref":"Регламент отдела продаж: Италия, раздел 04","verified_at":"2026-10-01","valid_until":"2027-10-31","statement_ru":"Италия, набор на сентябрь 2027: основной пакет документов нужно собрать до 20 января 2027 года. После этой даты возможность подачи зависит от дедлайнов конкретных университетов и решается только после согласования с куратором."},
  {"topic":"calendar.it.intake_2027.sales_windows","audience":"internal","source_ref":"Регламент отдела продаж: Италия, раздел 04","verified_at":"2026-10-01","valid_until":"2027-10-31","statement_ru":"Италия, набор на сентябрь 2027, когда клиент обращается: сентябрь–ноябрь 2026 — оптимально, есть время на выбор вузов, документы и вступительные требования; декабрь 2026 — оптимально или допустимо, часть ранних дедлайнов приближается; до 20 января 2027 — ключевой срок, основной пакет собран; после 20 января 2027 — только после согласования с куратором; февраль–апрель 2027 — ограниченно, вузы, где приём ещё открыт; апрель–май 2027 — поздний этап, внимание на DSU и документы для визы; июль–август 2027 — визовый этап (DDV, запись, подготовка к подаче); после августа 2027 — только после согласования. Позднему клиенту не обещать, что весь процесс успеем."},
  {"topic":"calendar.it.intake_2027.dsu","audience":"client","source_ref":"Регламент отдела продаж: Италия, раздел 05, этап 3","verified_at":"2026-10-01","valid_until":"2027-10-31","statement_ru":"Региональная стипендия DSU (Италия, набор 2027): консультацию куратор EVO проводит в мае–июне 2027. Семья заранее готовит документы о доходах, составе семьи, финансовом положении и имуществе по требованиям региона. Некоторые регионы требуют загрузить сканы уже до конца июня 2027, поэтому к этому сроку документы должны быть легализованы и переведены. Решение принимает региональный орган, EVO его не гарантирует."},
  {"topic":"process.it.university_review","audience":"client","source_ref":"Регламент отдела продаж: Италия, раздел 05, этап 2","verified_at":"2026-10-01","valid_until":"2027-10-31","statement_ru":"Подача в университеты Италии идёт с января по дедлайнам выбранных вузов. В зависимости от программы могут понадобиться сбор за заявку, вступительный тест, языковой сертификат, мотивационное письмо, дополнительные документы и собеседование. Рассмотрение документов университетом может занимать до 3–5 месяцев; точную дату решения EVO не обещает."},
  {"topic":"process.it.preenrollment","audience":"internal","source_ref":"SOP куратора: Италия, разделы 13–14","verified_at":"2026-10-22","valid_until":"2027-10-31","statement_ru":"Предзаявка (pre-enrollment) на Universitaly идёт после приглашения университета; ответ обычно в течение месяца. У Sapienza в отдельных случаях pre-enrollment не предоставляется: если приглашение есть и документы готовы, студент может сразу подаваться на DDV; такая подача платная, стоимость определяет консул (ориентировочно около 20 тысяч сомов)."},
  {"topic":"process.it.ddv","audience":"internal","source_ref":"SOP куратора: Италия, раздел 14","verified_at":"2026-10-22","valid_until":"2027-10-31","statement_ru":"DDV (признание образования): аттестат, диплом (если есть) и транскрипт (если требуется) апостилированы, переведены на итальянский и нотариально заверены. Студент лично подаёт их почётному консулу Италии в Бишкеке по предварительной записи (контакт у куратора). Ожидание ориентировочно 1,5–2 месяца, иногда дольше; конкретный срок студенту не обещать. Иногда DDV не нужен (европейский диплом или определённое зарубежное образование: диплом и аттестат): тогда документы подаются онлайн через CIMEA. Путь выбирает куратор после проверки случая студента."},
  {"topic":"visa.it.slot","audience":"internal","source_ref":"SOP куратора: Италия, раздел 15","verified_at":"2026-10-22","valid_until":"2027-10-31","statement_ru":"Студенческая виза Италии (D): куратор записывает и подаёт студента. Ориентир: дата подачи на DDV плюс примерно 2 месяца — ориентировочная дата визовой подачи. Слот в визовом центре VFS Global бронировать заранее, примерно за месяц до подачи, с учётом фактической готовности DDV и наличия мест."},
  {"topic":"visa.it.review_time","audience":"internal","source_ref":"SOP куратора: Италия, раздел 15; Регламент отдела продаж: Италия, раздел 05","verified_at":"2026-10-22","valid_until":"2027-10-31","statement_ru":"Срок рассмотрения студенческой визы Италии в документах EVO расходится: SOP куратора (22.10.2026) — от 2 недель до 60 дней; регламент продаж (01.10.2026) — 90–120 дней. Студенту конкретный срок не называть: «срок зависит от консульства»; ориентир по делу даёт куратор."},
  {"topic":"exam.it.cent_s","audience":"internal","source_ref":"SOP куратора: Италия, раздел 8","verified_at":"2026-10-22","valid_until":"2027-10-31","statement_ru":"CEnT-S (CISIA): минимальный проходной балл 50 из 55. Регистрацию сопровождает ассистент-партнёр EVO: куратор передаёт студенту контакт, студент сообщает, что он от EVO Admissions. Стоимость самого теста и услуги ассистента учитываются отдельно. Подтверждение записи и результат сохраняются в деле."},
  {"topic":"docs.it.apostille","audience":"internal","source_ref":"SOP куратора: Италия, раздел 7","verified_at":"2026-10-22","valid_until":"2027-06-30","statement_ru":"Апостиль на документы об образовании ставят в Министерстве юстиции Кыргызской Республики: от 1350 сомов, 2 рабочих дня (адрес у куратора)."},
  {"topic":"docs.it.translation","audience":"internal","source_ref":"SOP куратора: Италия, раздел 7","verified_at":"2026-10-22","valid_until":"2027-06-30","statement_ru":"Нотариальный перевод документов на итальянский можно сделать у партнёра EVO по переводам; для студентов EVO скидка 10 %. Название и адрес партнёра — у куратора."},
  {"topic":"docs.it.insurance","audience":"internal","source_ref":"SOP куратора: Италия, раздел 15","verified_at":"2026-10-22","valid_until":"2027-06-30","statement_ru":"Медицинскую страховку для визы Италии оформляет куратор EVO; ориентировочно 2000 сомов."},
  {"topic":"arrival.it.permesso","audience":"internal","source_ref":"SOP куратора: Италия, раздел 16","verified_at":"2026-10-22","valid_until":"2027-06-30","statement_ru":"Вид на жительство (Permesso di Soggiorno) после приезда в Италию: нужна гербовая марка за 16 евро (продаётся в табачной лавке); весь пакет обходится примерно в 100 евро. Финальный чек-лист документов для ВНЖ и для сдачи отпечатков пальцев куратор отправляет студенту."},
  {"topic":"promise.it.applications_by_evo","audience":"client","source_ref":"Регламент отдела продаж: Италия, разделы 01 и 05","verified_at":"2026-10-01","valid_until":null,"statement_ru":"Документы в университеты Италии подаёт сама EVO: куратор по документам студента. Решение о зачислении принимает университет, о стипендии DSU — региональный орган, о признании образования (DDV) и визе — консульство; EVO зачисление, конкретный университет, DSU, DDV, визу и их сроки не гарантирует."},
  {"topic":"promise.it.not_included","audience":"client","source_ref":"Регламент отдела продаж: Италия, раздел 03","verified_at":"2026-10-01","valid_until":null,"statement_ru":"Если договор не говорит иное, в услуги EVO по Италии не входят: гарантия поступления, DSU, визы и срока DDV; оплата обучения, визы, билетов, страховки, переводов, консульских и университетских сборов за счёт EVO; гарантированное общежитие; покупка SIM-карты, открытие банковского счёта и другие услуги за студента; сопровождение по всем учреждениям после приезда; учебные задания; поиск работы; перевод в другой университет; возврат оплаты при отказе университета, стипендиального органа или консульства сверх условий договора. На такую просьбу: «Эта услуга не входит в договор. Куратор даст инструкцию и объяснит порядок действий»."}
]$seed$::JSONB) AS s(topic TEXT, audience TEXT, source_ref TEXT,
    verified_at DATE, valid_until DATE, statement_ru TEXT)
  ON CONFLICT (organization_id, topic, audience) WHERE status = 'active' DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END
$$;

REVOKE ALL ON FUNCTION platform_private.company_facts_seed_it(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Посев каждой организации (идемпотентно).
SELECT platform_private.company_facts_seed_it(o.id) FROM platform.organizations o;

-- Проверка в конце: помощник закрыт, у каждой организации действует каждая тема Италии.
DO $a392_verify$
DECLARE f RECORD;
BEGIN
  SELECT p.oid, p.prosecdef, p.proconfig INTO f FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform_private.company_facts_seed_it(uuid)'::REGPROCEDURE;
  IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
    OR has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('authenticated', f.oid, 'EXECUTE')
    OR has_function_privilege('service_role', f.oid, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f.oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'a392_verify_function' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform.organizations o
      WHERE (SELECT count(DISTINCT (c.topic, c.audience)) FROM platform_private.company_facts c
        WHERE c.organization_id = o.id AND c.status = 'active'
          AND c.topic LIKE '%.it.%') < 15) THEN
    RAISE EXCEPTION 'a392_verify_seed' USING ERRCODE = '55000';
  END IF;
END
$a392_verify$;

COMMIT;
