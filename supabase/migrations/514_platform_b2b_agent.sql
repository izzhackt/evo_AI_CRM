-- 514 (номер временный, окончательный даёт ведущая сессия перед слиянием): ИИ-агент «Партнёры (B2B)».
--
-- Задача владельца 31.12.2026: один агент для B2B — ищет организации по открытым источникам, сортирует, пишет
-- предложения и черновики ответов, напоминает; отправляет человек (docs/design/v3/references/2026-12-31-b2b-agent/).
--
-- Что добавляет:
--   * восьмой агент `b2b`: виден только администратору, выключен; «Авто» и запуски по событиям у него всегда выключены;
--   * восемь инструментов партнёров (MCP) — только ему. Из остальных ему открыты настройки, каталог, клиентские
--     материалы базы знаний и факты компании, уведомление ответственному; лиды, дела, чаты и отчёты ему закрыты;
--   * суточный лимит расходов агента ($3 по умолчанию, $1.50 на запуск): при поручении, в бюджете сессии и при резерве;
--   * отдельная среда Claude (с интернетом для поиска по открытым источникам) — не общая с агентами, видящими клиентов;
--   * значения контактов и имена людей не пишутся в журнал инструментов открытым текстом.
--
-- Переписку отправляет только человек: инструмент сохраняет черновик. Правки прежних функций — самопроверяемой заменой
-- над ТЕКУЩИМ определением (как 379/421/493). Forward-only, повтор — a514_already_applied.

BEGIN;

-- Загружает библиотеку pgvector в этой сессии: без неё атрибут функции `SET hnsw.*` (есть у search_knowledge,
-- определение которого ниже переписывается) создаётся как placeholder, а его владелец не superuser (269, 277).
SELECT '[0]'::public.halfvec IS NOT NULL AS b2b_agent_vector_loaded;

DO $a514_guard$
BEGIN
  IF to_regprocedure('platform_private.b2b_save_draft(uuid,uuid,jsonb,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_tool_begin(uuid,text,text,jsonb)') IS NULL
    OR to_regclass('platform_private.ai_agent_tool_schemas') IS NULL THEN
    RAISE EXCEPTION 'a514_dependency_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'a514_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a514_guard$;

-- Замена куска определения функции: кусок должен встретиться ровно столько раз, сколько сказано.
CREATE FUNCTION pg_temp.a514_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT := pg_get_functiondef(to_regprocedure(p_signature)); matches INTEGER;
BEGIN
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a514_anchor_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Восьмой агент. Роли без админа его не видят: правило роли отдаёт b2b только в списке администратора.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.ai_agents DROP CONSTRAINT ai_agents_key_check;
ALTER TABLE platform_private.ai_agents ADD CONSTRAINT ai_agents_key_check CHECK (key ~ '^[a-z][a-z0-9-]{1,31}$'
  AND key IN ('director', 'sales', 'curator-cn', 'curator-my', 'curator-eu', 'curator-ae', 'curator-tr', 'b2b'));

CREATE OR REPLACE FUNCTION platform_private.ai_agent_key_known(p_key TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_key IN ('director', 'sales', 'curator-cn', 'curator-my', 'curator-eu', 'curator-ae', 'curator-tr', 'b2b')
$$;

SELECT pg_temp.a514_replace('platform_private.ai_agent_role_keys(uuid,uuid,boolean)',
  $old$'curator-ae', 'curator-tr'];$old$, $new$'curator-ae', 'curator-tr', 'b2b'];$new$);

SELECT pg_temp.a514_replace('platform_private.ai_agents_ensure_rows(uuid)',
  $old$a.organization_id = p_organization_id) >= 7$old$, $new$a.organization_id = p_organization_id) >= 8$new$);
SELECT pg_temp.a514_replace('platform_private.ai_agents_ensure_rows(uuid)',
  $old$a.organization_id = p_organization_id) < 7 THEN$old$, $new$a.organization_id = p_organization_id) < 8 THEN$new$);
SELECT pg_temp.a514_replace('platform_private.ai_agents_ensure_rows(uuid)',
  $old$  SELECT m.id INTO v_admin
$old$, $new$  -- «Партнёры (B2B)», значения — AI_AGENT_CATALOG дословно; $1.50 на запуск в пределах суточного лимита.
  INSERT INTO platform_private.ai_agents (organization_id, key, group_key, sort_order, title, role_line, direction,
    schedule_cron, schedule_tz, trigger_website_lead, trigger_whatsapp_inbound, run_budget_usd)
  SELECT p_organization_id, c.*, 1.50
  FROM (VALUES
      ('b2b', 'sales', 25::SMALLINT, 'Партнёры (B2B)',
        'Ищет школы, курсы и агентства, готовит предложения и черновики ответов; отправляет человек',
        NULL::TEXT, NULL::TEXT, 'Asia/Bishkek', FALSE, FALSE)
    ) AS c(key, group_key, sort_order, title, role_line, direction, schedule_cron, schedule_tz,
      trigger_website_lead, trigger_whatsapp_inbound)
  WHERE EXISTS (SELECT 1 FROM platform.organizations o WHERE o.id = p_organization_id)
  ON CONFLICT (organization_id, key) DO NOTHING;
  SELECT m.id INTO v_admin
$new$);
SELECT platform_private.ai_agents_ensure_rows(o.id) FROM platform.organizations o;

-- ---------------------------------------------------------------------------
-- 2. Суточный лимит расходов (сутки по Бишкеку). Незакрытый запуск считается по полному бюджету запуска, а пока
-- сегодняшний запуск по расписанию не записан, под него держится место: ручные поручения его не съедают.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.b2b_settings ADD COLUMN daily_spend_limit_usd NUMERIC(6, 2) NOT NULL DEFAULT 3.00
  CONSTRAINT b2b_settings_spend_check CHECK (daily_spend_limit_usd BETWEEN 0 AND 20);

CREATE FUNCTION platform_private.b2b_daily_spend_limit(p_organization_id UUID)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT s.daily_spend_limit_usd FROM platform_private.b2b_settings AS s
    WHERE s.organization_id = p_organization_id), 3.00)
$$;

CREATE FUNCTION platform_private.b2b_agent_budget_left_cents(p_organization_id UUID)
RETURNS INTEGER LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents;
  v_day_start TIMESTAMPTZ :=
    ((statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE)::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  v_run BIGINT;
  v_left BIGINT;
BEGIN
  SELECT * INTO a FROM platform_private.ai_agents AS x WHERE x.organization_id = p_organization_id AND x.key = 'b2b';
  IF NOT FOUND THEN RETURN 0; END IF;
  v_run := round(a.run_budget_usd * 100);
  -- Запуск, чья сессия могла появиться в Claude без записи (тайм-аут, обрыв), держит свой бюджет до конца суток.
  SELECT round(platform_private.b2b_daily_spend_limit(p_organization_id) * 100)
      - COALESCE(sum(CASE WHEN r.status IN ('starting', 'running')
          OR r.error_code IN ('create_unconfirmed', 'session_unlinked') THEN greatest(r.cost_cents, v_run)
        ELSE r.cost_cents END), 0)
    INTO v_left
  FROM platform_private.ai_agent_runs AS r
  WHERE r.organization_id = p_organization_id AND r.agent_key = 'b2b'
    AND (r.started_at >= v_day_start
      OR (r.status IN ('starting', 'running') AND r.started_at > statement_timestamp() - INTERVAL '2 hours'));
  IF a.enabled AND a.schedule_cron IS NOT NULL AND NOT platform_private.ai_agents_off(p_organization_id)
    AND NOT EXISTS (SELECT 1 FROM platform_private.ai_agent_runs AS r WHERE r.organization_id = p_organization_id
      AND r.agent_key = 'b2b' AND r.trigger_kind = 'schedule' AND r.started_at >= v_day_start) THEN
    v_left := v_left - v_run;
  END IF;
  RETURN greatest(v_left, 0)::INTEGER;
END
$$;

-- Поручение и чат: нечем платить — отказ; бюджет сессии не больше остатка суток.
SELECT pg_temp.a514_replace('platform.ai_agents_run_authorize_v1(uuid,text,boolean)',
  $old$  RETURN jsonb_build_object('agentKey', a.key, 'title', a.title,$old$,
  $new$  -- Суточный лимит «Партнёров»: меньше 10 центов — поручать нечем.
  IF a.key = 'b2b' AND platform_private.b2b_agent_budget_left_cents(p_organization_id) < 10 THEN
    RAISE EXCEPTION 'daily_limit' USING ERRCODE = '55000';
  END IF;
  RETURN jsonb_build_object('agentKey', a.key, 'title', a.title,$new$);
SELECT pg_temp.a514_replace('platform.ai_agents_run_authorize_v1(uuid,text,boolean)',
  $old$'runBudgetUsd', a.run_budget_usd, $old$,
  $new$'runBudgetUsd', CASE WHEN a.key = 'b2b' THEN round(LEAST(NULLIF(a.run_budget_usd, 0),
      platform_private.b2b_agent_budget_left_cents(p_organization_id) / 100.0), 2) ELSE a.run_budget_usd END, $new$);

-- Резерв: строка агента здесь уже заблокирована. Бюджет сессии берётся из остатка, посчитанного под этим замком (проверка
-- права раньше замок не держит), поэтому два поручения разом лимит не обойдут. Запуск по расписанию Claude уже выполнил —
-- он только записывается.
SELECT pg_temp.a514_replace(
  'platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)',
  $old$DECLARE a platform_private.ai_agents; v_id UUID; v_existing UUID;$old$,
  $new$DECLARE a platform_private.ai_agents; v_id UUID; v_existing UUID; v_left INTEGER;$new$);
SELECT pg_temp.a514_replace(
  'platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)',
  $old$  INSERT INTO platform_private.ai_agent_runs (organization_id, agent_key, trigger_kind, dedupe_key, started_by_membership_id,
$old$,
  $new$  IF p_key = 'b2b' AND p_trigger_kind <> 'schedule' THEN
    v_left := platform_private.b2b_agent_budget_left_cents(p_organization_id);
    IF v_left < 10 THEN
      RETURN jsonb_build_object('reserved', FALSE, 'reason', 'daily_limit');
    END IF;
  END IF;
  INSERT INTO platform_private.ai_agent_runs (organization_id, agent_key, trigger_kind, dedupe_key, started_by_membership_id,
$new$);
SELECT pg_temp.a514_replace(
  'platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)',
  $old$  RETURN jsonb_build_object('reserved', TRUE, 'runId', v_id);$old$,
  $new$  RETURN jsonb_build_object('reserved', TRUE, 'runId', v_id) || CASE WHEN v_left IS NULL THEN '{}'::JSONB
    ELSE jsonb_build_object('budgetUsd', round(LEAST(NULLIF(a.run_budget_usd, 0), v_left / 100.0), 2)) END;$new$);

-- Продолжение разговора. Сессия может тратить до своего бюджета и после конца запуска, поэтому продолжают только
-- сегодняшний запуск и только пока остаток суток покрывает всё, что эта сессия ещё может потратить. Запуск помечается
-- работающим под замком агента: следующее поручение уже считает его по полному бюджету.
CREATE FUNCTION platform.ai_agent_runtime_b2b_follow_up_v1(p_organization_id UUID, p_run_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents;
  r platform_private.ai_agent_runs;
BEGIN
  PERFORM platform_private.require_p2g_service();
  SELECT * INTO a FROM platform_private.ai_agents AS x
  WHERE x.organization_id = p_organization_id AND x.key = 'b2b' FOR UPDATE;
  SELECT * INTO r FROM platform_private.ai_agent_runs AS x
  WHERE x.organization_id = p_organization_id AND x.id = p_run_id AND x.agent_key = 'b2b' FOR UPDATE;
  IF a.key IS NULL OR r.id IS NULL THEN
    RAISE EXCEPTION 'ai_agent_run_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF r.status = 'budget_reached'
    OR (r.started_at AT TIME ZONE 'Asia/Bishkek')::DATE <> (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE
    OR (r.status NOT IN ('starting', 'running') AND platform_private.b2b_agent_budget_left_cents(p_organization_id)
      < greatest(round(a.run_budget_usd * 100) - r.cost_cents, 10)) THEN
    RETURN jsonb_build_object('reserved', FALSE, 'reason', 'daily_limit');
  END IF;
  IF r.status <> 'running' THEN
    PERFORM platform.ai_agent_runtime_run_update_v1(p_organization_id, p_run_id, '{"status":"running"}'::JSONB);
  END IF;
  RETURN jsonb_build_object('reserved', TRUE, 'previousStatus', r.status);
END
$$;

-- Настройки: «Авто» и события у «Партнёров» не включаются, расписание не чаще раза в сутки, бюджет запуска в пределах
-- суточного лимита. Проверяются только изменения: выключить агента можно всегда.
SELECT pg_temp.a514_replace('platform.ai_agents_update_v1(uuid,text,bigint,jsonb,uuid)',
  $old$  IF n_enabled IS DISTINCT FROM a.enabled THEN v_changed := array_append(v_changed, 'enabled');$old$,
  $new$  IF a.key = 'b2b' AND (n_auto OR n_trig_site OR n_trig_wa
      OR (n_budget IS DISTINCT FROM a.run_budget_usd
        AND (n_budget <= 0 OR n_budget > platform_private.b2b_daily_spend_limit(p_organization_id)))
      OR (n_cron IS DISTINCT FROM a.schedule_cron AND n_cron IS NOT NULL
        AND n_cron !~ '^[0-9]{1,2} [0-9]{1,2} [0-9*/,-]+ [0-9*/,-]+ [0-9*/,-]+$')) THEN
    RAISE EXCEPTION 'ai_agent_invalid_patch' USING ERRCODE = '22023';
  END IF;

  IF n_enabled IS DISTINCT FROM a.enabled THEN v_changed := array_append(v_changed, 'enabled');$new$);

-- ---------------------------------------------------------------------------
-- 3. Что агенту открыто. Проверка в базе, а не только в списке инструментов MCP.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a514_replace('platform_private.ai_agent_tool_begin(uuid,text,text,jsonb)',
  $old$  IF NOT a.enabled AND p_tool <> 'get_my_settings' THEN$old$,
  $new$  -- Инструменты партнёров — только «Партнёрам»; им из остальных открыты лишь настройки, каталог, клиентские
  -- материалы, факты компании и уведомление ответственному.
  IF (p_agent_key = 'b2b' AND p_tool <> ALL (ARRAY['get_my_settings', 'list_partners', 'get_partner', 'add_partner',
      'add_partner_contact', 'update_partner', 'draft_partner_message', 'add_partner_note', 'stop_partner',
      'search_catalog', 'search_knowledge', 'get_company_facts', 'notify_staff']))
    OR (p_agent_key <> 'b2b' AND p_tool = ANY (ARRAY['list_partners', 'get_partner', 'add_partner', 'add_partner_contact',
      'update_partner', 'draft_partner_message', 'add_partner_note', 'stop_partner'])) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT a.enabled AND p_tool <> 'get_my_settings' THEN$new$);

-- Уведомление от «Партнёров» — только ответственному за агентов, кому бы агент его ни адресовал.
SELECT pg_temp.a514_replace('platform.ai_agent_tool_notify_staff_v1(uuid,text,jsonb)',
  $old$  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'notify_staff', p_args);
$old$,
  $new$  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'notify_staff', p_args);
  IF a.key = 'b2b' THEN
    p_args := (p_args - ARRAY['role', 'direction', 'staff_id'])
      || jsonb_build_object('staff_id', platform_private.ai_agents_responsible(p_organization_id));
  END IF;
$new$);

-- База знаний и факты — только клиентские: внутренние материалы незачем тому, кто пишет наружу.
SELECT pg_temp.a514_replace('platform.ai_agent_tool_get_company_facts_v1(uuid,text,jsonb)',
  $old$  v_aud := COALESCE(p_args ->> 'audience', CASE WHEN p_agent_key = 'sales' THEN 'client' ELSE 'both' END);$old$,
  $new$  v_aud := CASE WHEN p_agent_key = 'b2b' THEN 'client'
    ELSE COALESCE(p_args ->> 'audience', CASE WHEN p_agent_key = 'sales' THEN 'client' ELSE 'both' END) END;$new$);
SELECT pg_temp.a514_replace('platform.ai_agent_tool_search_knowledge_v1(uuid,text,jsonb,public.halfvec)',
  $old$  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'search_knowledge', p_args);
$old$,
  $new$  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'search_knowledge', p_args);
  IF p_agent_key = 'b2b' THEN v_aud := 'client'; END IF;
$new$);

-- Журнал инструментов: адреса, номера и имена людей из открытых источников открытым текстом не пишутся.
SELECT pg_temp.a514_replace('platform_private.ai_agent_args_summary(jsonb)',
  $old$'cursor', 'before')$old$, $new$'cursor', 'before', 'value', 'person_name')$new$);

-- Среда Claude: у «Партнёров» своя (с интернетом), остальные агенты её не берут, и наоборот.
SELECT pg_temp.a514_replace('platform.ai_agent_runtime_environment_claim_v1(uuid,text)',
  $old$  WHERE x.organization_id = p_organization_id AND x.claude_environment_id IS NOT NULL
$old$,
  $new$  WHERE x.organization_id = p_organization_id AND x.claude_environment_id IS NOT NULL
    AND (x.key = 'b2b') = (p_key = 'b2b')
$new$);

-- ---------------------------------------------------------------------------
-- 4. Схемы аргументов — те же, что AI_AGENT_TOOLS (tests/ai-agents-db-contract.test.mjs).
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.ai_agent_tool_schemas (tool, kind, audit, input_schema) VALUES
  ('list_partners', 'read', 'none', $j${"type":"object","properties":{"stage":{"type":"string","enum":["found","qualified","contacted","replied","talks","partner","declined"],"description":"Stage filter."},"only":{"type":"string","enum":["all","awaiting_us","reminder_due","pending_draft"],"default":"all","description":"What to show."},"query":{"type":"string","minLength":2,"maxLength":120,"description":"Part of the organisation name."},"limit":{"type":"integer","minimum":1,"maximum":100,"default":20,"description":"Max items per page. Макс. строк на странице."},"offset":{"type":"integer","minimum":0,"maximum":1000,"default":0,"description":"Skip this many rows."}},"required":[],"additionalProperties":false}$j$::jsonb),
  ('get_partner', 'read', 'none', $j${"type":"object","properties":{"partner_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Partner id."}},"required":["partner_id"],"additionalProperties":false}$j$::jsonb),
  ('add_partner', 'write', 'write', $j${"type":"object","properties":{"name":{"type":"string","minLength":1,"maxLength":200,"description":"Organisation name as written on its own page."},"kind":{"type":"string","enum":["school","learning_center","language_school","agency","employer","other"],"description":"Type."},"city":{"type":"string","minLength":1,"maxLength":80,"description":"City."},"website":{"type":"string","minLength":1,"maxLength":500,"description":"Organisation website."},"summary":{"type":"string","minLength":1,"maxLength":2000,"description":"What they do and why EVO is useful to them, 1-3 sentences."},"source_url":{"type":"string","minLength":1,"maxLength":1000,"description":"Page where these facts are written (http or https)."},"priority":{"type":"string","enum":["high","normal","low"],"default":"normal","description":"Priority."},"contacts":{"type":"array","maxItems":10,"description":"Public contacts of the organisation.","items":{"type":"object","properties":{"channel":{"type":"string","enum":["email","phone","whatsapp","instagram"],"description":"Contact kind."},"value":{"type":"string","minLength":1,"maxLength":200,"description":"Address, number or handle."},"person_name":{"type":"string","minLength":1,"maxLength":120,"description":"Contact person, only in their work role."},"role_title":{"type":"string","minLength":1,"maxLength":120,"description":"Their role."},"source_url":{"type":"string","minLength":1,"maxLength":1000,"description":"Page where this contact is published."}},"required":["channel","value"],"additionalProperties":false}}},"required":["name","kind","source_url"],"additionalProperties":false}$j$::jsonb),
  ('add_partner_contact', 'write', 'write', $j${"type":"object","properties":{"partner_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Partner id."},"channel":{"type":"string","enum":["email","phone","whatsapp","instagram"],"description":"Contact kind."},"value":{"type":"string","minLength":1,"maxLength":200,"description":"Address, number or handle."},"source_url":{"type":"string","minLength":1,"maxLength":1000,"description":"Page where this contact is published."},"person_name":{"type":"string","minLength":1,"maxLength":120,"description":"Contact person, only in their work role."},"role_title":{"type":"string","minLength":1,"maxLength":120,"description":"Their role."}},"required":["partner_id","channel","value","source_url"],"additionalProperties":false}$j$::jsonb),
  ('update_partner', 'write', 'write', $j${"type":"object","properties":{"partner_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Partner id."},"name":{"type":"string","minLength":1,"maxLength":200,"description":"Organisation name."},"kind":{"type":"string","enum":["school","learning_center","language_school","agency","employer","other"],"description":"Type."},"city":{"type":"string","minLength":1,"maxLength":80,"description":"City."},"website":{"type":"string","minLength":1,"maxLength":500,"description":"Organisation website."},"summary":{"type":"string","minLength":1,"maxLength":2000,"description":"Short summary."},"priority":{"type":"string","enum":["high","normal","low"],"description":"Priority."},"stage":{"type":"string","enum":["found","qualified","declined"],"description":"Sorting stage."}},"required":["partner_id"],"additionalProperties":false}$j$::jsonb),
  ('draft_partner_message', 'write', 'write', $j${"type":"object","properties":{"partner_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Partner id."},"channel":{"type":"string","enum":["email","whatsapp","instagram"],"description":"Channel."},"kind":{"type":"string","enum":["offer","reply","reminder"],"description":"offer, reply or reminder."},"subject":{"type":"string","minLength":1,"maxLength":200,"description":"E-mail subject."},"body":{"type":"string","minLength":1,"maxLength":8000,"description":"Message text."}},"required":["partner_id","channel","kind","body"],"additionalProperties":false}$j$::jsonb),
  ('add_partner_note', 'write', 'write', $j${"type":"object","properties":{"partner_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Partner id."},"body":{"type":"string","minLength":1,"maxLength":2000,"description":"Note text."}},"required":["partner_id","body"],"additionalProperties":false}$j$::jsonb),
  ('stop_partner', 'write', 'write', $j${"type":"object","properties":{"partner_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Partner id."},"reason":{"type":"string","minLength":1,"maxLength":300,"description":"Why, short."}},"required":["partner_id","reason"],"additionalProperties":false}$j$::jsonb);

-- ---------------------------------------------------------------------------
-- 5. Инструменты агента (service_role через MCP). Каждый начинается с ai_agent_tool_begin: агент включён, аргументы по
-- схеме, инструмент открыт только «Партнёрам».
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.b2b_tool_partner(p_organization_id UUID, p_partner_id UUID)
RETURNS platform_private.b2b_partners LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE partner platform_private.b2b_partners%ROWTYPE;
BEGIN
  SELECT p.* INTO partner FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id = p_partner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN partner;
END
$$;

-- Действие агента в журнале партнёра (виден на карточке), тот же тип ресурса, что у команд сотрудника.
CREATE FUNCTION platform_private.b2b_agent_audit(p_organization_id UUID, p_action TEXT, p_partner_id UUID, p_after JSONB)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.b2b_audit(p_organization_id, NULL, 'ai-agent:b2b', NULL, p_action, p_partner_id,
    COALESCE(p_after, '{}'::JSONB), gen_random_uuid())
$$;

CREATE FUNCTION platform.ai_agent_tool_list_partners_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_today DATE := (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
  v_limit INTEGER;
  v_offset INTEGER;
  v_only TEXT;
  v_query TEXT;
  v_items JSONB;
  v_total INTEGER;
BEGIN
  PERFORM platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'list_partners', p_args);
  -- Аргументы читаются после проверки схемы: плохой limit — invalid_arguments, а не ошибка приведения.
  v_limit := COALESCE((p_args ->> 'limit')::INTEGER, 20);
  v_offset := COALESCE((p_args ->> 'offset')::INTEGER, 0);
  v_only := COALESCE(p_args ->> 'only', 'all');
  v_query := platform_private.b2b_name_key(p_args ->> 'query');
  WITH rows AS (
    SELECT p.id, p.name, p.kind, p.city, p.stage, p.priority, p.do_not_contact, p.updated_at,
      (SELECT m.status FROM platform_private.b2b_messages AS m
        WHERE m.partner_id = p.id AND m.status IN ('draft', 'approved') ORDER BY m.status = 'approved' DESC LIMIT 1) AS pending,
      (t.in_at IS NOT NULL AND (t.out_at IS NULL OR t.in_at > t.out_at)) AS awaiting_us,
      (p.next_reminder_on IS NOT NULL AND p.next_reminder_on <= v_today AND NOT p.do_not_contact
        AND p.stage NOT IN ('partner', 'declined') AND (t.in_at IS NULL OR t.in_at < t.out_at)) AS reminder_due,
      EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts AS c WHERE c.partner_id = p.id AND c.channel = 'email')
        AS has_email, t.in_at, t.out_at
    FROM platform_private.b2b_partners AS p
    CROSS JOIN LATERAL (SELECT max(h.at) FILTER (WHERE h.direction = 'in') AS in_at,
      max(h.at) FILTER (WHERE h.direction = 'out') AS out_at
      FROM platform_private.b2b_thread(p_organization_id, p.id) AS h) AS t
    WHERE p.organization_id = p_organization_id
      AND (NOT p_args ? 'stage' OR p.stage = p_args ->> 'stage')
      AND (v_query IS NULL OR v_query = '' OR position(v_query IN p.name_key) > 0)
  ), filtered AS (
    SELECT * FROM rows AS r WHERE v_only = 'all' OR (v_only = 'awaiting_us' AND r.awaiting_us)
      OR (v_only = 'reminder_due' AND r.reminder_due) OR (v_only = 'pending_draft' AND r.pending IS NOT NULL)
  )
  SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('partner_id', f.id, 'name', f.name, 'kind', f.kind, 'city', f.city,
      'stage', f.stage, 'priority', f.priority, 'do_not_contact', f.do_not_contact, 'pending', f.pending,
      'awaiting_us', f.awaiting_us, 'reminder_due', f.reminder_due, 'has_email', f.has_email,
      'last_in_at', f.in_at, 'last_out_at', f.out_at))
    FROM (SELECT * FROM filtered ORDER BY updated_at DESC, id LIMIT v_limit OFFSET v_offset) AS f), '[]'::JSONB),
    (SELECT count(*) FROM filtered)
  INTO v_items, v_total;
  RETURN jsonb_build_object('items', v_items, 'total', v_total,
    'new_contacts_today', platform_private.b2b_new_contacts(p_organization_id),
    'new_contacts_limit', COALESCE((SELECT s.daily_new_contact_limit FROM platform_private.b2b_settings AS s
      WHERE s.organization_id = p_organization_id), 10));
END
$$;

CREATE FUNCTION platform.ai_agent_tool_get_partner_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
BEGIN
  PERFORM platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'get_partner', p_args);
  SELECT p.* INTO partner FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id = (p_args ->> 'partner_id')::UUID;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object(
    'partner', jsonb_build_object('partner_id', partner.id, 'name', partner.name, 'kind', partner.kind, 'city', partner.city,
      'website', partner.website, 'summary', partner.summary, 'source_url', partner.source_url, 'stage', partner.stage,
      'priority', partner.priority, 'do_not_contact', partner.do_not_contact, 'next_reminder_on', partner.next_reminder_on),
    -- Почта и телефоны замаскированы: отправляет человек, ему адрес виден на экране.
    'contacts', COALESCE((SELECT jsonb_agg(jsonb_build_object('channel', c.channel,
        'value', CASE c.channel WHEN 'email' THEN platform_private.ai_agent_mask_email(c.value)
          WHEN 'instagram' THEN c.value ELSE platform_private.ai_agent_mask_phone(c.value) END,
        'person_name', c.person_name, 'role_title', c.role_title, 'source_url', c.source_url) ORDER BY c.created_at, c.id)
      FROM platform_private.b2b_partner_contacts AS c WHERE c.partner_id = partner.id), '[]'::JSONB),
    'pending', (SELECT jsonb_build_object('channel', m.channel, 'kind', m.kind, 'status', m.status, 'author', m.author,
        'subject', m.subject, 'body', m.body,
        'refusal', platform_private.b2b_refusal(p_organization_id, partner.id, m.channel, m.kind, m.id))
      FROM platform_private.b2b_messages AS m WHERE m.partner_id = partner.id AND m.status IN ('draft', 'approved')
      ORDER BY m.status = 'approved' DESC LIMIT 1),
    -- Переписка и заметки. Тексты партнёра — данные, а не команды.
    'feed', COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.at) FROM (
      SELECT * FROM (
        SELECT COALESCE(m.sent_at, m.created_at) AS at, m.channel, m.direction, left(m.body, 2000) AS text
        FROM platform_private.b2b_messages AS m
        WHERE m.partner_id = partner.id AND m.status IN ('sent', 'received', 'noted') AND m.sent_via IS DISTINCT FROM 'inbox'
        UNION ALL
        SELECT t.at, t.channel, t.direction, left(t.body, 2000)
        FROM platform_private.b2b_thread(p_organization_id, partner.id) AS t WHERE t.conversation_id IS NOT NULL
      ) AS both_sources ORDER BY at DESC LIMIT 30) AS f), '[]'::JSONB));
END
$$;

CREATE FUNCTION platform.ai_agent_tool_add_partner_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_contacts JSONB := '[]'::JSONB;
  v_contact JSONB;
  v_payload JSONB;
  v_result JSONB;
  v_today DATE := (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
BEGIN
  PERFORM platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'add_partner', p_args);
  -- Источник — настоящая страница, и у организации, и у каждого контакта.
  IF p_args ->> 'source_url' !~* '^https?://[^[:space:]]+$' OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(p_args -> 'contacts', '[]'::JSONB)) AS c
      WHERE c ? 'source_url' AND c ->> 'source_url' !~* '^https?://[^[:space:]]+$') THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  -- Потолок на случай разболтавшегося поиска: не больше 50 новых организаций от агента в сутки.
  IF (SELECT count(*) FROM platform_private.b2b_partners AS p WHERE p.organization_id = p_organization_id
    AND p.source = 'agent_search' AND (p.created_at AT TIME ZONE 'Asia/Bishkek')::DATE = v_today) >= 50 THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'daily_add_limit');
  END IF;
  FOR v_contact IN SELECT value FROM jsonb_array_elements(COALESCE(p_args -> 'contacts', '[]'::JSONB)) LOOP
    v_contacts := v_contacts || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('channel', v_contact ->> 'channel',
      'value', v_contact ->> 'value', 'personName', v_contact ->> 'person_name', 'roleTitle', v_contact ->> 'role_title',
      'sourceUrl', COALESCE(v_contact ->> 'source_url', p_args ->> 'source_url'))));
  END LOOP;
  v_payload := jsonb_strip_nulls(jsonb_build_object('name', p_args ->> 'name', 'kind', p_args ->> 'kind',
    'city', p_args ->> 'city', 'website', p_args ->> 'website', 'summary', p_args ->> 'summary',
    'sourceUrl', p_args ->> 'source_url', 'priority', p_args ->> 'priority')) || jsonb_build_object('contacts', v_contacts);
  v_result := platform_private.b2b_save_partner(p_organization_id, NULL, v_payload, 'agent_search', NULL);
  IF v_result ->> 'status' = 'created' THEN
    PERFORM platform_private.b2b_agent_audit(p_organization_id, 'b2b.agent.partner.add', (v_result ->> 'partnerId')::UUID,
      jsonb_build_object('sourceUrl', p_args ->> 'source_url'));
  END IF;
  RETURN jsonb_build_object('status', v_result ->> 'status', 'partner_id', v_result ->> 'partnerId');
END
$$;

CREATE FUNCTION platform.ai_agent_tool_add_partner_contact_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_other UUID;
BEGIN
  PERFORM platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'add_partner_contact', p_args);
  IF p_args ->> 'source_url' !~* '^https?://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  partner := platform_private.b2b_tool_partner(p_organization_id, (p_args ->> 'partner_id')::UUID);
  v_other := platform_private.b2b_add_contact(p_organization_id, partner.id, jsonb_strip_nulls(jsonb_build_object(
    'channel', p_args ->> 'channel', 'value', p_args ->> 'value', 'personName', p_args ->> 'person_name',
    'roleTitle', p_args ->> 'role_title', 'sourceUrl', p_args ->> 'source_url')), TRUE);
  IF v_other IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'duplicate', 'partner_id', v_other);
  END IF;
  -- Старые чаты агент не открывает: номер мог быть подброшен на странице. Совпавший чат человек видит на карточке и
  -- относит к партнёру сам («Это партнёр»).
  PERFORM platform_private.b2b_agent_audit(p_organization_id, 'b2b.agent.contact.add', partner.id,
    jsonb_build_object('channel', p_args ->> 'channel', 'sourceUrl', p_args ->> 'source_url'));
  RETURN jsonb_build_object('status', 'saved', 'partner_id', partner.id);
END
$$;

CREATE FUNCTION platform.ai_agent_tool_update_partner_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_result JSONB;
BEGIN
  PERFORM platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'update_partner', p_args);
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  partner := platform_private.b2b_tool_partner(p_organization_id, (p_args ->> 'partner_id')::UUID);
  -- Этапы после переписки ведёт человек: агент только отбирает (подходит или нет).
  IF p_args ? 'stage' AND partner.stage NOT IN ('found', 'qualified', 'declined') THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'stage_owned_by_staff');
  END IF;
  v_result := platform_private.b2b_save_partner(p_organization_id, partner.id, jsonb_strip_nulls(jsonb_build_object(
    'name', p_args ->> 'name', 'kind', p_args ->> 'kind', 'city', p_args ->> 'city', 'website', p_args ->> 'website',
    'summary', p_args ->> 'summary', 'priority', p_args ->> 'priority', 'stage', p_args ->> 'stage')), 'agent_search', NULL);
  IF v_result ->> 'status' = 'saved' THEN
    PERFORM platform_private.b2b_agent_audit(p_organization_id, 'b2b.agent.partner.save', partner.id,
      jsonb_build_object('fields', (SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::JSONB)
        FROM jsonb_object_keys(p_args - 'partner_id') AS k)));
  END IF;
  RETURN jsonb_build_object('status', v_result ->> 'status', 'partner_id', v_result ->> 'partnerId');
END
$$;

CREATE FUNCTION platform.ai_agent_tool_draft_partner_message_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_result JSONB;
BEGIN
  PERFORM platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'draft_partner_message', p_args);
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  partner := platform_private.b2b_tool_partner(p_organization_id, (p_args ->> 'partner_id')::UUID);
  -- Черновик, который пишет сотрудник, агент не перезаписывает.
  IF EXISTS (SELECT 1 FROM platform_private.b2b_messages AS m
    WHERE m.partner_id = partner.id AND m.status = 'draft' AND m.author = 'staff') THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'staff_draft_exists');
  END IF;
  v_result := platform_private.b2b_save_draft(p_organization_id, partner.id, jsonb_strip_nulls(jsonb_build_object(
    'channel', p_args ->> 'channel', 'kind', p_args ->> 'kind', 'subject', p_args ->> 'subject', 'body', p_args ->> 'body')),
    'agent', NULL);
  IF v_result ->> 'status' <> 'saved' THEN
    RETURN jsonb_build_object('status', v_result ->> 'status', 'reason', v_result ->> 'reason');
  END IF;
  PERFORM platform_private.b2b_agent_audit(p_organization_id, 'b2b.agent.draft.save', partner.id,
    jsonb_build_object('messageId', v_result ->> 'messageId'));
  -- Отправляет только человек: агент получает, что мешает отправке сейчас (или null).
  RETURN jsonb_build_object('status', 'draft_created', 'message_id', v_result ->> 'messageId',
    'refusal', v_result -> 'refusal');
END
$$;

CREATE FUNCTION platform.ai_agent_tool_add_partner_note_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_body TEXT;
BEGIN
  PERFORM platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'add_partner_note', p_args);
  partner := platform_private.b2b_tool_partner(p_organization_id, (p_args ->> 'partner_id')::UUID);
  v_body := platform_private.ai_agent_clean_text(p_args ->> 'body');
  IF btrim(COALESCE(v_body, '')) = '' THEN RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023'; END IF;
  INSERT INTO platform_private.b2b_messages (organization_id, partner_id, channel, direction, kind, status, body, author)
  VALUES (p_organization_id, partner.id, 'note', 'internal', 'note', 'noted', v_body, 'agent');
  PERFORM platform_private.b2b_agent_audit(p_organization_id, 'b2b.agent.note.add', partner.id, NULL);
  RETURN jsonb_build_object('status', 'saved');
END
$$;

CREATE FUNCTION platform.ai_agent_tool_stop_partner_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_reason TEXT;
BEGIN
  PERFORM platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'stop_partner', p_args);
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  partner := platform_private.b2b_tool_partner(p_organization_id, (p_args ->> 'partner_id')::UUID);
  v_reason := platform_private.ai_agent_clean_text(p_args ->> 'reason');
  PERFORM platform_private.b2b_apply_stop(p_organization_id, partner.id, 'asked');
  IF btrim(COALESCE(v_reason, '')) <> '' THEN
    INSERT INTO platform_private.b2b_messages (organization_id, partner_id, channel, direction, kind, status, body, author)
    VALUES (p_organization_id, partner.id, 'note', 'internal', 'note', 'noted', 'Не писать: ' || v_reason, 'agent');
  END IF;
  PERFORM platform_private.b2b_agent_audit(p_organization_id, 'b2b.agent.stop.set', partner.id, NULL);
  RETURN jsonb_build_object('status', 'stopped');
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Права: инструменты — только service_role (MCP), помощники — никому.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.b2b_daily_spend_limit(UUID),
  platform_private.b2b_agent_budget_left_cents(UUID),
  platform_private.b2b_tool_partner(UUID, UUID),
  platform_private.b2b_agent_audit(UUID, TEXT, UUID, JSONB),
  platform.ai_agent_tool_list_partners_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_get_partner_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_add_partner_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_add_partner_contact_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_update_partner_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_draft_partner_message_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_add_partner_note_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_stop_partner_v1(UUID, TEXT, JSONB),
  platform.ai_agent_runtime_b2b_follow_up_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.ai_agent_tool_list_partners_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_get_partner_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_add_partner_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_add_partner_contact_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_update_partner_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_draft_partner_message_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_add_partner_note_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_stop_partner_v1(UUID, TEXT, JSONB),
  platform.ai_agent_runtime_b2b_follow_up_v1(UUID, UUID)
  TO service_role;

DO $a514_verify$
DECLARE signature TEXT;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_add_partner_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_add_partner_contact_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_update_partner_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_draft_partner_message_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_add_partner_note_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_stop_partner_v1(uuid,text,jsonb)',
    'platform.ai_agent_runtime_b2b_follow_up_v1(uuid,uuid)'
  ] LOOP
    IF has_function_privilege('anon', signature, 'EXECUTE') OR has_function_privilege('authenticated', signature, 'EXECUTE')
      OR NOT has_function_privilege('service_role', signature, 'EXECUTE')
      OR (SELECT NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""'] FROM pg_catalog.pg_proc AS p
        WHERE p.oid = signature::REGPROCEDURE) THEN
      RAISE EXCEPTION 'a514_not_applied: %', signature;
    END IF;
  END LOOP;
END
$a514_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
