-- ============================================================
-- 466_platform_sales_funnel_one_read.sql
--
-- Воронка продаж открывалась около 1,8 с (26.12.2026, слова владельца: «в отделе продаж нужны оптимизации»). Замер прода:
-- `staff_sales_lead_pages_v1` (372) берёт доску страницами по 100, а каждая страница заново проверяет и считает ВСЕХ лидов:
-- 758 лидов — 8 проходов, около 1,7 с; один проход — около 0,23 с.
--
-- Теперь доска читается одним вызовом той же `staff_sales_lead_page`: для этого её предел строк поднят со 101 до 4001
-- (наибольшая доска 100 × 40 плюс строка «есть ещё»). Строки, порядок, фильтры, права и отказы те же.
--
-- Forward-only: повтор отказывает a466_already_applied.
-- ============================================================

BEGIN;

DO $a466_limit$
DECLARE
  v_function REGPROCEDURE := to_regprocedure(
    'private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)');
  v_definition TEXT;
BEGIN
  IF v_function IS NULL OR to_regprocedure(
    'platform.staff_sales_lead_pages_v1(integer,integer,text,text,text,uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'a466_prerequisite_missing';
  END IF;
  v_definition := pg_get_functiondef(v_function);
  IF position('p_limit > 4001' IN v_definition) > 0 THEN
    RAISE EXCEPTION 'a466_already_applied';
  END IF;
  IF regexp_count(v_definition, 'p_limit > 101\M') <> 1 THEN
    RAISE EXCEPTION 'a466_definition_changed';
  END IF;
  EXECUTE regexp_replace(v_definition, 'p_limit > 101\M', 'p_limit > 4001');
END
$a466_limit$;

CREATE OR REPLACE FUNCTION platform.staff_sales_lead_pages_v1(
  p_page_size INTEGER,
  p_max_pages INTEGER,
  p_connection_filter TEXT DEFAULT 'all',
  p_stage_filter TEXT DEFAULT NULL,
  p_assignment_filter TEXT DEFAULT 'all',
  p_owner_membership_id UUID DEFAULT NULL,
  p_due_filter TEXT DEFAULT 'all',
  p_query TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_limit INTEGER;
  v_rows JSONB;
BEGIN
  IF p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 100 OR p_max_pages IS NULL OR p_max_pages NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'sales_workflow_invalid_limit' USING ERRCODE = '22023';
  END IF;
  v_limit := p_page_size * p_max_pages;
  -- The extra row only says «there is more».
  SELECT COALESCE(jsonb_agg(to_jsonb(lead_row) - 'ordinality' ORDER BY lead_row.ordinality), '[]'::JSONB)
    INTO v_rows
    FROM platform.staff_sales_lead_page(
      v_limit + 1, NULL, NULL, p_connection_filter, p_stage_filter, p_assignment_filter,
      p_owner_membership_id, p_due_filter, p_query
    ) WITH ORDINALITY AS lead_row;
  IF jsonb_array_length(v_rows) <= v_limit THEN
    RETURN jsonb_build_object('rows', v_rows, 'truncated', FALSE);
  END IF;
  RETURN jsonb_build_object('rows', v_rows - v_limit, 'truncated', TRUE);
END
$$;

COMMENT ON FUNCTION platform.staff_sales_lead_pages_v1(INTEGER, INTEGER, TEXT, TEXT, TEXT, UUID, TEXT, TEXT) IS
  'The whole sales board in one call of platform.staff_sales_lead_page (same caller, filters and order): {rows, truncated}.';

COMMIT;
