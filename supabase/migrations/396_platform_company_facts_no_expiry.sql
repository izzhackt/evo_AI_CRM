-- 396: «ИИ-агенты → факты компании»: у факта больше нет срока годности (решение владельца 04.12.2026, docs/design/v3/product.md,
-- «04.12 — У фактов компании нет срока годности»: «срок годности - не будет такого, и если что-то изменяется, то мы просто
-- [факт] изменим и все»). Факт действует, пока сотрудник его не изменит или не снимет: агенты получают все действующие
-- факты организации, без отсева по дате.
--
-- Forward-only. Что меняется (функции 381 заменяются с теми же подписями и правами):
--   * инструмент агента `platform.ai_agent_tool_get_company_facts_v1`: все действующие факты (раньше - только со сроком не
--     раньше сегодняшнего дня по Бишкеку); в факте больше нет `valid_until`;
--   * список сотрудника `platform.ai_company_facts_list_v1`: в фактах нет `validUntil` / `validity` / `daysLeft`, в `counts`
--     только `active`; помощник `platform_private.company_fact_json` теперь от одного факта, без даты «сегодня»;
--   * `platform.ai_company_facts_save_v1`: ключ патча `validUntil` больше неизвестен (отказ `company_fact_invalid_patch`,
--     строгая запись), ошибки `company_fact_invalid_dates` больше нет; дата проверки и «Проверено» - как раньше;
--   * таблица `platform_private.company_facts`: проверка `company_facts_dates_check` и колонка `valid_until` удалены;
--     разовый посев 381 `platform_private.company_facts_seed` удалён: он писал срок, был применён в 381 и больше нигде
--     не вызывается.
--
-- Колонка удаляется, а не остаётся пустой: срок больше ничего не значит, и пустая колонка с прежними датами читалась бы как
-- действующее правило (её снова начал бы проверять следующий код). Прежние сроки не теряются: они есть в посеве миграции 381
-- и в журнале (`after_state.validUntil` событий `ai.fact.change`). Перед удалением проверено: колонку читают только функции,
-- которые заменяет эта миграция.
--
-- Порядок выката. Миграция идёт ДО приложения. Новое приложение читает и прежний ответ (лишние ключи пропускает). Прежнее
-- приложение в минуты выката не прочитает страницу «Факты» («Не удалось прочитать факты») и не сохранит правку со сроком;
-- агенты работают всё время. Повторный запуск: a396_already_applied (55000).
BEGIN;

-- ---------------------------------------------------------------------------
-- Якоря: объекты 381 и отказ при повторном применении (колонки срока уже нет).
-- ---------------------------------------------------------------------------
DO $a396_anchor$
BEGIN
  IF to_regclass('platform_private.company_facts') IS NULL
    OR to_regprocedure('platform_private.company_facts_today()') IS NULL
    OR to_regprocedure('platform.ai_company_facts_list_v1(uuid,text,text,text,integer)') IS NULL
    OR to_regprocedure('platform.ai_company_facts_save_v1(uuid,uuid,jsonb,uuid)') IS NULL
    OR to_regprocedure('platform.ai_agent_tool_get_company_facts_v1(uuid,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'a396_anchor_drift: the 381 company facts objects this migration replaces are missing' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'platform_private.company_facts'::REGCLASS
      AND a.attname = 'valid_until' AND NOT a.attisdropped)
    OR to_regprocedure('platform_private.company_fact_json(platform_private.company_facts)') IS NOT NULL THEN
    RAISE EXCEPTION 'a396_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a396_anchor$;

-- ---------------------------------------------------------------------------
-- A. Факт в ответе сотруднику (camelCase), без срока.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.company_fact_json(f platform_private.company_facts)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', f.id, 'topic', f.topic, 'statementRu', f.statement_ru, 'statementKy', f.statement_ky, 'statementEn', f.statement_en,
    'audience', f.audience, 'source', f.source, 'sourceRef', f.source_ref,
    'verifiedAt', f.verified_at, 'supersedesId', f.supersedes_id,
    'verifiedByMembershipId', f.verified_by_membership_id,
    'verifiedByName', platform_private.ai_agent_member_name(f.organization_id, f.verified_by_membership_id),
    'status', f.status,
    'createdAt', f.created_at, 'updatedAt', f.updated_at)
$$;
REVOKE ALL ON FUNCTION platform_private.company_fact_json(platform_private.company_facts)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- B. Список сотрудника: право `ai.agent.use`, те же фильтры; в `counts` - число действующих.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.ai_company_facts_list_v1(p_organization_id UUID, p_topic_prefix TEXT DEFAULT NULL,
  p_status TEXT DEFAULT 'active', p_audience TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 300)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD; v_today DATE; v_rows JSONB; v_total INTEGER;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_staff_actor(p_organization_id, 'ai.agent.use');
  IF p_status IS NULL OR p_status NOT IN ('active', 'draft', 'retired', 'all')
    OR (p_audience IS NOT NULL AND p_audience NOT IN ('client', 'internal'))
    OR (p_topic_prefix IS NOT NULL AND p_topic_prefix !~ '^[a-z0-9][a-z0-9._-]{0,79}$')
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'company_fact_invalid_filter' USING ERRCODE = '22023';
  END IF;
  v_today := platform_private.company_facts_today();
  SELECT count(*) INTO v_total FROM platform_private.company_facts f
  WHERE f.organization_id = p_organization_id AND (p_status = 'all' OR f.status = p_status)
    AND (p_audience IS NULL OR f.audience = p_audience)
    AND (p_topic_prefix IS NULL OR left(f.topic, char_length(p_topic_prefix)) = p_topic_prefix);
  SELECT COALESCE(jsonb_agg(platform_private.company_fact_json(x) ORDER BY x.topic, x.audience, x.created_at DESC), '[]'::JSONB)
  INTO v_rows
  FROM (SELECT f.* FROM platform_private.company_facts f
    WHERE f.organization_id = p_organization_id AND (p_status = 'all' OR f.status = p_status)
      AND (p_audience IS NULL OR f.audience = p_audience)
      AND (p_topic_prefix IS NULL OR left(f.topic, char_length(p_topic_prefix)) = p_topic_prefix)
    ORDER BY f.topic, f.audience, f.created_at DESC LIMIT p_limit) x;
  RETURN jsonb_build_object(
    'facts', v_rows,
    'truncated', v_total > p_limit,
    'today', v_today,
    'counts', jsonb_build_object(
      'active', (SELECT count(*) FROM platform_private.company_facts f WHERE f.organization_id = p_organization_id AND f.status = 'active')),
    'canManage', platform_private.staff_can_access(p_organization_id, v_actor.membership_id, 'ai.agent.manage',
      'organization', p_organization_id));
END
$$;

-- ---------------------------------------------------------------------------
-- C. Сохранить: тот же патч без `validUntil`. Изменение текста без «Проверено» отклоняется, «Проверено» = сегодня по Бишкеку и
-- сотрудник, повтор по `p_request_id` возвращает прежний итог; в журнале нет текстов.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.ai_company_facts_save_v1(p_organization_id UUID, p_fact_id UUID, p_patch JSONB, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD; v_old platform_private.company_facts; v_new platform_private.company_facts; v_prior platform.audit_events;
  v_today DATE; v_sha TEXT; k TEXT; v JSONB; v_text TEXT;
  n_topic TEXT; n_audience TEXT; n_ru TEXT; n_ky TEXT; n_en TEXT; n_source TEXT; n_ref TEXT; n_verify BOOLEAN := FALSE;
  v_changed TEXT[] := ARRAY[]::TEXT[]; v_new_id UUID := gen_random_uuid(); v_before JSONB := '{}'::JSONB;
  n_verified_at DATE; n_verified_by UUID;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_staff_actor(p_organization_id, 'ai.agent.manage');
  IF p_request_id IS NULL OR p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::JSONB THEN
    RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
  END IF;
  v_sha := platform_private.ai_agent_sha256(COALESCE(p_fact_id::TEXT, '') || ':' || p_patch::TEXT);
  SELECT * INTO v_prior FROM platform.audit_events e WHERE e.request_id = p_request_id;
  IF FOUND THEN
    IF v_prior.organization_id = p_organization_id AND v_prior.action = 'ai.fact.change'
      AND v_prior.actor_membership_id IS NOT DISTINCT FROM v_actor.membership_id
      AND v_prior.after_state ->> 'patchSha256' = v_sha THEN
      RETURN jsonb_build_object('factId', v_prior.resource_id, 'status', 'saved', 'changed', v_prior.after_state -> 'changed');
    END IF;
    RAISE EXCEPTION 'company_fact_request_conflict' USING ERRCODE = '40001';
  END IF;
  v_today := platform_private.company_facts_today();

  IF p_fact_id IS NULL THEN
    n_topic := NULL; n_audience := NULL; n_ru := NULL; n_ky := NULL; n_en := NULL; n_source := 'owner'; n_ref := NULL;
  ELSE
    SELECT * INTO v_old FROM platform_private.company_facts f
    WHERE f.id = p_fact_id AND f.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'company_fact_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF v_old.status <> 'active' THEN
      RAISE EXCEPTION 'company_fact_stale' USING ERRCODE = '40001';
    END IF;
    n_topic := v_old.topic; n_audience := v_old.audience; n_ru := v_old.statement_ru; n_ky := v_old.statement_ky;
    n_en := v_old.statement_en; n_source := v_old.source; n_ref := v_old.source_ref;
  END IF;

  FOR k, v IN SELECT e.key, e.value FROM jsonb_each(p_patch) e LOOP
    IF k IN ('topic', 'audience') THEN
      IF p_fact_id IS NOT NULL OR jsonb_typeof(v) <> 'string' THEN
        RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
      END IF;
      IF k = 'topic' THEN n_topic := v #>> '{}'; ELSE n_audience := v #>> '{}'; END IF;
    ELSIF k IN ('statementRu', 'statementKy', 'statementEn', 'sourceRef') THEN
      IF jsonb_typeof(v) = 'null' THEN
        v_text := NULL;
      ELSIF jsonb_typeof(v) = 'string' THEN
        v_text := platform_private.ai_agent_clean_text(v #>> '{}');
        IF v_text = '' THEN v_text := NULL; END IF;
        IF v_text IS NOT NULL AND NOT platform_private.ai_agent_text_ok(v_text, CASE k WHEN 'sourceRef' THEN 300 ELSE 1500 END) THEN
          RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
        END IF;
      ELSE
        RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
      END IF;
      IF k = 'statementRu' THEN
        IF v_text IS NULL THEN RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023'; END IF;
        n_ru := v_text;
      ELSIF k = 'statementKy' THEN n_ky := v_text;
      ELSIF k = 'statementEn' THEN n_en := v_text;
      ELSE n_ref := v_text;
      END IF;
    ELSIF k = 'source' THEN
      IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') NOT IN ('owner', 'agent_instruction', 'kb_node', 'catalog_cost', 'timeline', 'contract') THEN
        RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
      END IF;
      n_source := v #>> '{}';
    ELSIF k = 'markVerified' THEN
      IF jsonb_typeof(v) <> 'boolean' THEN
        RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
      END IF;
      n_verify := (v #>> '{}')::BOOLEAN;
    ELSE
      RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF p_fact_id IS NULL THEN
    IF n_topic IS NULL OR n_topic !~ '^[a-z0-9]+(\.[a-z0-9_-]+)+$' OR char_length(n_topic) > 120
      OR n_audience IS NULL OR n_audience NOT IN ('client', 'internal') OR n_ru IS NULL THEN
      RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
    END IF;
    IF NOT n_verify THEN
      RAISE EXCEPTION 'company_fact_verification_required' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM platform_private.company_facts f WHERE f.organization_id = p_organization_id
        AND f.topic = n_topic AND f.audience = n_audience AND f.status = 'active') THEN
      RAISE EXCEPTION 'company_fact_topic_exists' USING ERRCODE = '23505';
    END IF;
    v_changed := ARRAY['created'];
  ELSE
    IF n_ru IS DISTINCT FROM v_old.statement_ru THEN v_changed := array_append(v_changed, 'statementRu'); END IF;
    IF n_ky IS DISTINCT FROM v_old.statement_ky THEN v_changed := array_append(v_changed, 'statementKy'); END IF;
    IF n_en IS DISTINCT FROM v_old.statement_en THEN v_changed := array_append(v_changed, 'statementEn'); END IF;
    IF n_source IS DISTINCT FROM v_old.source THEN v_changed := array_append(v_changed, 'source'); END IF;
    IF n_ref IS DISTINCT FROM v_old.source_ref THEN v_changed := array_append(v_changed, 'sourceRef'); END IF;
    IF ('statementRu' = ANY (v_changed) OR 'statementKy' = ANY (v_changed) OR 'statementEn' = ANY (v_changed)) AND NOT n_verify THEN
      RAISE EXCEPTION 'company_fact_verification_required' USING ERRCODE = '22023';
    END IF;
    IF n_verify THEN v_changed := array_append(v_changed, 'verified'); END IF;
    IF cardinality(v_changed) = 0 THEN
      RETURN jsonb_build_object('factId', v_old.id, 'status', 'unchanged', 'changed', '[]'::JSONB);
    END IF;
    v_before := jsonb_build_object('topic', v_old.topic, 'audience', v_old.audience, 'verifiedAt', v_old.verified_at);
  END IF;

  n_verified_at := CASE WHEN p_fact_id IS NULL OR n_verify THEN v_today ELSE v_old.verified_at END;
  n_verified_by := CASE WHEN p_fact_id IS NULL OR n_verify THEN v_actor.membership_id ELSE v_old.verified_by_membership_id END;

  IF p_fact_id IS NOT NULL THEN
    UPDATE platform_private.company_facts f SET status = 'retired', updated_at = clock_timestamp(),
      updated_by_membership_id = v_actor.membership_id WHERE f.id = v_old.id;
  END IF;
  INSERT INTO platform_private.company_facts (id, organization_id, topic, statement_ru, statement_ky, statement_en, audience,
    source, source_ref, verified_at, supersedes_id, verified_by_membership_id, status,
    created_by_membership_id, updated_by_membership_id)
  VALUES (v_new_id, p_organization_id, n_topic, n_ru, n_ky, n_en, n_audience, n_source, n_ref, n_verified_at,
    p_fact_id, n_verified_by, 'active', v_actor.membership_id, v_actor.membership_id)
  RETURNING * INTO v_new;
  PERFORM platform_private.ai_agent_audit(p_organization_id, v_actor.membership_id, NULL, 'ai.fact.change', 'ai_company_fact',
    v_new.id, v_before,
    jsonb_build_object('op', CASE WHEN p_fact_id IS NULL THEN 'create' ELSE 'save' END, 'topic', v_new.topic,
      'audience', v_new.audience, 'changed', to_jsonb(v_changed), 'verifiedAt', v_new.verified_at,
      'supersedesId', v_new.supersedes_id, 'patchSha256', v_sha),
    'ИИ-агенты: факт компании изменён', p_request_id);
  RETURN jsonb_build_object('factId', v_new.id, 'status', 'saved', 'changed', to_jsonb(v_changed));
END
$$;

-- ---------------------------------------------------------------------------
-- D. Инструмент агента: все действующие факты организации (аудитория, префикс темы и предел - как раньше).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.ai_agent_tool_get_company_facts_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; v_aud TEXT; v_limit INTEGER; v_prefix TEXT;
  v_today DATE; v_out JSONB; v_total INTEGER;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'get_company_facts', p_args);
  -- Аргументы читаются ПОСЛЕ проверки схемы (как в 317): плохой limit - invalid_arguments, а не ошибка приведения.
  -- Умолчание по агенту: продажи видят только клиентские факты, остальные (директор, кураторы) - оба вида; явный аргумент сильнее.
  v_aud := COALESCE(p_args ->> 'audience', CASE WHEN p_agent_key = 'sales' THEN 'client' ELSE 'both' END);
  v_limit := COALESCE((p_args ->> 'limit')::INTEGER, 20);
  v_prefix := p_args ->> 'topic_prefix';
  v_today := platform_private.company_facts_today();
  SELECT count(*) INTO v_total FROM platform_private.company_facts f
  WHERE f.organization_id = p_organization_id AND f.status = 'active'
    AND (v_aud = 'both' OR f.audience = v_aud)
    AND (v_prefix IS NULL OR left(f.topic, char_length(v_prefix)) = v_prefix);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'fact_id', x.id, 'topic', x.topic,
      'statement', jsonb_strip_nulls(jsonb_build_object('ru', x.statement_ru, 'ky', x.statement_ky, 'en', x.statement_en)),
      'audience', x.audience, 'source', x.source, 'verified_at', x.verified_at)
    ORDER BY x.topic, x.audience), '[]'::JSONB)
  INTO v_out
  FROM (SELECT f.* FROM platform_private.company_facts f
    WHERE f.organization_id = p_organization_id AND f.status = 'active'
      AND (v_aud = 'both' OR f.audience = v_aud)
      AND (v_prefix IS NULL OR left(f.topic, char_length(v_prefix)) = v_prefix)
    ORDER BY f.topic, f.audience LIMIT v_limit) x;
  RETURN jsonb_build_object('facts', v_out, 'today', v_today, 'truncated', v_total > v_limit);
END
$$;

-- ---------------------------------------------------------------------------
-- E. Прежний помощник с датой, разовый посев со сроком, проверка дат и сама колонка срока.
-- ---------------------------------------------------------------------------
DROP FUNCTION platform_private.company_fact_json(platform_private.company_facts, DATE);
DROP FUNCTION platform_private.company_facts_seed(UUID);
ALTER TABLE platform_private.company_facts DROP CONSTRAINT company_facts_dates_check;
ALTER TABLE platform_private.company_facts DROP COLUMN valid_until;


-- ---------------------------------------------------------------------------
-- Проверка в конце: колонки и посева нет, функции те же по правам, помощник - никому.
-- ---------------------------------------------------------------------------
DO $a396_verify$
DECLARE f RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = 'platform_private.company_facts'::REGCLASS
      AND a.attname = 'valid_until' AND NOT a.attisdropped)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conrelid = 'platform_private.company_facts'::REGCLASS
      AND c.conname = 'company_facts_dates_check')
    OR to_regprocedure('platform_private.company_facts_seed(uuid)') IS NOT NULL
    OR to_regprocedure('platform_private.company_fact_json(platform_private.company_facts,date)') IS NOT NULL THEN
    RAISE EXCEPTION 'a396_verify_dropped' USING ERRCODE = '55000';
  END IF;
  FOR f IN SELECT p.oid, p.proname, p.prosecdef, p.proconfig, n.nspname FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'platform' AND p.proname IN ('ai_company_facts_list_v1', 'ai_company_facts_save_v1',
        'ai_company_facts_retire_v1', 'ai_agent_tool_get_company_facts_v1'))
      OR (n.nspname = 'platform_private' AND p.proname IN ('company_facts_today', 'company_fact_json')) LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'a396_verify_function: %', f.proname USING ERRCODE = '55000';
    END IF;
    IF (f.nspname = 'platform_private' AND (has_function_privilege('authenticated', f.oid, 'EXECUTE')
        OR has_function_privilege('service_role', f.oid, 'EXECUTE')))
      OR (f.proname LIKE 'ai\_company\_facts\_%' AND (NOT has_function_privilege('authenticated', f.oid, 'EXECUTE')
        OR has_function_privilege('service_role', f.oid, 'EXECUTE')))
      OR (f.proname = 'ai_agent_tool_get_company_facts_v1' AND (has_function_privilege('authenticated', f.oid, 'EXECUTE')
        OR NOT has_function_privilege('service_role', f.oid, 'EXECUTE'))) THEN
      RAISE EXCEPTION 'a396_verify_grant: %', f.proname USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$a396_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
