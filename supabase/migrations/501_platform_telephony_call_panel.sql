-- 501_platform_telephony_call_panel — «Телефония Beeline KG»: телефон сотрудника в CRM (владелец 29.12.2026:
-- «АТС-ку подготовь как amocrm, интерфейс тоже добавь для получения звонка/набрания»).
-- Контракт: docs/adr/0033, docs/design/v3/references/2026-12-29-phone-panel.md.
--
-- Что делает:
--  * platform.telephony_phone_state_v1(организация) — живые звонки САМОГО сотрудника: звонит ему сейчас, он на линии, только
--    что закончил (десять минут, чтобы записать итог), набор без события ВАТС (минута) и число пропущенных без перезвона.
--    Звонок виден только тому, чья нога в нём: чужих звонков в ответе нет ни у кого, администратор не исключение.
--  * platform.telephony_my_calls_v1(организация, предел) — последние звонки сотрудника за 30 дней.
--  * platform.telephony_dial_number_v1(организация, номер, запрос) — набор номера, введённого вручную. Право, флаги, страны,
--    запрещённые диапазоны, сопоставление с ВАТС, лимиты, повтор запроса и журнал — ТЕ ЖЕ, что у набора из карточки: оба
--    входа идут через общие частные функции, лимиты у них одни на двоих.
--  * platform.telephony_link_call_v1(организация, звонок) — после «Создать лида»: звонок сотрудника с неизвестного номера
--    сверяется с базой заново. Клиента и лида выбирает база по номеру звонка, вызывающий их не передаёт.
--  * platform.telephony_dial_begin_v1 — ответ и порядок проверок прежние (299), тело теперь зовёт общие функции.
--  * telephony_dial_requests.manual — набор введённого номера: у него может не быть ни клиента, ни лида.
--
-- Имя клиента, лид, этап и ответственный отдаются по lead.read. Клиент, лида которого сотрудник не видит, — это номер и
-- «клиент есть в базе», без имени. Логина ВАТС, callid и ссылок на запись в ответах нет.
--
-- Флагов не включает, автоматику пропущенных не трогает. Прежний выпуск приложения продолжает работать: форма ответов 299 не
-- меняется, новый столбец имеет значение по умолчанию. Повторный запуск отказывает (telephony_phone_already_applied).
BEGIN;

DO $phone_guard$
BEGIN
  IF to_regprocedure('platform.telephony_phone_state_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'telephony_phone_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.telephony_match_phone(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.telephony_call_taken_by(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.telephony_result_window_open(text,text,timestamptz,text,timestamptz,timestamptz)') IS NULL
    OR to_regprocedure('platform_private.telephony_dial_record_refusal(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,timestamptz)') IS NULL
    OR to_regprocedure('platform_private.telephony_dial_number_blocked(text)') IS NULL
    OR to_regprocedure('platform_private.admissions_direct_phone(text)') IS NULL
    OR to_regprocedure('platform_private.whatsapp_full_phone(text)') IS NULL
    OR to_regprocedure('platform_private.sales_lead_handoffs(uuid,uuid[])') IS NULL
    OR to_regprocedure('platform_private.sales_lead_stage(platform.lead_lifecycle_state,text,boolean)') IS NULL
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
        WHERE p.oid = to_regprocedure('platform.telephony_dial_begin_v1(uuid,uuid,uuid)'))
      IS DISTINCT FROM '2facb86b9777406f9bc5e142d1030639' THEN
    RAISE EXCEPTION 'telephony_phone_requires_current_chain' USING ERRCODE = '55000';
  END IF;
END
$phone_guard$;

-- ---------------------------------------------------------------------------
-- 1. Набор введённого номера: клиента может не быть, номер и пользователь ВАТС обязательны по-прежнему.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.telephony_dial_requests ADD COLUMN manual BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE platform_private.telephony_dial_requests DROP CONSTRAINT telephony_dial_requests_target_check;
ALTER TABLE platform_private.telephony_dial_requests ADD CONSTRAINT telephony_dial_requests_target_check CHECK (
  status = 'refused'
  OR (pbx_user IS NOT NULL AND client_phone IS NOT NULL AND (client_id IS NOT NULL OR lead_id IS NOT NULL OR manual))
);
COMMENT ON COLUMN platform_private.telephony_dial_requests.manual IS
  'The number was typed by the employee, not taken from a card; client and lead are filled only when the number matched one the employee can read.';

-- ---------------------------------------------------------------------------
-- 2. Общие части набора: кто звонит и можно ли, повтор запроса, проверки номера с лимитами и запись.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.telephony_dial_actor(p_org UUID)
RETURNS TABLE (o_membership_id UUID, o_profile_id UUID, o_auth_user_id UUID)
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_actor RECORD; v_settings platform_private.telephony_settings;
BEGIN
  SELECT a.membership_id, a.profile_id, a.auth_user_id INTO v_actor FROM platform.current_actor_authority() a
   WHERE a.organization_id = p_org AND a.platform_role IS DISTINCT FROM 'student' LIMIT 1;
  IF NOT FOUND OR NOT platform_private.staff_can_access(p_org, v_actor.membership_id,
       'telephony.call.dial', 'organization', p_org) THEN
    RAISE EXCEPTION 'telephony_dial_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Нужны оба флага, а при паузе исходящих набора нет; нет строки настроек — выключено.
  SELECT * INTO v_settings FROM platform_private.telephony_settings s WHERE s.organization_id = p_org;
  IF NOT FOUND OR NOT (v_settings.ui_enabled AND v_settings.dial_enabled) OR v_settings.outbound_paused THEN
    RAISE EXCEPTION 'telephony_dial_disabled' USING ERRCODE = '55000';
  END IF;
  RETURN QUERY SELECT v_actor.membership_id, v_actor.profile_id, v_actor.auth_user_id;
END
$$;

-- Прежний результат того же запроса или NULL. Вызывать под замком набора организации.
CREATE FUNCTION platform_private.telephony_dial_replay(
  p_org UUID, p_membership UUID, p_profile UUID, p_auth UUID, p_request_id UUID, p_lead_id UUID, p_manual_phone TEXT, p_now TIMESTAMPTZ
) RETURNS JSONB LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE v_row platform_private.telephony_dial_requests;
BEGIN
  SELECT * INTO v_row FROM platform_private.telephony_dial_requests d
   WHERE d.organization_id = p_org AND d.membership_id = p_membership AND d.request_id = p_request_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Тот же запрос с другим лидом или другим номером — ошибка. У отказа номер не хранится, сверять его не с чем.
  IF (p_lead_id IS NOT NULL AND v_row.lead_id IS DISTINCT FROM p_lead_id)
    OR (p_lead_id IS NULL AND v_row.status <> 'refused'
      AND (NOT v_row.manual OR v_row.client_phone IS DISTINCT FROM p_manual_phone)) THEN
    RAISE EXCEPTION 'telephony_dial_request_conflict' USING ERRCODE = 'PT409';
  END IF;
  IF v_row.status = 'requested' AND p_now - v_row.created_at >= INTERVAL '2 minutes' THEN
    -- Итог так и не пришёл (процесс упал между вызовами): звонок мог уйти, второго не будет.
    UPDATE platform_private.telephony_dial_requests d
       SET status = 'unconfirmed', pbx_error_code = 'finish_lost', updated_at = p_now
     WHERE d.organization_id = p_org AND d.id = v_row.id
    RETURNING * INTO v_row;
    INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action,
      resource_type, resource_id, before_state, after_state, reason, request_id, created_at, actor_membership_id)
    VALUES (p_org, 'user', p_profile, 'auth:' || p_auth::TEXT, 'telephony.dial', 'telephony_dial_request', v_row.id,
      jsonb_build_object('status', 'requested'),
      jsonb_build_object('status', 'unconfirmed', 'code', 'finish_lost', 'leadId', v_row.lead_id, 'dialRequestId', v_row.id),
      'Телефония: набор без итога', gen_random_uuid(), p_now, p_membership);
  END IF;
  RETURN jsonb_build_object('status', 'replayed', 'dialRequestId', v_row.id, 'requestStatus', v_row.status,
    'code', COALESCE(v_row.refusal_code, v_row.pbx_error_code));
END
$$;

-- Проверки номера, сопоставление, лимиты, запись набора или отказа. p_code — отказ, найденный раньше (нет номера, номер с ошибкой).
CREATE FUNCTION platform_private.telephony_dial_start(
  p_org UUID, p_membership UUID, p_profile UUID, p_auth UUID, p_request_id UUID, p_client_id UUID, p_lead_id UUID,
  p_e164 TEXT, p_code TEXT, p_manual BOOLEAN, p_now TIMESTAMPTZ
) RETURNS JSONB LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  v_settings platform_private.telephony_settings;
  v_code TEXT := p_code; v_user TEXT; v_id UUID;
  v_user_day INTEGER; v_org_hour INTEGER; v_org_day INTEGER; v_last TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_settings FROM platform_private.telephony_settings s WHERE s.organization_id = p_org;
  SELECT x.pbx_user INTO v_user FROM platform_private.telephony_extensions x
   WHERE x.organization_id = p_org AND x.membership_id = p_membership AND x.active
   ORDER BY x.created_at, x.id LIMIT 1;
  -- Первый сработавший отказ (порядок важен для слов в интерфейсе).
  IF v_code IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM unnest(v_settings.dial_prefixes) AS p WHERE left(p_e164, length(p)) = p) THEN
      v_code := 'prefix_not_allowed';
    ELSIF platform_private.telephony_dial_number_blocked(p_e164) THEN
      v_code := 'number_blocked';
    ELSIF v_user IS NULL THEN
      v_code := 'not_mapped';
    END IF;
  END IF;
  IF v_code IS NULL THEN
    -- Лимиты считаются по всем наборам, кроме отказов, за скользящие окна; отказ проверки статуса идёт в паузу между наборами.
    SELECT count(*) FILTER (WHERE d.status <> 'refused' AND d.membership_id = p_membership),
           count(*) FILTER (WHERE d.status <> 'refused' AND d.created_at > p_now - INTERVAL '1 hour'),
           count(*) FILTER (WHERE d.status <> 'refused'),
           max(d.created_at) FILTER (WHERE d.membership_id = p_membership
             AND (d.status <> 'refused' OR d.refusal_code IN ('pbx_offline', 'pbx_user_not_found')))
      INTO v_user_day, v_org_hour, v_org_day, v_last
      FROM platform_private.telephony_dial_requests d
     WHERE d.organization_id = p_org AND d.created_at > p_now - INTERVAL '24 hours';
    IF v_last IS NOT NULL AND p_now - v_last < make_interval(secs => v_settings.limit_user_gap_seconds) THEN
      v_code := 'rate_gap';
    ELSIF v_user_day >= v_settings.limit_user_day THEN
      v_code := 'limit_user_day';
    ELSIF v_org_hour >= v_settings.limit_org_hour THEN
      v_code := 'limit_org_hour';
    ELSIF v_org_day >= v_settings.limit_org_day THEN
      v_code := 'limit_org_day';
    END IF;
  END IF;
  IF v_code IS NOT NULL THEN
    -- Больше двадцати отказов за минуту у одного сотрудника не записываются: прямыми вызовами их нельзя плодить без конца.
    IF (SELECT count(*) FROM platform_private.telephony_dial_requests d
         WHERE d.organization_id = p_org AND d.membership_id = p_membership
           AND d.status = 'refused' AND d.created_at > p_now - INTERVAL '1 minute') >= 20 THEN
      RAISE EXCEPTION 'telephony_dial_throttled' USING ERRCODE = 'PT429';
    END IF;
    RETURN platform_private.telephony_dial_record_refusal(p_org, p_request_id, p_membership, p_profile, p_auth,
      p_client_id, p_lead_id, v_code, p_now);
  END IF;
  INSERT INTO platform_private.telephony_dial_requests (organization_id, request_id, membership_id, client_id, lead_id,
    pbx_user, client_phone, status, manual, created_at, updated_at)
  VALUES (p_org, p_request_id, p_membership, p_client_id, p_lead_id, v_user, p_e164, 'requested', p_manual, p_now, p_now)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('status', 'accepted', 'dialRequestId', v_id);
END
$$;

-- Набор из карточки (299): ответ, порядок проверок и коды прежние.
CREATE OR REPLACE FUNCTION platform.telephony_dial_begin_v1(p_organization_id UUID, p_lead_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD; v_now TIMESTAMPTZ := clock_timestamp(); v_replay JSONB;
  v_client UUID; v_raw TEXT; v_e164 TEXT;
BEGIN
  IF p_organization_id IS NULL OR p_lead_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'telephony_dial_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_actor FROM platform_private.telephony_dial_actor(p_organization_id);
  -- Наборы организации идут по очереди: лимиты считаются точно, а повтор запроса не создаёт двух строк.
  PERFORM pg_advisory_xact_lock(hashtextextended('telephony_dial:' || p_organization_id::TEXT, 0));
  v_replay := platform_private.telephony_dial_replay(p_organization_id, v_actor.o_membership_id, v_actor.o_profile_id,
    v_actor.o_auth_user_id, p_request_id, p_lead_id, NULL, v_now);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
  -- Нет лида и «не вижу лид» отвечают одинаково: наличие чужого лида не выдаётся.
  SELECT l.client_id INTO v_client FROM platform.leads l WHERE l.organization_id = p_organization_id AND l.id = p_lead_id;
  IF NOT FOUND OR NOT platform_private.staff_can_access(p_organization_id, v_actor.o_membership_id,
       'lead.read', 'lead', p_lead_id) THEN
    RAISE EXCEPTION 'telephony_dial_lead_unavailable' USING ERRCODE = 'P0002';
  END IF;
  -- Номер только из карточки: браузер его здесь не присылает.
  SELECT c.phone INTO v_raw FROM platform.clients c WHERE c.organization_id = p_organization_id AND c.id = v_client;
  v_e164 := platform_private.admissions_direct_phone(v_raw);
  RETURN platform_private.telephony_dial_start(p_organization_id, v_actor.o_membership_id, v_actor.o_profile_id,
    v_actor.o_auth_user_id, p_request_id, v_client, p_lead_id, v_e164,
    CASE WHEN v_raw IS NULL OR btrim(v_raw) = '' THEN 'lead_no_phone' WHEN v_e164 IS NULL THEN 'number_invalid' END,
    FALSE, v_now);
END
$$;

-- Набор введённого номера. Номер — в E.164 или в национальной форме КР («0700 …»); форму проверяет база.
CREATE FUNCTION platform.telephony_dial_number_v1(p_organization_id UUID, p_phone TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD; v_now TIMESTAMPTZ := clock_timestamp(); v_replay JSONB; v_e164 TEXT; m RECORD;
  v_client UUID; v_lead UUID;
BEGIN
  IF p_organization_id IS NULL OR p_request_id IS NULL OR p_phone IS NULL OR btrim(p_phone) = '' OR char_length(p_phone) > 40 THEN
    RAISE EXCEPTION 'telephony_dial_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_actor FROM platform_private.telephony_dial_actor(p_organization_id);
  v_e164 := platform_private.admissions_direct_phone(p_phone);
  PERFORM pg_advisory_xact_lock(hashtextextended('telephony_dial:' || p_organization_id::TEXT, 0));
  v_replay := platform_private.telephony_dial_replay(p_organization_id, v_actor.o_membership_id, v_actor.o_profile_id,
    v_actor.o_auth_user_id, p_request_id, NULL, v_e164, v_now);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
  -- Номер уже есть у клиента, чей лид сотрудник видит, — набор сразу пишется к нему. Чужой клиент в ответе не выдаётся.
  IF v_e164 IS NOT NULL THEN
    SELECT * INTO m FROM platform_private.telephony_match_phone(p_organization_id, v_e164);
    IF m.m_lead_id IS NOT NULL AND platform_private.staff_can_access(p_organization_id, v_actor.o_membership_id,
         'lead.read', 'lead', m.m_lead_id) THEN
      v_client := m.m_client_id; v_lead := m.m_lead_id;
    END IF;
  END IF;
  RETURN platform_private.telephony_dial_start(p_organization_id, v_actor.o_membership_id, v_actor.o_profile_id,
    v_actor.o_auth_user_id, p_request_id, v_client, v_lead, v_e164,
    CASE WHEN v_e164 IS NULL THEN 'number_invalid' END, TRUE, v_now);
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Кто звонит: что сотруднику можно знать о клиенте звонка. kind: known — имя, лид, этап, ответственный;
-- hidden — клиент есть, но его лид сотруднику не открыт; ambiguous — номер у нескольких клиентов; unknown — номера нет в базе.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.telephony_phone_contact(p_org UUID, p_membership UUID, p_client_id UUID, p_lead_id UUID, p_phone TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE m RECORD; v_client UUID := p_client_id; v_lead UUID := p_lead_id; v_state TEXT := 'matched'; r RECORD;
BEGIN
  IF v_client IS NULL THEN
    -- Звонок не привязан: номер мог появиться в базе уже после звонка.
    SELECT * INTO m FROM platform_private.telephony_match_phone(p_org, p_phone);
    v_client := m.m_client_id; v_lead := m.m_lead_id; v_state := m.m_state;
  END IF;
  IF v_client IS NULL THEN
    RETURN jsonb_build_object('kind', CASE WHEN v_state = 'ambiguous' THEN 'ambiguous' ELSE 'unknown' END, 'name', NULL,
      'leadId', NULL, 'stage', NULL, 'ownerName', NULL);
  END IF;
  -- Лид звонка, иначе самый свежий лид клиента (открытый раньше закрытого), который сотрудник видит.
  SELECT l.id, c.display_name, platform_private.sales_lead_stage(l.lifecycle_state, l.stage_key,
      EXISTS (SELECT 1 FROM platform_private.sales_lead_handoffs(p_org, ARRAY[l.id]))) AS stage, pr.display_name AS owner_name
    INTO r
  FROM platform.leads l
  JOIN platform.clients c ON c.organization_id = l.organization_id AND c.id = l.client_id
  LEFT JOIN platform.organization_memberships om ON om.organization_id = l.organization_id AND om.id = l.current_owner_membership_id
  LEFT JOIN platform.profiles pr ON pr.id = om.profile_id
  WHERE l.organization_id = p_org AND l.client_id = v_client
    AND platform_private.staff_can_access(p_org, p_membership, 'lead.read', 'lead', l.id)
  ORDER BY (l.id IS NOT DISTINCT FROM v_lead) DESC, (l.lifecycle_state = 'open') DESC, l.updated_at DESC, l.id LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind', 'hidden', 'name', NULL, 'leadId', NULL, 'stage', NULL, 'ownerName', NULL);
  END IF;
  RETURN jsonb_build_object('kind', 'known', 'name', r.display_name, 'leadId', r.id, 'stage', r.stage, 'ownerName', r.owner_name);
END
$$;

CREATE FUNCTION platform_private.telephony_phone_words(p_phone TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_phone IS NULL THEN NULL ELSE platform_private.whatsapp_full_phone(ltrim(p_phone, '+')) END
$$;

-- На пропущенный так и не перезвонили: после него с этим номером не было ни исходящего, ни отвеченного звонка.
CREATE FUNCTION platform_private.telephony_missed_open(p_org UUID, p_call_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.telephony_calls c
    WHERE c.organization_id = p_org AND c.id = p_call_id AND c.direction = 'in' AND c.state = 'ended'
      AND c.outcome <> 'answered' AND c.client_phone IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM platform_private.telephony_calls n
        WHERE n.organization_id = p_org AND n.client_phone = c.client_phone AND n.started_at > c.started_at
          AND (n.direction = 'out' OR n.outcome = 'answered')))
$$;

-- ---------------------------------------------------------------------------
-- 4. Телефон сотрудника: что происходит сейчас.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.telephony_phone_state_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member UUID; s platform_private.telephony_settings; v_now TIMESTAMPTZ := clock_timestamp();
  v_mapped BOOLEAN; v_result BOOLEAN; v_calls JSONB; v_dial JSONB; v_missed INTEGER;
BEGIN
  IF p_organization_id IS NULL THEN RAISE EXCEPTION 'telephony_phone_invalid' USING ERRCODE = '22023'; END IF;
  SELECT a.membership_id INTO v_member FROM platform.current_actor_authority() a
   WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student' LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'telephony_phone_forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM platform_private.telephony_settings x WHERE x.organization_id = p_organization_id;
  -- Нет строки настроек, выключен интерфейс или нет права звонить — телефона у сотрудника нет, это не ошибка.
  IF NOT FOUND OR NOT s.ui_enabled OR NOT platform_private.staff_can_access(p_organization_id, v_member,
       'telephony.call.dial', 'organization', p_organization_id) THEN
    RETURN jsonb_build_object('enabled', FALSE, 'mapped', FALSE, 'canDial', FALSE, 'missed', 0, 'dial', NULL, 'calls', '[]'::JSONB);
  END IF;
  v_mapped := EXISTS (SELECT 1 FROM platform_private.telephony_extensions x
    WHERE x.organization_id = p_organization_id AND x.membership_id = v_member AND x.active);
  v_result := s.dial_enabled;

  -- Последняя нога сотрудника в каждом свежем звонке. ringing — звонит ему сейчас; dialing — исходящий, ВАТС набирает;
  -- talking — трубку взял; ended — закончился меньше десяти минут назад, и это был его разговор или его набор.
  -- Пределы по времени: потерянное последнее событие ВАТС не должно держать окно на экране вечно.
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'callId', p.id, 'direction', p.direction, 'phase', p.phase, 'phone', platform_private.telephony_phone_words(p.client_phone),
      'line', p.company_number_name, 'startedAt', p.leg_started_at, 'acceptedAt', p.accepted_at, 'endedAt', p.leg_ended_at,
      -- Итог ВАТС приходит отдельным сообщением после конца разговора; до него исход не известен.
      'outcome', CASE WHEN p.phase = 'ended' AND p.settled THEN p.outcome END,
      'resultCode', p.result_code, 'callbackOn', p.result_callback_on,
      'resultEditable', COALESCE(v_result AND p.contact ->> 'kind' = 'known' AND p.client_id IS NOT NULL
        AND platform_private.telephony_result_window_open(p.outcome, p.created_via, p.started_at, p.result_code, p.result_at, v_now)
        AND platform_private.telephony_call_taken_by(p_organization_id, p.id, v_member), FALSE),
      'linkable', p.client_id IS NULL AND p.client_phone IS NOT NULL,
      'contact', p.contact) ORDER BY p.leg_started_at DESC, p.id), '[]'::JSONB)
    INTO v_calls
  FROM (
    SELECT q.*, platform_private.telephony_phone_contact(p_organization_id, v_member, q.client_id, q.lead_id, q.client_phone) AS contact
    FROM (
      SELECT c.id, c.direction, c.client_phone, c.client_id, c.lead_id, c.company_number_name, c.outcome, c.created_via, c.started_at,
        c.result_code, c.result_at, c.result_callback_on, l.leg_started_at, l.accepted_at,
        CASE WHEN l.state NOT IN ('ringing', 'accepted') THEN COALESCE(l.ended_at, l.updated_at) END AS leg_ended_at,
        (l.status IS NOT NULL OR c.settled_at IS NOT NULL) AS settled,
        CASE
          WHEN l.state = 'ringing' AND c.direction = 'in' AND c.state = 'ringing'
            AND GREATEST(l.leg_started_at, c.last_message_at) > v_now - INTERVAL '2 minutes' THEN 'ringing'
          WHEN l.state = 'ringing' AND c.direction = 'out' AND c.state <> 'ended'
            AND l.leg_started_at > v_now - INTERVAL '1 hour' THEN 'dialing'
          WHEN l.state = 'accepted' AND c.state <> 'ended' THEN 'talking'
          WHEN l.state NOT IN ('ringing', 'accepted') AND COALESCE(l.ended_at, l.updated_at) > v_now - INTERVAL '10 minutes'
            AND (c.direction = 'out' OR platform_private.telephony_call_taken_by(p_organization_id, c.id, v_member)) THEN 'ended'
        END AS phase
      FROM (
        SELECT DISTINCT ON (x.call_id) x.* FROM platform_private.telephony_call_legs x
        WHERE x.organization_id = p_organization_id AND x.membership_id = v_member
          AND x.leg_started_at > v_now - INTERVAL '3 hours'
        ORDER BY x.call_id, x.leg_started_at DESC, x.id DESC
      ) l
      JOIN platform_private.telephony_calls c ON c.organization_id = l.organization_id AND c.id = l.call_id
      WHERE c.created_via <> 'backfill'
    ) q
    WHERE q.phase IS NOT NULL
    ORDER BY q.leg_started_at DESC, q.id LIMIT 5
  ) p;

  -- Набор принят, а события о звонке ещё нет: сначала звонит устройство сотрудника.
  SELECT jsonb_build_object('dialRequestId', d.id, 'status', d.status, 'phone', platform_private.telephony_phone_words(d.client_phone),
      'startedAt', d.created_at,
      'contact', platform_private.telephony_phone_contact(p_organization_id, v_member, d.client_id, d.lead_id, d.client_phone))
    INTO v_dial
  FROM platform_private.telephony_dial_requests d
  WHERE d.organization_id = p_organization_id AND d.membership_id = v_member
    AND d.status IN ('requested', 'sent', 'unconfirmed') AND d.created_at > v_now - INTERVAL '1 minute'
    AND NOT EXISTS (SELECT 1 FROM platform_private.telephony_calls c
      WHERE c.organization_id = p_organization_id AND (c.dial_request_id = d.id
        OR (c.direction = 'out' AND c.client_phone = d.client_phone AND c.started_at > d.created_at - INTERVAL '1 minute')))
  ORDER BY d.created_at DESC, d.id LIMIT 1;

  SELECT count(DISTINCT c.client_phone) INTO v_missed
  FROM platform_private.telephony_call_legs l
  JOIN platform_private.telephony_calls c ON c.organization_id = l.organization_id AND c.id = l.call_id
  WHERE l.organization_id = p_organization_id AND l.membership_id = v_member AND l.leg_started_at > v_now - INTERVAL '24 hours'
    AND platform_private.telephony_missed_open(p_organization_id, c.id);

  RETURN jsonb_build_object('enabled', TRUE, 'mapped', v_mapped, 'canDial', s.dial_enabled AND NOT s.outbound_paused,
    'missed', v_missed, 'dial', v_dial, 'calls', v_calls);
END
$$;

-- Последние звонки сотрудника. Пропущенный — входящий, на который никто не ответил; ответил коллега — «ответил другой».
CREATE FUNCTION platform.telephony_my_calls_v1(p_organization_id UUID, p_limit INTEGER DEFAULT 30)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member UUID; s platform_private.telephony_settings; v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_organization_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'telephony_phone_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT a.membership_id INTO v_member FROM platform.current_actor_authority() a
   WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student' LIMIT 1;
  IF NOT FOUND OR NOT platform_private.staff_can_access(p_organization_id, v_member,
       'telephony.call.dial', 'organization', p_organization_id) THEN
    RAISE EXCEPTION 'telephony_phone_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM platform_private.telephony_settings x WHERE x.organization_id = p_organization_id;
  IF NOT FOUND OR NOT s.ui_enabled THEN RAISE EXCEPTION 'telephony_phone_disabled' USING ERRCODE = '55000'; END IF;
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'callId', p.id, 'direction', p.direction, 'startedAt', p.leg_started_at, 'phone', platform_private.telephony_phone_words(p.client_phone),
      'kind', CASE WHEN p.outcome = 'answered' AND p.taken THEN 'talked' WHEN p.outcome = 'answered' THEN 'other'
        WHEN p.direction = 'in' THEN 'missed' ELSE 'no_answer' END,
      'talkSeconds', p.talk_seconds, 'open', p.direction = 'in' AND platform_private.telephony_missed_open(p_organization_id, p.id),
      'contact', platform_private.telephony_phone_contact(p_organization_id, v_member, p.client_id, p.lead_id, p.client_phone))
      ORDER BY p.leg_started_at DESC, p.id), '[]'::JSONB)
    FROM (
      SELECT c.*, l.leg_started_at, platform_private.telephony_call_taken_by(p_organization_id, c.id, v_member) AS taken
      FROM (
        SELECT DISTINCT ON (x.call_id) x.call_id, x.leg_started_at FROM platform_private.telephony_call_legs x
        WHERE x.organization_id = p_organization_id AND x.membership_id = v_member
          AND x.leg_started_at > v_now - INTERVAL '30 days'
        ORDER BY x.call_id, x.leg_started_at DESC, x.id DESC
      ) l
      JOIN platform_private.telephony_calls c ON c.organization_id = p_organization_id AND c.id = l.call_id
      WHERE c.state = 'ended' ORDER BY l.leg_started_at DESC, c.id LIMIT p_limit
    ) p);
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Звонок с неизвестного номера после «Создать лида»: сверка с базой заново для звонков этого номера за 30 дней.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.telephony_link_call_v1(p_organization_id UUID, p_call_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member UUID; s platform_private.telephony_settings; cl platform_private.telephony_calls; m RECORD; v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_organization_id IS NULL OR p_call_id IS NULL THEN RAISE EXCEPTION 'telephony_phone_invalid' USING ERRCODE = '22023'; END IF;
  SELECT a.membership_id INTO v_member FROM platform.current_actor_authority() a
   WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student' LIMIT 1;
  IF NOT FOUND OR NOT platform_private.staff_can_access(p_organization_id, v_member,
       'telephony.call.dial', 'organization', p_organization_id) THEN
    RAISE EXCEPTION 'telephony_phone_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM platform_private.telephony_settings x WHERE x.organization_id = p_organization_id;
  IF NOT FOUND OR NOT s.ui_enabled THEN RAISE EXCEPTION 'telephony_phone_disabled' USING ERRCODE = '55000'; END IF;
  -- Чужой звонок и несуществующий отвечают одинаково.
  SELECT c.* INTO cl FROM platform_private.telephony_calls c
   WHERE c.organization_id = p_organization_id AND c.id = p_call_id
     AND EXISTS (SELECT 1 FROM platform_private.telephony_call_legs l
       WHERE l.organization_id = p_organization_id AND l.call_id = c.id AND l.membership_id = v_member);
  IF NOT FOUND THEN RAISE EXCEPTION 'telephony_call_unavailable' USING ERRCODE = 'P0002'; END IF;
  IF cl.client_id IS NOT NULL OR cl.client_phone IS NULL THEN
    RETURN jsonb_build_object('status', 'unchanged');
  END IF;
  SELECT * INTO m FROM platform_private.telephony_match_phone(p_organization_id, cl.client_phone);
  IF m.m_state <> 'matched' THEN RETURN jsonb_build_object('status', 'unmatched'); END IF;
  UPDATE platform_private.telephony_calls c
     SET match_state = 'matched', client_id = m.m_client_id, lead_id = m.m_lead_id, updated_at = v_now
   WHERE c.organization_id = p_organization_id AND c.client_phone = cl.client_phone AND c.client_id IS NULL
     AND (c.id = cl.id OR c.started_at > v_now - INTERVAL '30 days');
  RETURN jsonb_build_object('status', 'linked');
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Права и проверка.
-- ---------------------------------------------------------------------------
DO $phone_acl$
DECLARE f TEXT; r TEXT; p pg_catalog.pg_proc%ROWTYPE;
  helpers CONSTANT TEXT[] := ARRAY['platform_private.telephony_dial_actor(uuid)',
    'platform_private.telephony_dial_replay(uuid,uuid,uuid,uuid,uuid,uuid,text,timestamptz)',
    'platform_private.telephony_dial_start(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean,timestamptz)',
    'platform_private.telephony_phone_contact(uuid,uuid,uuid,uuid,text)', 'platform_private.telephony_phone_words(text)',
    'platform_private.telephony_missed_open(uuid,uuid)'];
  doors CONSTANT TEXT[] := ARRAY['platform.telephony_phone_state_v1(uuid)', 'platform.telephony_my_calls_v1(uuid,integer)',
    'platform.telephony_dial_number_v1(uuid,text,uuid)', 'platform.telephony_link_call_v1(uuid,uuid)'];
BEGIN
  FOREACH f IN ARRAY helpers || doors LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent', f);
  END LOOP;
  FOREACH f IN ARRAY doors LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY doors || ARRAY['platform.telephony_dial_begin_v1(uuid,uuid,uuid)'] LOOP
    SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = f::REGPROCEDURE;
    IF NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'telephony_phone_posture: %', f USING ERRCODE = '55000';
    END IF;
    FOREACH r IN ARRAY ARRAY['public', 'anon', 'service_role', 'supabase_auth_admin', 'evo_ai_agent'] LOOP
      IF has_function_privilege(r, f, 'EXECUTE') THEN RAISE EXCEPTION 'telephony_phone_acl_drift: % %', r, f USING ERRCODE = '55000'; END IF;
    END LOOP;
  END LOOP;
  FOREACH f IN ARRAY helpers LOOP
    FOREACH r IN ARRAY ARRAY['public', 'anon', 'authenticated', 'service_role', 'supabase_auth_admin', 'evo_ai_agent'] LOOP
      IF has_function_privilege(r, f, 'EXECUTE') THEN RAISE EXCEPTION 'telephony_phone_acl_drift: % %', r, f USING ERRCODE = '55000'; END IF;
    END LOOP;
  END LOOP;
END
$phone_acl$;

COMMENT ON FUNCTION platform.telephony_phone_state_v1(UUID) IS
  'The employee phone: only the calls where the caller has a leg (ringing, dialing, talking, ended within ten minutes), the dial that has no PBX event yet, and the number of missed callers nobody called back in 24 hours. Client name, lead, stage and owner by lead.read.';
COMMENT ON FUNCTION platform.telephony_my_calls_v1(UUID, INTEGER) IS
  'The last ended calls of the caller within 30 days (own legs only), newest first.';
COMMENT ON FUNCTION platform.telephony_dial_number_v1(UUID, TEXT, UUID) IS
  'Dial a typed number: the same right, switches, countries, blocked ranges, mapping, limits, idempotency and journal as telephony_dial_begin_v1 (shared private functions). Answers ids and words only, never whose number it is.';
COMMENT ON FUNCTION platform.telephony_link_call_v1(UUID, UUID) IS
  'After a lead was created from an unknown call: matches the call number of the caller''s own call against clients again. The database picks the client and the lead, the caller never names them.';

COMMIT;
