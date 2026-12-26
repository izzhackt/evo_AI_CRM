-- ============================================================
-- 477: «Воронка продаж» и списки лидов открываются быстрее (владелец 27.12.2026: «Ускорить теперь их?» → «да, делай»).
--
-- private.staff_sales_lead_page на каждый лид страницы заново искала чаты WhatsApp (два одинаковых подзапроса: есть ли
-- связь и сколько чатов) по всем видимым чатам и читала всю таблицу дублей клиентов. Теперь обе выборки делаются по
-- разу на страницу и присоединяются к лидам. Условия те же: чат очереди продаж из платформенного приёма, доступный
-- этому сотруднику, с подтверждённой привязкой WhatsApp, у того же клиента, что и лид; открытый дубль клиента.
--
-- Меняется только это: подпись, права, проверки доступа и целостности, фильтры, порядок и форма ответа прежние.
-- Набор 477 сверяет новый ответ с прежним телом функции (снято с прода перед миграцией) для разных ролей.
-- Защита: тело до миграции и после неё сверяется по md5; каждая подстановка ровно один раз.
-- Forward-only: повтор — a477_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан
-- к имени файла.
-- ============================================================

BEGIN;

DO $a477_guard$
BEGIN
  IF obj_description('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)'::regprocedure, 'pg_proc') LIKE 'Migration 477:%' THEN
    RAISE EXCEPTION 'a477_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)'::regprocedure)
     IS DISTINCT FROM 'a3e8e5967c24735cc63b009d0d278386' THEN
    RAISE EXCEPTION 'a477_body_drift: private.staff_sales_lead_page is not the expected definition'
      USING ERRCODE = '55000';
  END IF;
END
$a477_guard$;

-- Подстановка в живое определение функции: ровно p_count совпадений, иначе откат (как a475_replace).
CREATE FUNCTION pg_temp.a477_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a477_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- 1. Две общие выборки перед страницей.
SELECT pg_temp.a477_replace('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
  $old$  visible AS MATERIALIZED (
$old$,
  $new$  -- 477: связи лидов с чатами WhatsApp считаются один раз на всю страницу, а не подзапросами на каждый лид.
  waha_link AS MATERIALIZED (
    SELECT conversation.canonical_lead_id AS lead_id,
      conversation.canonical_client_id AS client_id,
      pg_catalog.count(*) AS n
    FROM platform.communication_conversations AS conversation
    WHERE conversation.organization_id = actor.organization_id
      AND conversation.canonical_lead_id IS NOT NULL
      AND conversation.sales_authority_source = 'platform_intake'
      AND conversation.queue = 'sales'
      AND conversation.id IN (SELECT visible_conversation.id FROM actor_visible_conversations AS visible_conversation)
      AND EXISTS (
        SELECT 1
        FROM platform_private.waha_direct_chat_bindings AS binding
        JOIN platform_private.provider_webhook_events AS source_event
          ON source_event.organization_id = binding.organization_id
         AND source_event.id = binding.source_webhook_event_id
        WHERE binding.organization_id = conversation.organization_id
          AND binding.conversation_id = conversation.id
          AND binding.waha_session_name = conversation.waha_session_name
          AND source_event.provider = 'waha'
          AND (source_event.verification_status = 'verified'
          AND source_event.event_type IN ('message', 'message.any')
          AND source_event.raw_payload -> 'payload' -> 'fromMe'
            = 'false'::JSONB
          AND pg_catalog.lower(
            COALESCE(
              pg_catalog.btrim(
                source_event.raw_payload -> 'payload' ->> 'source'
              ),
              ''
            )
          ) <> 'api' OR platform_private.waha_history_binding_source_ok(source_event.organization_id, source_event.id))
      )
    GROUP BY conversation.canonical_lead_id, conversation.canonical_client_id
  ),
  -- 477: открытые дубли клиентов тоже одним проходом (в паре left_client_id < right_client_id).
  duplicate_count AS MATERIALIZED (
    SELECT side.client_id, pg_catalog.count(*) AS n
    FROM platform_private.client_duplicate_candidates AS candidate
    CROSS JOIN LATERAL (VALUES (candidate.left_client_id), (candidate.right_client_id)) AS side(client_id)
    WHERE candidate.organization_id = actor.organization_id
      AND candidate.status = 'open'
    GROUP BY side.client_id
  ),
  visible AS MATERIALIZED (
$new$, 1);

-- 2. Признак связи и дубли на каждый лид больше не подзапросы.
SELECT pg_temp.a477_replace('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
  $old$      EXISTS (
        SELECT 1
        FROM platform.communication_conversations AS direct_conversation
        WHERE direct_conversation.organization_id = lead.organization_id
          AND direct_conversation.canonical_lead_id = lead.id
          AND direct_conversation.sales_authority_source = 'platform_intake'
          AND direct_conversation.queue = 'sales'
          AND direct_conversation.canonical_client_id = lead.client_id
          AND EXISTS (
            SELECT 1
            FROM platform_private.waha_direct_chat_bindings AS binding
            JOIN platform_private.provider_webhook_events AS source_event
              ON source_event.organization_id = binding.organization_id
             AND source_event.id = binding.source_webhook_event_id
            WHERE binding.organization_id = direct_conversation.organization_id
              AND binding.conversation_id = direct_conversation.id
              AND binding.waha_session_name = direct_conversation.waha_session_name
              AND source_event.provider = 'waha'
              AND (source_event.verification_status = 'verified'
              AND source_event.event_type IN ('message', 'message.any')
              AND source_event.raw_payload -> 'payload' -> 'fromMe'
                = 'false'::JSONB
              AND pg_catalog.lower(
                COALESCE(
                  pg_catalog.btrim(
                    source_event.raw_payload -> 'payload' ->> 'source'
                  ),
                  ''
                )
              ) <> 'api' OR platform_private.waha_history_binding_source_ok(source_event.organization_id, source_event.id))
          )
          AND lead.id IN (SELECT visible_lead.id FROM actor_visible_leads AS visible_lead)
          AND direct_conversation.id IN (SELECT visible_conversation.id FROM actor_visible_conversations AS visible_conversation)
      ) AS is_connected,
      CASE
        WHEN client.id IS NULL THEN 0::BIGINT
        ELSE (
          SELECT pg_catalog.count(*)
          FROM platform_private.client_duplicate_candidates AS candidate
          WHERE candidate.organization_id = lead.organization_id
            AND candidate.status = 'open'
            AND client.id IN (
              candidate.left_client_id,
              candidate.right_client_id
            )
        )
      END AS open_duplicate_candidate_count,
$old$,
  $new$      waha_link.lead_id IS NOT NULL AS is_connected,
$new$, 1);

-- 3. Число чатов берётся из той же выборки.
SELECT pg_temp.a477_replace('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
  $old$      (
        SELECT pg_catalog.count(*)
        FROM platform.communication_conversations AS conversation
        WHERE conversation.organization_id = lead.organization_id
          AND conversation.canonical_lead_id = lead.id
          AND conversation.sales_authority_source = 'platform_intake'
          AND conversation.queue = 'sales'
          AND conversation.canonical_client_id = lead.client_id
          AND EXISTS (
            SELECT 1
            FROM platform_private.waha_direct_chat_bindings AS binding
            JOIN platform_private.provider_webhook_events AS source_event
              ON source_event.organization_id = binding.organization_id
             AND source_event.id = binding.source_webhook_event_id
            WHERE binding.organization_id = conversation.organization_id
              AND binding.conversation_id = conversation.id
              AND binding.waha_session_name = conversation.waha_session_name
              AND source_event.provider = 'waha'
              AND (source_event.verification_status = 'verified'
              AND source_event.event_type IN ('message', 'message.any')
              AND source_event.raw_payload -> 'payload' -> 'fromMe'
                = 'false'::JSONB
              AND pg_catalog.lower(
                COALESCE(
                  pg_catalog.btrim(
                    source_event.raw_payload -> 'payload' ->> 'source'
                  ),
                  ''
                )
              ) <> 'api' OR platform_private.waha_history_binding_source_ok(source_event.organization_id, source_event.id))
          )
          AND lead.id IN (SELECT visible_lead.id FROM actor_visible_leads AS visible_lead)
          AND conversation.id IN (SELECT visible_conversation.id FROM actor_visible_conversations AS visible_conversation)
      ) AS linked_conversation_count,
$old$,
  $new$      COALESCE(waha_link.n, 0::BIGINT) AS linked_conversation_count,
$new$, 1);

-- 4. Присоединяем чаты: лид и его клиент, как в прежнем условии.
SELECT pg_temp.a477_replace('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
  $old$    LEFT JOIN platform.profiles AS owner_profile
      ON owner_profile.id = owner_membership.profile_id
$old$,
  $new$    LEFT JOIN platform.profiles AS owner_profile
      ON owner_profile.id = owner_membership.profile_id
    LEFT JOIN waha_link
      ON waha_link.lead_id = lead.id AND waha_link.client_id = lead.client_id
$new$, 1);

-- 5. Дубли в ответе.
SELECT pg_temp.a477_replace('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
  $old$    visible.open_duplicate_candidate_count,
$old$,
  $new$    COALESCE(duplicate_count.n, 0::BIGINT) AS open_duplicate_candidate_count,
$new$, 1);

-- 6. Присоединяем дубли по клиенту строки.
SELECT pg_temp.a477_replace('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
  $old$  FROM visible
$old$,
  $new$  FROM visible
  LEFT JOIN duplicate_count
    ON duplicate_count.client_id = visible.client_id
$new$, 1);

DO $a477_result$
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)'::regprocedure)
     IS DISTINCT FROM 'f0fc10544362b6f33eaecd44059d6cc8' THEN
    RAISE EXCEPTION 'a477_result_drift: unexpected definition after the replacements' USING ERRCODE = '55000';
  END IF;
  EXECUTE format('COMMENT ON FUNCTION %s IS %L', 'private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)',
    'Migration 477: WhatsApp chat links and open duplicate counts are read once per page, not once per lead.'
    || COALESCE(obj_description('private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)'::regprocedure, 'pg_proc'), ''));
END
$a477_result$;

COMMIT;
