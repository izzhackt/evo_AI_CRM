-- ============================================================
-- 422_platform_chinese_lesson_recordings.sql
--
-- «Записи уроков» в «Китайском» (владелец 10.12.2026: «Пусть хотя бы ячейка для ссылки будет»). Преподавателя и самих записей
-- пока нет; добавляется только место: администратор вставляет ссылки на записи прошедших уроков, студенты, которым виден
-- раздел «Китайский», видят список. Пусто - список скрыт.
--
--  a) platform_private.chinese_lesson_recordings - тема, https-ссылка (то же правило, что у ссылки на урок 417), кто добавил,
--     когда; «убрать» - retired_at. Закрытая таблица: RLS включена и форсирована, политик и грантов нет.
--  b) RPC сотрудника, только настоящий администратор (marketing_admin_actor, 265): staff_chinese_lesson_recording_add_v1
--     (строго: тема 1-80 знаков без управляющих, ссылка https 12-500 без пробелов; иначе chinese_lesson_invalid 22023),
--     staff_chinese_lesson_recording_remove_v1 (неизвестный или уже убранный id - тихо ничего). Оба отвечают как
--     staff_chinese_lesson_v1.
--  c) Ответы chinese_lesson_payload (студент) и chinese_lesson_staff_payload (сотрудник) заменяются на месте: все прежние
--     ключи и их поведение те же, добавлен ключ 'recordings' - [{id, title, url, addedAt}], не убранные, новые первыми, не
--     больше 20 студенту и 50 сотруднику, [] если нет. Студент видит записи независимо от записи на текущий урок; кому виден
--     раздел, решает прежний chinese_lesson_student() (не менялся).
--
-- Записи не личные данные: замыкание удаления аккаунта и audit_events не трогаются. Сообщений не отправляется.
-- Forward-only: повтор - a422_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- ============================================================

BEGIN;

DO $a422_guard$
BEGIN
  IF to_regclass('platform_private.chinese_lesson_recordings') IS NOT NULL THEN
    RAISE EXCEPTION 'a422_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.chinese_lessons') IS NULL
    OR to_regprocedure('platform_private.marketing_admin_actor()') IS NULL
    OR to_regprocedure('platform_private.chinese_lesson_student()') IS NULL
    OR to_regprocedure('platform_private.chinese_lesson_payload(uuid,uuid,boolean)') IS NULL
    OR to_regprocedure('platform_private.chinese_lesson_staff_payload(uuid)') IS NULL
    OR to_regprocedure('platform.staff_chinese_lesson_v1()') IS NULL
    OR strpos(pg_get_functiondef('platform_private.chinese_lesson_payload(uuid,uuid,boolean)'::regprocedure), '''joinUrl''') = 0
    OR strpos(pg_get_functiondef('platform_private.chinese_lesson_staff_payload(uuid)'::regprocedure), '''signups''') = 0
  THEN
    RAISE EXCEPTION 'a422_anchor_drift: the 417 objects this migration builds on are missing or changed'
      USING ERRCODE = '55000';
  END IF;
END
$a422_guard$;

-- ---------------------------------------------------------------------------
-- a) Записи
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.chinese_lesson_recordings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80 AND title !~ '[[:cntrl:]]'),
  url TEXT NOT NULL CHECK (char_length(url) BETWEEN 12 AND 500 AND url ~ '^https://[^[:space:][:cntrl:]]+$'),
  created_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  retired_at TIMESTAMPTZ,
  FOREIGN KEY (organization_id, created_by_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id)
);
CREATE INDEX chinese_lesson_recordings_active_idx ON platform_private.chinese_lesson_recordings (organization_id, created_at DESC)
  WHERE retired_at IS NULL;

ALTER TABLE platform_private.chinese_lesson_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.chinese_lesson_recordings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.chinese_lesson_recordings
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- c) Ответы с ключом 'recordings' (остальное - как в 417)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.chinese_lesson_payload(p_org UUID, p_membership UUID, p_is_client BOOLEAN)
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
      'joinUrl', CASE WHEN s.id IS NULL THEN NULL ELSE l.join_url END) END,
    'recordings', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'url', r.url,
        'addedAt', to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
        ORDER BY r.created_at DESC, r.id)
      FROM (SELECT x.id, x.title, x.url, x.created_at FROM platform_private.chinese_lesson_recordings x
        WHERE x.organization_id = p_org AND x.retired_at IS NULL
        ORDER BY x.created_at DESC, x.id LIMIT 20) r), '[]'::JSONB))
  FROM (SELECT 1) one
  LEFT JOIN platform_private.chinese_lessons l
    ON l.organization_id = p_org AND l.retired_at IS NULL AND l.starts_at + INTERVAL '3 hours' > statement_timestamp()
  LEFT JOIN platform_private.chinese_lesson_signups s
    ON s.lesson_id = l.id AND s.membership_id = p_membership AND s.cancelled_at IS NULL
$$;

CREATE OR REPLACE FUNCTION platform_private.chinese_lesson_staff_payload(p_org UUID)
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
          ORDER BY x.signed_up_at DESC, x.id LIMIT 200) y), '[]'::JSONB)),
    'recordings', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'url', r.url,
        'addedAt', to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
        ORDER BY r.created_at DESC, r.id)
      FROM (SELECT x.id, x.title, x.url, x.created_at FROM platform_private.chinese_lesson_recordings x
        WHERE x.organization_id = p_org AND x.retired_at IS NULL
        ORDER BY x.created_at DESC, x.id LIMIT 50) r), '[]'::JSONB))
  FROM (SELECT 1) one
  LEFT JOIN platform_private.chinese_lessons l ON l.organization_id = p_org AND l.retired_at IS NULL
$$;

-- ---------------------------------------------------------------------------
-- b) RPC сотрудника (только настоящий администратор)
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.staff_chinese_lesson_recording_add_v1(p_title TEXT, p_url TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE m RECORD; v_title TEXT; v_url TEXT;
BEGIN
  SELECT * INTO m FROM platform_private.marketing_admin_actor();
  v_title := btrim(p_title);
  v_url := btrim(p_url);
  IF v_title IS NULL OR char_length(v_title) NOT BETWEEN 1 AND 80 OR v_title ~ '[[:cntrl:]]'
    OR v_url IS NULL OR char_length(v_url) NOT BETWEEN 12 AND 500 OR v_url !~ '^https://[^[:space:][:cntrl:]]+$'
  THEN
    RAISE EXCEPTION 'chinese_lesson_invalid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform_private.chinese_lesson_recordings (organization_id, title, url, created_by_membership_id)
  VALUES (m.organization_id, v_title, v_url, m.membership_id);
  RETURN platform_private.chinese_lesson_staff_payload(m.organization_id);
END $$;

CREATE FUNCTION platform.staff_chinese_lesson_recording_remove_v1(p_recording_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE m RECORD;
BEGIN
  SELECT * INTO m FROM platform_private.marketing_admin_actor();
  UPDATE platform_private.chinese_lesson_recordings SET retired_at = clock_timestamp()
  WHERE organization_id = m.organization_id AND id = p_recording_id AND retired_at IS NULL;
  RETURN platform_private.chinese_lesson_staff_payload(m.organization_id);
END $$;

-- ---------------------------------------------------------------------------
-- Права
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.chinese_lesson_payload(UUID, UUID, BOOLEAN),
  platform_private.chinese_lesson_staff_payload(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION
  platform.staff_chinese_lesson_recording_add_v1(TEXT, TEXT),
  platform.staff_chinese_lesson_recording_remove_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  platform.staff_chinese_lesson_recording_add_v1(TEXT, TEXT),
  platform.staff_chinese_lesson_recording_remove_v1(UUID)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
