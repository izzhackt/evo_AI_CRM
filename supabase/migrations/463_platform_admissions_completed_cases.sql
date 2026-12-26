-- ============================================================
-- 463_platform_admissions_completed_cases.sql
--
-- Колонка «Успешно завершённые» в «Воронке поступления» Малайзии (26.12.2026, слова владельца: «и воронку малайзию
-- добавить - успешно завершенные. в конце после прибыл.»).
--
-- Доска (`staff_admissions_pipeline_board_v1`) показывает только дела в работе, поэтому завершённые «Поступил» читает
-- отдельная функция: те же права, что у доски (`case.read.full` + `platform_can_read_student_case`), те же фильтры
-- куратора, направления и страны, дело не убрано из воронки, последнее закрытие записано с исходом `enrolled` (246).
-- Строки той же формы, что у доски, поэтому веб разбирает их тем же декодером. Доска не меняется, прежний веб эту
-- функцию не зовёт.
--
-- Forward-only: повтор отказывает a463_already_applied.
-- ============================================================

BEGIN;

DO $a463_guard$
BEGIN
  IF to_regprocedure('platform.staff_admissions_completed_cases_v1(uuid,text,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'a463_already_applied';
  END IF;
  IF to_regprocedure('platform.staff_admissions_pipeline_board_v1(uuid,text,text,text)') IS NULL
    OR to_regprocedure('platform_private.case_country_spellings(uuid,text[])') IS NULL
    OR to_regprocedure('platform_private.study_country_from_text(text)') IS NULL
    OR to_regclass('platform.student_case_lifecycle_events') IS NULL THEN
    RAISE EXCEPTION 'a463_prerequisite_missing';
  END IF;
END
$a463_guard$;

CREATE FUNCTION platform.staff_admissions_completed_cases_v1(
  p_curator_membership_id UUID DEFAULT NULL,
  p_direction TEXT DEFAULT NULL,
  p_country TEXT DEFAULT NULL,
  p_query TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; result JSONB;
BEGIN
  SELECT * INTO a FROM platform.current_actor_authority();
  IF a.membership_id IS NULL OR a.platform_role IS NOT DISTINCT FROM 'student'
    OR NOT private.platform_has_permission(a.organization_id, 'case.read.full') THEN
    RAISE EXCEPTION 'Staff admissions authority required' USING ERRCODE = '42501';
  END IF;
  IF p_direction IS NOT NULL AND p_direction NOT IN ('CN', 'MY', 'EUROPE', 'AE', 'TR', 'unknown') THEN
    RAISE EXCEPTION 'Invalid pipeline board direction filter' USING ERRCODE = '22023';
  END IF;
  IF p_country IS NOT NULL AND length(btrim(p_country)) NOT BETWEEN 1 AND 8 THEN
    RAISE EXCEPTION 'Invalid pipeline board country filter' USING ERRCODE = '22023';
  END IF;
  IF p_query IS NOT NULL AND length(p_query) > 200 THEN
    RAISE EXCEPTION 'Invalid pipeline board search text' USING ERRCODE = '22023';
  END IF;

  WITH visible AS MATERIALIZED (
    SELECT
      c.id AS student_case_id, c.student_display_name, c.target_country,
      c.current_curator_membership_id, curator_profile.display_name AS current_curator_display_name,
      c.pipeline_stage, c.closed_at,
      (
        SELECT app.institution_name FROM platform.university_applications app
        WHERE app.organization_id = c.organization_id AND app.student_case_id = c.id
        ORDER BY app.is_primary DESC, app.created_at DESC LIMIT 1
      ) AS primary_institution_name,
      CASE
        WHEN application.questionnaire ->> 'intakeSeason' IN ('spring', 'summer', 'autumn', 'winter', 'undecided')
        THEN application.questionnaire ->> 'intakeSeason'
        ELSE NULL
      END AS application_intake_season,
      CASE
        WHEN application.questionnaire ->> 'intakeYear' ~ '^(19|20|21)[0-9]{2}$'
        THEN (application.questionnaire ->> 'intakeYear')::INTEGER
        ELSE NULL
      END AS application_intake_year,
      NULLIF(btrim(sale.fields ->> 'wishes_intake_season'), '') AS wishes_intake_season,
      NULLIF(btrim(sale.fields ->> 'wishes_intake_year'), '') AS wishes_intake_year,
      NULLIF(left(btrim(c.intake), 120), '') AS intake_text
    FROM platform.student_cases c
    -- Исход действующего закрытия: последнее событие «closed» и его запись журнала (как `staff_student_case_closure_v1`).
    CROSS JOIN LATERAL (
      SELECT audit.after_state ->> 'outcome' AS outcome
      FROM platform.student_case_lifecycle_events AS event
      LEFT JOIN platform.audit_events AS audit
        ON audit.request_id = event.request_id AND audit.action = 'case.lifecycle.change'
       AND audit.resource_type = 'student_case' AND audit.resource_id = event.student_case_id
      WHERE event.organization_id = c.organization_id AND event.student_case_id = c.id
        AND event.event_type = 'closed'
      ORDER BY event.created_at DESC, event.id DESC
      LIMIT 1
    ) AS closure
    LEFT JOIN platform_private.student_applications application
      ON application.organization_id = c.organization_id AND application.id = c.public_application_id
    LEFT JOIN platform_private.lead_sale_conditions sale
      ON sale.organization_id = c.organization_id AND sale.lead_id = c.canonical_lead_id
    LEFT JOIN platform.organization_memberships curator_membership
      ON curator_membership.organization_id = c.organization_id AND curator_membership.id = c.current_curator_membership_id
    LEFT JOIN platform.profiles curator_profile ON curator_profile.id = curator_membership.profile_id
    WHERE c.organization_id = a.organization_id
      AND c.state = 'closed'
      AND closure.outcome = 'enrolled'
      AND c.pipeline_hidden_at IS NULL
      AND private.platform_can_read_student_case(c.organization_id, c.id)
      AND (p_curator_membership_id IS NULL OR c.current_curator_membership_id = p_curator_membership_id)
      AND (p_direction IS NULL OR COALESCE(c.admissions_direction, 'unknown') = p_direction)
      AND (p_country IS NULL
        OR c.target_country = p_country
        OR c.target_country = ANY ((SELECT platform_private.case_country_spellings(a.organization_id, ARRAY[platform_private.study_country_from_text(p_country)]))::TEXT[]))
      AND (p_query IS NULL OR btrim(p_query) = '' OR strpos(lower(c.student_display_name), lower(btrim(p_query))) > 0)
    ORDER BY c.closed_at DESC, c.id DESC
    LIMIT 401
  ), page AS (
    SELECT * FROM visible ORDER BY closed_at DESC, student_case_id DESC LIMIT 400
  )
  SELECT jsonb_build_object(
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'student_case_id', page.student_case_id,
      'student_display_name', page.student_display_name,
      'target_country', page.target_country,
      'primary_institution_name', page.primary_institution_name,
      'current_curator_membership_id', page.current_curator_membership_id,
      'current_curator_display_name', page.current_curator_display_name,
      'pipeline_stage', page.pipeline_stage,
      'awaiting_ack', FALSE,
      'overdue', FALSE,
      'needs_reply', FALSE,
      'application_intake_season', page.application_intake_season,
      'application_intake_year', page.application_intake_year,
      'wishes_intake_season', page.wishes_intake_season,
      'wishes_intake_year', page.wishes_intake_year,
      'intake_text', page.intake_text
    ) ORDER BY page.closed_at DESC, page.student_case_id DESC) FROM page), '[]'::JSONB),
    'truncated', (SELECT count(*) FROM visible) > 400
  ) INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION platform.staff_admissions_completed_cases_v1(UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.staff_admissions_completed_cases_v1(UUID, TEXT, TEXT, TEXT) TO authenticated;

COMMENT ON FUNCTION platform.staff_admissions_completed_cases_v1(UUID, TEXT, TEXT, TEXT) IS
  '463: дела, завершённые «Поступил», для колонки «Успешно завершённые» воронки поступления; права как у доски.';

COMMIT;
