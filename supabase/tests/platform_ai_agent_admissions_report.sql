\set ON_ERROR_STOP on
-- Boundary suite for «Отчёт ОЗО»: инструмент admissions_report (функция platform.ai_agent_tool_admissions_report_v1).
-- Runs on the real chain right after its migration inside one transaction that is rolled back. Synthetic data only; no
-- provider, no real person, no production action.
--
-- Proves:
--  1. права в базе: только агент «director» и только service_role; другой включённый агент — forbidden, выключенный
--     «director» — agent_disabled, authenticated не может вызвать функцию, помощники не выданы никому; чужая организация
--     ничего не видит из этой; пока открыт запуск по заявке сайта или сообщению клиента, отчёта нет;
--  2. числа на заранее посчитанном наборе дел: этапы, застрявшие, документы (без удалённых, неразобранный импорт
--     отдельно), сроки, заявки и ответы, визы, портал, движение за период и за предыдущий, кураторы;
--  3. действием сотрудника не считаются: действия самого студента, чтения, деньги и смена куратора;
--  4. фильтры по направлению, стране и куратору; неверный период — invalid_arguments.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
-- The disposable chain's stand-in for auth.users has no last_sign_in_at (as in the 388 suite); Supabase has it.
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;
\echo ADMISSIONS_REPORT_SUITE_START

CREATE FUNCTION pg_temp.ar_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.ar_today() RETURNS DATE LANGUAGE SQL STABLE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE
$$;
CREATE FUNCTION pg_temp.ar_ago(n INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL STABLE AS $$
  SELECT clock_timestamp() - make_interval(days => n)
$$;
CREATE FUNCTION pg_temp.ar_eq(actual JSONB, expected JSONB, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'ADMISSIONS_REPORT %: got %, expected %', label, actual, expected;
  END IF;
END
$$;
CREATE FUNCTION pg_temp.ar_call(p_org INTEGER, p_agent TEXT, p_args JSONB DEFAULT '{}'::JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_org UUID := pg_temp.ar_id(p_org);
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  BEGIN
    result := platform.ai_agent_tool_admissions_report_v1(v_org, p_agent, p_args);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN result;
END
$$;

-- ---------------------------------------------------------------------------
-- Люди. Организация 1: 1 админ, 2 куратор А, 3 куратор Б, 4 продажи, 5–7 студенты с порталом. Организация 2: 8 админ.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE ar_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN, name TEXT);
INSERT INTO ar_actors VALUES
  (1, 1, 'admin', TRUE, 'Админ Пробный'), (2, 1, 'curator', FALSE, 'Айгуль Тестова'), (3, 1, 'curator', FALSE, 'Данияр Пробный'),
  (4, 1, 'sales', FALSE, 'Продавец Тестовый'), (5, 1, 'student', FALSE, 'Алия Примерова'), (6, 1, 'student', FALSE, 'Бек Учебный'),
  (7, 1, 'student', FALSE, 'Гульнара Образцова'), (8, 2, 'admin', TRUE, 'Чужой Админ');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.ar_id(1), 'AR Fictional organization', 'active'), (pg_temp.ar_id(2), 'AR Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.ar_id(100 + n), 'ar-' || n || '@example.invalid', '{}'::JSONB FROM ar_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.ar_id(200 + n), pg_temp.ar_id(100 + n), name, 'active', 1 FROM ar_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.ar_id(300 + a.n), pg_temp.ar_id(a.org), pg_temp.ar_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin
  FROM ar_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.ar_id(401), pg_temp.ar_id(1), 'organization', pg_temp.ar_id(1), 1),
  (pg_temp.ar_id(402), pg_temp.ar_id(2), 'organization', pg_temp.ar_id(2), 1);
SELECT platform_private.ai_agents_ensure_rows(pg_temp.ar_id(1));
SELECT platform_private.ai_agents_ensure_rows(pg_temp.ar_id(2));
-- «director» включён только в организации 1; куратор-агент включён, чтобы отказ был именно по праву.
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.ar_id(1) AND key IN ('director', 'curator-my');

SET LOCAL session_replication_role = replica;

UPDATE auth.users SET last_sign_in_at = pg_temp.ar_ago(2) WHERE id = pg_temp.ar_id(105);
UPDATE auth.users SET last_sign_in_at = pg_temp.ar_ago(20) WHERE id = pg_temp.ar_id(107);

-- ---------------------------------------------------------------------------
-- Дела. 701 CN А документы · 702 MY А виза без визового дела · 703 CN Б готово к подаче · 704 Италия Б ждём ответ ·
-- 705 MY А новое, ничего не записано · 706 CN закрыто «Поступил» · 707 ожидает передачи (добавлен напрямую) ·
-- 708 CN А скрыто с доски · 709 чужая организация · 710 CN «ожидает» без продажи (самостоятельная регистрация).
-- ---------------------------------------------------------------------------
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, state, handoff_at, current_scope_id, current_scope_version,
  admissions_direction, pipeline_stage, portal_activated_at, next_action, pipeline_hidden_at, created_at, updated_at, closed_at)
VALUES
  (pg_temp.ar_id(701), pg_temp.ar_id(1), pg_temp.ar_id(305), pg_temp.ar_id(304), pg_temp.ar_id(302), 'ar-701', 'Алия Примерова', 'China', 'bachelor',
    'active', pg_temp.ar_ago(60), pg_temp.ar_id(401), 1, 'CN', 'documents', pg_temp.ar_ago(50), 'Проверить переводы', NULL, pg_temp.ar_ago(60), pg_temp.ar_ago(1), NULL),
  (pg_temp.ar_id(702), pg_temp.ar_id(1), pg_temp.ar_id(306), pg_temp.ar_id(304), pg_temp.ar_id(302), 'ar-702', 'Бек Учебный', 'MY', 'bachelor',
    'active', pg_temp.ar_ago(90), pg_temp.ar_id(401), 1, 'MY', 'visa', pg_temp.ar_ago(80), NULL, NULL, pg_temp.ar_ago(90), pg_temp.ar_ago(1), NULL),
  (pg_temp.ar_id(703), pg_temp.ar_id(1), NULL, pg_temp.ar_id(304), pg_temp.ar_id(303), 'ar-703', 'Жанна Выдуманная', 'CN', 'master',
    'active', pg_temp.ar_ago(31), pg_temp.ar_id(401), 1, 'CN', 'ready_to_submit', NULL, 'Отправить пакет', NULL, pg_temp.ar_ago(31), pg_temp.ar_ago(31), NULL),
  (pg_temp.ar_id(704), pg_temp.ar_id(1), pg_temp.ar_id(307), pg_temp.ar_id(304), pg_temp.ar_id(303), 'ar-704', 'Гульнара Образцова', 'IT', 'master',
    'active', pg_temp.ar_ago(100), pg_temp.ar_id(401), 1, 'EUROPE', 'awaiting_decision', pg_temp.ar_ago(95), 'Ждём ответ', NULL, pg_temp.ar_ago(100), pg_temp.ar_ago(1), NULL),
  (pg_temp.ar_id(705), pg_temp.ar_id(1), NULL, pg_temp.ar_id(304), pg_temp.ar_id(302), 'ar-705', 'Нурлан Черновой', 'Малайзия', 'bachelor',
    'active', pg_temp.ar_ago(5), pg_temp.ar_id(401), 1, 'MY', 'new', NULL, NULL, NULL, pg_temp.ar_ago(5), pg_temp.ar_ago(5), NULL),
  (pg_temp.ar_id(706), pg_temp.ar_id(1), NULL, pg_temp.ar_id(304), pg_temp.ar_id(302), 'ar-706', 'Закрытый Пример', 'CN', 'bachelor',
    'closed', pg_temp.ar_ago(200), pg_temp.ar_id(401), 1, 'CN', 'arrived', NULL, NULL, NULL, pg_temp.ar_ago(200), pg_temp.ar_ago(2), pg_temp.ar_ago(2)),
  (pg_temp.ar_id(707), pg_temp.ar_id(1), NULL, pg_temp.ar_id(304), NULL, 'ar-707', 'Ожидающий Передачи', 'MY', 'bachelor',
    'pending', NULL, pg_temp.ar_id(401), 1, 'MY', 'new', NULL, NULL, NULL, pg_temp.ar_ago(40), pg_temp.ar_ago(40), NULL),
  (pg_temp.ar_id(708), pg_temp.ar_id(1), NULL, pg_temp.ar_id(304), pg_temp.ar_id(302), 'ar-708', 'Скрытый Пример', 'CN', 'bachelor',
    'active', pg_temp.ar_ago(3), pg_temp.ar_id(401), 1, 'CN', 'documents', NULL, 'Написать семье', pg_temp.ar_ago(1), pg_temp.ar_ago(3), pg_temp.ar_ago(1), NULL),
  (pg_temp.ar_id(709), pg_temp.ar_id(2), NULL, pg_temp.ar_id(308), pg_temp.ar_id(308), 'ar-709', 'Чужой Студент', 'MY', 'bachelor',
    'active', pg_temp.ar_ago(10), pg_temp.ar_id(402), 1, 'MY', 'documents', NULL, NULL, NULL, pg_temp.ar_ago(10), pg_temp.ar_ago(10), NULL),
  (pg_temp.ar_id(710), pg_temp.ar_id(1), NULL, pg_temp.ar_id(304), NULL, 'ar-710', 'Самостоятельная Регистрация', 'CN', 'bachelor',
    'pending', NULL, pg_temp.ar_id(401), 1, 'CN', 'new', NULL, NULL, NULL, pg_temp.ar_ago(12), pg_temp.ar_ago(12), NULL);

-- CRM отмечает «нужен куратор» (450) дело с продажей или прямо добавленного студента: таково 707, а 710 — нет.
UPDATE platform.student_cases SET canonical_lead_id = pg_temp.ar_id(2401), source_key = 'admissions-direct:' || pg_temp.ar_id(2401)
WHERE id = pg_temp.ar_id(707);
INSERT INTO platform_private.admissions_direct_case_receipts (request_id, organization_id, actor_membership_id, fingerprint,
  student_case_id, client_id, lead_id, receipt)
VALUES (pg_temp.ar_id(2402), pg_temp.ar_id(1), pg_temp.ar_id(302), repeat('a', 32), pg_temp.ar_id(707), pg_temp.ar_id(2403),
  pg_temp.ar_id(2401), '{}'::JSONB);

INSERT INTO platform.case_chat_threads (organization_id, student_case_id, await_state, last_message_at) VALUES
  (pg_temp.ar_id(1), pg_temp.ar_id(701), 'needs_reply', pg_temp.ar_ago(1)),
  (pg_temp.ar_id(1), pg_temp.ar_id(704), 'needs_reply', pg_temp.ar_ago(5));
-- «Нужен ответ», поставленный сотрудником без единого сообщения: ждёт с дня отметки.
INSERT INTO platform.case_chat_threads (organization_id, student_case_id, await_state, await_set_by_membership_id, await_set_at)
VALUES (pg_temp.ar_id(1), pg_temp.ar_id(702), 'needs_reply', pg_temp.ar_id(302), pg_temp.ar_ago(3));

-- ---------------------------------------------------------------------------
-- Документы. 701: принят, на исправлении (файл от студента 3 дня назад), не загружен, ждёт проверки (10 дней),
-- неразобранный импорт ждёт (15 дней), удалённый пункт (не считается). 703: два не загружены. 704: принят (загрузил
-- куратор 1 день назад) и не загружен со сроком через 2 дня.
-- ---------------------------------------------------------------------------
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label, group_label,
  intent_kind, deadline, current_version_id, current_version_no, removed_at, created_at)
VALUES
  (pg_temp.ar_id(1301), pg_temp.ar_id(1), pg_temp.ar_id(701), 'approved', pg_temp.ar_id(302), 'Паспорт', 'Личные', 'custom', NULL, pg_temp.ar_id(1401), 1, NULL, pg_temp.ar_ago(55)),
  (pg_temp.ar_id(1302), pg_temp.ar_id(1), pg_temp.ar_id(701), 'correction_required', pg_temp.ar_id(302), 'Аттестат', 'Учёба', 'custom', NULL, pg_temp.ar_id(1402), 1, NULL, pg_temp.ar_ago(55)),
  (pg_temp.ar_id(1303), pg_temp.ar_id(1), pg_temp.ar_id(701), 'required', pg_temp.ar_id(302), 'Фото', 'Личные', 'custom', NULL, NULL, NULL, NULL, pg_temp.ar_ago(55)),
  (pg_temp.ar_id(1304), pg_temp.ar_id(1), pg_temp.ar_id(701), 'submitted', pg_temp.ar_id(302), 'Справка', 'Учёба', 'custom', NULL, pg_temp.ar_id(1404), 1, NULL, pg_temp.ar_ago(55)),
  (pg_temp.ar_id(1305), pg_temp.ar_id(1), pg_temp.ar_id(701), 'submitted', pg_temp.ar_id(302), 'Файл из архива', 'Из amoCRM', 'custom', NULL, pg_temp.ar_id(1405), 1, NULL, pg_temp.ar_ago(55)),
  (pg_temp.ar_id(1306), pg_temp.ar_id(1), pg_temp.ar_id(701), 'required', pg_temp.ar_id(302), 'Убранный пункт', 'Личные', 'custom', TIMESTAMPTZ '2020-01-01 00:00:00+00', NULL, NULL, NULL, pg_temp.ar_ago(55)),
  (pg_temp.ar_id(1307), pg_temp.ar_id(1), pg_temp.ar_id(703), 'required', pg_temp.ar_id(303), 'Паспорт', 'Личные', 'custom', NULL, NULL, NULL, NULL, pg_temp.ar_ago(30)),
  (pg_temp.ar_id(1308), pg_temp.ar_id(1), pg_temp.ar_id(703), 'required', pg_temp.ar_id(303), 'Диплом', 'Учёба', 'custom', NULL, NULL, NULL, NULL, pg_temp.ar_ago(30)),
  (pg_temp.ar_id(1309), pg_temp.ar_id(1), pg_temp.ar_id(704), 'approved', pg_temp.ar_id(303), 'Паспорт', 'Личные', 'custom', NULL, pg_temp.ar_id(1409), 1, NULL, pg_temp.ar_ago(90)),
  (pg_temp.ar_id(1310), pg_temp.ar_id(1), pg_temp.ar_id(704), 'required', pg_temp.ar_id(303), 'Сертификат языка', 'Учёба', 'custom',
    ((pg_temp.ar_today() + 2)::TIMESTAMP + TIME '12:00') AT TIME ZONE 'Asia/Bishkek', NULL, NULL, NULL, pg_temp.ar_ago(90));
UPDATE platform.document_slots SET removed_at = pg_temp.ar_ago(30), removed_by_membership_id = pg_temp.ar_id(302),
  removal_reason = 'Синтетическое удаление' WHERE id = pg_temp.ar_id(1306);
-- Пункт для визы у дела в колонке «Виза».
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label, group_label,
  intent_kind, group_code, created_at)
VALUES (pg_temp.ar_id(1311), pg_temp.ar_id(1), pg_temp.ar_id(702), 'required', pg_temp.ar_id(302), 'Фото на визу', 'Для визы',
  'custom', 'visa', pg_temp.ar_ago(10));

INSERT INTO platform.document_versions (id, organization_id, student_case_id, document_slot_id, version_no, original_filename, declared_mime_type,
  byte_size, sha256_hex, ingest_evidence_ref, submitted_by_membership_id, created_at)
SELECT pg_temp.ar_id(v.id), pg_temp.ar_id(1), pg_temp.ar_id(v.case_no), pg_temp.ar_id(v.slot), 1, 'synthetic-' || v.id || '.pdf', 'application/pdf',
  1024, repeat('a', 64), 'ar-synthetic', pg_temp.ar_id(v.by_member), pg_temp.ar_ago(v.days)
FROM (VALUES (1401, 701, 1301, 305, 40), (1402, 701, 1302, 305, 3), (1404, 701, 1304, 305, 10), (1405, 701, 1305, 302, 15),
  (1409, 704, 1309, 303, 1), (1407, 703, 1307, 303, 1)) AS v(id, case_no, slot, by_member, days);

INSERT INTO platform.document_reviews (id, organization_id, student_case_id, document_slot_id, document_version_id, decision, reason,
  reviewer_membership_id, request_id, created_at)
VALUES
  (pg_temp.ar_id(1501), pg_temp.ar_id(1), pg_temp.ar_id(701), pg_temp.ar_id(1302), pg_temp.ar_id(1402), 'correction_required', 'Нечитаемый скан',
    pg_temp.ar_id(302), pg_temp.ar_id(1502), pg_temp.ar_ago(2)),
  (pg_temp.ar_id(1503), pg_temp.ar_id(1), pg_temp.ar_id(704), pg_temp.ar_id(1309), pg_temp.ar_id(1409), 'approved', NULL,
    pg_temp.ar_id(303), pg_temp.ar_id(1504), pg_temp.ar_ago(1)),
  -- Проверка в прошлом периоде: куратор А.
  (pg_temp.ar_id(1505), pg_temp.ar_id(1), pg_temp.ar_id(701), pg_temp.ar_id(1301), pg_temp.ar_id(1401), 'approved', NULL,
    pg_temp.ar_id(302), pg_temp.ar_id(1506), pg_temp.ar_ago(9));

-- ---------------------------------------------------------------------------
-- Заявки, визовое дело, задачи, заметка, переписка портала, закрытие.
-- ---------------------------------------------------------------------------
INSERT INTO platform.university_applications (id, organization_id, student_case_id, institution_name, program_name, status,
  latest_evidence_reference, created_by_membership_id, university_deadline_on, created_at)
VALUES
  (pg_temp.ar_id(1601), pg_temp.ar_id(1), pg_temp.ar_id(703), 'AR China University', 'AR Programme', 'preparation', NULL, pg_temp.ar_id(303),
    pg_temp.ar_today() + 7, pg_temp.ar_ago(20)),
  (pg_temp.ar_id(1602), pg_temp.ar_id(1), pg_temp.ar_id(704), 'AR Italy University', 'AR Design', 'submitted', 'ar-evidence', pg_temp.ar_id(303),
    NULL, pg_temp.ar_ago(30)),
  (pg_temp.ar_id(1603), pg_temp.ar_id(1), pg_temp.ar_id(704), 'AR Rome School', 'AR Art', 'offer', 'ar-evidence', pg_temp.ar_id(303),
    NULL, pg_temp.ar_ago(30));
INSERT INTO platform.university_application_events (id, organization_id, application_id, student_case_id, previous_status, new_status,
  evidence_reference, actor_membership_id, request_id, created_at)
VALUES
  (pg_temp.ar_id(1651), pg_temp.ar_id(1), pg_temp.ar_id(1602), pg_temp.ar_id(704), 'ready', 'submitted', 'ar-evidence', pg_temp.ar_id(303),
    pg_temp.ar_id(1661), pg_temp.ar_ago(25)),
  (pg_temp.ar_id(1652), pg_temp.ar_id(1), pg_temp.ar_id(1603), pg_temp.ar_id(704), 'submitted', 'offer', 'ar-evidence', pg_temp.ar_id(303),
    pg_temp.ar_id(1662), pg_temp.ar_ago(2));

INSERT INTO platform.visa_cases (id, organization_id, student_case_id, status, created_by_membership_id, admissions_details) VALUES
  (pg_temp.ar_id(1701), pg_temp.ar_id(1), pg_temp.ar_id(704), 'docs', pg_temp.ar_id(303),
    jsonb_build_object('passportExpiresOn', (pg_temp.ar_today() + 10)::TEXT)),
  -- Паспорт за окном сроков, но в пределах 90 дней, и eVAL дальше 90 дней.
  (pg_temp.ar_id(1702), pg_temp.ar_id(1), pg_temp.ar_id(702), 'submitted', pg_temp.ar_id(302),
    jsonb_build_object('passportExpiresOn', (pg_temp.ar_today() + 40)::TEXT, 'eValExpiresOn', (pg_temp.ar_today() + 100)::TEXT));

INSERT INTO platform.visa_case_events (id, organization_id, visa_case_id, student_case_id, previous_status, new_status,
  evidence_reference, actor_membership_id, request_id, created_at)
VALUES (pg_temp.ar_id(1751), pg_temp.ar_id(1), pg_temp.ar_id(1702), pg_temp.ar_id(702), 'appointment', 'submitted', 'ar-evidence',
  pg_temp.ar_id(302), pg_temp.ar_id(1752), pg_temp.ar_ago(2));

INSERT INTO platform.case_tasks (id, organization_id, student_case_id, task_type, title, assignee_membership_id, created_by_membership_id,
  status, priority, due_on, created_at)
VALUES
  (pg_temp.ar_id(1901), pg_temp.ar_id(1), pg_temp.ar_id(702), 'manual', 'Записать на сдачу отпечатков', pg_temp.ar_id(302), pg_temp.ar_id(302),
    'open', 'high', pg_temp.ar_today() - 5, pg_temp.ar_ago(12)),
  (pg_temp.ar_id(1902), pg_temp.ar_id(1), pg_temp.ar_id(702), 'manual', 'Собрать выписку', pg_temp.ar_id(302), pg_temp.ar_id(302),
    'done', 'normal', pg_temp.ar_today() - 2, pg_temp.ar_ago(12)),
  (pg_temp.ar_id(1903), pg_temp.ar_id(1), pg_temp.ar_id(703), 'manual', 'Отправить пакет в вуз', pg_temp.ar_id(303), pg_temp.ar_id(303),
    'open', 'normal', pg_temp.ar_today() + 3, pg_temp.ar_ago(4)),
  -- Напоминание «сторожа сроков»: задача есть, а в списке сроков не повторяется.
  (pg_temp.ar_id(1904), pg_temp.ar_id(1), pg_temp.ar_id(702), 'deadline_watch', 'Срок документа — «Фото на визу»', pg_temp.ar_id(302),
    pg_temp.ar_id(301), 'open', 'high', pg_temp.ar_today() - 1, pg_temp.ar_ago(2));
-- Задача на сегодня, время которой уже прошло: просрочена, а не «на сегодня».
INSERT INTO platform.case_tasks (id, organization_id, student_case_id, task_type, title, assignee_membership_id, created_by_membership_id,
  status, priority, due_at, created_at)
VALUES (pg_temp.ar_id(1905), pg_temp.ar_id(1), pg_temp.ar_id(703), 'manual', 'Позвонить в вуз', pg_temp.ar_id(303), pg_temp.ar_id(303),
  'open', 'normal', pg_temp.ar_today()::TIMESTAMP AT TIME ZONE 'Asia/Bishkek', pg_temp.ar_ago(1));
INSERT INTO platform.student_profiles (id, organization_id, student_case_id, preferred_display_name, consent_status,
  created_by_membership_id, updated_by_membership_id)
VALUES (pg_temp.ar_id(2201), pg_temp.ar_id(1), pg_temp.ar_id(705), 'Нурлан', 'not_recorded', pg_temp.ar_id(302), pg_temp.ar_id(302)),
  (pg_temp.ar_id(2202), pg_temp.ar_id(1), pg_temp.ar_id(701), 'Алия', 'not_recorded', pg_temp.ar_id(302), pg_temp.ar_id(302)),
  (pg_temp.ar_id(2203), pg_temp.ar_id(1), pg_temp.ar_id(702), 'Бек', 'not_recorded', pg_temp.ar_id(302), pg_temp.ar_id(302));
-- Анкеты, «Паспорт действует до»: 701 — подтверждено (+60 дней), 702 — не проверено и уже кончился, 705 — не дата.
INSERT INTO platform.student_profile_fields (organization_id, student_case_id, student_profile_id, field_key, value,
  review_state, profile_revision, reviewed_at, reviewed_by_membership_id)
VALUES
  (pg_temp.ar_id(1), pg_temp.ar_id(701), pg_temp.ar_id(2202), 'passport_expiry_date', (pg_temp.ar_today() + 60)::TEXT,
    'confirmed', 1, pg_temp.ar_ago(1), pg_temp.ar_id(302)),
  (pg_temp.ar_id(1), pg_temp.ar_id(702), pg_temp.ar_id(2203), 'passport_expiry_date', (pg_temp.ar_today() - 3)::TEXT,
    'needs_review', 1, NULL, NULL),
  (pg_temp.ar_id(1), pg_temp.ar_id(705), pg_temp.ar_id(2201), 'passport_expiry_date', '2026-02-30', 'needs_review', 1,
    NULL, NULL);
INSERT INTO platform.case_task_events (id, organization_id, case_task_id, student_case_id, previous_status, new_status,
  previous_assignee_membership_id, new_assignee_membership_id, actor_membership_id, request_id, created_at)
VALUES (pg_temp.ar_id(1951), pg_temp.ar_id(1), pg_temp.ar_id(1902), pg_temp.ar_id(702), 'open', 'done', pg_temp.ar_id(302),
  pg_temp.ar_id(302), pg_temp.ar_id(302), pg_temp.ar_id(1961), pg_temp.ar_ago(1));

INSERT INTO platform.case_notes (organization_id, student_case_id, body, created_by_membership_id, created_at) VALUES
  (pg_temp.ar_id(1), pg_temp.ar_id(702), 'Синтетическая заметка', pg_temp.ar_id(302), pg_temp.ar_ago(1));

INSERT INTO platform.case_chat_messages (id, organization_id, student_case_id, author_membership_id, body, created_at) VALUES
  (pg_temp.ar_id(2001), pg_temp.ar_id(1), pg_temp.ar_id(701), pg_temp.ar_id(305), 'Синтетический вопрос', pg_temp.ar_ago(1)),
  (pg_temp.ar_id(2002), pg_temp.ar_id(1), pg_temp.ar_id(701), pg_temp.ar_id(302), 'Синтетический ответ', pg_temp.ar_ago(1));

INSERT INTO platform.student_case_lifecycle_events (id, organization_id, student_case_id, event_type, previous_state, new_state,
  actor_membership_id, reason, request_id, created_at)
VALUES (pg_temp.ar_id(2101), pg_temp.ar_id(1), pg_temp.ar_id(706), 'closed', 'active', 'closed', pg_temp.ar_id(301), 'Синтетическое закрытие',
  pg_temp.ar_id(2102), pg_temp.ar_ago(2));

-- ---------------------------------------------------------------------------
-- Журнал действий. Что считается работой: 701 перевод в «Документы» (40 дней) и заметка (20 дней); 702 перевод в визу
-- (4 дня) и заметка (1 день); 704 перевод в «Ждём ответ» (25 дней) и действие админа по заявке (3 дня); 706 закрытие
-- (2 дня, админ) и перевод (10 дней).
-- Не считаются: действие студента 701, чтение дела 703, деньги 705, смена куратора 708.
-- ---------------------------------------------------------------------------
INSERT INTO platform.audit_events (id, organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
  resource_id, before_state, after_state, reason, request_id, created_at)
SELECT pg_temp.ar_id(e.n), pg_temp.ar_id(1), 'user', pg_temp.ar_id(200 + e.who), 'auth:' || pg_temp.ar_id(100 + e.who)::TEXT, e.action,
  e.rtype, pg_temp.ar_id(e.rid), e.before_state, e.after_state, 'synthetic', pg_temp.ar_id(e.req), pg_temp.ar_ago(e.days)
FROM (VALUES
  (3001, 2, 'case.pipeline.move', 'student_case', 701, '{"pipeline_stage":"new"}'::JSONB, '{"pipeline_stage":"documents"}'::JSONB, 40, 3101),
  (3002, 2, 'note.create', 'student_case', 701, NULL, '{}'::JSONB, 20, 3102),
  (3003, 2, 'case.pipeline.move', 'student_case', 702, '{"pipeline_stage":"awaiting_decision"}'::JSONB, '{"pipeline_stage":"visa"}'::JSONB, 4, 3103),
  (3004, 2, 'note.create', 'student_case', 702, NULL, '{}'::JSONB, 1, 3104),
  (3005, 1, 'application.status.change', 'university_application', 1602, NULL, '{}'::JSONB, 3, 3105),
  (3006, 1, 'case.lifecycle.change', 'student_case', 706, NULL, '{"outcome":"enrolled"}'::JSONB, 2, 2102),
  (3007, 5, 'document.version.create', 'document_version', 1402, NULL, '{}'::JSONB, 3, 3107),
  (3008, 1, 'case.read', 'student_case', 703, NULL, '{}'::JSONB, 1, 3108),
  (3009, 2, 'finance.payment.record', 'student_case', 705, NULL, '{}'::JSONB, 1, 3109),
  (3010, 1, 'case.curator.assign', 'student_case', 708, NULL, '{}'::JSONB, 1, 3110),
  -- Перевод в прошлом периоде сделал куратор А: он виден в его прошлых числах.
  (3011, 2, 'case.pipeline.move', 'student_case', 706, '{"pipeline_stage":"predeparture"}'::JSONB, '{"pipeline_stage":"arrived"}'::JSONB, 10, 3111),
  (3012, 1, 'case.pipeline.move', 'student_case', 704, '{"pipeline_stage":"ready_to_submit"}'::JSONB, '{"pipeline_stage":"awaiting_decision"}'::JSONB, 25, 3112),
  -- Открытие файла не работа (703 остаётся без действий). Заметка куратора А на деле куратора Б. Анкета — работа.
  (3013, 2, 'document.download.grant', 'document_version', 1407, NULL, '{}'::JSONB, 1, 3113),
  (3014, 2, 'note.create', 'student_case', 704, NULL, '{}'::JSONB, 2, 3114),
  (3015, 2, 'student.profile.upsert', 'student_profile', 2201, NULL, '{}'::JSONB, 2, 3115)
) AS e(n, who, action, rtype, rid, before_state, after_state, days, req);

SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. Права.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'curator-my') ->> 'error'), '"42501"'::JSONB, 'curator agent is refused');
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(2, 'director') ->> 'error'), '"55000"'::JSONB, 'disabled director is refused');
SELECT pg_temp.ar_eq(to_jsonb(has_function_privilege('authenticated', 'platform.ai_agent_tool_admissions_report_v1(uuid,text,jsonb)', 'EXECUTE')
  OR has_function_privilege('anon', 'platform.ai_agent_tool_admissions_report_v1(uuid,text,jsonb)', 'EXECUTE')
  OR has_function_privilege('service_role', 'platform_private.admissions_report_cases(uuid,uuid[],date)', 'EXECUTE')
  OR has_function_privilege('service_role', 'platform_private.admissions_report_work(uuid,uuid[],timestamptz,timestamptz)', 'EXECUTE')
  OR has_function_privilege('service_role', 'platform_private.admissions_report_movement(uuid,uuid[],timestamptz,timestamptz)', 'EXECUTE')
  OR has_function_privilege('service_role', 'platform_private.admissions_report_date(text)', 'EXECUTE')),
  'false'::JSONB, 'nobody but the service calls the tool, nobody calls the helpers');
DO $ar_authenticated$
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM platform.ai_agent_tool_admissions_report_v1(pg_temp.ar_id(1), 'director', '{}'::JSONB);
  RAISE EXCEPTION 'ADMISSIONS_REPORT: authenticated called the tool';
EXCEPTION
  WHEN insufficient_privilege THEN
    RESET ROLE;
END
$ar_authenticated$;
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 2. Числа: неделя, без фильтров.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE ar_result AS SELECT pg_temp.ar_call(1, 'director') AS r;
SELECT pg_temp.ar_eq(r -> 'error', NULL, 'no error: ' || r::TEXT) FROM ar_result;

SELECT pg_temp.ar_eq(r -> 'period', jsonb_build_object('from', pg_temp.ar_today() - 6, 'to', pg_temp.ar_today()), 'period') FROM ar_result;
SELECT pg_temp.ar_eq(r -> 'previous_period', jsonb_build_object('from', pg_temp.ar_today() - 13, 'to', pg_temp.ar_today() - 7), 'previous period') FROM ar_result;
SELECT pg_temp.ar_eq(r -> 'totals', jsonb_build_object('active_cases', 6, 'pending_cases', 1, 'pending_without_sale', 1,
  'without_next_step', 2,
  'with_overdue_tasks', 2, 'stale', 2, 'waiting_for_staff_reply_in_portal_chat', 3, 'hidden_from_board', 1), 'totals') FROM ar_result;

-- 708 убрано с доски: в колонках не стоит.
SELECT pg_temp.ar_eq(r -> 'by_stage', '[
  {"direction":"CN","country":"CN","stage":"documents","cases":1,"stale":1,"in_stage_30_days_or_more":1,"max_days_in_stage":40},
  {"direction":"CN","country":"CN","stage":"ready_to_submit","cases":1,"stale":1,"in_stage_30_days_or_more":1,"max_days_in_stage":31},
  {"direction":"EUROPE","country":"IT","stage":"awaiting_decision","cases":1,"stale":0,"in_stage_30_days_or_more":0,"max_days_in_stage":25},
  {"direction":"MY","country":"MY","stage":"new","cases":1,"stale":0,"in_stage_30_days_or_more":0,"max_days_in_stage":5},
  {"direction":"MY","country":"MY","stage":"visa","cases":1,"stale":0,"in_stage_30_days_or_more":0,"max_days_in_stage":4}
]'::JSONB, 'by stage') FROM ar_result;

SELECT pg_temp.ar_eq((r -> 'documents') - 'waiting_items' - 'correction_items' - 'missing_items' - 'without_list_items', jsonb_build_object('cases_without_list', 2,
  'cases_with_list_but_no_file', 2, 'items_total', 10, 'items_approved', 2, 'items_missing', 5, 'cases_with_missing', 4,
  'items_on_correction', 1, 'cases_on_correction', 1, 'files_waiting_review', 2, 'cases_waiting_review', 1,
  'unsorted_imported_files_waiting', 1, 'oldest_waiting_days', 15), 'documents') FROM ar_result;
SELECT pg_temp.ar_eq(r -> 'documents' -> 'waiting_items', jsonb_build_array(jsonb_build_object('case_id', pg_temp.ar_id(701),
  'student_name', 'Алия Примерова', 'curator_name', 'Айгуль Тестова', 'direction', 'CN', 'country', 'CN', 'files_waiting', 2,
  'unsorted_imports', 1, 'oldest_days', 15)), 'waiting items') FROM ar_result;
SELECT pg_temp.ar_eq(r -> 'documents' -> 'correction_items', jsonb_build_array(jsonb_build_object('case_id', pg_temp.ar_id(701),
  'student_name', 'Алия Примерова', 'curator_name', 'Айгуль Тестова', 'direction', 'CN', 'country', 'CN', 'items_on_correction', 1,
  'days_since_returned', 2)), 'correction items') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'student_name', x -> 'days_without_action') ORDER BY ord)
  FROM jsonb_array_elements(r -> 'without_next_step_items') WITH ORDINALITY AS t(x, ord)),
  '[["Нурлан Черновой",2],["Бек Учебный",1]]'::JSONB, 'without next step') FROM ar_result;

-- Застрявшие: 703 (31 день, действий не было) и 701 (20 дней). Порядок — по дням без записи.
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'student_name', x -> 'days_without_action', x -> 'last_action_on') ORDER BY ord)
  FROM jsonb_array_elements(r -> 'stale_cases') WITH ORDINALITY AS t(x, ord)),
  jsonb_build_array(jsonb_build_array('Жанна Выдуманная', 31, NULL), jsonb_build_array('Алия Примерова', 20, pg_temp.ar_today() - 20)),
  'stale cases') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_build_array(x -> 'days_in_stage', x -> 'stage_since_known', x -> 'days_without_action')
  FROM jsonb_array_elements(r -> 'longest_in_stage') x WHERE x ->> 'student_name' = 'Алия Примерова'),
  '[40, true, 20]'::JSONB, 'days in stage follow the last move') FROM ar_result;

-- Напоминание сторожа (задача 1904) сроком не считается, задача с прошедшим временем сегодня — просрочена.
SELECT pg_temp.ar_eq((r -> 'deadlines') - 'overdue_items' - 'upcoming_items' - 'passport_items', jsonb_build_object('window_days', 14,
  'overdue', 2, 'due_today', 0, 'upcoming', 3, 'passport_window_days', 90, 'passports_expiring', 2, 'passports_expired', 1,
  'cases_without_any_deadline', 3), 'deadlines') FROM ar_result;
-- Паспорта и визы: кончившиеся идут первыми; дата из анкеты главнее старой визовой записи (у 702 в ней +40 дней), eVAL
-- через 100 дней не попадает, «2026-02-30» — не дата.
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'kind', x -> 'days_left', x ->> 'student_name', x ->> 'source') ORDER BY ord)
  FROM jsonb_array_elements(r -> 'deadlines' -> 'passport_items') WITH ORDINALITY AS t(x, ord)), '[
  ["passport_expiry",-3,"Бек Учебный","anketa_unconfirmed"],["passport_expiry",10,"Гульнара Образцова","visa_record"],
  ["passport_expiry",60,"Алия Примерова","anketa"]]'::JSONB, 'expiring papers') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'title', x -> 'days_overdue', x ->> 'country') ORDER BY ord)
  FROM jsonb_array_elements(r -> 'deadlines' -> 'overdue_items') WITH ORDINALITY AS t(x, ord)),
  '[["Записать на сдачу отпечатков",5,"MY"],["Позвонить в вуз",0,"CN"]]'::JSONB, 'overdue items') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'kind', x -> 'days_left', x ->> 'title') ORDER BY ord)
  FROM jsonb_array_elements(r -> 'deadlines' -> 'upcoming_items') WITH ORDINALITY AS t(x, ord)), '[
  ["document",2,"Сертификат языка"],["task",3,"Отправить пакет в вуз"],["application",7,"AR China University"]]'::JSONB,
  'upcoming items') FROM ar_result;

SELECT pg_temp.ar_eq((r -> 'applications') - 'waiting_items' - 'answers_in_period', jsonb_build_object('cases_with_application', 2,
  'by_status', jsonb_build_object('offer', 1, 'preparation', 1, 'submitted', 1), 'waiting_answer', 1, 'answers_total', 1,
  'late_stage_without_application', 1),
  'applications') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'institution', x -> 'days_since_submitted'))
  FROM jsonb_array_elements(r -> 'applications' -> 'waiting_items') x), '[["AR Italy University",25]]'::JSONB, 'waiting applications') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'result', x ->> 'institution'))
  FROM jsonb_array_elements(r -> 'applications' -> 'answers_in_period') x), '[["offer","AR Rome School"]]'::JSONB, 'answers') FROM ar_result;

SELECT pg_temp.ar_eq(r -> 'visa_and_departure', jsonb_build_object('at_visa_stage', 1, 'at_insurance_stage', 0,
  'at_predeparture_stage', 0, 'arrived', 0, 'items', jsonb_build_array(jsonb_build_object('case_id', pg_temp.ar_id(702),
    'student_name', 'Бек Учебный', 'curator_name', 'Айгуль Тестова', 'direction', 'MY', 'country', 'MY', 'stage', 'visa',
    'days_in_stage', 4, 'stage_since_known', TRUE, 'days_without_action', 1, 'visa_documents_total', 1, 'visa_documents_missing', 1,
    -- Паспорт дела на визе — тот же, что в passport_items: дата из анкеты, не подтверждённая сотрудником.
    'passport_expires_on', (pg_temp.ar_today() - 3)::TEXT, 'passport_confirmed', FALSE,
    'visa_documents_on_correction', 0, 'visa_documents_waiting_review', 0,
    'visa_documents_missing_names', jsonb_build_array('Фото на визу'))), 'arrived_items', '[]'::JSONB), 'visa and departure')
  FROM ar_result;

SELECT pg_temp.ar_eq((r -> 'portal') - 'never_signed_in_items' - 'not_open_items' - 'waiting_reply_items', jsonb_build_object('open', 3, 'not_open', 3, 'never_signed_in', 1,
  'signed_in_last_7_days', 1, 'signed_in_last_30_days', 2, 'signed_in_since_period_start', 1), 'portal') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'student_name', x -> 'days_since_portal_opened'))
  FROM jsonb_array_elements(r -> 'portal' -> 'never_signed_in_items') x), '[["Бек Учебный",80]]'::JSONB, 'never signed in') FROM ar_result;

-- Кто ждёт передачи в поступление и кто закрыт за период — по именам (счётчики есть в totals и movement).
SELECT pg_temp.ar_eq(r -> 'pending_items', jsonb_build_array(jsonb_build_object('case_id', pg_temp.ar_id(707),
  'student_name', 'Ожидающий Передачи', 'direction', 'MY', 'country', 'MY', 'days_since_case_created', 40)), 'pending cases')
  FROM ar_result;
SELECT pg_temp.ar_eq(r -> 'closed_items', jsonb_build_array(jsonb_build_object('case_id', pg_temp.ar_id(706),
  'student_name', 'Закрытый Пример', 'direction', 'CN', 'country', 'CN', 'curator_name', 'Айгуль Тестова', 'outcome', 'enrolled',
  'on', pg_temp.ar_today() - 2)), 'closed cases') FROM ar_result;

-- Кому портал не открыт, кто ждёт ответа в чате портала, у кого чего не хватает и у кого нет списка документов — по именам.
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'student_name', x -> 'days_in_work') ORDER BY ord)
  FROM jsonb_array_elements(r -> 'portal' -> 'not_open_items') WITH ORDINALITY AS y(x, ord)),
  '[["Жанна Выдуманная",31],["Нурлан Черновой",5],["Скрытый Пример",3]]'::JSONB, 'portal not open') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'student_name', x -> 'days_since_last_message') ORDER BY ord)
  FROM jsonb_array_elements(r -> 'portal' -> 'waiting_reply_items') WITH ORDINALITY AS y(x, ord)),
  '[["Гульнара Образцова",5],["Бек Учебный",3],["Алия Примерова",1]]'::JSONB, 'portal chat waiting for staff, longest first') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'student_name', x -> 'items_missing', x -> 'items_total',
  x -> 'days_in_stage', x -> 'stage_since_known') ORDER BY ord) FROM jsonb_array_elements(r -> 'documents' -> 'missing_items') WITH ORDINALITY AS y(x, ord)),
  '[["Жанна Выдуманная",2,2,31,false],["Алия Примерова",1,5,40,true],["Гульнара Образцова",1,2,25,true],["Бек Учебный",1,1,4,true]]'::JSONB,
  'missing documents') FROM ar_result;
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'student_name', x -> 'days_in_work') ORDER BY ord)
  FROM jsonb_array_elements(r -> 'documents' -> 'without_list_items') WITH ORDINALITY AS y(x, ord)),
  '[["Нурлан Черновой",5],["Скрытый Пример",3]]'::JSONB, 'no document list') FROM ar_result;

SELECT pg_temp.ar_eq(r -> 'movement', jsonb_build_object('new_cases', 2, 'closed', 1, 'closed_by_outcome', jsonb_build_object('enrolled', 1),
  'stage_moves', 1, 'cases_moved', 1, 'moved_to_visa', 1, 'moved_to_predeparture', 0, 'moved_to_arrived', 0, 'files_from_students', 1,
  'students_who_uploaded', 1, 'files_from_staff', 2, 'documents_approved', 1, 'documents_returned', 1, 'tasks_done', 1,
  'applications_submitted', 0, 'offers', 1, 'university_rejections', 0, 'notes', 1,
  'portal_messages_from_students', 1, 'portal_messages_from_staff', 1, 'staff_actions', 6, 'cases_with_staff_actions', 4), 'movement') FROM ar_result;
SELECT pg_temp.ar_eq(jsonb_build_array(r -> 'previous_movement' -> 'stage_moves', r -> 'previous_movement' -> 'moved_to_arrived',
  r -> 'previous_movement' -> 'files_from_students', r -> 'previous_movement' -> 'staff_actions', r -> 'previous_movement' -> 'new_cases'),
  '[1, 1, 1, 1, 0]'::JSONB, 'previous movement') FROM ar_result;

SELECT pg_temp.ar_eq(r -> 'curators', jsonb_build_array(
  jsonb_build_object('curator_id', pg_temp.ar_id(302), 'name', 'Айгуль Тестова', 'cases', 4,
    'by_direction', jsonb_build_object('CN', 2, 'MY', 2), 'stale', 1, 'without_next_step', 2, 'overdue_tasks', 2,
    'cases_with_overdue_tasks', 1, 'in_stage_30_days_or_more', 1,
    'documents_waiting_review', 2, 'documents_on_correction', 1, 'documents_missing', 2, 'cases_without_document_list', 2,
    'portal_never_signed_in', 1, 'own_actions_in_period', 4, 'own_cases_touched_in_period', 2,
    'others_actions_on_own_cases_in_period', 0, 'documents_reviewed_in_period', 1, 'tasks_done_in_period', 1,
    'stage_moves_in_period', 1, 'previous_period_own_actions', 1, 'previous_period_stage_moves', 1,
    'previous_period_documents_reviewed', 1, 'last_own_action_on', pg_temp.ar_today() - 1),
  jsonb_build_object('curator_id', pg_temp.ar_id(303), 'name', 'Данияр Пробный', 'cases', 2,
    'by_direction', jsonb_build_object('CN', 1, 'EUROPE', 1), 'stale', 1, 'without_next_step', 0, 'overdue_tasks', 1,
    'cases_with_overdue_tasks', 1, 'in_stage_30_days_or_more', 1,
    'documents_waiting_review', 0, 'documents_on_correction', 0, 'documents_missing', 3, 'cases_without_document_list', 0,
    'portal_never_signed_in', 0, 'own_actions_in_period', 0, 'own_cases_touched_in_period', 0,
    'others_actions_on_own_cases_in_period', 2, 'documents_reviewed_in_period', 1, 'tasks_done_in_period', 0,
    'stage_moves_in_period', 0, 'previous_period_own_actions', 0, 'previous_period_stage_moves', 0,
    'previous_period_documents_reviewed', 0, 'last_own_action_on', NULL)), 'curators')
  FROM ar_result;

SELECT pg_temp.ar_eq(r -> 'data_gaps', jsonb_build_object('cases_without_next_step', 2, 'cases_without_any_deadline', 3,
  'cases_without_document_list', 2, 'late_stage_without_application', 1, 'cases_never_acted_on', 2,
  'cases_with_unknown_stage_start', 3, 'cases_without_direction', 0, 'visa_stage_without_visa_documents', 0,
  'cases_without_passport_date', 4), 'data gaps') FROM ar_result;

-- ---------------------------------------------------------------------------
-- 3. Фильтры и чужая организация.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"direction":"CN"}') #> '{totals,active_cases}', '3'::JSONB, 'direction CN');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"country":"CN"}') #> '{totals,pending_cases}', '0'::JSONB,
  'a case without a sale does not wait for a curator');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"country":"CN"}') #> '{totals,pending_without_sale}', '1'::JSONB,
  'it is counted apart');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"country":"IT"}') #> '{totals,active_cases}', '1'::JSONB, 'country IT');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', jsonb_build_object('curator_id', pg_temp.ar_id(303))) #> '{totals,active_cases}',
  '2'::JSONB, 'curator filter');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', jsonb_build_object('curator_id', pg_temp.ar_id(303))) #> '{filters,curator_name}',
  '"Данияр Пробный"'::JSONB, 'curator name in filters');
-- Просрочки куратора под фильтром страны — только по делам этой страны (у куратора А они все по Малайзии).
SELECT pg_temp.ar_eq((SELECT jsonb_agg(jsonb_build_array(x ->> 'name', x -> 'overdue_tasks') ORDER BY x ->> 'name')
  FROM jsonb_array_elements(pg_temp.ar_call(1, 'director', '{"country":"CN"}') -> 'curators') x),
  '[["Айгуль Тестова",0],["Данияр Пробный",1]]'::JSONB, 'overdue under a country filter');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"limit":1}') -> 'stale_cases' -> 1, NULL, 'limit caps the lists');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"limit":1}') #> '{documents,missing_items,1}', NULL, 'limit caps every list');
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'director', '{"limit":16}') ->> 'error'), '"22023"'::JSONB, 'limit above 15');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"stale_days":25}') #> '{totals,stale}', '1'::JSONB, 'stale threshold');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"deadline_days":3}') #> '{deadlines,upcoming}', '2'::JSONB, 'deadline window');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director', '{"deadline_days":3}') #> '{deadlines,passports_expiring}', '2'::JSONB,
  'the deadline window does not hide expiring papers');

-- Прибывший студент застрявшим не считается, даже если по делу давно ничего не записано.
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET pipeline_stage = 'arrived' WHERE id = pg_temp.ar_id(703);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director') #> '{totals,stale}', '1'::JSONB, 'an arrived case is not stuck');
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director') #> '{visa_and_departure,arrived_items,0,student_name}',
  '"Жанна Выдуманная"'::JSONB, 'an arrived case is listed to be closed');
-- Дело на визе без пунктов «Для визы» названо пробелом в данных: «0 не загружено» не значит, что всё собрано.
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET pipeline_stage = 'visa' WHERE id = pg_temp.ar_id(703);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director') #> '{data_gaps,visa_stage_without_visa_documents}', '1'::JSONB,
  'a visa stage case without visa documents');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET pipeline_stage = 'arrived' WHERE id = pg_temp.ar_id(703);
SET LOCAL session_replication_role = origin;
-- Перевод в «Прибыл» здесь не записан, и колонка «Прибыл» не считает прибывших «30 дней в колонке».
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director') #> '{visa_and_departure,arrived_items,0,stage_since_known}', 'false'::JSONB,
  'the arrived list says the move is not recorded');
SELECT pg_temp.ar_eq((SELECT x -> 'in_stage_30_days_or_more' FROM jsonb_array_elements(pg_temp.ar_call(1, 'director') -> 'by_stage') x
  WHERE x ->> 'stage' = 'arrived'), '0'::JSONB, 'an arrived column has no case stuck for 30 days');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET pipeline_stage = 'ready_to_submit' WHERE id = pg_temp.ar_id(703);
SET LOCAL session_replication_role = origin;

-- Убранное с доски дело в колонке не стоит: давнее, оно не попадает в «30+ дней» ни у куратора, ни у досок.
SAVEPOINT ar_hidden_old;
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET handoff_at = pg_temp.ar_ago(45), created_at = pg_temp.ar_ago(45) WHERE id = pg_temp.ar_id(708);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ar_eq((SELECT x -> 'in_stage_30_days_or_more' FROM jsonb_array_elements(pg_temp.ar_call(1, 'director') -> 'curators') x
  WHERE x ->> 'curator_id' = pg_temp.ar_id(302)::TEXT), '1'::JSONB, 'a case off the board is not 30 days in a column');
SELECT pg_temp.ar_eq((SELECT to_jsonb(COALESCE(sum((x ->> 'in_stage_30_days_or_more')::INTEGER), 0))
  FROM jsonb_array_elements(pg_temp.ar_call(1, 'director') -> 'by_stage') x), '2'::JSONB, 'the boards count the same cases');
ROLLBACK TO SAVEPOINT ar_hidden_old;

-- Дело ждало передачи: продажа создала его 21 день назад, куратора назначили сегодня. Записи до передачи его не старят,
-- а само назначение действием не считается: застрявшим оно не становится, дата последней записи остаётся прежней.
SAVEPOINT ar_handed_today;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.audit_events (id, organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
  resource_id, before_state, after_state, reason, request_id, created_at)
VALUES (pg_temp.ar_id(3016), pg_temp.ar_id(1), 'user', pg_temp.ar_id(201), 'auth:' || pg_temp.ar_id(101)::TEXT, 'case.create',
  'student_case', pg_temp.ar_id(707), NULL, '{}'::JSONB, 'synthetic', pg_temp.ar_id(3116), pg_temp.ar_ago(21));
UPDATE platform.student_cases SET state = 'active', current_curator_membership_id = pg_temp.ar_id(302),
  handoff_at = clock_timestamp() WHERE id = pg_temp.ar_id(707);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ar_eq(r #> '{totals,active_cases}', '7'::JSONB, 'the waiting case is handed over'),
  pg_temp.ar_eq(r #> '{totals,stale}', '2'::JSONB, 'a case handed over today is not stuck'),
  pg_temp.ar_eq((SELECT x -> 'stale' FROM jsonb_array_elements(r -> 'curators') x WHERE x ->> 'curator_id' = pg_temp.ar_id(302)::TEXT),
    '1'::JSONB, 'and is not counted against its new curator'),
  pg_temp.ar_eq((SELECT jsonb_build_array(x -> 'days_without_action', x -> 'last_action_on')
    FROM jsonb_array_elements(r -> 'without_next_step_items') x WHERE x ->> 'student_name' = 'Ожидающий Передачи'),
    jsonb_build_array(0, pg_temp.ar_today() - 21), 'days without a record start at the handover, the last record keeps its date')
FROM (SELECT pg_temp.ar_call(1, 'director') AS r) q;
ROLLBACK TO SAVEPOINT ar_handed_today;

UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.ar_id(2) AND key = 'director';
SELECT pg_temp.ar_eq(pg_temp.ar_call(2, 'director') #> '{totals,active_cases}', '1'::JSONB, 'the other organization sees only its case');

-- ---------------------------------------------------------------------------
-- Запуск по событию клиента (420) сводку по всем делам не получает; расписание и поручение сотрудника получают.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.ai_agent_runs (organization_id, id, agent_key, claude_session_id, trigger_kind, prompt_preview,
  status, started_at)
VALUES (pg_temp.ar_id(1), pg_temp.ar_id(2301), 'director', 'sesn_ar_event', 'whatsapp_inbound', 'Синтетическое сообщение',
  'running', clock_timestamp());
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'director') ->> 'error'), '"42501"'::JSONB, 'an event run gets no company report');
UPDATE platform_private.ai_agent_runs SET trigger_kind = 'schedule' WHERE id = pg_temp.ar_id(2301);
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director') -> 'error', NULL, 'a scheduled run gets the report');
UPDATE platform_private.ai_agent_runs SET trigger_kind = 'website_lead', status = 'completed', ended_at = clock_timestamp()
  WHERE id = pg_temp.ar_id(2301);
SELECT pg_temp.ar_eq(pg_temp.ar_call(1, 'director') -> 'error', NULL, 'a finished event run does not block the report');
UPDATE platform_private.ai_agent_runs SET status = 'starting', ended_at = NULL WHERE id = pg_temp.ar_id(2301);
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'director') ->> 'error'), '"42501"'::JSONB,
  'a website lead run that is still starting gets no company report');

-- Общая проверка охвата (сервер спрашивает её до вызова) закрывает отчёт в запуске по событию и пускает без него.
UPDATE platform_private.ai_agent_runs SET trigger_kind = 'whatsapp_inbound', status = 'running', ended_at = NULL
  WHERE id = pg_temp.ar_id(2301);
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
SET LOCAL ROLE service_role;
SELECT platform.ai_agent_mcp_scope_check_v1('51300000-0000-4000-8000-000000000001', 'director', 'admissions_report', '{}'::JSONB)
  AS during_event \gset ar_
RESET ROLE;
UPDATE platform_private.ai_agent_runs SET status = 'completed', ended_at = clock_timestamp() WHERE id = pg_temp.ar_id(2301);
SET LOCAL ROLE service_role;
SELECT platform.ai_agent_mcp_scope_check_v1('51300000-0000-4000-8000-000000000001', 'director', 'admissions_report', '{}'::JSONB)
  AS after_event \gset ar_
RESET ROLE;
SELECT set_config('request.jwt.claims', '', TRUE);
SELECT pg_temp.ar_eq((:'ar_during_event'::JSONB) - 'scoped', '{"allowed": false, "reason": "report"}'::JSONB,
  'the scope check closes the report in an event run');
SELECT pg_temp.ar_eq((:'ar_after_event'::JSONB) -> 'allowed', 'true'::JSONB, 'without an event run the check lets it through');

-- ---------------------------------------------------------------------------
-- 4. Неверные аргументы.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'director', '{"from":"2026-05-10","to":"2026-05-01"}') ->> 'error'), '"22023"'::JSONB, 'from after to');
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'director', '{"from":"2025-01-01","to":"2025-12-31"}') ->> 'error'), '"22023"'::JSONB, 'period too long');
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'director', '{"to":"2026-13-40"}') ->> 'error'), '"22023"'::JSONB, 'impossible date');
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'director', '{"direction":"US"}') ->> 'error'), '"22023"'::JSONB, 'unknown direction');
SELECT pg_temp.ar_eq(to_jsonb(pg_temp.ar_call(1, 'director', '{"everything":true}') ->> 'error'), '"22023"'::JSONB, 'unknown argument');

\echo ADMISSIONS_REPORT_SUITE_PASSED
ROLLBACK;
