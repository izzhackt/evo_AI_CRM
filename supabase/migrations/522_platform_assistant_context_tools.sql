-- 522: помощник в чате ОП видит весь чат, анкету лида и получает три инструмента (задание владельца 01.01.2027: «нам нужен
-- хороший помощник в чате ОП»).
--
-- Было: 20 последних сообщений, из карточки - имя, направление и этап. Проверенные «Факты компании» и каталог вузов помощник
-- не видел вовсе, хотя ими пользуются агенты раздела «ИИ-агенты».
--
-- Стало.
--  1) `conversation_context_v1`: весь чат (до 500 сообщений) и `profile` - то, что сотрудники уже записали в анкету лида. ФИО,
--     родители, телефоны, комментарии и деньги договора не передаются; значение, похожее на телефон или номер документа, пропускается.
--  2) Три новых чтения по билету окна: `facts_v1`, `catalog_v1`, `packages_v1`. Организацию и сотрудника берут из билета, поэтому
--     чужой чат, чужая организация и отозванное согласие закрыты там же, где и у остальных функций помощника. «Мозг агента»
--     (493) действует: закрытое для `assistant` сюда не попадает.
--  3) Цены факта: `client_price` (цена клиенту), `internal_price` (внутренняя), `client_wording_ru` (как сказать: «от …»). Цену и
--     фразу для клиента видят все, внутреннюю - только агент, который клиентам не пишет: сейчас это «Директор».
--  4) Изменение факта поднимает версию знаний: сохранённый ответ помощника с прежней ценой больше не показывается как свежий.
--
-- Тела действующих функций взяты с рабочей базы и меняются, только если совпал их отпечаток: чужая правка не затирается.
BEGIN;

DO $assistant_tools_guard$
DECLARE f RECORD;
BEGIN
  IF to_regprocedure('platform_ai_agent.facts_v1(uuid,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'assistant_tools_already_applied' USING ERRCODE = '55000';
  END IF;
  FOR f IN SELECT * FROM (VALUES
    ('platform_ai_agent.conversation_context_v1(uuid)', 'a7564269427f025bf5d337f8b7baa618'),
    ('platform.ai_agent_tool_get_company_facts_v1(uuid,text,jsonb)', '7ae3f07a5991c23496a712d11bfd33d8'),
    ('platform.ai_company_facts_save_v1(uuid,uuid,jsonb,uuid)', '7afb09b7a1d2974115f111abde1502f0'),
    ('platform_private.company_fact_json(platform_private.company_facts)', '78122839870837fb3e8689abec90ee2c')
  ) AS x(signature, body_md5) LOOP
    IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(f.signature)) IS DISTINCT FROM f.body_md5 THEN
      RAISE EXCEPTION 'assistant_tools_anchor_drift: % is not the definition this migration was written against', f.signature
        USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$assistant_tools_guard$;

-- ---------------------------------------------------------------------------
-- 1. Весь чат и анкета лида.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_lead_profile(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- Ключи справа - постоянные коды анкеты помощника, те же, что он сам достаёт из переписки.
  SELECT jsonb_object_agg(m.code, left(btrim(s.fields ->> m.field), 300))
  FROM platform.communication_conversations c
  JOIN platform_private.lead_sale_conditions s ON s.organization_id = c.organization_id AND s.lead_id = c.canonical_lead_id
  CROSS JOIN (VALUES ('student_age', 'age'), ('education_current', 'education'), ('education_grade', 'grade'),
    ('education_marks', 'marks'), ('education_english', 'language_level'), ('student_hsk', 'hsk'),
    ('education_certificates', 'certificates'), ('student_school', 'school'), ('wishes_countries', 'countries'),
    ('wishes_study_fields', 'field'), ('wishes_education_level', 'study_level'), ('wishes_universities', 'universities'),
    ('wishes_intake_year', 'intake_year'), ('wishes_intake_season', 'intake_season'), ('conditions_budget_raw', 'budget'),
    ('conditions_scholarship', 'scholarship')) AS m(field, code)
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id
    AND btrim(COALESCE(s.fields ->> m.field, '')) <> ''
    -- Телефон (и через «/» или тире), номер паспорта или ID («N1234567», «ID 1234567»), почта.
    AND (s.fields ->> m.field) !~ '[0-9]([[:space:]()+./‐‑‒–—―-]*[0-9]){8,}'
    AND (s.fields ->> m.field) !~ '[[:alpha:]][0-9]{6,9}([^0-9]|$)'
    AND (s.fields ->> m.field) !~ '(^|[^[:alpha:]])[A-ZА-ЯЁ]{1,2}[[:space:]№-]{1,3}[0-9]{6,9}([^0-9]|$)'
    AND strpos(s.fields ->> m.field, '@') = 0
$$;

CREATE OR REPLACE FUNCTION platform_ai_agent.conversation_context_v1(p_redemption_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_ticket platform_private.ai_tickets; v_messages JSONB; v_memory platform_private.ai_client_memory;
  v_memory_json JSONB;
BEGIN
  v_ticket := platform_private.ai_redemption(p_redemption_id, 'answer');
  -- Весь чат (слова владельца, 01.01.2027: «не только карточку лида, а весь чат»). Предел 500 сообщений защищает от
  -- необычно длинной переписки; сколько текста войдёт в запрос модели, решает помощник.
  SELECT COALESCE(jsonb_agg(platform_private.ai_message_view(x.msg) ORDER BY (x.msg).created_at, (x.msg).id),
    '[]'::JSONB)
  INTO v_messages
  FROM (SELECT d AS msg FROM platform_private.ai_dialog_messages(v_ticket.organization_id, v_ticket.conversation_id) d
    ORDER BY d.created_at DESC, d.id DESC LIMIT 500) x;
  IF platform_private.ai_memory_gate(v_ticket.organization_id) THEN
    SELECT * INTO v_memory FROM platform_private.ai_client_memory m
    WHERE m.organization_id = v_ticket.organization_id AND m.conversation_id = v_ticket.conversation_id;
    IF v_memory.interest IS NOT NULL OR v_memory.summary IS NOT NULL THEN
      v_memory_json := jsonb_build_object('interest', v_memory.interest, 'summary', v_memory.summary,
        'coveredCount', v_memory.covered_count, 'updatedAt', v_memory.updated_at);
    END IF;
  END IF;
  RETURN jsonb_build_object('conversationId', v_ticket.conversation_id, 'refId', v_ticket.ref_id,
    'latestInboundMessageId', platform_private.ai_latest_inbound(v_ticket.organization_id, v_ticket.conversation_id),
    'messages', v_messages,
    'messageCount', (SELECT count(*) FROM platform_private.ai_dialog_messages(v_ticket.organization_id, v_ticket.conversation_id)),
    'lead', platform_private.ai_lead_card(v_ticket.organization_id, v_ticket.conversation_id),
    'profile', platform_private.ai_lead_profile(v_ticket.organization_id, v_ticket.conversation_id),
    'memory', v_memory_json);
END
$function$;

-- ---------------------------------------------------------------------------
-- 2. Цены факта.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.company_facts
  ADD COLUMN client_price TEXT CHECK (char_length(client_price) BETWEEN 1 AND 200),
  ADD COLUMN internal_price TEXT CHECK (char_length(internal_price) BETWEEN 1 AND 200),
  ADD COLUMN client_wording_ru TEXT CHECK (char_length(client_wording_ru) BETWEEN 1 AND 500);

CREATE OR REPLACE FUNCTION platform_private.company_fact_json(f platform_private.company_facts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'id', f.id, 'topic', f.topic, 'statementRu', f.statement_ru, 'statementKy', f.statement_ky, 'statementEn', f.statement_en,
    'audience', f.audience, 'clientPrice', f.client_price, 'internalPrice', f.internal_price, 'clientWordingRu', f.client_wording_ru, 'source', f.source, 'sourceRef', f.source_ref,
    'verifiedAt', f.verified_at, 'supersedesId', f.supersedes_id,
    'verifiedByMembershipId', f.verified_by_membership_id,
    'verifiedByName', platform_private.ai_agent_member_name(f.organization_id, f.verified_by_membership_id),
    'status', f.status,
    'createdAt', f.created_at, 'updatedAt', f.updated_at)
$function$;

CREATE OR REPLACE FUNCTION platform.ai_agent_tool_get_company_facts_v1(p_organization_id uuid, p_agent_key text, p_args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  a platform_private.ai_agents; v_aud TEXT; v_limit INTEGER; v_prefix TEXT;
  v_today DATE; v_out JSONB; v_total INTEGER;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'get_company_facts', p_args);
  -- Аргументы читаются ПОСЛЕ проверки схемы (как в 317): плохой limit - invalid_arguments, а не ошибка приведения.
  -- Умолчание по агенту: продажи видят только клиентские факты, остальные (директор, кураторы) - оба вида; явный аргумент сильнее.
  v_aud := CASE WHEN p_agent_key = 'b2b' THEN 'client'
    ELSE COALESCE(p_args ->> 'audience', CASE WHEN p_agent_key = 'sales' THEN 'client' ELSE 'both' END) END;
  v_limit := COALESCE((p_args ->> 'limit')::INTEGER, 20);
  v_prefix := p_args ->> 'topic_prefix';
  v_today := platform_private.company_facts_today();
  IF platform_private.ai_agent_brain_section_hidden(p_organization_id, p_agent_key, 'facts') THEN
    RETURN jsonb_build_object('facts', '[]'::JSONB, 'today', v_today, 'truncated', FALSE,
      'note', platform_private.ai_agent_brain_closed_note());
  END IF;
  SELECT count(*) INTO v_total FROM platform_private.company_facts f
  WHERE f.organization_id = p_organization_id AND f.status = 'active'
    AND (v_aud = 'both' OR f.audience = v_aud)
    AND (v_prefix IS NULL OR left(f.topic, char_length(v_prefix)) = v_prefix)
    AND NOT platform_private.ai_agent_brain_fact_hidden(p_organization_id, p_agent_key, f.topic);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'fact_id', x.id, 'topic', x.topic,
      'statement', jsonb_strip_nulls(jsonb_build_object('ru', x.statement_ru, 'ky', x.statement_ky, 'en', x.statement_en)),
      'audience', x.audience, 'source', x.source, 'verified_at', x.verified_at)
      -- Цены факта: цена и фраза для клиента - всем. Внутренняя цена - только «Директору»: остальные агенты пишут клиентам, и
      -- держать её в секрете одной просьбой в правилах нельзя.
      || jsonb_strip_nulls(jsonb_build_object('client_price', x.client_price, 'client_wording', x.client_wording_ru,
        'internal_price', CASE WHEN p_agent_key = 'director' AND v_aud <> 'client' THEN x.internal_price END))
    ORDER BY x.topic, x.audience), '[]'::JSONB)
  INTO v_out
  FROM (SELECT f.* FROM platform_private.company_facts f
    WHERE f.organization_id = p_organization_id AND f.status = 'active'
      AND (v_aud = 'both' OR f.audience = v_aud)
      AND (v_prefix IS NULL OR left(f.topic, char_length(v_prefix)) = v_prefix)
    AND NOT platform_private.ai_agent_brain_fact_hidden(p_organization_id, p_agent_key, f.topic)
    ORDER BY f.topic, f.audience LIMIT v_limit) x;
  RETURN jsonb_build_object('facts', v_out, 'today', v_today, 'truncated', v_total > v_limit);
END
$function$;

CREATE OR REPLACE FUNCTION platform.ai_company_facts_save_v1(p_organization_id uuid, p_fact_id uuid, p_patch jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor RECORD; v_old platform_private.company_facts; v_new platform_private.company_facts; v_prior platform.audit_events;
  v_today DATE; v_sha TEXT; k TEXT; v JSONB; v_text TEXT;
  n_topic TEXT; n_audience TEXT; n_ru TEXT; n_ky TEXT; n_en TEXT; n_source TEXT; n_ref TEXT; n_verify BOOLEAN := FALSE;
  v_changed TEXT[] := ARRAY[]::TEXT[]; v_new_id UUID := gen_random_uuid(); v_before JSONB := '{}'::JSONB;
  n_verified_at DATE; n_verified_by UUID;
  n_client_price TEXT; n_internal_price TEXT; n_wording TEXT;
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
    n_client_price := v_old.client_price; n_internal_price := v_old.internal_price; n_wording := v_old.client_wording_ru;
  END IF;

  FOR k, v IN SELECT e.key, e.value FROM jsonb_each(p_patch) e LOOP
    IF k IN ('topic', 'audience') THEN
      IF p_fact_id IS NOT NULL OR jsonb_typeof(v) <> 'string' THEN
        RAISE EXCEPTION 'company_fact_invalid_patch' USING ERRCODE = '22023';
      END IF;
      IF k = 'topic' THEN n_topic := v #>> '{}'; ELSE n_audience := v #>> '{}'; END IF;
    ELSIF k IN ('statementRu', 'statementKy', 'statementEn', 'sourceRef', 'clientPrice', 'internalPrice', 'clientWordingRu') THEN
      IF jsonb_typeof(v) = 'null' THEN
        v_text := NULL;
      ELSIF jsonb_typeof(v) = 'string' THEN
        v_text := platform_private.ai_agent_clean_text(v #>> '{}');
        IF v_text = '' THEN v_text := NULL; END IF;
        IF v_text IS NOT NULL AND NOT platform_private.ai_agent_text_ok(v_text, CASE k WHEN 'sourceRef' THEN 300
            WHEN 'clientPrice' THEN 200 WHEN 'internalPrice' THEN 200 WHEN 'clientWordingRu' THEN 500 ELSE 1500 END) THEN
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
      ELSIF k = 'clientPrice' THEN n_client_price := v_text;
      ELSIF k = 'internalPrice' THEN n_internal_price := v_text;
      ELSIF k = 'clientWordingRu' THEN n_wording := v_text;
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
    IF n_client_price IS DISTINCT FROM v_old.client_price THEN v_changed := array_append(v_changed, 'clientPrice'); END IF;
    IF n_internal_price IS DISTINCT FROM v_old.internal_price THEN v_changed := array_append(v_changed, 'internalPrice'); END IF;
    IF n_wording IS DISTINCT FROM v_old.client_wording_ru THEN v_changed := array_append(v_changed, 'clientWordingRu'); END IF;
    IF n_source IS DISTINCT FROM v_old.source THEN v_changed := array_append(v_changed, 'source'); END IF;
    IF n_ref IS DISTINCT FROM v_old.source_ref THEN v_changed := array_append(v_changed, 'sourceRef'); END IF;
    IF v_changed && ARRAY['statementRu', 'statementKy', 'statementEn', 'clientPrice', 'internalPrice', 'clientWordingRu'] AND NOT n_verify THEN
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
    created_by_membership_id, updated_by_membership_id, client_price, internal_price, client_wording_ru)
  VALUES (v_new_id, p_organization_id, n_topic, n_ru, n_ky, n_en, n_audience, n_source, n_ref, n_verified_at,
    p_fact_id, n_verified_by, 'active', v_actor.membership_id, v_actor.membership_id, n_client_price, n_internal_price, n_wording)
  RETURNING * INTO v_new;
  PERFORM platform_private.ai_agent_audit(p_organization_id, v_actor.membership_id, NULL, 'ai.fact.change', 'ai_company_fact',
    v_new.id, v_before,
    jsonb_build_object('op', CASE WHEN p_fact_id IS NULL THEN 'create' ELSE 'save' END, 'topic', v_new.topic,
      'audience', v_new.audience, 'changed', to_jsonb(v_changed), 'verifiedAt', v_new.verified_at,
      'supersedesId', v_new.supersedes_id, 'patchSha256', v_sha),
    'ИИ-агенты: факт компании изменён', p_request_id);
  RETURN jsonb_build_object('factId', v_new.id, 'status', 'saved', 'changed', to_jsonb(v_changed));
END
$function$;

CREATE FUNCTION platform_private.company_facts_bump_knowledge() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.ai_bump_knowledge(COALESCE(NEW.organization_id, OLD.organization_id));
  RETURN NULL;
END
$$;
CREATE TRIGGER company_facts_bump_knowledge AFTER INSERT OR UPDATE OR DELETE ON platform_private.company_facts
  FOR EACH ROW EXECUTE FUNCTION platform_private.company_facts_bump_knowledge();

-- ---------------------------------------------------------------------------
-- 3. Инструменты помощника. Билет окна или «Лаборатории»: организация и сотрудник - из него.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_tool_ticket(p_redemption_id UUID) RETURNS platform_private.ai_tickets
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.ai_redemption(p_redemption_id,
    CASE WHEN (SELECT t.purpose FROM platform_private.ai_tickets t WHERE t.id = p_redemption_id) = 'laboratory'
      THEN 'laboratory' ELSE 'answer' END)
$$;

-- Список коротких строк из JSON: лишнее или кривое - отказ, а не тихое усечение.
CREATE FUNCTION platform_private.ai_tool_texts(p_value JSONB, p_max INTEGER, p_pattern TEXT) RETURNS TEXT[]
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) = 'null' THEN RETURN '{}'; END IF;
  IF jsonb_typeof(p_value) <> 'array' OR jsonb_array_length(p_value) > p_max OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_value) e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ p_pattern) THEN
    RAISE EXCEPTION 'ai_tool_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  RETURN ARRAY(SELECT e #>> '{}' FROM jsonb_array_elements(p_value) WITH ORDINALITY AS a(e, o) ORDER BY o);
END
$$;

-- `facts_v1`: проверенные факты и цены под вопрос. Страна факта - второй отрезок темы из двух букв (`docs.cn.passport`): факт чужой
-- страны не отдаётся, если клиент назвал свои. Внутренние факты идут отдельным списком и клиенту не называются.
CREATE FUNCTION platform_ai_agent.facts_v1(p_redemption_id UUID, p_args JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ticket platform_private.ai_tickets; v_texts TEXT[]; v_countries TEXT[]; v_topics TEXT[]; v_query TSQUERY;
BEGIN
  v_ticket := platform_private.ai_tool_ticket(p_redemption_id);
  IF p_args IS NULL OR jsonb_typeof(p_args) <> 'object'
    OR (p_args - ARRAY['texts', 'countries', 'topics']) <> '{}'::JSONB THEN
    RAISE EXCEPTION 'ai_tool_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_texts := platform_private.ai_tool_texts(p_args -> 'texts', 4, '[^[:space:]]');
  v_countries := platform_private.ai_tool_texts(p_args -> 'countries', 10, '^[a-z]{2}$');
  v_topics := platform_private.ai_tool_texts(p_args -> 'topics', 12, '^[a-z]{2,20}$');
  IF cardinality(v_texts) = 0 OR EXISTS (SELECT 1 FROM unnest(v_texts) x WHERE char_length(x) > 2000) THEN
    RAISE EXCEPTION 'ai_tool_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  -- Лексемы - из разбора самого текста, в кавычках: запрос tsquery из слов клиента не собирается.
  SELECT string_agg(DISTINCT '''' || replace(replace(l.lexeme, '\', '\\'), '''', '''''') || '''', ' | ')::TSQUERY INTO v_query
  FROM unnest(v_texts) AS u(t) CROSS JOIN LATERAL unnest(to_tsvector('pg_catalog.russian'::regconfig, u.t)) l
  WHERE char_length(l.lexeme) > 2;
  RETURN (
    WITH facts AS (
      SELECT f.*, CASE WHEN split_part(f.topic, '.', 2) ~ '^[a-z]{2}$' THEN split_part(f.topic, '.', 2) END AS country,
        split_part(f.topic, '.', 1) = ANY (v_topics) AS topic_hit,
        to_tsvector('pg_catalog.russian'::regconfig, f.statement_ru || ' ' || COALESCE(f.client_wording_ru, '')) AS fts
      FROM platform_private.company_facts f
      WHERE f.organization_id = v_ticket.organization_id AND f.status = 'active'
        AND NOT platform_private.ai_agent_brain_fact_hidden(v_ticket.organization_id, 'assistant', f.topic)
    ), ranked AS (
      SELECT f.*, row_number() OVER (PARTITION BY f.audience ORDER BY f.topic_hit DESC,
        (f.country IS NOT NULL AND f.country = ANY (v_countries)) DESC, ts_rank(f.fts, v_query) DESC, f.topic) AS pick
      FROM facts f
      WHERE (f.country IS NULL OR cardinality(v_countries) = 0 OR f.country = ANY (v_countries))
        AND (f.fts @@ v_query OR (f.topic_hit AND f.country = ANY (v_countries)))
    )
    SELECT jsonb_build_object('today', platform_private.company_facts_today(), 'facts', COALESCE(jsonb_agg(
      jsonb_strip_nulls(jsonb_build_object('factId', r.id, 'topic', r.topic, 'audience', r.audience, 'statement', r.statement_ru,
        'clientPrice', r.client_price, 'clientWording', r.client_wording_ru, 'internalPrice', r.internal_price,
        'verifiedAt', r.verified_at)) ORDER BY r.audience, r.pick), '[]'::JSONB))
    FROM ranked r WHERE r.pick <= CASE r.audience WHEN 'client' THEN 8 ELSE 3 END);
END
$$;

-- Плата, приведённая к учебному году, чтобы сравнивать строки между собой: семестр × 2, месяц × 10, неделя × 40, день × 300.
CREATE FUNCTION platform_private.ai_cost_yearly(p_amount BIGINT, p_period TEXT) RETURNS BIGINT
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_amount * CASE p_period WHEN 'semester' THEN 2 WHEN 'month' THEN 10 WHEN 'week' THEN 40 WHEN 'day' THEN 300 ELSE 1 END
$$;

-- `catalog_v1`: опубликованный каталог вузов (то, что видит студент в портале), только чтение. Сравниваются только сравнимые цены:
-- одна валюта, одна страна, «за всю программу» отдельно от годовой. Внутри такой группы дешёвые первыми, группы идут по очереди.
-- Цена за день или неделю берётся, только если другой у вуза нет.
CREATE FUNCTION platform_ai_agent.catalog_v1(p_redemption_id UUID, p_args JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ticket platform_private.ai_tickets; v_names TEXT[]; v_countries TEXT[]; v_cities TEXT[]; v_programs TEXT[];
  v_level TEXT; v_language TEXT; c_word CONSTANT TEXT := '^[[:alnum:]][[:alnum:] .,''’()&/-]{1,79}$';
BEGIN
  v_ticket := platform_private.ai_tool_ticket(p_redemption_id);
  IF p_args IS NULL OR jsonb_typeof(p_args) <> 'object'
    OR (p_args - ARRAY['names', 'countries', 'cities', 'programs', 'level', 'language']) <> '{}'::JSONB THEN
    RAISE EXCEPTION 'ai_tool_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_names := platform_private.ai_tool_texts(p_args -> 'names', 4, c_word);
  v_countries := platform_private.ai_tool_texts(p_args -> 'countries', 10, '^[a-z]{2}$');
  v_cities := platform_private.ai_tool_texts(p_args -> 'cities', 6, c_word);
  v_programs := platform_private.ai_tool_texts(p_args -> 'programs', 6, c_word);
  v_level := p_args ->> 'level';
  v_language := p_args ->> 'language';
  IF (v_level IS NOT NULL AND v_level NOT IN ('language', 'foundation', 'diploma', 'bachelor', 'master', 'doctorate'))
    OR (v_language IS NOT NULL AND v_language NOT IN ('chinese', 'english'))
    OR cardinality(v_names) + cardinality(v_countries) + cardinality(v_cities) = 0 THEN
    RAISE EXCEPTION 'ai_tool_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF platform_private.ai_agent_brain_section_hidden(v_ticket.organization_id, 'assistant', 'catalog') THEN
    RETURN jsonb_build_object('total', 0, 'universities', '[]'::JSONB);
  END IF;
  RETURN (
    WITH institutions AS (
      SELECT ci.id, ci.institution_name, ci.country_code, ci.city, u.content
      FROM platform.catalog_institutions ci
      CROSS JOIN LATERAL (SELECT p.content FROM platform_private.university_catalog_publications p
        WHERE p.organization_id = ci.organization_id AND p.institution_id = ci.id AND p.status = 'published'
        ORDER BY p.version DESC LIMIT 1) u
      WHERE ci.organization_id = v_ticket.organization_id
        AND (cardinality(v_countries) = 0 OR lower(ci.country_code) = ANY (v_countries))
        AND (cardinality(v_cities) = 0 OR EXISTS (SELECT 1 FROM unnest(v_cities) x WHERE strpos(lower(COALESCE(ci.city, '')), lower(x)) > 0))
        AND (cardinality(v_names) = 0 OR EXISTS (SELECT 1 FROM unnest(v_names) x WHERE strpos(lower(ci.institution_name), lower(x)) > 0))
    ), matched AS (
      SELECT i.*, pr.programs, pr.ids, pr.total AS program_total, pr.language_known
      FROM institutions i
      CROSS JOIN LATERAL (
        -- У половины программ язык в каталоге не указан: они остаются, но после тех, где он подходит точно.
        SELECT count(*) AS total, array_agg(x.value ->> 'id') AS ids, COALESCE(bool_or(lang.hit), FALSE) AS language_known,
          COALESCE((array_agg(jsonb_strip_nulls(jsonb_build_object('title', x.value ->> 'title', 'level', x.value ->> 'level',
            'language', x.value ->> 'language')) ORDER BY lang.hit DESC, x.ord))[1:5], '{}') AS programs
        FROM jsonb_array_elements(COALESCE(i.content -> 'programs', '[]'::JSONB)) WITH ORDINALITY AS x(value, ord)
        CROSS JOIN LATERAL (SELECT v_language IS NOT NULL AND strpos(lower(COALESCE(x.value ->> 'language', '')),
          CASE v_language WHEN 'chinese' THEN 'китайск' ELSE 'английск' END) > 0 AS hit) lang
        WHERE (v_level IS NULL OR x.value ->> 'level' = v_level)
          AND (v_language IS NULL OR lang.hit OR COALESCE(x.value ->> 'language', '') = '')
          AND (cardinality(v_programs) = 0 OR EXISTS (SELECT 1 FROM unnest(v_programs) w
            WHERE strpos(lower(x.value ->> 'title'), lower(w)) > 0 OR strpos(lower(COALESCE(x.value ->> 'summary', '')), lower(w)) > 0))
      ) pr
      WHERE pr.total > 0 OR (v_level IS NULL AND v_language IS NULL AND cardinality(v_programs) = 0)
    ), priced AS (
      SELECT m.*, cost.items, cost.cheapest, cost.unit
      FROM matched m
      CROSS JOIN LATERAL (
        SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind', k.cost_kind, 'level', k.study_level, 'program', k.program,
            'amount', platform_private.ai_agent_money(k.amount_min_minor),
            'amountMax', CASE WHEN k.amount_max_minor > k.amount_min_minor THEN platform_private.ai_agent_money(k.amount_max_minor) END,
            'currency', k.currency, 'period', k.period, 'note', NULLIF(k.note_ru, ''), 'checkedOn', k.verified_on))
            ORDER BY (k.cost_kind <> 'tuition'), k.cost_kind, k.pick), '[]'::JSONB) AS items,
          min(k.yearly) FILTER (WHERE k.cost_kind = 'tuition' AND k.pick = 1) AS cheapest,
          min(k.unit) FILTER (WHERE k.cost_kind = 'tuition' AND k.pick = 1) AS unit
        FROM (
          SELECT r.*, row_number() OVER (PARTITION BY r.cost_kind ORDER BY r.short_period, r.place, r.unit) AS pick
          FROM (
          SELECT c.*, u.unit, u.yearly, u.short_period,
            (SELECT p.value ->> 'title' FROM jsonb_array_elements(COALESCE(m.content -> 'programs', '[]'::JSONB)) p
              WHERE p.value ->> 'id' = c.program_id::TEXT LIMIT 1) AS program,
            row_number() OVER (PARTITION BY c.cost_kind, u.short_period, u.unit ORDER BY u.yearly, c.verified_on DESC) AS place
          FROM platform.catalog_costs c
          CROSS JOIN LATERAL (SELECT platform_private.ai_cost_yearly(c.amount_min_minor, c.period) AS yearly, c.period IN ('day', 'week') AS short_period,
            c.currency || CASE c.period WHEN 'program' THEN ' program' ELSE '' END AS unit) u
          WHERE c.organization_id = v_ticket.organization_id AND c.institution_id = m.id AND c.status = 'published'
            AND c.cost_kind IN ('tuition', 'accommodation', 'application_fee', 'insurance')
            AND (v_level IS NULL OR c.study_level IS NULL OR c.study_level::TEXT = v_level)
            AND (c.program_id IS NULL OR c.program_id::TEXT = ANY (COALESCE(m.ids, '{}')))
          ) r
        ) k WHERE k.pick <= CASE k.cost_kind WHEN 'tuition' THEN 3 ELSE 1 END
      ) cost
    )
    SELECT jsonb_build_object('total', (SELECT count(*) FROM priced), 'universities', COALESCE(jsonb_agg(
      jsonb_strip_nulls(jsonb_build_object('id', x.id, 'name', x.institution_name, 'country', x.country_code, 'city', x.city,
        'programs', to_jsonb(x.programs), 'programCount', x.program_total, 'costs', x.items))
      ORDER BY x.place), '[]'::JSONB))
    FROM (SELECT o.*, row_number() OVER (ORDER BY o.language_known DESC, o.cheapest IS NULL, o.turn, o.country_code, o.unit, o.institution_name, o.id) AS place
      FROM (SELECT p.*, row_number() OVER (PARTITION BY p.language_known, p.country_code, p.unit ORDER BY p.cheapest, p.institution_name, p.id) AS turn
        FROM priced p) o ORDER BY place LIMIT 6) x);
END
$$;

-- `packages_v1`: готовые пакеты быстрых ответов с файлами, которые видит этот сотрудник. Только названия и начало текста:
-- файлы и ссылки отдаёт прежняя `quick_reply_packages_v1`, отправляет сам сотрудник.
CREATE FUNCTION platform_ai_agent.packages_v1(p_redemption_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ticket platform_private.ai_tickets;
BEGIN
  v_ticket := platform_private.ai_redemption(p_redemption_id, 'answer');
  RETURN jsonb_build_object('packages', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'body', left(p.body, 300), 'files', p.files) ORDER BY p.title, p.id)
    FROM (SELECT i.id, i.title, i.body, f.files
      FROM platform_private.quick_reply_items(v_ticket.organization_id,
        platform_private.quick_replies_owner(v_ticket.organization_id, v_ticket.membership_id)) i
      CROSS JOIN LATERAL (SELECT count(*) AS files FROM platform_private.quick_reply_package_files(v_ticket.organization_id, i.id)) f
      WHERE f.files > 0 ORDER BY i.title, i.id LIMIT 40) p), '[]'::JSONB));
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Права.
-- ---------------------------------------------------------------------------
DO $assistant_tools_acl$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['platform_private.ai_lead_profile(uuid,uuid)', 'platform_private.ai_tool_ticket(uuid)',
    'platform_private.ai_tool_texts(jsonb,integer,text)', 'platform_private.company_facts_bump_knowledge()', 'platform_private.ai_cost_yearly(bigint,text)',
    'platform_ai_agent.facts_v1(uuid,jsonb)', 'platform_ai_agent.catalog_v1(uuid,jsonb)', 'platform_ai_agent.packages_v1(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent', f);
    IF f LIKE 'platform_ai_agent.%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO evo_ai_agent', f);
    END IF;
  END LOOP;
END
$assistant_tools_acl$;

COMMIT;
