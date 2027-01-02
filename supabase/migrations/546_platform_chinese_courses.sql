-- ============================================================
-- 546_platform_chinese_courses.sql
--
-- Курсы китайского с записью из Портала и приложения (задача 31.12.2026, docs/design/v3/product.md). Настоящий
-- администратор (как у урока 417) заводит курс: название, уровень HSK, для кого, когда, сколько мест, программа по шагам.
-- Студент, которому виден раздел «Китайский» (то же правило, что в 417), записывается одним нажатием.
--
--  a) platform_private.chinese_courses и chinese_course_signups — закрытые таблицы (RLS включена и форсирована, грантов нет).
--  b) Запись не-клиента — лид отдела продаж с источником chinese_course («Китайский: курс»). Один человек — один лид:
--     лид дела, иначе лид прежней записи на урок или курс, иначе открытый лид того же клиента, иначе новый (общая функция
--     chinese_signup_lead; запись на урок 417 теперь ищет лид так же). Источник и канал существующего лида не меняются,
--     лид только «поднимается». Клиент (Китай) записывается без лида.
--  c) При первой записи на курс — заметка от имени самого студента на карточке лида (у клиента — на деле), чтобы продажи
--     видели, какой курс. Повторная запись после отмены заметок не добавляет. Закрытый лид остаётся закрытым: в списке
--     записавшихся он помечен «лид закрыт».
--  d) Закрытый набор виден только уже записавшимся, новая запись — PT409 chinese_course_closed.
--  e) RPC сотрудника — только настоящий администратор (marketing_admin_actor). Открытых курсов не больше 20.
--  f) Удаление аккаунта (280): записи на курсы — «свои» строки замыкания.
--  g) «Заявки» (v5): лиды источника chinese_course — во вкладке «Китайский».
--  h) Поиск доски продаж (517) знает слово нового источника.
-- Даты, цены и преподавателей никто не выдумывает: пустые поля не показываются. Сообщений студентам не отправляется.
-- Forward-only: повтор — chinese_courses_already_applied.
-- ============================================================

BEGIN;

DO $guard$
BEGIN
  IF to_regclass('platform_private.chinese_courses') IS NOT NULL
    OR to_regclass('platform_private.chinese_course_signups') IS NOT NULL THEN
    RAISE EXCEPTION 'chinese_courses_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.chinese_lesson_student()') IS NULL
    OR to_regclass('platform_private.chinese_lesson_signups') IS NULL
    OR to_regprocedure('platform_private.marketing_admin_actor()') IS NULL
    OR to_regprocedure('platform.staff_requests_queue_v5(uuid,text,text,integer,jsonb,integer)') IS NULL
    OR to_regprocedure('platform_private.sales_search_source_word(text)') IS NULL
    OR strpos(pg_get_functiondef('platform_private.account_deletion_closure(uuid,uuid)'::regprocedure),
      '''platform_private.chinese_lesson_signups''') = 0
  THEN
    RAISE EXCEPTION 'chinese_courses_anchor_drift: the 265 / 417 / 489 / 517 objects this migration builds on changed'
      USING ERRCODE = '55000';
  END IF;
END
$guard$;

-- ---------------------------------------------------------------------------
-- a) Курсы и записи
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.chinese_courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80 AND title !~ '[[:cntrl:]]'),
  level TEXT NOT NULL CHECK (level IN ('hsk1', 'hsk2', 'hsk3', 'hsk4', 'hsk5', 'hsk6')),
  for_whom TEXT CHECK (for_whom IS NULL OR (char_length(for_whom) BETWEEN 1 AND 200 AND for_whom !~ '[[:cntrl:]]')),
  schedule TEXT CHECK (schedule IS NULL OR (char_length(schedule) BETWEEN 1 AND 120 AND schedule !~ '[[:cntrl:]]')),
  seats INTEGER CHECK (seats IS NULL OR seats BETWEEN 1 AND 500),
  program TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(program) <= 20),
  created_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  closed_at TIMESTAMPTZ,
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, created_by_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id)
);

CREATE TABLE platform_private.chinese_course_signups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  course_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  lead_id UUID,
  as_client BOOLEAN NOT NULL,
  signed_up_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  cancelled_at TIMESTAMPTZ,
  UNIQUE (course_id, membership_id),
  -- Клиент записывается без лида.
  CHECK (NOT as_client OR lead_id IS NULL),
  FOREIGN KEY (organization_id, course_id) REFERENCES platform_private.chinese_courses(organization_id, id),
  FOREIGN KEY (organization_id, membership_id) REFERENCES platform.organization_memberships(organization_id, id),
  FOREIGN KEY (organization_id, lead_id) REFERENCES platform.leads(organization_id, id)
);
CREATE INDEX chinese_course_signups_membership_idx ON platform_private.chinese_course_signups (organization_id, membership_id);

ALTER TABLE platform_private.chinese_courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.chinese_courses FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.chinese_course_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.chinese_course_signups FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.chinese_courses, platform_private.chinese_course_signups
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- b) Один человек — один лид для записей «Китайского» (урок и курсы)
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.chinese_signup_lead(
  p_org UUID, p_membership UUID, p_auth_user UUID, p_name TEXT, p_case UUID, p_client UUID, p_case_lead UUID, p_source TEXT)
RETURNS UUID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE lead UUID := p_case_lead; client UUID := p_client; owner UUID; email TEXT;
BEGIN
  IF lead IS NULL THEN
    SELECT prior.lead_id INTO lead FROM (
      SELECT l.lead_id, l.signed_up_at, l.id FROM platform_private.chinese_lesson_signups l
      WHERE l.organization_id = p_org AND l.membership_id = p_membership AND l.lead_id IS NOT NULL
      UNION ALL
      SELECT c.lead_id, c.signed_up_at, c.id FROM platform_private.chinese_course_signups c
      WHERE c.organization_id = p_org AND c.membership_id = p_membership AND c.lead_id IS NOT NULL
    ) prior ORDER BY prior.signed_up_at, prior.id LIMIT 1;
  END IF;
  IF lead IS NULL AND client IS NOT NULL THEN
    -- Тот же человек уже в продажах: берём его открытый лид, второй не заводим.
    SELECT l.id INTO lead FROM platform.leads l
    WHERE l.organization_id = p_org AND l.lifecycle_state = 'open'
      AND l.client_id IN (client, platform_private.resolve_canonical_client_id(p_org, client))
    ORDER BY l.updated_at DESC, l.id LIMIT 1;
  END IF;
  IF lead IS NULL THEN
    IF client IS NULL THEN
      SELECT u.email INTO email FROM auth.users u WHERE u.id = p_auth_user;
      client := platform_private.create_or_link_client(p_org, p_name, email, NULL, 'evo_platform', 'client',
        p_source || ':' || p_case::TEXT, p_source || '_signup', statement_timestamp(), NULL, NULL);
    END IF;
    -- Владелец — как у анкеты: настроенный приёмщик, если он сейчас активный продавец; иначе лид без владельца.
    SELECT c.intake_owner_membership_id INTO owner FROM platform_private.student_application_configuration c
    WHERE c.singleton AND c.organization_id = p_org
      AND platform_private.is_eligible_sales_owner(p_org, c.intake_owner_membership_id);
    lead := platform_private.create_or_link_lead(p_org, client, owner, 'new', p_source, 'evo_platform', 'lead',
      p_source || ':' || p_case::TEXT, p_source || '_signup', statement_timestamp(), NULL, NULL);
  END IF;
  -- «Поднять» лид, чтобы продажи увидели свежий интерес. Этап и ответственный не трогаются.
  UPDATE platform.leads SET updated_at = statement_timestamp() WHERE organization_id = p_org AND id = lead;
  RETURN lead;
END $$;

CREATE OR REPLACE FUNCTION platform.portal_chinese_lesson_sign_up_v1(p_lesson_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s RECORD; lesson platform_private.chinese_lessons%ROWTYPE; existing platform_private.chinese_lesson_signups%ROWTYPE;
  lead UUID;
BEGIN
  SELECT * INTO s FROM platform_private.chinese_lesson_student();
  IF p_lesson_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'chinese_lesson_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:chinese-lesson:' || s.v_org::TEXT || ':' || s.v_membership::TEXT, 0));
  SELECT * INTO lesson FROM platform_private.chinese_lessons l
  WHERE l.organization_id = s.v_org AND l.id = p_lesson_id AND l.retired_at IS NULL
    AND l.starts_at + INTERVAL '3 hours' > statement_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chinese_lesson_changed' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO existing FROM platform_private.chinese_lesson_signups x
  WHERE x.lesson_id = lesson.id AND x.membership_id = s.v_membership;
  IF FOUND AND existing.cancelled_at IS NULL THEN
    RETURN platform_private.chinese_lesson_payload(s.v_org, s.v_membership, s.v_is_client);
  END IF;
  IF NOT s.v_is_client THEN
    lead := platform_private.chinese_signup_lead(s.v_org, s.v_membership, s.v_auth_user, s.v_name, s.v_case, s.v_client,
      s.v_lead, 'chinese_lesson');
  END IF;
  INSERT INTO platform_private.chinese_lesson_signups (organization_id, lesson_id, membership_id, lead_id, as_client)
  VALUES (s.v_org, lesson.id, s.v_membership, lead, s.v_is_client)
  ON CONFLICT (lesson_id, membership_id) DO UPDATE
    SET cancelled_at = NULL, signed_up_at = clock_timestamp(), lead_id = EXCLUDED.lead_id, as_client = EXCLUDED.as_client;
  RETURN platform_private.chinese_lesson_payload(s.v_org, s.v_membership, s.v_is_client);
END $$;

-- ---------------------------------------------------------------------------
-- c) Что видит студент: открытые курсы и свои записи
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.chinese_courses_payload(p_org UUID, p_membership UUID, p_is_client BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'audience', CASE WHEN p_is_client THEN 'client' ELSE 'prospect' END,
    'courses', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'level', c.level, 'forWhom', c.for_whom, 'schedule', c.schedule, 'seats', c.seats,
        'program', to_jsonb(c.program), 'open', c.closed_at IS NULL, 'signedUp', s.id IS NOT NULL)
        ORDER BY c.level, c.created_at, c.id)
      FROM platform_private.chinese_courses c
      LEFT JOIN platform_private.chinese_course_signups s
        ON s.course_id = c.id AND s.membership_id = p_membership AND s.cancelled_at IS NULL
      WHERE c.organization_id = p_org AND (c.closed_at IS NULL OR s.id IS NOT NULL)), '[]'::JSONB))
$$;

CREATE FUNCTION platform.portal_chinese_courses_v1()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s RECORD;
BEGIN
  SELECT * INTO s FROM platform_private.chinese_lesson_student();
  RETURN platform_private.chinese_courses_payload(s.v_org, s.v_membership, s.v_is_client);
END $$;

CREATE FUNCTION platform.portal_chinese_course_sign_up_v1(p_course_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s RECORD; course platform_private.chinese_courses%ROWTYPE; existing platform_private.chinese_course_signups%ROWTYPE;
  lead UUID;
BEGIN
  SELECT * INTO s FROM platform_private.chinese_lesson_student();
  IF p_course_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'chinese_course_invalid' USING ERRCODE = '22023';
  END IF;
  -- Тот же замок, что у записи на урок: общий поиск лида не бежит параллельно у одного студента.
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:chinese-lesson:' || s.v_org::TEXT || ':' || s.v_membership::TEXT, 0));
  -- FOR SHARE: закрытие набора ждёт конца записи и наоборот, второй читает уже новое состояние курса.
  SELECT * INTO course FROM platform_private.chinese_courses c
  WHERE c.organization_id = s.v_org AND c.id = p_course_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chinese_course_closed' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO existing FROM platform_private.chinese_course_signups x
  WHERE x.course_id = course.id AND x.membership_id = s.v_membership;
  IF FOUND AND existing.cancelled_at IS NULL THEN
    RETURN platform_private.chinese_courses_payload(s.v_org, s.v_membership, s.v_is_client);
  END IF;
  IF course.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'chinese_course_closed' USING ERRCODE = 'PT409';
  END IF;
  IF NOT s.v_is_client THEN
    lead := platform_private.chinese_signup_lead(s.v_org, s.v_membership, s.v_auth_user, s.v_name, s.v_case, s.v_client,
      s.v_lead, 'chinese_course');
  END IF;
  INSERT INTO platform_private.chinese_course_signups (organization_id, course_id, membership_id, lead_id, as_client)
  VALUES (s.v_org, course.id, s.v_membership, lead, s.v_is_client)
  ON CONFLICT (course_id, membership_id) DO UPDATE
    SET cancelled_at = NULL, signed_up_at = clock_timestamp(), lead_id = EXCLUDED.lead_id, as_client = EXCLUDED.as_client;
  IF existing.id IS NULL THEN
    -- Автор заметки — сам студент: это его действие, сотрудник ничего не писал.
    INSERT INTO platform.case_notes (organization_id, lead_id, student_case_id, body, created_by_membership_id)
    VALUES (s.v_org, lead, CASE WHEN s.v_is_client THEN s.v_case END,
      'Запись на курс китайского «' || course.title || '» через Портал.', s.v_membership);
  END IF;
  RETURN platform_private.chinese_courses_payload(s.v_org, s.v_membership, s.v_is_client);
END $$;

CREATE FUNCTION platform.portal_chinese_course_cancel_v1(p_course_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s RECORD;
BEGIN
  SELECT * INTO s FROM platform_private.chinese_lesson_student();
  IF p_course_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'chinese_course_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:chinese-lesson:' || s.v_org::TEXT || ':' || s.v_membership::TEXT, 0));
  UPDATE platform_private.chinese_course_signups x SET cancelled_at = clock_timestamp()
  WHERE x.organization_id = s.v_org AND x.membership_id = s.v_membership AND x.course_id = p_course_id
    AND x.cancelled_at IS NULL;
  RETURN platform_private.chinese_courses_payload(s.v_org, s.v_membership, s.v_is_client);
END $$;

-- ---------------------------------------------------------------------------
-- e) CRM: только настоящий администратор
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.chinese_courses_staff_payload(p_org UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('courses', COALESCE(jsonb_agg(jsonb_build_object(
      'id', c.id, 'title', c.title, 'level', c.level, 'forWhom', c.for_whom, 'schedule', c.schedule, 'seats', c.seats,
      'program', to_jsonb(c.program), 'open', c.closed_at IS NULL,
      'signups', jsonb_build_object(
        'count', (SELECT count(*) FROM platform_private.chinese_course_signups x
          WHERE x.course_id = c.id AND x.cancelled_at IS NULL),
        'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'name', y.name, 'isClient', y.as_client, 'leadId', y.lead_id, 'caseId', y.case_id, 'leadClosed', y.lead_closed,
            'signedUpAt', to_char(y.signed_up_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
            ORDER BY y.signed_up_at DESC, y.id)
          FROM (
            SELECT x.id, x.as_client, x.lead_id, x.signed_up_at, p.display_name AS name,
              -- Лид уже не в работе: в воронке и «Заявках» его не видно, звонить по записи надо отсюда.
              EXISTS (SELECT 1 FROM platform.leads l WHERE l.organization_id = x.organization_id AND l.id = x.lead_id
                AND l.lifecycle_state <> 'open') AS lead_closed,
              (SELECT sc.id FROM platform.student_cases sc
                WHERE sc.organization_id = x.organization_id AND sc.student_membership_id = x.membership_id
                ORDER BY sc.created_at, sc.id LIMIT 1) AS case_id
            FROM platform_private.chinese_course_signups x
            JOIN platform.organization_memberships m ON m.organization_id = x.organization_id AND m.id = x.membership_id
            JOIN platform.profiles p ON p.id = m.profile_id
            WHERE x.course_id = c.id AND x.cancelled_at IS NULL
            ORDER BY x.signed_up_at DESC, x.id LIMIT 200) y), '[]'::JSONB)))
      ORDER BY (c.closed_at IS NOT NULL), c.level, c.created_at, c.id), '[]'::JSONB))
  FROM (
    SELECT x.* FROM platform_private.chinese_courses x
    WHERE x.organization_id = p_org
    ORDER BY (x.closed_at IS NOT NULL), x.created_at DESC, x.id LIMIT 50
  ) c
$$;

CREATE FUNCTION platform.staff_chinese_courses_v1()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE m RECORD;
BEGIN
  SELECT * INTO m FROM platform_private.marketing_admin_actor();
  RETURN platform_private.chinese_courses_staff_payload(m.organization_id);
END $$;

CREATE FUNCTION platform.staff_chinese_course_save_v1(
  p_course_id UUID, p_title TEXT, p_level TEXT, p_for_whom TEXT, p_schedule TEXT, p_seats INTEGER, p_program TEXT[])
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE m RECORD; v_title TEXT; v_for TEXT; v_schedule TEXT; v_program TEXT[];
BEGIN
  SELECT * INTO m FROM platform_private.marketing_admin_actor();
  v_title := btrim(COALESCE(p_title, ''));
  v_for := NULLIF(btrim(p_for_whom), '');
  v_schedule := NULLIF(btrim(p_schedule), '');
  v_program := ARRAY(SELECT btrim(t.step) FROM unnest(COALESCE(p_program, '{}'::TEXT[])) WITH ORDINALITY AS t(step, n)
    WHERE btrim(t.step) <> '' ORDER BY t.n);
  IF char_length(v_title) NOT BETWEEN 1 AND 80 OR v_title ~ '[[:cntrl:]]'
    OR p_level IS NULL OR p_level NOT IN ('hsk1', 'hsk2', 'hsk3', 'hsk4', 'hsk5', 'hsk6')
    OR char_length(v_for) > 200 OR v_for ~ '[[:cntrl:]]'
    OR char_length(v_schedule) > 120 OR v_schedule ~ '[[:cntrl:]]'
    OR p_seats NOT BETWEEN 1 AND 500
    OR cardinality(v_program) > 20
    OR EXISTS (SELECT 1 FROM unnest(v_program) AS u(step) WHERE char_length(u.step) > 120 OR u.step ~ '[[:cntrl:]]')
  THEN
    RAISE EXCEPTION 'chinese_course_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:chinese-course-org:' || m.organization_id::TEXT, 0));
  IF p_course_id IS NULL THEN
    IF (SELECT count(*) FROM platform_private.chinese_courses x
        WHERE x.organization_id = m.organization_id AND x.closed_at IS NULL) >= 20 THEN
      RAISE EXCEPTION 'chinese_course_limit' USING ERRCODE = '22023';
    END IF;
    INSERT INTO platform_private.chinese_courses
      (organization_id, title, level, for_whom, schedule, seats, program, created_by_membership_id)
    VALUES (m.organization_id, v_title, p_level, v_for, v_schedule, p_seats, v_program, m.membership_id);
  ELSE
    UPDATE platform_private.chinese_courses SET title = v_title, level = p_level, for_whom = v_for, schedule = v_schedule,
      seats = p_seats, program = v_program, updated_at = clock_timestamp()
    WHERE organization_id = m.organization_id AND id = p_course_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'chinese_course_missing' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  RETURN platform_private.chinese_courses_staff_payload(m.organization_id);
END $$;

CREATE FUNCTION platform.staff_chinese_course_set_open_v1(p_course_id UUID, p_open BOOLEAN)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE m RECORD;
BEGIN
  SELECT * INTO m FROM platform_private.marketing_admin_actor();
  IF p_course_id IS NULL OR p_open IS NULL THEN
    RAISE EXCEPTION 'chinese_course_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:chinese-course-org:' || m.organization_id::TEXT, 0));
  IF p_open AND (SELECT count(*) FROM platform_private.chinese_courses x
      WHERE x.organization_id = m.organization_id AND x.closed_at IS NULL AND x.id <> p_course_id) >= 20 THEN
    RAISE EXCEPTION 'chinese_course_limit' USING ERRCODE = '22023';
  END IF;
  UPDATE platform_private.chinese_courses
  SET closed_at = CASE WHEN p_open THEN NULL ELSE COALESCE(closed_at, clock_timestamp()) END, updated_at = clock_timestamp()
  WHERE organization_id = m.organization_id AND id = p_course_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chinese_course_missing' USING ERRCODE = 'PT409';
  END IF;
  RETURN platform_private.chinese_courses_staff_payload(m.organization_id);
END $$;

-- ---------------------------------------------------------------------------
-- f) Удаление аккаунта: записи — «свои» строки замыкания.
-- ---------------------------------------------------------------------------
DO $closure$
DECLARE
  v_def TEXT := pg_catalog.pg_get_functiondef('platform_private.account_deletion_closure(uuid,uuid)'::regprocedure);
  -- Якорь — сама запись урока, а не конец списка: другая миграция может добавить свою таблицу после неё.
  v_from CONSTANT TEXT := E'''platform_private.chinese_lesson_signups''';
  v_to CONSTANT TEXT := E'''platform_private.chinese_lesson_signups'',\n'
    || E'    -- записи на курсы «Китайского».\n'
    || E'    ''platform_private.chinese_course_signups''';
BEGIN
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'chinese_courses_anchor_drift: the own-table list of account_deletion_closure changed' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
END
$closure$;

-- ---------------------------------------------------------------------------
-- g) «Заявки»: лиды курсов во вкладке «Китайский» (замена на месте, как 419)
-- ---------------------------------------------------------------------------
DO $queue$
DECLARE
  f CONSTANT REGPROCEDURE := 'platform.staff_requests_queue_v5(uuid,text,text,integer,jsonb,integer)'::REGPROCEDURE;
  body TEXT := pg_get_functiondef(f); part RECORD;
BEGIN
  FOR part IN SELECT p.label, p.was, p.becomes FROM (VALUES
    ('scope', $x$'whatsapp','instagram','chinese_lesson') OR (telephony_ui$x$,
      $x$'whatsapp','instagram','chinese_lesson','chinese_course') OR (telephony_ui$x$),
    ('filtered', $x$WHERE (p_source='all' OR s.source=p_source) AND (p_status='all' OR s.waiting)$x$,
      $x$WHERE (p_source='all' OR s.source=p_source OR (p_source='chinese_lesson' AND s.source='chinese_course')) AND (p_status='all' OR s.waiting)$x$),
    ('latest', $x$FROM scoped s WHERE p_source='all' OR s.source=p_source),$x$,
      $x$FROM scoped s WHERE p_source='all' OR s.source=p_source OR (p_source='chinese_lesson' AND s.source='chinese_course')),$x$),
    ('count', $x$WHERE s.source='chinese_lesson' AND (p_status='all' OR s.waiting)) END$x$,
      $x$WHERE s.source IN ('chinese_lesson','chinese_course') AND (p_status='all' OR s.waiting)) END$x$)
  ) AS p(label, was, becomes) LOOP
    IF (length(body) - length(replace(body, part.was, ''))) / length(part.was) <> 1 THEN
      RAISE EXCEPTION 'chinese_courses_queue_anchor_drift: %', part.label USING ERRCODE = '55000';
    END IF;
    body := replace(body, part.was, part.becomes);
  END LOOP;
  EXECUTE body;
END
$queue$;

-- ---------------------------------------------------------------------------
-- h) Доска продаж ищет лиды по слову источника, что на карточке: тело 517 и строка chinese_course
--    (сверяет tests/platform-qa-history-search.test.mjs). Права функции CREATE OR REPLACE не меняет.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.sales_search_source_word(p_source_key TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE p_source_key
    WHEN 'whatsapp' THEN 'WhatsApp'
    WHEN 'whatsapp_manual' THEN 'WhatsApp (вручную)'
    WHEN 'instagram' THEN 'Instagram Direct'
    WHEN 'website' THEN 'сайт'
    WHEN 'platform_application' THEN 'Портал'
    WHEN 'admissions_direct' THEN 'добавлен поступлением'
    WHEN 'chinese_lesson' THEN 'Китайский: урок'
    WHEN 'chinese_course' THEN 'Китайский: курс'
    WHEN 'referral' THEN 'по рекомендации'
    WHEN 'office' THEN 'встреча в офисе'
    WHEN 'phone_call' THEN 'звонок'
    WHEN 'other' THEN 'другой источник'
  END
$$;

-- ---------------------------------------------------------------------------
-- Права
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.chinese_signup_lead(UUID, UUID, UUID, TEXT, UUID, UUID, UUID, TEXT),
  platform_private.chinese_courses_payload(UUID, UUID, BOOLEAN),
  platform_private.chinese_courses_staff_payload(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION
  platform.portal_chinese_courses_v1(),
  platform.portal_chinese_course_sign_up_v1(UUID, UUID),
  platform.portal_chinese_course_cancel_v1(UUID, UUID),
  platform.staff_chinese_courses_v1(),
  platform.staff_chinese_course_save_v1(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT[]),
  platform.staff_chinese_course_set_open_v1(UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  platform.portal_chinese_courses_v1(),
  platform.portal_chinese_course_sign_up_v1(UUID, UUID),
  platform.portal_chinese_course_cancel_v1(UUID, UUID),
  platform.staff_chinese_courses_v1(),
  platform.staff_chinese_course_save_v1(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT[]),
  platform.staff_chinese_course_set_open_v1(UUID, BOOLEAN)
  TO authenticated;

COMMENT ON FUNCTION platform.portal_chinese_courses_v1() IS
  'Open Chinese courses and the student''s own sign-ups.';

NOTIFY pgrst, 'reload schema';
COMMIT;
