\set ON_ERROR_STOP on
-- Boundary suite for migration 476 «проверка согласия по чату считается только по делам этого чата». Runs right after
-- 476, matched by name, in one transaction that is rolled back; synthetic organization, clients, leads, cases and chats,
-- nothing is sent. Proves: the chat gate answers as before for every way a chat reaches a case (the case of the chat,
-- its client, its lead, the lead's client, another lead of the client, nothing) in every consent state; one refusal closes
-- a chat that reaches two cases; and a student's consent is read only for the cases of that chat, not for every case of
-- the organization.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo A476_AI_CHAT_CONSENT_SPEED_SUITE_START

CREATE FUNCTION pg_temp.a476_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a476_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A476: %', message; END IF;
END
$$;

-- Fixture: one student with a portal account (membership 301) behind the linked cases, and a second one (membership 303)
-- who declined, behind one of the two cases of chat 907.
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a476_id(1), 'A476 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  (pg_temp.a476_id(101), 'a476@example.invalid', '{}'::JSONB),
  (pg_temp.a476_id(102), 'a476-declined@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.a476_id(201), pg_temp.a476_id(101), 'A476 Student', 'active', 1),
  (pg_temp.a476_id(202), pg_temp.a476_id(102), 'A476 Other Student', 'active', 1);

SET LOCAL session_replication_role = replica;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a476_id(m.id), pg_temp.a476_id(1), pg_temp.a476_id(m.profile), 'active', 'student',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1)
  FROM (VALUES (301, 201), (303, 202)) AS m(id, profile);
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name, lifecycle_state, created_at, updated_at)
  SELECT pg_temp.a476_id(500 + n), pg_temp.a476_id(1), 'A476 Клиент ' || n,
    platform_private.normalize_person_name('A476 Клиент ' || n), 'active', clock_timestamp(), clock_timestamp()
  FROM generate_series(1, 7) n;
-- Leads 601..606 belong to clients 501..506; lead 615 is a second lead of client 505.
INSERT INTO platform.leads (id, organization_id, client_id, stage_key, source_key, lifecycle_state, interest_direction,
  created_at, updated_at)
  SELECT pg_temp.a476_id(600 + n), pg_temp.a476_id(1), pg_temp.a476_id(500 + (CASE WHEN n = 15 THEN 5 ELSE n END)),
    'new', 'whatsapp', 'open', 'CN', clock_timestamp(), clock_timestamp()
  FROM unnest(ARRAY[1, 2, 3, 4, 5, 6, 15]) n;
-- Cases: 701 is named by the chat itself; 702 knows the client; 703 the lead; 704 the client of the chat's lead;
-- 705 only another lead of the chat's client. 706 and 707 are the two cases of chat 907 (707 is the other student's).
-- 800..839 belong to nobody in any chat.
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, canonical_client_id, canonical_lead_id,
  created_at, updated_at)
  SELECT pg_temp.a476_id(c.id), pg_temp.a476_id(1),
    CASE WHEN c.id = 707 THEN pg_temp.a476_id(303) WHEN c.id < 800 THEN pg_temp.a476_id(301) END,
    pg_temp.a476_id(302), 'a476-case-' || c.id, 'A476 Student ' || c.id, 'China', 'bachelor', 'CN', 'intake', 'pending',
    pg_temp.a476_id(401), 1, 'CN', 'new', pg_temp.a476_id(c.client), pg_temp.a476_id(c.lead), clock_timestamp(), clock_timestamp()
  FROM (
    SELECT 701 AS id, 501 AS client, NULL::INTEGER AS lead UNION ALL SELECT 702, 502, NULL
    UNION ALL SELECT 703, NULL, 603 UNION ALL SELECT 704, 504, NULL UNION ALL SELECT 705, NULL, 615
    UNION ALL SELECT 706, NULL, NULL UNION ALL SELECT 707, 507, NULL
    UNION ALL SELECT 800 + n, NULL, NULL FROM generate_series(0, 39) n
  ) AS c;
-- Chats (all in the sales queue): 901 names the case 701, 902 the client, 903 the lead, 904 only the lead of 704's client,
-- 905 the client whose other lead has a case, 906 a client and lead without any case, 907 the case 706 and a client whose
-- own case 707 is the declined student's.
INSERT INTO platform.communication_conversations (id, organization_id, responsible_sales_membership_id, queue, subject,
  current_scope_id, current_scope_version, created_from_webhook_event_id, waha_session_name, student_case_id,
  canonical_client_id, canonical_lead_id, sales_authority_source, amocrm_account_id, amocrm_lead_id, amocrm_contact_id)
  SELECT pg_temp.a476_id(c.id), pg_temp.a476_id(1), pg_temp.a476_id(302), 'sales', 'A476 chat ' || c.id,
    pg_temp.a476_id(401), 1, pg_temp.a476_id(c.id + 2000), 'crm_primary', pg_temp.a476_id(c.case_id),
    pg_temp.a476_id(c.client), pg_temp.a476_id(c.lead), 'provider_linked', 1, c.id, c.id
  FROM (VALUES
    (901, 701, NULL::INTEGER, NULL::INTEGER), (902, NULL, 502, NULL), (903, NULL, NULL, 603), (904, NULL, NULL, 604),
    (905, NULL, 505, NULL), (906, NULL, 506, 606), (907, 706, 507, NULL)
  ) AS c(id, case_id, client, lead);
SET LOCAL session_replication_role = origin;
INSERT INTO platform_private.student_ai_consents(organization_id, auth_user_id, status, policy_version, source)
  VALUES (pg_temp.a476_id(1), pg_temp.a476_id(102), 'declined', platform_private.student_ai_consent_policy_version(),
    'portal_web');

CREATE FUNCTION pg_temp.a476_allowed() RETURNS TEXT LANGUAGE SQL VOLATILE AS $$
  SELECT string_agg(CASE WHEN platform_private.ai_agent_conversation_ai_allowed(pg_temp.a476_id(1), pg_temp.a476_id(n))
    THEN 'yes' ELSE 'no' END, ' ' ORDER BY n)
  FROM generate_series(901, 907) n
$$;
CREATE FUNCTION pg_temp.a476_consent(p_status TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM platform_private.student_ai_consents WHERE auth_user_id = pg_temp.a476_id(101);
  IF p_status IS NOT NULL THEN
    INSERT INTO platform_private.student_ai_consents(organization_id, auth_user_id, status, policy_version, source)
    VALUES (pg_temp.a476_id(1), pg_temp.a476_id(101), p_status, platform_private.student_ai_consent_policy_version(), 'portal_web');
  END IF;
END
$$;

-- 1. The answers: a student with a portal account who has not answered, declined, then allowed. Chat 906 has no case;
-- chat 907 stays closed by the other student's refusal whatever the first one answers.
SELECT pg_temp.a476_consent(NULL);
SELECT pg_temp.a476_assert(pg_temp.a476_allowed() = 'no no no no no yes no', 'not asked yet: ' || pg_temp.a476_allowed());
SELECT pg_temp.a476_consent('declined');
SELECT pg_temp.a476_assert(pg_temp.a476_allowed() = 'no no no no no yes no', 'declined: ' || pg_temp.a476_allowed());
SELECT pg_temp.a476_consent('granted');
SELECT pg_temp.a476_assert(pg_temp.a476_allowed() = 'yes yes yes yes yes yes no', 'granted: ' || pg_temp.a476_allowed());
-- Without a portal account only a refusal closes the chat.
UPDATE platform.organization_memberships SET status = 'suspended' WHERE id = pg_temp.a476_id(301);
SELECT pg_temp.a476_consent(NULL);
SELECT pg_temp.a476_assert(pg_temp.a476_allowed() = 'yes yes yes yes yes yes no', 'no portal: ' || pg_temp.a476_allowed());
SELECT pg_temp.a476_consent('declined');
SELECT pg_temp.a476_assert(pg_temp.a476_allowed() = 'no no no no no yes no', 'no portal, declined: ' || pg_temp.a476_allowed());

-- 2. The consent is read only for the cases of the chat: one case for a linked chat (two for chat 907), none for an
-- unlinked one, although the organization has 47. The counting stand-in replaces the real check for the rest of this transaction only.
CREATE TEMP SEQUENCE a476_calls;
CREATE OR REPLACE FUNCTION platform_private.ai_agent_student_ai_allowed(p_organization_id UUID, p_student_case_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  PERFORM nextval('pg_temp.a476_calls');
  RETURN TRUE;
END
$f$;
CREATE FUNCTION pg_temp.a476_reads(p_conversation INTEGER) RETURNS BIGINT LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_before BIGINT; v_after BIGINT;
BEGIN
  SELECT CASE WHEN is_called THEN last_value ELSE 0 END INTO v_before FROM pg_temp.a476_calls;
  PERFORM platform_private.ai_agent_conversation_ai_allowed(pg_temp.a476_id(1), pg_temp.a476_id(p_conversation));
  SELECT CASE WHEN is_called THEN last_value ELSE 0 END INTO v_after FROM pg_temp.a476_calls;
  RETURN v_after - v_before;
END
$$;
SELECT pg_temp.a476_assert(
  pg_temp.a476_reads(901) = 1 AND pg_temp.a476_reads(902) = 1 AND pg_temp.a476_reads(903) = 1
  AND pg_temp.a476_reads(904) = 1 AND pg_temp.a476_reads(905) = 1 AND pg_temp.a476_reads(906) = 0
  AND pg_temp.a476_reads(907) = 2,
  'consent is read for the cases of the chat only');

\echo A476_AI_CHAT_CONSENT_SPEED_SUITE_PASSED
ROLLBACK;
