\set ON_ERROR_STOP on
-- Boundary suite for the company expenses journal («Финансы → Расходы»). Runs on the real chain right after the
-- *_platform_company_expenses.sql migration (after platform_company_expenses_pre.sql seeded old marketing spend) inside one
-- transaction that is rolled back. Synthetic organizations, members (roles made through the REAL staff_role_* commands) and
-- amounts; no real person, number or amount.
--
-- Proves:
--  1. posture: the five journal functions are SECURITY DEFINER with an empty search_path, EXECUTE for authenticated only; the
--     tables and the calculations have no direct access; the new permission is an organization permission;
--  2. access: the Admin, finance.expenses.manage and finance.read.full over the organization read; only the first two write;
--     sales, a Student, a member without a role and another organization are refused (42501); categories are the Admin's;
--     in a read-only transaction («Смотреть как») reading works and writing fails;
--  3. entries: the EVO rate is fixed at entry (no rate leaves soms empty, SOM is KGS), a request replays and never doubles,
--     bad input is refused; a multi-day expense is split by days so that neighbouring periods add up exactly;
--  4. cancel never deletes: totals drop it, the list keeps it with who and why; rows cannot be changed or removed;
--  5. advertising spend lives only in the journal: the moved 265 rows (a cancel became a mark), the quick «Маркетинг» form and
--     the overview agree, nothing is counted twice; every change is audited.
BEGIN;
DO $ce_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$ce_auth_role$;

\echo COMPANY_EXPENSES_SUITE_START

CREATE FUNCTION pg_temp.ce_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('ce5e0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.ce_id(INTEGER) TO authenticated;
CREATE FUNCTION pg_temp.ce_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'CE: %', message; END IF;
END
$$;
CREATE TEMP TABLE ce_claims(actor INTEGER PRIMARY KEY, claims TEXT);
-- One call as a signed-in actor; errors come back as {error, message}. p_read_only imitates «Смотреть как».
CREATE FUNCTION pg_temp.ce_call(p_actor INTEGER, p_sql TEXT, p_read_only BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT claims FROM ce_claims WHERE actor = p_actor), TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    IF p_read_only THEN PERFORM set_config('transaction_read_only', 'on', TRUE); END IF;
    EXECUTE p_sql INTO result;
    IF p_read_only THEN RAISE EXCEPTION 'ce_read_only_done' USING ERRCODE = 'CE001', DETAIL = result::TEXT; END IF;
  EXCEPTION
    WHEN SQLSTATE 'CE001' THEN
      GET STACKED DIAGNOSTICS v_message = PG_EXCEPTION_DETAIL;
      result := v_message::JSONB;
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
      result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE FUNCTION pg_temp.ce_journal(p_actor INTEGER, p_from DATE DEFAULT DATE '2026-12-01', p_to DATE DEFAULT DATE '2026-12-31',
  p_category UUID DEFAULT NULL, p_currency TEXT DEFAULT NULL, p_counterparty TEXT DEFAULT NULL, p_org INTEGER DEFAULT 1)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ce_call(p_actor, format('SELECT platform.company_expenses_journal_v1(%L, %L, %L, %L, %L, %L)',
    CASE WHEN p_org = 0 THEN NULL ELSE pg_temp.ce_id(p_org) END, p_from, p_to, p_category, p_currency, p_counterparty))
$$;
CREATE TEMP TABLE ce_categories(code TEXT PRIMARY KEY, id UUID);
CREATE FUNCTION pg_temp.ce_add(p_actor INTEGER, p_request INTEGER, p_category TEXT, p_paid DATE, p_amount BIGINT,
  p_currency TEXT, p_start DATE DEFAULT NULL, p_end DATE DEFAULT NULL, p_counterparty TEXT DEFAULT NULL,
  p_read_only BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ce_call(p_actor, format('SELECT platform.company_expense_add_v1(%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    pg_temp.ce_id(1), pg_temp.ce_id(9000 + p_request), (SELECT id FROM ce_categories WHERE code = p_category), p_paid,
    p_amount, p_currency, p_start, p_end, p_counterparty), p_read_only)
$$;
GRANT SELECT ON ce_categories TO authenticated;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1 and 2.
--   actor 1 org 1 Admin (system admin)     actor 2 org 1 accountant: finance.read.full, scope organization
--   actor 3 org 1 finance.expenses.manage  actor 4 org 1 sales (lead.read, sales.register.read)
--   actor 5 org 1 Student                  actor 6 org 1 member without a role
--   actor 7 org 2 Admin (system admin)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE ce_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO ce_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (3, 1, NULL, FALSE), (4, 1, NULL, FALSE),
  (5, 1, 'student', FALSE), (6, 1, NULL, FALSE), (7, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.ce_id(1), 'CE Fictional organization', 'active'), (pg_temp.ce_id(2), 'CE Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.ce_id(100 + n), 'ce-' || n || '@example.invalid', '{}'::JSONB FROM ce_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.ce_id(200 + n), pg_temp.ce_id(100 + n), 'CE Actor ' || n, 'active', 1 FROM ce_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.ce_id(300 + a.n), pg_temp.ce_id(a.org), pg_temp.ce_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM ce_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.ce_id(300 + n) FROM ce_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.ce_id(401), pg_temp.ce_id(1), 'organization', pg_temp.ce_id(1), 1),
  (pg_temp.ce_id(402), pg_temp.ce_id(2), 'organization', pg_temp.ce_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.ce_id(1), pg_temp.ce_id(301), pg_temp.ce_id(401), 1, 1, TRUE, 'system', 'CE synthetic scope', pg_temp.ce_id(601)),
  (pg_temp.ce_id(2), pg_temp.ce_id(307), pg_temp.ce_id(402), 1, 1, TRUE, 'system', 'CE synthetic scope', pg_temp.ce_id(602));

CREATE TEMP TABLE ce_roles(role_id UUID PRIMARY KEY, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO ce_roles VALUES
  (pg_temp.ce_id(1101), 'Full finance', '["finance.read.full"]', 1110),
  (pg_temp.ce_id(1102), 'Expenses', '["finance.expenses.manage"]', 1120),
  (pg_temp.ce_id(1103), 'Sales report', '["lead.read", "sales.register.read"]', 1130);
CREATE TEMP TABLE ce_grants(actor INTEGER, role_id UUID);
INSERT INTO ce_grants VALUES (2, pg_temp.ce_id(1101)), (3, pg_temp.ce_id(1102)), (4, pg_temp.ce_id(1103));
CREATE TEMP TABLE ce_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.ce_id(1);
GRANT SELECT ON ce_roles, ce_grants, ce_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.ce_id(101),
  'claims', jsonb_build_object('sub', pg_temp.ce_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS ce_admin1_setup \gset
SELECT set_config('ce.admin1', :'ce_admin1_setup', TRUE) IS NOT NULL AS ce_cfg \gset
DO $ce_roles_setup$
DECLARE r RECORD; g RECORD; published JSONB; bundles JSONB := '{}'::JSONB; saved TEXT;
BEGIN
  saved := current_setting('request.jwt.claims', TRUE);
  FOR r IN SELECT * FROM ce_roles ORDER BY request_base LOOP
    PERFORM set_config('request.jwt.claims', current_setting('ce.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM platform.staff_role_command(pg_temp.ce_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'CE ' || r.label, 'description', 'Expenses synthetic role', 'permissionKeys', r.keys),
      'CE create role', pg_temp.ce_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.ce_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.ce_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'CE publish role', pg_temp.ce_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
    EXECUTE 'RESET ROLE';
  END LOOP;
  FOR g IN SELECT * FROM ce_grants ORDER BY actor LOOP
    PERFORM set_config('request.jwt.claims', current_setting('ce.admin1', TRUE), TRUE);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM platform.staff_role_assignments_save(pg_temp.ce_id(1), pg_temp.ce_id(300 + g.actor),
      (SELECT access_version FROM ce_versions WHERE membership_id = pg_temp.ce_id(300 + g.actor)),
      jsonb_build_array(jsonb_build_object('roleId', g.role_id,
        'scope', jsonb_build_object('kind', 'organization', 'key', pg_temp.ce_id(1)::TEXT, 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1)),
      'CE grant role', pg_temp.ce_id(2000 + g.actor));
    EXECUTE 'RESET ROLE';
  END LOOP;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
END
$ce_roles_setup$;
INSERT INTO ce_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.ce_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.ce_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM ce_actors a;
GRANT SELECT ON ce_claims TO authenticated;

INSERT INTO platform_private.sales_fx_rates(organization_id, currency, kgs_per_unit, updated_by_membership_id)
  VALUES (pg_temp.ce_id(1), 'USD', 87.5, pg_temp.ce_id(301));
SELECT platform_private.company_expense_categories_seed(pg_temp.ce_id(1));
INSERT INTO ce_categories SELECT c.code, c.id FROM platform_private.company_expense_categories c
  WHERE c.organization_id = pg_temp.ce_id(1);

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ce_assert((SELECT count(*) = 5 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee = 0))
    FROM pg_proc p WHERE p.pronamespace = 'platform'::regnamespace AND p.proname LIKE 'company\_expense%'),
  'journal functions: SECURITY DEFINER, empty search_path, authenticated only');
SELECT pg_temp.ce_assert((SELECT bool_and(NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_proc p WHERE p.pronamespace = 'platform_private'::regnamespace AND p.proname LIKE 'company\_expense%')
  AND (SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
      AND NOT has_table_privilege('service_role', c.oid, 'SELECT'))
    FROM pg_class c WHERE c.oid IN ('platform_private.company_expenses'::regclass, 'platform_private.company_expense_categories'::regclass)),
  'calculations and tables stay private');
SELECT pg_temp.ce_assert((SELECT d.staff_resource_kinds = ARRAY['organization']::TEXT[] AND d.staff_scope_kinds = ARRAY['organization']::TEXT[]
      AND NOT d.staff_sensitive AND NOT d.staff_system_only
    FROM platform.permission_definitions d WHERE d.permission_key = 'finance.expenses.manage')
  AND platform_private.staff_has_permission(pg_temp.ce_id(1), pg_temp.ce_id(301), 'finance.expenses.manage'),
  'the permission is an organization permission the system Admin holds');
SELECT pg_temp.ce_assert((SELECT jsonb_agg(c.code ORDER BY c.sort_order) FROM platform_private.company_expense_categories c
    WHERE c.organization_id = pg_temp.ce_id(1))
  = '["marketing","services","payroll","rent","taxes_fees","partner_payouts","events","other"]'::JSONB, 'the default categories');

-- ---------------------------------------------------------------------------
-- 2. Access.
-- ---------------------------------------------------------------------------
SELECT pg_temp.ce_assert((SELECT bool_and(CASE WHEN a IN (1, 2, 3) THEN pg_temp.ce_journal(a) ->> 'error' IS NULL
      ELSE pg_temp.ce_journal(a) ->> 'error' = '42501' END) FROM (VALUES (1), (2), (3), (4), (5), (6), (7)) v(a))
  AND pg_temp.ce_journal(1, p_org => 0) ->> 'error' = '42501',
  'Admin, finance.read.full and finance.expenses.manage read; sales, Student, no role and another organization do not');
SELECT pg_temp.ce_assert(pg_temp.ce_journal(1) ->> 'can_manage' = 'true' AND pg_temp.ce_journal(1) ->> 'can_edit_categories' = 'true'
  AND pg_temp.ce_journal(3) ->> 'can_manage' = 'true' AND pg_temp.ce_journal(3) ->> 'can_edit_categories' = 'false'
  AND pg_temp.ce_journal(2) ->> 'can_manage' = 'false', 'who may write and who edits categories');
SELECT pg_temp.ce_assert((SELECT bool_and(pg_temp.ce_add(a, 1, 'rent', DATE '2026-12-01', 100, 'KGS') ->> 'error' = '42501')
    FROM (VALUES (2), (4), (5), (6), (7)) v(a)), 'readers, sales, Student, no role and another organization cannot write');
SELECT pg_temp.ce_assert(pg_temp.ce_add(1, 2, 'rent', DATE '2026-12-01', 100, 'KGS', p_read_only => TRUE) ->> 'error' = '25006'
  AND pg_temp.ce_call(1, format('SELECT platform.company_expenses_journal_v1(%L, DATE ''2026-12-01'', DATE ''2026-12-31'')',
    pg_temp.ce_id(1)), TRUE) ->> 'error' IS NULL, 'read-only («Смотреть как»): reading works, writing fails');

-- ---------------------------------------------------------------------------
-- 3. Entries.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE ce_saved AS SELECT pg_temp.ce_add(3, 10, 'services', DATE '2026-12-03', 2000, 'USD',
  p_counterparty => '  CE Fictional Cloud ') AS r;
SELECT pg_temp.ce_assert((SELECT r ->> 'status' = 'saved' AND r ->> 'amount_kgs_minor' = '175000' FROM ce_saved),
  'saved, with the EVO rate of the day');
SELECT pg_temp.ce_assert(pg_temp.ce_add(3, 10, 'services', DATE '2026-12-03', 2000, 'USD',
    p_counterparty => 'CE Fictional Cloud') ->> 'expense_id' = (SELECT r ->> 'expense_id' FROM ce_saved)
  AND pg_temp.ce_add(3, 10, 'services', DATE '2026-12-03', 2001, 'USD', p_counterparty => 'CE Fictional Cloud')
    ->> 'message' = 'company_expense_request_conflict'
  AND pg_temp.ce_add(1, 10, 'services', DATE '2026-12-03', 2000, 'USD', p_counterparty => 'CE Fictional Cloud')
    ->> 'message' = 'company_expense_request_conflict', 'a request replays for its author only and never doubles');
-- No rate for CNY; SOM is KGS; a three-day expense over the month end.
SELECT pg_temp.ce_assert(pg_temp.ce_add(1, 11, 'events', DATE '2026-12-05', 700, 'CNY') ->> 'amount_kgs_minor' IS NULL
  AND pg_temp.ce_add(1, 12, 'rent', DATE '2026-12-06', 900000, 'som') ->> 'amount_kgs_minor' = '900000'
  AND pg_temp.ce_add(1, 13, 'payroll', DATE '2026-12-30', 1000, 'USD', DATE '2026-12-30', DATE '2027-01-01') ->> 'status' = 'saved',
  'no rate leaves soms empty; SOM is KGS; a period is accepted');
SELECT pg_temp.ce_assert((SELECT bool_and(x ->> 'message' IN ('company_expense_invalid', 'company_expense_category_unavailable'))
    FROM (VALUES
      (pg_temp.ce_add(1, 20, 'rent', (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE + 1, 100, 'KGS')),
      (pg_temp.ce_add(1, 21, 'rent', DATE '2026-12-01', 0, 'KGS')),
      (pg_temp.ce_add(1, 22, 'rent', DATE '2026-12-01', 100, 'SOMS')),
      (pg_temp.ce_add(1, 23, 'rent', DATE '2026-12-01', 100, 'KGS', DATE '2026-12-05', NULL)),
      (pg_temp.ce_add(1, 24, 'rent', DATE '2026-12-01', 100, 'KGS', DATE '2026-12-05', DATE '2026-12-04')),
      (pg_temp.ce_add(1, 25, 'nothing', DATE '2026-12-01', 100, 'KGS'))) v(x)),
  'future payment day, zero, a bad currency, half a period, a reversed period and an unknown category are refused');

CREATE TEMP TABLE ce_dec AS SELECT pg_temp.ce_journal(2) AS j;
SELECT pg_temp.ce_assert((SELECT j -> 'summary' -> 'totals' FROM ce_dec)
  = '[{"currency":"CNY","amount_minor":"700","entries":1},{"currency":"KGS","amount_minor":"900000","entries":1},{"currency":"USD","amount_minor":"2666","entries":2}]'::JSONB,
  'December totals per currency: the three-day expense gives two of three days');
SELECT pg_temp.ce_assert((SELECT j -> 'summary' ->> 'total_kgs_minor' = '1133333' AND j -> 'summary' -> 'currencies_without_rate'
    = '["CNY"]'::JSONB AND (j -> 'summary' ->> 'entries')::INTEGER = 4 AND (j ->> 'entries_matched')::INTEGER = 4 FROM ce_dec),
  'soms at the rate of entry (175000 + 58333 + 900000); CNY named as without rate');
SELECT pg_temp.ce_assert(pg_temp.ce_journal(2, DATE '2027-01-01', DATE '2027-01-31') -> 'summary' -> 'totals'
  = '[{"currency":"USD","amount_minor":"334","entries":1}]'::JSONB, 'January gets the rest: 666 + 334 = 1000');
SELECT pg_temp.ce_assert((SELECT jsonb_agg(jsonb_build_array(t ->> 'code', t ->> 'currency', t ->> 'amount_minor'))
    FROM ce_dec, jsonb_array_elements(ce_dec.j -> 'summary' -> 'by_category') t)
  = '[["services","USD","2000"],["payroll","USD","666"],["rent","KGS","900000"],["events","CNY","700"]]'::JSONB,
  'totals by category in category order');
SELECT pg_temp.ce_assert(pg_temp.ce_journal(2, p_currency => 'USD') -> 'summary' ->> 'entries' = '2'
  AND pg_temp.ce_journal(2, p_currency => ' som ') -> 'summary' -> 'totals' = '[{"currency":"KGS","amount_minor":"900000","entries":1}]'::JSONB
  AND pg_temp.ce_journal(2, p_category => (SELECT id FROM ce_categories WHERE code = 'rent')) -> 'summary' -> 'totals'
    = '[{"currency":"KGS","amount_minor":"900000","entries":1}]'::JSONB
  AND pg_temp.ce_journal(2, p_counterparty => 'fictional cl') -> 'summary' ->> 'entries' = '1'
  AND jsonb_array_length(pg_temp.ce_journal(2, p_counterparty => 'fictional cl') -> 'entries') = 1,
  'filters by currency, category and counterparty apply to the list and the totals');
SELECT pg_temp.ce_assert((SELECT jsonb_array_length(x.j -> 'entries') = 1 AND x.j ->> 'entries_matched' = '4'
    FROM (SELECT pg_temp.ce_call(2, format(
      'SELECT platform.company_expenses_journal_v1(%L, DATE ''2026-12-01'', DATE ''2026-12-31'', p_limit => 1)', pg_temp.ce_id(1))) AS j) x)
  AND (SELECT bool_and(pg_temp.ce_call(2, format(
      'SELECT platform.company_expenses_journal_v1(%L, DATE ''2026-12-01'', DATE ''2026-12-31'', p_limit => %s)', pg_temp.ce_id(1), v.n))
      ->> 'message' = 'company_expenses_invalid') FROM (VALUES (0), (5001)) v(n)),
  'the row limit cuts the list, not the count; 0 and 5001 are refused');
SELECT pg_temp.ce_assert((SELECT e ->> 'counterparty' = 'CE Fictional Cloud' AND e ->> 'created_by_name' = 'CE Actor 3'
      AND e ->> 'paid_on' = '2026-12-03' AND e ->> 'source' = 'manual'
    FROM ce_dec, jsonb_array_elements(ce_dec.j -> 'entries') e WHERE e ->> 'id' = (SELECT r ->> 'expense_id' FROM ce_saved)),
  'the list carries the trimmed counterparty and who entered it');

-- What the rows show adds up to the totals: the part of each live expense that falls in the period, in its currency and in KGS.
SELECT pg_temp.ce_assert((SELECT sum((e ->> 'share_kgs_minor')::BIGINT)::TEXT = j -> 'summary' ->> 'total_kgs_minor'
    AND bool_or((e ->> 'share_kgs_minor') IS DISTINCT FROM (e ->> 'amount_kgs_minor'))
    FROM pg_temp.ce_journal(1) j, jsonb_array_elements(j -> 'entries') e WHERE e ->> 'cancelled_at' IS NULL GROUP BY j),
  'the rows add up to the KGS total');

-- ---------------------------------------------------------------------------
-- 4. Cancel, never delete.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.ce_cancel(p_actor INTEGER, p_request INTEGER, p_expense TEXT, p_reason TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ce_call(p_actor, format('SELECT platform.company_expense_cancel_v1(%L, %L, %L, %L)',
    pg_temp.ce_id(1), pg_temp.ce_id(9000 + p_request), p_expense, p_reason))
$$;
SELECT pg_temp.ce_assert((SELECT bool_and(pg_temp.ce_cancel(a, 30, (SELECT r ->> 'expense_id' FROM ce_saved), 'CE wrong') ->> 'error' = '42501')
    FROM (VALUES (4), (7)) v(a))
  AND pg_temp.ce_call(1, format('SELECT platform.company_expense_cancel_v1(%L, %L, %L, %L)', pg_temp.ce_id(1), pg_temp.ce_id(9029),
    (SELECT r ->> 'expense_id' FROM ce_saved), 'CE view as'), TRUE) ->> 'error' = '25006',
  'sales and another organization cannot cancel; «Смотреть как» cancels nothing');
SELECT pg_temp.ce_assert(pg_temp.ce_cancel(2, 30, (SELECT r ->> 'expense_id' FROM ce_saved), 'CE wrong') ->> 'error' = '42501'
  AND pg_temp.ce_cancel(1, 30, (SELECT r ->> 'expense_id' FROM ce_saved), '  ') ->> 'message' = 'company_expense_invalid'
  AND pg_temp.ce_cancel(1, 30, pg_temp.ce_id(4242)::TEXT, 'CE wrong') ->> 'error' = 'P0002',
  'a reader cannot cancel, a reason is required, an unknown expense is not found');
CREATE TEMP TABLE ce_cancelled AS
  SELECT pg_temp.ce_cancel(1, 31, (SELECT r ->> 'expense_id' FROM ce_saved), 'CE entered twice') AS r;
SELECT pg_temp.ce_assert((SELECT r ->> 'status' = 'cancelled' FROM ce_cancelled)
  AND pg_temp.ce_cancel(1, 31, (SELECT r ->> 'expense_id' FROM ce_saved), 'CE entered twice') ->> 'cancel_id'
    = (SELECT r ->> 'cancel_id' FROM ce_cancelled)
  AND pg_temp.ce_cancel(1, 32, (SELECT r ->> 'expense_id' FROM ce_saved), 'CE entered twice') ->> 'error' = 'PT409'
  AND pg_temp.ce_cancel(1, 10, (SELECT r ->> 'expense_id' FROM ce_saved), 'CE entered twice') ->> 'message'
    = 'company_expense_request_conflict', 'one cancel: it replays, cannot repeat, and an add request cannot cancel');
SELECT pg_temp.ce_assert((pg_temp.ce_journal(2) -> 'summary' ->> 'entries') = '3'
  AND pg_temp.ce_journal(2) ->> 'entries_matched' = '4'
  AND (SELECT e ->> 'cancel_reason' = 'CE entered twice' AND e ->> 'cancelled_by_name' = 'CE Actor 1' AND e ->> 'cancelled_at' IS NOT NULL
    FROM jsonb_array_elements(pg_temp.ce_journal(2) -> 'entries') e WHERE e ->> 'id' = (SELECT r ->> 'expense_id' FROM ce_saved)),
  'totals drop the cancelled entry, the list keeps it with who and why');
DO $ce_append_only$
DECLARE statement TEXT; refused INTEGER := 0;
BEGIN
  FOREACH statement IN ARRAY ARRAY[
    'DELETE FROM platform_private.company_expenses',
    'UPDATE platform_private.company_expenses SET amount_minor = amount_minor + 1',
    'UPDATE platform_private.company_expenses SET cancel_reason = ''CE rewrite'' WHERE cancelled_at IS NOT NULL',
    'DELETE FROM platform_private.company_expense_categories',
    'UPDATE platform_private.company_expense_categories SET code = ''renamed''',
    'INSERT INTO platform_private.marketing_manual_spend(organization_id, request_id, period_start, period_end, amount_minor, currency, created_by) VALUES (pg_temp.ce_id(1), gen_random_uuid(), DATE ''2026-12-01'', DATE ''2026-12-01'', 1, ''USD'', pg_temp.ce_id(301))']
  LOOP
    BEGIN
      EXECUTE statement;
    EXCEPTION WHEN SQLSTATE '55000' THEN
      refused := refused + 1;
    END;
  END LOOP;
  PERFORM pg_temp.ce_assert(refused = 6, 'rows are never changed or removed and the old spend table takes nothing new');
END
$ce_append_only$;

-- ---------------------------------------------------------------------------
-- 5. Categories.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.ce_category_add(p_actor INTEGER, p_label TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ce_call(p_actor, format('SELECT platform.company_expense_category_add_v1(%L, %L)', pg_temp.ce_id(1), p_label))
$$;
CREATE FUNCTION pg_temp.ce_archive(p_actor INTEGER, p_id TEXT, p_archived BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ce_call(p_actor, format('SELECT platform.company_expense_category_archive_v1(%L, %L, %L)',
    pg_temp.ce_id(1), p_id, p_archived))
$$;
CREATE TEMP TABLE ce_custom AS SELECT pg_temp.ce_category_add(1, '  CE   Fictional  group ') AS r;
SELECT pg_temp.ce_assert(pg_temp.ce_category_add(3, 'CE other') ->> 'error' = '42501'
  AND pg_temp.ce_category_add(1, 'ce fictional group') ->> 'error' = 'PT409'
  AND (SELECT c.label = 'CE Fictional group' AND c.code LIKE 'custom\_%' FROM platform_private.company_expense_categories c
    WHERE c.id = (SELECT (r ->> 'category_id')::UUID FROM ce_custom)),
  'only the Admin adds; a label is tidied and not repeated');
SELECT pg_temp.ce_assert(pg_temp.ce_archive(1, (SELECT id::TEXT FROM ce_categories WHERE code = 'marketing'), TRUE) ->> 'message'
    = 'company_expense_category_required'
  AND pg_temp.ce_archive(3, (SELECT r ->> 'category_id' FROM ce_custom), TRUE) ->> 'error' = '42501'
  AND pg_temp.ce_archive(1, (SELECT r ->> 'category_id' FROM ce_custom), TRUE) ->> 'archived' = 'true',
  'marketing stays; only the Admin archives');
SELECT pg_temp.ce_assert(pg_temp.ce_call(1, format('SELECT platform.company_expense_category_add_v1(%L, %L)', pg_temp.ce_id(1), 'CE view as'), TRUE)
    ->> 'error' = '25006'
  AND pg_temp.ce_call(1, format('SELECT platform.company_expense_category_archive_v1(%L, %L, FALSE)', pg_temp.ce_id(1),
    (SELECT r ->> 'category_id' FROM ce_custom)), TRUE) ->> 'error' = '25006', '«Смотреть как» changes no category');
CREATE TEMP TABLE ce_tabbed AS SELECT pg_temp.ce_category_add(1, E'CE\tTabbed\n') AS r;
SELECT pg_temp.ce_assert((SELECT r ->> 'category_id' IS NOT NULL FROM ce_tabbed)
  AND (SELECT count(*) = 1 FROM platform_private.company_expense_categories c WHERE c.label = 'CE Tabbed')
  AND pg_temp.ce_category_add(1, E'\tCE Tabbed') ->> 'error' = 'PT409', 'tabs and line ends are spaces, trimmed');
INSERT INTO ce_categories SELECT 'custom', (r ->> 'category_id')::UUID FROM ce_custom;
SELECT pg_temp.ce_assert(pg_temp.ce_add(1, 40, 'custom', DATE '2026-12-01', 100, 'KGS') ->> 'message'
    = 'company_expense_category_unavailable'
  AND pg_temp.ce_archive(1, (SELECT r ->> 'category_id' FROM ce_custom), FALSE) ->> 'archived' = 'false'
  AND pg_temp.ce_add(1, 40, 'custom', DATE '2026-12-01', 100, 'KGS') ->> 'status' = 'saved',
  'an archived category takes no new expense until restored');

-- ---------------------------------------------------------------------------
-- 6. Advertising spend: one place.
-- ---------------------------------------------------------------------------
-- The 265 rows moved by the migration: the same ids, the cancel row became a mark, the USD entry took the rate.
SELECT pg_temp.ce_assert((SELECT count(*) = 5 AND bool_and(e.source = 'marketing' AND c.code = 'marketing')
    FROM platform_private.company_expenses e JOIN platform_private.company_expense_categories c ON c.id = e.category_id
    WHERE e.organization_id = 'ce5eed00-0000-4000-8000-000000000001')
  AND (SELECT e.amount_kgs_minor = 2712500 AND e.period_end = DATE '2026-12-31' AND e.paid_on = DATE '2026-12-01'
      AND e.description = 'CEPS monthly ads' AND e.campaign = 'ceps-winter' AND e.cancelled_at IS NULL
    FROM platform_private.company_expenses e WHERE e.id = 'ce5eed00-0000-4000-8000-000000000701')
  AND (SELECT e.cancel_id = 'ce5eed00-0000-4000-8000-000000000703' AND e.cancel_request_id = 'ce5eed00-0000-4000-8000-000000000803'
      AND e.cancelled_by = 'ce5eed00-0000-4000-8000-000000000301' AND e.amount_kgs_minor = 5000
    FROM platform_private.company_expenses e WHERE e.id = 'ce5eed00-0000-4000-8000-000000000702'),
  'the old marketing rows moved with their ids and their cancel');
SELECT pg_temp.ce_assert((SELECT e.currency = 'KGS' AND e.amount_kgs_minor = 700000 AND e.paid_on = DATE '2026-10-01'
    FROM platform_private.company_expenses e WHERE e.id = 'ce5eed00-0000-4000-8000-000000000704')
  AND (SELECT e.currency = 'CNY' AND e.amount_kgs_minor IS NULL AND e.fx_rate_to_kgs IS NULL
    FROM platform_private.company_expenses e WHERE e.id = 'ce5eed00-0000-4000-8000-000000000705')
  AND (SELECT e.paid_on = DATE '2026-12-20' AND e.period_start = DATE '2030-03-01'
    FROM platform_private.company_expenses e WHERE e.id = 'ce5eed00-0000-4000-8000-000000000706'),
  'old SOM is KGS, a currency without a rate has no soms, a future period was paid when it was entered');
INSERT INTO ce_claims(actor, claims)
  SELECT 99, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', 'ce5eed00-0000-4000-8000-000000000101'::UUID,
    'claims', jsonb_build_object('sub', 'ce5eed00-0000-4000-8000-000000000101', 'role', 'authenticated'))) -> 'claims')::TEXT;
CREATE TEMP TABLE ce_replayed AS SELECT pg_temp.ce_call(99, format('SELECT platform.marketing_spend_add_v1(%L, DATE ''2026-12-01'', DATE ''2026-12-31'', 31000, ''USD'', ''ceps-winter'', ''CEPS monthly ads'')',
      'ce5eed00-0000-4000-8000-000000000801')) AS r;
SELECT pg_temp.ce_assert((SELECT r ->> 'spend_id' = 'ce5eed00-0000-4000-8000-000000000701' FROM ce_replayed)
  AND (SELECT count(*) = 5 FROM platform_private.company_expenses e WHERE e.organization_id = 'ce5eed00-0000-4000-8000-000000000001'),
  'a request saved before the move replays and adds nothing');
SELECT pg_temp.ce_assert((SELECT jsonb_agg(jsonb_build_array(r.id, r.amount_in_period_minor) ORDER BY r.id)
    FROM platform_private.company_expenses_marketing_rows_v1('ce5eed00-0000-4000-8000-000000000001', DATE '2026-12-25',
      DATE '2027-01-10') r)
  = '[["ce5eed00-0000-4000-8000-000000000701", 7000]]'::JSONB, 'the share of the days in the period; cancelled rows are out');

CREATE FUNCTION pg_temp.ce_spend(p_actor INTEGER, p_request INTEGER, p_from DATE, p_to DATE, p_amount BIGINT, p_note TEXT)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ce_call(p_actor, format('SELECT platform.marketing_spend_add_v1(%L, %L, %L, %L, ''USD'', ''ce-campaign'', %L)',
    pg_temp.ce_id(9000 + p_request), p_from, p_to, p_amount, p_note))
$$;
CREATE TEMP TABLE ce_ad AS SELECT pg_temp.ce_spend(1, 50, DATE '2026-12-01', DATE '2026-12-10', 10000, 'CE ads') AS r;
SELECT pg_temp.ce_assert((SELECT r - 'spend_id' - 'created_at' FROM ce_ad) = jsonb_build_object('status', 'saved',
      'request_id', pg_temp.ce_id(9050), 'period_start', '2026-12-01', 'period_end', '2026-12-10', 'amount_minor', '10000',
      'currency', 'USD', 'campaign', 'ce-campaign', 'note', 'CE ads')
  AND pg_temp.ce_spend(1, 50, DATE '2026-12-01', DATE '2026-12-10', 10000, 'CE ads') ->> 'spend_id' = (SELECT r ->> 'spend_id' FROM ce_ad)
  AND pg_temp.ce_spend(1, 50, DATE '2026-12-01', DATE '2026-12-10', 10001, 'CE ads') ->> 'message' = 'marketing_spend_request_conflict'
  AND pg_temp.ce_spend(3, 51, DATE '2026-12-01', DATE '2026-12-10', 10000, 'CE ads') ->> 'error' = '42501',
  'the quick form answers as before and stays the Admin''s');
CREATE TEMP TABLE ce_manual_ad AS
  SELECT pg_temp.ce_add(3, 52, 'marketing', DATE '2026-12-12', 3000, 'USD') AS r;
CREATE FUNCTION pg_temp.ce_overview_spend() RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ce_call(1, 'SELECT platform.marketing_overview_v1(DATE ''2026-12-01'', DATE ''2026-12-31'')') -> 'spend'
$$;
SELECT pg_temp.ce_assert((SELECT jsonb_agg(x ->> 'amount_minor' ORDER BY x ->> 'period_start')
      FROM jsonb_array_elements(pg_temp.ce_overview_spend() -> 'inside_period') x) = '["10000","3000"]'::JSONB
  AND pg_temp.ce_overview_spend() -> 'inside_totals' = '[{"currency":"USD","amount_minor":"13000"}]'::JSONB
  AND pg_temp.ce_journal(1, p_category => (SELECT id FROM ce_categories WHERE code = 'marketing')) -> 'summary' -> 'totals'
    = '[{"currency":"USD","amount_minor":"13000","entries":2}]'::JSONB,
  'the Marketing screen and the journal see each advertising expense once');
-- Either screen cancels the other's entry; a cancelled one leaves both.
SELECT pg_temp.ce_assert(pg_temp.ce_cancel(1, 53, (SELECT r ->> 'spend_id' FROM ce_ad), 'CE from the journal') ->> 'status' = 'cancelled'
  AND pg_temp.ce_call(1, format('SELECT platform.marketing_spend_cancel_v1(%L, %L)', pg_temp.ce_id(9054),
    (SELECT r ->> 'expense_id' FROM ce_manual_ad))) ->> 'status' = 'cancelled'
  AND pg_temp.ce_call(1, format('SELECT platform.marketing_spend_cancel_v1(%L, %L)', pg_temp.ce_id(9055),
    (SELECT id FROM platform_private.company_expenses WHERE organization_id = pg_temp.ce_id(1) AND currency = 'CNY'))) ->> 'error' = 'P0002'
  AND pg_temp.ce_overview_spend() -> 'inside_period' = '[]'::JSONB,
  'cancel works from either screen and only for advertising; a cancelled entry leaves the overview');

-- A note is counted as the application counts it (an emoji takes two places): 251 are too long, 250 fit.
CREATE FUNCTION pg_temp.ce_noted(p_request INTEGER, p_note TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.ce_call(1, format('SELECT platform.company_expense_add_v1(%L, %L, %L, DATE ''2026-08-11'', 100, ''KGS'', p_description => %L)',
    pg_temp.ce_id(1), pg_temp.ce_id(9000 + p_request), (SELECT id FROM ce_categories WHERE code = 'other'), p_note))
$$;
SELECT pg_temp.ce_assert(pg_temp.ce_noted(63, repeat(U&'\+01F600', 251)) ->> 'message' = 'company_expense_invalid'
  AND pg_temp.ce_spend(1, 64, DATE '2026-08-01', DATE '2026-08-31', 100, repeat(U&'\+01F600', 251)) ->> 'message' = 'marketing_spend_invalid'
  AND pg_temp.ce_noted(65, repeat(U&'\+01F600', 250)) ->> 'status' = 'saved', 'a note is as long as the application sees it');

-- A holder of the new right cancels too; an expense partly inside the month stays apart on «Маркетинг».
CREATE TEMP TABLE ce_own AS SELECT pg_temp.ce_add(3, 60, 'other', DATE '2026-08-10', 100, 'KGS') AS r;
SELECT pg_temp.ce_assert(pg_temp.ce_cancel(3, 61, (SELECT r ->> 'expense_id' FROM ce_own), 'CE own mistake') ->> 'status' = 'cancelled',
  'the right to write cancels');
CREATE TEMP TABLE ce_part AS
  SELECT pg_temp.ce_add(1, 62, 'marketing', DATE '2026-11-20', 2100, 'USD', DATE '2026-11-20', DATE '2026-12-10') AS r;
SELECT pg_temp.ce_assert((SELECT r ->> 'status' = 'saved' FROM ce_part)
  AND pg_temp.ce_overview_spend() -> 'inside_totals' = '[]'::JSONB
  AND (SELECT count(*) = 1 FROM jsonb_array_elements(pg_temp.ce_overview_spend() -> 'partially_overlapping') x WHERE x ->> 'amount_minor' = '2100')
  AND pg_temp.ce_journal(1, p_category => (SELECT id FROM ce_categories WHERE code = 'marketing')) -> 'summary' -> 'totals'
    = '[{"currency":"USD","amount_minor":"1000","entries":1}]'::JSONB,
  'a partly overlapping expense: apart on «Маркетинг», its days in the journal');

-- Every change is audited once, with its actor.
SELECT pg_temp.ce_assert((SELECT jsonb_object_agg(x.action, x.n ORDER BY x.action) FROM (
      SELECT action, count(*) AS n FROM platform.audit_events
      WHERE organization_id = pg_temp.ce_id(1) AND action LIKE 'finance.expense.%' GROUP BY action) x)
  = '{"finance.expense.cancel": 4, "finance.expense.category.archive": 1, "finance.expense.category.create": 2,
      "finance.expense.category.restore": 1, "finance.expense.create": 10}'::JSONB
  AND NOT EXISTS (SELECT 1 FROM platform.audit_events WHERE organization_id = pg_temp.ce_id(1)
    AND action LIKE 'finance.expense.%' AND (actor_membership_id IS NULL OR actor_profile_id IS NULL)),
  'one audit event per change');

\echo COMPANY_EXPENSES_SUITE_PASSED
ROLLBACK;
