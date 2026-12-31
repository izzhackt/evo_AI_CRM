-- B2B-партнёры (владелец 31.12: «agent for b2b leads … это должно быть в нашей системе тоже»; план —
-- docs/design/v3/references/2026-12-31-b2b-agent/README.md). Номер миграции временный: окончательный даёт ведущая сессия.
-- Партнёр (школа, курсы, агентство, работодатель) — не лид: свои таблицы в platform_private без прямого доступа, читает и
-- меняет только системный администратор. Правила исходящих проверяет база при одобрении: «Не писать» и «не пишите» в
-- ответе, одно предложение и не больше двух напоминаний, суточный лимит новых контактов; в WhatsApp и Instagram — только
-- ответ написавшему первым. Чат и звонок с номера или ника партнёра не заводят лид, а лид, помеченный как партнёр, не
-- входит в отчёты отдела продаж и маркетинга. Отсюда ничего не отправляется: отправку делает человек (свою почту или
-- обычный ответ в чате).
BEGIN;

DO $b2b_anchor$
BEGIN
  IF to_regprocedure('platform.current_actor_authority()') IS NULL
    OR to_regprocedure('platform_private.wazzup_auto_lead(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.wazzup_project_one(uuid,uuid,uuid,uuid,boolean)') IS NULL
    OR to_regprocedure('platform_private.wazzup_is_instagram_conversation(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.telephony_intake_decide(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.telephony_automation_decide(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.marketing_cohort(uuid,date,date)') IS NULL
    OR to_regprocedure('platform.department_reports_v1(uuid,date,date,date)') IS NULL
    OR to_regprocedure('platform.set_lead_closed_v1(uuid,uuid,bigint,boolean,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.person_phone_match_keys(text)') IS NULL
    OR to_regprocedure('platform_private.p3c_request_child_id(uuid,text)') IS NULL
    OR to_regclass('platform_private.wazzup_chat_bindings') IS NULL
    OR to_regclass('platform.audit_events') IS NULL
  THEN
    RAISE EXCEPTION 'b2b_anchor_drift' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.b2b_partners') IS NOT NULL THEN
    RAISE EXCEPTION 'b2b_already_applied' USING ERRCODE = '55000';
  END IF;
END
$b2b_anchor$;

-- ---------------------------------------------------------------------------
-- 1. Таблицы.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.b2b_settings (
  organization_id UUID PRIMARY KEY REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  daily_new_contact_limit INTEGER NOT NULL DEFAULT 10 CHECK (daily_new_contact_limit BETWEEN 0 AND 50)
);

CREATE TABLE platform_private.b2b_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  name_key TEXT NOT NULL CHECK (name_key <> ''),
  kind TEXT NOT NULL CHECK (kind IN ('school', 'learning_center', 'language_school', 'agency', 'employer', 'other')),
  city TEXT CHECK (char_length(city) BETWEEN 1 AND 80),
  city_key TEXT NOT NULL DEFAULT '',
  website TEXT CHECK (website ~* '^https?://' AND char_length(website) <= 500),
  domain_key TEXT,
  summary TEXT CHECK (char_length(summary) <= 2000),
  stage TEXT NOT NULL DEFAULT 'found'
    CHECK (stage IN ('found', 'qualified', 'contacted', 'replied', 'talks', 'partner', 'declined')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal', 'low')),
  source TEXT NOT NULL CHECK (source IN ('manual', 'agent_search', 'inbound_chat', 'website')),
  source_url TEXT CHECK (source_url ~* '^https?://' AND char_length(source_url) <= 1000),
  owner_membership_id UUID,
  do_not_contact BOOLEAN NOT NULL DEFAULT FALSE,
  do_not_contact_reason TEXT CHECK (do_not_contact_reason IN ('asked', 'manual')),
  stop_cleared_at TIMESTAMPTZ,
  cold_contacted_on DATE,
  next_reminder_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT b2b_partners_organization_id_id_key UNIQUE (organization_id, id),
  CONSTRAINT b2b_partners_name_key UNIQUE (organization_id, name_key, city_key),
  CONSTRAINT b2b_partners_search_source_check CHECK (source <> 'agent_search' OR source_url IS NOT NULL),
  CONSTRAINT b2b_partners_stop_check CHECK (do_not_contact = (do_not_contact_reason IS NOT NULL)),
  CONSTRAINT b2b_partners_owner_fkey FOREIGN KEY (organization_id, owner_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX b2b_partners_domain_key ON platform_private.b2b_partners (organization_id, domain_key)
  WHERE domain_key IS NOT NULL;

CREATE TABLE platform_private.b2b_partner_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  partner_id UUID NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'phone', 'whatsapp', 'instagram')),
  value TEXT NOT NULL CHECK (char_length(value) BETWEEN 1 AND 200),
  match_keys TEXT[] NOT NULL CHECK (cardinality(match_keys) > 0),
  person_name TEXT CHECK (char_length(person_name) <= 120),
  role_title TEXT CHECK (char_length(role_title) <= 120),
  source_url TEXT CHECK (source_url ~* '^https?://' AND char_length(source_url) <= 1000),
  -- Нашёл агент на странице в интернете и человек не подтверждал: старые чаты с этого номера сами не открываются.
  added_by_agent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT b2b_partner_contacts_partner_fkey FOREIGN KEY (organization_id, partner_id)
    REFERENCES platform_private.b2b_partners(organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX b2b_partner_contacts_partner_idx ON platform_private.b2b_partner_contacts (organization_id, partner_id);

-- Одна лента: черновики, отправленное, записанные ответы и заметки. Переписка из чатов живёт в Inbox и сюда не копируется.
CREATE TABLE platform_private.b2b_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  partner_id UUID NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp', 'instagram', 'phone', 'note')),
  direction TEXT NOT NULL CHECK (direction IN ('out', 'in', 'internal')),
  kind TEXT NOT NULL CHECK (kind IN ('offer', 'reply', 'reminder', 'note')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'sent', 'discarded', 'received', 'noted')),
  subject TEXT CHECK (char_length(subject) <= 200),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  author TEXT NOT NULL CHECK (author IN ('staff', 'agent', 'partner')),
  author_membership_id UUID,
  decided_by_membership_id UUID,
  decided_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  sent_via TEXT CHECK (sent_via IN ('manual', 'inbox', 'auto')),
  discard_reason TEXT CHECK (discard_reason IN ('manual', 'replaced', 'stop')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT b2b_messages_direction_status_check CHECK (
    (direction = 'in' AND status = 'received') OR (direction = 'internal' AND status = 'noted')
    OR (direction = 'out' AND status IN ('draft', 'approved', 'sent', 'discarded'))),
  CONSTRAINT b2b_messages_partner_fkey FOREIGN KEY (organization_id, partner_id)
    REFERENCES platform_private.b2b_partners(organization_id, id) ON DELETE RESTRICT
);
-- Не больше одного черновика и одного одобренного на партнёра: новые сообщения не копятся в очередь.
CREATE UNIQUE INDEX b2b_messages_one_draft_key ON platform_private.b2b_messages (partner_id) WHERE status = 'draft';
CREATE UNIQUE INDEX b2b_messages_one_approved_key ON platform_private.b2b_messages (partner_id) WHERE status = 'approved';
CREATE INDEX b2b_messages_partner_idx ON platform_private.b2b_messages (organization_id, partner_id, created_at);

-- Чат WhatsApp или Instagram из Inbox, который принадлежит партнёру. Связь переписку не копирует и не меняет.
CREATE TABLE platform_private.b2b_partner_conversations (
  organization_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  partner_id UUID NOT NULL,
  linked_by TEXT NOT NULL CHECK (linked_by IN ('auto', 'staff')),
  linked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, conversation_id),
  CONSTRAINT b2b_partner_conversations_partner_fkey FOREIGN KEY (organization_id, partner_id)
    REFERENCES platform_private.b2b_partners(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT b2b_partner_conversations_conversation_fkey FOREIGN KEY (organization_id, conversation_id)
    REFERENCES platform.communication_conversations(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX b2b_partner_conversations_partner_idx ON platform_private.b2b_partner_conversations (organization_id, partner_id);

-- Лиды, закрытые кнопкой «Это партнёр». Отдельно от привязки чата: убранный и заново добавленный контакт не возвращает
-- такой лид в отчёты продаж. Вернуть лид в отчёты — открыть его заново в воронке.
CREATE TABLE platform_private.b2b_closed_leads (
  organization_id UUID NOT NULL,
  lead_id UUID NOT NULL,
  partner_id UUID NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, lead_id),
  CONSTRAINT b2b_closed_leads_partner_fkey FOREIGN KEY (organization_id, partner_id)
    REFERENCES platform_private.b2b_partners(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT b2b_closed_leads_lead_fkey FOREIGN KEY (organization_id, lead_id)
    REFERENCES platform.leads(organization_id, id) ON DELETE RESTRICT
);

ALTER TABLE platform_private.b2b_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_partners FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_partner_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_partner_contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_partner_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_partner_conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_closed_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_closed_leads FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.b2b_settings, platform_private.b2b_partners, platform_private.b2b_partner_contacts,
  platform_private.b2b_messages, platform_private.b2b_partner_conversations, platform_private.b2b_closed_leads
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 2. Ключи сверки и стоп-слова.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.b2b_name_key(p_name TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT regexp_replace(translate(lower(COALESCE(p_name, '')), 'ё', 'е'), '[^[:alnum:]]+', '', 'g')
$$;

-- Сайт на чужой площадке (соцсети, карты, конструкторы визиток) организацию не различает: такой домен не ключ.
CREATE FUNCTION platform_private.b2b_domain_key(p_url TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN h.host !~ '^[^[:space:]@]+\.[^[:space:]@]+$' THEN NULL
    WHEN h.host ~ '(^|\.)(instagram\.com|facebook\.com|fb\.com|2gis\.(kg|com|ru)|vk\.com|t\.me|wa\.me|whatsapp\.com|youtube\.com|tiktok\.com|linktr\.ee|taplink\.cc|ok\.ru|google\.com|business\.site)$' THEN NULL
    ELSE h.host END
  FROM (SELECT regexp_replace(split_part(split_part(split_part(
    regexp_replace(lower(btrim(COALESCE(p_url, ''))), '^[a-z][a-z0-9+.-]*://', ''), '/', 1), '?', 1), ':', 1),
    '^www\.', '') AS host) AS h
$$;

-- Все написания одного контакта. Телефон и WhatsApp сравниваются одним правилом с телефонами CRM.
CREATE FUNCTION platform_private.b2b_contact_keys(p_channel TEXT, p_value TEXT) RETURNS TEXT[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE p_channel
    WHEN 'email' THEN CASE WHEN lower(btrim(p_value)) ~ '^[[:alnum:]._+''-]+@[[:alnum:]-]+(\.[[:alnum:]-]+)+$'
      THEN ARRAY[lower(btrim(p_value))] END
    WHEN 'instagram' THEN (SELECT CASE WHEN x.handle ~ '^[a-z0-9._-]{1,100}$' THEN ARRAY['ig:' || x.handle] END
      FROM (SELECT regexp_replace(split_part(split_part(regexp_replace(lower(btrim(p_value)),
        '^(https?://)?(www\.)?instagram\.com/', ''), '/', 1), '?', 1), '^@', '') AS handle) AS x)
    ELSE CASE WHEN length(regexp_replace(COALESCE(p_value, ''), '[^0-9]', '', 'g')) BETWEEN 7 AND 15
      THEN platform_private.person_phone_match_keys(p_value) END
  END
$$;

-- «Не пишите» на русском, кыргызском и английском. Ложный стоп снимает человек, но он отменяет черновик, поэтому слова
-- ищутся только с начала («куда мне писать?» и «вы можете мне писать» — не стоп).
CREATE FUNCTION platform_private.b2b_is_stop_message(p_text TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.text ~ ('(^|[^[:alpha:]])('
      -- Прямой отказ от переписки: считается всегда.
      || 'больше\s+не\s+(пишите|писать|присылайте|присылать|отправляйте|отправлять|звоните|звонить|беспокойте|беспокоить)'
      || '|(прошу|просим|просьба)\s+((вас|больше)\s+)?не\s+(писать|звонить|беспокоить)'
      || '|(хватит|прекратите|перестаньте)\s+((мне|нам)\s+)?(писать|звонить|присылать|слать|отправлять|спамить)'
      || '|не\s+спамьте'
      || '|(прекратите|остановите|отключите)\s+((эту|вашу)\s+)?рассылк'
      || '|отпиш(ите|и)\s+(меня|нас)|(меня|нас)\s+отписать|отписат(ь|ьте)с(ь|я)\s+от|(хочу|хотим)\s+отписаться|отпишитесь\s+от'
      || '|(удалите|уберите|исключите|вычеркните)\s+((мой|наш|мою|нашу|этот)\s+)?(номер|контакт|адрес|почту|e-?mail|емейл)'
      || '|(удалите|уберите|исключите|вычеркните)\s+(меня|нас)\s+из\s+([[:alpha:]]+\s+)?(рассылк|баз|списк|контакт)'
      || '|номеримди\s+өчүрүңүз'
      || '|unsubscribe|stop\s+(writing|messaging|emailing|contacting|calling|texting|sending|spamming)'
      || '|remove\s+(me|us|(my|our)\s+(number|email|address|contact))|take\s+(me|us)\s+off'
      || '|no\s+more\s+(e-?mails|messages|calls)|please\s+stop\s*($|[.!,]))')
    -- «Не пишите», «не звоните», «don't email»: отказ, если человек тут же не зовёт другим путём («пишите в WhatsApp»).
    OR (t.text ~ ('(^|[^[:alpha:]])('
        || 'не\s+(пишите|пиши|писать|беспокойте|беспокой|беспокоить)($|[^[:alpha:]])'
        || '|не\s+звоните(\s+(мне|нам|сюда|больше))*\s*($|[.!,;])'
        || '|(не\s+надо|не\s+нужно)\s+((мне|нам)\s+)?(писать|звонить)'
        || '|(мне|нам)\s+(не\s+надо|не\s+нужно)\s+присылать'
        || '|(не\s+надо|не\s+нужно)\s+((мне|нам|сюда|больше)\s+)+присылать'
        || '|(писать|звонить)\s+((мне|нам|сюда|больше)\s+)?не\s+(надо|нужно)'
        || '|присылать\s+((мне|нам|сюда|больше)\s+)+не\s+(надо|нужно)|(мне|нам|больше)\s+присылать\s+не\s+(надо|нужно)'
        || '|не\s+(присылайте|присылать|отправляйте|отправлять|шлите|слать)\s+((мне|нам|сюда|больше)\s+)*'
          || '(ничего|письм|сообщен|рассылк|реклам|спам|предложен)'
        || '|не\s+(присылайте|отправляйте|шлите)\s+((мне|нам|сюда|больше)\s+)*(это|эти|такое|такие)($|[^[:alpha:]])'
        || '|не\s+(присылайте|отправляйте|шлите)(\s+(мне|нам|сюда))?(\s+(больше|пожалуйста|никогда))+\s*($|[.!,;])'
        || '|не\s+(присылайте|отправляйте|шлите)\s+(мне|нам|сюда)\s*($|[.!,;])'
        || '|жазбаңыз|жазбагыла|жазбай\s+(эле|коюңуз|койгула)|мазалабаңыз|чалбаңыз|чалбагыла'
        || '|(do\s*not|don.?t)\s+(write|message|email|e-mail|contact|call|text)($|[^[:alpha:]])'
        || '|(do\s*not|don.?t)\s+send\s+(me|us|anything|any\s*more|any\s+(e-?mails|messages|letters)))')
      AND t.text !~ ('(^|[.!?,;]\s*|(^|[^[:alpha:]])(лучше|а|но)\s+)(напишите|пишите|пиши|позвоните|звоните|чалыңыз)($|[^[:alpha:]])'
        || '|чалып\s+коюңуз'
        || '|(whatsapp|e-?mail|call|text)\s+(is\s+)?(better|preferred|instead)'
        || '|(use|try|write\s+to|message)\s+(my\s+|our\s+)?(whatsapp|e-?mail)'))
    -- «Не нужно присылать» без предмета, отдельным предложением; «стоп» отдельным предложением.
    OR t.text ~ ('(^|[.!?\n])\s*((не\s+надо|не\s+нужно)\s+присылать(\s+(больше|пожалуйста|сюда|мне|нам))*'
      || '|(please\s+)?(stop|стоп)(\s+please)?)\s*($|[.!,])')
  FROM (SELECT translate(lower(COALESCE(p_text, '')), 'ё', 'е') AS text) AS t
$$;

CREATE FUNCTION platform_private.b2b_actor(p_organization_id UUID)
RETURNS TABLE(profile_id UUID, membership_id UUID, auth_user_id UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY SELECT a.profile_id, a.membership_id, a.auth_user_id FROM platform.current_actor_authority() AS a
    WHERE a.organization_id = p_organization_id AND a.platform_role = 'admin';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'b2b_forbidden' USING ERRCODE = '42501';
  END IF;
END
$$;

-- Команда в общем журнале. Без профиля — действие системы (приём сообщения).
CREATE FUNCTION platform_private.b2b_audit(p_organization_id UUID, p_actor_profile_id UUID, p_actor_principal TEXT,
  p_actor_membership_id UUID, p_action TEXT, p_partner_id UUID, p_after JSONB, p_request_id UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, after_state, reason, request_id)
  VALUES (p_organization_id, (CASE WHEN p_actor_profile_id IS NULL THEN 'service' ELSE 'user' END)::platform.audit_actor_kind,
    p_actor_profile_id, p_actor_principal, p_actor_membership_id, p_action, 'b2b_partner', p_partner_id, p_after,
    'B2B partner command', p_request_id)
$$;

CREATE FUNCTION platform_private.b2b_partner_by_keys(p_organization_id UUID, p_family TEXT, p_keys TEXT[],
  p_except UUID DEFAULT NULL)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.partner_id FROM platform_private.b2b_partner_contacts AS c
  WHERE c.organization_id = p_organization_id AND c.match_keys && p_keys
    AND CASE p_family WHEN 'phone' THEN c.channel IN ('phone', 'whatsapp') ELSE c.channel = p_family END
    AND (p_except IS NULL OR c.partner_id <> p_except)
  ORDER BY c.created_at, c.id LIMIT 1
$$;

CREATE FUNCTION platform_private.b2b_phone_partner(p_organization_id UUID, p_phone TEXT)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.b2b_partner_by_keys(p_organization_id, 'phone', platform_private.person_phone_match_keys(p_phone))
$$;

-- Лид, закрытый кнопкой «Это партнёр»: не лид отдела продаж и не заявка маркетинга. Возвращённый продажами в работу
-- (и закрытый ими снова по своей причине) или проданный считается снова; лид, который в работе, считается, пока не закрыт.
CREATE FUNCTION platform_private.lead_is_partner(p_organization_id UUID, p_lead_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.b2b_closed_leads AS c
    JOIN platform.leads AS l ON l.organization_id = c.organization_id AND l.id = c.lead_id
    WHERE c.organization_id = p_organization_id AND c.lead_id = p_lead_id AND l.lifecycle_state = 'disqualified'
      AND NOT EXISTS (SELECT 1 FROM platform.audit_events AS a WHERE a.organization_id = c.organization_id
        AND a.resource_type = 'lead' AND a.resource_id = c.lead_id AND a.action = 'lead.lifecycle.change'
        AND a.after_state ->> 'lifecycle' = 'open' AND a.created_at > c.closed_at))
$$;

-- Номер или ник чата совпадает с контактом партнёра.
CREATE FUNCTION platform_private.b2b_chat_matches(p_organization_id UUID, p_partner_id UUID, p_chat_digits TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts AS c
    WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id
      AND ((c.channel = 'instagram' AND p_chat_digits = ANY (c.match_keys))
        OR (c.channel IN ('phone', 'whatsapp') AND ('+' || p_chat_digits) = ANY (c.match_keys))))
$$;

-- Как чат называется для человека: +996… или @ник.
CREATE FUNCTION platform_private.b2b_chat_label(p_organization_id UUID, p_conversation_id UUID)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN b.chat_digits LIKE 'ig:%' THEN '@' || substr(b.chat_digits, 4) ELSE '+' || b.chat_digits END
  FROM platform_private.wazzup_chat_bindings AS b
  WHERE b.organization_id = p_organization_id AND b.conversation_id = p_conversation_id
  ORDER BY b.chat_digits LIMIT 1
$$;

-- Звонок партнёра, а не клиента. Клиент важнее, как и в чатах: студент, открытый лид или покупатель идут обычной дорогой.
CREATE FUNCTION platform_private.b2b_partner_call(p_organization_id UUID, p_phone TEXT, p_client_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_state TEXT;
  v_client UUID := p_client_id;
BEGIN
  IF p_phone IS NULL OR platform_private.b2b_phone_partner(p_organization_id, p_phone) IS NULL THEN RETURN FALSE; END IF;
  -- Звонок ещё не сопоставлен: клиента ищем сами. Несколько клиентов на номере — идём обычной дорогой.
  IF v_client IS NULL THEN
    SELECT m.m_state, m.m_client_id INTO v_state, v_client
    FROM platform_private.telephony_match_phone(p_organization_id, p_phone) AS m;
    IF v_state = 'ambiguous' THEN RETURN FALSE; END IF;
  END IF;
  RETURN v_client IS NULL OR NOT (
    EXISTS (SELECT 1 FROM platform.student_cases AS s WHERE s.organization_id = p_organization_id
      AND s.canonical_client_id = v_client AND s.state <> 'closed')
    OR EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = p_organization_id AND l.client_id = v_client
      AND l.lifecycle_state IN ('open', 'converted')));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'b2b_partner_call_failed sqlstate=%', SQLSTATE;
  RETURN FALSE;
END
$$;

-- Новые контакты, занимающие суточный лимит: начатые сегодня и одобренные, но ещё не отправленные.
CREATE FUNCTION platform_private.b2b_new_contacts(p_organization_id UUID, p_except UUID DEFAULT NULL)
RETURNS INTEGER LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::INTEGER FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id IS DISTINCT FROM p_except AND p.cold_contacted_on IS NOT NULL
    AND (p.cold_contacted_on = (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE
      OR (EXISTS (SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.partner_id = p.id AND m.status = 'approved')
        AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.partner_id = p.id AND m.status = 'sent')))
$$;

-- Чат ученика или клиента с продажей, а не партнёра: его не привязывают ни сами, ни руками.
CREATE FUNCTION platform_private.b2b_client_chat(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.wazzup_chat_bindings AS b
    JOIN platform.communication_conversations AS c ON c.organization_id = b.organization_id AND c.id = b.conversation_id
    WHERE b.organization_id = p_organization_id AND b.conversation_id = p_conversation_id
      AND (b.identity_state = 'matched_case' OR c.queue <> 'sales'
        OR EXISTS (SELECT 1 FROM platform.student_cases AS s WHERE s.organization_id = c.organization_id
          AND s.canonical_client_id = c.canonical_client_id AND s.state <> 'closed')
        OR EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = c.organization_id
          AND l.client_id = c.canonical_client_id AND l.lifecycle_state = 'converted')))
$$;

-- Чат партнёра: привязан к нему и не стал клиентским. Директор школы, записавший ребёнка с того же номера, — уже клиент:
-- его семья не видна в ленте, агенту и правилу «не пишите». Привязанный сам чат с открытым лидом продаж — тоже клиент;
-- привязанный человеком остаётся партнёрским, пока клиентом его не сделает дело или продажа.
CREATE FUNCTION platform_private.b2b_partner_chat(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations AS pc
    JOIN platform.communication_conversations AS c ON c.organization_id = pc.organization_id AND c.id = pc.conversation_id
    WHERE pc.organization_id = p_organization_id AND pc.conversation_id = p_conversation_id
      AND NOT platform_private.b2b_client_chat(pc.organization_id, pc.conversation_id)
      AND (pc.linked_by = 'staff' OR NOT EXISTS (SELECT 1 FROM platform.leads AS l
        WHERE l.organization_id = c.organization_id AND l.client_id = c.canonical_client_id AND l.lifecycle_state = 'open')))
$$;

-- Всё, что партнёр и EVO действительно сказали друг другу: записанное в ленте плюс привязанные чаты. Ответ из Inbox
-- берётся из чата (в ленте его копия помечена sent_via = 'inbox' и здесь пропускается).
CREATE FUNCTION platform_private.b2b_thread(p_organization_id UUID, p_partner_id UUID)
RETURNS TABLE(at TIMESTAMPTZ, direction TEXT, channel TEXT, body TEXT, message_id UUID, conversation_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(m.sent_at, m.created_at), m.direction, m.channel, m.body, m.id, NULL::UUID
  FROM platform_private.b2b_messages AS m
  WHERE m.organization_id = p_organization_id AND m.partner_id = p_partner_id
    AND (m.direction = 'in' OR (m.direction = 'out' AND m.status = 'sent' AND m.sent_via IS DISTINCT FROM 'inbox'))
  UNION ALL
  SELECT cm.created_at, CASE cm.direction WHEN 'inbound' THEN 'in' ELSE 'out' END,
    CASE WHEN platform_private.wazzup_is_instagram_conversation(cm.organization_id, cm.conversation_id)
      THEN 'instagram' ELSE 'whatsapp' END, COALESCE(cm.body_text, ''), cm.id, cm.conversation_id
  FROM platform_private.b2b_partner_conversations AS pc
  JOIN platform.communication_messages AS cm
    ON cm.organization_id = pc.organization_id AND cm.conversation_id = pc.conversation_id
  WHERE pc.organization_id = p_organization_id AND pc.partner_id = p_partner_id
    AND platform_private.b2b_partner_chat(pc.organization_id, pc.conversation_id)
$$;

-- ---------------------------------------------------------------------------
-- 3. Правила исходящих. NULL — отправлять можно; иначе код причины.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.b2b_refusal(p_organization_id UUID, p_partner_id UUID, p_channel TEXT, p_kind TEXT,
  p_message_id UUID)
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_in_at TIMESTAMPTZ;
  v_out_at TIMESTAMPTZ;
  v_limit INTEGER;
BEGIN
  SELECT p.* INTO partner FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id = p_partner_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF partner.do_not_contact THEN RETURN 'do_not_contact'; END IF;
  SELECT max(t.at) INTO v_in_at FROM platform_private.b2b_thread(p_organization_id, p_partner_id) AS t
  WHERE t.direction = 'in';
  IF EXISTS (SELECT 1 FROM platform_private.b2b_thread(p_organization_id, p_partner_id) AS t
    WHERE t.direction = 'in' AND (partner.stop_cleared_at IS NULL OR t.at > partner.stop_cleared_at)
      AND platform_private.b2b_is_stop_message(t.body)) THEN
    RETURN 'stop_phrase';
  END IF;
  IF partner.stage = 'declined' AND p_kind IN ('offer', 'reminder') THEN RETURN 'declined'; END IF;
  IF p_channel = 'email' AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts AS c
    WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id AND c.channel = 'email') THEN
    RETURN 'no_address';
  END IF;
  -- WhatsApp и Instagram: только тому, кто написал первым (иначе номер блокируют), и без напоминаний.
  IF p_channel IN ('whatsapp', 'instagram') THEN
    IF NOT EXISTS (SELECT 1 FROM platform_private.b2b_thread(p_organization_id, p_partner_id) AS t
      WHERE t.direction = 'in' AND t.channel = p_channel AND t.conversation_id IS NOT NULL) THEN
      RETURN 'chat_not_started';
    END IF;
    IF p_kind = 'reminder' THEN RETURN 'reminder_email_only'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.b2b_messages AS m
    WHERE m.partner_id = p_partner_id AND m.status = 'approved' AND m.id IS DISTINCT FROM p_message_id) THEN
    RETURN 'already_queued';
  END IF;
  SELECT max(x.at) INTO v_out_at FROM (
    SELECT COALESCE(m.sent_at, m.decided_at) AS at FROM platform_private.b2b_messages AS m
    WHERE m.partner_id = p_partner_id AND m.direction = 'out' AND m.status IN ('approved', 'sent')
      AND m.id IS DISTINCT FROM p_message_id
    UNION ALL
    SELECT t.at FROM platform_private.b2b_thread(p_organization_id, p_partner_id) AS t WHERE t.direction = 'out'
  ) AS x;
  IF p_kind = 'offer' THEN
    IF EXISTS (SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.partner_id = p_partner_id AND m.kind = 'offer'
      AND m.status IN ('approved', 'sent') AND m.id IS DISTINCT FROM p_message_id) THEN
      RETURN 'offer_exists';
    END IF;
    IF v_out_at IS NOT NULL AND (v_in_at IS NULL OR v_in_at < v_out_at) THEN RETURN 'waiting_reply'; END IF;
  ELSIF p_kind = 'reply' THEN
    IF v_in_at IS NULL OR (v_out_at IS NOT NULL AND v_in_at <= v_out_at) THEN RETURN 'nothing_to_answer'; END IF;
  ELSIF p_kind = 'reminder' THEN
    IF v_out_at IS NULL THEN RETURN 'nothing_to_remind'; END IF;
    IF v_in_at IS NOT NULL AND v_in_at > v_out_at THEN RETURN 'they_replied'; END IF;
    IF v_out_at > statement_timestamp() - INTERVAL '4 days' THEN RETURN 'too_early'; END IF;
    -- Не больше двух напоминаний после последнего слова партнёра.
    IF (SELECT count(*) FROM platform_private.b2b_messages AS m
      WHERE m.partner_id = p_partner_id AND m.kind = 'reminder' AND m.status IN ('approved', 'sent')
        AND m.id IS DISTINCT FROM p_message_id
        AND COALESCE(m.sent_at, m.decided_at) > COALESCE(v_in_at, '-infinity'::TIMESTAMPTZ)) >= 2 THEN
      RETURN 'reminders_done';
    END IF;
  END IF;
  -- Новый контакт (мы первые): суточный лимит, сутки по Бишкеку.
  IF v_in_at IS NULL AND v_out_at IS NULL THEN
    v_limit := COALESCE((SELECT s.daily_new_contact_limit FROM platform_private.b2b_settings AS s
      WHERE s.organization_id = p_organization_id), 10);
    IF platform_private.b2b_new_contacts(p_organization_id, p_partner_id) >= v_limit THEN
      RETURN 'daily_limit';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- Одобрение черновика — одна дорога для кнопки и для «Авто» агента: правила исходящих и место в суточном лимите.
-- NULL — одобрено; иначе код причины.
CREATE FUNCTION platform_private.b2b_approve_message(p_organization_id UUID, p_partner_id UUID, p_message_id UUID,
  p_membership_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  message platform_private.b2b_messages%ROWTYPE;
  v_reason TEXT;
BEGIN
  SELECT m.* INTO message FROM platform_private.b2b_messages AS m
  WHERE m.organization_id = p_organization_id AND m.partner_id = p_partner_id AND m.id = p_message_id
    AND m.status = 'draft' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_draft'; END IF;
  v_reason := platform_private.b2b_refusal(p_organization_id, p_partner_id, message.channel, message.kind, message.id);
  IF v_reason IS NOT NULL THEN RETURN v_reason; END IF;
  -- Первый контакт, когда партнёр нам не писал и мы ему тоже, занимает место в суточном лимите.
  IF NOT EXISTS (SELECT 1 FROM platform_private.b2b_thread(p_organization_id, p_partner_id))
    AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.partner_id = p_partner_id
      AND m.status = 'sent') THEN
    UPDATE platform_private.b2b_partners AS p SET cold_contacted_on = (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE
    WHERE p.id = p_partner_id;
  END IF;
  UPDATE platform_private.b2b_messages AS m SET status = 'approved', decided_by_membership_id = p_membership_id,
    decided_at = clock_timestamp() WHERE m.id = message.id;
  RETURN NULL;
END
$$;

-- Стоп: писать нельзя, неотправленное отменяется; занятое, но не отправленное место в суточном лимите освобождается.
CREATE FUNCTION platform_private.b2b_apply_stop(p_organization_id UUID, p_partner_id UUID, p_reason TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE platform_private.b2b_partners AS p SET do_not_contact = TRUE,
    do_not_contact_reason = COALESCE(p.do_not_contact_reason, p_reason), next_reminder_on = NULL,
    updated_at = clock_timestamp()
  WHERE p.organization_id = p_organization_id AND p.id = p_partner_id;
  UPDATE platform_private.b2b_messages AS m SET status = 'discarded', discard_reason = 'stop'
  WHERE m.partner_id = p_partner_id AND m.status IN ('draft', 'approved');
  PERFORM platform_private.b2b_free_cold_slot(p_partner_id);
END
$$;

CREATE FUNCTION platform_private.b2b_free_cold_slot(p_partner_id UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE platform_private.b2b_partners AS p SET cold_contacted_on = NULL
  WHERE p.id = p_partner_id AND p.cold_contacted_on IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM platform_private.b2b_messages AS m
    WHERE m.partner_id = p.id AND m.direction = 'out' AND m.status IN ('approved', 'sent'))
$$;

-- Партнёр написал (или ответ записали вручную): этап «Ответил», напоминание не нужно, «не пишите» — стоп.
CREATE FUNCTION platform_private.b2b_after_inbound(p_organization_id UUID, p_partner_id UUID, p_text TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE platform_private.b2b_partners AS p SET
    stage = CASE WHEN p.stage IN ('found', 'qualified', 'contacted') THEN 'replied' ELSE p.stage END,
    next_reminder_on = NULL, updated_at = clock_timestamp()
  WHERE p.organization_id = p_organization_id AND p.id = p_partner_id;
  UPDATE platform_private.b2b_messages AS m SET status = 'discarded', discard_reason = 'replaced'
  WHERE m.partner_id = p_partner_id AND m.kind = 'reminder' AND m.status IN ('draft', 'approved');
  IF platform_private.b2b_is_stop_message(p_text) THEN
    PERFORM platform_private.b2b_apply_stop(p_organization_id, p_partner_id, 'asked');
  END IF;
END
$$;

CREATE FUNCTION platform_private.b2b_note_inbound(p_organization_id UUID, p_conversation_id UUID,
  p_message_id UUID DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_partner UUID; v_body TEXT; v_cleared TIMESTAMPTZ;
BEGIN
  SELECT p.id, p.stop_cleared_at INTO v_partner, v_cleared
  FROM platform_private.b2b_partner_conversations AS pc
  JOIN platform_private.b2b_partners AS p ON p.organization_id = pc.organization_id AND p.id = pc.partner_id
  WHERE pc.organization_id = p_organization_id AND pc.conversation_id = p_conversation_id
    AND platform_private.b2b_partner_chat(p_organization_id, p_conversation_id);
  IF NOT FOUND THEN RETURN; END IF;
  -- Новое сообщение читается само (вебхуки приходят не по порядку). При привязке старого чата важнее «не пишите»,
  -- сказанное там когда угодно после снятия стопа человеком.
  SELECT m.body_text INTO v_body FROM platform.communication_messages AS m
  WHERE m.organization_id = p_organization_id AND m.conversation_id = p_conversation_id AND m.direction = 'inbound'
    AND (p_message_id IS NULL OR m.id = p_message_id)
  ORDER BY (p_message_id IS NULL AND platform_private.b2b_is_stop_message(m.body_text)
      AND (v_cleared IS NULL OR m.created_at > v_cleared)) DESC, m.created_at DESC, m.id DESC
  LIMIT 1;
  IF FOUND THEN
    PERFORM platform_private.b2b_after_inbound(p_organization_id, v_partner, v_body);
  END IF;
END
$$;

-- Новый чат с известного номера или ника партнёра. Настоящий клиент (открытый лид, студент) важнее: такой чат не трогаем,
-- админ отнесёт его к партнёру сам.
CREATE FUNCTION platform_private.b2b_auto_link_chat(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  bind platform_private.wazzup_chat_bindings%ROWTYPE;
  conv platform.communication_conversations%ROWTYPE;
  v_partner UUID;
BEGIN
  SELECT b.* INTO bind FROM platform_private.wazzup_chat_bindings AS b
  WHERE b.organization_id = p_organization_id AND b.conversation_id = p_conversation_id;
  -- Номер сразу на нескольких клиентах (ambiguous): среди них может быть ученик — решает человек («Это партнёр»).
  IF NOT FOUND OR bind.identity_state = 'ambiguous'
    OR platform_private.b2b_client_chat(p_organization_id, p_conversation_id) THEN RETURN FALSE; END IF;
  SELECT c.* INTO conv FROM platform.communication_conversations AS c
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id;
  IF NOT FOUND OR conv.canonical_lead_id IS NOT NULL THEN RETURN FALSE; END IF;
  IF EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = p_organization_id
      AND l.client_id = conv.canonical_client_id AND l.lifecycle_state = 'open') THEN
    RETURN FALSE;
  END IF;
  v_partner := CASE WHEN bind.chat_digits LIKE 'ig:%'
    THEN platform_private.b2b_partner_by_keys(p_organization_id, 'instagram', ARRAY[bind.chat_digits])
    ELSE platform_private.b2b_partner_by_keys(p_organization_id, 'phone',
      platform_private.person_phone_match_keys('+' || bind.chat_digits)) END;
  IF v_partner IS NULL THEN RETURN FALSE; END IF;
  INSERT INTO platform_private.b2b_partner_conversations (organization_id, conversation_id, partner_id, linked_by)
  VALUES (p_organization_id, p_conversation_id, v_partner, 'auto')
  ON CONFLICT (organization_id, conversation_id) DO NOTHING;
  PERFORM platform_private.b2b_audit(p_organization_id, NULL, 'service:b2b', NULL, 'b2b.chat.link', v_partner,
    jsonb_build_object('conversationId', p_conversation_id), gen_random_uuid());
  PERFORM platform_private.b2b_note_inbound(p_organization_id, p_conversation_id);
  RETURN TRUE;
END
$$;

-- Уже существующие чаты партнёра, где продажного лида нет, привязываются по контактам, которые дал или подтвердил человек.
CREATE FUNCTION platform_private.b2b_link_existing_chats(p_organization_id UUID, p_partner_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_phone TEXT[]; v_ig TEXT[]; v_conversation UUID;
BEGIN
  SELECT array_agg(k) FILTER (WHERE c.channel IN ('phone', 'whatsapp')), array_agg(k) FILTER (WHERE c.channel = 'instagram')
  INTO v_phone, v_ig
  FROM platform_private.b2b_partner_contacts AS c CROSS JOIN LATERAL unnest(c.match_keys) AS k
  WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id AND NOT c.added_by_agent;
  FOR v_conversation IN
    INSERT INTO platform_private.b2b_partner_conversations (organization_id, conversation_id, partner_id, linked_by)
    SELECT p_organization_id, b.conversation_id, p_partner_id, 'auto'
    FROM platform_private.wazzup_chat_bindings AS b
    JOIN platform.communication_conversations AS c ON c.organization_id = b.organization_id AND c.id = b.conversation_id
    WHERE b.organization_id = p_organization_id
      AND b.identity_state <> 'ambiguous'
      AND (c.canonical_lead_id IS NULL OR (platform_private.lead_is_partner(b.organization_id, c.canonical_lead_id)
        AND EXISTS (SELECT 1 FROM platform_private.b2b_closed_leads AS x
          WHERE x.organization_id = b.organization_id AND x.partner_id = p_partner_id AND x.lead_id = c.canonical_lead_id)))
      AND (b.chat_digits = ANY (COALESCE(v_ig, ARRAY[]::TEXT[]))
        OR ('+' || b.chat_digits) = ANY (COALESCE(v_phone, ARRAY[]::TEXT[])))
      AND NOT platform_private.b2b_client_chat(b.organization_id, b.conversation_id)
      AND NOT EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = b.organization_id
        AND l.client_id = c.canonical_client_id AND l.lifecycle_state = 'open')
    ON CONFLICT (organization_id, conversation_id) DO NOTHING
    RETURNING conversation_id
  LOOP
    PERFORM platform_private.b2b_note_inbound(p_organization_id, v_conversation);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Запись партнёра и контакта (общие для экрана и агента).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.b2b_add_contact(p_organization_id UUID, p_partner_id UUID, p_contact JSONB,
  p_by_agent BOOLEAN DEFAULT FALSE)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_channel TEXT := p_contact ->> 'channel';
  v_value TEXT := btrim(COALESCE(p_contact ->> 'value', ''));
  v_keys TEXT[];
  v_other UUID;
BEGIN
  IF jsonb_typeof(p_contact) IS DISTINCT FROM 'object' OR v_value = '' OR v_channel IS NULL
    OR v_channel NOT IN ('email', 'phone', 'whatsapp', 'instagram')
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_contact) AS key
      WHERE key NOT IN ('channel', 'value', 'personName', 'roleTitle', 'sourceUrl')) THEN
    RAISE EXCEPTION 'b2b_contact_invalid' USING ERRCODE = '22023';
  END IF;
  v_keys := platform_private.b2b_contact_keys(v_channel, v_value);
  IF v_keys IS NULL OR cardinality(v_keys) = 0 THEN
    RAISE EXCEPTION 'b2b_contact_invalid' USING ERRCODE = '22023';
  END IF;
  v_other := platform_private.b2b_partner_by_keys(p_organization_id,
    CASE WHEN v_channel IN ('phone', 'whatsapp') THEN 'phone' ELSE v_channel END, v_keys, p_partner_id);
  IF v_other IS NOT NULL THEN RETURN v_other; END IF;
  IF NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts AS c WHERE c.organization_id = p_organization_id
    AND c.partner_id = p_partner_id AND c.channel = v_channel AND c.match_keys && v_keys) THEN
    INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys,
      person_name, role_title, source_url, added_by_agent)
    VALUES (p_organization_id, p_partner_id, v_channel, v_value, v_keys,
      NULLIF(btrim(p_contact ->> 'personName'), ''), NULLIF(btrim(p_contact ->> 'roleTitle'), ''),
      NULLIF(btrim(p_contact ->> 'sourceUrl'), ''), p_by_agent);
  ELSIF NOT p_by_agent THEN
    -- Тот же контакт ввёл человек: он подтверждён.
    UPDATE platform_private.b2b_partner_contacts AS c SET added_by_agent = FALSE
    WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id AND c.channel = v_channel
      AND c.match_keys && v_keys;
  END IF;
  RETURN NULL;
END
$$;

-- Новый или изменённый партнёр. Совпадение по названию и городу, сайту или контакту — это не новая организация.
CREATE FUNCTION platform_private.b2b_save_partner(p_organization_id UUID, p_partner_id UUID, p_payload JSONB,
  p_source TEXT, p_owner_membership_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  existing platform_private.b2b_partners%ROWTYPE;
  v_name TEXT;
  v_city TEXT;
  v_website TEXT;
  v_domain TEXT;
  v_duplicate UUID;
  v_contact JSONB;
  v_id UUID;
BEGIN
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS key WHERE key NOT IN
    ('partnerId', 'name', 'kind', 'city', 'website', 'summary', 'sourceUrl', 'priority', 'stage', 'contacts'))
    OR (p_payload ? 'contacts' AND (jsonb_typeof(p_payload -> 'contacts') <> 'array'
      OR jsonb_array_length(p_payload -> 'contacts') > 10)) THEN
    RAISE EXCEPTION 'b2b_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_partner_id IS NOT NULL THEN
    SELECT p.* INTO existing FROM platform_private.b2b_partners AS p
    WHERE p.organization_id = p_organization_id AND p.id = p_partner_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'b2b_not_found' USING ERRCODE = 'P0002'; END IF;
    v_id := existing.id;
  ELSE
    IF p_payload ? 'stage' THEN RAISE EXCEPTION 'b2b_invalid' USING ERRCODE = '22023'; END IF;
    v_id := gen_random_uuid();
  END IF;
  v_name := btrim(regexp_replace(COALESCE(p_payload ->> 'name', existing.name, ''), '\s+', ' ', 'g'));
  v_city := NULLIF(btrim(CASE WHEN p_payload ? 'city' THEN p_payload ->> 'city' ELSE existing.city END), '');
  v_website := NULLIF(btrim(CASE WHEN p_payload ? 'website' THEN p_payload ->> 'website' ELSE existing.website END), '');
  IF v_website IS NOT NULL AND v_website !~* '^https?://' THEN v_website := 'https://' || v_website; END IF;
  v_domain := platform_private.b2b_domain_key(v_website);
  IF v_name = '' OR platform_private.b2b_name_key(v_name) = '' THEN
    RAISE EXCEPTION 'b2b_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT p.id INTO v_duplicate FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id <> v_id
    AND ((p.name_key = platform_private.b2b_name_key(v_name)
        AND (p.city_key = COALESCE(platform_private.b2b_name_key(v_city), '') OR p.city_key = ''
          OR COALESCE(platform_private.b2b_name_key(v_city), '') = ''))
      OR (v_domain IS NOT NULL AND p.domain_key = v_domain))
  LIMIT 1;
  IF v_duplicate IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'duplicate', 'partnerId', v_duplicate);
  END IF;
  IF p_partner_id IS NULL THEN
    -- Дубль по контакту проверяется до записи, чтобы не оставить партнёра без контактов.
    FOR v_contact IN SELECT value FROM jsonb_array_elements(COALESCE(p_payload -> 'contacts', '[]'::JSONB)) LOOP
      v_duplicate := platform_private.b2b_partner_by_keys(p_organization_id,
        CASE WHEN v_contact ->> 'channel' IN ('phone', 'whatsapp') THEN 'phone' ELSE v_contact ->> 'channel' END,
        platform_private.b2b_contact_keys(v_contact ->> 'channel', v_contact ->> 'value'));
      IF v_duplicate IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'duplicate', 'partnerId', v_duplicate);
      END IF;
    END LOOP;
    INSERT INTO platform_private.b2b_partners (id, organization_id, name, name_key, kind, city, city_key, website,
      domain_key, summary, priority, source, source_url, owner_membership_id)
    VALUES (v_id, p_organization_id, v_name, platform_private.b2b_name_key(v_name), p_payload ->> 'kind', v_city,
      COALESCE(platform_private.b2b_name_key(v_city), ''), v_website, v_domain,
      NULLIF(btrim(p_payload ->> 'summary'), ''), COALESCE(p_payload ->> 'priority', 'normal'), p_source,
      NULLIF(btrim(p_payload ->> 'sourceUrl'), ''), p_owner_membership_id);
  ELSE
    UPDATE platform_private.b2b_partners AS p SET name = v_name, name_key = platform_private.b2b_name_key(v_name),
      kind = COALESCE(p_payload ->> 'kind', p.kind), city = v_city,
      city_key = COALESCE(platform_private.b2b_name_key(v_city), ''), website = v_website, domain_key = v_domain,
      summary = CASE WHEN p_payload ? 'summary' THEN NULLIF(btrim(p_payload ->> 'summary'), '') ELSE p.summary END,
      source_url = CASE WHEN p_payload ? 'sourceUrl' THEN NULLIF(btrim(p_payload ->> 'sourceUrl'), '') ELSE p.source_url END,
      priority = COALESCE(p_payload ->> 'priority', p.priority), stage = COALESCE(p_payload ->> 'stage', p.stage),
      updated_at = clock_timestamp()
    WHERE p.id = v_id;
  END IF;
  FOR v_contact IN SELECT value FROM jsonb_array_elements(COALESCE(p_payload -> 'contacts', '[]'::JSONB)) LOOP
    v_duplicate := platform_private.b2b_add_contact(p_organization_id, v_id, v_contact, p_source = 'agent_search');
    IF v_duplicate IS NOT NULL THEN
      RAISE EXCEPTION 'b2b_contact_duplicate' USING ERRCODE = '23505';
    END IF;
  END LOOP;
  -- Старые чаты привязываются, только когда контакт дал человек: агенту подброшенный номер не открывает чужую переписку.
  -- Совпадающий чат человек видит на карточке и относит к партнёру кнопкой «Это партнёр».
  IF p_source = 'manual' AND p_payload ? 'contacts' THEN
    PERFORM platform_private.b2b_link_existing_chats(p_organization_id, v_id);
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN p_partner_id IS NULL THEN 'created' ELSE 'saved' END, 'partnerId', v_id);
END
$$;

-- Черновик. Прежний черновик партнёра заменяется; правила исходящих проверяются при одобрении, причина видна сразу.
CREATE FUNCTION platform_private.b2b_save_draft(p_organization_id UUID, p_partner_id UUID, p_payload JSONB,
  p_author TEXT, p_membership_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_channel TEXT := p_payload ->> 'channel';
  v_kind TEXT := p_payload ->> 'kind';
  v_body TEXT := btrim(COALESCE(p_payload ->> 'body', ''));
  v_subject TEXT := NULLIF(btrim(p_payload ->> 'subject'), '');
  v_id UUID;
BEGIN
  SELECT p.* INTO partner FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id = p_partner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'b2b_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_channel IS NULL OR v_channel NOT IN ('email', 'whatsapp', 'instagram')
    OR v_kind IS NULL OR v_kind NOT IN ('offer', 'reply', 'reminder')
    OR v_body = '' OR char_length(v_body) > 8000 OR char_length(v_subject) > 200 THEN
    RAISE EXCEPTION 'b2b_invalid' USING ERRCODE = '22023';
  END IF;
  IF partner.do_not_contact THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'do_not_contact');
  END IF;
  UPDATE platform_private.b2b_messages AS m SET status = 'discarded', discard_reason = 'replaced'
  WHERE m.partner_id = p_partner_id AND m.status = 'draft';
  INSERT INTO platform_private.b2b_messages (organization_id, partner_id, channel, direction, kind, status, subject,
    body, author, author_membership_id)
  VALUES (p_organization_id, p_partner_id, v_channel, 'out', v_kind, 'draft',
    CASE WHEN v_channel = 'email' THEN v_subject END, v_body, p_author, p_membership_id)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('status', 'saved', 'messageId', v_id,
    'refusal', platform_private.b2b_refusal(p_organization_id, p_partner_id, v_channel, v_kind, v_id));
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Чтение: список по этапам и карточка. Ничего не пишут и не блокируют («Смотреть как»).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.b2b_board_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_today DATE := (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  RETURN jsonb_build_object(
    'newToday', platform_private.b2b_new_contacts(p_organization_id),
    'newLimit', COALESCE((SELECT s.daily_new_contact_limit FROM platform_private.b2b_settings AS s
      WHERE s.organization_id = p_organization_id), 10),
    'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'kind', p.kind, 'city', p.city, 'stage', p.stage, 'priority', p.priority,
        'doNotContact', p.do_not_contact,
        'pending', (SELECT m.status FROM platform_private.b2b_messages AS m
          WHERE m.partner_id = p.id AND m.status IN ('draft', 'approved') ORDER BY m.status = 'approved' DESC LIMIT 1),
        'awaitingUs', t.in_at IS NOT NULL AND (t.out_at IS NULL OR t.in_at > t.out_at),
        'reminderDue', p.next_reminder_on IS NOT NULL AND p.next_reminder_on <= v_today AND NOT p.do_not_contact
          AND p.stage NOT IN ('partner', 'declined') AND (t.in_at IS NULL OR t.in_at < t.out_at),
        -- Начало последнего сообщения и его время: строка списка читается как в мессенджере.
        'lastAt', GREATEST(t.in_at, t.out_at), 'lastFromUs', COALESCE(t.out_at > t.in_at, t.out_at IS NOT NULL),
        'lastText', left(regexp_replace(t.last_text, '\s+', ' ', 'g'), 160))
      ORDER BY array_position(ARRAY['high', 'normal', 'low'], p.priority), p.updated_at DESC, p.id)
      FROM (SELECT x.* FROM platform_private.b2b_partners AS x WHERE x.organization_id = p_organization_id
        ORDER BY x.updated_at DESC, x.id LIMIT 500) AS p
      CROSS JOIN LATERAL (SELECT max(h.at) FILTER (WHERE h.direction = 'in') AS in_at,
        max(h.at) FILTER (WHERE h.direction = 'out') AS out_at,
        (array_agg(h.body ORDER BY h.at DESC, h.message_id))[1] AS last_text
        FROM platform_private.b2b_thread(p_organization_id, p.id) AS h) AS t), '[]'::JSONB));
END
$$;

CREATE FUNCTION platform.b2b_partner_v1(p_organization_id UUID, p_partner_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_phone TEXT[];
  v_ig TEXT[];
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  SELECT p.* INTO partner FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id = p_partner_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'b2b_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT array_agg(k) FILTER (WHERE c.channel IN ('phone', 'whatsapp')), array_agg(k) FILTER (WHERE c.channel = 'instagram')
  INTO v_phone, v_ig
  FROM platform_private.b2b_partner_contacts AS c CROSS JOIN LATERAL unnest(c.match_keys) AS k
  WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id;
  RETURN jsonb_build_object(
    'partner', jsonb_build_object('id', partner.id, 'name', partner.name, 'kind', partner.kind, 'city', partner.city,
      'website', partner.website, 'summary', partner.summary, 'source', partner.source, 'sourceUrl', partner.source_url,
      'stage', partner.stage, 'priority', partner.priority, 'doNotContact', partner.do_not_contact,
      'doNotContactReason', partner.do_not_contact_reason, 'nextReminderOn', partner.next_reminder_on,
      'ownerName', (SELECT pr.display_name FROM platform.organization_memberships AS m
        JOIN platform.profiles AS pr ON pr.id = m.profile_id
        WHERE m.organization_id = p_organization_id AND m.id = partner.owner_membership_id)),
    'contacts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'channel', c.channel, 'value', c.value,
        'personName', c.person_name, 'roleTitle', c.role_title, 'sourceUrl', c.source_url) ORDER BY c.created_at, c.id)
      FROM platform_private.b2b_partner_contacts AS c
      WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id), '[]'::JSONB),
    'feed', COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.at, f.id) FROM (
      SELECT * FROM (
        SELECT m.id, COALESCE(m.sent_at, m.created_at) AS at, m.channel, m.direction, m.kind, m.status, m.subject, m.body,
          m.author, NULL::UUID AS "conversationId", NULL::TEXT AS "chatLabel"
        FROM platform_private.b2b_messages AS m
        WHERE m.organization_id = p_organization_id AND m.partner_id = p_partner_id
          AND m.status IN ('sent', 'received', 'noted') AND m.sent_via IS DISTINCT FROM 'inbox'
        UNION ALL
        SELECT t.message_id, t.at, t.channel, t.direction, NULL, NULL, NULL, t.body,
          CASE t.direction WHEN 'in' THEN 'partner' ELSE 'staff' END, t.conversation_id,
          platform_private.b2b_chat_label(p_organization_id, t.conversation_id)
        FROM platform_private.b2b_thread(p_organization_id, p_partner_id) AS t WHERE t.conversation_id IS NOT NULL
      ) AS both_sources ORDER BY at DESC, id DESC LIMIT 200) AS f), '[]'::JSONB),
    'pending', (SELECT jsonb_build_object('id', m.id, 'channel', m.channel, 'kind', m.kind, 'status', m.status,
        'subject', m.subject, 'body', m.body, 'author', m.author,
        'refusal', platform_private.b2b_refusal(p_organization_id, p_partner_id, m.channel, m.kind, m.id))
      FROM platform_private.b2b_messages AS m
      WHERE m.organization_id = p_organization_id AND m.partner_id = p_partner_id AND m.status IN ('draft', 'approved')
      ORDER BY m.status = 'approved' DESC LIMIT 1),
    'chats', COALESCE((SELECT jsonb_agg(jsonb_build_object('conversationId', c.id,
        'channel', CASE WHEN platform_private.wazzup_is_instagram_conversation(p_organization_id, c.id)
          THEN 'instagram' ELSE 'whatsapp' END,
        'label', platform_private.b2b_chat_label(p_organization_id, c.id),
        'linked', pc.partner_id IS NOT NULL, 'hasSalesLead', l.id IS NOT NULL, 'leadStage', l.stage_key,
        -- Привязан, но стал клиентским: его сообщений в ленте нет (b2b_partner_chat).
        'excluded', pc.partner_id IS NOT NULL AND NOT platform_private.b2b_partner_chat(p_organization_id, c.id),
        'lastInboundMessageId', last_in.id) ORDER BY (pc.partner_id IS NOT NULL) DESC, last_in.created_at DESC NULLS LAST, c.id)
      FROM platform_private.wazzup_chat_bindings AS b
      JOIN platform.communication_conversations AS c ON c.organization_id = b.organization_id AND c.id = b.conversation_id
      LEFT JOIN platform_private.b2b_partner_conversations AS pc
        ON pc.organization_id = b.organization_id AND pc.conversation_id = b.conversation_id
      LEFT JOIN platform.leads AS l ON l.organization_id = c.organization_id AND l.id = c.canonical_lead_id
        AND l.lifecycle_state = 'open'
      LEFT JOIN LATERAL (SELECT m.id, m.created_at FROM platform.communication_messages AS m
        WHERE m.organization_id = p_organization_id AND m.conversation_id = c.id AND m.direction = 'inbound'
        ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_in ON TRUE
      WHERE b.organization_id = p_organization_id AND (pc.partner_id = p_partner_id OR (pc.partner_id IS NULL
        AND (b.chat_digits = ANY (COALESCE(v_ig, ARRAY[]::TEXT[]))
          OR ('+' || b.chat_digits) = ANY (COALESCE(v_phone, ARRAY[]::TEXT[])))
        AND NOT platform_private.b2b_client_chat(b.organization_id, b.conversation_id)))), '[]'::JSONB),
    'log', COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.at DESC) FROM (
      SELECT a.action, a.created_at AS at, pr.display_name AS "actorName"
      FROM platform.audit_events AS a
      LEFT JOIN platform.profiles AS pr ON pr.id = a.actor_profile_id
      WHERE a.organization_id = p_organization_id AND a.resource_type = 'b2b_partner' AND a.resource_id = p_partner_id
      ORDER BY a.created_at DESC, a.id DESC LIMIT 30) AS e), '[]'::JSONB));
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Команды. Одна точка: строгий разбор, замок на организацию, повтор по request_id возвращает прежний ответ.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.b2b_command_v1(p_organization_id UUID, p_operation TEXT, p_payload JSONB, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  prior platform.audit_events%ROWTYPE;
  message platform_private.b2b_messages%ROWTYPE;
  partner platform_private.b2b_partners%ROWTYPE;
  v_allowed TEXT[];
  v_audit_request UUID;
  v_partner UUID;
  v_result JSONB;
  v_reason TEXT;
  v_body TEXT;
  v_conversation UUID;
  v_lead platform.leads%ROWTYPE;
  v_closed BOOLEAN := FALSE;
  v_today DATE := (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
BEGIN
  SELECT * INTO actor FROM platform_private.b2b_actor(p_organization_id);
  v_allowed := CASE p_operation
    WHEN 'partner.save' THEN ARRAY['partnerId', 'name', 'kind', 'city', 'website', 'summary', 'sourceUrl', 'priority', 'stage', 'contacts']
    WHEN 'contact.add' THEN ARRAY['partnerId', 'channel', 'value', 'personName', 'roleTitle', 'sourceUrl']
    WHEN 'contact.remove' THEN ARRAY['partnerId', 'contactId']
    WHEN 'draft.save' THEN ARRAY['partnerId', 'channel', 'kind', 'subject', 'body']
    WHEN 'draft.approve' THEN ARRAY['messageId']
    WHEN 'draft.discard' THEN ARRAY['messageId']
    WHEN 'message.sent' THEN ARRAY['messageId', 'via']
    WHEN 'reply.log' THEN ARRAY['partnerId', 'channel', 'body']
    WHEN 'note.add' THEN ARRAY['partnerId', 'body']
    WHEN 'stop.set' THEN ARRAY['partnerId']
    WHEN 'stop.clear' THEN ARRAY['partnerId']
    WHEN 'chat.claim' THEN ARRAY['partnerId', 'conversationId']
  END;
  IF v_allowed IS NULL OR p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS key WHERE key <> ALL (v_allowed)) THEN
    RAISE EXCEPTION 'b2b_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  v_audit_request := platform_private.p3c_request_child_id(p_request_id, 'b2b.command');
  SELECT a.* INTO prior FROM platform.audit_events AS a WHERE a.request_id = v_audit_request;
  IF FOUND THEN
    IF prior.organization_id IS DISTINCT FROM p_organization_id OR prior.after_state ->> 'operation' IS DISTINCT FROM p_operation
      OR prior.actor_membership_id IS DISTINCT FROM actor.membership_id THEN
      RAISE EXCEPTION 'b2b_request_conflict' USING ERRCODE = '22023';
    END IF;
    RETURN prior.after_state -> 'result';
  END IF;

  IF p_operation IN ('draft.approve', 'draft.discard', 'message.sent') THEN
    SELECT m.* INTO message FROM platform_private.b2b_messages AS m
    WHERE m.organization_id = p_organization_id AND m.id = (p_payload ->> 'messageId')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'b2b_not_found' USING ERRCODE = 'P0002'; END IF;
    v_partner := message.partner_id;
  ELSIF p_operation <> 'partner.save' THEN
    v_partner := (p_payload ->> 'partnerId')::UUID;
  END IF;
  IF p_operation <> 'partner.save' THEN
    SELECT p.* INTO partner FROM platform_private.b2b_partners AS p
    WHERE p.organization_id = p_organization_id AND p.id = v_partner FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'b2b_not_found' USING ERRCODE = 'P0002'; END IF;
    -- Под замком партнёра строка сообщения перечитывается: стоп мог прийти из чата только что.
    IF message.id IS NOT NULL THEN
      SELECT m.* INTO message FROM platform_private.b2b_messages AS m WHERE m.id = message.id;
    END IF;
  END IF;

  CASE p_operation
  WHEN 'partner.save' THEN
    v_result := platform_private.b2b_save_partner(p_organization_id, (p_payload ->> 'partnerId')::UUID, p_payload,
      'manual', actor.membership_id);
    v_partner := (v_result ->> 'partnerId')::UUID;
  WHEN 'contact.add' THEN
    v_partner := platform_private.b2b_add_contact(p_organization_id, partner.id, p_payload - 'partnerId');
    IF v_partner IS NULL THEN
      PERFORM platform_private.b2b_link_existing_chats(p_organization_id, partner.id);
      v_result := jsonb_build_object('status', 'saved', 'partnerId', partner.id);
    ELSE
      v_result := jsonb_build_object('status', 'duplicate', 'partnerId', v_partner);
    END IF;
    v_partner := partner.id;
  WHEN 'contact.remove' THEN
    DELETE FROM platform_private.b2b_partner_contacts AS c WHERE c.organization_id = p_organization_id
      AND c.partner_id = partner.id AND c.id = (p_payload ->> 'contactId')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'b2b_not_found' USING ERRCODE = 'P0002'; END IF;
    -- Чат, который больше не совпадает ни с одним контактом партнёра, отвязывается и остаётся в Inbox.
    DELETE FROM platform_private.b2b_partner_conversations AS pc USING platform_private.wazzup_chat_bindings AS b
    WHERE pc.organization_id = p_organization_id AND pc.partner_id = partner.id
      AND b.organization_id = pc.organization_id AND b.conversation_id = pc.conversation_id
      AND NOT platform_private.b2b_chat_matches(p_organization_id, partner.id, b.chat_digits);
    v_result := jsonb_build_object('status', 'removed', 'partnerId', partner.id);
  WHEN 'draft.save' THEN
    v_result := platform_private.b2b_save_draft(p_organization_id, partner.id, p_payload - 'partnerId', 'staff',
      actor.membership_id);
  WHEN 'draft.approve' THEN
    v_reason := platform_private.b2b_approve_message(p_organization_id, partner.id, message.id, actor.membership_id);
    v_result := CASE WHEN v_reason IS NULL THEN jsonb_build_object('status', 'approved', 'messageId', message.id)
      ELSE jsonb_build_object('status', 'refused', 'reason', v_reason) END;
  WHEN 'draft.discard' THEN
    IF message.status NOT IN ('draft', 'approved') THEN
      v_result := jsonb_build_object('status', 'refused', 'reason', 'not_draft');
    ELSE
      UPDATE platform_private.b2b_messages AS m SET status = 'discarded', discard_reason = 'manual' WHERE m.id = message.id;
      PERFORM platform_private.b2b_free_cold_slot(partner.id);
      v_result := jsonb_build_object('status', 'discarded');
    END IF;
  WHEN 'message.sent' THEN
    IF message.status <> 'approved' OR (p_payload ->> 'via') IS NULL OR p_payload ->> 'via' NOT IN ('manual', 'inbox') THEN
      v_result := jsonb_build_object('status', 'refused', 'reason', 'not_approved');
    ELSE
      UPDATE platform_private.b2b_partners AS p SET cold_contacted_on = v_today
      WHERE p.id = partner.id AND p.cold_contacted_on IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.partner_id = p.id AND m.status = 'sent');
      UPDATE platform_private.b2b_messages AS m SET status = 'sent', sent_at = clock_timestamp(),
        sent_via = p_payload ->> 'via' WHERE m.id = message.id;
      UPDATE platform_private.b2b_partners AS p SET
        stage = CASE WHEN p.stage IN ('found', 'qualified') THEN 'contacted' ELSE p.stage END,
        next_reminder_on = CASE WHEN p.do_not_contact OR message.channel <> 'email' THEN NULL
          WHEN (SELECT count(*) FROM platform_private.b2b_messages AS m WHERE m.partner_id = p.id AND m.kind = 'reminder'
            AND m.status = 'sent' AND m.sent_at > COALESCE((SELECT max(t.at) FROM platform_private.b2b_thread(p_organization_id, p.id)
              AS t WHERE t.direction = 'in'), '-infinity'::TIMESTAMPTZ)) >= 2 THEN NULL
          ELSE v_today + 4 END,
        updated_at = clock_timestamp()
      WHERE p.id = partner.id;
      v_result := jsonb_build_object('status', 'sent');
    END IF;
  WHEN 'reply.log' THEN
    v_body := btrim(COALESCE(p_payload ->> 'body', ''));
    IF v_body = '' OR char_length(v_body) > 8000 OR (p_payload ->> 'channel') IS NULL
      OR p_payload ->> 'channel' NOT IN ('email', 'whatsapp', 'instagram', 'phone') THEN
      RAISE EXCEPTION 'b2b_invalid' USING ERRCODE = '22023';
    END IF;
    INSERT INTO platform_private.b2b_messages (organization_id, partner_id, channel, direction, kind, status, body, author,
      author_membership_id)
    VALUES (p_organization_id, partner.id, p_payload ->> 'channel', 'in', 'reply', 'received', v_body, 'partner',
      actor.membership_id);
    PERFORM platform_private.b2b_after_inbound(p_organization_id, partner.id, v_body);
    v_result := jsonb_build_object('status', 'saved', 'stopped', (SELECT p.do_not_contact
      FROM platform_private.b2b_partners AS p WHERE p.id = partner.id));
  WHEN 'note.add' THEN
    v_body := btrim(COALESCE(p_payload ->> 'body', ''));
    IF v_body = '' OR char_length(v_body) > 8000 THEN RAISE EXCEPTION 'b2b_invalid' USING ERRCODE = '22023'; END IF;
    INSERT INTO platform_private.b2b_messages (organization_id, partner_id, channel, direction, kind, status, body, author,
      author_membership_id)
    VALUES (p_organization_id, partner.id, 'note', 'internal', 'note', 'noted', v_body, 'staff', actor.membership_id);
    UPDATE platform_private.b2b_partners AS p SET updated_at = clock_timestamp() WHERE p.id = partner.id;
    v_result := jsonb_build_object('status', 'saved');
  WHEN 'stop.set' THEN
    PERFORM platform_private.b2b_apply_stop(p_organization_id, partner.id, 'manual');
    v_result := jsonb_build_object('status', 'stopped');
  WHEN 'stop.clear' THEN
    UPDATE platform_private.b2b_partners AS p SET do_not_contact = FALSE, do_not_contact_reason = NULL,
      stop_cleared_at = clock_timestamp(), updated_at = clock_timestamp() WHERE p.id = partner.id;
    v_result := jsonb_build_object('status', 'cleared');
  WHEN 'chat.claim' THEN
    v_conversation := (p_payload ->> 'conversationId')::UUID;
    -- Отнести можно только чат с номера или ника из контактов этого партнёра и не занятый другим.
    IF NOT EXISTS (SELECT 1 FROM platform_private.wazzup_chat_bindings AS b
      WHERE b.organization_id = p_organization_id AND b.conversation_id = v_conversation
        AND platform_private.b2b_chat_matches(p_organization_id, partner.id, b.chat_digits))
      OR EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations AS pc
        WHERE pc.organization_id = p_organization_id AND pc.conversation_id = v_conversation AND pc.partner_id <> partner.id)
      OR platform_private.b2b_client_chat(p_organization_id, v_conversation) THEN
      RAISE EXCEPTION 'b2b_chat_not_matching' USING ERRCODE = '22023';
    END IF;
    INSERT INTO platform_private.b2b_partner_conversations (organization_id, conversation_id, partner_id, linked_by)
    VALUES (p_organization_id, v_conversation, partner.id, 'staff')
    ON CONFLICT (organization_id, conversation_id) DO UPDATE SET linked_by = 'staff';
    SELECT l.* INTO v_lead FROM platform.communication_conversations AS c
    JOIN platform.leads AS l ON l.organization_id = c.organization_id AND l.id = c.canonical_lead_id
    WHERE c.organization_id = p_organization_id AND c.id = v_conversation AND l.lifecycle_state = 'open';
    -- Нетронутый лид (первый этап) закрывается обычной командой; с лидом в работе решает человек в воронке.
    IF v_lead.id IS NOT NULL AND v_lead.stage_key = 'new' THEN
      BEGIN
        PERFORM platform.set_lead_closed_v1(p_organization_id, v_lead.id, v_lead.workflow_version, TRUE, 'other',
          'B2B-партнёр, не клиент', platform_private.p3c_request_child_id(p_request_id, 'b2b.lead.close'));
        v_closed := TRUE;
        INSERT INTO platform_private.b2b_closed_leads (organization_id, lead_id, partner_id)
        VALUES (p_organization_id, v_lead.id, partner.id)
        ON CONFLICT (organization_id, lead_id) DO UPDATE SET partner_id = EXCLUDED.partner_id, closed_at = clock_timestamp();
      EXCEPTION WHEN OTHERS THEN
        v_closed := FALSE;
      END;
    END IF;
    PERFORM platform_private.b2b_note_inbound(p_organization_id, v_conversation);
    v_result := jsonb_build_object('status', 'linked', 'leadClosed', v_closed,
      'leadKept', v_lead.id IS NOT NULL AND NOT v_closed);
  END CASE;

  -- Отказ и найденный дубль ничего не меняют: в журнал они не пишутся.
  IF v_partner IS NOT NULL AND v_result ->> 'status' NOT IN ('refused', 'duplicate') THEN
    PERFORM platform_private.b2b_audit(p_organization_id, actor.profile_id, actor.auth_user_id::TEXT, actor.membership_id,
      'b2b.' || p_operation, v_partner, jsonb_build_object('operation', p_operation, 'result', v_result), v_audit_request);
  END IF;
  RETURN v_result;
END
$$;

-- ---------------------------------------------------------------------------
-- 7. Партнёр не лид: правки в приёме сообщений и звонков и в отчётах. Каждая правка требует ровно одно совпадение.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.b2b_replace(p_signature TEXT, p_old TEXT, p_new TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT;
BEGIN
  body := pg_get_functiondef(p_signature::REGPROCEDURE);
  IF (length(body) - length(replace(body, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'b2b_anchor_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END
$$;

SELECT pg_temp.b2b_replace('platform_private.wazzup_auto_lead(uuid,uuid,uuid)',
  $old$  IF NOT FOUND OR bind.identity_state NOT IN ('new_client', 'matched_phone') THEN$old$,
  $new$  -- B2B: чат известного партнёра привязывается к нему и не становится лидом продаж. Сбой здесь не отменяет лид.
  BEGIN
    IF platform_private.b2b_auto_link_chat(p_organization_id, p_conversation_id) THEN
      RETURN;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'b2b_auto_link_failed sqlstate=%', SQLSTATE;
  END;
  IF NOT FOUND OR bind.identity_state NOT IN ('new_client', 'matched_phone') THEN$new$);

SELECT pg_temp.b2b_replace('platform_private.wazzup_project_one(uuid,uuid,uuid,uuid,boolean)',
  $old$    RETURN v_result;$old$,
  $new$    -- B2B: новое входящее в чате партнёра двигает этап и проверяет «не пишите».
    IF (v_result ->> 'newInbound')::BOOLEAN THEN
      BEGIN
        PERFORM platform_private.b2b_note_inbound(p_organization_id, (v_result ->> 'conversationId')::UUID,
          (v_result ->> 'messageId')::UUID);
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'b2b_note_inbound_failed sqlstate=%', SQLSTATE;
      END;
    END IF;
    RETURN v_result;$new$);

SELECT pg_temp.b2b_replace('platform_private.telephony_intake_decide(uuid,uuid)',
  $old$  IF c.match_state = 'unmatched' THEN$old$,
  $new$  -- B2B: звонок партнёра (не действующего клиента) не заводит лид и не тревожит продажи.
  IF platform_private.b2b_partner_call(p_org, c.client_phone, c.client_id) THEN
    RETURN 'skipped_phone';
  END IF;

  IF c.match_state = 'unmatched' THEN$new$);

SELECT pg_temp.b2b_replace('platform_private.telephony_automation_decide(uuid,uuid)',
  $old$  ELSIF c.direction = 'in' THEN$old$,
  $new$  ELSIF platform_private.b2b_partner_call(p_org, c.client_phone, c.client_id) THEN
    -- B2B: пропущенный или неотвеченный звонок партнёра задач продажам не ставит.
    RETURN 'nothing_to_do';
  ELSIF c.direction = 'in' THEN$new$);

SELECT pg_temp.b2b_replace('platform_private.marketing_cohort(uuid,date,date)',
  $old$AND l.source_key NOT IN ('admissions_direct','sales_report')$old$,
  $new$AND l.source_key NOT IN ('admissions_direct','sales_report')
      AND NOT platform_private.lead_is_partner(l.organization_id, l.id)$new$);

SELECT pg_temp.b2b_replace('platform.department_reports_v1(uuid,date,date,date)',
  $old$    WHERE l.organization_id = p_organization_id AND l.current_owner_membership_id IS NOT NULL$old$,
  $new$    WHERE l.organization_id = p_organization_id AND l.current_owner_membership_id IS NOT NULL
      AND NOT platform_private.lead_is_partner(l.organization_id, l.id)$new$);
SELECT pg_temp.b2b_replace('platform.department_reports_v1(uuid,date,date,date)',
  $old$  FROM platform.leads l WHERE l.organization_id = p_organization_id AND l.lifecycle_state = 'open';$old$,
  $new$  FROM platform.leads l WHERE l.organization_id = p_organization_id AND l.lifecycle_state = 'open'
    AND NOT platform_private.lead_is_partner(l.organization_id, l.id);$new$);

-- Чат партнёра не будит агентов продаж и не попадает в их список чатов (тот же предохранитель, что у тестовых лидов).
SELECT pg_temp.b2b_replace('platform.ai_agent_runtime_event_lead_is_test_v1(uuid,text,text)',
  $old$    WHERE cv.organization_id = p_organization_id AND cv.id = v_ref AND l.is_test);$old$,
  $new$    WHERE cv.organization_id = p_organization_id AND cv.id = v_ref AND l.is_test)
    OR platform_private.b2b_partner_chat(p_organization_id, v_ref);$new$);

SELECT pg_temp.b2b_replace('platform.ai_agent_tool_list_conversations_v1(uuid,text,jsonb)',
  $old$      AND (v_queue_enum IS NULL OR cv.queue::TEXT = v_queue_enum)$old$,
  $new$      AND (v_queue_enum IS NULL OR cv.queue::TEXT = v_queue_enum)
      AND NOT platform_private.b2b_partner_chat(cv.organization_id, cv.id)$new$);

SELECT pg_temp.b2b_replace('platform.ai_agent_tool_funnel_stats_v1(uuid,text,jsonb)',
  $old$      AND (l.created_at AT TIME ZONE 'Asia/Bishkek')::DATE BETWEEN v_from AND v_to$old$,
  $new$      AND NOT platform_private.lead_is_partner(l.organization_id, l.id)
      AND (l.created_at AT TIME ZONE 'Asia/Bishkek')::DATE BETWEEN v_from AND v_to$new$);

-- ---------------------------------------------------------------------------
-- 8. Права и самопроверка.
-- ---------------------------------------------------------------------------
DO $b2b_grants$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p
    WHERE p.pronamespace IN ('platform'::regnamespace, 'platform_private'::regnamespace)
      AND (p.proname LIKE 'b2b\_%' OR p.proname = 'lead_is_partner')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent',
      f.signature);
  END LOOP;
END
$b2b_grants$;
GRANT EXECUTE ON FUNCTION platform.b2b_board_v1(UUID), platform.b2b_partner_v1(UUID, UUID),
  platform.b2b_command_v1(UUID, TEXT, JSONB, UUID) TO authenticated;

DO $b2b_verify$
DECLARE f RECORD; t TEXT;
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.pronamespace = 'platform'::regnamespace AS exposed, p.prosecdef, p.proconfig, p.proacl
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace IN ('platform'::regnamespace, 'platform_private'::regnamespace)
      AND (p.proname LIKE 'b2b\_%' OR p.proname = 'lead_is_partner')
  LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE')
      OR has_function_privilege('service_role', f.oid, 'EXECUTE')
      OR EXISTS (SELECT 1 FROM aclexplode(f.proacl) a WHERE a.grantee = 0)
      OR has_function_privilege('authenticated', f.oid, 'EXECUTE') <> f.exposed
    THEN
      RAISE EXCEPTION 'b2b_verify_function: %', f.proname USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['platform_private.b2b_settings', 'platform_private.b2b_partners',
    'platform_private.b2b_partner_contacts', 'platform_private.b2b_messages', 'platform_private.b2b_partner_conversations',
    'platform_private.b2b_closed_leads']
  LOOP
    IF NOT (SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid = to_regclass(t))
      OR has_table_privilege('anon', t, 'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('authenticated', t, 'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('service_role', t, 'SELECT, INSERT, UPDATE, DELETE')
    THEN
      RAISE EXCEPTION 'b2b_verify_table: %', t USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$b2b_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
