-- Номер временный. Авторежим кураторов ИИ-агентов (владелец 31.12: «auto mode of agent for curating a-to-z students»).
--
-- Что делает раз в день (10:00–19:00 по Бишкеку, не в воскресенье) и только по делам своего направления:
--   * документы не загружены или возвращены -> напоминание студенту в Портал (не чаще раза в 3 дня и не больше трёх раз
--     подряд; договоры и оплата не напоминаются, визовые — только на этапах визы); написать нельзя — задача куратору;
--   * документы ждут проверки, студент ждёт ответа, вуз не выбран, по заявке давно нет решения, дело молчит -> задача куратору;
--   * все документы приняты и вуз выбран -> предложение этапа «Готовы к подаче» (принимает человек).
-- Подачу в вуз, оплату, визу, отмену и всё необратимое не делает: таких действий у него нет.
-- Правила и тексты напоминаний здесь, без Claude: проход денег не тратит. Разбор присланных документов и подбор вуза —
-- отдельный запуск агента (вид 'auto', суточный лимит в приложении); он видит только дела из своего поручения, студенту
-- ничего не уходит без одобрения, и после выключения авторежима его инструменты записи закрыты.
-- Режим на агента: 'off' (по умолчанию), 'dry_run' («вхолостую»: только журнал того, что сделал бы), 'on'.

BEGIN;

DO $autopilot_anchor$
BEGIN
  IF to_regclass('platform_private.ai_agent_autopilot') IS NOT NULL THEN
    RAISE EXCEPTION 'autopilot_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.agent_suggestions') IS NULL
    OR to_regprocedure('platform.ai_agent_tool_propose_stage_v1(uuid,text,jsonb)') IS NULL
    OR to_regprocedure('platform_private.admissions_board_stages(text)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_portal_post(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_student_ai_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agents_off(uuid)') IS NULL THEN
    RAISE EXCEPTION 'autopilot_anchor_drift' USING ERRCODE = '55000';
  END IF;
END
$autopilot_anchor$;

-- Замена куска тела функции: кусок должен встречаться ровно p_count раз, иначе вся миграция откатывается.
CREATE FUNCTION pg_temp.ap_patch(p_function REGPROCEDURE, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE d TEXT := pg_catalog.pg_get_functiondef(p_function); n INTEGER;
BEGIN
  n := (char_length(d) - char_length(replace(d, p_old, ''))) / char_length(p_old);
  IF n <> p_count THEN
    RAISE EXCEPTION 'autopilot_patch_drift: % expected % match(es), found %', p_function, p_count, n USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(d, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- Данные: режим на агента и журнал того, что авторежим сделал (или сделал бы).
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.ai_agent_autopilot (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  agent_key TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'off',
  changed_by_membership_id UUID,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  last_run_on DATE,
  PRIMARY KEY (organization_id, agent_key),
  CONSTRAINT ai_agent_autopilot_agent_check
    CHECK (agent_key IN ('curator-cn', 'curator-my', 'curator-eu', 'curator-ae', 'curator-tr')),
  CONSTRAINT ai_agent_autopilot_mode_check CHECK (mode IN ('off', 'dry_run', 'on'))
);

CREATE TABLE platform_private.ai_agent_autopilot_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  agent_key TEXT NOT NULL,
  student_case_id UUID NOT NULL,
  run_on DATE NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('documents', 'review', 'reply', 'university', 'decision', 'ready', 'silent')),
  action TEXT NOT NULL CHECK (action IN ('message', 'task', 'proposal')),
  outcome TEXT NOT NULL CHECK (outcome IN ('done', 'planned', 'skipped')),
  skip_reason TEXT CHECK (skip_reason IS NULL OR char_length(skip_reason) <= 64),
  ref_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ai_agent_autopilot_log_case_idx
  ON platform_private.ai_agent_autopilot_log (organization_id, student_case_id, reason, created_at DESC);
CREATE INDEX ai_agent_autopilot_log_day_idx
  ON platform_private.ai_agent_autopilot_log (organization_id, agent_key, run_on DESC, id);

-- Дела, открытые запуску Claude сегодняшних проходов: другие дела он не читает и не пишет.
CREATE TABLE platform_private.ai_agent_autopilot_scope (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  agent_key TEXT NOT NULL,
  run_on DATE NOT NULL,
  student_case_id UUID NOT NULL,
  PRIMARY KEY (organization_id, agent_key, run_on, student_case_id)
);

ALTER TABLE platform_private.ai_agent_autopilot ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_agent_autopilot FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_agent_autopilot_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_agent_autopilot_log FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_agent_autopilot_scope ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_agent_autopilot_scope FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.ai_agent_autopilot, platform_private.ai_agent_autopilot_log,
  platform_private.ai_agent_autopilot_scope
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

CREATE FUNCTION platform_private.ai_agent_autopilot_mode(p_organization_id UUID, p_agent_key TEXT)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT s.mode FROM platform_private.ai_agent_autopilot s
    WHERE s.organization_id = p_organization_id AND s.agent_key = p_agent_key), 'off')
$$;

CREATE FUNCTION platform_private.ai_agent_autopilot_run_open(p_organization_id UUID, p_agent_key TEXT)
RETURNS BOOLEAN LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.ai_agent_runs r
    WHERE r.organization_id = p_organization_id AND r.agent_key = p_agent_key AND r.trigger_kind = 'auto'
      -- Создание сессии не подтверждено или не записано: она могла запуститься, запуск считаем открытым.
      AND (r.status IN ('starting', 'running')
        OR r.status = 'failed' AND r.error_code IN ('create_unconfirmed', 'session_unlinked', 'start_lost'))
      AND r.started_at > clock_timestamp() - INTERVAL '2 hours')
$$;

-- ---------------------------------------------------------------------------
-- Запуск агента из авторежима: новый вид 'auto'. Сообщений он сам не отправляет (черновик), выключенный авторежим
-- закрывает ему инструменты записи — «Стоп» действует и на уже идущий запуск.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.ai_agent_runs DROP CONSTRAINT ai_agent_runs_trigger_check,
  ADD CONSTRAINT ai_agent_runs_trigger_check
    CHECK (trigger_kind IN ('command', 'schedule', 'website_lead', 'whatsapp_inbound', 'auto'));

SELECT pg_temp.ap_patch(
  'platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)',
  $o$('command', 'schedule', 'website_lead', 'whatsapp_inbound')$o$,
  $n$('command', 'schedule', 'website_lead', 'whatsapp_inbound', 'auto')$n$, 1);

SELECT pg_temp.ap_patch(
  'platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)',
  $o$  IF p_dedupe_key IS NOT NULL THEN$o$,
  $n$  -- Авторежим выключили между проходом и запуском: платную сессию не начинаем.
  IF p_trigger_kind = 'auto' AND platform_private.ai_agent_autopilot_mode(p_organization_id, p_key) <> 'on' THEN
    RETURN jsonb_build_object('reserved', FALSE, 'reason', 'autopilot_off');
  END IF;
  IF p_dedupe_key IS NOT NULL THEN$n$, 1);

SELECT pg_temp.ap_patch('platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)',
  $o$  IF v_direct AND platform_private.ai_agents_off(p_organization_id) THEN$o$,
  $n$  -- В запуске авторежима агент сам не отправляет (кроме прямого поручения сотрудника с кодом полномочия).
  IF v_direct AND (platform_private.ai_agents_off(p_organization_id)
      OR (v_auth_run.id IS NULL AND platform_private.ai_agent_autopilot_run_open(p_organization_id, p_agent_key))) THEN$n$, 1);

SELECT pg_temp.ap_patch('platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)',
  $o$    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
$o$,
  $n$    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  -- Авторежим выключили, а его запуск ещё идёт: писать ему больше нельзя.
  IF p_tool IN ('send_message', 'create_task', 'add_note', 'notify_staff', 'propose_next_step', 'propose_document_review',
      'propose_document_deadlines', 'propose_university', 'propose_stage')
    AND platform_private.ai_agent_autopilot_run_open(p_organization_id, p_agent_key)
    AND platform_private.ai_agent_autopilot_mode(p_organization_id, p_agent_key) <> 'on' THEN
    RETURN jsonb_build_object('allowed', FALSE, 'reason', 'autopilot_off');
  END IF;
$n$, 1);

SELECT pg_temp.ap_patch('platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)',
  $o$  IF v_events = 0 THEN$o$,
  $n$  -- Идущий запуск авторежима работает только с делами из своего поручения (и их лидами и чатами), как запуск по событию.
  IF platform_private.ai_agent_autopilot_run_open(p_organization_id, p_agent_key) THEN
    -- Списки без названного дела отдали бы всё направление, в том числе тех, кто отказался от ИИ.
    IF p_tool IN ('list_student_cases', 'search_clients')
      OR p_tool IN ('list_tasks', 'payments_summary') AND NOT (v_args ? 'case_id' OR v_args ? 'lead_id') THEN
      RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'listing');
    END IF;
    DECLARE v_auto UUID[];
    BEGIN
      SELECT COALESCE(array_agg(x.student_case_id), '{}') INTO v_auto FROM platform_private.ai_agent_autopilot_scope x
      WHERE x.organization_id = p_organization_id AND x.agent_key = p_agent_key;
      v_events := v_events + 1;
      v_scoped := v_scoped + 1;
      v_cases := v_cases || v_auto;
      v_leads := v_leads || COALESCE((SELECT array_agg(sc.canonical_lead_id) FROM platform.student_cases sc
        WHERE sc.organization_id = p_organization_id AND sc.id = ANY (v_auto)), '{}');
      v_convs := v_convs || COALESCE((SELECT array_agg(cv.id) FROM platform.communication_conversations cv
        WHERE cv.organization_id = p_organization_id AND cv.student_case_id = ANY (v_auto)), '{}');
    END;
  END IF;

  IF v_events = 0 THEN$n$, 1);

-- ---------------------------------------------------------------------------
-- План: что застряло в делах направления и что с этим сделать. Только чтение.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_agent_autopilot_names(p_names JSONB)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT string_agg(e.value, '; ' ORDER BY e.ord) FILTER (WHERE e.ord <= 5)
    || CASE WHEN count(*) > 5 THEN '; ещё документов: ' || (count(*) - 5)::TEXT ELSE '' END
  FROM jsonb_array_elements_text(p_names) WITH ORDINALITY e(value, ord)
$$;

CREATE FUNCTION platform_private.ai_agent_autopilot_message(p_detail JSONB)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT 'Здравствуйте! Напоминаем о документах по вашему поступлению.'
    || CASE WHEN jsonb_array_length(p_detail -> 'redo') > 0 THEN E'\nНужно переделать: '
      || platform_private.ai_agent_autopilot_names(p_detail -> 'redo') || '. Причина указана рядом с документом.' ELSE '' END
    || CASE WHEN jsonb_array_length(p_detail -> 'missing') > 0 THEN E'\nЖдём от вас: '
      || platform_private.ai_agent_autopilot_names(p_detail -> 'missing') || '.' ELSE '' END
    || E'\nЗагрузите их в Портале, в разделе «Документы». Если пункт вас не касается или что-то непонятно, напишите сюда.'
$$;

-- Задача по этой причине уже ставилась после p_since или ещё открыта.
CREATE FUNCTION platform_private.ai_agent_autopilot_task_exists(p_organization_id UUID, p_case_id UUID, p_reason TEXT,
  p_since TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.ai_agent_autopilot_log l
    LEFT JOIN platform.case_tasks t ON t.organization_id = l.organization_id AND t.id = l.ref_id
    WHERE l.organization_id = p_organization_id AND l.student_case_id = p_case_id AND l.reason = p_reason
      AND l.action = 'task' AND l.outcome = 'done'
      AND (l.created_at > p_since OR t.status IN ('open', 'in_progress', 'blocked')))
$$;

CREATE FUNCTION platform_private.ai_agent_autopilot_plan(p_organization_id UUID, p_agent_key TEXT, p_now TIMESTAMPTZ)
RETURNS TABLE (case_id UUID, reason TEXT, action TEXT, skip_reason TEXT, detail JSONB)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_direction TEXT; c RECORD; d RECORD; v_board TEXT[]; v_apps INTEGER; v_decision BOOLEAN; v_found BOOLEAN;
  v_why TEXT; v_chat TIMESTAMPTZ; v_asked TIMESTAMPTZ; v_needs_reply BOOLEAN; v_assignee BOOLEAN; v_touched TIMESTAMPTZ;
  v_stage TEXT; v_groups TEXT[]; v_reminders INTEGER;
BEGIN
  SELECT a.direction INTO v_direction FROM platform_private.ai_agents a
  WHERE a.organization_id = p_organization_id AND a.key = p_agent_key AND a.group_key = 'curators';
  IF v_direction IS NULL THEN
    RETURN;
  END IF;
  -- Дела, убранные с доски, авторежим не трогает.
  FOR c IN SELECT x.id, x.pipeline_stage, x.target_country, x.current_curator_membership_id AS curator,
      x.student_membership_id AS student, x.created_at, x.updated_at
    FROM platform.student_cases x
    WHERE x.organization_id = p_organization_id AND x.state = 'active' AND x.admissions_direction = v_direction
      AND x.pipeline_stage IS DISTINCT FROM 'arrived' AND x.pipeline_hidden_at IS NULL
    ORDER BY x.created_at, x.id LOOP
    v_found := FALSE;
    v_assignee := platform_private.ai_agent_staff_assignable(p_organization_id, c.curator)
      OR platform_private.ai_agents_responsible(p_organization_id) IS NOT NULL;
    -- Что просить у студента на этом этапе: договоры и оплата — дело людей; документы для поступления — до подтверждения
    -- вуза, визовые — после него.
    v_stage := COALESCE(c.pipeline_stage, 'new');
    v_groups := CASE
      WHEN v_stage IN ('confirmed', 'scholarship', 'ddv', 'visa') THEN ARRAY['core', 'visa', 'other']
      WHEN v_stage IN ('insurance', 'predeparture') THEN ARRAY['core', 'other']
      ELSE ARRAY['core', 'admission', 'other'] END;

    -- Возвращённое просим переделать в любой группе (это решил человек). «Всё принято» — по документам для поступления.
    SELECT
      COALESCE(jsonb_agg(x.label ORDER BY x.label)
        FILTER (WHERE x.st IN ('correction_required', 'rejected') AND x.upd <= p_now - INTERVAL '2 days'), '[]'::JSONB) AS redo,
      COALESCE(jsonb_agg(x.label ORDER BY x.label)
        FILTER (WHERE x.st = 'required' AND x.upd <= p_now - INTERVAL '5 days' AND x.grp = ANY (v_groups)), '[]'::JSONB)
        AS missing,
      count(*) FILTER (WHERE x.st = 'submitted' AND x.upd <= p_now - INTERVAL '2 days') AS waiting,
      count(*) FILTER (WHERE x.st <> 'approved' AND x.grp IN ('core', 'admission', 'other')) AS open_slots,
      count(*) FILTER (WHERE x.grp IN ('core', 'admission', 'other')) AS total, max(x.upd) AS touched
    INTO d
    FROM (SELECT COALESCE(s.display_label, r.label) AS label, s.status::TEXT AS st, COALESCE(s.group_code, 'core') AS grp,
        s.updated_at AS upd
      FROM platform.document_slots s
      LEFT JOIN platform.document_requirements r ON r.organization_id = s.organization_id AND r.id = s.requirement_id
      WHERE s.organization_id = p_organization_id AND s.student_case_id = c.id AND s.removed_at IS NULL
        AND (r.id IS NULL OR r.status = 'active')) x;

    SELECT max(m.created_at) INTO v_chat FROM platform.case_chat_messages m
    WHERE m.organization_id = p_organization_id AND m.student_case_id = c.id;
    -- Когда студент написал и всё ещё ждёт ответа.
    SELECT t.last_message_at INTO v_asked FROM platform.case_chat_threads t
    WHERE t.organization_id = p_organization_id AND t.student_case_id = c.id AND t.await_state = 'needs_reply';
    v_needs_reply := v_asked IS NOT NULL AND v_asked <= p_now - INTERVAL '1 day';
    SELECT count(*), COALESCE(bool_or(u.status::TEXT IN ('submitted', 'under_review') AND u.updated_at <= p_now - INTERVAL '30 days'), FALSE)
    INTO v_apps, v_decision FROM platform.university_applications u
    WHERE u.organization_id = p_organization_id AND u.student_case_id = c.id AND u.status::TEXT <> 'withdrawn';

    -- 1. Документы, которые должен прислать или переделать студент.
    IF jsonb_array_length(d.redo) > 0 OR jsonb_array_length(d.missing) > 0 THEN
      v_found := TRUE; case_id := c.id; reason := 'documents'; skip_reason := NULL;
      -- Напоминания с тех пор, как в документах дела что-то менялось: после трёх дальше пишет человек.
      SELECT count(*) INTO v_reminders FROM platform_private.ai_agent_autopilot_log l
      WHERE l.organization_id = p_organization_id AND l.student_case_id = c.id AND l.action = 'message'
        AND l.outcome = 'done' AND l.created_at > d.touched;
      -- Написать можно только тому, у кого Портал открыт и работает (не просто заведён).
      v_why := CASE WHEN platform_private.live_student_portal_recipient(p_organization_id, c.id) IS NULL THEN 'no_portal'
        WHEN NOT platform_private.ai_agent_student_ai_allowed(p_organization_id, c.id) THEN 'no_consent'
        WHEN v_reminders >= 3 THEN 'no_response' ELSE NULL END;
      detail := jsonb_build_object('redo', d.redo, 'missing', d.missing, 'why', v_why);
      IF v_why IS NULL THEN
        action := 'message';
        IF EXISTS (SELECT 1 FROM platform_private.ai_agent_drafts x WHERE x.organization_id = p_organization_id
            AND x.student_case_id = c.id AND x.status = 'pending' AND x.expires_at > p_now) THEN
          skip_reason := 'pending_draft';
        ELSIF v_asked IS NOT NULL THEN
          -- Напоминание поверх вопроса студента убрало бы его из «ждёт ответа».
          skip_reason := 'awaiting_reply';
        -- Одно напоминание студенту, сколько бы дел у него ни было.
        ELSIF EXISTS (SELECT 1 FROM platform_private.ai_agent_drafts x
              JOIN platform.student_cases y ON y.organization_id = x.organization_id AND y.id = x.student_case_id
              WHERE x.organization_id = p_organization_id AND y.student_membership_id = c.student AND x.status = 'sent'
                AND x.sent_at > p_now - INTERVAL '3 days')
          OR EXISTS (SELECT 1 FROM platform_private.ai_agent_autopilot_log l
              JOIN platform.student_cases y ON y.organization_id = l.organization_id AND y.id = l.student_case_id
              WHERE l.organization_id = p_organization_id AND y.student_membership_id = c.student AND l.action = 'message'
                AND l.outcome = 'done' AND l.created_at > p_now - INTERVAL '3 days') THEN
          skip_reason := 'recently_reminded';
        ELSIF v_chat > p_now - INTERVAL '2 days' THEN
          skip_reason := 'recent_chat';
        END IF;
      ELSE
        action := 'task';
        IF NOT v_assignee THEN skip_reason := 'no_assignee';
        ELSIF platform_private.ai_agent_autopilot_task_exists(p_organization_id, c.id, reason, p_now - INTERVAL '7 days') THEN
          skip_reason := 'task_exists';
        END IF;
      END IF;
      RETURN NEXT;
    END IF;

    -- 2-4. То, что ждёт куратора.
    FOR reason, detail IN SELECT v.reason, v.detail FROM (VALUES
        ('review'::TEXT, jsonb_build_object('count', d.waiting), d.waiting > 0),
        ('reply'::TEXT, '{}'::JSONB, v_needs_reply),
        ('university'::TEXT, '{}'::JSONB, v_apps = 0 AND COALESCE(c.pipeline_stage, 'new') IN ('new', 'shortlist', 'documents')
          AND c.created_at <= p_now - INTERVAL '7 days'),
        ('decision'::TEXT, '{}'::JSONB, v_decision)) AS v(reason, detail, hit) WHERE v.hit LOOP
      v_found := TRUE; case_id := c.id; action := 'task'; skip_reason := NULL;
      IF NOT v_assignee THEN skip_reason := 'no_assignee';
      -- Новый вопрос студента после закрытой задачи — новая задача, не через неделю.
      ELSIF platform_private.ai_agent_autopilot_task_exists(p_organization_id, c.id, reason,
          CASE WHEN reason = 'reply' THEN greatest(v_asked, p_now - INTERVAL '7 days') ELSE p_now - INTERVAL '7 days' END) THEN
        skip_reason := 'task_exists';
      END IF;
      RETURN NEXT;
    END LOOP;

    -- 5. Всё принято и вуз выбран: предложить этап «Готовы к подаче».
    v_board := platform_private.admissions_board_stages(c.target_country);
    IF c.pipeline_stage = 'documents' AND 'ready_to_submit' = ANY (v_board) AND d.total > 0 AND d.open_slots = 0 AND v_apps > 0 THEN
      v_found := TRUE; case_id := c.id; reason := 'ready'; action := 'proposal'; skip_reason := NULL; detail := '{}'::JSONB;
      IF EXISTS (SELECT 1 FROM platform_private.agent_suggestions g WHERE g.organization_id = p_organization_id
          AND g.case_id = c.id AND g.kind = 'stage' AND (g.status = 'pending' AND g.expires_at > p_now
            OR g.status = 'dismissed' AND g.payload ->> 'stage' = 'ready_to_submit' AND g.decided_at > p_now - INTERVAL '14 days')) THEN
        skip_reason := 'pending_proposal';
      END IF;
      RETURN NEXT;
    END IF;

    -- 6. Ничего не происходит, и ничего не назначено.
    IF NOT v_found THEN
      v_touched := greatest(c.updated_at, COALESCE(d.touched, c.updated_at), COALESCE(v_chat, c.updated_at));
      IF v_touched <= p_now - INTERVAL '10 days'
        AND NOT EXISTS (SELECT 1 FROM platform.case_tasks t WHERE t.organization_id = p_organization_id
          AND t.student_case_id = c.id AND t.status IN ('open', 'in_progress', 'blocked'))
        AND NOT EXISTS (SELECT 1 FROM platform_private.agent_suggestions g WHERE g.organization_id = p_organization_id
          AND g.case_id = c.id AND g.status = 'pending' AND g.expires_at > p_now) THEN
        case_id := c.id; reason := 'silent'; action := 'task'; skip_reason := NULL; detail := '{}'::JSONB;
        IF NOT v_assignee THEN skip_reason := 'no_assignee';
        ELSIF platform_private.ai_agent_autopilot_task_exists(p_organization_id, c.id, reason, p_now - INTERVAL '7 days') THEN
          skip_reason := 'task_exists';
        END IF;
        RETURN NEXT;
      END IF;
    END IF;
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Проход: раз в день на агента. Только service_role (фоновая задача приложения).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_agent_autopilot_task(p_organization_id UUID, p_agent_key TEXT, p_case_id UUID,
  p_reason TEXT, p_detail JSONB, p_today DATE)
RETURNS UUID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_curator UUID; v_resp UUID; v_assignee UUID; v_task UUID; v_title TEXT; v_text TEXT;
BEGIN
  SELECT c.current_curator_membership_id INTO v_curator FROM platform.student_cases c
  WHERE c.organization_id = p_organization_id AND c.id = p_case_id;
  v_resp := platform_private.ai_agents_responsible(p_organization_id);
  v_assignee := CASE WHEN platform_private.ai_agent_staff_assignable(p_organization_id, v_curator) THEN v_curator
    ELSE v_resp END;
  IF v_assignee IS NULL OR v_resp IS NULL THEN
    RAISE EXCEPTION 'no_assignee' USING ERRCODE = '55000';
  END IF;
  v_title := CASE p_reason
    WHEN 'documents' THEN 'Напомнить студенту о документах'
    WHEN 'review' THEN 'Проверить документы: ' || (p_detail ->> 'count')
    WHEN 'reply' THEN 'Ответить студенту: ждёт больше суток'
    WHEN 'university' THEN 'Подобрать вуз и программу'
    WHEN 'decision' THEN 'Узнать решение по заявке'
    ELSE 'Дело без движения: поставить следующий шаг' END;
  IF p_reason = 'documents' THEN
    v_text := CASE p_detail ->> 'why' WHEN 'no_portal' THEN 'У студента нет доступа в Портал.'
      WHEN 'no_response' THEN 'Напоминали трижды, документы не пришли: свяжитесь со студентом.'
      ELSE 'Студент не дал согласие на ИИ: напишите сами.' END
      || COALESCE(E'\nПеределать: ' || platform_private.ai_agent_autopilot_names(p_detail -> 'redo'), '')
      || COALESCE(E'\nНе загружены: ' || platform_private.ai_agent_autopilot_names(p_detail -> 'missing'), '');
  ELSIF p_reason = 'reply' THEN
    v_text := 'Пока вопрос без ответа, напоминания о документах не уходят. Ответили не в чате — переключите чат на «Не требуется».';
  END IF;
  INSERT INTO platform.case_tasks (organization_id, student_case_id, task_type, title, description, assignee_membership_id,
    priority, due_on, status, student_visible, created_by_membership_id, source_key)
  VALUES (p_organization_id, p_case_id, 'autopilot', v_title, v_text, v_assignee,
    (CASE WHEN p_reason = 'reply' THEN 'high' ELSE 'normal' END)::platform.case_task_priority, p_today, 'open', FALSE, v_resp,
    'autopilot.' || p_reason || '.' || to_char(p_today, 'YYYYMMDD'))
  RETURNING id INTO v_task;
  INSERT INTO platform.case_task_events (organization_id, case_task_id, student_case_id, previous_status, new_status,
    previous_assignee_membership_id, new_assignee_membership_id, actor_membership_id, request_id)
  VALUES (p_organization_id, v_task, p_case_id, NULL, 'open', NULL, v_assignee, v_resp, gen_random_uuid());
  PERFORM platform_private.ai_agent_audit(p_organization_id, NULL, p_agent_key, 'ai.agent.tool.write', 'case_task', v_task,
    NULL, jsonb_build_object('agentKey', p_agent_key, 'tool', 'autopilot', 'taskId', v_task), 'Авторежим ИИ-агента поставил задачу');
  RETURN v_task;
END
$$;

CREATE FUNCTION platform_private.ai_agent_autopilot_send(p_organization_id UUID, p_agent_key TEXT, p_case_id UUID,
  p_detail JSONB)
RETURNS UUID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sender UUID; v_draft UUID;
BEGIN
  -- План собран до отправок. Замок переписки тот же, что у сообщения студента: если вопрос пришёл уже во время прохода,
  -- напоминание поверх него убрало бы его из «ждёт ответа», и куратор не получил бы задачу. Пусто — не отправлено.
  PERFORM pg_advisory_xact_lock(hashtextextended('case-chat:' || p_organization_id::TEXT || ':' || p_case_id::TEXT, 0));
  IF EXISTS (SELECT 1 FROM platform.case_chat_threads t WHERE t.organization_id = p_organization_id
      AND t.student_case_id = p_case_id AND t.await_state = 'needs_reply') THEN
    RETURN NULL;
  END IF;
  -- Отправитель: куратор дела, если может писать в это дело, иначе ответственный за агентов.
  SELECT m.id INTO v_sender FROM platform.student_cases c
  JOIN platform.organization_memberships m ON m.organization_id = c.organization_id AND m.id = c.current_curator_membership_id
  JOIN platform.profiles p ON p.id = m.profile_id
  WHERE c.organization_id = p_organization_id AND c.id = p_case_id AND m.status = 'active' AND p.status = 'active'
    AND platform_private.staff_can_access(m.organization_id, m.id, 'case.update.append', 'student_case', c.id);
  v_sender := COALESCE(v_sender, platform_private.ai_agents_responsible(p_organization_id));
  INSERT INTO platform_private.ai_agent_drafts (organization_id, agent_key, channel, student_case_id, text, reason, status,
    sent_by_agent)
  VALUES (p_organization_id, p_agent_key, 'portal', p_case_id, platform_private.ai_agent_autopilot_message(p_detail),
    'Авторежим: напоминание о документах', 'approved', TRUE)
  RETURNING id INTO v_draft;
  PERFORM platform_private.ai_agent_portal_post(p_organization_id, v_draft, v_sender);
  RETURN v_draft;
END
$$;

CREATE FUNCTION platform.ai_agent_autopilot_run_v1(p_organization_id UUID, p_agent_key TEXT, p_now TIMESTAMPTZ DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_now TIMESTAMPTZ := COALESCE(p_now, clock_timestamp()); v_local TIMESTAMP; v_today DATE;
  s platform_private.ai_agent_autopilot; a platform_private.ai_agents; r RECORD;
  v_dry BOOLEAN; v_outcome TEXT; v_skip TEXT; v_ref UUID; v_stage JSONB;
  v_messages INTEGER := 0; v_tasks INTEGER := 0; v_proposals INTEGER := 0; v_skipped INTEGER := 0;
  v_sent_before INTEGER; v_tasks_before INTEGER; v_proposals_before INTEGER;
  v_students UUID[] := '{}'; v_student UUID;
  v_judgement JSONB := '[]'::JSONB; v_launch JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_agent_key IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM platform_private.ai_agent_autopilot x
  WHERE x.organization_id = p_organization_id AND x.agent_key = p_agent_key FOR UPDATE;
  IF NOT FOUND OR s.mode = 'off' THEN
    RETURN jsonb_build_object('status', 'off');
  END IF;
  SELECT * INTO a FROM platform_private.ai_agents x WHERE x.organization_id = p_organization_id AND x.key = p_agent_key;
  IF NOT FOUND OR NOT a.enabled OR platform_private.ai_agents_off(p_organization_id) THEN
    RETURN jsonb_build_object('status', 'disabled');
  END IF;
  v_local := v_now AT TIME ZONE 'Asia/Bishkek'; v_today := v_local::DATE;
  IF extract(isodow FROM v_local) = 7 OR v_local::TIME < TIME '10:00' OR v_local::TIME >= TIME '19:00' THEN
    RETURN jsonb_build_object('status', 'quiet');
  END IF;
  IF s.last_run_on = v_today THEN
    RETURN jsonb_build_object('status', 'done_today');
  END IF;
  v_dry := s.mode = 'dry_run';
  -- Пределы суточные, а не на проход: переключение режима не даёт агенту новый запас.
  SELECT count(*) FILTER (WHERE x.action = 'message'), count(*) FILTER (WHERE x.action = 'task'),
      count(*) FILTER (WHERE x.action = 'proposal')
  INTO v_sent_before, v_tasks_before, v_proposals_before
  FROM platform_private.ai_agent_autopilot_log x
  WHERE x.organization_id = p_organization_id AND x.agent_key = p_agent_key AND x.run_on = v_today AND x.outcome = 'done';

  -- Первыми — дела, где это делали давнее всего (или ни разу): в пределе никто не остаётся вечно последним.
  FOR r IN SELECT p.* FROM platform_private.ai_agent_autopilot_plan(p_organization_id, p_agent_key, v_now) p
    ORDER BY CASE p.action WHEN 'message' THEN 1 WHEN 'task' THEN 2 ELSE 3 END,
      (SELECT max(l.created_at) FROM platform_private.ai_agent_autopilot_log l
        WHERE l.organization_id = p_organization_id AND l.student_case_id = p.case_id AND l.reason = p.reason
          AND l.action = p.action AND l.outcome = 'done') NULLS FIRST, p.case_id, p.reason LOOP
    v_skip := r.skip_reason; v_ref := NULL; v_outcome := 'skipped';
    IF v_skip IS NULL AND r.action = 'message' THEN
      -- Два дела одного студента — одно напоминание.
      SELECT c.student_membership_id INTO v_student FROM platform.student_cases c
      WHERE c.organization_id = p_organization_id AND c.id = r.case_id;
      IF v_student = ANY (v_students) THEN v_skip := 'recently_reminded'; END IF;
    END IF;
    -- Суточные пределы на агента: 20 напоминаний, 30 задач, 20 предложений.
    IF v_skip IS NULL AND (r.action = 'message' AND v_sent_before + v_messages >= 20
        OR r.action = 'task' AND v_tasks_before + v_tasks >= 30
        OR r.action = 'proposal' AND v_proposals_before + v_proposals >= 20) THEN
      v_skip := 'daily_cap';
    END IF;
    IF v_skip IS NULL THEN
      v_outcome := 'planned';
      IF NOT v_dry THEN
        BEGIN
          IF r.action = 'message' THEN
            v_ref := platform_private.ai_agent_autopilot_send(p_organization_id, p_agent_key, r.case_id, r.detail);
            v_skip := CASE WHEN v_ref IS NULL THEN 'awaiting_reply' END;
          ELSIF r.action = 'task' THEN
            v_ref := platform_private.ai_agent_autopilot_task(p_organization_id, p_agent_key, r.case_id, r.reason,
              r.detail, v_today);
          ELSE
            v_stage := platform.ai_agent_tool_propose_stage_v1(p_organization_id, p_agent_key, jsonb_build_object(
              'case_id', r.case_id, 'stage', 'ready_to_submit', 'reason', 'Все документы приняты, вуз выбран.'));
            v_ref := (v_stage ->> 'suggestion_id')::UUID;
          END IF;
          v_outcome := CASE WHEN v_skip IS NULL THEN 'done' ELSE 'skipped' END;
        EXCEPTION WHEN OTHERS THEN
          -- Одно дело с ошибкой не останавливает проход: оно видно в журнале как пропущенное.
          v_outcome := 'skipped'; v_skip := 'failed';
        END;
      END IF;
    END IF;
    IF v_outcome = 'skipped' THEN
      v_skipped := v_skipped + 1;
    ELSIF r.action = 'message' THEN v_messages := v_messages + 1; v_students := v_students || v_student;
    ELSIF r.action = 'task' THEN v_tasks := v_tasks + 1;
    ELSE v_proposals := v_proposals + 1;
    END IF;
    INSERT INTO platform_private.ai_agent_autopilot_log (organization_id, agent_key, student_case_id, run_on, reason, action,
      outcome, skip_reason, ref_id, created_at)
    VALUES (p_organization_id, p_agent_key, r.case_id, v_today, r.reason, r.action, v_outcome, v_skip, v_ref, v_now);
    -- Где нужно суждение агента: проверить присланное и подобрать вуз. Не спрашиваем, пока предложение ждёт решения и
    -- две недели после «Не то» (о документах — пока не пришёл новый файл).
    -- Отказавшихся от ИИ в запуск Claude не берём: по ним остаётся задача куратору.
    IF r.reason IN ('review', 'university') AND jsonb_array_length(v_judgement) < 10
      AND platform_private.ai_agent_student_ai_allowed(p_organization_id, r.case_id)
      AND NOT EXISTS (SELECT 1 FROM platform_private.agent_suggestions g WHERE g.organization_id = p_organization_id
        AND g.case_id = r.case_id AND g.kind = CASE r.reason WHEN 'review' THEN 'document_review' ELSE 'university' END
        AND (g.status = 'pending' AND g.expires_at > v_now
          OR g.status = 'dismissed' AND g.decided_at > v_now - INTERVAL '14 days'
            AND (r.reason = 'university' OR NOT EXISTS (SELECT 1 FROM platform.document_slots x
              WHERE x.organization_id = g.organization_id AND x.student_case_id = g.case_id AND x.removed_at IS NULL
                AND x.status::TEXT = 'submitted' AND x.updated_at > g.decided_at)))) THEN
      v_judgement := v_judgement || jsonb_build_object('caseId', r.case_id, 'reason', r.reason);
    END IF;
  END LOOP;

  UPDATE platform_private.ai_agent_autopilot x SET last_run_on = v_today
  WHERE x.organization_id = p_organization_id AND x.agent_key = p_agent_key;
  IF NOT v_dry AND jsonb_array_length(v_judgement) > 0 AND platform_private.ai_agent_claude_usable(a) THEN
    -- Запуску открываются только эти дела (и дела прежних проходов этого же дня).
    DELETE FROM platform_private.ai_agent_autopilot_scope x
    WHERE x.organization_id = p_organization_id AND x.agent_key = p_agent_key AND x.run_on <> v_today;
    INSERT INTO platform_private.ai_agent_autopilot_scope (organization_id, agent_key, run_on, student_case_id)
    SELECT DISTINCT p_organization_id, p_agent_key, v_today, (j.value ->> 'caseId')::UUID
    FROM jsonb_array_elements(v_judgement) j
    ON CONFLICT DO NOTHING;
    v_launch := jsonb_build_object('key', a.key, 'title', a.title, 'model', a.model, 'claudeAgentId', a.claude_agent_id,
      'agentVersion', a.claude_agent_version, 'environmentId', a.claude_environment_id, 'vaultId', a.claude_vault_id,
      'runBudgetUsd', a.run_budget_usd);
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'mode', s.mode, 'day', to_char(v_today, 'YYYY-MM-DD'), 'messages', v_messages,
    'tasks', v_tasks, 'proposals', v_proposals, 'skipped', v_skipped, 'judgement', v_judgement, 'launch', v_launch);
END
$$;

-- ---------------------------------------------------------------------------
-- Сотрудник: состояние авторежима и переключатель (меняет только системный администратор).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_autopilot_v1(p_organization_id UUID, p_agent_key TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD; s platform_private.ai_agent_autopilot; v_now TIMESTAMPTZ := clock_timestamp(); v_day DATE; v_counted TEXT;
  v_log JSONB; v_next JSONB; v_counts JSONB; v_waiting JSONB;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_staff_actor(p_organization_id, 'ai.agent.use');
  PERFORM platform_private.ai_agent_role_require(p_organization_id, v_actor.membership_id, v_actor.is_admin, p_agent_key);
  IF p_agent_key IS NULL OR p_agent_key NOT IN ('curator-cn', 'curator-my', 'curator-eu', 'curator-ae', 'curator-tr') THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO s FROM platform_private.ai_agent_autopilot x
  WHERE x.organization_id = p_organization_id AND x.agent_key = p_agent_key;
  -- «За сутки» — сегодняшний день по Бишкеку; во «вхолостую» считаем то, что сделал бы.
  v_day := (v_now AT TIME ZONE 'Asia/Bishkek')::DATE;
  v_counted := CASE WHEN s.mode = 'dry_run' THEN 'planned' ELSE 'done' END;

  -- Дела видны по праву сотрудника на само дело (куратор видит только свои), а пределы строк — после отбора; сделанное
  -- не вытесняют пропуски.
  WITH mine AS (
    SELECT l.*, c.student_display_name AS name,
      row_number() OVER (PARTITION BY l.outcome = 'skipped' ORDER BY l.id DESC) AS nth
    FROM platform_private.ai_agent_autopilot_log l
    JOIN platform.student_cases c ON c.organization_id = p_organization_id AND c.id = l.student_case_id
    WHERE l.organization_id = p_organization_id AND l.agent_key = p_agent_key AND l.run_on = v_day
      AND (v_actor.is_admin
        OR platform_private.staff_can_access(p_organization_id, v_actor.membership_id, 'case.read.full', 'student_case', c.id))
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('caseId', m.student_case_id, 'name', m.name, 'reason', m.reason,
      'action', m.action, 'outcome', m.outcome, 'skip', m.skip_reason, 'at', m.created_at) ORDER BY m.id)
      FILTER (WHERE m.nth <= CASE WHEN m.outcome = 'skipped' THEN 30 ELSE 100 END), '[]'::JSONB),
    jsonb_build_object(
      -- Повторный проход «вхолостую» того же дня пишет те же строки ещё раз: считаем дела, а не строки.
      'messages', count(DISTINCT (m.student_case_id, m.reason)) FILTER (WHERE m.action = 'message' AND m.outcome = v_counted),
      'tasks', count(DISTINCT (m.student_case_id, m.reason)) FILTER (WHERE m.action = 'task' AND m.outcome = v_counted),
      'proposals', count(DISTINCT (m.student_case_id, m.reason)) FILTER (WHERE m.action = 'proposal' AND m.outcome = v_counted),
      'skipped', count(DISTINCT (m.student_case_id, m.reason)) FILTER (WHERE m.outcome = 'skipped'))
  INTO v_log, v_counts FROM mine m;

  SELECT jsonb_build_object(
      'drafts', (SELECT count(*) FROM platform_private.ai_agent_drafts d WHERE d.organization_id = p_organization_id
        AND d.agent_key = p_agent_key AND d.status = 'pending' AND d.expires_at > v_now
        AND (d.student_case_id IS NULL OR v_actor.is_admin OR platform_private.staff_can_access(p_organization_id,
          v_actor.membership_id, 'case.read.full', 'student_case', d.student_case_id))),
      'proposals', (SELECT count(*) FROM platform_private.agent_suggestions g WHERE g.organization_id = p_organization_id
        AND g.agent_key = p_agent_key AND g.status = 'pending' AND g.expires_at > v_now
        AND (g.case_id IS NULL OR v_actor.is_admin OR platform_private.staff_can_access(p_organization_id,
          v_actor.membership_id, 'case.read.full', 'student_case', g.case_id))),
      'tasks', (SELECT count(*) FROM platform_private.ai_agent_autopilot_log l JOIN platform.case_tasks t
          ON t.organization_id = l.organization_id AND t.id = l.ref_id
        WHERE l.organization_id = p_organization_id AND l.agent_key = p_agent_key AND l.action = 'task'
          AND l.outcome = 'done' AND t.status IN ('open', 'in_progress', 'blocked')
          AND (v_actor.is_admin OR platform_private.staff_can_access(p_organization_id, v_actor.membership_id,
            'case.read.full', 'student_case', l.student_case_id))))
  INTO v_waiting;

  -- Что сделал бы сейчас: тот же план, ничего не пишет. Сначала то, что пройдёт.
  SELECT COALESCE(jsonb_agg(n.item ORDER BY n.ord), '[]'::JSONB) INTO v_next
  FROM (
    SELECT jsonb_build_object('caseId', p.case_id, 'name', c.student_display_name, 'reason', p.reason, 'action', p.action,
        'skip', p.skip_reason, 'text', CASE WHEN p.action = 'message' THEN
          platform_private.ai_agent_autopilot_message(p.detail) END) AS item,
      row_number() OVER (ORDER BY p.skip_reason IS NOT NULL, c.student_display_name, p.reason) AS ord
    FROM platform_private.ai_agent_autopilot_plan(p_organization_id, p_agent_key, v_now) p
    JOIN platform.student_cases c ON c.organization_id = p_organization_id AND c.id = p.case_id
    WHERE v_actor.is_admin
      OR platform_private.staff_can_access(p_organization_id, v_actor.membership_id, 'case.read.full', 'student_case', c.id)
    ORDER BY ord LIMIT 300
  ) n;

  RETURN jsonb_build_object('mode', COALESCE(s.mode, 'off'), 'changedAt', s.changed_at,
    'changedByName', platform_private.ai_agent_member_name(p_organization_id, s.changed_by_membership_id),
    'lastRunOn', s.last_run_on, 'today', v_counts, 'log', v_log, 'waiting', v_waiting, 'next', v_next);
END
$$;

CREATE FUNCTION platform.ai_agent_autopilot_set_v1(p_organization_id UUID, p_agent_key TEXT, p_mode TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD; a platform_private.ai_agents; v_before TEXT; v_request UUID := p_request_id;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_staff_actor(p_organization_id, 'ai.agent.manage');
  IF NOT v_actor.is_admin THEN
    RAISE EXCEPTION 'ai_agent_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_mode IS NULL OR p_mode NOT IN ('off', 'dry_run', 'on') THEN
    RAISE EXCEPTION 'ai_agent_invalid_patch' USING ERRCODE = '22023';
  END IF;
  IF p_agent_key IS NULL OR p_agent_key NOT IN ('curator-cn', 'curator-my', 'curator-eu', 'curator-ae', 'curator-tr') THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM platform_private.ai_agents_ensure_rows(p_organization_id);
  SELECT * INTO a FROM platform_private.ai_agents x WHERE x.organization_id = p_organization_id AND x.key = p_agent_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_before := platform_private.ai_agent_autopilot_mode(p_organization_id, a.key);
  IF EXISTS (SELECT 1 FROM platform.audit_events e WHERE e.request_id = p_request_id) THEN
    -- Повтор запроса ничего не меняет. Кроме «Выключен»: стоп не должен молча не сработать, если после первого запроса
    -- режим уже включили снова.
    IF p_mode <> 'off' OR v_before = 'off' THEN
      RETURN jsonb_build_object('key', a.key, 'mode', v_before);
    END IF;
    v_request := gen_random_uuid();
  END IF;
  INSERT INTO platform_private.ai_agent_autopilot AS x (organization_id, agent_key, mode, changed_by_membership_id, changed_at)
  VALUES (p_organization_id, a.key, p_mode, v_actor.membership_id, clock_timestamp())
  ON CONFLICT (organization_id, agent_key) DO UPDATE SET mode = EXCLUDED.mode,
    changed_by_membership_id = EXCLUDED.changed_by_membership_id, changed_at = EXCLUDED.changed_at,
    -- Включили после «вхолостую» или выключения — проход сегодня снова возможен.
    last_run_on = CASE WHEN x.mode IS DISTINCT FROM EXCLUDED.mode THEN NULL ELSE x.last_run_on END;
  PERFORM platform_private.ai_agent_audit(p_organization_id, v_actor.membership_id, a.key, 'ai.agent.config.change',
    'ai_agent', a.id, jsonb_build_object('autopilot', v_before), jsonb_build_object('autopilot', p_mode),
    'Авторежим ИИ-агента: ' || p_mode, v_request);
  RETURN jsonb_build_object('key', a.key, 'mode', p_mode);
END
$$;

-- ---------------------------------------------------------------------------
-- Права.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.ai_agent_autopilot_mode(UUID, TEXT),
  platform_private.ai_agent_autopilot_run_open(UUID, TEXT),
  platform_private.ai_agent_autopilot_names(JSONB),
  platform_private.ai_agent_autopilot_message(JSONB),
  platform_private.ai_agent_autopilot_task_exists(UUID, UUID, TEXT, TIMESTAMPTZ),
  platform_private.ai_agent_autopilot_plan(UUID, TEXT, TIMESTAMPTZ),
  platform_private.ai_agent_autopilot_task(UUID, TEXT, UUID, TEXT, JSONB, DATE),
  platform_private.ai_agent_autopilot_send(UUID, TEXT, UUID, JSONB),
  platform.ai_agent_autopilot_run_v1(UUID, TEXT, TIMESTAMPTZ),
  platform.ai_agent_autopilot_v1(UUID, TEXT),
  platform.ai_agent_autopilot_set_v1(UUID, TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_autopilot_run_v1(UUID, TEXT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION platform.ai_agent_autopilot_v1(UUID, TEXT),
  platform.ai_agent_autopilot_set_v1(UUID, TEXT, TEXT, UUID) TO authenticated;

COMMIT;
