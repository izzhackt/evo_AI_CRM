-- ============================================================
-- 417_platform_chinese_lesson.sql
--
-- «Китайский» — бесплатные уроки китайского, которые приводят заявки (решения владельца 09.12.2026, docs/design/v3/product.md).
-- Сотрудник задаёт ближайший урок (время по Бишкеку, ссылка на эфир, короткая тема), студент Портала записывается на него.
--
--  a) platform_private.chinese_lessons — уроки. Не больше одного действующего на организацию (частичный уникальный индекс).
--     Заменённый или снятый урок остаётся строкой с retired_at. Закрытая таблица: RLS включена и форсирована, грантов нет.
--  b) platform_private.chinese_lesson_signups — записи студентов (одна строка на урок и студента; отмена — cancelled_at,
--     повторная запись снимает её). Хранит лид, к которому привязана запись, и признак «клиент» на момент записи.
--  c) Кому виден раздел — то же правило, что у Портала: уровень доступа «approved» (дело ещё `pending`, студент не клиент)
--     видит всегда; «assisted» (дело active/closed, клиент EVO) — только если его выбор страны Китай (284). Дело и выбор
--     читаются теми же запросами, что `student_portal_cases` и `student_country_choice_v1`. Остальным 42501.
--  d) Запись не-клиента: лид берётся из дела (`student_cases.canonical_lead_id`), иначе из прежней записи; если лида нет
--     совсем — создаётся один лид с источником `chinese_lesson` («Китайский: урок», подпись — src/lib/v3/wording.ts) тем же
--     `create_or_link_lead`, что у анкеты. Дубля лида нет; у уже существующего лида источник и канал не меняются (канал решает
--     первое касание, 264), лид лишь «поднимается» (updated_at), чтобы продажи увидели свежий интерес. Запись клиента
--     (Китай) сохраняется, лида не создаёт.
--  e) RPC студента: portal_chinese_lesson_v1 (чтение: ссылка на урок отдаётся только записавшемуся),
--     portal_chinese_lesson_sign_up_v1(урок, p_request_id), portal_chinese_lesson_cancel_v1(урок, p_request_id) (запись
--     несёт клиентский p_request_id, как у всех записей приложения; идемпотентность — по паре «урок, студент»). RPC сотрудника — только настоящий
--     администратор (marketing_admin_actor, 265; раздел живёт во вкладке «Маркетинг»): staff_chinese_lesson_v1 (урок, число
--     записавшихся и имена со ссылками на лид или дело), staff_chinese_lesson_set_v1, staff_chinese_lesson_clear_v1.
--  f) Удаление аккаунта (280): записи — «свои» строки замыкания, как у выбора страны (284) и согласий (356).
--
-- Урок виден студентам до трёх часов после начала (опоздавший ещё заходит по ссылке). Запись на урок, который снят или
-- заменён, — PT409 chinese_lesson_changed: интерфейс перечитывает карточку. Запись и отмена повторяемы без дублей.
-- Строгие записи (https-ссылка, тема до 80 знаков, время в будущем не дальше года), терпимое чтение (лишние ключи ответа
-- читатель игнорирует). Сообщений студентам не отправляется. Forward-only: повтор — a417_already_applied. Хук набора
-- в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- ============================================================

BEGIN;

DO $a417_guard$
BEGIN
  IF to_regclass('platform_private.chinese_lessons') IS NOT NULL
    OR to_regclass('platform_private.chinese_lesson_signups') IS NOT NULL THEN
    RAISE EXCEPTION 'a417_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.marketing_admin_actor()') IS NULL
    OR to_regprocedure('platform_private.student_country_choice_payload(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.create_or_link_lead(uuid,uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz,text)') IS NULL
    OR to_regprocedure('platform_private.create_or_link_client(uuid,text,text,text,text,text,text,text,timestamptz,timestamptz,text)') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL
    OR to_regclass('platform_private.student_application_configuration') IS NULL
    OR strpos(pg_get_functiondef('platform_private.account_deletion_closure(uuid,uuid)'::regprocedure),
      '''platform_private.student_privacy_consents''];') = 0
  THEN
    RAISE EXCEPTION 'a417_anchor_drift: the 265 / 284 / 356 objects this migration builds on are missing or changed'
      USING ERRCODE = '55000';
  END IF;
END
$a417_guard$;

-- ---------------------------------------------------------------------------
-- a) Уроки
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.chinese_lessons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  starts_at TIMESTAMPTZ NOT NULL,
  title TEXT CHECK (title IS NULL OR (char_length(title) BETWEEN 1 AND 80 AND title !~ '[[:cntrl:]]')),
  join_url TEXT NOT NULL CHECK (char_length(join_url) BETWEEN 12 AND 500 AND join_url ~ '^https://[^[:space:][:cntrl:]]+$'),
  created_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  retired_at TIMESTAMPTZ,
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, created_by_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id)
);
CREATE UNIQUE INDEX chinese_lessons_one_active_idx ON platform_private.chinese_lessons (organization_id)
  WHERE retired_at IS NULL;

CREATE TABLE platform_private.chinese_lesson_signups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  lesson_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  lead_id UUID,
  as_client BOOLEAN NOT NULL,
  signed_up_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  cancelled_at TIMESTAMPTZ,
  UNIQUE (lesson_id, membership_id),
  -- Клиент записывается без лида.
  CHECK (NOT as_client OR lead_id IS NULL),
  FOREIGN KEY (organization_id, lesson_id) REFERENCES platform_private.chinese_lessons(organization_id, id),
  FOREIGN KEY (organization_id, membership_id) REFERENCES platform.organization_memberships(organization_id, id),
  FOREIGN KEY (organization_id, lead_id) REFERENCES platform.leads(organization_id, id)
);
CREATE INDEX chinese_lesson_signups_membership_idx ON platform_private.chinese_lesson_signups (organization_id, membership_id);

ALTER TABLE platform_private.chinese_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.chinese_lessons FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.chinese_lesson_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.chinese_lesson_signups FORCE ROW LEVEL SECURITY;
-- Ноль permissive-политик и ноль табличных грантов: только RPC ниже.
REVOKE ALL ON TABLE platform_private.chinese_lessons, platform_private.chinese_lesson_signups
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- c) Студент, которому виден раздел
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.chinese_lesson_student()
RETURNS TABLE(v_org UUID, v_membership UUID, v_auth_user UUID, v_name TEXT, v_case UUID, v_client UUID, v_lead UUID, v_is_client BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; c RECORD;
BEGIN
  SELECT * INTO a FROM platform.current_actor_authority() WHERE platform_role = 'student';
  IF NOT FOUND OR NOT private.platform_has_permission(a.organization_id, 'portal.read.self') THEN
    RAISE EXCEPTION 'Chinese lesson unavailable' USING ERRCODE = '42501';
  END IF;
  -- Дело, как его выбирает Портал (student_portal_cases): первое по created_at среди открытых в Портале.
  SELECT sc.id, sc.state, sc.canonical_client_id, sc.canonical_lead_id INTO c
  FROM platform.student_cases sc
  WHERE sc.organization_id = a.organization_id AND sc.student_membership_id = a.membership_id
    AND sc.portal_activated_at IS NOT NULL AND sc.state IN ('pending', 'active', 'closed')
  ORDER BY sc.created_at, sc.id LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Chinese lesson unavailable' USING ERRCODE = '42501';
  END IF;
  -- Уровень «approved» портала — дело pending; клиент (active/closed) видит раздел только с выбором «Китай».
  IF c.state <> 'pending'
    AND platform_private.student_country_choice_payload(a.organization_id, a.membership_id, a.auth_user_id) ->> 'country'
      IS DISTINCT FROM 'CN' THEN
    RAISE EXCEPTION 'Chinese lesson unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT a.organization_id, a.membership_id, a.auth_user_id, a.display_name, c.id,
    c.canonical_client_id, c.canonical_lead_id, c.state <> 'pending';
END $$;

-- Ответ студенту: действующий урок в окне показа и собственная запись. Ссылка — только записавшемуся.
CREATE FUNCTION platform_private.chinese_lesson_payload(p_org UUID, p_membership UUID, p_is_client BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'audience', CASE WHEN p_is_client THEN 'client' ELSE 'prospect' END,
    'lesson', CASE WHEN l.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', l.id,
      'startsAt', to_char(l.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'title', l.title,
      'signedUp', s.id IS NOT NULL,
      'signedUpAt', CASE WHEN s.id IS NULL THEN NULL
        ELSE to_char(s.signed_up_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
      'joinUrl', CASE WHEN s.id IS NULL THEN NULL ELSE l.join_url END) END)
  FROM (SELECT 1) one
  LEFT JOIN platform_private.chinese_lessons l
    ON l.organization_id = p_org AND l.retired_at IS NULL AND l.starts_at + INTERVAL '3 hours' > statement_timestamp()
  LEFT JOIN platform_private.chinese_lesson_signups s
    ON s.lesson_id = l.id AND s.membership_id = p_membership AND s.cancelled_at IS NULL
$$;

-- ---------------------------------------------------------------------------
-- e) RPC студента
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.portal_chinese_lesson_v1()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s RECORD;
BEGIN
  SELECT * INTO s FROM platform_private.chinese_lesson_student();
  RETURN platform_private.chinese_lesson_payload(s.v_org, s.v_membership, s.v_is_client);
END $$;

CREATE FUNCTION platform.portal_chinese_lesson_sign_up_v1(p_lesson_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s RECORD; lesson platform_private.chinese_lessons%ROWTYPE; existing platform_private.chinese_lesson_signups%ROWTYPE;
  lead UUID; client UUID; owner UUID; email TEXT;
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
    -- Один человек — один лид: лид дела, иначе лид прежней записи, иначе новый с источником chinese_lesson.
    lead := s.v_lead;
    IF lead IS NULL THEN
      SELECT x.lead_id INTO lead FROM platform_private.chinese_lesson_signups x
      WHERE x.organization_id = s.v_org AND x.membership_id = s.v_membership AND x.lead_id IS NOT NULL
      ORDER BY x.signed_up_at, x.id LIMIT 1;
    END IF;
    IF lead IS NULL THEN
      client := s.v_client;
      IF client IS NULL THEN
        SELECT u.email INTO email FROM auth.users u WHERE u.id = s.v_auth_user;
        client := platform_private.create_or_link_client(s.v_org, s.v_name, email, NULL, 'evo_platform', 'client',
          'chinese_lesson:' || s.v_case::TEXT, 'chinese_lesson_signup', statement_timestamp(), NULL, NULL);
      END IF;
      -- Владелец — как у анкеты кабинета: настроенный приёмщик, если он сейчас активный продавец; иначе лид без владельца.
      SELECT c.intake_owner_membership_id INTO owner FROM platform_private.student_application_configuration c
      WHERE c.singleton AND c.organization_id = s.v_org
        AND EXISTS (SELECT 1 FROM platform.organization_memberships m
          JOIN platform.profiles p ON p.id = m.profile_id
          WHERE m.organization_id = s.v_org AND m.id = c.intake_owner_membership_id
            AND m.status = 'active' AND m."current_role" = 'sales' AND p.status = 'active');
      lead := platform_private.create_or_link_lead(s.v_org, client, owner, 'new', 'chinese_lesson', 'evo_platform', 'lead',
        'chinese_lesson:' || s.v_case::TEXT, 'chinese_lesson_signup', statement_timestamp(), NULL, NULL);
    END IF;
    -- «Поднять» лид: продажи видят свежий интерес. Источник и канал существующего лида не меняются.
    UPDATE platform.leads SET updated_at = statement_timestamp() WHERE organization_id = s.v_org AND id = lead;
  END IF;

  INSERT INTO platform_private.chinese_lesson_signups (organization_id, lesson_id, membership_id, lead_id, as_client)
  VALUES (s.v_org, lesson.id, s.v_membership, lead, s.v_is_client)
  ON CONFLICT (lesson_id, membership_id) DO UPDATE
    SET cancelled_at = NULL, signed_up_at = clock_timestamp(), lead_id = EXCLUDED.lead_id, as_client = EXCLUDED.as_client;
  RETURN platform_private.chinese_lesson_payload(s.v_org, s.v_membership, s.v_is_client);
END $$;

CREATE FUNCTION platform.portal_chinese_lesson_cancel_v1(p_lesson_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s RECORD;
BEGIN
  SELECT * INTO s FROM platform_private.chinese_lesson_student();
  IF p_lesson_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'chinese_lesson_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:chinese-lesson:' || s.v_org::TEXT || ':' || s.v_membership::TEXT, 0));
  UPDATE platform_private.chinese_lesson_signups x SET cancelled_at = clock_timestamp()
  WHERE x.organization_id = s.v_org AND x.membership_id = s.v_membership AND x.lesson_id = p_lesson_id
    AND x.cancelled_at IS NULL;
  RETURN platform_private.chinese_lesson_payload(s.v_org, s.v_membership, s.v_is_client);
END $$;

-- ---------------------------------------------------------------------------
-- e) RPC сотрудника (только настоящий администратор)
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.chinese_lesson_staff_payload(p_org UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'lesson', CASE WHEN l.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', l.id,
      'startsAt', to_char(l.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'title', l.title,
      'joinUrl', l.join_url,
      'past', l.starts_at + INTERVAL '3 hours' <= statement_timestamp()) END,
    'signups', jsonb_build_object(
      'count', (SELECT count(*) FROM platform_private.chinese_lesson_signups x
        WHERE x.lesson_id = l.id AND x.cancelled_at IS NULL),
      'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'name', y.name, 'isClient', y.as_client, 'leadId', y.lead_id, 'caseId', y.case_id,
          'signedUpAt', to_char(y.signed_up_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
          ORDER BY y.signed_up_at DESC, y.id)
        FROM (
          SELECT x.id, x.as_client, x.lead_id, x.signed_up_at, p.display_name AS name,
            (SELECT sc.id FROM platform.student_cases sc
              WHERE sc.organization_id = x.organization_id AND sc.student_membership_id = x.membership_id
              ORDER BY sc.created_at, sc.id LIMIT 1) AS case_id
          FROM platform_private.chinese_lesson_signups x
          JOIN platform.organization_memberships m ON m.organization_id = x.organization_id AND m.id = x.membership_id
          JOIN platform.profiles p ON p.id = m.profile_id
          WHERE x.lesson_id = l.id AND x.cancelled_at IS NULL
          ORDER BY x.signed_up_at DESC, x.id LIMIT 200) y), '[]'::JSONB)))
  FROM (SELECT 1) one
  LEFT JOIN platform_private.chinese_lessons l ON l.organization_id = p_org AND l.retired_at IS NULL
$$;

CREATE FUNCTION platform.staff_chinese_lesson_v1()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE m RECORD;
BEGIN
  SELECT * INTO m FROM platform_private.marketing_admin_actor();
  RETURN platform_private.chinese_lesson_staff_payload(m.organization_id);
END $$;

CREATE FUNCTION platform.staff_chinese_lesson_set_v1(p_starts_at TIMESTAMPTZ, p_title TEXT, p_join_url TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE m RECORD; cur platform_private.chinese_lessons%ROWTYPE; v_title TEXT; v_url TEXT; found_cur BOOLEAN; upcoming BOOLEAN;
BEGIN
  SELECT * INTO m FROM platform_private.marketing_admin_actor();
  v_title := NULLIF(btrim(p_title), '');
  v_url := btrim(p_join_url);
  IF p_starts_at IS NULL OR p_starts_at > statement_timestamp() + INTERVAL '366 days'
    OR (v_title IS NOT NULL AND (char_length(v_title) > 80 OR v_title ~ '[[:cntrl:]]'))
    OR v_url IS NULL OR char_length(v_url) NOT BETWEEN 12 AND 500 OR v_url !~ '^https://[^[:space:][:cntrl:]]+$'
  THEN
    RAISE EXCEPTION 'chinese_lesson_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:chinese-lesson-org:' || m.organization_id::TEXT, 0));
  SELECT * INTO cur FROM platform_private.chinese_lessons l
  WHERE l.organization_id = m.organization_id AND l.retired_at IS NULL FOR UPDATE;
  found_cur := FOUND;
  upcoming := found_cur AND cur.starts_at + INTERVAL '3 hours' > statement_timestamp();
  -- Новое время — только в будущем; у идущего урока можно поправить ссылку и тему, не трогая время.
  IF p_starts_at <= statement_timestamp() AND NOT (upcoming AND p_starts_at = cur.starts_at) THEN
    RAISE EXCEPTION 'chinese_lesson_invalid' USING ERRCODE = '22023';
  END IF;
  IF upcoming THEN
    UPDATE platform_private.chinese_lessons SET starts_at = p_starts_at, title = v_title, join_url = v_url,
      updated_at = clock_timestamp()
    WHERE id = cur.id;
  ELSE
    IF found_cur THEN
      UPDATE platform_private.chinese_lessons SET retired_at = clock_timestamp() WHERE id = cur.id;
    END IF;
    INSERT INTO platform_private.chinese_lessons (organization_id, starts_at, title, join_url, created_by_membership_id)
    VALUES (m.organization_id, p_starts_at, v_title, v_url, m.membership_id);
  END IF;
  RETURN platform_private.chinese_lesson_staff_payload(m.organization_id);
END $$;

CREATE FUNCTION platform.staff_chinese_lesson_clear_v1()
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE m RECORD;
BEGIN
  SELECT * INTO m FROM platform_private.marketing_admin_actor();
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:chinese-lesson-org:' || m.organization_id::TEXT, 0));
  UPDATE platform_private.chinese_lessons SET retired_at = clock_timestamp()
  WHERE organization_id = m.organization_id AND retired_at IS NULL;
  RETURN platform_private.chinese_lesson_staff_payload(m.organization_id);
END $$;

-- ---------------------------------------------------------------------------
-- f) Удаление аккаунта: записи — «свои» строки замыкания (приём 320/346/356).
-- ---------------------------------------------------------------------------
DO $a417_closure$
DECLARE
  v_def TEXT := pg_catalog.pg_get_functiondef('platform_private.account_deletion_closure(uuid,uuid)'::regprocedure);
  v_from CONSTANT TEXT := E'''platform_private.student_privacy_consents''];';
  v_to CONSTANT TEXT := E'''platform_private.student_privacy_consents'',\n'
    || E'    -- 417: записи на уроки «Китайского».\n'
    || E'    ''platform_private.chinese_lesson_signups''];';
BEGIN
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'a417_anchor_drift: the own-table list of account_deletion_closure is not the 356 one' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
END
$a417_closure$;

-- ---------------------------------------------------------------------------
-- Права
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.chinese_lesson_student(),
  platform_private.chinese_lesson_payload(UUID, UUID, BOOLEAN),
  platform_private.chinese_lesson_staff_payload(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION
  platform.portal_chinese_lesson_v1(),
  platform.portal_chinese_lesson_sign_up_v1(UUID, UUID),
  platform.portal_chinese_lesson_cancel_v1(UUID, UUID),
  platform.staff_chinese_lesson_v1(),
  platform.staff_chinese_lesson_set_v1(TIMESTAMPTZ, TEXT, TEXT),
  platform.staff_chinese_lesson_clear_v1()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  platform.portal_chinese_lesson_v1(),
  platform.portal_chinese_lesson_sign_up_v1(UUID, UUID),
  platform.portal_chinese_lesson_cancel_v1(UUID, UUID),
  platform.staff_chinese_lesson_v1(),
  platform.staff_chinese_lesson_set_v1(TIMESTAMPTZ, TEXT, TEXT),
  platform.staff_chinese_lesson_clear_v1()
  TO authenticated;

COMMENT ON FUNCTION platform.portal_chinese_lesson_v1() IS
  'Next Chinese lesson and the student''s own sign-up; the join link only for a signed-up student. 417.';

NOTIFY pgrst, 'reload schema';
COMMIT;
