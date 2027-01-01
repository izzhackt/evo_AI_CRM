-- ============================================================
-- 517_platform_qa_history_search.sql
--
-- Проверка CRM 30.12.2026: «История» дела и поиск.
--
-- «История» (private.staff_student_case_activity, 389 + 505):
--  - перенос по доске поступления виден и несёт коды «из какого шага → в какой» (`stage_change`);
--  - правка имени, телефона и почты студента и открытие Портала видны (только код действия и кто); одобрение
--    самостоятельной регистрации, открывшее Портал, читается как его открытие;
--  - закрытие дела несёт итог (`closure_detail`: только коды состояния и итога, без заметки);
--  - проверка файла на вирусы читается как загрузка: автор — тот, кто загрузил файл.
-- Кто читает «Историю», не меняется; значений контактов и заметок в ответе нет.
--
-- Поиск:
--  - номер 0XXX, 996XXX и +996XXX — один номер: доска продаж и Ctrl+K (private.staff_sales_lead_page), Inbox
--    (private.staff_communication_page), колонка «Неразобранное» (platform.staff_sales_unsorted_phone_v1), поиск
--    «Отчёта продаж» (platform.read_sales_register_v6) и выбор лида в «Добавить продажу»
--    (platform.sales_register_intake_options);
--  - доска и Ctrl+K ищут по названиям источника и колонки, а не по кодам и номеру записи.
-- Названия повторяют src/lib/v3/wording.ts и src/content/pipelines/sales — расхождение ловит
-- tests/platform-qa-history-search.test.mjs.
--
-- Тела прежних функций правятся по фрагментам с проверкой md5; подписи, права и владельцы не меняются.
-- Forward-only: повтор отказывает qa_history_search_already_applied.
-- ============================================================

BEGIN;

DO $qa_history_search_guard$
DECLARE
  anchor RECORD;
BEGIN
  IF to_regprocedure('platform_private.phone_search_matches(text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'qa_history_search_already_applied' USING ERRCODE = '55000';
  END IF;
  FOR anchor IN SELECT * FROM (VALUES
    ('private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
      '0c957e6ef1802351221340169212a1c1'),
    ('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
      'f0fc10544362b6f33eaecd44059d6cc8'),
    ('private.staff_communication_page(uuid,integer,timestamp with time zone,uuid,platform.communication_queue,platform.communication_status,uuid,text,boolean,boolean,boolean)',
      '1af61269aa49674ac071db6b4868caab'),
    ('platform.read_sales_register_v6(uuid,integer,integer,integer,uuid,boolean,text,text,boolean,text,text)',
      '671b71388bc1966976b8e31038f33b08'),
    ('platform.sales_register_intake_options(uuid,text)',
      '324a54a2c3635894978ed336a20e8be1')
  ) AS anchors(signature, body_md5)
  LOOP
    IF (SELECT pg_catalog.md5(p.prosrc) FROM pg_catalog.pg_proc AS p WHERE p.oid = to_regprocedure(anchor.signature))
      IS DISTINCT FROM anchor.body_md5 THEN
      RAISE EXCEPTION 'qa_history_search_anchor_drift: %', anchor.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$qa_history_search_guard$;

-- ---------------------------------------------------------------------------
-- 1. Один номер в поиске: «0701…», «996701…» и «+996 701…».
-- ---------------------------------------------------------------------------
-- Пять помощников поиска (разделы 1 и 2) — намеренно без SET search_path. Они INVOKER, API-ролям закрыты, все имена в
-- них со схемой, а зовут их функции с пустым search_path. С SET Postgres не подставляет тело в запрос и вызывает
-- функцию на каждую строку: поиск по доске становится в разы медленнее.
--
-- Цифры номера в одном виде: без «00», «0» и девять местных цифр — с кодом страны 996. «996 0…» — лишний ноль после кода
-- страны; короткий кусок («9960», последние цифры номера) так не читается: иначе он стал бы «996» и нашёл все номера.
CREATE FUNCTION platform_private.phone_search_form(p_digits TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN p_digits ~ '^00[1-9][0-9]{7,}$' THEN pg_catalog.substr(p_digits, 3)
    WHEN p_digits ~ '^9960[1-9][0-9]{2,}$' THEN '996' || pg_catalog.substr(p_digits, 5)
    WHEN p_digits ~ '^0[1-9]' THEN '996' || pg_catalog.substr(p_digits, 2)
    WHEN p_digits ~ '^[1-9][0-9]{8}$' THEN '996' || p_digits
    ELSE p_digits
  END
$$;

-- Запрос считается номером, когда в нём только знаки номера (и неразрывные пробелы и тире) и не меньше четырёх цифр.
CREATE FUNCTION platform_private.phone_search_matches(p_query TEXT, p_stored TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
AS $$
  SELECT COALESCE(
    pg_catalog.translate(p_query, E'\u00a0\u202f\u2010\u2011\u2012\u2013\u2014\u2212', '        ') ~ '^[0-9+() ./-]+$'
    AND pg_catalog.length(pg_catalog.regexp_replace(p_query, '[^0-9]', '', 'g')) >= 4
    AND (
      pg_catalog.strpos(
        pg_catalog.regexp_replace(p_stored, '[^0-9]', '', 'g'),
        pg_catalog.regexp_replace(p_query, '[^0-9]', '', 'g')
      ) > 0
      OR pg_catalog.strpos(
        platform_private.phone_search_form(pg_catalog.regexp_replace(p_stored, '[^0-9]', '', 'g')),
        platform_private.phone_search_form(pg_catalog.regexp_replace(p_query, '[^0-9]', '', 'g'))
      ) > 0
    ),
    FALSE
  )
$$;

-- ---------------------------------------------------------------------------
-- 2. Названия, по которым ищет доска продаж (те же, что на экране).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.sales_search_source_word(p_source_key TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE p_source_key
    WHEN 'whatsapp' THEN 'WhatsApp'
    WHEN 'whatsapp_manual' THEN 'WhatsApp (вручную)'
    WHEN 'instagram' THEN 'Instagram Direct'
    WHEN 'website' THEN 'сайт'
    WHEN 'platform_application' THEN 'Портал'
    WHEN 'admissions_direct' THEN 'добавлен поступлением'
    WHEN 'chinese_lesson' THEN 'Китайский: урок'
    WHEN 'referral' THEN 'по рекомендации'
    WHEN 'office' THEN 'встреча в офисе'
    WHEN 'phone_call' THEN 'звонок'
    WHEN 'other' THEN 'другой источник'
  END
$$;

-- Колонка доски: рабочий этап, «Неразобранное» (первый этап без ответственного) или «Переданы».
CREATE FUNCTION platform_private.sales_search_column_word(p_column_key TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE p_column_key
    WHEN 'unsorted' THEN 'Неразобранное'
    WHEN 'new' THEN 'Лид распределён'
    WHEN 'no_answer' THEN 'Недозвон'
    WHEN 'qualified' THEN 'Лид квалифицирован'
    WHEN 'region' THEN 'Регион'
    WHEN 'meeting_scheduled' THEN 'Назначена встреча'
    WHEN 'meeting_completed' THEN 'Встреча проведена'
    WHEN 'meeting_no_show' THEN 'Не пришёл на встречу'
    WHEN 'potential' THEN 'Потенциальные лиды'
    WHEN 'partnership' THEN 'Сотрудничество'
    WHEN 'handed_off' THEN 'Переданы'
  END
$$;

-- Названия находятся от начала слова и от трёх знаков: «квал» находит «Лид квалифицирован», а имя «Али» — нет.
-- STABLE, а не IMMUTABLE: concat_ws сам STABLE, а IMMUTABLE-функцию с ним Postgres в запрос не подставляет.
CREATE FUNCTION platform_private.sales_search_label_matches(
  p_query TEXT, p_source_key TEXT, p_stage_key TEXT, p_unassigned BOOLEAN, p_handed_off BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE PARALLEL SAFE
AS $$
  SELECT pg_catalog.char_length(p_query) >= 3 AND pg_catalog.strpos(
    pg_catalog.translate(pg_catalog.lower(pg_catalog.concat_ws(
      ' ',
      '',
      platform_private.sales_search_source_word(p_source_key),
      platform_private.sales_search_column_word(CASE
        WHEN p_handed_off THEN 'handed_off'
        WHEN p_stage_key = 'new' AND p_unassigned THEN 'unsorted'
        ELSE p_stage_key
      END)
    )), 'ё():', 'е   '),
    ' ' || pg_catalog.translate(pg_catalog.lower(p_query), 'ё():', 'е   ')
  ) > 0
$$;

REVOKE ALL ON FUNCTION platform_private.phone_search_form(TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform_private.phone_search_matches(TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform_private.sales_search_source_word(TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform_private.sales_search_column_word(TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform_private.sales_search_label_matches(TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- 3. Лиды «Неразобранного», найденные по номеру: только номера записей, телефоны не отдаются.
--    Смотрит тот же сотрудник, что видит колонку; колонку доска собирает из staff_sales_unsorted_v1, и отбор тот же:
--    без чата продаж лида в колонке нет.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.staff_sales_unsorted_phone_v1(p_query TEXT)
RETURNS UUID[]
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor RECORD;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_unsorted_actor();
  IF NOT FOUND OR p_query IS NULL OR pg_catalog.char_length(p_query) > 200 THEN
    RETURN ARRAY[]::UUID[];
  END IF;
  RETURN ARRAY(
    SELECT l.id
    FROM platform.leads AS l
    JOIN platform.clients AS cl ON cl.organization_id = l.organization_id AND cl.id = l.client_id
    WHERE l.organization_id = actor.organization_id AND l.current_owner_membership_id IS NULL
      AND l.lifecycle_state = 'open' AND l.stage_key = 'new'
      AND platform_private.phone_search_matches(p_query, cl.normalized_phone)
      -- Тот же отбор чата, что у колонки (470, 519) и у «Взять себе».
      AND EXISTS (
        SELECT 1 FROM platform.communication_conversations AS c
        JOIN platform_private.wazzup_chat_bindings AS b ON b.organization_id = c.organization_id AND b.conversation_id = c.id
        WHERE c.organization_id = l.organization_id AND c.canonical_lead_id = l.id AND c.canonical_client_id = l.client_id
          AND c.queue = 'sales'
      )
  );
END
$$;
REVOKE ALL ON FUNCTION platform.staff_sales_unsorted_phone_v1(TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION platform.staff_sales_unsorted_phone_v1(TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Правки прежних функций по фрагменту: якорь обязан встретиться ровно один раз.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.qa_replace(p_signature TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  body TEXT := pg_catalog.pg_get_functiondef(p_signature::REGPROCEDURE);
BEGIN
  IF pg_catalog.length(body) - pg_catalog.length(pg_catalog.replace(body, p_old, '')) <> pg_catalog.length(p_old) THEN
    RAISE EXCEPTION 'qa_history_search_replace_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE pg_catalog.replace(body, p_old, p_new);
END
$$;

-- 4.1 «История»: перенос по доске, контакты и Портал.
SELECT pg_temp.qa_replace(
  'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
$was$'case.coverage.start','case.coverage.return','case.next.action.change','case.direction.set']::TEXT[])$was$,
$new$'case.coverage.start','case.coverage.return','case.next.action.change','case.direction.set',
          'case.pipeline.move','student.contact.update','student.portal.authority.activate']::TEXT[])$new$);

-- Самостоятельную регистрацию Портал открывает её одобрение (decide_student_application_v1): своего события открытия нет,
-- поэтому одобрение читается как открытие Портала, и только когда именно оно его открыло (одно время у решения и открытия).
SELECT pg_temp.qa_replace(
  'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
$was$SELECT event.id, event.created_at, event.action, target.kind, target.id AS target_id,$was$,
$new$SELECT event.id, event.created_at,
      CASE WHEN event.action = 'student.application.approve' THEN 'student.portal.authority.activate' ELSE event.action END
        AS action, target.kind, target.id AS target_id,$new$);
SELECT pg_temp.qa_replace(
  'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
$was$SELECT 'overview', visa.id FROM platform.visa_cases AS visa$was$,
$new$SELECT 'overview', application.id FROM platform_private.student_applications AS application
      JOIN platform.student_cases AS opened
        ON opened.organization_id = application.organization_id AND opened.id = application.student_case_id
      WHERE event.resource_type = 'student_application' AND event.resource_id = application.id
        AND application.organization_id = actor.organization_id AND application.student_case_id = p_student_case_id
        AND opened.portal_activated_at = application.decided_at
        AND event.action = 'student.application.approve'
      UNION ALL
      SELECT 'overview', visa.id FROM platform.visa_cases AS visa$new$);

-- 4.2 «История»: проверку файла на вирусы пишет служба, а человеку это загрузка — автор тот, кто загрузил.
SELECT pg_temp.qa_replace(
  'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
$was$      event.actor_kind::TEXT AS author_kind, event.actor_membership_id AS author_membership_id,
      event.actor_profile_id AS author_profile_id,
$was$,
$new$      -- Проверку файла на вирусы пишет служба; в «Истории» это загрузка, и автор — тот, кто загрузил файл.
      CASE WHEN event.action = 'document.validation.attest' THEN 'user' ELSE event.actor_kind::TEXT END AS author_kind,
      CASE WHEN event.action = 'document.validation.attest' THEN
        (SELECT uploaded.submitted_by_membership_id FROM platform.document_versions AS uploaded
          WHERE uploaded.organization_id = actor.organization_id AND uploaded.id = event.resource_id)
        ELSE event.actor_membership_id END AS author_membership_id,
      CASE WHEN event.action = 'document.validation.attest' THEN NULL ELSE event.actor_profile_id END AS author_profile_id,
$new$);

-- 4.3 «История»: шаги переноса и итог закрытия — только коды, из записи события этой организации.
SELECT pg_temp.qa_replace(
  'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
$was$      -- 389: author and document line;$was$,
$new$      || CASE WHEN action = 'case.pipeline.move' THEN jsonb_build_object('stage_change',
        (SELECT jsonb_build_object(
           'from', move_event.before_state ->> 'pipeline_stage',
           'to', move_event.after_state ->> 'pipeline_stage',
           'hidden_before', COALESCE(move_event.before_state -> 'pipeline_hidden' = 'true'::JSONB, FALSE),
           'hidden_after', COALESCE(move_event.after_state -> 'pipeline_hidden' = 'true'::JSONB, FALSE))
         FROM platform.audit_events AS move_event
         WHERE move_event.organization_id = actor.organization_id AND move_event.id = numbered.id))
        ELSE '{}'::JSONB END
      || CASE WHEN action = 'case.lifecycle.change' THEN jsonb_build_object('closure_detail',
        (SELECT jsonb_build_object(
           'from', state_event.before_state ->> 'case_state',
           'state', state_event.after_state ->> 'case_state',
           'outcome', state_event.after_state ->> 'outcome')
         FROM platform.audit_events AS state_event
         WHERE state_event.organization_id = actor.organization_id AND state_event.id = numbered.id))
        ELSE '{}'::JSONB END
      -- 389: author and document line;$new$);

-- 4.4 Доска продаж и Ctrl+K: ищется то, что видно на карточке; номер — в любом виде.
SELECT pg_temp.qa_replace(
  'private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
$was$  visible AS MATERIALIZED (
    SELECT
      lead.updated_at AS sort_at,$was$,
$new$  -- Переданные лиды стоят в колонке «Переданы»; считаются только при поиске.
  query_handoffs AS MATERIALIZED (
    SELECT handoff.lead_id
    FROM platform_private.sales_lead_handoffs(actor.organization_id, ARRAY(
      SELECT visible_lead.id FROM actor_visible_leads AS visible_lead WHERE normalized_query IS NOT NULL
    )) AS handoff
  ),
  visible AS MATERIALIZED (
    SELECT
      lead.updated_at AS sort_at,$new$);
SELECT pg_temp.qa_replace(
  'private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
$was$        OR pg_catalog.strpos(
          pg_catalog.lower(
            pg_catalog.concat_ws(
              ' ',
              client.display_name,
              client.email,
              client.phone,
              owner_profile.display_name,
              lead.id::TEXT,
              lead.stage_key,
              lead.source_key,
              lead.next_action_text
            )
          ),
          normalized_query
        ) > 0
$was$,
$new$        OR pg_catalog.strpos(
          pg_catalog.translate(pg_catalog.lower(
            pg_catalog.concat_ws(
              ' ',
              client.display_name,
              client.email,
              client.phone,
              owner_profile.display_name,
              lead.next_action_text
            )
          ), 'ё', 'е'),
          pg_catalog.translate(normalized_query, 'ё', 'е')
        ) > 0
        OR platform_private.phone_search_matches(normalized_query, client.normalized_phone)
        OR platform_private.sales_search_label_matches(
          normalized_query, lead.source_key, lead.stage_key, lead.current_owner_membership_id IS NULL,
          lead.id IN (SELECT handed.lead_id FROM query_handoffs AS handed)
        )
$new$);

-- 4.5 Inbox: номер в любом виде.
SELECT pg_temp.qa_replace(
  'private.staff_communication_page(uuid,integer,timestamp with time zone,uuid,platform.communication_queue,platform.communication_status,uuid,text,boolean,boolean,boolean)',
$was$          normalized_phone_query
        ) > 0
      )
$was$,
$new$          normalized_phone_query
        ) > 0
      )
      OR platform_private.phone_search_matches(
        p_query, COALESCE(canonical_client.normalized_phone, canonical_client.phone)
      )
$new$);

-- 4.6 «Отчёт продаж» и выбор лида в «Добавить продажу»: номер в любом виде.
SELECT pg_temp.qa_replace(
  'platform.read_sales_register_v6(uuid,integer,integer,integer,uuid,boolean,text,text,boolean,text,text)',
$was$OR (query_digits IS NOT NULL AND strpos(regexp_replace(coalesce(r.fields->>'phone',''),'[^0-9]','','g'),query_digits)>0)$was$,
$new$OR (query_digits IS NOT NULL AND strpos(regexp_replace(coalesce(r.fields->>'phone',''),'[^0-9]','','g'),query_digits)>0)
     OR platform_private.phone_search_matches(normalized_query, r.fields->>'phone')$new$);
-- Совпадения по имени и номеру отбираются первыми (OFFSET 0), права проверяются только у них: с номером в условии
-- планировщик иначе проверял бы права у каждого открытого лида (0,36 с на запрос при ~2500 лидах).
SELECT pg_temp.qa_replace(
  'platform.sales_register_intake_options(uuid,text)',
$was$SELECT lead.id,left(c.display_name,300) AS display_name,
      CASE WHEN length(c.phone)<=100 THEN c.phone ELSE c.normalized_phone END AS phone,lead.current_owner_membership_id
      FROM platform.leads lead JOIN platform.clients c ON c.organization_id=lead.organization_id AND c.id=lead.client_id
      WHERE lead.organization_id=p_organization_id AND lead.lifecycle_state='open' AND c.lifecycle_state='active'$was$,
$new$SELECT lead.id,lead.display_name,lead.phone,lead.current_owner_membership_id
      FROM (
        SELECT m.id,left(c.display_name,300) AS display_name,c.display_name AS full_name,
          CASE WHEN length(c.phone)<=100 THEN c.phone ELSE c.normalized_phone END AS phone,m.current_owner_membership_id
          FROM platform.leads m JOIN platform.clients c ON c.organization_id=m.organization_id AND c.id=m.client_id
          WHERE m.organization_id=p_organization_id AND m.lifecycle_state='open' AND c.lifecycle_state='active'
            AND length(query)>=2 AND (position(lower(query) IN lower(c.display_name))>0 OR position(query IN coalesce(c.phone,''))>0
              OR platform_private.phone_search_matches(query, c.phone))
          OFFSET 0
      ) lead
      WHERE true$new$);
SELECT pg_temp.qa_replace(
  'platform.sales_register_intake_options(uuid,text)',
$was$
        AND length(query)>=2 AND (position(lower(query) IN lower(c.display_name))>0 OR position(query IN coalesce(c.phone,''))>0)$was$,
$new$$new$);
SELECT pg_temp.qa_replace(
  'platform.sales_register_intake_options(uuid,text)',
$was$ORDER BY c.display_name,lead.id LIMIT 30$was$,
$new$ORDER BY lead.full_name,lead.id LIMIT 30$new$);

COMMIT;
