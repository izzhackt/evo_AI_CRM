-- 412: «Добавить студента» → «Из лидов»: дело из выбранного лида, и передача срабатывает сама
-- (решения владельца 08.12.2026, docs/design/v3/product.md «08.12 — Добавить студента из лида»).
--
-- Было: «Добавить студента» (281, 378) заводит дело по имени и телефону из формы. Лид продаж берётся, только
-- если совпал телефон или почта (378), а передача лида в поступление идёт отдельным шагом продаж (088, 208).
-- Стало: сотрудник поступления (право case.create.direct, как у кнопки) находит лид по имени или телефону и
-- заводит дело на ЭТОТ лид. Отдельного шага «передать» у продаж для него больше нет.
--
--  a) platform_private.create_admissions_student_case (281, 378, 401) — самопроверяемая замена кусков, как 378:
--     * в нагрузке появляется ключ leadId (только у сотрудника; импорт с ним отказывает);
--     * лид запирается строкой FOR UPDATE вместе с клиентом — тот же замок строки, что у передачи продаж
--       (088 handoff_lead_to_admissions, 208 create_sales_report_handoff), а до него FOR KEY SHARE на
--       организации: передача продаж первой берёт FOR UPDATE на организации, поэтому порядок замков один и
--       взаимной блокировки нет. Двойное нажатие — один ключ запроса (квитанция 281); два сотрудника на один
--       лид — второй ждёт замка и получает admissions_direct_case_exists с делом в DETAIL («Открыть дело»);
--     * лид должен быть открыт, клиент — действующий (иначе admissions_direct_lead_unavailable); дело в
--       работе на этом лиде или у этого человека — admissions_direct_case_exists, id дела в DETAIL (DETAIL
--       теперь есть и у обычного «Новый студент»);
--     * дело садится на клиента и лид (ветка lead_taken из 378), продажник дела —
--       current_owner_membership_id лида (student_cases.responsible_sales_membership_id, как у 088);
--     * лид остаётся открытым, как после передачи 088: в продажах он в колонке «Переданы», а не исчезает
--       как `converted`. Направление интереса уточняется страной формы, как в 378;
--     * договор и оплаты лида не копируются: «Договор и оплата» дела читает их по лиду (lead_sale_conditions,
--       canonical_lead_id), как и после передачи 088. Нагрузка лида денег не несёт;
--     * в квитанции и журнале case.create — `lead_picked: true`.
--  b) platform_private.sales_lead_handoffs (247, одно определение «завершённой передачи» для доски, воронки,
--     «Сегодня», «Заявок», полосы лида и досье) получает третье доказательство `admissions`: квитанция 281 с
--     lead_picked на этом лиде и клиенте. Строки 088 и отчёта продаж не пишутся: у них свои обязательства
--     (куратор, ворота договора, запись отчёта продаж под Sales Manager), а дело может ждать куратора.
--  c) platform.admissions_lead_pick_v1(org, query) — поиск лида для «Из лидов»: открытые лиды по имени или
--     телефону (последние 9 цифр), до 20 строк. Право — case.create.direct. Чтение доски продаж
--     (staff_sales_lead_page) сюда не подходит: у Admissions там видны только «свои» лиды. Строка: лид, имя,
--     телефон как хранится, направление, продажник, записана ли продажа (договор подтверждён, первая оплата
--     получена или запись в «Отчёте продаж» — то же, что показывает полоса «Передача» лида) и дело в работе
--     (на этом лиде или у этого клиента), если оно есть.
--  d) platform.create_admissions_case_from_lead_v1(org, request, lead, payload) — команда сотрудника. Нагрузка —
--     только country, curatorMembershipId, pipelineStage (строго); имя, телефон и почта берутся у клиента лида,
--     страна по умолчанию — направление лида, если это одна страна. Дальше — путь (a).
--
-- Forward-only. Повтор — a412_already_applied. Права, владелец и сигнатуры существующих функций не меняются.
BEGIN;

DO $a412_anchor$
BEGIN
  IF to_regprocedure('platform_private.create_admissions_student_case(uuid,uuid,uuid,jsonb,text,text,text)') IS NULL
    OR to_regprocedure('platform_private.sales_lead_handoffs(uuid,uuid[])') IS NULL
    OR to_regprocedure('platform_private.admissions_direct_object(jsonb,text,text[])') IS NULL
    OR to_regprocedure('platform_private.admissions_direct_text(jsonb,text,integer,boolean)') IS NULL
    OR to_regprocedure('platform_private.admissions_direct_phone(text)') IS NULL
    OR to_regprocedure('platform_private.person_phone_match_keys(text)') IS NULL
    OR to_regprocedure('platform_private.normalize_person_email(text)') IS NULL
    OR to_regprocedure('platform_private.staff_has_permission(uuid,uuid,text)') IS NULL
    OR to_regclass('platform_private.admissions_direct_case_receipts') IS NULL
    OR to_regclass('platform.lead_admissions_gates') IS NULL
    OR to_regclass('platform_private.sales_register') IS NULL THEN
    RAISE EXCEPTION 'a412_anchor_drift: the 247 / 281 / 378 objects this migration builds on are missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.create_admissions_case_from_lead_v1(uuid,uuid,uuid,jsonb)') IS NOT NULL
    OR position('picked_lead_id' IN pg_get_functiondef(
      'platform_private.create_admissions_student_case(uuid,uuid,uuid,jsonb,text,text,text)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'a412_already_applied' USING ERRCODE = '55000';
  END IF;
  -- sales_lead_handoffs is replaced whole: it must still be 247's body.
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
      WHERE p.oid = 'platform_private.sales_lead_handoffs(uuid,uuid[])'::regprocedure)
    IS DISTINCT FROM 'bb8451d942a4b07d4cb46ecf38dae837' THEN
    RAISE EXCEPTION 'a412_anchor_drift: sales_lead_handoffs is not 247''s definition' USING ERRCODE = '55000';
  END IF;
END
$a412_anchor$;

-- ---------------------------------------------------------------------------
-- a) The one creation path learns the picked lead.
-- ---------------------------------------------------------------------------
DO $a412_direct$
DECLARE
  sig CONSTANT TEXT := 'platform_private.create_admissions_student_case(uuid,uuid,uuid,jsonb,text,text,text)';
  body TEXT;
  pairs TEXT[][];
  n INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(sig));

  pairs := ARRAY[
    -- 1. Variables of the picked lead.
    ARRAY[$o1$  open_lead_client_id UUID; lead_taken BOOLEAN := FALSE;$o1$,
          $n1$  open_lead_client_id UUID; lead_taken BOOLEAN := FALSE;
  picked_lead_id UUID; picked_client_id UUID; picked_sales_id UUID;$n1$],
    -- 2. The payload may name the lead.
    ARRAY[$o2$    ARRAY['student', 'parent', 'route', 'education', 'curatorMembershipId', 'pipelineStage', 'money', 'note']);$o2$,
          $n2$    ARRAY['student', 'parent', 'route', 'education', 'curatorMembershipId', 'pipelineStage', 'money', 'note', 'leadId']);$n2$],
    -- 3. leadId: a uuid, the staff command only.
    ARRAY[$o3$  note_text := platform_private.admissions_direct_text(payload, 'note', 3500, TRUE);$o3$,
          $n3$  note_text := platform_private.admissions_direct_text(payload, 'note', 3500, TRUE);
  -- 412: «Из лидов» — the case is created on this lead.
  IF platform_private.admissions_direct_text(payload, 'leadId', 36) IS NOT NULL THEN
    IF is_import OR platform_private.admissions_direct_text(payload, 'leadId', 36)
        !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'admissions_direct_invalid:leadId' USING ERRCODE = '22023';
    END IF;
    picked_lead_id := platform_private.admissions_direct_text(payload, 'leadId', 36)::UUID;
  END IF;$n3$],
    -- 4. The picked lead: locked as every sales handoff locks it; open, its client active, no case in work.
    ARRAY[$o4$  IF phone_norm IS NOT NULL OR email_norm IS NOT NULL THEN
    -- A case in work for this person: find it in «Студенты».$o4$,
          $n4$  IF picked_lead_id IS NOT NULL THEN
    -- 412: the organization first, as a sales handoff takes it (FOR UPDATE) before the lead: one order of
    -- locks, no deadlock. Then the lead and its client, the rows 088 / 208 lock: a sales handoff and a
    -- second pick of the same lead wait here and then see this case.
    PERFORM 1 FROM platform.organizations o WHERE o.id = p_organization_id FOR KEY SHARE;
    SELECT l.client_id, l.current_owner_membership_id INTO picked_client_id, picked_sales_id
    FROM platform.leads l
    JOIN platform.clients c ON c.organization_id = l.organization_id AND c.id = l.client_id
    WHERE l.organization_id = p_organization_id AND l.id = picked_lead_id
      AND l.lifecycle_state = 'open' AND c.lifecycle_state = 'active'
    FOR UPDATE OF l, c;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admissions_direct_lead_unavailable' USING ERRCODE = 'PT409';
    END IF;
    SELECT sc.id INTO existing_case_id
    FROM platform.student_cases sc
    WHERE sc.organization_id = p_organization_id AND sc.state IN ('pending', 'active')
      AND (sc.canonical_lead_id = picked_lead_id OR sc.canonical_client_id = picked_client_id)
    ORDER BY sc.created_at, sc.id LIMIT 1;
    IF existing_case_id IS NOT NULL THEN
      RAISE EXCEPTION 'admissions_direct_case_exists' USING ERRCODE = 'PT409', DETAIL = existing_case_id::TEXT;
    END IF;
  END IF;
  IF phone_norm IS NOT NULL OR email_norm IS NOT NULL THEN
    -- A case in work for this person: find it in «Студенты».$n4$],
    -- 5. The picked lead is the lead the case takes (378's lead_taken branch), whatever the phone matched.
    ARRAY[$o5$    ORDER BY l.updated_at DESC, l.id LIMIT 1;
  END IF;$o5$,
          $n5$    ORDER BY l.updated_at DESC, l.id LIMIT 1;
  END IF;
  IF picked_lead_id IS NOT NULL THEN
    open_lead_id := picked_lead_id;
    open_lead_client_id := picked_client_id;
  END IF;$n5$],
    -- 6. The case found for this person goes back to the caller («Открыть дело»).
    ARRAY[$o6$    RAISE EXCEPTION 'admissions_direct_case_exists' USING ERRCODE = 'PT409';$o6$,
          $n6$    RAISE EXCEPTION 'admissions_direct_case_exists' USING ERRCODE = 'PT409', DETAIL = existing_case_id::TEXT;$n6$],
    -- 7. A picked lead stays open, as after a sales handoff (088): «Переданы» in sales, not `converted`.
    ARRAY[$o7$  UPDATE platform.leads l SET lifecycle_state = 'converted',$o7$,
          $n7$  UPDATE platform.leads l SET lifecycle_state = CASE WHEN picked_lead_id IS NULL
      THEN 'converted'::platform.lead_lifecycle_state ELSE l.lifecycle_state END,$n7$],
    -- 8. The seller of the case is the lead's owner (088 sets the same column).
    ARRAY[$o8$    current_scope_version, canonical_client_id, canonical_lead_id, admissions_direction, pipeline_stage)$o8$,
          $n8$    current_scope_version, canonical_client_id, canonical_lead_id, admissions_direction, pipeline_stage,
    responsible_sales_membership_id)$n8$],
    ARRAY[$o9$    'intake', 'pending', scope_id, 1, client_id_value, lead_id_value, direction, stage);$o9$,
          $n9$    'intake', 'pending', scope_id, 1, client_id_value, lead_id_value, direction, stage, picked_sales_id);$n9$],
    -- 9. Receipt and journal say the lead was picked.
    ARRAY[$o10$    'lead_taken', lead_taken,$o10$,
          $n10$    'lead_taken', lead_taken,
    'lead_picked', picked_lead_id IS NOT NULL,$n10$]
  ];

  FOR n IN 1 .. array_length(pairs, 1) LOOP
    IF (length(body) - length(replace(body, pairs[n][1], ''))) / length(pairs[n][1]) <> 1 THEN
      RAISE EXCEPTION 'a412_anchor_drift:%', n;
    END IF;
    body := replace(body, pairs[n][1], pairs[n][2]);
  END LOOP;

  EXECUTE body;
END
$a412_direct$;

-- ---------------------------------------------------------------------------
-- b) The one definition of a completed handoff gains the admissions pick.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.sales_lead_handoffs(p_organization_id uuid, p_lead_ids uuid[])
 RETURNS TABLE(lead_id uuid, completed_at timestamp with time zone, student_case_id uuid, evidence text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH candidates AS MATERIALIZED (
    SELECT l.id, l.client_id FROM platform.leads l
    WHERE l.organization_id = p_organization_id AND l.id = ANY(p_lead_ids)
  ), completed AS (
    SELECT h.lead_id, h.handed_off_at AS completed_at, h.student_case_id, 'handoff'::TEXT AS evidence
    FROM platform.sales_admissions_handoffs h
    JOIN candidates l ON l.id = h.lead_id AND l.client_id = h.client_id
    WHERE h.organization_id = p_organization_id AND h.handoff_state = 'completed'
    UNION ALL
    -- 208 activates a pre-existing cabinet case without inserting an 088 row.
    -- Require BOTH its pipeline provenance and its immutable create receipt.
    SELECT r.lead_id, request.created_at, c.id, 'sales_report'::TEXT
    FROM platform_private.sales_register r
    JOIN candidates l ON l.id = r.lead_id AND l.client_id = r.client_id
    JOIN platform.student_cases c ON c.organization_id = r.organization_id
      AND c.canonical_lead_id = r.lead_id AND c.canonical_client_id = r.client_id
      AND c.id::TEXT = r.source_snapshot->>'student_case_id'
    JOIN platform_private.sales_report_handoff_requests request
      ON request.organization_id = r.organization_id
      AND request.receipt->>'organization_id' = r.organization_id::TEXT
      AND request.receipt->>'operation' = 'create'
      AND request.receipt->>'record_id' = r.id::TEXT
      AND request.receipt->>'student_case_id' = c.id::TEXT
      AND request.receipt->>'request_id' = request.request_id::TEXT
    WHERE r.organization_id = p_organization_id AND r.source_kind = 'pipeline'
      AND r.source_snapshot->>'activation' = 'pending_case'
    UNION ALL
    -- 412: admissions created the case on this lead («Добавить студента» → «Из лидов»). The immutable
    -- receipt of 281 is the evidence; the lead stays open, as after 088.
    SELECT r.lead_id, r.created_at, r.student_case_id, 'admissions'::TEXT
    FROM platform_private.admissions_direct_case_receipts r
    JOIN candidates l ON l.id = r.lead_id AND l.client_id = r.client_id
    WHERE r.organization_id = p_organization_id AND r.receipt->>'lead_picked' = 'true'
  )
  SELECT DISTINCT ON (c.lead_id) c.lead_id, c.completed_at, c.student_case_id, c.evidence
  FROM completed c
  ORDER BY c.lead_id, c.completed_at, c.evidence
$function$;

-- ---------------------------------------------------------------------------
-- c) Search a lead for «Из лидов».
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.admissions_lead_pick_v1(p_organization_id UUID, p_query TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  q TEXT := lower(btrim(COALESCE(p_query, '')));
  digits TEXT := regexp_replace(COALESCE(p_query, ''), '[^0-9]', '', 'g');
BEGIN
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
  WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR actor.membership_id IS NULL
    OR NOT platform_private.staff_has_permission(p_organization_id, actor.membership_id, 'case.create.direct') THEN
    RAISE EXCEPTION 'admissions_direct_forbidden' USING ERRCODE = '42501';
  END IF;
  IF char_length(q) > 100 OR q ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'admissions_direct_invalid:query' USING ERRCODE = '22023';
  END IF;
  -- A Kyrgyz number is stored as «+996…», «0…» or 9 digits: its last 9 digits find every spelling.
  IF char_length(digits) > 9 THEN digits := right(digits, 9); END IF;
  IF char_length(q) < 2 THEN
    RETURN jsonb_build_object('organization_id', p_organization_id, 'leads', '[]'::JSONB);
  END IF;
  RETURN jsonb_build_object('organization_id', p_organization_id, 'leads', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
        'lead_id', x.lead_id,
        'display_name', x.display_name,
        'phone', x.phone,
        'direction', x.direction,
        'sales_owner_name', x.sales_owner_name,
        'sale_recorded', x.sale_recorded,
        'student_case_id', x.student_case_id) ORDER BY x.updated_at DESC, x.lead_id)
    FROM (
      SELECT l.id AS lead_id, c.display_name, c.phone, l.interest_direction AS direction, l.updated_at,
        owner_profile.display_name AS sales_owner_name,
        (EXISTS (SELECT 1 FROM platform.lead_admissions_gates g
            WHERE g.organization_id = l.organization_id AND g.lead_id = l.id
              AND (g.contract_confirmed OR g.first_payment_received_date IS NOT NULL))
          OR EXISTS (SELECT 1 FROM platform_private.sales_register r
            WHERE r.organization_id = l.organization_id AND (r.lead_id = l.id OR r.linked_lead_id = l.id)
              AND NOT r.archived AND r.withdrawal_kind IS NULL)) AS sale_recorded,
        (SELECT sc.id FROM platform.student_cases sc
          WHERE sc.organization_id = l.organization_id AND sc.state IN ('pending', 'active')
            AND (sc.canonical_lead_id = l.id OR sc.canonical_client_id = c.id)
          ORDER BY sc.created_at, sc.id LIMIT 1) AS student_case_id
      FROM platform.leads l
      JOIN platform.clients c ON c.organization_id = l.organization_id AND c.id = l.client_id
      LEFT JOIN platform.organization_memberships owner
        ON owner.organization_id = l.organization_id AND owner.id = l.current_owner_membership_id
      LEFT JOIN platform.profiles owner_profile ON owner_profile.id = owner.profile_id
      WHERE l.organization_id = p_organization_id AND l.lifecycle_state = 'open' AND c.lifecycle_state = 'active'
        AND (strpos(lower(c.display_name), q) > 0
          OR (char_length(digits) >= 4 AND (
            strpos(regexp_replace(COALESCE(c.phone, ''), '[^0-9]', '', 'g'), digits) > 0
            OR strpos(regexp_replace(COALESCE(c.normalized_phone, ''), '[^0-9]', '', 'g'), digits) > 0)))
      ORDER BY l.updated_at DESC, l.id
      LIMIT 20
    ) x), '[]'::JSONB));
END
$$;
REVOKE ALL ON FUNCTION platform.admissions_lead_pick_v1(UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.admissions_lead_pick_v1(UUID, TEXT) TO authenticated;
COMMENT ON FUNCTION platform.admissions_lead_pick_v1(UUID, TEXT) IS
  'Migration 412: open leads by name or phone for «Добавить студента» → «Из лидов» (case.create.direct): lead, client name and phone, direction, seller, whether a sale is recorded, the case in work if any. Up to 20 rows.';

-- ---------------------------------------------------------------------------
-- d) The staff command: a case from the picked lead.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.create_admissions_case_from_lead_v1(
  p_organization_id UUID, p_request_id UUID, p_lead_id UUID, p_payload JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  form JSONB;
  person RECORD;
  phone_value TEXT;
  email_value TEXT;
  country_value TEXT;
BEGIN
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
  WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR actor.membership_id IS NULL THEN
    RAISE EXCEPTION 'admissions_direct_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_lead_id IS NULL THEN
    RAISE EXCEPTION 'admissions_direct_invalid:leadId' USING ERRCODE = '22023';
  END IF;
  -- Strict write: only what the form asks; everything about the person comes from the lead.
  form := COALESCE(platform_private.admissions_direct_object(p_payload, 'payload',
    ARRAY['country', 'curatorMembershipId', 'pipelineStage']), '{}'::JSONB);
  SELECT c.display_name, c.phone, c.email, l.interest_direction INTO person
  FROM platform.leads l
  JOIN platform.clients c ON c.organization_id = l.organization_id AND c.id = l.client_id
  WHERE l.organization_id = p_organization_id AND l.id = p_lead_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'admissions_direct_lead_unavailable' USING ERRCODE = 'PT409';
  END IF;
  -- The number in the one stored form (281), whatever spelling sales typed; none if it has no such form.
  SELECT k INTO phone_value FROM unnest(platform_private.person_phone_match_keys(person.phone)) k
  WHERE platform_private.admissions_direct_phone(k) = k LIMIT 1;
  email_value := platform_private.normalize_person_email(person.email);
  IF email_value IS NULL OR email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    OR char_length(person.email) > 120 THEN
    email_value := NULL;
  END IF;
  country_value := COALESCE(form ->> 'country',
    CASE WHEN person.interest_direction IN ('CN', 'MY', 'AE', 'TR') THEN person.interest_direction END);
  RETURN platform_private.create_admissions_student_case(p_organization_id, actor.membership_id, p_request_id,
    jsonb_strip_nulls(jsonb_build_object(
      'student', jsonb_strip_nulls(jsonb_build_object(
        'name', left(btrim(person.display_name), 200),
        'phone', phone_value,
        'email', CASE WHEN email_value IS NOT NULL THEN btrim(person.email) END)),
      'route', CASE WHEN country_value IS NOT NULL THEN jsonb_build_object('country', country_value) END,
      'curatorMembershipId', form -> 'curatorMembershipId',
      'pipelineStage', form -> 'pipelineStage',
      'leadId', p_lead_id::TEXT)),
    'Дело заведено поступлением из лида', NULL, NULL);
END
$$;
REVOKE ALL ON FUNCTION platform.create_admissions_case_from_lead_v1(UUID, UUID, UUID, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.create_admissions_case_from_lead_v1(UUID, UUID, UUID, JSONB) TO authenticated;
COMMENT ON FUNCTION platform.create_admissions_case_from_lead_v1(UUID, UUID, UUID, JSONB) IS
  'Migration 412: «Добавить студента» → «Из лидов». The case of 281 on the picked open lead (its client, name, phone, seller); the lead stays open and counts as handed off (sales_lead_handoffs evidence admissions). Payload: country, curatorMembershipId, pipelineStage. Idempotent by request id; a second pick of the same lead answers admissions_direct_case_exists with the case in DETAIL.';

COMMIT;
