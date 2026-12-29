\set ON_ERROR_STOP on

-- Migration 504: the contract cost in «Деньги» → «Оплата», the contract row that follows it and «Удалить» for the
-- remainder of a partly paid payment. Synthetic data only; everything is rolled back.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.a504_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('50400000-0000-4000-8000-'||lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a504_assert(p_condition BOOLEAN, p_message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Migration 504 assertion failed: %', p_message; END IF;
END $$;
-- Runs one command as the current role and insists on the refusal.
CREATE FUNCTION pg_temp.a504_refused(p_sql TEXT, p_state TEXT, p_message TEXT, p_label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state OR (p_message IS NOT NULL AND SQLERRM <> p_message) THEN
      RAISE EXCEPTION 'Migration 504 %: expected % %, got % %', p_label, p_state, p_message, SQLSTATE, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Migration 504 %: the command was accepted', p_label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.a504_id(INTEGER), pg_temp.a504_assert(BOOLEAN, TEXT),
  pg_temp.a504_refused(TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

INSERT INTO platform.organizations (id, name) VALUES (pg_temp.a504_id(1), 'Migration 504 synthetic organization');
INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
VALUES (pg_temp.a504_id(2), pg_temp.a504_id(1), 'organization', pg_temp.a504_id(1), 1);
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  (pg_temp.a504_id(101), 'a504-admin@example.invalid', '{}'), (pg_temp.a504_id(102), 'a504-sales-a@example.invalid', '{}'),
  (pg_temp.a504_id(103), 'a504-sales-b@example.invalid', '{}'), (pg_temp.a504_id(104), 'a504-curator@example.invalid', '{}'),
  (pg_temp.a504_id(105), 'a504-student@example.invalid', '{}');
INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.a504_id(201), pg_temp.a504_id(101), 'A504 Admin', 'active', 1),
  (pg_temp.a504_id(202), pg_temp.a504_id(102), 'A504 Sales A', 'active', 1),
  (pg_temp.a504_id(203), pg_temp.a504_id(103), 'A504 Sales B', 'active', 1),
  (pg_temp.a504_id(204), pg_temp.a504_id(104), 'A504 Curator', 'active', 1),
  (pg_temp.a504_id(205), pg_temp.a504_id(105), 'A504 Student', 'active', 1);
INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
SELECT pg_temp.a504_id(300 + m.n), pg_temp.a504_id(1), pg_temp.a504_id(200 + m.n), 'active', m.role::platform.business_role,
  (SELECT id FROM platform.role_bundle_versions b WHERE b.role = m.role::platform.business_role AND b.status = 'published'
   ORDER BY b.version DESC LIMIT 1), m.n = 1
FROM (VALUES (1, 'admin'), (2, 'sales'), (3, 'sales'), (4, 'curator'), (5, 'student')) AS m(n, role);

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a504_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a504_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a504_admin_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a504_id(102),
  'claims', jsonb_build_object('sub', pg_temp.a504_id(102), 'role', 'authenticated'))) -> 'claims')::TEXT AS a504_sales_a_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a504_id(103),
  'claims', jsonb_build_object('sub', pg_temp.a504_id(103), 'role', 'authenticated'))) -> 'claims')::TEXT AS a504_sales_b_claims \gset
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a504_id(105),
  'claims', jsonb_build_object('sub', pg_temp.a504_id(105), 'role', 'authenticated'))) -> 'claims')::TEXT AS a504_student_claims \gset

SET request.jwt.claims TO :'a504_admin_claims';
SET ROLE authenticated;

SELECT platform.staff_role_command(
  pg_temp.a504_id(1), pg_temp.a504_id(401), 0, 'create',
  jsonb_build_object('label', 'A504 case-agreement writers',
    'description', 'Migration 504 synthetic role',
    'permissionKeys', jsonb_build_array('case.read.full', 'case.update.append', 'finance.read.summary')),
  'A504 create role', pg_temp.a504_id(411)
) AS a504_role_created \gset
SELECT pg_temp.a504_assert(
  :'a504_role_created'::JSONB = jsonb_build_object('status','applied','roleId',pg_temp.a504_id(401),'version',1),
  'role creation did not apply as expected');

SELECT platform.staff_role_impact(pg_temp.a504_id(1), pg_temp.a504_id(401), 1) ->> 'impactFingerprint'
  AS a504_role_impact_fingerprint \gset
SELECT platform.staff_role_publish(
  pg_temp.a504_id(1), pg_temp.a504_id(401), 1, :'a504_role_impact_fingerprint',
  'A504 publish role', pg_temp.a504_id(412)
) AS a504_role_published \gset
SELECT (:'a504_role_published'::JSONB ->> 'bundleId') AS a504_role_bundle_id \gset

SELECT platform.staff_role_assignments_save(
  pg_temp.a504_id(1), pg_temp.a504_id(304), 1,
  jsonb_build_array(jsonb_build_object('roleId', pg_temp.a504_id(401),
    'scope', jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL))),
  jsonb_build_array(jsonb_build_object('roleId', pg_temp.a504_id(401), 'roleVersion', 2,
    'bundleId', :'a504_role_bundle_id'::UUID, 'bundleVersion', 1)),
  'A504 grant Curator', pg_temp.a504_id(413)
) AS a504_curator_grant \gset

RESET ROLE;
RESET request.jwt.claims;

SELECT pg_temp.a504_assert(
  (:'a504_curator_grant'::JSONB ->> 'status') = 'applied', 'Curator grant did not apply');

-- REBUILD: the grant above bumped the Curator membership's access_version;
-- the claims fetched at the top of this suite are now stale.
SELECT (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a504_id(104), 'claims', jsonb_build_object('sub', pg_temp.a504_id(104), 'role', 'authenticated')
)) -> 'claims')::TEXT AS a504_curator_claims \gset

-- Case k: lead 1000+k (the cost lives in its sale conditions), case 2000+k, curator = 304.
CREATE FUNCTION pg_temp.a504_case(k INTEGER, cost BIGINT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.clients (id, organization_id, display_name, normalized_name)
  VALUES (pg_temp.a504_id(3000 + k), pg_temp.a504_id(1), 'A504 Client ' || k,
    platform_private.normalize_person_name('A504 Client ' || k));
  INSERT INTO platform.leads (id, organization_id, client_id, current_owner_membership_id, stage_key, source_key)
  VALUES (pg_temp.a504_id(1000 + k), pg_temp.a504_id(1), pg_temp.a504_id(3000 + k), pg_temp.a504_id(302), 'new', 'website');
  IF cost IS NOT NULL THEN
    INSERT INTO platform_private.lead_sale_conditions (organization_id, lead_id, fields, revision, updated_by_membership_id)
    VALUES (pg_temp.a504_id(1), pg_temp.a504_id(1000 + k), platform_private.lead_sale_condition_fields(
      jsonb_build_object('service_cost_minor', cost::TEXT, 'service_cost_currency', 'EUR')), 1, pg_temp.a504_id(302));
  END IF;
  INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a504_id(4000 + k), pg_temp.a504_id(1), 'student_case', pg_temp.a504_id(2000 + k), 1);
  SET LOCAL session_replication_role = replica;
  INSERT INTO platform.student_cases (id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
    source_key, student_display_name, operational_stage, state, handoff_at, current_scope_id, current_scope_version,
    canonical_lead_id, canonical_client_id)
  VALUES (pg_temp.a504_id(2000 + k), pg_temp.a504_id(1), pg_temp.a504_id(302), pg_temp.a504_id(304),
    'synthetic:a504:' || k, 'A504 Case ' || k, 'intake_review', 'active', statement_timestamp(), pg_temp.a504_id(4000 + k), 1,
    pg_temp.a504_id(1000 + k), pg_temp.a504_id(3000 + k));
  SET LOCAL session_replication_role = origin;
END $$;
-- A payment plan row as the automatic creators (281, 307) or an older curator left it. Row r of case k: id 10000+100k+r.
CREATE FUNCTION pg_temp.a504_row(k INTEGER, r INTEGER, amount BIGINT, due DATE DEFAULT NULL, cur TEXT DEFAULT 'EUR')
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.payment_obligations (id, organization_id, student_case_id, label, category, amount_minor, currency,
    due_at, next_action, created_by_membership_id, created_at)
  VALUES (pg_temp.a504_id(10000 + 100 * k + r), pg_temp.a504_id(1), pg_temp.a504_id(2000 + k), 'Row ' || r,
    'evo_service_fee', amount, cur, due, NULL, pg_temp.a504_id(304), statement_timestamp() - interval '10 days' + r * interval '1 minute')
$$;
-- «amount/net paid[x]» per row in creation order; x = archived.
CREATE FUNCTION pg_temp.a504_plan(k INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT string_agg(o.amount_minor || '/' || (o.total_paid_minor - o.total_refunded_minor)
    || CASE WHEN o.archived_at IS NULL THEN '' ELSE 'x' END, ' ' ORDER BY o.created_at, o.id)
  FROM platform.payment_obligations o WHERE o.student_case_id = pg_temp.a504_id(2000 + k)
$$;
CREATE FUNCTION pg_temp.a504_pay(k INTEGER, r INTEGER, req INTEGER, amount BIGINT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.record_case_payment_v1(pg_temp.a504_id(1), pg_temp.a504_id(req), pg_temp.a504_id(2000 + k),
    pg_temp.a504_id(10000 + 100 * k + r), amount, 'EUR', DATE '2026-12-01', NULL)
$$;
CREATE FUNCTION pg_temp.a504_part(k INTEGER, req INTEGER, amount BIGINT, cur TEXT DEFAULT 'EUR') RETURNS UUID LANGUAGE SQL AS $$
  SELECT (platform.save_case_tranche_v1(pg_temp.a504_id(1), pg_temp.a504_id(req), pg_temp.a504_id(2000 + k), NULL,
    amount, cur, DATE '2027-03-01', 'Part ' || req, FALSE) ->> 'payment_obligation_id')::UUID
$$;
CREATE FUNCTION pg_temp.a504_archive(k INTEGER, req INTEGER, obligation UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.save_case_tranche_v1(pg_temp.a504_id(1), pg_temp.a504_id(req), pg_temp.a504_id(2000 + k), obligation,
    NULL, NULL, NULL, NULL, TRUE)
$$;
CREATE FUNCTION pg_temp.a504_cost(k INTEGER, req INTEGER, rev BIGINT, cost BIGINT, cur TEXT DEFAULT 'EUR') RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.save_case_service_cost_v1(pg_temp.a504_id(1), pg_temp.a504_id(req), pg_temp.a504_id(2000 + k), rev, cost, cur)
$$;
CREATE FUNCTION pg_temp.a504_close(k INTEGER, r INTEGER, req INTEGER, outstanding BIGINT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT platform.close_case_tranche_remainder_v1(pg_temp.a504_id(1), pg_temp.a504_id(req), pg_temp.a504_id(2000 + k),
    pg_temp.a504_id(10000 + 100 * k + r), outstanding)
$$;
CREATE FUNCTION pg_temp.a504_cost_of(k INTEGER) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT (fields ->> 'service_cost_minor') || ' ' || (fields ->> 'service_cost_currency') || ' r' || revision
  FROM platform_private.lead_sale_conditions WHERE lead_id = pg_temp.a504_id(1000 + k)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a504_pay(INTEGER, INTEGER, INTEGER, BIGINT), pg_temp.a504_part(INTEGER, INTEGER, BIGINT, TEXT),
  pg_temp.a504_archive(INTEGER, INTEGER, UUID), pg_temp.a504_cost(INTEGER, INTEGER, BIGINT, BIGINT, TEXT),
  pg_temp.a504_close(INTEGER, INTEGER, INTEGER, BIGINT) TO authenticated;

SELECT pg_temp.a504_case(1, 1800), pg_temp.a504_case(2, 1900), pg_temp.a504_case(3, 1500), pg_temp.a504_case(4, 1800),
  pg_temp.a504_case(5, 1800), pg_temp.a504_case(6, 1800), pg_temp.a504_case(7, 1800), pg_temp.a504_case(8, 1800),
  pg_temp.a504_case(9, 1800), pg_temp.a504_case(10, 1800), pg_temp.a504_case(11, NULL), pg_temp.a504_case(12, 1800);
SELECT pg_temp.a504_row(1, 1, 1800), pg_temp.a504_row(2, 1, 1900), pg_temp.a504_row(3, 1, 1500), pg_temp.a504_row(4, 1, 1800),
  pg_temp.a504_row(5, 1, 1800), pg_temp.a504_row(6, 1, 1800), pg_temp.a504_row(7, 1, 1800, DATE '2027-01-10'),
  pg_temp.a504_row(8, 1, 1800), pg_temp.a504_row(10, 1, 1800), pg_temp.a504_row(12, 1, 1800);

SET request.jwt.claims TO :'a504_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_pay(1, 1, 601, 500), pg_temp.a504_pay(2, 1, 602, 500), pg_temp.a504_pay(3, 1, 603, 150),
  pg_temp.a504_pay(6, 1, 604, 500), pg_temp.a504_pay(10, 1, 605, 500), pg_temp.a504_pay(12, 1, 606, 300);
RESET ROLE;
SET request.jwt.claims TO :'a504_admin_claims';
SET ROLE authenticated;
SELECT jsonb_array_length(platform.staff_sales_lead_pages_v1(100, 4) -> 'rows') AS a504_board_before \gset
RESET ROLE;
RESET request.jwt.claims;

-- ---------------------------------------------------------------------------
-- The three live double rows: parts were added next to the big row (old behaviour), then the helper corrects them.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a504_row(1, 2, 600, DATE '2027-01-01'), pg_temp.a504_row(1, 3, 700, DATE '2027-02-01'),
  pg_temp.a504_row(2, 2, 1700, DATE '2027-01-01'), pg_temp.a504_row(3, 2, 1250, DATE '2027-01-01');
SELECT platform_private.rebalance_case_contract_row(pg_temp.a504_id(1), pg_temp.a504_id(2000 + k), NULL, NULL,
  'service:case-cost-correction', pg_temp.a504_id(700 + k),
  platform_private.case_schedule_covers_cost(pg_temp.a504_id(1), pg_temp.a504_id(2000 + k))) FROM generate_series(1, 3) AS k;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(1) = '500/500 600/0 700/0', '1800: the row becomes 500, got ' || pg_temp.a504_plan(1));
SELECT pg_temp.a504_assert(pg_temp.a504_plan(2) = '500/500 1700/0', '1900: the row stops at the paid 500, got ' || pg_temp.a504_plan(2));
SELECT pg_temp.a504_assert(pg_temp.a504_plan(3) = '250/150 1250/0', '1500: the row becomes 250, got ' || pg_temp.a504_plan(3));
SELECT platform_private.rebalance_case_contract_row(pg_temp.a504_id(1), pg_temp.a504_id(2001), NULL, NULL,
  'service:case-cost-correction', pg_temp.a504_id(711),
  platform_private.case_schedule_covers_cost(pg_temp.a504_id(1), pg_temp.a504_id(2001)));
SELECT pg_temp.a504_assert((SELECT count(*) FROM platform.audit_events WHERE action = 'case.tranche.rebalance'
  AND actor_kind = 'system' AND after_state ->> 'student_case_id' = pg_temp.a504_id(2001)::TEXT
  AND (before_state ->> 'amount_minor') = '1800' AND (after_state ->> 'amount_minor') = '500') = 1,
  'one system audit with old and new amount; nothing when nothing changes');

-- ---------------------------------------------------------------------------
-- Curator adds parts: the row follows; covered and unpaid, it is archived.
-- ---------------------------------------------------------------------------
SET request.jwt.claims TO :'a504_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_part(4, 611, 1300);
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(4) = '500/0 1300/0', 'unpaid row shrinks, got ' || pg_temp.a504_plan(4));
SET ROLE authenticated;
SELECT pg_temp.a504_part(4, 612, 500);
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(4) = '500/0x 1300/0 500/0', 'covered unpaid row is archived, got ' || pg_temp.a504_plan(4));

-- Open rows grow back and follow the cost; the row the person edits is theirs.
SET ROLE authenticated;
SELECT pg_temp.a504_part(5, 613, 800) AS a504_part5 \gset
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(5) = '1000/0 800/0', 'row becomes 1000, got ' || pg_temp.a504_plan(5));
SET ROLE authenticated;
SELECT pg_temp.a504_archive(5, 614, :'a504_part5');
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(5) = '1800/0 800/0x', 'row grows after a part is archived, got ' || pg_temp.a504_plan(5));
SET ROLE authenticated;
SELECT pg_temp.a504_part(5, 615, 600);
SELECT pg_temp.a504_cost(5, 616, 1, 2000) AS a504_cost_up \gset
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(5) = '1400/0 800/0x 600/0', 'cost up, got ' || pg_temp.a504_plan(5));
SELECT pg_temp.a504_assert(pg_temp.a504_cost_of(5) = '2000 EUR r2', 'cost stored in the sale conditions of the lead');
SELECT pg_temp.a504_assert((:'a504_cost_up'::JSONB ->> 'previous_cost_minor') = '1800'
  AND (:'a504_cost_up'::JSONB ->> 'revision') = '2', 'answer carries old cost and new revision');
SELECT pg_temp.a504_assert((SELECT count(*) FROM platform.audit_events WHERE action = 'case.cost.set'
  AND resource_id = pg_temp.a504_id(2005) AND before_state ->> 'cost_minor' = '1800' AND after_state ->> 'cost_minor' = '2000') = 1,
  'audit of the cost with old and new value');
SET ROLE authenticated;
SELECT pg_temp.a504_assert(pg_temp.a504_cost(5, 616, 1, 2000) = :'a504_cost_up'::JSONB, 'same request id replays the answer');
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_cost(5, 616, 1, 2100)', '22023', NULL, 'request id reused with another cost');
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_cost(5, 617, 1, 2100)', 'PT409', 'case_service_cost_stale', 'stale revision');
SELECT pg_temp.a504_cost(5, 618, 2, 1500);
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(5) = '900/0 800/0x 600/0', 'cost down, got ' || pg_temp.a504_plan(5));
SELECT pg_temp.a504_assert(pg_temp.a504_cost_of(5) = '1500 EUR r3', 'replay did not add a revision');
SET ROLE authenticated;
SELECT platform.save_case_tranche_v1(pg_temp.a504_id(1), pg_temp.a504_id(619), pg_temp.a504_id(2005),
  pg_temp.a504_id(10501), 999, 'EUR', NULL, 'Row 1', FALSE);
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(5) = '999/0 800/0x 600/0', 'own edit of the contract row is not overridden, got ' || pg_temp.a504_plan(5));

-- A partly paid row: open it follows, closed it is history.
SET ROLE authenticated;
SELECT pg_temp.a504_part(6, 621, 400) AS a504_part6 \gset
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(6) = '1400/500 400/0', 'open paid row shrinks');
SET ROLE authenticated;
SELECT pg_temp.a504_archive(6, 622, :'a504_part6');
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(6) = '1800/500 400/0x', 'open paid row grows back');
SET ROLE authenticated;
SELECT pg_temp.a504_part(6, 623, 1300) AS a504_part6b \gset
SELECT pg_temp.a504_archive(6, 624, :'a504_part6b');
SELECT pg_temp.a504_cost(6, 625, 1, 2500);
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_cost(6, 626, 2, 499)', '22023', 'case_service_cost_below_paid', 'cost below paid');
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_cost(6, 627, 2, 2500, ''USD'')', '22023', 'case_service_cost_currency_locked', 'currency after a payment');
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(6) = '500/500 400/0x 1300/0x', 'closed row never grows, got ' || pg_temp.a504_plan(6));

-- A row with a date is never touched; another currency stops the adjustment.
SET ROLE authenticated;
SELECT pg_temp.a504_part(7, 631, 800);
SELECT pg_temp.a504_part(8, 632, 100, 'KGS');
SELECT pg_temp.a504_cost(8, 633, 1, 2400);
SELECT pg_temp.a504_cost(8, 634, 2, 2400, 'USD');
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(7) = '1800/0 800/0', 'dated row untouched');
SELECT pg_temp.a504_assert(pg_temp.a504_plan(8) = '1800/0 100/0', 'mixed currencies: nothing changes');
SELECT pg_temp.a504_assert(pg_temp.a504_cost_of(8) = '2400 USD r3', 'currency may change before any payment');

-- A case without a cost yet gets one.
SET ROLE authenticated;
SELECT pg_temp.a504_assert((platform.staff_case_service_cost_v1(pg_temp.a504_id(2011)) ->> 'revision') = '0', 'no cost: revision 0');
SELECT pg_temp.a504_cost(11, 641, 0, 900);
SELECT pg_temp.a504_assert(platform.staff_case_service_cost_v1(pg_temp.a504_id(2010)) -> 'paid' = '{"EUR":"500"}'::JSONB, 'paid by currency');
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_cost_of(11) = '900 EUR r1', 'cost created');

-- ---------------------------------------------------------------------------
-- «Удалить» the remainder.
-- ---------------------------------------------------------------------------
SELECT id AS a504_event FROM platform.payment_events WHERE payment_obligation_id = pg_temp.a504_id(11001) \gset
SET request.jwt.claims TO '{"role":"service_role"}';
SET ROLE service_role;
SELECT platform.record_payment_receipt_file_metadata(pg_temp.a504_id(1), :'a504_event', pg_temp.a504_id(304),
  'receipt.pdf', 'application/pdf', 100, repeat('a', 64), 'synthetic/a504/receipt', pg_temp.a504_id(650));
RESET ROLE;
SET request.jwt.claims TO :'a504_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_part(10, 651, 400) AS a504_part10 \gset
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_close(10, 1, 652, 1300)', 'PT409', 'case_agreement_stale', 'stale amount');
SELECT pg_temp.a504_close(10, 1, 653, 900) AS a504_closed \gset
SELECT pg_temp.a504_assert(pg_temp.a504_close(10, 1, 653, 900) = :'a504_closed'::JSONB, 'close replays');
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_close(10, 1, 654, 900)', '22023', 'case_agreement_nothing_outstanding', 'nothing outstanding');
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(10) = '500/500 400/0', 'schedule is paid 500 plus the part, got ' || pg_temp.a504_plan(10));
SELECT pg_temp.a504_assert((SELECT count(*) FROM platform.payment_events WHERE id = :'a504_event' AND amount_minor = 500) = 1
  AND (SELECT count(*) FROM platform.payment_receipt_files WHERE payment_event_id = :'a504_event') = 1, 'payment and receipt remain');
SELECT pg_temp.a504_assert((SELECT count(*) FROM platform.audit_events WHERE action = 'case.tranche.close'
  AND resource_id = pg_temp.a504_id(11001) AND before_state ->> 'amount_minor' = '1400' AND after_state ->> 'amount_minor' = '500') = 1,
  'audit of the removed remainder');
SET ROLE authenticated;
SELECT platform.save_case_tranche_v1(pg_temp.a504_id(1), pg_temp.a504_id(655), pg_temp.a504_id(2010), :'a504_part10',
  200, 'EUR', DATE '2027-04-01', 'Part 651', FALSE);
SELECT pg_temp.a504_cost(10, 656, 1, 3000);
-- Unpaid: that is the archive, not this command. Dated partly paid rows close too.
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_close(5, 1, 657, 999)', '22023', 'case_agreement_no_net_paid', 'unpaid row');
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(10) = '500/500 200/0', 'the removed remainder does not come back, got ' || pg_temp.a504_plan(10));
SELECT pg_temp.a504_row(9, 1, 700, DATE '2027-01-01');
SET ROLE authenticated;
SELECT pg_temp.a504_pay(9, 1, 658, 100);
SELECT pg_temp.a504_close(9, 1, 659, 600);
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(9) = '100/100', 'dated remainder closed');

-- Fully refunded: amount cannot be zero, and the adjustment leaves such a row alone when the parts cover the cost.
SET LOCAL session_replication_role = replica;
UPDATE platform.payment_obligations SET total_refunded_minor = 300 WHERE id = pg_temp.a504_id(11201);
SET LOCAL session_replication_role = origin;
SET ROLE authenticated;
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_close(12, 1, 661, 1800)', '22023', 'case_agreement_no_net_paid', 'fully refunded');
SELECT pg_temp.a504_part(12, 662, 1800);
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(12) = '1800/0 1800/0', 'fully refunded row is left as it is, got ' || pg_temp.a504_plan(12));
RESET request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Only a schedule that covered the cost before the change is adjusted.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a504_case(13, 1800), pg_temp.a504_case(14, 1800), pg_temp.a504_case(15, 1800);
-- 13: a deposit typed by hand, no contract row.
SELECT pg_temp.a504_row(13, 1, 500), pg_temp.a504_row(14, 1, 1800), pg_temp.a504_row(15, 1, 1800);
SET request.jwt.claims TO :'a504_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_part(13, 691, 300);
SELECT pg_temp.a504_cost(13, 692, 1, 2000);
SELECT pg_temp.a504_part(14, 693, 300);
RESET ROLE;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(13) = '500/0 300/0', 'a hand-typed deposit is never rewritten, got ' || pg_temp.a504_plan(13));
SELECT pg_temp.a504_assert(pg_temp.a504_plan(14) = '1500/0 300/0', 'the contract row follows, got ' || pg_temp.a504_plan(14));
SET ROLE authenticated;
SELECT pg_temp.a504_cost(14, 694, 1, 2000);
-- 15: an undated part stays after the unpaid contract row is deleted.
SELECT platform.save_case_tranche_v1(pg_temp.a504_id(1), pg_temp.a504_id(695), pg_temp.a504_id(2015), NULL,
  500, 'EUR', NULL, 'Undated part', FALSE);
SELECT pg_temp.a504_archive(15, 696, pg_temp.a504_id(11501));
SELECT pg_temp.a504_part(15, 697, 300);
RESET ROLE;
RESET request.jwt.claims;
SELECT pg_temp.a504_assert(pg_temp.a504_plan(14) = '1700/0 300/0', 'cost up on a covered schedule, got ' || pg_temp.a504_plan(14));
SELECT pg_temp.a504_assert(pg_temp.a504_plan(15) = '1300/0x 500/0 300/0', 'the undated part is not touched, got ' || pg_temp.a504_plan(15));

-- ---------------------------------------------------------------------------
-- No rights: another sales manager, the student, and a curator who is not on the case.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET current_curator_membership_id = pg_temp.a504_id(301) WHERE id = pg_temp.a504_id(2007);
SET LOCAL session_replication_role = origin;
SET request.jwt.claims TO :'a504_sales_b_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_cost(6, 671, 2, 3000)', '42501', NULL, 'sales B: cost');
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_close(6, 1, 672, 1)', '42501', NULL, 'sales B: remainder');
SELECT pg_temp.a504_refused(format('SELECT platform.staff_case_service_cost_v1(%L)', pg_temp.a504_id(2006)), '42501', NULL, 'sales B: read');
RESET ROLE;
SET request.jwt.claims TO :'a504_student_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_cost(6, 673, 2, 3000)', '42501', NULL, 'student: cost');
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_close(6, 1, 674, 1)', '42501', NULL, 'student: remainder');
RESET ROLE;
SET request.jwt.claims TO :'a504_curator_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_refused('SELECT pg_temp.a504_cost(7, 675, 1, 3000)', '42501', NULL, 'curator of another case');
RESET ROLE;
RESET request.jwt.claims;
SELECT pg_temp.a504_assert(pg_temp.a504_cost_of(6) = '2500 EUR r2', 'refused commands wrote nothing');

-- ---------------------------------------------------------------------------
-- The table guard: a paid row is never archived, keeps its currency and never goes below the paid amount or to zero.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a504_refused(format('UPDATE platform.payment_obligations SET %s WHERE id = %L', change.sql, pg_temp.a504_id(10601)),
  '55000', NULL, change.sql)
FROM (VALUES ('archived_at = now()'), ('currency = ''USD'''), ('amount_minor = 499'), ('amount_minor = 0')) AS change(sql);

-- ---------------------------------------------------------------------------
-- The sales board still opens after the cost commands (no lead row was touched).
-- ---------------------------------------------------------------------------
SET request.jwt.claims TO :'a504_admin_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_assert(jsonb_array_length(platform.staff_sales_lead_pages_v1(100, 4) -> 'rows') = :a504_board_before
  AND :a504_board_before > 0, 'funnel board readable and unchanged');
RESET ROLE;
RESET request.jwt.claims;

-- ---------------------------------------------------------------------------
-- The student does not see an archived payment as owed.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET student_membership_id = pg_temp.a504_id(305), portal_activated_at = statement_timestamp()
  WHERE id = pg_temp.a504_id(2004);
SET LOCAL session_replication_role = origin;
INSERT INTO platform.membership_scope_assignments (organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, actor_profile_id, reason, request_id)
VALUES (pg_temp.a504_id(1), pg_temp.a504_id(305), pg_temp.a504_id(2), 1, 1, TRUE, 'system', NULL, 'synthetic a504', pg_temp.a504_id(681)),
  (pg_temp.a504_id(1), pg_temp.a504_id(305), pg_temp.a504_id(4004), 1, 1, TRUE, 'system', NULL, 'synthetic a504', pg_temp.a504_id(682));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a504_id(105),
  'claims', jsonb_build_object('sub', pg_temp.a504_id(105), 'role', 'authenticated'))) -> 'claims')::TEXT AS a504_student_claims \gset
SET request.jwt.claims TO :'a504_student_claims';
SET ROLE authenticated;
SELECT pg_temp.a504_assert((SELECT count(*) FROM platform.student_portal_finance_v2()) = 2, 'the archived row is hidden from the student');
RESET ROLE;
RESET request.jwt.claims;

SELECT 'A504_CASE_COST_IN_MONEY_SUITE_PASSED' AS a504_marker;
ROLLBACK;
