\set ON_ERROR_STOP on

-- Migration 505: «Удалить» every row of «Оплата» (unpaid payment, open remainder, recorded payment or refund) and
-- «Вернуть». Every reader behaves as if a deleted payment had not been recorded; after a restore exactly as before.
-- Synthetic data only; everything is rolled back.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

-- «История» (132) calls auth.role(), which managed Supabase Auth owns. The same transaction-local stand-in as in 241's suite.
DO $a505_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a505_auth_role$;

CREATE FUNCTION pg_temp.a505_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('50500000-0000-4000-8000-'||lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a505_assert(p_condition BOOLEAN, p_message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Migration 505 assertion failed: %', p_message; END IF;
END $$;
-- Runs one command as the current role and insists on the refusal.
CREATE FUNCTION pg_temp.a505_refused(p_sql TEXT, p_state TEXT, p_message TEXT, p_label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state OR (p_message IS NOT NULL AND SQLERRM <> p_message) THEN
      RAISE EXCEPTION 'Migration 505 %: expected % %, got % %', p_label, p_state, p_message, SQLSTATE, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Migration 505 %: the command was accepted', p_label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.a505_id(INTEGER), pg_temp.a505_assert(BOOLEAN, TEXT),
  pg_temp.a505_refused(TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

INSERT INTO platform.organizations (id, name) VALUES (pg_temp.a505_id(1), 'Migration 505 synthetic organization');
INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
VALUES (pg_temp.a505_id(2), pg_temp.a505_id(1), 'organization', pg_temp.a505_id(1), 1);
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  (pg_temp.a505_id(101), 'a505-admin@example.invalid', '{}'), (pg_temp.a505_id(102), 'a505-sales-a@example.invalid', '{}'),
  (pg_temp.a505_id(103), 'a505-sales-b@example.invalid', '{}'), (pg_temp.a505_id(104), 'a505-curator@example.invalid', '{}'),
  (pg_temp.a505_id(105), 'a505-student@example.invalid', '{}');
INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.a505_id(201), pg_temp.a505_id(101), 'A505 Admin', 'active', 1),
  (pg_temp.a505_id(202), pg_temp.a505_id(102), 'A505 Sales A', 'active', 1),
  (pg_temp.a505_id(203), pg_temp.a505_id(103), 'A505 Sales B', 'active', 1),
  (pg_temp.a505_id(204), pg_temp.a505_id(104), 'A505 Curator', 'active', 1),
  (pg_temp.a505_id(205), pg_temp.a505_id(105), 'A505 Student', 'active', 1);
INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
SELECT pg_temp.a505_id(300 + m.n), pg_temp.a505_id(1), pg_temp.a505_id(200 + m.n), 'active', m.role::platform.business_role,
  (SELECT id FROM platform.role_bundle_versions b WHERE b.role = m.role::platform.business_role AND b.status = 'published'
   ORDER BY b.version DESC LIMIT 1), m.n = 1
FROM (VALUES (1, 'admin'), (2, 'sales'), (3, 'sales'), (4, 'curator'), (5, 'student')) AS m(n, role);

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a505_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a505_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a505_admin_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a505_id(102),
  'claims', jsonb_build_object('sub', pg_temp.a505_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS a505_sales_a_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a505_id(103),
  'claims', jsonb_build_object('sub', pg_temp.a505_id(103), 'role', 'authenticated'))) -> 'claims')::TEXT AS a505_sales_b_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a505_id(105),
  'claims', jsonb_build_object('sub', pg_temp.a505_id(105), 'role', 'authenticated'))) -> 'claims')::TEXT AS a505_student_claims \gset

SET request.jwt.claims TO :'a505_admin_claims';
SET ROLE authenticated;

SELECT platform.staff_role_command(
  pg_temp.a505_id(1), pg_temp.a505_id(401), 0, 'create',
  jsonb_build_object('label', 'A505 case-agreement writers',
    'description', 'Migration 505 synthetic role',
    'permissionKeys', jsonb_build_array('case.read.full', 'case.update.append', 'finance.read.summary')),
  'A505 create role', pg_temp.a505_id(411)
) AS a505_role_created \gset
SELECT pg_temp.a505_assert(
  :'a505_role_created'::JSONB = jsonb_build_object('status','applied','roleId',pg_temp.a505_id(401),'version',1),
  'role creation did not apply as expected');

SELECT platform.staff_role_impact(pg_temp.a505_id(1), pg_temp.a505_id(401), 1) ->> 'impactFingerprint'
  AS a505_role_impact_fingerprint \gset
SELECT platform.staff_role_publish(
  pg_temp.a505_id(1), pg_temp.a505_id(401), 1, :'a505_role_impact_fingerprint',
  'A505 publish role', pg_temp.a505_id(412)
) AS a505_role_published \gset
SELECT (:'a505_role_published'::JSONB ->> 'bundleId') AS a505_role_bundle_id \gset

SELECT platform.staff_role_assignments_save(
  pg_temp.a505_id(1), pg_temp.a505_id(304), 1,
  jsonb_build_array(jsonb_build_object('roleId', pg_temp.a505_id(401),
    'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
  jsonb_build_array(jsonb_build_object('roleId', pg_temp.a505_id(401), 'roleVersion', 2,
    'bundleId', :'a505_role_bundle_id'::UUID, 'bundleVersion', 1)),
  'A505 grant Curator', pg_temp.a505_id(413)
) AS a505_curator_grant \gset

RESET ROLE;
RESET request.jwt.claims;

SELECT pg_temp.a505_assert(
  (:'a505_curator_grant'::JSONB ->> 'status') = 'applied', 'Curator grant did not apply');

-- REBUILD: the grant above bumped the Curator membership's access_version;
-- the claims fetched at the top of this suite are now stale.
SELECT (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a505_id(104), 'claims', jsonb_build_object('sub', pg_temp.a505_id(104), 'role', 'authenticated')
)) -> 'claims')::TEXT AS a505_curator_claims \gset

-- Case k: lead 1000+k (the cost lives in its sale conditions), case 2000+k, curator = 304.
CREATE FUNCTION pg_temp.a505_case(k INTEGER, cost BIGINT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.clients (id, organization_id, display_name, normalized_name)
  VALUES (pg_temp.a505_id(3000 + k), pg_temp.a505_id(1), 'A505 Client ' || k,
    platform_private.normalize_person_name('A505 Client ' || k));
  INSERT INTO platform.leads (id, organization_id, client_id, current_owner_membership_id, stage_key, source_key)
  VALUES (pg_temp.a505_id(1000 + k), pg_temp.a505_id(1), pg_temp.a505_id(3000 + k), pg_temp.a505_id(302), 'new', 'website');
  IF cost IS NOT NULL THEN
    INSERT INTO platform_private.lead_sale_conditions (organization_id, lead_id, fields, revision, updated_by_membership_id)
    VALUES (pg_temp.a505_id(1), pg_temp.a505_id(1000 + k), platform_private.lead_sale_condition_fields(
      jsonb_build_object('service_cost_minor', cost::TEXT, 'service_cost_currency', 'EUR')), 1, pg_temp.a505_id(302));
  END IF;
  INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a505_id(4000 + k), pg_temp.a505_id(1), 'student_case', pg_temp.a505_id(2000 + k), 1);
  SET LOCAL session_replication_role = replica;
  INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, operational_stage, state, handoff_at, current_scope_id, current_scope_version,
    canonical_lead_id, canonical_client_id)
  VALUES (pg_temp.a505_id(2000 + k), pg_temp.a505_id(1), pg_temp.a505_id(302), pg_temp.a505_id(304),
    'synthetic:a505:' || k, 'A505 Case ' || k, 'intake_review', 'active', statement_timestamp(), pg_temp.a505_id(4000 + k), 1,
    pg_temp.a505_id(1000 + k), pg_temp.a505_id(3000 + k));
  SET LOCAL session_replication_role = origin;
END $$;
-- A payment plan row as the automatic creators (281, 307) or an older curator left it. Row r of case k: id 10000+100k+r.
CREATE FUNCTION pg_temp.a505_row(k INTEGER, r INTEGER, amount BIGINT, due DATE DEFAULT NULL, cur TEXT DEFAULT 'EUR')
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.payment_obligations (id, organization_id, student_case_id, label, category, amount_minor, currency,
    due_at, next_action, created_by_membership_id, created_at)
  VALUES (pg_temp.a505_id(10000 + 100 * k + r), pg_temp.a505_id(1), pg_temp.a505_id(2000 + k), 'Row ' || r,
    'evo_service_fee', amount, cur, due, NULL, pg_temp.a505_id(304), statement_timestamp() - interval '10 days' + r * interval '1 minute')
$$;
-- «amount/net paid[x]» per row in creation order; x = archived.
CREATE FUNCTION pg_temp.a505_plan(k INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT string_agg(o.amount_minor || '/' || (o.total_paid_minor - o.total_refunded_minor)
    || CASE WHEN o.archived_at IS NULL THEN '' ELSE 'x' END, ' ' ORDER BY o.created_at, o.id)
  FROM platform.payment_obligations o WHERE o.student_case_id = pg_temp.a505_id(2000 + k)
$$;
CREATE FUNCTION pg_temp.a505_pay(k INTEGER, r INTEGER, req INTEGER, amount BIGINT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.record_case_payment_v1(pg_temp.a505_id(1), pg_temp.a505_id(req), pg_temp.a505_id(2000 + k),
    pg_temp.a505_id(10000 + 100 * k + r), amount, 'EUR', DATE '2026-12-01', NULL)
$$;
CREATE FUNCTION pg_temp.a505_part(k INTEGER, req INTEGER, amount BIGINT) RETURNS UUID LANGUAGE SQL AS $$
  SELECT (platform.save_case_tranche_v1(pg_temp.a505_id(1), pg_temp.a505_id(req), pg_temp.a505_id(2000 + k), NULL,
    amount, 'EUR', DATE '2027-03-01', 'Part ' || req, FALSE) ->> 'payment_obligation_id')::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a505_part(INTEGER, INTEGER, BIGINT) TO authenticated;
-- Commands as the current role.
CREATE FUNCTION pg_temp.a505_del(k INTEGER, req INTEGER, kind TEXT, row_id UUID, expected BIGINT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.delete_case_payment_row_v1(pg_temp.a505_id(1), pg_temp.a505_id(req), pg_temp.a505_id(2000 + k), kind, row_id, expected)
$$;
CREATE FUNCTION pg_temp.a505_back(k INTEGER, req INTEGER, removal UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.restore_case_payment_row_v1(pg_temp.a505_id(1), pg_temp.a505_id(req), pg_temp.a505_id(2000 + k), removal)
$$;
CREATE FUNCTION pg_temp.a505_list(k INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.staff_case_payment_removals_v1(pg_temp.a505_id(2000 + k)) -> 'removals'
$$;
CREATE FUNCTION pg_temp.a505_row_id(k INTEGER, r INTEGER) RETURNS UUID LANGUAGE SQL AS $$
  SELECT pg_temp.a505_id(10000 + 100 * k + r)
$$;
CREATE FUNCTION pg_temp.a505_event(k INTEGER, r INTEGER, amount BIGINT, kind TEXT DEFAULT 'payment') RETURNS UUID LANGUAGE SQL AS $$
  SELECT id FROM platform.payment_event_records WHERE payment_obligation_id = pg_temp.a505_id(10000 + 100 * k + r)
    AND amount_minor = amount AND event_type = kind::platform.payment_event_type ORDER BY created_at DESC, id LIMIT 1
$$;
-- Refused delete or restore with its DETAIL code.
CREATE FUNCTION pg_temp.a505_blocked(p_sql TEXT, p_message TEXT, p_detail TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE d TEXT;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL;
    IF SQLSTATE <> '22023' OR SQLERRM <> p_message OR d <> p_detail THEN
      RAISE EXCEPTION 'Migration 505: expected % %, got % % %', p_message, p_detail, SQLSTATE, SQLERRM, d;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Migration 505: accepted, expected % %', p_message, p_detail;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.a505_pay(INTEGER, INTEGER, INTEGER, BIGINT), pg_temp.a505_del(INTEGER, INTEGER, TEXT, UUID, BIGINT),
  pg_temp.a505_back(INTEGER, INTEGER, UUID), pg_temp.a505_list(INTEGER), pg_temp.a505_row_id(INTEGER, INTEGER),
  pg_temp.a505_blocked(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.a505_event(INTEGER, INTEGER, BIGINT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- Case 1: the student's case. Cost 1800: a paid part with a receipt, a partly paid row and an unpaid part.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a505_case(1, 1800), pg_temp.a505_case(2, 1800), pg_temp.a505_case(3, 1000), pg_temp.a505_case(4, 1800),
  pg_temp.a505_case(5, 1800);
SELECT pg_temp.a505_row(1, 1, 500, DATE '2026-01-10'), pg_temp.a505_row(1, 2, 700, DATE '2026-02-01'),
  pg_temp.a505_row(1, 3, 600, DATE '2026-03-01'),
  pg_temp.a505_row(2, 1, 1800, DATE '2027-01-10'), pg_temp.a505_row(3, 1, 1000), pg_temp.a505_row(4, 1, 800, DATE '2027-01-10'),
  pg_temp.a505_row(5, 1, 800, DATE '2027-01-10');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET student_membership_id = pg_temp.a505_id(305), portal_activated_at = statement_timestamp()
  WHERE id = pg_temp.a505_id(2001);
SET LOCAL session_replication_role = origin;
INSERT INTO platform.membership_scope_assignments (organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, actor_profile_id, reason, request_id)
VALUES (pg_temp.a505_id(1), pg_temp.a505_id(305), pg_temp.a505_id(2), 1, 1, TRUE, 'system', NULL, 'synthetic a505', pg_temp.a505_id(681)),
  (pg_temp.a505_id(1), pg_temp.a505_id(305), pg_temp.a505_id(4001), 1, 1, TRUE, 'system', NULL, 'synthetic a505', pg_temp.a505_id(682));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a505_id(105),
  'claims', jsonb_build_object('sub', pg_temp.a505_id(105), 'role', 'authenticated'))) -> 'claims')::TEXT AS a505_student_claims \gset

SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_pay(1, 1, 601, 500), pg_temp.a505_pay(1, 2, 602, 300);
RESET ROLE;
SELECT pg_temp.a505_event(1, 1, 500) AS a505_full \gset
SELECT pg_temp.a505_event(1, 2, 300) AS a505_part \gset
SET request.jwt.claims TO '{"role":"service_role"}';
SET ROLE service_role;
SELECT platform.record_payment_receipt_file_metadata(pg_temp.a505_id(1), :'a505_full', pg_temp.a505_id(304),
  'receipt.pdf', 'application/pdf', 100, repeat('a', 64), 'synthetic/a505/receipt', pg_temp.a505_id(650)) ->> 'payment_receipt_file_id' AS a505_file \gset
RESET ROLE;
SELECT id AS a505_file FROM platform.payment_receipt_files WHERE payment_event_id = :'a505_full' \gset

-- Everything every kind of reader says about the money of case 1: rows, card, staff debts, month, student portal, files.
CREATE FUNCTION pg_temp.a505_money(p_staff TEXT, p_student TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; before TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', p_staff, TRUE);
  result := jsonb_build_object(
    'rows', (SELECT jsonb_agg(to_jsonb(o) - 'updated_at' ORDER BY o.created_at, o.id) FROM platform.payment_obligations o
      WHERE o.student_case_id = pg_temp.a505_id(2001)),
    'events', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM platform.payment_events e WHERE e.student_case_id = pg_temp.a505_id(2001)),
    'files', (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM platform.payment_receipt_files f WHERE f.student_case_id = pg_temp.a505_id(2001)),
    'card', platform.staff_case_agreement_v1(pg_temp.a505_id(2001)),
    'debts', platform.student_debts_v2(pg_temp.a505_id(1)) - 'generated_at',
    'month', platform.reports_month_received_v1(pg_temp.a505_id(1), 2026, 12) -> 'totals');
  PERFORM set_config('request.jwt.claims', p_student, TRUE);
  result := result || jsonb_build_object(
    'portal', (SELECT jsonb_agg(to_jsonb(f) - 'as_of' ORDER BY to_jsonb(f)::TEXT) FROM platform.student_portal_finance_v2() f),
    'center', platform.student_portal_payment_center_v1() -> 'dues',
    'studentfiles', (SELECT jsonb_agg(to_jsonb(f) ORDER BY to_jsonb(f)::TEXT) FROM platform.student_portal_case_files_v1() f));
  PERFORM set_config('request.jwt.claims', COALESCE(before, ''), TRUE);
  RETURN result;
END $$;

SELECT pg_temp.a505_money(:'a505_admin_claims', :'a505_student_claims')::TEXT AS a505_before \gset
SELECT pg_temp.a505_assert(jsonb_array_length(:'a505_before'::JSONB -> 'events') = 2
  AND jsonb_array_length(:'a505_before'::JSONB -> 'files') = 1 AND jsonb_array_length(:'a505_before'::JSONB -> 'portal') = 3
  AND jsonb_array_length(:'a505_before'::JSONB -> 'studentfiles') >= 1
  AND (:'a505_before'::JSONB -> 'card' ->> 'paid_minor') = '800', 'starting state');
SELECT pg_temp.a505_assert(:'a505_before'::JSONB -> 'debts' <> 'null'::JSONB AND :'a505_before'::JSONB -> 'month' <> '[]'::JSONB,
  'debts and month see the money');

-- ---------------------------------------------------------------------------
-- Delete a recorded payment with a receipt: every reader behaves as if it had not been recorded.
-- ---------------------------------------------------------------------------
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_assert(pg_temp.a505_list(1) = '[]'::JSONB, 'nothing deleted yet');
SELECT pg_temp.a505_refused(format('SELECT pg_temp.a505_del(1, 701, ''payment'', %L, 499)', :'a505_full'), 'PT409', 'case_payment_row_changed', 'amount mismatch');
SELECT pg_temp.a505_del(1, 702, 'payment', :'a505_full', 500) AS a505_del1 \gset
SELECT pg_temp.a505_assert((:'a505_del1'::JSONB ->> 'amount_minor') = '500' AND (:'a505_del1'::JSONB ->> 'row_kind') = 'payment'
  AND (:'a505_del1'::JSONB ->> 'row_id') = :'a505_full', 'answer shape');
SELECT pg_temp.a505_assert(pg_temp.a505_del(1, 702, 'payment', :'a505_full', 500) = :'a505_del1'::JSONB, 'same request id replays');
SELECT pg_temp.a505_refused(format('SELECT pg_temp.a505_del(1, 703, ''payment'', %L, 500)', :'a505_full'), 'PT409', 'case_payment_row_changed', 'double delete');
SELECT (:'a505_del1'::JSONB ->> 'removal_id') AS a505_removal1 \gset
SELECT pg_temp.a505_assert(jsonb_array_length(pg_temp.a505_list(1)) = 1
  AND (pg_temp.a505_list(1) -> 0) - 'deleted_at' = jsonb_build_object('removal_id', :'a505_removal1', 'row_kind', 'payment', 'event_type', 'payment',
    'label', 'Row 1', 'amount_minor', '500', 'currency', 'EUR', 'date_on', '2026-12-01', 'deleted_by_display_name', 'A505 Curator',
    'receipt_count', 1, 'can_restore', TRUE, 'blocked_reason', NULL), 'list item: ' || pg_temp.a505_list(1)::TEXT);
-- A signed-in person reading the table directly goes through the view: the deleted payment is not there.
SELECT pg_temp.a505_assert((SELECT count(*) FROM platform.payment_events WHERE id = :'a505_full') = 0, 'view hides it');
RESET ROLE;
SELECT pg_temp.a505_money(:'a505_admin_claims', :'a505_student_claims')::TEXT AS a505_gone \gset
SELECT pg_temp.a505_assert((:'a505_gone'::JSONB -> 'card' ->> 'paid_minor') = '300'
  AND jsonb_array_length(:'a505_gone'::JSONB -> 'events') = 1 AND :'a505_gone'::JSONB -> 'files' = 'null'::JSONB
  AND :'a505_gone'::JSONB -> 'studentfiles' IS DISTINCT FROM :'a505_before'::JSONB -> 'studentfiles'
  AND (:'a505_gone'::JSONB #>> '{rows,0,total_paid_minor}') = '0', 'card, events, files without it');
SELECT pg_temp.a505_assert(:'a505_gone'::JSONB -> 'debts' <> :'a505_before'::JSONB -> 'debts', 'debts grew');
SELECT pg_temp.a505_assert(:'a505_gone'::JSONB -> 'portal' <> :'a505_before'::JSONB -> 'portal', 'portal sum changed');
SELECT pg_temp.a505_assert(:'a505_gone'::JSONB -> 'month' <> :'a505_before'::JSONB -> 'month', 'month report without it');
SELECT pg_temp.a505_assert((SELECT count(*) FROM platform.payment_event_records WHERE id = :'a505_full') = 1
  AND (SELECT count(*) FROM platform.payment_receipt_file_records WHERE id = :'a505_file') = 1, 'nothing is physically deleted');

-- «Вернуть»: exactly the earlier state, receipt downloadable, second restore refused.
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_back(1, 704, :'a505_removal1') AS a505_back1 \gset
SELECT pg_temp.a505_assert(:'a505_back1'::JSONB = :'a505_del1'::JSONB, 'restore answers the same shape');
SELECT pg_temp.a505_assert(pg_temp.a505_back(1, 704, :'a505_removal1') = :'a505_back1'::JSONB, 'restore replays');
SELECT pg_temp.a505_refused(format('SELECT pg_temp.a505_back(1, 705, %L)', :'a505_removal1'), 'PT409', 'case_payment_row_changed', 'double restore');
SELECT pg_temp.a505_assert(pg_temp.a505_list(1) = '[]'::JSONB, 'restored leaves the list');
SELECT platform.staff_payment_receipt_download_target_v1(pg_temp.a505_id(2001), :'a505_file') AS a505_target \gset
SELECT pg_temp.a505_assert(:'a505_target'::JSONB::TEXT LIKE '%synthetic/a505/receipt%', 'receipt downloadable after restore: ' || :'a505_target');
RESET ROLE;
SELECT pg_temp.a505_assert(pg_temp.a505_money(:'a505_admin_claims', :'a505_student_claims') = :'a505_before'::JSONB, 'payment: exactly as before');

-- ---------------------------------------------------------------------------
-- The remainder of a partly paid row, and an unpaid row.
-- ---------------------------------------------------------------------------
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_del(1, 711, ''remainder'', pg_temp.a505_row_id(1, 2), 399)', 'PT409', 'case_payment_row_changed', 'rest mismatch');
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_del(1, 712, ''unpaid_plan'', pg_temp.a505_row_id(1, 2), 700)', 'PT409', 'case_payment_row_changed', 'paid row is not unpaid');
SELECT pg_temp.a505_del(1, 713, 'remainder', pg_temp.a505_row_id(1, 2), 400) ->> 'removal_id' AS a505_removal2 \gset
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_del(1, 714, ''remainder'', pg_temp.a505_row_id(1, 2), 400)', 'PT409', 'case_payment_row_changed', 'double delete of the rest');
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_del(1, 715, ''unpaid_plan'', pg_temp.a505_row_id(1, 3), 599)', 'PT409', 'case_payment_row_changed', 'full amount mismatch');
SELECT pg_temp.a505_del(1, 716, 'unpaid_plan', pg_temp.a505_row_id(1, 3), 600) ->> 'removal_id' AS a505_removal3 \gset
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_del(1, 717, ''unpaid_plan'', pg_temp.a505_row_id(1, 3), 600)', 'PT409', 'case_payment_row_changed', 'double delete of the plan');
SELECT pg_temp.a505_assert(jsonb_array_length(pg_temp.a505_list(1)) = 2
  AND pg_temp.a505_list(1) -> 0 ->> 'removal_id' = :'a505_removal3'
  AND pg_temp.a505_list(1) -> 0 ->> 'date_on' = '2026-03-01' AND pg_temp.a505_list(1) -> 1 ->> 'amount_minor' = '400', 'newest first');
SELECT pg_temp.a505_assert((SELECT bool_and(x -> 'event_type' = 'null'::JSONB) FROM jsonb_array_elements(pg_temp.a505_list(1)) x),
  'a plan row and a remainder have no event type');
RESET ROLE;
SELECT pg_temp.a505_assert(pg_temp.a505_plan(1) = '500/500 300/300 600/0x', 'plan: ' || pg_temp.a505_plan(1));
SELECT pg_temp.a505_money(:'a505_admin_claims', :'a505_student_claims')::TEXT AS a505_gone \gset
SELECT pg_temp.a505_assert(jsonb_array_length(:'a505_gone'::JSONB -> 'portal') = 2
  AND jsonb_array_length(:'a505_gone'::JSONB -> 'center') = 2 AND jsonb_array_length(:'a505_gone'::JSONB -> 'card' -> 'tranches') = 2,
  'the deleted row is nowhere for the student and the card');
-- The older reads do not show the archived row either.
SET request.jwt.claims TO :'a505_student_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_assert((SELECT count(*) FROM platform.student_portal_finance()) = 2, 'legacy portal read');
RESET ROLE;
SET request.jwt.claims TO :'a505_admin_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_assert((SELECT count(*) FROM platform.staff_case_finance(pg_temp.a505_id(2001))) = 2, 'staff finance read');
SELECT pg_temp.a505_assert(jsonb_array_length(platform.staff_case_finance_control(pg_temp.a505_id(2001), 50) -> 'obligations') = 2,
  'finance control read');
SELECT pg_temp.a505_assert(jsonb_array_length(platform.staff_finance_entry_workspace(pg_temp.a505_id(2001)) -> 'obligations') = 2,
  'finance entry read');
RESET ROLE;
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_back(1, 718, :'a505_removal2'), pg_temp.a505_back(1, 719, :'a505_removal3');
RESET ROLE;
SELECT pg_temp.a505_assert(pg_temp.a505_money(:'a505_admin_claims', :'a505_student_claims') = :'a505_before'::JSONB, 'remainder and plan: exactly as before');

-- An archived row cannot be edited, paid into or un-archived by anything else.
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_del(1, 720, 'unpaid_plan', pg_temp.a505_row_id(1, 3), 600) ->> 'removal_id' AS a505_removal4 \gset
RESET ROLE;
SELECT pg_temp.a505_refused(format('UPDATE platform.payment_obligations SET %s WHERE id = %L', change.sql, pg_temp.a505_row_id(1, 3)),
  '55000', NULL, change.sql)
FROM (VALUES ('archived_at = NULL'), ('amount_minor = 1'), ('total_paid_minor = 1')) AS change(sql);
SET ROLE authenticated;
SELECT pg_temp.a505_back(1, 721, :'a505_removal4');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- History keeps everything: recorded, deleted, restored.
-- ---------------------------------------------------------------------------
SET request.jwt.claims TO :'a505_admin_claims';
SET ROLE authenticated;
SELECT platform.staff_student_case_activity(pg_temp.a505_id(2001), 100) -> 'events' AS a505_history \gset
RESET ROLE;
SELECT pg_temp.a505_assert((SELECT count(*) FROM jsonb_array_elements(:'a505_history'::JSONB) h
    WHERE h ->> 'action' = 'case.payment.row.delete') = 4
  AND (SELECT count(*) FROM jsonb_array_elements(:'a505_history'::JSONB) h WHERE h ->> 'action' = 'case.payment.row.restore') = 4
  AND (SELECT count(*) FROM jsonb_array_elements(:'a505_history'::JSONB) h WHERE h ->> 'action' = 'finance.payment.record') = 2,
  'history rows: ' || :'a505_history');
SELECT pg_temp.a505_assert((SELECT count(*) FROM jsonb_array_elements(:'a505_history'::JSONB) h
  WHERE h ->> 'action' LIKE 'case.payment.row.%' AND h -> 'payment_detail' ->> 'amount_minor' IN ('500', '400', '600')
    AND h -> 'payment_detail' ->> 'currency' = 'EUR' AND h -> 'payment_detail' ->> 'kind' IN ('payment', 'remainder', 'unpaid_plan')
    AND h -> 'author' ->> 'name' = 'A505 Curator') = 8, 'history carries amounts and author');
SELECT pg_temp.a505_assert((SELECT count(*) FROM platform.audit_events WHERE action = 'case.payment.row.delete'
  AND resource_id = :'a505_full' AND before_state ->> 'total_paid_minor' = '500' AND after_state ->> 'total_paid_minor' = '0') = 1,
  'audit with old and new values');
SELECT pg_temp.a505_assert((SELECT count(*) FROM platform.notifications WHERE student_case_id = pg_temp.a505_id(2001)) = 0, 'no notification');

-- ---------------------------------------------------------------------------
-- The old archive and remainder commands are restorable too; the automatic archive of 504 is not listed.
-- ---------------------------------------------------------------------------
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_part(2, 731, 1800);
SELECT pg_temp.a505_assert(pg_temp.a505_list(2) = '[]'::JSONB, 'rebalance archive is not a removal');
SELECT pg_temp.a505_part(3, 733, 300) AS a505_p3 \gset
SELECT platform.save_case_tranche_v1(pg_temp.a505_id(1), pg_temp.a505_id(734), pg_temp.a505_id(2003), :'a505_p3',
  NULL, NULL, NULL, NULL, TRUE);
SELECT pg_temp.a505_assert(jsonb_array_length(pg_temp.a505_list(3)) = 1 AND pg_temp.a505_list(3) -> 0 ->> 'row_kind' = 'unpaid_plan', 'old archive is listed');
SELECT pg_temp.a505_pay(3, 1, 735, 100);
SELECT platform.close_case_tranche_remainder_v1(pg_temp.a505_id(1), pg_temp.a505_id(736), pg_temp.a505_id(2003), pg_temp.a505_row_id(3, 1), 900);
SELECT pg_temp.a505_assert(jsonb_array_length(pg_temp.a505_list(3)) = 2 AND pg_temp.a505_list(3) -> 0 ->> 'row_kind' = 'remainder'
  AND pg_temp.a505_list(3) -> 0 ->> 'amount_minor' = '900', 'old remainder is listed');

-- A removed payment empties the row; the row itself can then go, and the payment waits for it.
RESET ROLE;
SELECT pg_temp.a505_event(3, 1, 100) AS a505_e3 \gset
SET ROLE authenticated;
SELECT pg_temp.a505_del(3, 737, 'payment', :'a505_e3', 100) ->> 'removal_id' AS a505_r_pay \gset
SELECT pg_temp.a505_del(3, 738, 'unpaid_plan', pg_temp.a505_row_id(3, 1), 100) ->> 'removal_id' AS a505_r_row \gset
SELECT pg_temp.a505_assert((SELECT count(*) FROM jsonb_array_elements(pg_temp.a505_list(3)) x
  WHERE x ->> 'can_restore' = 'false' AND x ->> 'blocked_reason' = 'row_deleted') = 2, 'blocked while the row is deleted');
SELECT pg_temp.a505_blocked(format('SELECT pg_temp.a505_back(3, 739, %L)', :'a505_r_pay'), 'case_payment_restore_blocked', 'row_deleted');
SELECT pg_temp.a505_back(3, 740, :'a505_r_row'), pg_temp.a505_back(3, 741, :'a505_r_pay');
SELECT x ->> 'removal_id' AS a505_r_rest FROM jsonb_array_elements(pg_temp.a505_list(3)) x WHERE x ->> 'row_kind' = 'remainder' \gset
SELECT pg_temp.a505_back(3, 742, :'a505_r_rest');
RESET ROLE;
SELECT pg_temp.a505_assert(pg_temp.a505_plan(3) = '1000/100 300/0x', 'all back: ' || pg_temp.a505_plan(3));

-- A restore that would put more money on a row than it holds is refused.
SET ROLE authenticated;
SELECT pg_temp.a505_del(3, 743, 'payment', :'a505_e3', 100) ->> 'removal_id' AS a505_r_pay2 \gset
SELECT pg_temp.a505_pay(3, 1, 744, 950);
SELECT pg_temp.a505_assert(pg_temp.a505_list(3) -> 0 ->> 'blocked_reason' = 'over_row_amount', 'list says why');
SELECT pg_temp.a505_blocked(format('SELECT pg_temp.a505_back(3, 745, %L)', :'a505_r_pay2'), 'case_payment_restore_blocked', 'over_row_amount');
RESET ROLE;
SELECT pg_temp.a505_assert(pg_temp.a505_plan(3) = '1000/950 300/0x', 'refusal wrote nothing');
-- A remainder whose row was changed since is refused.
SET ROLE authenticated;
SELECT pg_temp.a505_del(3, 746, 'remainder', pg_temp.a505_row_id(3, 1), 50) ->> 'removal_id' AS a505_r_rest2 \gset
RESET ROLE;
UPDATE platform.payment_obligations SET amount_minor = 990 WHERE id = pg_temp.a505_row_id(3, 1);
SET ROLE authenticated;
SELECT pg_temp.a505_blocked(format('SELECT pg_temp.a505_back(3, 748, %L)', :'a505_r_rest2'), 'case_payment_restore_blocked', 'row_changed');
RESET ROLE;
RESET request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Refunds and finance stops.
-- ---------------------------------------------------------------------------
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_pay(4, 1, 751, 800);
RESET ROLE;
SELECT pg_temp.a505_event(4, 1, 800) AS a505_p4 \gset
-- A refund as the finance tool records it.
INSERT INTO platform.payment_events (id, organization_id, student_case_id, payment_obligation_id, event_type,
  referenced_payment_event_id, amount_minor, currency, occurred_at, source_key, actor_membership_id, request_id)
VALUES (pg_temp.a505_id(901), pg_temp.a505_id(1), pg_temp.a505_id(2004), pg_temp.a505_row_id(4, 1), 'refund', :'a505_p4', 200, 'EUR',
  '2026-12-02T06:00:00Z', 'synthetic:a505:refund', pg_temp.a505_id(301), pg_temp.a505_id(902));
UPDATE platform.payment_obligations SET total_refunded_minor = 200 WHERE id = pg_temp.a505_row_id(4, 1);
SET ROLE authenticated;
SELECT pg_temp.a505_blocked(format('SELECT pg_temp.a505_del(4, 752, ''payment'', %L, 800)', :'a505_p4'), 'case_payment_delete_blocked', 'has_refund');
SELECT pg_temp.a505_del(4, 753, 'payment', pg_temp.a505_id(901), 200) ->> 'removal_id' AS a505_r_refund \gset
SELECT pg_temp.a505_assert((SELECT x ->> 'row_kind' = 'payment' AND x ->> 'event_type' = 'refund'
  FROM jsonb_array_elements(pg_temp.a505_list(4)) x WHERE x ->> 'removal_id' = :'a505_r_refund'), 'a deleted refund says it is a refund');
RESET ROLE;
SELECT pg_temp.a505_assert(pg_temp.a505_plan(4) = '800/800', 'without the refund');
SET ROLE authenticated;
SELECT pg_temp.a505_del(4, 754, 'payment', :'a505_p4', 800) ->> 'removal_id' AS a505_r_p4 \gset
SELECT pg_temp.a505_blocked(format('SELECT pg_temp.a505_back(4, 755, %L)', :'a505_r_refund'), 'case_payment_restore_blocked', 'payment_deleted');
SELECT pg_temp.a505_back(4, 756, :'a505_r_p4'), pg_temp.a505_back(4, 757, :'a505_r_refund');
RESET ROLE;
SELECT pg_temp.a505_assert(pg_temp.a505_plan(4) = '800/600', 'refund back: ' || pg_temp.a505_plan(4));

-- An active stop keeps an unpaid row; a payment that resolved a stop stays.
INSERT INTO platform.stop_factors (id, organization_id, student_case_id, payment_obligation_id, reason, owner_membership_id,
  blocked_action, next_action, created_evidence_ref, created_by_membership_id)
VALUES (pg_temp.a505_id(911), pg_temp.a505_id(1), pg_temp.a505_id(2005), pg_temp.a505_row_id(5, 1), 'synthetic', pg_temp.a505_id(301),
  'synthetic', 'synthetic', 'synthetic', pg_temp.a505_id(301));
SET ROLE authenticated;
SELECT pg_temp.a505_blocked('SELECT pg_temp.a505_del(5, 761, ''unpaid_plan'', pg_temp.a505_row_id(5, 1), 800)', 'case_payment_delete_blocked', 'active_stop_factor');
SELECT pg_temp.a505_pay(5, 1, 762, 800);
RESET ROLE;
SELECT pg_temp.a505_event(5, 1, 800) AS a505_p5 \gset
SET LOCAL session_replication_role = replica;
UPDATE platform.stop_factors SET status = 'resolved', resolution_kind = 'payment_event', resolution_payment_event_id = :'a505_p5',
  resolution_reason = 'synthetic', resolved_by_membership_id = pg_temp.a505_id(301), resolved_at = statement_timestamp()
  WHERE id = pg_temp.a505_id(911);
SET LOCAL session_replication_role = origin;
SET ROLE authenticated;
SELECT pg_temp.a505_blocked(format('SELECT pg_temp.a505_del(5, 763, ''payment'', %L, 800)', :'a505_p5'), 'case_payment_delete_blocked', 'resolved_stop_factor');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- No rights: another sales manager, the student, a curator who is not on the case; the tables stay closed.
-- ---------------------------------------------------------------------------
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT x ->> 'removal_id' AS a505_r_any FROM jsonb_array_elements(pg_temp.a505_list(3)) x LIMIT 1 \gset
RESET ROLE;
SET request.jwt.claims TO :'a505_sales_b_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_del(1, 771, ''unpaid_plan'', pg_temp.a505_row_id(1, 3), 600)', '42501', NULL, 'sales B: delete');
SELECT pg_temp.a505_refused(format('SELECT pg_temp.a505_back(3, 772, %L)', :'a505_r_any'), '42501', NULL, 'sales B: restore');
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_list(3)', '42501', 'case_agreement_forbidden', 'sales B: list');
RESET ROLE;
SET request.jwt.claims TO :'a505_student_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_del(1, 773, ''unpaid_plan'', pg_temp.a505_row_id(1, 3), 600)', '42501', NULL, 'student: delete');
SELECT pg_temp.a505_refused(format('SELECT pg_temp.a505_back(1, 774, %L)', :'a505_removal1'), '42501', NULL, 'student: restore');
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_list(1)', '42501', NULL, 'student: list');
SELECT pg_temp.a505_assert((SELECT count(*) FROM platform.case_payment_removals) = 0, 'student sees no removal rows');
SELECT pg_temp.a505_refused('INSERT INTO platform.payment_events DEFAULT VALUES', '42501', NULL, 'student: insert through the view');
RESET ROLE;
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_refused('UPDATE platform.case_payment_removals SET label = $q$x$q$', '42501', NULL, 'no direct writes');
RESET ROLE;
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET current_curator_membership_id = pg_temp.a505_id(301) WHERE id = pg_temp.a505_id(2002);
SET LOCAL session_replication_role = origin;
SET ROLE authenticated;
SELECT pg_temp.a505_refused('SELECT pg_temp.a505_del(2, 775, ''unpaid_plan'', pg_temp.a505_row_id(2, 1), 1)', '42501', NULL, 'curator of another case');
RESET ROLE;
RESET request.jwt.claims;

-- Append-only stays: the money journal and the removal records are never rewritten.
SELECT pg_temp.a505_refused(format('UPDATE platform.payment_events SET amount_minor = 1 WHERE id = %L', :'a505_full'), '55000', NULL, 'events are append-only');
SELECT pg_temp.a505_refused('DELETE FROM platform.payment_event_records', '55000', NULL, 'events are never deleted');
SELECT pg_temp.a505_refused('DELETE FROM platform.case_payment_removals', '55000', NULL, 'removals are never deleted');
SELECT pg_temp.a505_refused('UPDATE platform.case_payment_removals SET amount_minor = 1', '55000', NULL, 'removals are not rewritten');

-- ---------------------------------------------------------------------------
-- «Платёж просрочен»: a deletion after the due date does not send the student anything; a real overdue row does.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.student_portal_overdue_notification_runtime_controls (organization_id, enabled, automation_owner_membership_id)
VALUES (pg_temp.a505_id(1), TRUE, pg_temp.a505_id(301));
SET request.jwt.claims TO :'a505_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a505_del(1, 781, 'payment', :'a505_full', 500);
RESET ROLE;
SET request.jwt.claims TO '{"role":"service_role"}';
SET ROLE service_role;
SELECT platform.process_student_portal_overdue_notifications_v1(pg_temp.a505_id(782), 'a505-worker') AS a505_run \gset
RESET ROLE;
RESET request.jwt.claims;
-- Row 1 is overdue only because of the deletion; rows 2 and 3 were overdue anyway.
SELECT pg_temp.a505_assert((SELECT count(*) FROM platform.student_portal_overdue_notification_projection_v1
    WHERE source_record_id = pg_temp.a505_row_id(1, 1)) = 0
  AND (SELECT count(*) FROM platform.student_portal_overdue_notification_projection_v1
    WHERE student_case_id = pg_temp.a505_id(2001)) = 2, 'overdue notifications: ' || :'a505_run');

SELECT 'A505_CASE_PAYMENT_RESTORE_SUITE_PASSED' AS a505_marker;
ROLLBACK;
