-- 397: теги дела и сведения для фильтров «Воронки поступления» (решение владельца 04.12.2026).
--
-- Зачем. В amoCRM у китайских дел стоит тег — имя контрагента (посредника до подачи в университет: ALEX, CHIVISION, ...).
-- Владелец: теги нужны пока для Китая; ставят и снимают все сотрудники, кто работает с делом (кураторы и сотрудники), новое
-- имя тега может завести любой, у кого есть доступ к делу. На доске — фильтр по тегам и простые фильтры («без задач»,
-- «входил в кабинет»).
--
-- Что делает:
--   1. `platform.case_tags` — список тегов организации. Ключ — id (UUID), имя — оформление; одно имя на организацию без учёта
--      регистра и лишних пробелов (`name_key`). Удаления и переименования тегов нет (не просили).
--   2. `platform.case_tag_links` — тег на деле (дело, тег), один раз.
--      Обе таблицы: RLS включён и принудителен, политик и грантов API нет — читают и пишут только функции ниже.
--   3. `platform.case_tag_add_v1` / `case_tag_remove_v1` — поставить (существующий тег по id или новое имя) и снять тег.
--      Право — как у других правок дела: `require_case_operator(организация, дело, 'case.update.append')` (у кого есть дело и
--      право дополнять его). Журнал: `case.tag.change` по объекту `student_case`; повтор по request_id возвращает прежний итог.
--   4. `platform.case_tags_v1` — теги организации с числом дел, которые видит читатель (меню фильтра).
--   5. `platform.staff_admissions_board_facts_v1` — для до 400 дел, которые читатель видит: теги, число открытых задач и
--      состояние кабинета (`none` — кабинета нет, `never` — не входил, `signed_in` — входил). Кабинет показывается тем же,
--      кто его читает в деле (системный администратор и куратор этого дела, 344/374), остальным — null.
--      Читатели 4 и 5 — те же, что у доски поступления (191 после 244): сотрудник с правом `case.read.full`.
--   6. журнал платформы: действие `case.tag.change` (rename-and-union, как 390).
--
-- Безопасно для production: только новые объекты, горячие таблицы не трогаются. Повторный запуск отказывает:
-- a397_already_applied (55000).
BEGIN;

DO $a397_anchor$
BEGIN
  IF to_regclass('platform.student_cases') IS NULL
    OR to_regclass('platform.case_tasks') IS NULL
    OR to_regclass('platform.audit_events') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL
    OR to_regprocedure('platform_private.require_case_operator(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.staff_membership_identity(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.student_case_bound_auth_user(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.lock_p2d_request(uuid)') IS NULL
    OR to_regprocedure('private.platform_has_permission(uuid,text)') IS NULL
    OR to_regprocedure('private.platform_can_read_student_case(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_actions()') IS NULL THEN
    RAISE EXCEPTION 'a397_anchor_drift: the objects this migration builds on are missing' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform.case_tags') IS NOT NULL
    OR to_regclass('platform.case_tag_links') IS NOT NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_actions_pre_case_tags()') IS NOT NULL
    OR 'case.tag.change' = ANY (platform_private.p7a_safe_audit_actions()) THEN
    RAISE EXCEPTION 'a397_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a397_anchor$;

-- ---------------------------------------------------------------------------
-- 1–2. Таблицы.
-- ---------------------------------------------------------------------------
CREATE TABLE platform.case_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60 AND name = btrim(name) AND name !~ '[[:cntrl:]]'
    AND name !~ '\s{2,}'),
  name_key TEXT NOT NULL,
  created_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT case_tags_org_id_key UNIQUE (organization_id, id),
  CONSTRAINT case_tags_name_key UNIQUE (organization_id, name_key),
  CONSTRAINT case_tags_name_key_check CHECK (name_key = lower(name)),
  FOREIGN KEY (organization_id, created_by_membership_id) REFERENCES platform.organization_memberships(organization_id, id)
);
CREATE TABLE platform.case_tag_links (
  organization_id UUID NOT NULL,
  student_case_id UUID NOT NULL,
  tag_id UUID NOT NULL,
  created_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (organization_id, student_case_id, tag_id),
  FOREIGN KEY (organization_id, student_case_id) REFERENCES platform.student_cases(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, tag_id) REFERENCES platform.case_tags(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, created_by_membership_id) REFERENCES platform.organization_memberships(organization_id, id)
);
CREATE INDEX case_tag_links_tag_idx ON platform.case_tag_links (organization_id, tag_id);
ALTER TABLE platform.case_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.case_tags FORCE ROW LEVEL SECURITY;
ALTER TABLE platform.case_tag_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.case_tag_links FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform.case_tags, platform.case_tag_links
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON TABLE platform.case_tags IS
  'Теги дел организации (397): id — ключ, name — оформление; одно имя без учёта регистра. Читают и пишут только функции 397.';
COMMENT ON TABLE platform.case_tag_links IS 'Тег на деле (397). Читают и пишут только функции 397.';

-- ---------------------------------------------------------------------------
-- Помощники.
-- ---------------------------------------------------------------------------
-- Читатель доски поступления (как 191 после 244): сотрудник (не студент) с правом `case.read.full`.
CREATE FUNCTION platform_private.case_tags_reader(p_organization_id UUID)
RETURNS TABLE (membership_id UUID, is_admin BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD;
BEGIN
  SELECT * INTO a FROM platform.current_actor_authority() x
    WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id LIMIT 1;
  IF a.membership_id IS NULL OR a.platform_role IS NOT DISTINCT FROM 'student'
    OR NOT private.platform_has_permission(a.organization_id, 'case.read.full') THEN
    RAISE EXCEPTION 'case_tags_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT a.membership_id, EXISTS (SELECT 1 FROM platform_private.staff_membership_identity(a.organization_id,
    a.membership_id) i WHERE i.system_role = 'admin');
END
$$;

-- Имя тега: пробелы по краям убраны, внутри — по одному; ключ — то же в нижнем регистре.
CREATE FUNCTION platform_private.case_tag_clean_name(p_name TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT NULLIF(btrim(regexp_replace(COALESCE(p_name, ''), '\s+', ' ', 'g')), '')
$$;

-- Повтор по request_id: тот же актёр, дело, операция и тег (по id или, для нового имени, по имени без учёта регистра);
-- иначе конфликт — тот же идентификатор с другим тегом не выдаёт прежний итог за новый.
CREATE FUNCTION platform_private.case_tag_replay(
  p_request_id UUID, p_organization_id UUID, p_membership_id UUID, p_case_id UUID, p_operation TEXT, p_tag_id UUID, p_name TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE prior platform.audit_events%ROWTYPE;
BEGIN
  SELECT * INTO prior FROM platform.audit_events e WHERE e.request_id = p_request_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF prior.organization_id IS DISTINCT FROM p_organization_id OR prior.action IS DISTINCT FROM 'case.tag.change'
    OR prior.resource_type IS DISTINCT FROM 'student_case' OR prior.resource_id IS DISTINCT FROM p_case_id
    OR prior.actor_membership_id IS DISTINCT FROM p_membership_id OR prior.after_state ->> 'operation' IS DISTINCT FROM p_operation
    OR (p_tag_id IS NOT NULL AND prior.after_state ->> 'tag_id' IS DISTINCT FROM p_tag_id::TEXT)
    OR (p_tag_id IS NULL AND lower(prior.after_state ->> 'tag_name') IS DISTINCT FROM lower(p_name)) THEN
    RAISE EXCEPTION 'case_tag_request_conflict' USING ERRCODE = '22023';
  END IF;
  RETURN (prior.after_state - 'operation') || jsonb_build_object('replayed', TRUE);
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Поставить и снять тег.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.case_tag_add_v1(
  p_organization_id UUID, p_student_case_id UUID, p_tag_id UUID, p_new_name TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD; replay JSONB; tag platform.case_tags%ROWTYPE; clean TEXT := platform_private.case_tag_clean_name(p_new_name);
  created BOOLEAN := FALSE; linked BOOLEAN; result JSONB;
BEGIN
  IF p_organization_id IS NULL OR p_student_case_id IS NULL OR p_request_id IS NULL
    OR (p_tag_id IS NULL) = (p_new_name IS NULL)
    OR (p_new_name IS NOT NULL AND (clean IS NULL OR char_length(clean) > 60 OR clean ~ '[[:cntrl:]]')) THEN
    RAISE EXCEPTION 'case_tag_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM platform_private.require_case_operator(p_organization_id, p_student_case_id, 'case.update.append');

  PERFORM platform_private.lock_p2d_request(p_request_id);
  replay := platform_private.case_tag_replay(p_request_id, p_organization_id, actor.actor_membership_id, p_student_case_id, 'add',
    p_tag_id, clean);
  IF replay IS NOT NULL THEN RETURN replay; END IF;

  IF p_tag_id IS NOT NULL THEN
    SELECT * INTO tag FROM platform.case_tags t WHERE t.organization_id = p_organization_id AND t.id = p_tag_id;
    IF tag.id IS NULL THEN RAISE EXCEPTION 'case_tag_not_found' USING ERRCODE = 'P0002'; END IF;
  ELSE
    -- Одно имя на организацию: тот же тег, если его уже завели (без учёта регистра), иначе новый.
    PERFORM pg_advisory_xact_lock(hashtextextended('evo:case-tag:' || p_organization_id::TEXT || ':' || lower(clean), 0));
    SELECT * INTO tag FROM platform.case_tags t WHERE t.organization_id = p_organization_id AND t.name_key = lower(clean);
    IF tag.id IS NULL THEN
      INSERT INTO platform.case_tags (organization_id, name, name_key, created_by_membership_id)
      VALUES (p_organization_id, clean, lower(clean), actor.actor_membership_id) RETURNING * INTO tag;
      created := TRUE;
    END IF;
  END IF;

  INSERT INTO platform.case_tag_links (organization_id, student_case_id, tag_id, created_by_membership_id)
  VALUES (p_organization_id, p_student_case_id, tag.id, actor.actor_membership_id)
  ON CONFLICT DO NOTHING;
  linked := FOUND;

  result := jsonb_build_object('operation', 'add', 'student_case_id', p_student_case_id, 'tag_id', tag.id, 'tag_name', tag.name,
    'tag_created', created, 'changed', linked);
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_membership_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.actor_profile_id, actor.actor_membership_id, 'auth:' || actor.actor_auth_user_id::TEXT,
    'case.tag.change', 'student_case', p_student_case_id, NULL, result, 'Case tag added', p_request_id);
  RETURN (result - 'operation') || jsonb_build_object('replayed', FALSE);
END
$$;

CREATE FUNCTION platform.case_tag_remove_v1(
  p_organization_id UUID, p_student_case_id UUID, p_tag_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; replay JSONB; tag platform.case_tags%ROWTYPE; removed BOOLEAN; result JSONB;
BEGIN
  IF p_organization_id IS NULL OR p_student_case_id IS NULL OR p_tag_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'case_tag_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM platform_private.require_case_operator(p_organization_id, p_student_case_id, 'case.update.append');

  PERFORM platform_private.lock_p2d_request(p_request_id);
  replay := platform_private.case_tag_replay(p_request_id, p_organization_id, actor.actor_membership_id, p_student_case_id, 'remove',
    p_tag_id, NULL);
  IF replay IS NOT NULL THEN RETURN replay; END IF;

  SELECT * INTO tag FROM platform.case_tags t WHERE t.organization_id = p_organization_id AND t.id = p_tag_id;
  IF tag.id IS NULL THEN RAISE EXCEPTION 'case_tag_not_found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM platform.case_tag_links l
    WHERE l.organization_id = p_organization_id AND l.student_case_id = p_student_case_id AND l.tag_id = p_tag_id;
  removed := FOUND;
  -- Снимать нечего — ничего не пишем (и в журнал тоже): повтор без request_id не плодит строк.
  IF NOT removed THEN
    RETURN jsonb_build_object('student_case_id', p_student_case_id, 'tag_id', tag.id, 'tag_name', tag.name, 'changed', FALSE,
      'replayed', FALSE);
  END IF;
  result := jsonb_build_object('operation', 'remove', 'student_case_id', p_student_case_id, 'tag_id', tag.id, 'tag_name', tag.name,
    'changed', TRUE);
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_membership_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.actor_profile_id, actor.actor_membership_id, 'auth:' || actor.actor_auth_user_id::TEXT,
    'case.tag.change', 'student_case', p_student_case_id, NULL, result, 'Case tag removed', p_request_id);
  RETURN (result - 'operation') || jsonb_build_object('replayed', FALSE);
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Теги организации (меню фильтра и выбор в деле).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.case_tags_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE reader RECORD;
BEGIN
  SELECT * INTO reader FROM platform_private.case_tags_reader(p_organization_id);
  RETURN jsonb_build_object('schemaVersion', 1, 'tags', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'cases', (
        SELECT count(*) FROM platform.case_tag_links l JOIN platform.student_cases c
          ON c.organization_id = l.organization_id AND c.id = l.student_case_id
        WHERE l.organization_id = t.organization_id AND l.tag_id = t.id AND c.state = 'active'
          AND private.platform_can_read_student_case(c.organization_id, c.id)))
      ORDER BY lower(t.name), t.id)
    FROM platform.case_tags t WHERE t.organization_id = p_organization_id), '[]'::JSONB));
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Сведения доски для фильтров: теги, открытые задачи, кабинет.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.staff_admissions_board_facts_v1(p_organization_id UUID, p_student_case_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE reader RECORD;
BEGIN
  IF p_student_case_ids IS NULL OR cardinality(p_student_case_ids) > 400 THEN
    RAISE EXCEPTION 'board_facts_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO reader FROM platform_private.case_tags_reader(p_organization_id);
  RETURN jsonb_build_object('schemaVersion', 1, 'rows', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'student_case_id', c.id,
      'tags', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY lower(t.name), t.id)
        FROM platform.case_tag_links l JOIN platform.case_tags t ON t.organization_id = l.organization_id AND t.id = l.tag_id
        WHERE l.organization_id = c.organization_id AND l.student_case_id = c.id), '[]'::JSONB),
      'open_tasks', (SELECT count(*) FROM platform.case_tasks k
        WHERE k.organization_id = c.organization_id AND k.student_case_id = c.id AND k.status NOT IN ('done', 'cancelled')),
      'cabinet', CASE WHEN NOT (reader.is_admin OR c.current_curator_membership_id = reader.membership_id) THEN NULL
        WHEN c.portal_activated_at IS NULL OR platform_private.student_case_bound_auth_user(c.organization_id, c.id) IS NULL THEN 'none'
        WHEN (SELECT u.last_sign_in_at FROM auth.users u
          WHERE u.id = platform_private.student_case_bound_auth_user(c.organization_id, c.id)) IS NULL THEN 'never'
        ELSE 'signed_in' END
    ) ORDER BY c.id)
    FROM platform.student_cases c
    WHERE c.organization_id = p_organization_id AND c.id = ANY (p_student_case_ids)
      AND private.platform_can_read_student_case(c.organization_id, c.id)), '[]'::JSONB));
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Журнал платформы: действие `case.tag.change` (объект `student_case` уже в списке).
-- ---------------------------------------------------------------------------
ALTER FUNCTION platform_private.p7a_safe_audit_actions()
  RENAME TO p7a_safe_audit_actions_pre_case_tags;
CREATE FUNCTION platform_private.p7a_safe_audit_actions()
RETURNS TEXT[]
LANGUAGE SQL
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.array_agg(DISTINCT allowed.action ORDER BY allowed.action)
  FROM pg_catalog.unnest(
    platform_private.p7a_safe_audit_actions_pre_case_tags()
      || ARRAY[
    'case.tag.change'
      ]::TEXT[]
  ) AS allowed(action)
$$;

REVOKE ALL ON FUNCTION
  platform_private.case_tags_reader(UUID),
  platform_private.case_tag_clean_name(TEXT),
  platform_private.case_tag_replay(UUID, UUID, UUID, UUID, TEXT, UUID, TEXT),
  platform_private.p7a_safe_audit_actions_pre_case_tags(),
  platform_private.p7a_safe_audit_actions()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION
  platform.case_tag_add_v1(UUID, UUID, UUID, TEXT, UUID),
  platform.case_tag_remove_v1(UUID, UUID, UUID, UUID),
  platform.case_tags_v1(UUID),
  platform.staff_admissions_board_facts_v1(UUID, UUID[])
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.case_tag_add_v1(UUID, UUID, UUID, TEXT, UUID),
  platform.case_tag_remove_v1(UUID, UUID, UUID, UUID),
  platform.case_tags_v1(UUID),
  platform.staff_admissions_board_facts_v1(UUID, UUID[])
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
