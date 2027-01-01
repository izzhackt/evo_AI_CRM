-- director_reconciliation: выдуманная база для сверки «Аналитика» с экранами CRM (scripts/checks/director-reconciliation.mjs).
-- Только выдуманные данные: ни одного настоящего человека, номера, переписки или суммы. Выполняется внутри транзакции,
-- которую проверка откатывает. Продажи, лиды, переписки и звонки стоят на 2026 годе (с переносом из amoCRM 16.10),
-- дела студентов, документы и задачи — относительно сегодняшнего дня по Бишкеку.
SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;
DO $rec_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$rec_auth_role$;

CREATE FUNCTION pg_temp.d(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('d1ec0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.today() RETURNS DATE LANGUAGE SQL STABLE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE
$$;
CREATE FUNCTION pg_temp.ago(n INTEGER) RETURNS TIMESTAMPTZ LANGUAGE SQL STABLE AS $$
  SELECT clock_timestamp() - make_interval(days => n)
$$;

CREATE FUNCTION pg_temp.sale_fields(p_signing TEXT, p_manager TEXT, p_country TEXT, p_cost TEXT, p_currency TEXT, p_paid TEXT)
RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('signing_date', p_signing, 'applicant_name', 'REC Fictional applicant', 'phone', '+996550513001',
    'country', p_country, 'university', 'REC University', 'program', '', 'direction', 'Бакалавриат', 'intake', '',
    'contract_number', 'REC-secret-1', 'manager_label', p_manager, 'status_raw', 'REC secret status',
    'service_cost_raw', 'REC secret raw', 'service_cost_minor', p_cost, 'service_cost_currency', p_currency,
    'paid_raw', 'REC secret raw', 'paid_minor', p_paid, 'paid_currency', CASE WHEN p_paid IS NOT NULL THEN p_currency END,
    'needs_review', FALSE, 'notes', 'REC secret note')
$$;

-- Люди, дела студентов и работа по ним (ОЗО).
CREATE TEMP TABLE actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN, name TEXT);
INSERT INTO actors VALUES
  (1, 1, 'admin', TRUE, 'Админ Пробный'), (2, 1, 'curator', FALSE, 'Айгуль Тестова'), (3, 1, 'curator', FALSE, 'Данияр Пробный'),
  (4, 1, 'sales', FALSE, 'Продавец Тестовый'), (5, 1, 'student', FALSE, 'Алия Примерова'), (6, 1, 'student', FALSE, 'Бек Учебный'),
  (7, 1, 'student', FALSE, 'Гульнара Образцова'), (8, 2, 'admin', TRUE, 'Чужой Админ'), (9, 1, 'sales', FALSE, 'Второй Продавец');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.d(1), 'REC Fictional organization', 'active'), (pg_temp.d(2), 'REC Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.d(100 + n), 'rec-' || n || '@example.invalid', '{}'::JSONB FROM actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.d(200 + n), pg_temp.d(100 + n), name, 'active', 1 FROM actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.d(300 + a.n), pg_temp.d(a.org), pg_temp.d(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin
  FROM actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.d(401), pg_temp.d(1), 'organization', pg_temp.d(1), 1),
  (pg_temp.d(402), pg_temp.d(2), 'organization', pg_temp.d(2), 1);
SELECT platform_private.ai_agents_ensure_rows(pg_temp.d(1));
SELECT platform_private.ai_agents_ensure_rows(pg_temp.d(2));
-- «director» включён только в организации 1; куратор-агент включён, чтобы отказ был именно по праву.
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.d(1) AND key IN ('director', 'curator-my');

SET LOCAL session_replication_role = replica;

UPDATE auth.users SET last_sign_in_at = pg_temp.ago(2) WHERE id = pg_temp.d(105);
UPDATE auth.users SET last_sign_in_at = pg_temp.ago(20) WHERE id = pg_temp.d(107);

-- ---------------------------------------------------------------------------
-- Дела. 701 CN А документы · 702 MY А виза без визового дела · 703 CN Б готово к подаче · 704 Италия Б ждём ответ ·
-- 705 MY А новое, ничего не записано · 706 CN закрыто «Поступил» (осталась просроченная задача) · 707 ожидает передачи (добавлен напрямую) ·
-- 708 CN А скрыто с доски (ждёт ответа и есть просроченная задача: «Сообщения» и «Задачи» такие дела показывают) ·
-- 709 чужая организация · 710 CN «ожидает» без продажи (самостоятельная регистрация).
-- ---------------------------------------------------------------------------
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, state, handoff_at, current_scope_id, current_scope_version,
  admissions_direction, pipeline_stage, portal_activated_at, next_action, pipeline_hidden_at, created_at, updated_at, closed_at)
VALUES
  (pg_temp.d(701), pg_temp.d(1), pg_temp.d(305), pg_temp.d(304), pg_temp.d(302), 'rec-701', 'Алия Примерова', 'China', 'bachelor',
    'active', pg_temp.ago(60), pg_temp.d(401), 1, 'CN', 'documents', pg_temp.ago(50), 'Проверить переводы', NULL, pg_temp.ago(60), pg_temp.ago(1), NULL),
  (pg_temp.d(702), pg_temp.d(1), pg_temp.d(306), pg_temp.d(304), pg_temp.d(302), 'rec-702', 'Бек Учебный', 'MY', 'bachelor',
    'active', pg_temp.ago(90), pg_temp.d(401), 1, 'MY', 'visa', pg_temp.ago(80), NULL, NULL, pg_temp.ago(90), pg_temp.ago(1), NULL),
  (pg_temp.d(703), pg_temp.d(1), NULL, pg_temp.d(304), pg_temp.d(303), 'rec-703', 'Жанна Выдуманная', 'CN', 'master',
    'active', pg_temp.ago(31), pg_temp.d(401), 1, 'CN', 'ready_to_submit', NULL, 'Отправить пакет', NULL, pg_temp.ago(31), pg_temp.ago(31), NULL),
  (pg_temp.d(704), pg_temp.d(1), pg_temp.d(307), pg_temp.d(304), pg_temp.d(303), 'rec-704', 'Гульнара Образцова', 'IT', 'master',
    'active', pg_temp.ago(100), pg_temp.d(401), 1, 'EUROPE', 'awaiting_decision', pg_temp.ago(95), 'Ждём ответ', NULL, pg_temp.ago(100), pg_temp.ago(1), NULL),
  (pg_temp.d(705), pg_temp.d(1), NULL, pg_temp.d(304), pg_temp.d(302), 'rec-705', 'Нурлан Черновой', 'Малайзия', 'bachelor',
    'active', pg_temp.ago(5), pg_temp.d(401), 1, 'MY', 'new', NULL, NULL, NULL, pg_temp.ago(5), pg_temp.ago(5), NULL),
  (pg_temp.d(706), pg_temp.d(1), NULL, pg_temp.d(304), pg_temp.d(302), 'rec-706', 'Закрытый Пример', 'CN', 'bachelor',
    'closed', pg_temp.ago(200), pg_temp.d(401), 1, 'CN', 'arrived', NULL, NULL, NULL, pg_temp.ago(200), pg_temp.ago(2), pg_temp.ago(2)),
  (pg_temp.d(707), pg_temp.d(1), NULL, pg_temp.d(304), NULL, 'rec-707', 'Ожидающий Передачи', 'MY', 'bachelor',
    'pending', NULL, pg_temp.d(401), 1, 'MY', 'new', NULL, NULL, NULL, pg_temp.ago(40), pg_temp.ago(40), NULL),
  (pg_temp.d(708), pg_temp.d(1), NULL, pg_temp.d(304), pg_temp.d(302), 'rec-708', 'Скрытый Пример', 'CN', 'bachelor',
    'active', pg_temp.ago(3), pg_temp.d(401), 1, 'CN', 'documents', NULL, 'Написать семье', pg_temp.ago(1), pg_temp.ago(3), pg_temp.ago(1), NULL),
  (pg_temp.d(709), pg_temp.d(2), NULL, pg_temp.d(308), pg_temp.d(308), 'rec-709', 'Чужой Студент', 'MY', 'bachelor',
    'active', pg_temp.ago(10), pg_temp.d(402), 1, 'MY', 'documents', NULL, NULL, NULL, pg_temp.ago(10), pg_temp.ago(10), NULL),
  (pg_temp.d(710), pg_temp.d(1), NULL, pg_temp.d(304), NULL, 'rec-710', 'Самостоятельная Регистрация', 'CN', 'bachelor',
    'pending', NULL, pg_temp.d(401), 1, 'CN', 'new', NULL, NULL, NULL, pg_temp.ago(12), pg_temp.ago(12), NULL);

-- CRM отмечает «нужен куратор» (450) дело с продажей или прямо добавленного студента: таково 707, а 710 — нет.
UPDATE platform.student_cases SET canonical_lead_id = pg_temp.d(2401), source_key = 'admissions-direct:' || pg_temp.d(2401)
WHERE id = pg_temp.d(707);
INSERT INTO platform_private.admissions_direct_case_receipts (request_id, organization_id, actor_membership_id, fingerprint,
  student_case_id, client_id, lead_id, receipt)
VALUES (pg_temp.d(2402), pg_temp.d(1), pg_temp.d(302), repeat('a', 32), pg_temp.d(707), pg_temp.d(2403),
  pg_temp.d(2401), '{}'::JSONB);

INSERT INTO platform.case_chat_threads (organization_id, student_case_id, await_state, last_message_at) VALUES
  (pg_temp.d(1), pg_temp.d(701), 'needs_reply', pg_temp.ago(1)),
  (pg_temp.d(1), pg_temp.d(704), 'needs_reply', pg_temp.ago(5)),
  (pg_temp.d(1), pg_temp.d(708), 'needs_reply', pg_temp.ago(2));
-- «Нужен ответ», поставленный сотрудником без единого сообщения: ждёт с дня отметки.
INSERT INTO platform.case_chat_threads (organization_id, student_case_id, await_state, await_set_by_membership_id, await_set_at)
VALUES (pg_temp.d(1), pg_temp.d(702), 'needs_reply', pg_temp.d(302), pg_temp.ago(3));

-- ---------------------------------------------------------------------------
-- Документы. 701: принят, на исправлении (файл от студента 3 дня назад), не загружен, ждёт проверки (10 дней),
-- неразобранный импорт ждёт (15 дней), удалённый пункт (не считается). 703: два не загружены. 704: принят (загрузил
-- куратор 1 день назад) и не загружен со сроком через 2 дня.
-- ---------------------------------------------------------------------------
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label, group_label,
  intent_kind, deadline, current_version_id, current_version_no, removed_at, created_at)
VALUES
  (pg_temp.d(1301), pg_temp.d(1), pg_temp.d(701), 'approved', pg_temp.d(302), 'Паспорт', 'Личные', 'custom', NULL, pg_temp.d(1401), 1, NULL, pg_temp.ago(55)),
  (pg_temp.d(1302), pg_temp.d(1), pg_temp.d(701), 'correction_required', pg_temp.d(302), 'Аттестат', 'Учёба', 'custom', NULL, pg_temp.d(1402), 1, NULL, pg_temp.ago(55)),
  (pg_temp.d(1303), pg_temp.d(1), pg_temp.d(701), 'required', pg_temp.d(302), 'Фото', 'Личные', 'custom', NULL, NULL, NULL, NULL, pg_temp.ago(55)),
  (pg_temp.d(1304), pg_temp.d(1), pg_temp.d(701), 'submitted', pg_temp.d(302), 'Справка', 'Учёба', 'custom', NULL, pg_temp.d(1404), 1, NULL, pg_temp.ago(55)),
  (pg_temp.d(1305), pg_temp.d(1), pg_temp.d(701), 'submitted', pg_temp.d(302), 'Файл из архива', 'Из amoCRM', 'custom', NULL, pg_temp.d(1405), 1, NULL, pg_temp.ago(55)),
  (pg_temp.d(1306), pg_temp.d(1), pg_temp.d(701), 'required', pg_temp.d(302), 'Убранный пункт', 'Личные', 'custom', TIMESTAMPTZ '2020-01-01 00:00:00+00', NULL, NULL, NULL, pg_temp.ago(55)),
  (pg_temp.d(1307), pg_temp.d(1), pg_temp.d(703), 'required', pg_temp.d(303), 'Паспорт', 'Личные', 'custom', NULL, NULL, NULL, NULL, pg_temp.ago(30)),
  (pg_temp.d(1308), pg_temp.d(1), pg_temp.d(703), 'required', pg_temp.d(303), 'Диплом', 'Учёба', 'custom', NULL, NULL, NULL, NULL, pg_temp.ago(30)),
  (pg_temp.d(1309), pg_temp.d(1), pg_temp.d(704), 'approved', pg_temp.d(303), 'Паспорт', 'Личные', 'custom', NULL, pg_temp.d(1409), 1, NULL, pg_temp.ago(90)),
  (pg_temp.d(1310), pg_temp.d(1), pg_temp.d(704), 'required', pg_temp.d(303), 'Сертификат языка', 'Учёба', 'custom',
    ((pg_temp.today() + 2)::TIMESTAMP + TIME '12:00') AT TIME ZONE 'Asia/Bishkek', NULL, NULL, NULL, pg_temp.ago(90));
UPDATE platform.document_slots SET removed_at = pg_temp.ago(30), removed_by_membership_id = pg_temp.d(302),
  removal_reason = 'Синтетическое удаление' WHERE id = pg_temp.d(1306);
-- Пункт для визы у дела в колонке «Виза».
INSERT INTO platform.document_slots (id, organization_id, student_case_id, status, created_by_membership_id, display_label, group_label,
  intent_kind, group_code, created_at)
VALUES (pg_temp.d(1311), pg_temp.d(1), pg_temp.d(702), 'required', pg_temp.d(302), 'Фото на визу', 'Для визы',
  'custom', 'visa', pg_temp.ago(10));

INSERT INTO platform.document_versions (id, organization_id, student_case_id, document_slot_id, version_no, original_filename, declared_mime_type,
  byte_size, sha256_hex, ingest_evidence_ref, submitted_by_membership_id, created_at)
SELECT pg_temp.d(v.id), pg_temp.d(1), pg_temp.d(v.case_no), pg_temp.d(v.slot), 1, 'synthetic-' || v.id || '.pdf', 'application/pdf',
  1024, repeat('a', 64), 'rec-synthetic', pg_temp.d(v.by_member), pg_temp.ago(v.days)
FROM (VALUES (1401, 701, 1301, 305, 40), (1402, 701, 1302, 305, 3), (1404, 701, 1304, 305, 10), (1405, 701, 1305, 302, 15),
  (1409, 704, 1309, 303, 1), (1407, 703, 1307, 303, 1)) AS v(id, case_no, slot, by_member, days);

INSERT INTO platform.document_reviews (id, organization_id, student_case_id, document_slot_id, document_version_id, decision, reason,
  reviewer_membership_id, request_id, created_at)
VALUES
  (pg_temp.d(1501), pg_temp.d(1), pg_temp.d(701), pg_temp.d(1302), pg_temp.d(1402), 'correction_required', 'Нечитаемый скан',
    pg_temp.d(302), pg_temp.d(1502), pg_temp.ago(2)),
  (pg_temp.d(1503), pg_temp.d(1), pg_temp.d(704), pg_temp.d(1309), pg_temp.d(1409), 'approved', NULL,
    pg_temp.d(303), pg_temp.d(1504), pg_temp.ago(1)),
  -- Проверка в прошлом периоде: куратор А.
  (pg_temp.d(1505), pg_temp.d(1), pg_temp.d(701), pg_temp.d(1301), pg_temp.d(1401), 'approved', NULL,
    pg_temp.d(302), pg_temp.d(1506), pg_temp.ago(9));

-- ---------------------------------------------------------------------------
-- Заявки, визовое дело, задачи, заметка, переписка портала, закрытие.
-- ---------------------------------------------------------------------------
INSERT INTO platform.university_applications (id, organization_id, student_case_id, institution_name, program_name, status,
  latest_evidence_reference, created_by_membership_id, university_deadline_on, created_at)
VALUES
  (pg_temp.d(1601), pg_temp.d(1), pg_temp.d(703), 'REC China University', 'REC Programme', 'preparation', NULL, pg_temp.d(303),
    pg_temp.today() + 7, pg_temp.ago(20)),
  (pg_temp.d(1602), pg_temp.d(1), pg_temp.d(704), 'REC Italy University', 'REC Design', 'submitted', 'rec-evidence', pg_temp.d(303),
    NULL, pg_temp.ago(30)),
  (pg_temp.d(1603), pg_temp.d(1), pg_temp.d(704), 'REC Rome School', 'REC Art', 'offer', 'rec-evidence', pg_temp.d(303),
    NULL, pg_temp.ago(30));
INSERT INTO platform.university_application_events (id, organization_id, application_id, student_case_id, previous_status, new_status,
  evidence_reference, actor_membership_id, request_id, created_at)
VALUES
  (pg_temp.d(1651), pg_temp.d(1), pg_temp.d(1602), pg_temp.d(704), 'ready', 'submitted', 'rec-evidence', pg_temp.d(303),
    pg_temp.d(1661), pg_temp.ago(25)),
  (pg_temp.d(1652), pg_temp.d(1), pg_temp.d(1603), pg_temp.d(704), 'submitted', 'offer', 'rec-evidence', pg_temp.d(303),
    pg_temp.d(1662), pg_temp.ago(2));

INSERT INTO platform.visa_cases (id, organization_id, student_case_id, status, created_by_membership_id, admissions_details) VALUES
  (pg_temp.d(1701), pg_temp.d(1), pg_temp.d(704), 'docs', pg_temp.d(303),
    jsonb_build_object('passportExpiresOn', (pg_temp.today() + 10)::TEXT)),
  -- Паспорт за окном сроков, но в пределах 90 дней, и eVAL дальше 90 дней.
  (pg_temp.d(1702), pg_temp.d(1), pg_temp.d(702), 'submitted', pg_temp.d(302),
    jsonb_build_object('passportExpiresOn', (pg_temp.today() + 40)::TEXT, 'eValExpiresOn', (pg_temp.today() + 100)::TEXT));

INSERT INTO platform.visa_case_events (id, organization_id, visa_case_id, student_case_id, previous_status, new_status,
  evidence_reference, actor_membership_id, request_id, created_at)
VALUES (pg_temp.d(1751), pg_temp.d(1), pg_temp.d(1702), pg_temp.d(702), 'appointment', 'submitted', 'rec-evidence',
  pg_temp.d(302), pg_temp.d(1752), pg_temp.ago(2));

INSERT INTO platform.case_tasks (id, organization_id, student_case_id, task_type, title, assignee_membership_id, created_by_membership_id,
  status, priority, due_on, created_at)
VALUES
  (pg_temp.d(1901), pg_temp.d(1), pg_temp.d(702), 'manual', 'Записать на сдачу отпечатков', pg_temp.d(302), pg_temp.d(302),
    'open', 'high', pg_temp.today() - 5, pg_temp.ago(12)),
  (pg_temp.d(1902), pg_temp.d(1), pg_temp.d(702), 'manual', 'Собрать выписку', pg_temp.d(302), pg_temp.d(302),
    'done', 'normal', pg_temp.today() - 2, pg_temp.ago(12)),
  (pg_temp.d(1903), pg_temp.d(1), pg_temp.d(703), 'manual', 'Отправить пакет в вуз', pg_temp.d(303), pg_temp.d(303),
    'open', 'normal', pg_temp.today() + 3, pg_temp.ago(4)),
  -- Напоминание «сторожа сроков»: задача есть, а в списке сроков не повторяется.
  (pg_temp.d(1904), pg_temp.d(1), pg_temp.d(702), 'deadline_watch', 'Срок документа — «Фото на визу»', pg_temp.d(302),
    pg_temp.d(301), 'open', 'high', pg_temp.today() - 1, pg_temp.ago(2));
-- Задача на сегодня, время которой уже прошло: просрочена, а не «на сегодня».
INSERT INTO platform.case_tasks (id, organization_id, student_case_id, task_type, title, assignee_membership_id, created_by_membership_id,
  status, priority, due_at, created_at)
VALUES (pg_temp.d(1905), pg_temp.d(1), pg_temp.d(703), 'manual', 'Позвонить в вуз', pg_temp.d(303), pg_temp.d(303),
  'open', 'normal', pg_temp.today()::TIMESTAMP AT TIME ZONE 'Asia/Bishkek', pg_temp.ago(1));
INSERT INTO platform.case_tasks (id, organization_id, student_case_id, task_type, title, assignee_membership_id, created_by_membership_id,
  status, priority, due_on, created_at)
VALUES (pg_temp.d(1906), pg_temp.d(1), pg_temp.d(708), 'manual', 'Отправить справку', pg_temp.d(302), pg_temp.d(302),
  'open', 'normal', pg_temp.today() - 3, pg_temp.ago(6));
-- Просроченная задача закрытого дела («Задачи» её показывают, отчёт ОЗО берёт только идущие) и задача «заблокирована».
INSERT INTO platform.case_tasks (id, organization_id, student_case_id, task_type, title, assignee_membership_id, created_by_membership_id,
  status, priority, due_on, created_at)
VALUES
  (pg_temp.d(1907), pg_temp.d(1), pg_temp.d(706), 'manual', 'Отправить копию диплома', pg_temp.d(302), pg_temp.d(302),
    'open', 'normal', pg_temp.today() - 4, pg_temp.ago(20)),
  (pg_temp.d(1908), pg_temp.d(1), pg_temp.d(704), 'manual', 'Получить ответ вуза', pg_temp.d(303), pg_temp.d(303),
    'blocked', 'normal', pg_temp.today() - 1, pg_temp.ago(3));
INSERT INTO platform.student_profiles (id, organization_id, student_case_id, preferred_display_name, consent_status,
  created_by_membership_id, updated_by_membership_id)
VALUES (pg_temp.d(2201), pg_temp.d(1), pg_temp.d(705), 'Нурлан', 'not_recorded', pg_temp.d(302), pg_temp.d(302)),
  (pg_temp.d(2202), pg_temp.d(1), pg_temp.d(701), 'Алия', 'not_recorded', pg_temp.d(302), pg_temp.d(302)),
  (pg_temp.d(2203), pg_temp.d(1), pg_temp.d(702), 'Бек', 'not_recorded', pg_temp.d(302), pg_temp.d(302));
-- Анкеты, «Паспорт действует до»: 701 — подтверждено (+60 дней), 702 — не проверено и уже кончился, 705 — не дата.
INSERT INTO platform.student_profile_fields (organization_id, student_case_id, student_profile_id, field_key, value,
  review_state, profile_revision, reviewed_at, reviewed_by_membership_id)
VALUES
  (pg_temp.d(1), pg_temp.d(701), pg_temp.d(2202), 'passport_expiry_date', (pg_temp.today() + 60)::TEXT,
    'confirmed', 1, pg_temp.ago(1), pg_temp.d(302)),
  (pg_temp.d(1), pg_temp.d(702), pg_temp.d(2203), 'passport_expiry_date', (pg_temp.today() - 3)::TEXT,
    'needs_review', 1, NULL, NULL),
  (pg_temp.d(1), pg_temp.d(705), pg_temp.d(2201), 'passport_expiry_date', '2026-02-30', 'needs_review', 1,
    NULL, NULL);
INSERT INTO platform.case_task_events (id, organization_id, case_task_id, student_case_id, previous_status, new_status,
  previous_assignee_membership_id, new_assignee_membership_id, actor_membership_id, request_id, created_at)
VALUES (pg_temp.d(1951), pg_temp.d(1), pg_temp.d(1902), pg_temp.d(702), 'open', 'done', pg_temp.d(302),
  pg_temp.d(302), pg_temp.d(302), pg_temp.d(1961), pg_temp.ago(1));

INSERT INTO platform.case_notes (organization_id, student_case_id, body, created_by_membership_id, created_at) VALUES
  (pg_temp.d(1), pg_temp.d(702), 'Синтетическая заметка', pg_temp.d(302), pg_temp.ago(1));

INSERT INTO platform.case_chat_messages (id, organization_id, student_case_id, author_membership_id, body, created_at) VALUES
  (pg_temp.d(2001), pg_temp.d(1), pg_temp.d(701), pg_temp.d(305), 'Синтетический вопрос', pg_temp.ago(1)),
  (pg_temp.d(2002), pg_temp.d(1), pg_temp.d(701), pg_temp.d(302), 'Синтетический ответ', pg_temp.ago(1));

INSERT INTO platform.student_case_lifecycle_events (id, organization_id, student_case_id, event_type, previous_state, new_state,
  actor_membership_id, reason, request_id, created_at)
VALUES (pg_temp.d(2101), pg_temp.d(1), pg_temp.d(706), 'closed', 'active', 'closed', pg_temp.d(301), 'Синтетическое закрытие',
  pg_temp.d(2102), pg_temp.ago(2));

-- ---------------------------------------------------------------------------
-- Журнал действий. Что считается работой: 701 перевод в «Документы» (40 дней) и заметка (20 дней); 702 перевод в визу
-- (4 дня) и заметка (1 день); 704 перевод в «Ждём ответ» (25 дней) и действие админа по заявке (3 дня); 706 закрытие
-- (2 дня, админ) и перевод (10 дней).
-- Не считаются: действие студента 701, чтение дела 703, деньги 705, смена куратора 708.
-- ---------------------------------------------------------------------------
INSERT INTO platform.audit_events (id, organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
  resource_id, before_state, after_state, reason, request_id, created_at)
SELECT pg_temp.d(e.n), pg_temp.d(1), 'user', pg_temp.d(200 + e.who), 'auth:' || pg_temp.d(100 + e.who)::TEXT, e.action,
  e.rtype, pg_temp.d(e.rid), e.before_state, e.after_state, 'synthetic', pg_temp.d(e.req), pg_temp.ago(e.days)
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

-- Продажи, лиды, переписки и звонки (ОП).
CREATE TEMP TABLE clock(today DATE NOT NULL, now_at TIMESTAMPTZ NOT NULL);
INSERT INTO clock VALUES ((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE, date_trunc('second', clock_timestamp()));


SET LOCAL session_replication_role = replica;


-- «Отчёт продаж»: 2001 Sept sale (USD 2000, paid 1000 + extra 100), 2002 Oct refusal, 2003 undated, 2004 archived, 2005 Nov.
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, archived)
VALUES (pg_temp.d(2001), pg_temp.d(1), '2026-09-01', 'manual', pg_temp.sale_fields('2026-09-05', 'REC Alpha', 'China', '200000', 'USD', '100000'), FALSE),
  (pg_temp.d(2002), pg_temp.d(1), '2026-10-01', 'manual', pg_temp.sale_fields('2026-10-02', 'REC Beta', 'Malaysia', '100000', 'USD', '50000'), FALSE),
  (pg_temp.d(2003), pg_temp.d(1), '2026-10-01', 'manual', pg_temp.sale_fields(NULL, 'rec  alpha.', 'China', '100000', 'USD', '0'), FALSE),
  (pg_temp.d(2004), pg_temp.d(1), '2026-10-01', 'manual', pg_temp.sale_fields('2026-10-03', 'REC Beta', 'China', '100000', 'USD', '0'), TRUE),
  -- 2005: первая оплата записана только текстом, потом пришла доплата: долг по такой записи не считается, как на экране.
  (pg_temp.d(2005), pg_temp.d(1), '2026-11-01', 'manual', pg_temp.sale_fields('2026-11-01', 'REC Alpha', 'China', '300000', 'EUR', NULL), FALSE);
-- 2007: продажа «на проверке» (needs_review) в ноябре.
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, archived)
VALUES (pg_temp.d(2007), pg_temp.d(1), '2026-11-01', 'manual',
  pg_temp.sale_fields('2026-11-15', 'REC Beta', 'China', '100000', 'USD', '20000') || '{"needs_review": true}'::JSONB, FALSE);
-- 2008: оплата сомами по договору в USD (пересчитывается по курсу EVO). 2009: оплата в USD по договору в EUR, курса EUR
-- нет: остатка у такой продажи нет.
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, archived)
VALUES (pg_temp.d(2008), pg_temp.d(1), '2026-11-01', 'manual',
    pg_temp.sale_fields('2026-11-16', 'REC Alpha', 'China', '100000', 'USD', '875000') || '{"paid_currency": "KGS"}'::JSONB, FALSE),
  (pg_temp.d(2009), pg_temp.d(1), '2026-11-01', 'manual',
    pg_temp.sale_fields('2026-11-17', 'REC Beta', 'China', '100000', 'EUR', '30000') || '{"paid_currency": "USD"}'::JSONB, FALSE);
-- 2010: оплата не записана совсем — на экране «Оплата не указана».
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, archived)
VALUES (pg_temp.d(2010), pg_temp.d(1), '2026-11-01', 'manual', pg_temp.sale_fields('2026-11-18', 'REC Beta', 'China', '100000', 'USD', NULL), FALSE);
-- 2006: обычная продажа на той неделе, что сверяется (05–11.10).
INSERT INTO platform_private.sales_register(id, organization_id, report_month, source_kind, fields, archived)
VALUES (pg_temp.d(2006), pg_temp.d(1), '2026-10-01', 'manual', pg_temp.sale_fields('2026-10-07', 'REC Beta', 'China', '150000', 'USD', '50000'), FALSE);
UPDATE platform_private.sales_register SET withdrawal_kind = 'partial', withdrawn_at = '2026-10-20 10:00+06',
  withdrawn_by_membership_id = pg_temp.d(301), withdrawal_note = 'REC secret refusal' WHERE id = pg_temp.d(2002);
UPDATE platform_private.sales_register SET parent_name = 'REC Fictional parent', parent_phone = '+996550513002',
  receipt_note = 'REC secret receipt' WHERE id = pg_temp.d(2001);
INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency, note,
  created_by_membership_id)
VALUES (pg_temp.d(2101), pg_temp.d(1), pg_temp.d(2001), '2026-09-20', 10000, 'USD', 'REC secret extra', pg_temp.d(301)),
  (pg_temp.d(2102), pg_temp.d(1), pg_temp.d(2005), '2026-11-02', 100000, 'EUR', 'REC secret extra', pg_temp.d(301));
INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id)
VALUES (pg_temp.d(1), 'USD', 87.5, pg_temp.d(301));
INSERT INTO platform_private.sales_register_targets(organization_id, report_month, manager_label, target_count)
VALUES (pg_temp.d(1), '2026-10-01', NULL, 40), (pg_temp.d(1), '2026-10-01', 'REC Alpha', 5);

-- Лиды. 3001 qualified (overdue step), 3002 new (nobody), 3003 amoCRM (step today), 3004 old, 3005 closed, 3006 test,
-- 3007 handed off, 3008 fresh, 3009 amoCRM closed without any recorded stage change. September (before the transfer day):
-- 3010 imported open test card without stage records, 3011 imported closed card moved on from a held meeting, 3012
-- imported closed card that stands on «qualified» without records.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
SELECT pg_temp.d(3100 + n), pg_temp.d(1), 'REC Fictional client ' || n,
  platform_private.normalize_person_name('REC Fictional client ' || n), '+9965505131' || lpad(n::TEXT, 2, '0'),
  platform_private.normalize_person_phone('+9965505131' || lpad(n::TEXT, 2, '0')), 'active'
FROM generate_series(1, 12) n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at, next_action_text, next_action_due_date, is_test)
SELECT pg_temp.d(3000 + l.n), pg_temp.d(1), pg_temp.d(3100 + l.n),
  CASE WHEN l.owner IS NULL THEN NULL ELSE pg_temp.d(l.owner) END, l.stage, l.source,
  l.lifecycle::platform.lead_lifecycle_state, l.created, l.created,
  CASE WHEN l.step IS NULL THEN NULL ELSE 'REC secret next step' END,
  CASE l.step WHEN 'overdue' THEN (SELECT today FROM clock) - 1 WHEN 'today' THEN (SELECT today FROM clock) END, l.test
FROM (VALUES
  (1, 304, 'qualified', 'whatsapp', 'open', TIMESTAMPTZ '2026-10-05 10:00+06', 'overdue', FALSE),
  (2, NULL::INTEGER, 'new', 'phone_call', 'open', TIMESTAMPTZ '2026-10-06 10:00+06', NULL, FALSE),
  (3, 309, 'meeting_scheduled', 'other', 'open', TIMESTAMPTZ '2026-10-07 10:00+06', 'today', FALSE),
  (4, 304, 'no_answer', 'whatsapp', 'open', TIMESTAMPTZ '2026-08-01 10:00+06', NULL, FALSE),
  (5, 304, 'new', 'whatsapp', 'disqualified', TIMESTAMPTZ '2026-10-08 10:00+06', NULL, FALSE),
  (6, 304, 'new', 'whatsapp', 'open', TIMESTAMPTZ '2026-10-09 10:00+06', NULL, TRUE),
  (7, 309, 'qualified', 'instagram', 'open', TIMESTAMPTZ '2026-10-10 10:00+06', NULL, FALSE),
  (8, 309, 'new', 'website', 'open', (SELECT now_at FROM clock) - INTERVAL '1 day', NULL, FALSE),
  (9, 309, 'new', 'whatsapp', 'disqualified', TIMESTAMPTZ '2026-10-12 10:00+06', NULL, FALSE),
  (10, 309, 'new', 'other', 'open', TIMESTAMPTZ '2026-09-05 10:00+06', NULL, TRUE),
  (11, 309, 'no_answer', 'other', 'disqualified', TIMESTAMPTZ '2026-09-06 10:00+06', NULL, FALSE),
  (12, 309, 'qualified', 'other', 'disqualified', TIMESTAMPTZ '2026-09-07 10:00+06', NULL, FALSE))
  AS l(n, owner, stage, source, lifecycle, created, step, test);
-- 3003 и 3009 перенесены из amoCRM (дата карточки — дата сделки); у 3001 сделка дописана в уже существующую карточку:
-- он не перенесённый. Карточку 3002 завёл звонок с незнакомого номера. День переноса — 16.10: дописанная сделка (её
-- загрузили раньше) его не сдвигает.
INSERT INTO platform.external_identifiers(organization_id, source_system, external_object_type, external_identifier, observed_at,
  imported_at, lead_id)
VALUES (pg_temp.d(1), 'amocrm', 'lead', 'rec-amo-1', TIMESTAMPTZ '2026-10-07 10:00+06', TIMESTAMPTZ '2026-10-16 09:00+06',
    pg_temp.d(3003)),
  (pg_temp.d(1), 'amocrm', 'lead', 'rec-amo-2', TIMESTAMPTZ '2026-10-01 10:00+06', TIMESTAMPTZ '2026-10-02 09:00+06',
    pg_temp.d(3001)),
  (pg_temp.d(1), 'amocrm', 'lead', 'rec-amo-3', TIMESTAMPTZ '2026-10-12 10:00+06', TIMESTAMPTZ '2026-10-18 10:00+06',
    pg_temp.d(3009)),
  (pg_temp.d(1), 'amocrm', 'lead', 'rec-amo-4', TIMESTAMPTZ '2026-09-05 10:00+06', TIMESTAMPTZ '2026-10-17 10:00+06',
    pg_temp.d(3010)),
  (pg_temp.d(1), 'amocrm', 'lead', 'rec-amo-5', TIMESTAMPTZ '2026-09-06 10:00+06', TIMESTAMPTZ '2026-10-17 10:00+06',
    pg_temp.d(3011)),
  (pg_temp.d(1), 'amocrm', 'lead', 'rec-amo-6', TIMESTAMPTZ '2026-09-07 10:00+06', TIMESTAMPTZ '2026-10-17 10:00+06',
    pg_temp.d(3012)),
  (pg_temp.d(1), 'beeline_pbx', 'call_lead', 'rec-call-2', TIMESTAMPTZ '2026-10-06 10:00+06', NULL, pg_temp.d(3002));
-- Подтверждённые смены этапа: квитанция и запись журнала с тем же request_id.
CREATE TEMP TABLE moves(n INTEGER, lead INTEGER, from_stage TEXT, to_stage TEXT, at TIMESTAMPTZ);
INSERT INTO moves VALUES (1, 3001, 'new', 'qualified', '2026-10-05 12:00+06'),
  (2, 3003, 'new', 'meeting_scheduled', '2026-10-08 12:00+06'), (3, 3007, 'new', 'qualified', '2026-10-11 12:00+06'),
  (4, 3005, 'new', 'meeting_completed', '2026-10-09 12:00+06'),
  (5, 3011, 'meeting_completed', 'no_answer', '2026-09-10 12:00+06');
INSERT INTO platform_private.sales_lead_workflow_receipts(request_id, organization_id, actor_membership_id, actor_profile_id,
  lead_id, expected_workflow_version, desired_stage_key, clear_next_action, resulting_workflow_version, result, created_at)
SELECT pg_temp.d(3200 + m.n), pg_temp.d(1), pg_temp.d(304), pg_temp.d(204), pg_temp.d(m.lead), 1,
  m.to_stage, TRUE, 2, '{}'::JSONB, m.at FROM moves m;
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id, created_at)
SELECT pg_temp.d(1), 'system', 'rec', 'lead.sales.workflow.changed', 'lead', pg_temp.d(m.lead),
  jsonb_build_object('stage_key', m.from_stage), jsonb_build_object('stage_key', m.to_stage), 'synthetic',
  pg_temp.d(3200 + m.n), m.at FROM moves m;
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  after_state, reason, request_id, created_at)
VALUES (pg_temp.d(1), 'system', 'rec', 'lead.lifecycle.change', 'lead', pg_temp.d(3005),
  '{"lifecycle":"closed","reason":"other"}', 'synthetic', pg_temp.d(3300), '2026-10-20 12:00+06');
-- Сентябрьские закрытия: десять за одну минуту — пачка; девять за другую минуту и одно отдельное — нет.
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  after_state, reason, request_id, created_at)
SELECT pg_temp.d(1), 'system', 'rec', 'lead.lifecycle.change', 'lead', pg_temp.d(3012),
  '{"lifecycle":"closed","reason":"other"}', 'synthetic', pg_temp.d(3310 + k.n), k.at
FROM (SELECT g AS n, TIMESTAMPTZ '2026-09-15 12:00:00+06' + g * INTERVAL '1 second' AS at FROM generate_series(1, 10) g
  UNION ALL SELECT g, TIMESTAMPTZ '2026-09-17 09:00:00+06' + g * INTERVAL '1 second' FROM generate_series(11, 19) g
  UNION ALL SELECT 20, TIMESTAMPTZ '2026-09-16 10:00:00+06') k;
-- 3007 передан в сопровождение.
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, source_key, student_display_name,
  operational_stage, state, handoff_at, current_scope_id, current_scope_version, pipeline_stage, canonical_client_id, canonical_lead_id)
VALUES (pg_temp.d(3400), pg_temp.d(1), pg_temp.d(309), 'synthetic:rec:1', 'REC Fictional student',
  'contract_confirmed', 'pending', NULL, pg_temp.d(401), 1, 'new', pg_temp.d(3107), pg_temp.d(3007));
INSERT INTO platform.sales_admissions_handoffs(organization_id, lead_id, client_id, student_case_id, source_key, handoff_mode,
  reason, actor_membership_id, actor_profile_id, admissions_owner_membership_id, gate_version, gate_state, workflow_version,
  sales_context, client_context, provenance, conversation_links, handed_off_at)
VALUES (pg_temp.d(1), pg_temp.d(3007), pg_temp.d(3107), pg_temp.d(3400), 'canonical-lead:' || pg_temp.d(3007),
  'normal', 'synthetic', pg_temp.d(309), pg_temp.d(209), pg_temp.d(301), 1, 'satisfied', 1, '{}', '{}', '[]', '[]',
  '2026-10-15 12:00+06');

-- Переписки: 1 ждёт 30 часов (лид 3001), 2 отвечена за 20 минут, 3 отвечена за 5 и снова ждёт, 4 уже студент, 5 куратора,
-- 6 ждёт 10 дней на закрытом лиде, 7 — тестового лида и ждёт 4 часа.
INSERT INTO platform_private.wazzup_channels(organization_id, channel_id, transport, phone_last4, phone_sha256, request_id)
VALUES (pg_temp.d(1), pg_temp.d(9001), 'whatsapp', '0513', repeat('b', 64), pg_temp.d(9101));
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue,
  student_case_id, current_curator_membership_id, subject, current_scope_id, current_scope_version,
  created_from_webhook_event_id, canonical_client_id, canonical_lead_id, sales_authority_source, wazzup_channel_id,
  amocrm_account_id, amocrm_lead_id, amocrm_contact_id)
SELECT pg_temp.d(4000 + c.n), pg_temp.d(1), pg_temp.d(301),
  CASE WHEN c.n = 5 THEN 'curator' ELSE 'sales' END::platform.communication_queue,
  CASE WHEN c.n = 5 THEN pg_temp.d(3400) END, CASE WHEN c.n = 5 THEN pg_temp.d(309) END, 'REC chat ' || c.n,
  pg_temp.d(401), 1, pg_temp.d(4100 + c.n), pg_temp.d(3100 + c.lead), pg_temp.d(3000 + c.lead),
  CASE WHEN c.n = 5 THEN 'provider_linked' ELSE 'platform_intake' END, pg_temp.d(9001),
  CASE WHEN c.n = 5 THEN 513 END, CASE WHEN c.n = 5 THEN 5130005 END, CASE WHEN c.n = 5 THEN 5139005 END
FROM (VALUES (1, 1), (2, 2), (3, 3), (4, 7), (5, 8), (6, 5), (7, 6)) AS c(n, lead);
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction,
  body_text, language, source_webhook_event_id, created_at, message_identity_source)
SELECT pg_temp.d(5000 + m.ord), pg_temp.d(1), pg_temp.d(4000 + m.chat), pg_temp.d(9999),
  m.direction::platform.communication_direction, 'REC secret message ' || m.ord, 'ru', pg_temp.d(5100 + m.ord), m.at,
  'private_waha_history_binding'
FROM (VALUES
  (1, 1, 'inbound', (SELECT now_at FROM clock) - INTERVAL '30 hours'),
  (2, 2, 'inbound', TIMESTAMPTZ '2026-10-05 10:00+06'), (3, 2, 'outbound', TIMESTAMPTZ '2026-10-05 10:20+06'),
  (4, 3, 'inbound', TIMESTAMPTZ '2026-10-06 10:00+06'), (5, 3, 'outbound', TIMESTAMPTZ '2026-10-06 10:05+06'),
  (6, 3, 'inbound', (SELECT now_at FROM clock) - INTERVAL '10 minutes'),
  (7, 4, 'outbound', TIMESTAMPTZ '2026-10-07 10:00+06'), (8, 4, 'inbound', (SELECT now_at FROM clock) - INTERVAL '2 hours'),
  (9, 5, 'inbound', TIMESTAMPTZ '2026-10-07 10:00+06'),
  (11, 7, 'inbound', TIMESTAMPTZ '2026-10-08 10:00+06'), (12, 7, 'outbound', TIMESTAMPTZ '2026-10-08 11:00+06'),
  (10, 6, 'inbound', (SELECT now_at FROM clock) - INTERVAL '10 days'),
  (13, 7, 'inbound', (SELECT now_at FROM clock) - INTERVAL '4 hours'))
  AS m(ord, chat, direction, at);

-- Звонки: пропущенный без перезвона и отвеченный исходящий.
INSERT INTO platform_private.telephony_settings(organization_id, ui_enabled, working_days, work_from, work_to)
VALUES (pg_temp.d(1), TRUE, '{1,2,3,4,5,6,7}', '00:00', '23:59');
INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, state, outcome, outcome_source,
  started_at, answered_at, ended_at, talk_seconds, client_phone, client_id, lead_id, membership_id, match_state, created_via)
VALUES
  (pg_temp.d(6001), pg_temp.d(1), 'rec-1', 'in', 'ended', 'missed', 'webhook', '2026-10-06 11:00+06', NULL,
    '2026-10-06 11:01+06', 0, '+996550513101', pg_temp.d(3101), pg_temp.d(3001), NULL, 'matched', 'webhook'),
  (pg_temp.d(6002), pg_temp.d(1), 'rec-2', 'out', 'ended', 'answered', 'webhook', '2026-10-06 12:00+06',
    '2026-10-06 12:00:10+06', '2026-10-06 12:05+06', 290, '+996550513102', pg_temp.d(3102), pg_temp.d(3002),
    pg_temp.d(304), 'matched', 'webhook');
-- У исходящего есть нога сотрудника, у входящего — ни одной: он «без сотрудника».
INSERT INTO platform_private.telephony_call_legs(organization_id, call_id, pbx_user, membership_id, state, leg_started_at,
  leg_start_source, talk_seconds)
VALUES (pg_temp.d(1), pg_temp.d(6002), 'rec-seller', pg_temp.d(304), 'completed', '2026-10-06 12:00+06',
  'history', 290);

-- Лид 3002 интересуется Европой; чат 7 — тестового лида.
UPDATE platform.leads SET interest_direction = 'EU' WHERE id = pg_temp.d(3002);
SET LOCAL session_replication_role = origin;

-- Деньги по делам: «Долги студентов» и «Получено за месяц». Продажа 2001 (сентябрь) связана с переданным в ОЗО делом 3400,
-- поэтому первая оплата по записи и платёж по делу — одни деньги (двойного счёта быть не должно). Продажа 2005 (ноябрь,
-- EUR) связана с делом 702. У дела 701 — плата EVO в USD с частичной оплатой в ноябре и расход третьим лицам (не долг EVO);
-- у дела 704 — плата в CNY без курса и платёж в USD: долг в другой валюте без курса не считается.
SET LOCAL session_replication_role = replica;
UPDATE platform_private.sales_register SET linked_lead_id = pg_temp.d(3007) WHERE id = pg_temp.d(2001);
UPDATE platform.student_cases SET canonical_lead_id = pg_temp.d(3001) WHERE id = pg_temp.d(702);
UPDATE platform_private.sales_register SET linked_lead_id = pg_temp.d(3001) WHERE id = pg_temp.d(2005);
INSERT INTO platform.payment_obligations(id, organization_id, student_case_id, label, category, amount_minor, currency, due_at,
  next_action, total_paid_minor, total_refunded_minor, created_by_membership_id, created_at)
VALUES
  (pg_temp.d(8001), pg_temp.d(1), pg_temp.d(3400), 'Услуга EVO', 'evo_service_fee', 200000, 'USD', '2026-10-01 12:00+06', 'Напомнить', 130000, 0, pg_temp.d(301), '2026-09-05 09:00+06'),
  (pg_temp.d(8002), pg_temp.d(1), pg_temp.d(701), 'Услуга EVO', 'evo_service_fee', 150000, 'USD', pg_temp.ago(10), 'Напомнить', 50000, 0, pg_temp.d(301), pg_temp.ago(60)),
  (pg_temp.d(8003), pg_temp.d(1), pg_temp.d(701), 'Перевод документов', 'third_party_cost', 7000, 'USD', NULL, 'Напомнить', 7000, 0, pg_temp.d(301), pg_temp.ago(30)),
  (pg_temp.d(8004), pg_temp.d(1), pg_temp.d(702), 'Услуга EVO', 'evo_service_fee', 300000, 'EUR', pg_temp.ago(-20), 'Напомнить', 100000, 0, pg_temp.d(301), '2026-11-01 09:00+06'),
  (pg_temp.d(8005), pg_temp.d(1), pg_temp.d(704), 'Услуга EVO', 'evo_service_fee', 900000, 'CNY', NULL, 'Напомнить', 0, 0, pg_temp.d(301), pg_temp.ago(90));
INSERT INTO platform.payment_event_records(id, organization_id, student_case_id, payment_obligation_id, event_type,
  amount_minor, currency, occurred_at, source_key, actor_membership_id, request_id)
VALUES
  (pg_temp.d(8101), pg_temp.d(1), pg_temp.d(3400), pg_temp.d(8001), 'payment', 100000, 'USD', '2026-09-05 12:00+06', 'rec:8101', pg_temp.d(301), pg_temp.d(8201)),
  (pg_temp.d(8102), pg_temp.d(1), pg_temp.d(3400), pg_temp.d(8001), 'payment', 30000, 'USD', '2026-10-10 12:00+06', 'rec:8102', pg_temp.d(301), pg_temp.d(8202)),
  (pg_temp.d(8103), pg_temp.d(1), pg_temp.d(701), pg_temp.d(8002), 'payment', 50000, 'USD', '2026-11-12 12:00+06', 'rec:8103', pg_temp.d(301), pg_temp.d(8203)),
  (pg_temp.d(8104), pg_temp.d(1), pg_temp.d(701), pg_temp.d(8003), 'payment', 7000, 'USD', '2026-11-13 12:00+06', 'rec:8104', pg_temp.d(301), pg_temp.d(8204)),
  (pg_temp.d(8105), pg_temp.d(1), pg_temp.d(702), pg_temp.d(8004), 'payment', 100000, 'EUR', '2026-11-02 12:00+06', 'rec:8105', pg_temp.d(301), pg_temp.d(8205)),
  (pg_temp.d(8106), pg_temp.d(1), pg_temp.d(704), pg_temp.d(8005), 'payment', 10000, 'USD', '2026-10-07 12:00+06', 'rec:8106', pg_temp.d(301), pg_temp.d(8206));
SET LOCAL session_replication_role = origin;

-- Ноябрь, «обычный месяц»: новый лид (Instagram), квалифицирован продавцом, и его пропущенный звонок без перезвона.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
VALUES (pg_temp.d(3113), pg_temp.d(1), 'REC Fictional client 13', platform_private.normalize_person_name('REC Fictional client 13'),
  '+996550513113', platform_private.normalize_person_phone('+996550513113'), 'active');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state,
  created_at, updated_at, is_test)
VALUES (pg_temp.d(3013), pg_temp.d(1), pg_temp.d(3113), pg_temp.d(304), 'qualified', 'instagram', 'open',
  '2026-11-10 10:00+06', '2026-11-10 12:00+06', FALSE);
INSERT INTO platform_private.sales_lead_workflow_receipts(request_id, organization_id, actor_membership_id, actor_profile_id,
  lead_id, expected_workflow_version, desired_stage_key, clear_next_action, resulting_workflow_version, result, created_at)
VALUES (pg_temp.d(3213), pg_temp.d(1), pg_temp.d(304), pg_temp.d(204), pg_temp.d(3013), 1, 'qualified', TRUE, 2, '{}'::JSONB,
  '2026-11-10 12:00+06');
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id, created_at)
VALUES (pg_temp.d(1), 'system', 'rec', 'lead.sales.workflow.changed', 'lead', pg_temp.d(3013), '{"stage_key":"new"}',
  '{"stage_key":"qualified"}', 'synthetic', pg_temp.d(3213), '2026-11-10 12:00+06');
INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, state, outcome, outcome_source,
  started_at, answered_at, ended_at, talk_seconds, client_phone, client_id, lead_id, membership_id, match_state, created_via)
VALUES (pg_temp.d(6003), pg_temp.d(1), 'rec-3', 'in', 'ended', 'missed', 'webhook', '2026-11-11 11:00+06', NULL,
  '2026-11-11 11:01+06', 0, '+996550513113', pg_temp.d(3113), pg_temp.d(3013), NULL, 'matched', 'webhook');
-- И лид, закрытый как «Это партнёр» (514): ни «Маркетинг», ни «Аналитик» новым клиентом его не считают.
INSERT INTO platform_private.b2b_partners(id, organization_id, name, name_key, kind, source)
VALUES (pg_temp.d(9001), pg_temp.d(1), 'REC Fictional school', 'rec fictional school', 'school', 'manual');
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
VALUES (pg_temp.d(3114), pg_temp.d(1), 'REC Fictional school contact', platform_private.normalize_person_name('REC Fictional school contact'),
  '+996550513114', platform_private.normalize_person_phone('+996550513114'), 'active');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state,
  created_at, updated_at, is_test)
VALUES (pg_temp.d(3014), pg_temp.d(1), pg_temp.d(3114), pg_temp.d(304), 'new', 'instagram', 'disqualified',
  '2026-11-12 10:00+06', '2026-11-12 12:00+06', FALSE);
INSERT INTO platform_private.b2b_closed_leads(organization_id, lead_id, partner_id, closed_at)
VALUES (pg_temp.d(1), pg_temp.d(3014), pg_temp.d(9001), '2026-11-12 12:00+06');
-- Новый лид без ответственного с привязанным чатом Wazzup, который ждёт ответа: только такой доска «Продажи» ставит в
-- «Неразобранное». У лида 3002 чат без привязки: доска показывает его в «Лид распределён».
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
VALUES (pg_temp.d(3115), pg_temp.d(1), 'REC Fictional client 15', platform_private.normalize_person_name('REC Fictional client 15'),
  '+996550513115', platform_private.normalize_person_phone('+996550513115'), 'active');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state,
  created_at, updated_at, is_test)
VALUES (pg_temp.d(3015), pg_temp.d(1), pg_temp.d(3115), NULL, 'new', 'whatsapp', 'open', '2026-11-13 10:00+06',
  '2026-11-13 10:00+06', FALSE);
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject,
  current_scope_id, current_scope_version, created_from_webhook_event_id, canonical_client_id, canonical_lead_id,
  sales_authority_source, wazzup_channel_id)
VALUES (pg_temp.d(4008), pg_temp.d(1), pg_temp.d(301), 'sales', 'REC chat 8', pg_temp.d(401), 1, pg_temp.d(4108),
  pg_temp.d(3115), pg_temp.d(3015), 'platform_intake', pg_temp.d(9001));
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction,
  body_text, language, source_webhook_event_id, created_at, message_identity_source)
VALUES (pg_temp.d(5014), pg_temp.d(1), pg_temp.d(4008), pg_temp.d(9999), 'inbound', 'REC secret message 14', 'ru',
  pg_temp.d(5114), (SELECT now_at FROM clock) - INTERVAL '3 hours', 'private_waha_history_binding');
INSERT INTO platform_private.wazzup_chat_bindings(organization_id, channel_id, chat_digits, conversation_id,
  source_webhook_event_id, identity_state)
VALUES (pg_temp.d(1), pg_temp.d(9001), '996550513115', pg_temp.d(4008), pg_temp.d(5114), 'new_client');
SET LOCAL session_replication_role = origin;
-- Доска «Продажи» отдаёт лидов, только если этап, ответственный и шаг каждого подтверждены квитанциями и журналом
-- (иначе sales_stage_entry_evidence_inconsistent). Приводим выдуманные квитанции к виду, что пишет mutate_sales_lead_workflow:
-- последняя квитанция повторяет нынешнее состояние лида, без смены этапа (в переходы и «застрявшие» она не попадает).
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.sales_lead_workflow_receipts(request_id, organization_id, actor_membership_id, actor_profile_id,
  lead_id, expected_workflow_version, desired_stage_key, desired_owner_membership_id, desired_next_action_text,
  desired_next_action_due_date, clear_next_action, resulting_workflow_version, result, created_at)
SELECT gen_random_uuid(), l.organization_id, pg_temp.d(304), pg_temp.d(204), l.id, v.version, l.stage_key,
  l.current_owner_membership_id, l.next_action_text, l.next_action_due_date, l.next_action_text IS NULL, v.version + 1,
  '{}'::JSONB, l.updated_at
FROM platform.leads l
CROSS JOIN LATERAL (SELECT COALESCE(max(r.resulting_workflow_version), 1) AS version
  FROM platform_private.sales_lead_workflow_receipts r WHERE r.organization_id = l.organization_id AND r.lead_id = l.id) v
WHERE l.organization_id = pg_temp.d(1) AND (l.next_action_text IS NOT NULL OR EXISTS (SELECT 1
  FROM platform_private.sales_lead_workflow_receipts r WHERE r.organization_id = l.organization_id AND r.lead_id = l.id));
UPDATE platform.leads l SET workflow_version = v.version
FROM (SELECT lead_id, max(resulting_workflow_version) AS version FROM platform_private.sales_lead_workflow_receipts
  WHERE organization_id = pg_temp.d(1) GROUP BY lead_id) v
WHERE l.organization_id = pg_temp.d(1) AND l.id = v.lead_id;
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id, created_at)
SELECT r.organization_id, 'system', 'rec', 'lead.sales.workflow.changed', 'lead', r.lead_id,
  jsonb_build_object('stage_key', r.desired_stage_key), jsonb_build_object('stage_key', r.desired_stage_key),
  'sales_workflow_update', r.request_id, r.created_at
FROM platform_private.sales_lead_workflow_receipts r
WHERE r.organization_id = pg_temp.d(1) AND NOT EXISTS (SELECT 1 FROM platform.audit_events e WHERE e.request_id = r.request_id);
UPDATE platform.audit_events e SET actor_kind = 'user', actor_profile_id = r.actor_profile_id,
  actor_membership_id = r.actor_membership_id, actor_principal = 'auth:' || p.auth_user_id::TEXT,
  reason = COALESCE(r.requested_reason, 'sales_workflow_update'), resulting_version = r.resulting_workflow_version,
  before_state = e.before_state || jsonb_build_object('workflow_version', r.expected_workflow_version),
  after_state = e.after_state || jsonb_build_object('stage_key', r.desired_stage_key,
    'current_owner_membership_id', r.desired_owner_membership_id, 'next_action_text', r.desired_next_action_text,
    'next_action_due_date', r.desired_next_action_due_date, 'workflow_version', r.resulting_workflow_version)
FROM platform_private.sales_lead_workflow_receipts r JOIN platform.profiles p ON p.id = r.actor_profile_id
WHERE r.organization_id = pg_temp.d(1) AND e.request_id = r.request_id;
UPDATE platform_private.sales_lead_workflow_receipts r SET result = jsonb_build_object('request_id', r.request_id,
  'organization_id', r.organization_id, 'lead_id', r.lead_id, 'stage_key', r.desired_stage_key,
  'current_owner_membership_id', r.desired_owner_membership_id, 'next_action_text', r.desired_next_action_text,
  'next_action_due_date', r.desired_next_action_due_date, 'workflow_version', r.resulting_workflow_version,
  'changed_at', r.created_at)
WHERE r.organization_id = pg_temp.d(1);
SET LOCAL session_replication_role = origin;
