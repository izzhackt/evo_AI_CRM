\set ON_ERROR_STOP on
-- Boundary suite for the migration `*_platform_assistant_context_tools.sql`: the sales chat assistant sees the whole chat, the
-- verified facts with client and internal prices, the university catalogue and the ready packages (owner, 01.01.2027).
-- Runs on the real chain inside one transaction that is rolled back, with synthetic organizations, people and texts only.
--
-- Proves:
--  1. posture: helpers are closed to every role, the three tools run for the assistant service only;
--  2. the whole chat and the lead card reach the assistant, without a phone or an e-mail from the card;
--  3. prices of a fact: saved with a verification, internal price never leaves for a client-only agent;
--  4. facts are picked by topic, country and words; closed facts, other countries and other organizations are not returned;
--  5. the catalogue: published only, cheapest first, by country, city, name, level, language and programme;
--  6. packages: only the member's own view, without links;
--  7. no tool works without a live ticket, and malformed arguments are refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';
GRANT evo_ai_agent TO postgres WITH INHERIT FALSE, SET TRUE;

\echo ASSISTANT_CONTEXT_TOOLS_SUITE_START

DO $t_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$t_auth_role$;

CREATE FUNCTION pg_temp.t_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52100000-0000-4000-a000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.t_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'ATOOLS: %', message; END IF;
END
$$;
-- The JSONB result of a statement run as a role with the given JWT claims, or {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.t_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE TEMP TABLE t_claims(actor INTEGER PRIMARY KEY, claims TEXT);
CREATE FUNCTION pg_temp.t_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t_call('authenticated', (SELECT claims FROM t_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.t_agent(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t_call('evo_ai_agent', NULL, p_sql)
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 administrator, 2 staff member without a role. Organization 2: 3 administrator.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.t_id(1), 'ATOOLS Fictional organization', 'active'), (pg_temp.t_id(2), 'ATOOLS Other fictional organization', 'active');
CREATE TEMP TABLE t_actors(n INTEGER PRIMARY KEY, org INTEGER, admin BOOLEAN);
INSERT INTO t_actors VALUES (1, 1, TRUE), (2, 1, FALSE), (3, 2, TRUE);
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.t_id(100 + n), lower('ATOOLS-') || n || '@example.invalid', '{}'::JSONB FROM t_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.t_id(200 + n), pg_temp.t_id(100 + n), 'ATOOLS Actor ' || n, 'active', 1 FROM t_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.t_id(300 + a.n), pg_temp.t_id(a.org), pg_temp.t_id(200 + a.n), 'active',
    CASE WHEN a.admin THEN 'admin'::platform.business_role END,
    CASE WHEN a.admin THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM t_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.t_id(301), pg_temp.t_id(303));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.t_id(400 + n), pg_temp.t_id(n), 'organization', pg_temp.t_id(n), 1 FROM generate_series(1, 2) n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.t_id(a.org), pg_temp.t_id(300 + a.n), pg_temp.t_id(400 + a.org), 1, 1, TRUE, 'system', 'ATOOLS synthetic scope', pg_temp.t_id(600 + a.n)
  FROM t_actors a WHERE a.admin;
INSERT INTO t_claims(actor, claims) SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.t_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT FROM t_actors a;
GRANT EXECUTE ON FUNCTION pg_temp.t_id(INTEGER) TO authenticated, service_role, anon, evo_ai_agent;
SELECT pg_temp.t_assert((pg_temp.t_staff(a, format('SELECT platform.ai_agent_consent_record_v1(%L, ''grant'', ''synthetic'', %L)',
  pg_temp.t_id(o), pg_temp.t_id(3000 + o))) ->> 'status') = 'granted', 'fixture: consent of organization ' || o) FROM (VALUES (1, 1), (3, 2)) v(a, o);

-- A sales chat with 130 messages and a lead card; written as the table owner, without the provider chain.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name) VALUES
  (pg_temp.t_id(701), pg_temp.t_id(1), 'Клиент Выдуманный', platform_private.normalize_person_name('Клиент Выдуманный'));
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, interest_direction)
  VALUES (pg_temp.t_id(702), pg_temp.t_id(1), pg_temp.t_id(701), pg_temp.t_id(301), 'new', 'website', 'CN');
INSERT INTO platform_private.lead_sale_conditions(lead_id, organization_id, fields, updated_by_membership_id) VALUES
  (pg_temp.t_id(702), pg_temp.t_id(1), '{"student_age":"17","education_grade":"11 класс","education_english":"A1","wishes_countries":"Китай",
    "conditions_budget_raw":"звоните +996 555 12 34 56","student_school":"mail@example.invalid","wishes_study_fields":"  "}', pg_temp.t_id(301));
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject, current_scope_id,
  current_scope_version, created_from_webhook_event_id, sales_authority_source, canonical_client_id, canonical_lead_id, waha_session_name)
  VALUES (pg_temp.t_id(501), pg_temp.t_id(1), pg_temp.t_id(301), 'sales', 'synthetic', pg_temp.t_id(401), 1, pg_temp.t_id(901), 'platform_intake',
    pg_temp.t_id(701), pg_temp.t_id(702), 'synthetic');
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction, body_text, language,
  source_webhook_event_id, created_at, message_identity_source)
  SELECT pg_temp.t_id(10000 + n), pg_temp.t_id(1), pg_temp.t_id(501), pg_temp.t_id(902), (CASE WHEN n % 2 = 0 THEN 'inbound' ELSE 'outbound' END)::platform.communication_direction,
    'сообщение ' || n, 'ru', pg_temp.t_id(901), clock_timestamp() - INTERVAL '1 day' + n * INTERVAL '1 minute', 'private_waha_history_binding'
  FROM generate_series(1, 130) n;
INSERT INTO platform_private.company_facts (id, organization_id, topic, statement_ru, audience, source, verified_at, status, client_price, internal_price, client_wording_ru) VALUES
  (pg_temp.t_id(1101), pg_temp.t_id(1), 'payments.cn.service', 'Сопровождение поступления в Китай оплачивается частями.', 'client', 'owner', CURRENT_DATE, 'active',
    'от 1 000 $', '900 $ при оплате сразу', 'Стоимость — от 1 000 $'),
  (pg_temp.t_id(1102), pg_temp.t_id(1), 'payments.my.service', 'Сопровождение поступления в Малайзию оплачивается сразу.', 'client', 'owner', CURRENT_DATE, 'active', NULL, NULL, NULL),
  (pg_temp.t_id(1103), pg_temp.t_id(1), 'payments.general', 'Скидка за сопровождение согласуется с руководителем.', 'internal', 'owner', CURRENT_DATE, 'active', NULL, NULL, NULL),
  (pg_temp.t_id(1104), pg_temp.t_id(1), 'payments.cn.old', 'Сопровождение поступления в Китай стоило дешевле.', 'client', 'owner', CURRENT_DATE, 'retired', NULL, NULL, NULL),
  (pg_temp.t_id(1105), pg_temp.t_id(1), 'visa.cn.term', 'Визу в Китай оформляют после приглашения.', 'client', 'owner', CURRENT_DATE, 'active', NULL, NULL, NULL),
  (pg_temp.t_id(1106), pg_temp.t_id(2), 'payments.cn.service', 'Чужое сопровождение поступления в Китай.', 'client', 'owner', CURRENT_DATE, 'active', NULL, NULL, NULL);
-- Three universities of organization 1 (one not published) and one of organization 2.
INSERT INTO platform.catalog_institutions (id, organization_id, institution_kind, institution_name, country_code, city, source_registry_id,
  source_revision, import_batch_id, source_record_key, approved_by_membership_id)
  SELECT pg_temp.t_id(1200 + v.n), pg_temp.t_id(v.org), 'university', v.name, v.country, v.city, pg_temp.t_id(1291), 'synthetic', pg_temp.t_id(1292),
    'rec_' || lpad(v.n::TEXT, 32, '0'), pg_temp.t_id(301)
  FROM (VALUES (1, 1, 'Synthetic Medical University', 'CN', 'Гуанчжоу'), (2, 1, 'Synthetic City College', 'CN', 'Пекин'), (3, 1, 'Synthetic Draft University', 'CN', 'Гуанчжоу'),
    (4, 2, 'Foreign Synthetic University', 'CN', 'Гуанчжоу'), (5, 1, 'Synthetic Malaysia University', 'MY', 'Куала-Лумпур')) v(n, org, name, country, city);
-- The shape a publication must have; only the programmes differ.
CREATE FUNCTION pg_temp.t_content(p_n INTEGER, p_programs JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object('name', i.institution_name, 'country', i.country_code, 'city', i.city, 'overview', 'Synthetic', 'websiteUrl', 'https://university.edu',
    'sourceUrl', 'https://university.edu/admissions', 'verifiedOn', '2026-09-10', 'notes', '', 'photoKey', NULL, 'programs',
    (SELECT jsonb_agg(e || '{"duration":null,"sourceUrl":"https://university.edu/programs","intakes":[]}') FROM jsonb_array_elements(p_programs) e))
  FROM platform.catalog_institutions i WHERE i.id = pg_temp.t_id(1200 + p_n)
$$;
INSERT INTO platform_private.university_catalog_publications (id, organization_id, institution_id, base_version, version, content, source_registry_id,
  status, reason, created_by_membership_id, reviewed_by_membership_id, reviewed_at)
  SELECT pg_temp.t_id(1210 + v.n), pg_temp.t_id(v.org), pg_temp.t_id(1200 + v.n), 0, CASE WHEN v.status = 'published' THEN 1 END, pg_temp.t_content(v.n, v.programs::JSONB), pg_temp.t_id(1291),
    v.status, 'synthetic', pg_temp.t_id(301), CASE WHEN v.status = 'published' THEN pg_temp.t_id(301) END, CASE WHEN v.status = 'published' THEN clock_timestamp() END
  FROM (VALUES
    (1, 1, 'published', '[{"id":"med","title":"Клиническая медицина","level":"bachelor","language":"Английский","summary":"Synthetic"},{"id":"lang","title":"Языковой год","level":"language","language":"Китайский","summary":"Synthetic"},{"id":"law","title":"Право","level":"master","language":null,"summary":"Synthetic"}]'),
    (2, 1, 'published', '[{"id":"it","title":"Компьютерные науки","level":"bachelor","language":"Китайский","summary":"Synthetic"}]'),
    (3, 1, 'draft', '[{"id":"med","title":"Клиническая медицина","level":"bachelor","language":"Английский","summary":"Synthetic"}]'),
    (4, 2, 'published', '[{"id":"med","title":"Клиническая медицина","level":"bachelor","language":"Английский","summary":"Synthetic"}]'),
    (5, 1, 'published', '[{"id":"biz","title":"Бизнес","level":"bachelor","language":"Английский","summary":"Synthetic"}]')) v(n, org, status, programs);
INSERT INTO platform.catalog_costs (id, organization_id, institution_id, program_id, study_level, teaching_language, cost_kind, period,
  amount_min_minor, currency, source_kind, source_name, source_url, verified_on, status, published_at, published_by_membership_id, request_id,
  created_by_membership_id, updated_by_membership_id)
  SELECT pg_temp.t_id(1220 + v.n), pg_temp.t_id(1), pg_temp.t_id(1200 + v.inst), v.program, 'bachelor', NULL, v.kind, v.period, v.amount, 'CNY', 'official', 'Official site',
    'https://university.example.edu/fees', DATE '2026-11-20', v.status, clock_timestamp(), pg_temp.t_id(301), pg_temp.t_id(1240 + v.n), pg_temp.t_id(301), pg_temp.t_id(301)
  FROM (VALUES (1, 1, 'med', 'tuition', 'year', 2600000, 'published'), (2, 2, 'it', 'tuition', 'semester', 1000000, 'published'),
    (3, 2, 'it', 'accommodation', 'month', 80000, 'published'), (4, 2, 'it', 'tuition', 'year', 100, 'draft')) v(n, inst, program, kind, period, amount, status);
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE t_red(label TEXT PRIMARY KEY, redemption UUID);
CREATE FUNCTION pg_temp.t_redeem(p_label TEXT, p_actor INTEGER, p_org INTEGER, p_purpose TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v JSONB; r JSONB;
BEGIN
  v := pg_temp.t_staff(p_actor, format('SELECT platform.ai_agent_ticket_v1(%L, %L, %L, %L)', pg_temp.t_id(p_org), p_purpose,
    CASE WHEN p_purpose = 'answer' THEN pg_temp.t_id(501) END, CASE WHEN p_purpose = 'answer' THEN pg_temp.t_id(10130) END));
  IF v ? 'error' THEN RAISE EXCEPTION 'ATOOLS: ticket % refused: %', p_label, v; END IF;
  r := pg_temp.t_agent(format('SELECT platform_ai_agent.redeem_ticket_v1(%L, %L)', v ->> 'ticket', p_purpose));
  IF r ? 'error' THEN RAISE EXCEPTION 'ATOOLS: redemption % refused: %', p_label, r; END IF;
  INSERT INTO t_red VALUES (p_label, (r ->> 'redemptionId')::UUID);
END
$$;
SELECT pg_temp.t_redeem('chat', 1, 1, 'answer');
SELECT pg_temp.t_redeem('lab', 1, 1, 'laboratory');
SELECT pg_temp.t_redeem('foreign', 3, 2, 'laboratory');
-- One tool call: its JSON, or {"error"}.
CREATE FUNCTION pg_temp.t_tool(p_label TEXT, p_name TEXT, p_args JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t_agent(format('SELECT platform_ai_agent.%I(%L, %L::jsonb)', p_name, (SELECT redemption FROM t_red WHERE label = p_label), p_args))
$$;
CREATE FUNCTION pg_temp.t_topics(p JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE((SELECT string_agg(e ->> 'topic', ' ' ORDER BY o) FROM jsonb_array_elements(p -> 'facts') WITH ORDINALITY x(e, o)), p::TEXT)
$$;
CREATE FUNCTION pg_temp.t_names(p JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE((SELECT string_agg(e ->> 'name', ' | ' ORDER BY o) FROM jsonb_array_elements(p -> 'universities') WITH ORDINALITY x(e, o)), p::TEXT)
$$;

-- 1. Posture.
SELECT pg_temp.t_assert(NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['platform_private.ai_lead_profile(uuid,uuid)', 'platform_private.ai_tool_ticket(uuid)', 'platform_private.ai_tool_texts(jsonb,integer,text)',
      'platform_private.company_facts_bump_knowledge()', 'platform_private.ai_cost_yearly(bigint,text)', 'platform_ai_agent.facts_v1(uuid,jsonb)', 'platform_ai_agent.catalog_v1(uuid,jsonb)', 'platform_ai_agent.packages_v1(uuid)']) f(name)
    CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role', 'evo_ai_agent']) r(name)
  WHERE has_function_privilege(r.name, f.name::REGPROCEDURE, 'EXECUTE') <> (r.name = 'evo_ai_agent' AND f.name LIKE 'platform\_ai\_agent.%')),
  'only the assistant service runs the tools, nobody runs the helpers');

-- 2. The whole chat and the card.
SELECT pg_temp.t_agent(format('SELECT platform_ai_agent.conversation_context_v1(%L)', redemption)) AS ctx FROM t_red WHERE label = 'chat' \gset
SELECT pg_temp.t_assert(jsonb_array_length(:'ctx'::JSONB -> 'messages') = 130 AND (:'ctx'::JSONB ->> 'messageCount')::INTEGER = 130
  AND :'ctx'::JSONB #>> '{messages,0,text}' = 'сообщение 1' AND :'ctx'::JSONB #>> '{messages,129,text}' = 'сообщение 130', 'the whole chat, oldest first: ' || left(:'ctx', 300));
SELECT pg_temp.t_assert(:'ctx'::JSONB -> 'profile' = '{"age":"17","grade":"11 класс","language_level":"A1","countries":"Китай"}'::JSONB,
  'the card without a phone, an e-mail or blanks: ' || COALESCE(:'ctx'::JSONB ->> 'profile', 'NULL'));
SELECT pg_temp.t_assert(platform_private.ai_lead_profile(pg_temp.t_id(1), pg_temp.t_id(501)) -> 'grade' = '"11 класс"'::JSONB, 'an ordinary value is read');
SAVEPOINT private_values;
CREATE FUNCTION pg_temp.t_grade(p_value TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  UPDATE platform_private.lead_sale_conditions SET fields = fields || jsonb_build_object('education_grade', p_value) WHERE lead_id = pg_temp.t_id(702);
  RETURN platform_private.ai_lead_profile(pg_temp.t_id(1), pg_temp.t_id(501)) ->> 'grade';
END
$$;
SET LOCAL session_replication_role = replica;
SELECT pg_temp.t_assert(pg_temp.t_grade(v) IS NULL, 'a document number or a phone stays in the card: ' || v)
  FROM unnest(ARRAY['паспорт N1234567', 'AN1234567', 'ID 1234567', 'тел. 0555/12/34/56', '0555–12–34–56']) v;
SELECT pg_temp.t_assert(pg_temp.t_grade(v) = v, 'an ordinary number is read: ' || v) FROM unnest(ARRAY['до 300000 сомов', 'USD 5000', 'IELTS 6.5', 'сентябрь 2027']) v;
SET LOCAL session_replication_role = origin;
ROLLBACK TO SAVEPOINT private_values;
SAVEPOINT long_chat;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.communication_messages(id, organization_id, conversation_id, sender_participant_id, direction, body_text, language,
  source_webhook_event_id, created_at, message_identity_source)
  SELECT pg_temp.t_id(20000 + n), pg_temp.t_id(1), pg_temp.t_id(501), pg_temp.t_id(902), 'outbound', 'раньше ' || n, 'ru', pg_temp.t_id(901),
    clock_timestamp() - INTERVAL '3 days' + n * INTERVAL '1 minute', 'private_waha_history_binding' FROM generate_series(1, 500) n;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.t_agent(format('SELECT platform_ai_agent.conversation_context_v1(%L)', redemption)) AS ctx FROM t_red WHERE label = 'chat' \gset
SELECT pg_temp.t_assert(jsonb_array_length(:'ctx'::JSONB -> 'messages') = 500 AND (:'ctx'::JSONB ->> 'messageCount')::INTEGER = 630
  AND :'ctx'::JSONB #>> '{messages,499,text}' = 'сообщение 130', 'an unusually long chat keeps its latest 500 messages');
ROLLBACK TO SAVEPOINT long_chat;

-- 3. Prices of a fact.
CREATE FUNCTION pg_temp.t_save(p_fact INTEGER, p_patch JSONB, p_request INTEGER, p_actor INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t_staff(p_actor, format('SELECT platform.ai_company_facts_save_v1(%L, %L, %L::jsonb, %L)', pg_temp.t_id(1), pg_temp.t_id(p_fact), p_patch, pg_temp.t_id(p_request)))
$$;
SAVEPOINT prices;
SELECT knowledge_version AS kv FROM platform_private.ai_settings WHERE organization_id = pg_temp.t_id(1) \gset
SELECT pg_temp.t_assert(pg_temp.t_save(1102, '{"clientPrice":"500 $"}', 3101) ->> 'message' = 'company_fact_verification_required', 'a price needs a verification');
SELECT pg_temp.t_assert(pg_temp.t_save(1102, jsonb_build_object('clientPrice', repeat('9', 201), 'markVerified', TRUE), 3102) ->> 'message' = 'company_fact_invalid_patch', 'a price has a limit');
SELECT pg_temp.t_assert(pg_temp.t_save(1102, '{"clientPrice":"500 $","markVerified":true}', 3103, 2) ->> 'error' = '42501', 'a member without the right changes nothing');
SELECT pg_temp.t_save(1102, '{"clientPrice":" 500 $ ","internalPrice":"450 $","clientWordingRu":"Стоимость — 500 $","markVerified":true}', 3104) AS saved \gset
SELECT pg_temp.t_assert(:'saved'::JSONB -> 'changed' = '["clientPrice","internalPrice","clientWordingRu","verified"]', 'the prices are saved: ' || :'saved');
SELECT pg_temp.t_assert((SELECT (f.client_price, f.internal_price, f.client_wording_ru, f.supersedes_id) IS NOT DISTINCT FROM ('500 $', '450 $', 'Стоимость — 500 $', pg_temp.t_id(1102))
  AND platform_private.company_fact_json(f) ->> 'internalPrice' = '450 $' FROM platform_private.company_facts f WHERE f.id = (:'saved'::JSONB ->> 'factId')::UUID), 'the new version holds them');
SELECT pg_temp.t_assert((SELECT knowledge_version > :kv FROM platform_private.ai_settings WHERE organization_id = pg_temp.t_id(1)), 'a changed fact makes prepared answers stale');
SELECT pg_temp.t_assert(pg_temp.t_save(1102, '{"clientPrice":" 500 $ ","internalPrice":"450 $","clientWordingRu":"Стоимость — 500 $","markVerified":true}', 3104) ->> 'factId' = :'saved'::JSONB ->> 'factId',
  'the repeated request is one change');
SELECT pg_temp.t_assert((pg_temp.t_staff(1, format('SELECT platform.ai_company_facts_save_v1(%L, %L, ''{"internalPrice":null,"markVerified":true}'', %L)', pg_temp.t_id(1), :'saved'::JSONB ->> 'factId', pg_temp.t_id(3105))) -> 'changed')
  = '["internalPrice","verified"]', 'a price can be taken away');
ROLLBACK TO SAVEPOINT prices;
SELECT platform_private.ai_agents_ensure_rows(pg_temp.t_id(1));
UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.t_id(1);
CREATE FUNCTION pg_temp.t_agent_facts(p_key TEXT, p_args JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t_call('service_role', '{"role":"service_role"}', format('SELECT platform.ai_agent_tool_get_company_facts_v1(%L, %L, %L::jsonb)', pg_temp.t_id(1), p_key, p_args))
$$;
SELECT pg_temp.t_assert(r::TEXT LIKE '%от 1 000 $%' AND r::TEXT NOT LIKE '%900 $%' AND r::TEXT NOT LIKE '%internal_price%', 'the sales agent sees the client price only: ' || r::TEXT)
  FROM pg_temp.t_agent_facts('sales', '{}') r;
SELECT pg_temp.t_assert(NOT r ? 'error' AND r::TEXT NOT LIKE '%900 $%' AND r::TEXT NOT LIKE '%internal_price%', 'an agent that writes to clients cannot ask for the internal price: ' || r::TEXT)
  FROM pg_temp.t_agent_facts('sales', '{"audience":"both"}') r;
SELECT pg_temp.t_assert(r::TEXT LIKE '%900 $%', 'the director sees the internal price too: ' || r::TEXT) FROM pg_temp.t_agent_facts('director', '{}') r;

-- 4. Facts for the chat.
SELECT pg_temp.t_tool('chat', 'facts_v1', '{"texts":["сколько стоит сопровождение поступления"],"countries":["cn"],"topics":["payments"]}') AS f \gset
SELECT pg_temp.t_assert(pg_temp.t_topics(:'f') = 'payments.cn.service payments.general', 'the country''s own facts, client first, retired and foreign ones never: ' || :'f');
SELECT pg_temp.t_assert(:'f'::JSONB #>> '{facts,0,clientPrice}' = 'от 1 000 $' AND :'f'::JSONB #>> '{facts,0,internalPrice}' = '900 $ при оплате сразу'
  AND :'f'::JSONB #>> '{facts,1,audience}' = 'internal' AND NOT (:'f'::JSONB -> 'facts' -> 1 ? 'clientPrice') AND :'f'::JSONB ->> 'today' IS NOT NULL, 'the prices come with the fact');
SELECT pg_temp.t_assert(pg_temp.t_topics(pg_temp.t_tool('chat', 'facts_v1', '{"texts":["виза"]}')) = 'visa.cn.term', 'by words alone');
SELECT pg_temp.t_assert(pg_temp.t_topics(pg_temp.t_tool('chat', 'facts_v1', $j${"texts":["it's \\ & | ! ( :* '' визы"]}$j$)) = 'visa.cn.term', 'client punctuation is text, not a query');
SELECT pg_temp.t_assert(pg_temp.t_tool('chat', 'facts_v1', '{"texts":["и на"]}') -> 'facts' = '[]', 'no words - no facts, no error');
SELECT pg_temp.t_assert(pg_temp.t_topics(pg_temp.t_tool('foreign', 'facts_v1', '{"texts":["сопровождение"]}')) = 'payments.cn.service'
  AND pg_temp.t_tool('foreign', 'facts_v1', '{"texts":["сопровождение"]}') #>> '{facts,0,factId}' = pg_temp.t_id(1106)::TEXT, 'the organization comes from the ticket');

-- 5. The catalogue.
SELECT pg_temp.t_tool('chat', 'catalog_v1', '{"countries":["cn"]}') AS c \gset
SELECT pg_temp.t_assert(pg_temp.t_names(:'c') = 'Synthetic City College | Synthetic Medical University' AND (:'c'::JSONB ->> 'total')::INTEGER = 2,
  'published universities of the country, the cheapest year first (two semesters are 20 000): ' || :'c');
SELECT pg_temp.t_assert((:'c'::JSONB #>> '{universities,0,costs,0,amount}')::NUMERIC = 10000 AND :'c'::JSONB #>> '{universities,0,costs,0,period}' = 'semester'
  AND :'c'::JSONB #>> '{universities,0,costs,0,program}' = 'Компьютерные науки' AND :'c'::JSONB #>> '{universities,0,costs,0,checkedOn}' = '2026-11-20'
  AND jsonb_array_length(:'c'::JSONB #> '{universities,0,costs}') = 2, 'the price as published, with its date; a draft price is not shown: ' || :'c');
SELECT pg_temp.t_assert(pg_temp.t_names(pg_temp.t_tool('chat', 'catalog_v1', a::JSONB)) = want, a) FROM (VALUES
  ('{"cities":["гуанчжоу"]}', 'Synthetic Medical University'),
  ('{"names":["city college"]}', 'Synthetic City College'),
  ('{"countries":["cn"],"programs":["медицин"],"level":"bachelor"}', 'Synthetic Medical University'),
  ('{"countries":["cn"],"language":"chinese","level":"bachelor"}', 'Synthetic City College'),
  ('{"countries":["cn"],"language":"chinese","level":"master"}', 'Synthetic Medical University'),
  ('{"countries":["cn"],"language":"english"}', 'Synthetic Medical University'),
  ('{"countries":["my"]}', 'Synthetic Malaysia University')) v(a, want);
SELECT pg_temp.t_assert(pg_temp.t_tool('chat', 'catalog_v1', '{"countries":["cn"],"programs":["юриспруденция"]}') = '{"total":0,"universities":[]}', 'nothing fits');
SELECT pg_temp.t_assert(pg_temp.t_names(pg_temp.t_tool('foreign', 'catalog_v1', '{"countries":["cn"]}')) = 'Foreign Synthetic University', 'another organization has its own catalogue');
-- Prices are compared only with comparable ones.
SAVEPOINT prices_compared;
CREATE FUNCTION pg_temp.t_cost(p_n INTEGER, p_inst INTEGER, p_kind TEXT, p_period TEXT, p_amount BIGINT, p_currency TEXT) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.catalog_costs (id, organization_id, institution_id, program_id, study_level, teaching_language, cost_kind, period,
    amount_min_minor, currency, source_kind, source_name, source_url, verified_on, status, published_at, published_by_membership_id, request_id,
    created_by_membership_id, updated_by_membership_id)
  SELECT pg_temp.t_id(1260 + p_n), c.organization_id, pg_temp.t_id(1200 + p_inst), NULL, NULL, NULL, (jsonb_populate_record(c, jsonb_build_object('cost_kind', p_kind))).cost_kind,
    (jsonb_populate_record(c, jsonb_build_object('period', p_period))).period, p_amount, p_currency, c.source_kind, c.source_name, c.source_url, c.verified_on, c.status,
    c.published_at, c.published_by_membership_id, pg_temp.t_id(1280 + p_n), c.created_by_membership_id, c.updated_by_membership_id
  FROM platform.catalog_costs c WHERE c.id = pg_temp.t_id(1221)
$$;
SET LOCAL session_replication_role = replica;
SELECT pg_temp.t_cost(1, 2, 'accommodation', 'day', 5000, 'CNY'), pg_temp.t_cost(2, 1, 'accommodation', 'day', 4000, 'CNY'), pg_temp.t_cost(3, 1, 'accommodation', 'week', 20000, 'CNY');
INSERT INTO platform.catalog_institutions (id, organization_id, institution_kind, institution_name, country_code, city, source_registry_id,
  source_revision, import_batch_id, source_record_key, approved_by_membership_id)
  SELECT pg_temp.t_id(1200 + v.n), pg_temp.t_id(1), 'university', v.name, 'MY', 'Пенанг', pg_temp.t_id(1291), 'synthetic', pg_temp.t_id(1292), 'rec_' || lpad(v.n::TEXT, 32, '0'), pg_temp.t_id(301)
  FROM (VALUES (6, 'Synthetic Dollar University'), (7, 'Synthetic Ringgit University')) v(n, name);
INSERT INTO platform_private.university_catalog_publications (id, organization_id, institution_id, base_version, version, content, source_registry_id,
  status, reason, created_by_membership_id, reviewed_by_membership_id, reviewed_at)
  SELECT pg_temp.t_id(1210 + n), pg_temp.t_id(1), pg_temp.t_id(1200 + n), 0, 1, pg_temp.t_content(n, '[{"id":"biz","title":"Бизнес","level":"bachelor","language":"Английский","summary":"Synthetic"}]'),
    pg_temp.t_id(1291), 'published', 'synthetic', pg_temp.t_id(301), pg_temp.t_id(301), clock_timestamp() FROM unnest(ARRAY[6, 7]) n;
SELECT pg_temp.t_cost(4, 5, 'tuition', 'year', 3000000, 'MYR'), pg_temp.t_cost(5, 6, 'tuition', 'year', 800000, 'USD'), pg_temp.t_cost(6, 7, 'tuition', 'year', 2000000, 'MYR'),
  pg_temp.t_cost(7, 7, 'tuition', 'program', 1900000, 'MYR');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.t_tool('chat', 'catalog_v1', '{"countries":["cn"]}') AS c \gset
SELECT pg_temp.t_assert((SELECT string_agg(e ->> 'period' || ' ' || (e ->> 'amount')::NUMERIC::INTEGER, ', ') FROM jsonb_array_elements(:'c'::JSONB -> 'universities') u, jsonb_array_elements(u -> 'costs') e
    WHERE u ->> 'name' = 'Synthetic City College' AND e ->> 'kind' = 'accommodation') = 'month 800', 'a daily price does not push out the monthly one: ' || :'c');
SELECT pg_temp.t_assert((SELECT string_agg(e ->> 'period' || ' ' || (e ->> 'amount')::NUMERIC::INTEGER, ', ') FROM jsonb_array_elements(:'c'::JSONB -> 'universities') u, jsonb_array_elements(u -> 'costs') e
    WHERE u ->> 'name' = 'Synthetic Medical University' AND e ->> 'kind' = 'accommodation') = 'week 200', 'with no other price the cheaper short one is shown with its period: ' || :'c');
SELECT pg_temp.t_tool('chat', 'catalog_v1', '{"countries":["my"]}') AS c \gset
SELECT pg_temp.t_assert(pg_temp.t_names(:'c') = 'Synthetic Ringgit University | Synthetic Dollar University | Synthetic Malaysia University',
  'each currency has its own cheapest, 8 000 dollars are not below 20 000 ringgit: ' || :'c');
SELECT pg_temp.t_assert(:'c'::JSONB #>> '{universities,0,costs,0,period}' = 'year' AND :'c'::JSONB #>> '{universities,0,costs,1,period}' = 'program', 'a whole programme is not compared with a year: ' || :'c');
ROLLBACK TO SAVEPOINT prices_compared;
SAVEPOINT brain;
SELECT pg_temp.t_assert(NOT r ? 'error', 'the assistant''s catalogue cannot be closed here: ' || r::TEXT) FROM pg_temp.t_tool('lab', 'catalog_v1', '{"countries":["cn"]}') r;
ROLLBACK TO SAVEPOINT brain;

-- 6. Packages.
SELECT platform_private.inbox_quick_replies_seed_v1();
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.kb_blobs(id, organization_id, area, sha256, byte_size, owner_membership_id, state, scan_status)
  VALUES (pg_temp.t_id(1501), pg_temp.t_id(1), 'internal', encode(sha256('atools'), 'hex'), 1000, pg_temp.t_id(301), 'ready', 'clean');
INSERT INTO platform_private.kb_nodes(id, organization_id, area, parent_id, kind, title, body, blob_id, mime_type, updated_by) VALUES
  (pg_temp.t_id(1511), pg_temp.t_id(1), 'internal', platform_private.quick_replies_folder(pg_temp.t_id(1)), 'page', 'Колледж Пример', 'Фото и программы', NULL, 'application/octet-stream', pg_temp.t_id(301)),
  (pg_temp.t_id(1512), pg_temp.t_id(1), 'internal', platform_private.quick_replies_folder(pg_temp.t_id(1)), 'page', 'Только текст', 'Без файлов', NULL, 'application/octet-stream', pg_temp.t_id(301));
INSERT INTO platform_private.quick_reply_attachments(organization_id, node_id, position, file_name, mime_type, blob_id, link_token)
  VALUES (pg_temp.t_id(1), pg_temp.t_id(1511), 1, 'Фото.jpg', 'image/jpeg', pg_temp.t_id(1501), repeat('a', 43));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.t_agent(format('SELECT platform_ai_agent.packages_v1(%L)', redemption)) AS p FROM t_red WHERE label = 'chat' \gset
SELECT pg_temp.t_assert(:'p'::JSONB = jsonb_build_object('packages', jsonb_build_array(jsonb_build_object('id', pg_temp.t_id(1511), 'title', 'Колледж Пример',
  'body', 'Фото и программы', 'files', 1))), 'packages with files only, without links: ' || :'p');
SELECT pg_temp.t_assert(pg_temp.t_agent(format('SELECT platform_ai_agent.packages_v1(%L)', redemption)) ->> 'error' = '42501', 'the laboratory has no member chat and no packages') FROM t_red WHERE label = 'lab';

-- 7. Tickets and arguments.
SELECT pg_temp.t_assert(pg_temp.t_agent(format('SELECT platform_ai_agent.%I(%L, ''{"texts":["виза"],"countries":["cn"]}''::jsonb - %L)', f, gen_random_uuid(), CASE f WHEN 'catalog_v1' THEN 'texts' ELSE '' END)) ->> 'error' = '42501',
  f || ' without a ticket') FROM unnest(ARRAY['facts_v1', 'catalog_v1']) f;
SELECT pg_temp.t_assert(pg_temp.t_tool('chat', f, a::JSONB) ->> 'message' = 'ai_tool_invalid_arguments', f || ' ' || a) FROM (VALUES
  ('facts_v1', '{}'), ('facts_v1', '[]'), ('facts_v1', '{"texts":["a"],"more":1}'), ('facts_v1', '{"texts":["1","2","3","4","5"]}'), ('facts_v1', '{"texts":[1]}'),
  ('facts_v1', '{"texts":["a"],"countries":["CHN"]}'), ('catalog_v1', '{}'), ('catalog_v1', '{"level":"bachelor"}'), ('catalog_v1', '{"countries":["cn"],"level":"school"}'),
  ('catalog_v1', '{"countries":["cn"],"language":"korean"}'), ('catalog_v1', '{"names":["%"]}')) v(f, a);
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_tickets SET used_at = clock_timestamp() - INTERVAL '6 minutes' WHERE id = (SELECT redemption FROM t_red WHERE label = 'chat');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.t_assert(pg_temp.t_tool('chat', 'facts_v1', '{"texts":["виза"]}') ->> 'message' = 'ai_redemption_invalid', 'an old ticket reads nothing');

\echo ASSISTANT_CONTEXT_TOOLS_SUITE_PASSED
ROLLBACK;
