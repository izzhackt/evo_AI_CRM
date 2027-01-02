-- Лид на этапе «Сотрудничество» — это и партнёр (план агентов 6.2 п. 1). Переход на этап в той же транзакции создаёт
-- карточку партнёра или связывает с существующей и открывает ей чаты этого лида. Лид остаётся в воронке; в колонке это
-- одна карточка. Ушёл с этапа или закрыт: чаты и карточка, созданная из этого лида, агенту закрываются сразу, потому что
-- всё считается по текущему этапу, а не копируется. Карточка, с которой никто ничего не делал, удаляется вместе с уходом
-- лида. Лиду клиента или его семьи карточка не заводится (её название — имя человека), а заведённая раньше закрывается
-- агенту, пока партнёрство не подтверждено.

BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';

DO $b2b_leads_guard$
BEGIN
  IF to_regclass('platform_private.b2b_partner_leads') IS NOT NULL THEN
    RAISE EXCEPTION 'b2b_partner_leads_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.b2b_funnel_v1(uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_tool_partner(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_partner_chat(uuid,uuid)') IS NULL
    OR to_regprocedure('platform.b2b_partner_v1(uuid,uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'b2b_partner_leads_dependency_missing' USING ERRCODE = '55000';
  END IF;
END
$b2b_leads_guard$;

-- ---------------------------------------------------------------------------
-- 1. Связь «лид — партнёр». Строка живёт и после ухода лида с этапа: по ней видно, что чат этого лида больше не открыт.
-- created_partner — карточку завели из этого лида. Контакт, взятый у лида, помнит его (lead_id): такой контакт не
-- уводит будущие сообщения и звонки от продаж.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.b2b_partner_leads (
  organization_id UUID NOT NULL,
  lead_id UUID NOT NULL,
  partner_id UUID NOT NULL,
  created_partner BOOLEAN NOT NULL,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, lead_id),
  CONSTRAINT b2b_partner_leads_partner_fkey FOREIGN KEY (organization_id, partner_id)
    REFERENCES platform_private.b2b_partners(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT b2b_partner_leads_lead_fkey FOREIGN KEY (organization_id, lead_id)
    REFERENCES platform.leads(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX b2b_partner_leads_partner_idx ON platform_private.b2b_partner_leads (organization_id, partner_id);
ALTER TABLE platform_private.b2b_partner_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_partner_leads FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.b2b_partner_leads FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin,
  evo_ai_agent;

ALTER TABLE platform_private.b2b_partner_contacts ADD COLUMN lead_id UUID;
ALTER TABLE platform_private.b2b_partner_conversations DROP CONSTRAINT b2b_partner_conversations_linked_by_check;
ALTER TABLE platform_private.b2b_partner_conversations ADD CONSTRAINT b2b_partner_conversations_linked_by_check
  CHECK (linked_by IN ('auto', 'staff', 'stage'));

-- ---------------------------------------------------------------------------
-- 2. Кто сейчас открыт.
-- ---------------------------------------------------------------------------
-- Карточка, заведённая из воронки, уходит вместе со своими лидами: без лида на этапе её нет ни в колонке, ни у агента.
-- Подтверждённое человеком партнёрство (этап «partner») остаётся.
CREATE FUNCTION platform_private.b2b_partner_hidden(p_organization_id UUID, p_partner_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.b2b_partner_leads AS x
      WHERE x.organization_id = p_organization_id AND x.partner_id = p_partner_id AND x.created_partner)
    AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_leads AS x
      JOIN platform.leads AS l ON l.organization_id = x.organization_id AND l.id = x.lead_id
      WHERE x.organization_id = p_organization_id AND x.partner_id = p_partner_id
        AND l.lifecycle_state = 'open' AND l.stage_key = 'partnership')
    AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partners AS p
      WHERE p.organization_id = p_organization_id AND p.id = p_partner_id AND p.stage = 'partner')
$$;

-- Чем партнёр-лид достижим: номера и ники его чатов, затем телефон и почта клиента. Неоднозначный номер (несколько
-- клиентов) не берётся.
CREATE FUNCTION platform_private.b2b_lead_contacts(p_organization_id UUID, p_lead_id UUID)
RETURNS TABLE(place INTEGER, channel TEXT, family TEXT, value TEXT, keys TEXT[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT x.place, x.channel, CASE WHEN x.channel IN ('phone', 'whatsapp') THEN 'phone' ELSE x.channel END, x.value,
    platform_private.b2b_contact_keys(x.channel, x.value)
  FROM (
    SELECT 1 AS place, CASE WHEN b.chat_digits LIKE 'ig:%' THEN 'instagram' ELSE 'whatsapp' END AS channel,
      CASE WHEN b.chat_digits LIKE 'ig:%' THEN '@' || substr(b.chat_digits, 4) ELSE '+' || b.chat_digits END AS value
    FROM platform.communication_conversations AS c
    JOIN platform_private.wazzup_chat_bindings AS b ON b.organization_id = c.organization_id AND b.conversation_id = c.id
    WHERE c.organization_id = p_organization_id AND c.canonical_lead_id = p_lead_id AND b.identity_state <> 'ambiguous'
    UNION ALL
    SELECT 2, 'phone', k.normalized_phone FROM platform.leads AS l
    JOIN platform.clients AS k ON k.organization_id = l.organization_id AND k.id = l.client_id
    WHERE l.organization_id = p_organization_id AND l.id = p_lead_id AND k.normalized_phone IS NOT NULL
    UNION ALL
    SELECT 3, 'email', k.normalized_email FROM platform.leads AS l
    JOIN platform.clients AS k ON k.organization_id = l.organization_id AND k.id = l.client_id
    WHERE l.organization_id = p_organization_id AND l.id = p_lead_id AND k.normalized_email IS NOT NULL
  ) AS x
  WHERE cardinality(platform_private.b2b_contact_keys(x.channel, x.value)) > 0
$$;

-- Что записано о клиентах и их семьях свободным текстом, мимо их карточки: анкета дела (ученик, родители, экстренный
-- контакт), отчёт продаж (покупатель, «Родители», телефон родителя), «Родители» и «Доп. телефоны» в карточке лида
-- клиента. Одной строкой: каждое значение и следом его цифры. Список партнёров читает её один раз на все карточки.
CREATE FUNCTION platform_private.b2b_recorded_text(p_organization_id UUID)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(string_agg(lower(v.value) || E'\n' || regexp_replace(v.value, '[^0-9]', '', 'g'), E'\n'), '') FROM (
      SELECT f.value FROM platform.student_profile_fields AS f
      WHERE f.organization_id = p_organization_id AND f.field_key IN ('father_mobile_phone', 'mother_mobile_phone',
        'emergency_contact_phone_email', 'father_personal_email', 'father_work_email', 'mother_personal_email',
        'mother_work_email', 'mobile_phone', 'whatsapp_telegram', 'student_email')
      UNION ALL
      SELECT w.value FROM platform_private.sales_register AS r
      CROSS JOIN LATERAL (VALUES (r.fields ->> 'phone'), (r.parent_phone), (r.parent_name)) AS w(value)
      WHERE r.organization_id = p_organization_id AND NOT r.archived
      UNION ALL
      SELECT w.value FROM platform_private.lead_sale_conditions AS sc
      JOIN platform.leads AS g ON g.organization_id = sc.organization_id AND g.id = sc.lead_id
      CROSS JOIN LATERAL (VALUES (sc.fields ->> 'student_parents'), (sc.fields ->> 'student_phones')) AS w(value)
      WHERE sc.organization_id = p_organization_id AND w.value <> ''
        AND (g.lifecycle_state = 'converted' OR EXISTS (SELECT 1 FROM platform.student_cases AS s
          WHERE s.organization_id = g.organization_id AND s.canonical_client_id = g.client_id AND s.state <> 'closed'))
  ) AS v WHERE v.value <> ''
$$;

-- Номер или почта лида есть в этом тексте: сверяются последние 9 цифр номера и почта целиком, как часть строки.
CREATE FUNCTION platform_private.b2b_recorded_client(p_organization_id UUID, p_lead_id UUID, p_recorded TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.b2b_lead_contacts(p_organization_id, p_lead_id) AS c,
      unnest(c.keys) AS k(key)
    WHERE CASE c.family
      WHEN 'email' THEN position(k.key IN p_recorded) > 0
      WHEN 'phone' THEN length(regexp_replace(k.key, '[^0-9]', '', 'g')) >= 9
        AND position(right(regexp_replace(k.key, '[^0-9]', '', 'g'), 9) IN p_recorded) > 0
      ELSE FALSE END)
$$;

-- Лид человека, который уже ученик или клиент с продажей, или его семьи: клиентский чат этого лида; сам клиент лида;
-- клиент с любым номером или почтой, которые лид отдал бы карточке (номер чата, телефон, почта), — номера во всех
-- написаниях и по номерам чатов клиента (пишет он не всегда с номера из карточки); человек со строкой в отчёте продаж,
-- в том числе связанной с другим его лидом; номер или почта из анкеты, отчёта и карточки клиента (b2b_recorded_client).
-- Такому партнёр из воронки не открывает ни чатов, ни номера, ни почты.
CREATE FUNCTION platform_private.b2b_client_lead(p_organization_id UUID, p_lead_id UUID, p_recorded TEXT DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform.communication_conversations AS c
      WHERE c.organization_id = p_organization_id AND c.canonical_lead_id = p_lead_id
        AND platform_private.b2b_client_chat(c.organization_id, c.id))
    OR platform_private.b2b_recorded_client(p_organization_id, p_lead_id,
      COALESCE(p_recorded, platform_private.b2b_recorded_text(p_organization_id)))
    OR EXISTS (WITH x AS MATERIALIZED (SELECT * FROM platform_private.b2b_lead_contacts(p_organization_id, p_lead_id))
      SELECT 1 FROM (
        SELECT l.client_id AS id FROM platform.leads AS l
        WHERE l.organization_id = p_organization_id AND l.id = p_lead_id
        UNION ALL
        SELECT k.id FROM x JOIN platform.clients AS k
          ON k.organization_id = p_organization_id AND k.normalized_phone = ANY (x.keys)
        WHERE x.family = 'phone'
        UNION ALL
        SELECT k.id FROM x JOIN platform.clients AS k
          ON k.organization_id = p_organization_id AND k.normalized_email = ANY (x.keys)
        WHERE x.family = 'email'
        UNION ALL
        SELECT t.canonical_client_id FROM x
        JOIN platform_private.wazzup_channels AS w ON w.organization_id = p_organization_id
        JOIN platform_private.wazzup_chat_bindings AS b ON b.organization_id = w.organization_id
          AND b.channel_id = w.channel_id
          AND b.chat_digits = ANY (ARRAY(SELECT ltrim(k.key, '+') FROM unnest(x.keys) AS k(key)))
        JOIN platform.communication_conversations AS t ON t.organization_id = b.organization_id AND t.id = b.conversation_id
        WHERE x.family = 'phone') AS person
      WHERE EXISTS (SELECT 1 FROM platform.student_cases AS s WHERE s.organization_id = p_organization_id
          AND s.canonical_client_id = person.id AND s.state <> 'closed')
        OR EXISTS (SELECT 1 FROM platform.leads AS w WHERE w.organization_id = p_organization_id
          AND w.client_id = person.id AND w.lifecycle_state = 'converted')
        OR EXISTS (SELECT 1 FROM platform_private.sales_register AS r
          LEFT JOIN platform.leads AS g ON g.organization_id = r.organization_id AND g.id = r.linked_lead_id
          WHERE r.organization_id = p_organization_id AND NOT r.archived AND person.id IN (r.client_id, g.client_id)))
$$;

-- Что закрыто агенту: скрытая карточка и карточка из воронки, чей человек уже клиент или его семья, — пока человек не
-- подтвердил партнёрство (этап «partner»). Её название — имя клиента.
CREATE FUNCTION platform_private.b2b_agent_hidden(p_organization_id UUID, p_partner_id UUID, p_recorded TEXT DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.b2b_partner_hidden(p_organization_id, p_partner_id)
    OR EXISTS (SELECT 1 FROM platform_private.b2b_partner_leads AS x
      JOIN platform_private.b2b_partners AS p ON p.organization_id = x.organization_id AND p.id = x.partner_id
      WHERE x.organization_id = p_organization_id AND x.partner_id = p_partner_id AND x.created_partner
        AND p.stage <> 'partner' AND platform_private.b2b_client_lead(x.organization_id, x.lead_id, p_recorded))
$$;

-- Лид этого чата, побывавший в «Сотрудничестве», открывает чат, только пока он там. Чат, привязанный по этапу или
-- автоматически при открытом лиде, виден лишь с таким лидом того же партнёра. Чат клиента или его семьи — по лиду или по
-- номеру, взятому у такого лида, — сам не открывается: ни по этапу, ни автоматически (только «Это партнёр» человека).
CREATE OR REPLACE FUNCTION platform_private.b2b_partner_chat(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations AS pc
    JOIN platform.communication_conversations AS c ON c.organization_id = pc.organization_id AND c.id = pc.conversation_id
    LEFT JOIN LATERAL (SELECT x.partner_id, l.lifecycle_state = 'open' AND l.stage_key = 'partnership' AS active
      FROM platform_private.b2b_partner_leads AS x
      JOIN platform.leads AS l ON l.organization_id = x.organization_id AND l.id = x.lead_id
      WHERE x.organization_id = c.organization_id AND x.lead_id = c.canonical_lead_id) AS stage_lead ON TRUE
    WHERE pc.organization_id = p_organization_id AND pc.conversation_id = p_conversation_id
      AND NOT platform_private.b2b_client_chat(pc.organization_id, pc.conversation_id)
      AND stage_lead.active IS NOT FALSE
      AND CASE pc.linked_by
        WHEN 'staff' THEN TRUE
        WHEN 'stage' THEN stage_lead.partner_id = pc.partner_id
          AND NOT platform_private.b2b_client_lead(c.organization_id, c.canonical_lead_id)
        ELSE (c.canonical_lead_id IS NULL
            OR NOT platform_private.b2b_client_lead(c.organization_id, c.canonical_lead_id))
          AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_chat_bindings AS w
            JOIN platform_private.b2b_partner_contacts AS k ON k.organization_id = w.organization_id
              AND k.partner_id = pc.partner_id AND k.match_keys && ARRAY[w.chat_digits, '+' || w.chat_digits]
            WHERE w.organization_id = pc.organization_id AND w.conversation_id = pc.conversation_id AND k.lead_id IS NOT NULL
              AND platform_private.b2b_client_lead(k.organization_id, k.lead_id))
          AND (stage_lead.partner_id = pc.partner_id OR NOT EXISTS (SELECT 1 FROM platform.leads AS l
            WHERE l.organization_id = c.organization_id AND l.client_id = c.canonical_client_id
              AND l.lifecycle_state = 'open'))
      END)
$$;

-- Карточка по ошибке: лида перетащили и вернули, а с самой карточкой никто ничего не делал (в журнале только перевод,
-- писем нет, стопа нет). Такая удаляется вместе с уходом лида: невидимая карточка занимала бы номер и название.
CREATE FUNCTION platform_private.b2b_partner_untouched(p_organization_id UUID, p_partner_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.b2b_partner_hidden(p_organization_id, p_partner_id)
    AND EXISTS (SELECT 1 FROM platform_private.b2b_partners AS p WHERE p.organization_id = p_organization_id
      AND p.id = p_partner_id AND NOT p.do_not_contact)
    AND NOT EXISTS (SELECT 1 FROM platform.audit_events AS a WHERE a.organization_id = p_organization_id
      AND a.resource_type = 'b2b_partner' AND a.resource_id = p_partner_id
      AND a.action NOT IN ('b2b.lead.add', 'b2b.lead.link'))
    AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.partner_id = p_partner_id)
    AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_closed_leads AS k
      WHERE k.organization_id = p_organization_id AND k.partner_id = p_partner_id)
$$;

-- Чей номер или ник уводит новый чат и звонок от продаж: контакт, взятый у лида из воронки, — только после того как
-- человек подтвердил партнёрство, и если тот лид не клиент и не семья.
CREATE FUNCTION platform_private.b2b_diverting_partner(p_organization_id UUID, p_family TEXT, p_keys TEXT[])
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.partner_id FROM platform_private.b2b_partner_contacts AS c
  JOIN platform_private.b2b_partners AS p ON p.organization_id = c.organization_id AND p.id = c.partner_id
  WHERE c.organization_id = p_organization_id AND c.match_keys && p_keys
    AND CASE p_family WHEN 'phone' THEN c.channel IN ('phone', 'whatsapp') ELSE c.channel = p_family END
    AND (c.lead_id IS NULL
      OR (p.stage = 'partner' AND NOT platform_private.b2b_client_lead(c.organization_id, c.lead_id)))
  ORDER BY c.created_at, c.id LIMIT 1
$$;

CREATE OR REPLACE FUNCTION platform_private.b2b_phone_partner(p_organization_id UUID, p_phone TEXT)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.b2b_diverting_partner(p_organization_id, 'phone',
    platform_private.person_phone_match_keys(p_phone))
$$;

-- ---------------------------------------------------------------------------
-- 3. Переход на этап.
-- ---------------------------------------------------------------------------
-- Контакт, взятый у лида, открыт, пока на этапе есть не клиентский лид этой карточки с тем же номером или почтой:
-- исправленный в лиде адрес прежний закрывает.
CREATE FUNCTION platform_private.b2b_contact_open(p_organization_id UUID, p_partner_id UUID, p_from_lead BOOLEAN,
  p_keys TEXT[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT p_from_lead OR EXISTS (SELECT 1 FROM platform_private.b2b_partner_leads AS x
    JOIN platform.leads AS l ON l.organization_id = x.organization_id AND l.id = x.lead_id
    WHERE x.organization_id = p_organization_id AND x.partner_id = p_partner_id
      AND l.lifecycle_state = 'open' AND l.stage_key = 'partnership'
      AND EXISTS (SELECT 1 FROM platform_private.b2b_lead_contacts(p_organization_id, x.lead_id) AS k
        WHERE k.keys && p_keys)
      AND NOT platform_private.b2b_client_lead(x.organization_id, x.lead_id))
$$;

-- Адреса почты, письма с которых открыты агенту; по ним же подключение Gmail выбирает, что читать (имя и форма
-- согласованы с той веткой, её простое правило это заменяет). Занесённые людьми — всегда; взятые у лида и найденные
-- агентом в интернете — только пока открывает лид на этапе.
CREATE OR REPLACE FUNCTION platform_private.b2b_allowed_emails(p_organization_id UUID)
RETURNS TABLE(address TEXT, partner_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT ON (lower(btrim(c.value))) lower(btrim(c.value)), c.partner_id
  FROM platform_private.b2b_partner_contacts AS c
  WHERE c.organization_id = p_organization_id AND c.channel = 'email'
    AND platform_private.b2b_contact_open(c.organization_id, c.partner_id, c.added_by_agent OR c.lead_id IS NOT NULL,
      c.match_keys)
  ORDER BY lower(btrim(c.value)), c.created_at, c.id
$$;

-- Правило стопа 514, разделённое на две функции. Прямой отказ от переписки («больше не пишите», «прошу не звонить»,
-- «отпишите меня») — единственное, что действует в переписке продаж: «не звоните, я на уроке» оттуда партнёра не закрывает.
CREATE FUNCTION platform_private.b2b_is_firm_stop(p_text TEXT) RETURNS BOOLEAN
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
  FROM (SELECT translate(lower(COALESCE(p_text, '')), 'ё', 'е') AS text) AS t
$$;

CREATE OR REPLACE FUNCTION platform_private.b2b_is_stop_message(p_text TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.b2b_is_firm_stop(p_text)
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

-- Чаты лида открываются его партнёру, если лид не клиент и не семья клиента, а чат не занят другим партнёром. История такого чата — разговор
-- продаж: из неё действует только прямой отказ, а «не звоните, я на уроке» партнёра «Не писать» не делает.
CREATE FUNCTION platform_private.b2b_link_lead_chats(p_organization_id UUID, p_lead_id UUID, p_partner_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_conversation UUID;
BEGIN
  FOR v_conversation IN
    INSERT INTO platform_private.b2b_partner_conversations (organization_id, conversation_id, partner_id, linked_by)
    SELECT c.organization_id, c.id, p_partner_id, 'stage'
    FROM platform.communication_conversations AS c
    JOIN platform_private.wazzup_chat_bindings AS b ON b.organization_id = c.organization_id AND b.conversation_id = c.id
    WHERE c.organization_id = p_organization_id AND c.canonical_lead_id = p_lead_id AND b.identity_state <> 'ambiguous'
      AND NOT platform_private.b2b_client_lead(p_organization_id, p_lead_id)
    ON CONFLICT (organization_id, conversation_id) DO NOTHING
    RETURNING conversation_id
  LOOP
    IF EXISTS (SELECT 1 FROM platform.communication_messages AS m
      JOIN platform_private.b2b_partners AS p ON p.organization_id = m.organization_id AND p.id = p_partner_id
      WHERE m.organization_id = p_organization_id AND m.conversation_id = v_conversation AND m.direction = 'inbound'
        AND (p.stop_cleared_at IS NULL OR m.created_at > p.stop_cleared_at)
        AND platform_private.b2b_is_firm_stop(m.body_text)) THEN
      PERFORM platform_private.b2b_apply_stop(p_organization_id, p_partner_id, 'asked');
      PERFORM platform_private.b2b_audit(p_organization_id, NULL, 'service:b2b', NULL, 'b2b.lead.stop', p_partner_id,
        jsonb_build_object('conversationId', v_conversation), gen_random_uuid());
    END IF;
    IF platform_private.b2b_partner_chat(p_organization_id, v_conversation) AND EXISTS (SELECT 1
      FROM platform.communication_messages AS m WHERE m.organization_id = p_organization_id
        AND m.conversation_id = v_conversation AND m.direction = 'inbound') THEN
      PERFORM platform_private.b2b_after_inbound(p_organization_id, p_partner_id, '');
    END IF;
  END LOOP;
END
$$;

CREATE FUNCTION platform_private.b2b_link_lead_partner(p_organization_id UUID, p_lead_id UUID)
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_partner UUID;
  v_created BOOLEAN := FALSE;
  v_client TEXT;
  v_base TEXT;
  v_name TEXT;
  v_number INTEGER := 1;
  v_contact RECORD;
  v_actor RECORD;
BEGIN
  -- Тот же замок, что у команд «Партнёров»: два перевода разом не заводят две одинаковые карточки.
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  SELECT btrim(regexp_replace(k.display_name, '\s+', ' ', 'g')) INTO v_client
  FROM platform.leads AS l JOIN platform.clients AS k ON k.organization_id = l.organization_id AND k.id = l.client_id
  WHERE l.organization_id = p_organization_id AND l.id = p_lead_id
    AND l.lifecycle_state = 'open' AND l.stage_key = 'partnership';
  IF NOT FOUND THEN RETURN; END IF;
  SELECT x.partner_id INTO v_partner FROM platform_private.b2b_partner_leads AS x
  WHERE x.organization_id = p_organization_id AND x.lead_id = p_lead_id;
  IF v_partner IS NULL THEN
    -- Уже привязанный чат лида, затем контакт: номер, ник или почта. По названию не связываем: одноимённые организации
    -- в разных городах есть, а ошибка отдала бы агенту чужую переписку под этой карточкой.
    SELECT pc.partner_id INTO v_partner FROM platform.communication_conversations AS c
    JOIN platform_private.b2b_partner_conversations AS pc
      ON pc.organization_id = c.organization_id AND pc.conversation_id = c.id
    WHERE c.organization_id = p_organization_id AND c.canonical_lead_id = p_lead_id
    ORDER BY pc.linked_at, pc.conversation_id LIMIT 1;
    IF v_partner IS NULL THEN
      SELECT platform_private.b2b_partner_by_keys(p_organization_id, x.family, x.keys) INTO v_partner
      FROM platform_private.b2b_lead_contacts(p_organization_id, p_lead_id) AS x
      WHERE platform_private.b2b_partner_by_keys(p_organization_id, x.family, x.keys) IS NOT NULL
      ORDER BY x.place LIMIT 1;
    END IF;
    IF v_partner IS NULL THEN
      -- Клиенту или его семье карточка не заводится: её названием стало бы имя человека, и агент прочитал бы его.
      -- С уже существующей организацией такой лид связывается (выше), но номера, почты и чатов ей не даёт.
      IF platform_private.b2b_client_lead(p_organization_id, p_lead_id) THEN RETURN; END IF;
      -- Такое название уже есть (в любом городе: у новой карточки города нет, и сохранение сочло бы их дублями) —
      -- новая карточка получает номер.
      v_base := CASE WHEN platform_private.b2b_name_key(v_client) = '' THEN 'Партнёр из воронки'
        ELSE left(v_client, 190) END;
      v_name := v_base;
      WHILE EXISTS (SELECT 1 FROM platform_private.b2b_partners AS p WHERE p.organization_id = p_organization_id
        AND p.name_key = platform_private.b2b_name_key(v_name)) LOOP
        v_number := v_number + 1;
        v_name := v_base || ' (' || v_number || ')';
      END LOOP;
      INSERT INTO platform_private.b2b_partners (organization_id, name, name_key, kind, stage, source)
      VALUES (p_organization_id, v_name, platform_private.b2b_name_key(v_name), 'other', 'talks',
        CASE WHEN EXISTS (SELECT 1 FROM platform.communication_conversations AS c WHERE
          c.organization_id = p_organization_id AND c.canonical_lead_id = p_lead_id) THEN 'inbound_chat' ELSE 'manual' END)
      RETURNING id INTO v_partner;
      v_created := TRUE;
    END IF;
    INSERT INTO platform_private.b2b_partner_leads (organization_id, lead_id, partner_id, created_partner)
    VALUES (p_organization_id, p_lead_id, v_partner, v_created);
    SELECT a.profile_id, a.auth_user_id, a.membership_id INTO v_actor FROM platform.current_actor_authority() AS a
    WHERE a.organization_id = p_organization_id;
    PERFORM platform_private.b2b_audit(p_organization_id, v_actor.profile_id,
      COALESCE(v_actor.auth_user_id::TEXT, 'service:b2b'), v_actor.membership_id,
      CASE WHEN v_created THEN 'b2b.lead.add' ELSE 'b2b.lead.link' END, v_partner,
      jsonb_build_object('leadId', p_lead_id), gen_random_uuid());
  END IF;
  -- Контакт лида дописывается, только если он ничей (чужой партнёр его не получает) и лид не клиент и не семья.
  FOR v_contact IN SELECT * FROM platform_private.b2b_lead_contacts(p_organization_id, p_lead_id) AS x
    WHERE NOT platform_private.b2b_client_lead(p_organization_id, p_lead_id) ORDER BY x.place LOOP
    IF platform_private.b2b_partner_by_keys(p_organization_id, v_contact.family, v_contact.keys) IS NULL THEN
      INSERT INTO platform_private.b2b_partner_contacts (organization_id, partner_id, channel, value, match_keys,
        person_name, lead_id)
      VALUES (p_organization_id, v_partner, v_contact.channel, v_contact.value, v_contact.keys,
        NULLIF(left(v_client, 120), ''), p_lead_id);
    END IF;
  END LOOP;
  PERFORM platform_private.b2b_link_lead_chats(p_organization_id, p_lead_id, v_partner);
END
$$;

-- Перевод лида не должен падать из-за «Партнёров» (замок «Это партнёр», гонка с заметкой агента): сбой пишется в журнал
-- базы, связь появится при следующем переводе. Доступ агента от этого не зависит: он считается по этапу лида.
CREATE FUNCTION platform_private.b2b_lead_entered_partnership() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  BEGIN
    PERFORM platform_private.b2b_link_lead_partner(NEW.organization_id, NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'b2b_lead_link_failed sqlstate=%', SQLSTATE;
  END;
  RETURN NULL;
END
$$;

CREATE TRIGGER leads_b2b_partnership AFTER UPDATE OF stage_key, lifecycle_state ON platform.leads
  FOR EACH ROW WHEN (NEW.stage_key = 'partnership' AND NEW.lifecycle_state = 'open'
    AND (OLD.stage_key IS DISTINCT FROM NEW.stage_key OR OLD.lifecycle_state IS DISTINCT FROM NEW.lifecycle_state))
  EXECUTE FUNCTION platform_private.b2b_lead_entered_partnership();

-- Ушёл с этапа: нетронутая карточка, заведённая из этого лида, удаляется вместе с его контактами и привязками чатов.
CREATE FUNCTION platform_private.b2b_lead_left_partnership() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_partner UUID; v_actor RECORD;
BEGIN
  BEGIN
    SELECT x.partner_id INTO v_partner FROM platform_private.b2b_partner_leads AS x
    WHERE x.organization_id = NEW.organization_id AND x.lead_id = NEW.id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || NEW.organization_id::TEXT, 0));
    IF NOT platform_private.b2b_partner_untouched(NEW.organization_id, v_partner) THEN RETURN NULL; END IF;
    DELETE FROM platform_private.b2b_partner_conversations AS pc
    WHERE pc.organization_id = NEW.organization_id AND pc.partner_id = v_partner;
    DELETE FROM platform_private.b2b_partner_contacts AS c
    WHERE c.organization_id = NEW.organization_id AND c.partner_id = v_partner;
    DELETE FROM platform_private.b2b_partner_leads AS x
    WHERE x.organization_id = NEW.organization_id AND x.partner_id = v_partner;
    DELETE FROM platform_private.b2b_partners AS p WHERE p.organization_id = NEW.organization_id AND p.id = v_partner;
    SELECT a.profile_id, a.auth_user_id, a.membership_id INTO v_actor FROM platform.current_actor_authority() AS a
    WHERE a.organization_id = NEW.organization_id;
    PERFORM platform_private.b2b_audit(NEW.organization_id, v_actor.profile_id,
      COALESCE(v_actor.auth_user_id::TEXT, 'service:b2b'), v_actor.membership_id, 'b2b.lead.remove', v_partner,
      jsonb_build_object('leadId', NEW.id), gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'b2b_lead_unlink_failed sqlstate=%', SQLSTATE;
  END;
  RETURN NULL;
END
$$;

CREATE TRIGGER leads_b2b_left_partnership AFTER UPDATE OF stage_key, lifecycle_state ON platform.leads
  FOR EACH ROW WHEN (OLD.stage_key = 'partnership' AND OLD.lifecycle_state = 'open'
    AND (NEW.stage_key IS DISTINCT FROM 'partnership' OR NEW.lifecycle_state IS DISTINCT FROM 'open'))
  EXECUTE FUNCTION platform_private.b2b_lead_left_partnership();

-- ---------------------------------------------------------------------------
-- 4. Правки в уже принятом. Каждая требует ровно одно совпадение.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.b2b_leads_replace(p_signature TEXT, p_old TEXT, p_new TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT;
BEGIN
  body := pg_get_functiondef(p_signature::REGPROCEDURE);
  IF (length(body) - length(replace(body, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'b2b_partner_leads_anchor_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END
$$;

-- Новый чат лида, уже связанного с партнёром, сразу открывается ему (лид остаётся за продажами); чужой номер из
-- воронки новый чат не уводит.
SELECT pg_temp.b2b_leads_replace('platform_private.b2b_auto_link_chat(uuid,uuid)',
  $old$  IF NOT FOUND OR conv.canonical_lead_id IS NOT NULL THEN RETURN FALSE; END IF;$old$,
  $new$  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF conv.canonical_lead_id IS NOT NULL THEN
    SELECT x.partner_id INTO v_partner FROM platform_private.b2b_partner_leads AS x
    WHERE x.organization_id = p_organization_id AND x.lead_id = conv.canonical_lead_id;
    IF v_partner IS NOT NULL THEN
      PERFORM platform_private.b2b_link_lead_chats(p_organization_id, conv.canonical_lead_id, v_partner);
    END IF;
    RETURN FALSE;
  END IF;$new$);
SELECT pg_temp.b2b_leads_replace('platform_private.b2b_auto_link_chat(uuid,uuid)',
  $old$    THEN platform_private.b2b_partner_by_keys(p_organization_id, 'instagram', ARRAY[bind.chat_digits])
    ELSE platform_private.b2b_partner_by_keys(p_organization_id, 'phone',$old$,
  $new$    THEN platform_private.b2b_diverting_partner(p_organization_id, 'instagram', ARRAY[bind.chat_digits])
    ELSE platform_private.b2b_diverting_partner(p_organization_id, 'phone',$new$);
SELECT pg_temp.b2b_leads_replace('platform_private.b2b_link_existing_chats(uuid,uuid)',
  $old$AND c.partner_id = p_partner_id AND NOT c.added_by_agent;$old$,
  $new$AND c.partner_id = p_partner_id AND NOT c.added_by_agent AND (c.lead_id IS NULL OR (
    NOT platform_private.b2b_client_lead(c.organization_id, c.lead_id) AND EXISTS (
    SELECT 1 FROM platform_private.b2b_partners AS p WHERE p.id = p_partner_id AND p.stage = 'partner')));$new$);
-- Новый чат клиента с несколькими открытыми лидами получает лида только здесь, после привязки по номеру, и больше сюда
-- не возвращается: если этот лид уже связан с партнёром, чат открывается ему тут же. Сбой здесь не отменяет лид.
SELECT pg_temp.b2b_leads_replace('platform_private.wazzup_auto_lead(uuid,uuid,uuid)',
  $old$  UPDATE platform.communication_conversations c SET canonical_lead_id = v_lead
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id;$old$,
  $new$  UPDATE platform.communication_conversations c SET canonical_lead_id = v_lead
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id;
  BEGIN
    PERFORM platform_private.b2b_link_lead_chats(p_organization_id, v_lead, x.partner_id)
    FROM platform_private.b2b_partner_leads AS x
    WHERE x.organization_id = p_organization_id AND x.lead_id = v_lead;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'b2b_auto_link_failed sqlstate=%', SQLSTATE;
  END;$new$);
-- Тот же контакт, введённый человеком, — уже контакт партнёра, а не лида.
SELECT pg_temp.b2b_leads_replace('platform_private.b2b_add_contact(uuid,uuid,jsonb,boolean)',
  $old$SET added_by_agent = FALSE$old$, $new$SET added_by_agent = FALSE, lead_id = NULL$new$);

-- Чат, закрытый уходом лида этого партнёра с этапа, агенту не виден и этап партнёра не двигает, но новый прямой отказ
-- в нём действует и пишется в журнал. Чат клиента по-прежнему партнёра не трогает.
CREATE OR REPLACE FUNCTION platform_private.b2b_note_inbound(p_organization_id UUID, p_conversation_id UUID,
  p_message_id UUID DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_partner UUID; v_body TEXT; v_cleared TIMESTAMPTZ; v_open BOOLEAN;
BEGIN
  SELECT p.id, p.stop_cleared_at, platform_private.b2b_partner_chat(p_organization_id, p_conversation_id)
  INTO v_partner, v_cleared, v_open
  FROM platform_private.b2b_partner_conversations AS pc
  JOIN platform_private.b2b_partners AS p ON p.organization_id = pc.organization_id AND p.id = pc.partner_id
  WHERE pc.organization_id = p_organization_id AND pc.conversation_id = p_conversation_id;
  IF NOT FOUND THEN RETURN; END IF;
  -- Новое сообщение читается само (вебхуки приходят не по порядку). При привязке старого чата важнее «не пишите»,
  -- сказанное там когда угодно после снятия стопа человеком.
  SELECT m.body_text INTO v_body FROM platform.communication_messages AS m
  WHERE m.organization_id = p_organization_id AND m.conversation_id = p_conversation_id AND m.direction = 'inbound'
    AND (p_message_id IS NULL OR m.id = p_message_id)
  ORDER BY (p_message_id IS NULL AND platform_private.b2b_is_stop_message(m.body_text)
      AND (v_cleared IS NULL OR m.created_at > v_cleared)) DESC, m.created_at DESC, m.id DESC
  LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_open THEN
    PERFORM platform_private.b2b_after_inbound(p_organization_id, v_partner, v_body);
  ELSIF p_message_id IS NOT NULL AND platform_private.b2b_is_firm_stop(v_body)
    AND NOT platform_private.b2b_client_chat(p_organization_id, p_conversation_id)
    AND EXISTS (SELECT 1 FROM platform.communication_conversations AS c
      JOIN platform_private.b2b_partner_leads AS x ON x.organization_id = c.organization_id AND x.lead_id = c.canonical_lead_id
      WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id AND x.partner_id = v_partner) THEN
    PERFORM platform_private.b2b_apply_stop(p_organization_id, v_partner, 'asked');
    PERFORM platform_private.b2b_audit(p_organization_id, NULL, 'service:b2b', NULL, 'b2b.lead.stop', v_partner,
      jsonb_build_object('conversationId', p_conversation_id, 'messageId', p_message_id), gen_random_uuid());
  END IF;
END
$$;

-- Стоп по словам: из чата лида, связанного с партнёром, здесь читается только прямой отказ — это разговор продаж (до
-- привязки и пока лид был не на этапе). «Не звоните», сказанное в открытом чате, действует сразу при получении
-- (b2b_note_inbound ставит «Не писать»).
SELECT pg_temp.b2b_leads_replace('platform_private.b2b_refusal(uuid,uuid,text,text,uuid)',
  $old$WHERE i.id = t.message_id AND i.imported)) THEN$old$,
  $new$WHERE i.id = t.message_id AND i.imported)
      AND (platform_private.b2b_is_firm_stop(t.body) OR NOT EXISTS (SELECT 1
        FROM platform.communication_conversations AS s
        JOIN platform_private.b2b_partner_leads AS x ON x.organization_id = s.organization_id
          AND x.lead_id = s.canonical_lead_id
        WHERE s.organization_id = p_organization_id AND s.id = t.conversation_id))) THEN$new$);
-- Почта ушедшего лида — не адрес партнёра: письма на неё не готовят и не одобряют.
SELECT pg_temp.b2b_leads_replace('platform_private.b2b_refusal(uuid,uuid,text,text,uuid)',
  $old$AND c.partner_id = p_partner_id AND c.channel = 'email') THEN$old$,
  $new$AND c.partner_id = p_partner_id AND c.channel = 'email'
      AND platform_private.b2b_contact_open(c.organization_id, c.partner_id, c.lead_id IS NOT NULL, c.match_keys)) THEN$new$);

-- Агент: закрытой для него карточки нет (b2b_agent_hidden), а его черновик по ней не одобряется.
CREATE OR REPLACE FUNCTION platform_private.b2b_tool_partner(p_organization_id UUID, p_partner_id UUID)
RETURNS platform_private.b2b_partners LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE partner platform_private.b2b_partners%ROWTYPE;
BEGIN
  SELECT p.* INTO partner FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id = p_partner_id FOR UPDATE;
  IF NOT FOUND OR platform_private.b2b_agent_hidden(p_organization_id, p_partner_id) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN partner;
END
$$;
SELECT pg_temp.b2b_leads_replace('platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)',
  $old$WHERE p.organization_id = p_organization_id AND p.id = (p_args ->> 'partner_id')::UUID;$old$,
  $new$WHERE p.organization_id = p_organization_id AND p.id = (p_args ->> 'partner_id')::UUID
    AND NOT platform_private.b2b_agent_hidden(p.organization_id, p.id);$new$);
SELECT pg_temp.b2b_leads_replace('platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)',
  $old$AND (v_query IS NULL OR v_query = '' OR position(v_query IN p.name_key) > 0)$old$,
  $new$AND (v_query IS NULL OR v_query = '' OR position(v_query IN p.name_key) > 0)
      AND NOT platform_private.b2b_agent_hidden(p.organization_id, p.id,
        (SELECT platform_private.b2b_recorded_text(p_organization_id)))$new$);
SELECT pg_temp.b2b_leads_replace('platform_private.b2b_refusal(uuid,uuid,text,text,uuid)',
  $old$IF partner.do_not_contact THEN RETURN 'do_not_contact'; END IF;$old$,
  $new$IF partner.do_not_contact THEN RETURN 'do_not_contact'; END IF;
  IF EXISTS (SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.id = p_message_id AND m.author = 'agent')
    AND platform_private.b2b_agent_hidden(p_organization_id, p_partner_id) THEN RETURN 'access_closed'; END IF;$new$);

SELECT pg_temp.b2b_leads_replace('platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)',
  $old$FROM platform_private.b2b_partner_contacts AS c WHERE c.partner_id = partner.id)$old$,
  $new$FROM platform_private.b2b_partner_contacts AS c WHERE c.partner_id = partner.id
        AND platform_private.b2b_contact_open(c.organization_id, c.partner_id, c.lead_id IS NOT NULL, c.match_keys))$new$);
SELECT pg_temp.b2b_leads_replace('platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)',
  $old$WHERE c.partner_id = p.id AND c.channel = 'email')$old$,
  $new$WHERE c.partner_id = p.id AND c.channel = 'email'
        AND platform_private.b2b_contact_open(c.organization_id, c.partner_id, c.lead_id IS NOT NULL, c.match_keys))$new$);

-- Экран «Партнёры»: почему переписки чата здесь нет.
SELECT pg_temp.b2b_leads_replace('platform.b2b_partner_v1(uuid,uuid,integer)',
  $old$'excluded', pc.partner_id IS NOT NULL AND NOT platform_private.b2b_partner_chat(p_organization_id, c.id),$old$,
  $new$'excluded', pc.partner_id IS NOT NULL AND NOT platform_private.b2b_partner_chat(p_organization_id, c.id),
        'leftPartnership', EXISTS (SELECT 1 FROM platform_private.b2b_partner_leads AS x
          JOIN platform.leads AS g ON g.organization_id = x.organization_id AND g.id = x.lead_id
          WHERE x.organization_id = p_organization_id AND x.lead_id = c.canonical_lead_id
            AND NOT (g.lifecycle_state = 'open' AND g.stage_key = 'partnership')),$new$);

-- Закрытый контакт человек видит и может убрать, но письмо на него не адресуется.
SELECT pg_temp.b2b_leads_replace('platform.b2b_partner_v1(uuid,uuid,integer)',
  $old$'personName', c.person_name, 'roleTitle', c.role_title, 'sourceUrl', c.source_url) ORDER BY c.created_at, c.id)$old$,
  $new$'personName', c.person_name, 'roleTitle', c.role_title, 'sourceUrl', c.source_url,
        'closed', NOT platform_private.b2b_contact_open(c.organization_id, c.partner_id, c.lead_id IS NOT NULL, c.match_keys)) ORDER BY c.created_at, c.id)$new$);

-- ---------------------------------------------------------------------------
-- 5. Колонка воронки: у карточки названы лиды, которые сейчас на этапе (экран показывает пару одной карточкой); ушедшие
-- вместе с лидом карточки не приходят.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.b2b_funnel_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  RETURN jsonb_build_object('partners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'kind', p.kind, 'country', p.country, 'stage', p.stage,
        'waiting', NOT p.do_not_contact AND t.in_at IS NOT NULL AND (t.out_at IS NULL OR t.in_at > t.out_at)
          AND (p.answered_through IS NULL OR t.in_at > p.answered_through),
        'lastAt', GREATEST(t.in_at, t.out_at),
        'leadIds', COALESCE((SELECT jsonb_agg(x.lead_id ORDER BY x.linked_at, x.lead_id)
          FROM platform_private.b2b_partner_leads AS x
          JOIN platform.leads AS l ON l.organization_id = x.organization_id AND l.id = x.lead_id
          WHERE x.organization_id = p.organization_id AND x.partner_id = p.id
            AND l.lifecycle_state = 'open' AND l.stage_key = 'partnership'), '[]'::JSONB))
        ORDER BY p.name, p.id)
    FROM platform_private.b2b_partners AS p
    CROSS JOIN LATERAL (SELECT max(h.at) FILTER (WHERE h.direction = 'in') AS in_at,
        max(h.at) FILTER (WHERE h.direction = 'out') AS out_at
      FROM platform_private.b2b_thread(p_organization_id, p.id) AS h) AS t
    WHERE p.organization_id = p_organization_id
      AND NOT platform_private.b2b_partner_hidden(p.organization_id, p.id)), '[]'::JSONB));
END
$$;

DO $b2b_leads_grants$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'platform_private'::regnamespace AND p.proname IN ('b2b_partner_hidden', 'b2b_partner_untouched',
      'b2b_client_lead', 'b2b_recorded_text', 'b2b_recorded_client', 'b2b_agent_hidden', 'b2b_contact_open', 'b2b_allowed_emails', 'b2b_is_firm_stop', 'b2b_lead_left_partnership',
      'b2b_diverting_partner', 'b2b_lead_contacts', 'b2b_link_lead_chats', 'b2b_link_lead_partner', 'b2b_lead_entered_partnership')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent',
      f.signature);
  END LOOP;
END
$b2b_leads_grants$;

COMMIT;
