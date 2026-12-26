-- Поля карточки лида из анкеты amoCRM (слова владельца, 26.12.2026: «если ячейки нет то как amocrm добавь типа
-- ячейки чтобы удобные были и они чтобы были и все нужные были»).
--
-- Новые ключи той же строки «полей лида»: имя ученика, возраст, учебное заведение, HSK, родители, доп. телефоны,
-- комментарий. Отдельной группой 'student' в прежней команде карточки: четыре старые группы не меняются, поэтому
-- открытые вкладки и прежняя версия сайта сохраняют как раньше. Пустые поля анкеты не хранятся и не читаются,
-- поэтому ответы чтения без них не меняются. Тела функций взяты из 181, 184, 213 и 319 с точечными правками.
BEGIN;

CREATE OR REPLACE FUNCTION platform_private.lead_sale_condition_fields(p_fields JSONB) RETURNS JSONB
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE result JSONB:='{}'::JSONB; key TEXT; value TEXT; amount TEXT; currency TEXT; date_value DATE;
BEGIN
  IF p_fields IS NULL OR jsonb_typeof(p_fields)<>'object' OR pg_column_size(p_fields)>40000
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_fields) k WHERE k NOT IN
      ('service_label','signing_date','service_cost_raw','service_cost_minor','service_cost_currency',
       'paid_raw','paid_minor','paid_currency','payment_note',
       'wishes_countries','wishes_study_fields','wishes_education_level','wishes_intake_year',
       'wishes_intake_season','wishes_universities',
       'education_current','education_grade','education_marks','education_english','education_certificates',
       'conditions_budget_raw','conditions_budget_minor','conditions_budget_currency','conditions_budget_period',
       'conditions_scholarship','conditions_note',
       'student_name','student_age','student_school','student_hsk','student_parents','student_phones','student_comment')) THEN
    RAISE EXCEPTION 'lead_sale_conditions_invalid_fields' USING ERRCODE='22023'; END IF;
  BEGIN date_value:=NULLIF(p_fields->>'signing_date','')::DATE;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'lead_sale_conditions_invalid_date' USING ERRCODE='22023'; END;
  IF date_value IS NOT NULL AND (date_value NOT BETWEEN DATE '1900-01-01' AND DATE '2100-12-31'
    OR (p_fields->>'signing_date') !~ '^(19|20|21)[0-9]{2}-[0-9]{2}-[0-9]{2}$') THEN
    RAISE EXCEPTION 'lead_sale_conditions_invalid_date' USING ERRCODE='22023'; END IF;
  result:=jsonb_build_object('signing_date',date_value);

  -- Bounded free text (each key its own length cap); same control-character
  -- guard as 181's original two-key loop, now covering every text key across
  -- all four card blocks.
  FOREACH key IN ARRAY ARRAY['service_label','payment_note',
      'wishes_countries','wishes_study_fields','wishes_education_level','wishes_intake_season','wishes_universities',
      'education_current','education_grade','education_marks','education_english','education_certificates',
      'conditions_scholarship','conditions_note'] LOOP
    IF p_fields ? key AND jsonb_typeof(p_fields->key) NOT IN ('string','null') THEN
      RAISE EXCEPTION 'lead_sale_conditions_invalid_text' USING ERRCODE='22023'; END IF;
    value:=btrim(coalesce(p_fields->>key,''));
    IF length(value)>(CASE key
        WHEN 'service_label' THEN 300
        WHEN 'wishes_countries' THEN 500
        WHEN 'wishes_study_fields' THEN 500
        WHEN 'wishes_education_level' THEN 200
        WHEN 'wishes_intake_season' THEN 100
        WHEN 'wishes_universities' THEN 2000
        WHEN 'education_current' THEN 300
        WHEN 'education_grade' THEN 100
        WHEN 'education_marks' THEN 300
        WHEN 'education_english' THEN 300
        WHEN 'education_certificates' THEN 2000
        WHEN 'conditions_scholarship' THEN 500
        ELSE 2000 END)
      OR value ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' THEN
      RAISE EXCEPTION 'lead_sale_conditions_invalid_text' USING ERRCODE='22023'; END IF;
    result:=result||jsonb_build_object(key,value);
  END LOOP;

  -- Bounded raw display text paired with a validated minor/currency below.
  FOREACH key IN ARRAY ARRAY['service_cost_raw','paid_raw','conditions_budget_raw'] LOOP
    IF p_fields ? key AND jsonb_typeof(p_fields->key) NOT IN ('string','null') THEN
      RAISE EXCEPTION 'lead_sale_conditions_invalid_text' USING ERRCODE='22023'; END IF;
    value:=btrim(coalesce(p_fields->>key,''));
    IF length(value)>300 OR value ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' THEN
      RAISE EXCEPTION 'lead_sale_conditions_invalid_text' USING ERRCODE='22023'; END IF;
    result:=result||jsonb_build_object(key,value);
  END LOOP;

  -- Money pairs: same USD/EUR/KGS + bounded-integer-minor rule as 134/181,
  -- now three pairs (service_cost, paid, conditions_budget).
  FOREACH key IN ARRAY ARRAY['service_cost','paid','conditions_budget'] LOOP
    amount:=NULLIF(p_fields->>(key||'_minor'),''); currency:=NULLIF(p_fields->>(key||'_currency'),'');
    IF (amount IS NULL)<>(currency IS NULL) OR (amount IS NOT NULL AND
      (amount !~ '^(0|[1-9][0-9]{0,12})$' OR amount::NUMERIC>1000000000000 OR currency NOT IN ('USD','EUR','KGS'))) THEN
      RAISE EXCEPTION 'lead_sale_conditions_invalid_money' USING ERRCODE='22023'; END IF;
    result:=result||jsonb_build_object(key||'_minor',amount::BIGINT,key||'_currency',currency);
  END LOOP;

  -- wishes_intake_year: a bare 4-digit calendar year, or empty.
  value:=NULLIF(btrim(coalesce(p_fields->>'wishes_intake_year','')),'');
  IF value IS NOT NULL AND value !~ '^(19|20|21)[0-9]{2}$' THEN
    RAISE EXCEPTION 'lead_sale_conditions_invalid_year' USING ERRCODE='22023'; END IF;
  result:=result||jsonb_build_object('wishes_intake_year',value);

  -- conditions_budget_period: a bounded named choice, or empty.
  value:=NULLIF(btrim(coalesce(p_fields->>'conditions_budget_period','')),'');
  IF value IS NOT NULL AND value NOT IN ('year','program') THEN
    RAISE EXCEPTION 'lead_sale_conditions_invalid_period' USING ERRCODE='22023'; END IF;
  result:=result||jsonb_build_object('conditions_budget_period',value);

  -- 473: поля анкеты. Пустые не хранятся и не читаются: строка без них выглядит как раньше, и прежний разбор на сайте
  -- её принимает, пока выкатывается новая версия.
  FOREACH key IN ARRAY ARRAY['student_name','student_age','student_school','student_hsk','student_parents','student_phones','student_comment'] LOOP
    IF p_fields ? key AND jsonb_typeof(p_fields->key) NOT IN ('string','null') THEN
      RAISE EXCEPTION 'lead_sale_conditions_invalid_text' USING ERRCODE='22023'; END IF;
    value:=btrim(coalesce(p_fields->>key,''));
    IF length(value)>(CASE key WHEN 'student_name' THEN 200 WHEN 'student_age' THEN 50 WHEN 'student_school' THEN 300
        WHEN 'student_hsk' THEN 50 WHEN 'student_parents' THEN 500 WHEN 'student_phones' THEN 300 ELSE 2000 END)
      OR value ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' THEN
      RAISE EXCEPTION 'lead_sale_conditions_invalid_text' USING ERRCODE='22023'; END IF;
    IF value<>'' THEN result:=result||jsonb_build_object(key,value); END IF;
  END LOOP;

  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION platform.save_lead_sale_conditions_group_v1(
  p_organization_id UUID, p_request_id UUID, p_lead_id UUID,
  p_expected_revision BIGINT, p_group TEXT, p_fields JSONB
) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  original_membership_id UUID;
  group_keys TEXT[];
  fingerprint TEXT;
  normalized JSONB;
  prior platform_private.lead_sale_conditions_requests%ROWTYPE;
  old platform_private.lead_sale_conditions%ROWTYPE;
  changed platform_private.lead_sale_conditions%ROWTYPE;
  receipt JSONB;
BEGIN
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
    WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR platform_private.staff_can_access(
    p_organization_id, actor.membership_id, 'lead.sales.workflow.manage', 'lead', p_lead_id
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'lead_sale_conditions_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_lead_id IS NULL OR p_expected_revision IS NULL
    OR p_expected_revision NOT BETWEEN 0 AND 9007199254740990 THEN
    RAISE EXCEPTION 'lead_sale_conditions_invalid_command' USING ERRCODE = '22023';
  END IF;

  group_keys := CASE p_group
    WHEN 'sale' THEN ARRAY['service_label', 'signing_date', 'service_cost_raw',
      'service_cost_minor', 'service_cost_currency', 'paid_raw', 'paid_minor', 'paid_currency', 'payment_note']
    WHEN 'wishes' THEN ARRAY['wishes_countries', 'wishes_study_fields', 'wishes_education_level',
      'wishes_intake_year', 'wishes_intake_season', 'wishes_universities']
    WHEN 'education' THEN ARRAY['education_current', 'education_grade', 'education_marks',
      'education_english', 'education_certificates']
    WHEN 'conditions' THEN ARRAY['conditions_budget_raw', 'conditions_budget_minor',
      'conditions_budget_currency', 'conditions_budget_period', 'conditions_scholarship', 'conditions_note']
    WHEN 'student' THEN ARRAY['student_name', 'student_age', 'student_school', 'student_hsk', 'student_parents',
      'student_phones', 'student_comment']
    ELSE NULL END;
  IF group_keys IS NULL OR p_fields IS NULL OR jsonb_typeof(p_fields) <> 'object'
    OR pg_column_size(p_fields) > 20000 THEN
    RAISE EXCEPTION 'lead_sale_conditions_invalid_fields' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_fields)) <> cardinality(group_keys)
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_fields) k WHERE NOT k = ANY(group_keys)) THEN
    RAISE EXCEPTION 'lead_sale_conditions_invalid_fields' USING ERRCODE = '22023';
  END IF;

  -- Hash the original command, never the subsequently merged database snapshot.
  original_membership_id := actor.membership_id;
  fingerprint := md5(jsonb_build_object('operation', 'lead-card-group-v1',
    'actor', actor.membership_id, 'lead', p_lead_id, 'revision', p_expected_revision,
    'group', p_group, 'fields', p_fields)::TEXT);
  -- Same lead lock as the legacy v1 writer; serialize request reuse across leads.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'lead-sale-conditions:' || p_organization_id::TEXT || ':' || p_lead_id::TEXT, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'lead-sale-conditions-request:' || p_organization_id::TEXT || ':' || p_request_id::TEXT, 0));
  SELECT * INTO old FROM platform_private.lead_sale_conditions c
    WHERE c.organization_id = p_organization_id AND c.lead_id = p_lead_id FOR UPDATE;

  -- Authority can change while waiting. Historical replay also requires current
  -- per-record access; it must not disclose a past receipt after access is lost.
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
    WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR actor.membership_id IS DISTINCT FROM original_membership_id OR platform_private.staff_can_access(
    p_organization_id, actor.membership_id, 'lead.sales.workflow.manage', 'lead', p_lead_id
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'lead_sale_conditions_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO prior FROM platform_private.lead_sale_conditions_requests r
    WHERE r.organization_id = p_organization_id AND r.request_id = p_request_id;
  IF FOUND THEN
    IF prior.actor_membership_id <> actor.membership_id OR prior.fingerprint <> fingerprint THEN
      RAISE EXCEPTION 'lead_sale_conditions_request_id_conflict' USING ERRCODE = '22023';
    END IF;
    RETURN prior.receipt;
  END IF;
  IF (old.lead_id IS NULL) <> (p_expected_revision = 0)
    OR (old.lead_id IS NOT NULL AND old.revision <> p_expected_revision) THEN
    RAISE EXCEPTION 'lead_sale_conditions_stale' USING ERRCODE = 'PT409';
  END IF;
  normalized := platform_private.lead_sale_condition_fields(COALESCE(old.fields, '{}'::JSONB) || p_fields);
  IF old.lead_id IS NULL THEN
    INSERT INTO platform_private.lead_sale_conditions(lead_id, organization_id, fields, revision, updated_by_membership_id)
      VALUES(p_lead_id, p_organization_id, normalized, 1, actor.membership_id) RETURNING * INTO changed;
  ELSE
    UPDATE platform_private.lead_sale_conditions SET fields = normalized, revision = revision + 1,
      updated_by_membership_id = actor.membership_id, updated_at = statement_timestamp()
      WHERE organization_id = p_organization_id AND lead_id = p_lead_id RETURNING * INTO changed;
  END IF;
  receipt := platform_private.lead_sale_conditions_row(changed);
  BEGIN
    INSERT INTO platform_private.lead_sale_conditions_requests(organization_id, request_id, actor_membership_id, fingerprint, receipt)
      VALUES(p_organization_id, p_request_id, actor.membership_id, fingerprint, receipt);
  EXCEPTION WHEN unique_violation THEN
    -- Legacy v1 does not take the request lock. Reject a concurrent cross-lead
    -- collision; the raised error rolls back this command's earlier row write.
    RAISE EXCEPTION 'lead_sale_conditions_request_id_conflict' USING ERRCODE = '22023';
  END;
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal,
    action, resource_type, resource_id, after_state, reason, request_id)
    VALUES(p_organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT,
      'lead.sale.conditions.save', 'lead', p_lead_id, jsonb_build_object('revision', changed.revision::TEXT),
      'Sale conditions saved on the lead card', p_request_id);
  RETURN receipt;
END $$;

CREATE OR REPLACE FUNCTION platform.save_lead_sale_conditions_v1(
  p_organization_id UUID,p_request_id UUID,p_lead_id UUID,p_expected_revision BIGINT,p_fields JSONB
) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor RECORD; normalized JSONB; fingerprint TEXT; prior platform_private.lead_sale_conditions_requests%ROWTYPE;
  old platform_private.lead_sale_conditions%ROWTYPE; changed platform_private.lead_sale_conditions%ROWTYPE; receipt JSONB;
BEGIN
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
    WHERE a.organization_id=p_organization_id AND a.platform_role IN ('admin','sales');
  IF NOT FOUND THEN RAISE EXCEPTION 'lead_sale_conditions_forbidden' USING ERRCODE='42501'; END IF;
  IF p_request_id IS NULL OR p_lead_id IS NULL OR p_expected_revision IS NULL
    OR p_expected_revision NOT BETWEEN 0 AND 9007199254740991 THEN
    RAISE EXCEPTION 'lead_sale_conditions_invalid_command' USING ERRCODE='22023'; END IF;
  normalized:=platform_private.lead_sale_condition_fields(p_fields);
  PERFORM pg_advisory_xact_lock(hashtextextended('lead-sale-conditions:'||p_organization_id::TEXT||':'||p_lead_id::TEXT,0));
  fingerprint:=md5(jsonb_build_object('actor',actor.membership_id,'lead',p_lead_id,
    'revision',p_expected_revision,'fields',p_fields)::TEXT);
  SELECT * INTO prior FROM platform_private.lead_sale_conditions_requests r
    WHERE r.organization_id=p_organization_id AND r.request_id=p_request_id;
  IF FOUND THEN
    IF prior.actor_membership_id<>actor.membership_id OR prior.fingerprint<>fingerprint THEN
      RAISE EXCEPTION 'lead_sale_conditions_request_id_conflict' USING ERRCODE='22023'; END IF;
    RETURN prior.receipt;
  END IF;
  IF NOT platform_private.staff_can_access(p_organization_id,actor.membership_id,'lead.sales.workflow.manage','lead',p_lead_id) THEN
    RAISE EXCEPTION 'lead_sale_conditions_forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO old FROM platform_private.lead_sale_conditions c
    WHERE c.organization_id=p_organization_id AND c.lead_id=p_lead_id FOR UPDATE;
  IF (old.lead_id IS NULL)<>(p_expected_revision=0) OR (old.lead_id IS NOT NULL AND old.revision<>p_expected_revision) THEN
    RAISE EXCEPTION 'lead_sale_conditions_stale' USING ERRCODE='PT409'; END IF;
  -- 473: прежняя команда «всей строки» не знает полей анкеты и не должна их стирать.
  IF old.lead_id IS NOT NULL THEN
    normalized:=(old.fields - ARRAY(SELECT jsonb_object_keys(platform_private.lead_sale_condition_fields('{}'::JSONB))))
      || normalized;
  END IF;
  IF old.lead_id IS NULL THEN
    INSERT INTO platform_private.lead_sale_conditions(lead_id,organization_id,fields,revision,updated_by_membership_id)
      VALUES(p_lead_id,p_organization_id,normalized,1,actor.membership_id) RETURNING * INTO changed;
  ELSE
    UPDATE platform_private.lead_sale_conditions SET fields=normalized,revision=revision+1,
      updated_by_membership_id=actor.membership_id,updated_at=statement_timestamp()
      WHERE organization_id=p_organization_id AND lead_id=p_lead_id RETURNING * INTO changed;
  END IF;
  receipt:=platform_private.lead_sale_conditions_row(changed);
  INSERT INTO platform_private.lead_sale_conditions_requests(organization_id,request_id,actor_membership_id,fingerprint,receipt)
    VALUES(p_organization_id,p_request_id,actor.membership_id,fingerprint,receipt);
  INSERT INTO platform.audit_events(organization_id,actor_kind,actor_profile_id,actor_principal,action,resource_type,resource_id,after_state,reason,request_id)
    VALUES(p_organization_id,'user',actor.profile_id,'auth:'||actor.auth_user_id::TEXT,'lead.sale.conditions.save','lead',p_lead_id,
      jsonb_build_object('revision',changed.revision::TEXT),'Sale conditions saved on the lead card',p_request_id);
  RETURN receipt;
END $$;

CREATE OR REPLACE FUNCTION platform.ai_agent_tool_get_lead_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a platform_private.ai_agents; l platform.leads; c platform.clients; v_conditions JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'get_lead', p_args);
  SELECT * INTO l FROM platform.leads x WHERE x.organization_id = p_organization_id AND x.id = (p_args ->> 'lead_id')::UUID;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  -- 319: аудит чтения в этой же транзакции, до выдачи данных.
  PERFORM platform_private.ai_agent_audit_read(p_organization_id, p_agent_key, 'get_lead', 'lead', l.id);
  SELECT * INTO c FROM platform.clients x WHERE x.organization_id = p_organization_id AND x.id = l.client_id;
  SELECT s.fields INTO v_conditions FROM platform_private.lead_sale_conditions s
  WHERE s.organization_id = p_organization_id AND s.lead_id = l.id;
  RETURN jsonb_build_object(
    'lead', jsonb_build_object('id', l.id, 'client_id', l.client_id, 'stage', l.stage_key, 'source', l.source_key,
      'state', CASE l.lifecycle_state::TEXT WHEN 'converted' THEN 'won' WHEN 'disqualified' THEN 'lost' ELSE l.lifecycle_state::TEXT END,
      'owner_name', platform_private.ai_agent_member_name(l.organization_id, l.current_owner_membership_id),
      'direction', l.interest_direction, 'next_action', l.next_action_text, 'next_action_due', l.next_action_due_date,
      'created_at', l.created_at, 'updated_at', l.updated_at),
    'client', CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'name', c.display_name,
      'phone_masked', platform_private.ai_agent_mask_phone(c.phone), 'email_masked', platform_private.ai_agent_mask_email(c.email)) END,
    'stage_history', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', h.desired_stage_key, 'at', h.created_at) ORDER BY h.created_at)
      FROM (SELECT r.desired_stage_key, r.created_at FROM platform_private.sales_lead_workflow_receipts r
        WHERE r.organization_id = p_organization_id AND r.lead_id = l.id ORDER BY r.created_at DESC LIMIT 30) h), '[]'::JSONB),
    -- 473: телефоны родителей и запасные номера агенту не отдаём (телефон клиента тоже скрыт маской).
    'sale_conditions', v_conditions - ARRAY['student_parents', 'student_phones'],
    'notes', COALESCE((SELECT jsonb_agg(jsonb_build_object('at', n.created_at,
        'author', platform_private.ai_agent_member_name(n.organization_id, n.created_by_membership_id),
        'body', left(n.body, 500)) ORDER BY n.created_at DESC)
      FROM (SELECT x.* FROM platform.case_notes x WHERE x.organization_id = p_organization_id AND x.lead_id = l.id
        ORDER BY x.created_at DESC LIMIT 10) n), '[]'::JSONB),
    'open_tasks', COALESCE((SELECT jsonb_agg(jsonb_build_object('task_id', t.id, 'title', left(t.title, 200),
        'assignee_name', platform_private.ai_agent_member_name(t.organization_id, t.assignee_membership_id),
        'status', t.status::TEXT, 'priority', t.priority::TEXT, 'due_on', COALESCE(t.due_on, (t.due_at AT TIME ZONE 'Asia/Bishkek')::DATE))
        ORDER BY t.created_at DESC)
      FROM (SELECT x.* FROM platform.staff_tasks x
        WHERE x.organization_id = p_organization_id AND x.status IN ('open', 'in_progress', 'blocked')
          AND x.id IN (SELECT k.staff_task_id FROM platform_private.staff_lead_task_links k
            WHERE k.organization_id = p_organization_id AND k.lead_id = l.id)
        ORDER BY x.created_at DESC LIMIT 20) t), '[]'::JSONB),
    'conversation_ids', COALESCE((SELECT jsonb_agg(cv.id ORDER BY cv.created_at DESC) FROM platform.communication_conversations cv
      WHERE cv.organization_id = p_organization_id AND cv.canonical_lead_id = l.id), '[]'::JSONB),
    'calls_count', (SELECT count(*) FROM platform_private.telephony_calls tc
      WHERE tc.organization_id = p_organization_id AND tc.lead_id = l.id));
END
$$;

COMMIT;
