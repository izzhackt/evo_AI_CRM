-- 411 «Отделы» — вкладка страницы «Отчёты» (решение владельца 08.12.2026: «в отчёты добавить отчёт про каждого отдела, продаж и admissions»).
-- Что добавляется: одна функция чтения platform.department_reports_v1(организация, с, по, сегодня) -> JSONB. Она ничего не пишет.
-- Продажи — строка на сотрудника, за которым числятся лиды (`leads.current_owner_membership_id`): лидов в работе сейчас
--   (`lifecycle_state = 'open'`) и новых за период (дата создания по поясу организации). Продажи из «Отчёта продаж» здесь не считаются:
--   запись отчёта привязана к подписи менеджера, а не к сотруднику, их считает сам «Отчёт продаж». Звонки на сотрудника берёт страница
--   из `telephony_report_v1` (миграция 301), здесь их нет.
-- Поступление — строка на куратора дела (`student_cases.current_curator_membership_id`) по делам в работе (`state = 'active'`): число дел,
--   дела по шагам доски и стране дела `target_country` (страница сама переводит страну в доску направления, а шаг — в фазу «Поступление» / «Виза и выезд»), задачи куратора с
--   пройденным сроком (открыта, в работе или заблокирована; срок со временем — `due_at` раньше сейчас, на весь день — `due_on` раньше
--   `p_today`) и документы его дел, ждущие проверки (`document_slots.status = 'submitted'`, не убранные).
-- Ответ несёт и итоги по организации: открытых лидов всего и закреплённых за сотрудником (`leads_open_total`, `leads_open_owned`):
--   страница честно говорит, сколько лидов ни за кем не числится.
-- Ответ без имён студентов: только сотрудник (id и имя профиля) и числа.
-- Кто читает: только настоящий системный Admin организации (то же, что вкладка «Маркетинг»); остальные — 42501 (`department_reports_forbidden`).
-- Таблицы клиентским ролям не открываются: читает определитель функции. EXECUTE — только authenticated.
-- Forward-only, ничего не удаляет и не переименовывает.
BEGIN;

DO $a411_guard$
BEGIN
  IF to_regclass('platform.leads') IS NULL OR to_regclass('platform.student_cases') IS NULL
    OR to_regclass('platform.case_tasks') IS NULL OR to_regclass('platform.document_slots') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL THEN
    RAISE EXCEPTION 'a411_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.department_reports_v1(uuid,date,date,date)') IS NOT NULL THEN
    RAISE EXCEPTION 'a411_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a411_guard$;

CREATE FUNCTION platform.department_reports_v1(p_organization_id UUID, p_from DATE, p_to DATE, p_today DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
  v_sales JSONB;
  v_admissions JSONB;
  v_open_total BIGINT;
  v_open_owned BIGINT;
BEGIN
  SELECT a.organization_id, a.membership_id, a.platform_role INTO v_actor
  FROM platform.current_actor_authority() a
  WHERE p_organization_id IS NOT NULL AND a.organization_id = p_organization_id
    AND a.membership_id IS NOT NULL AND a.platform_role IS DISTINCT FROM 'student'
  LIMIT 1;
  IF NOT FOUND OR v_actor.platform_role IS DISTINCT FROM 'admin'::platform.business_role THEN
    RAISE EXCEPTION 'department_reports_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_today IS NULL OR p_from > p_to OR p_to - p_from > 365 THEN
    RAISE EXCEPTION 'department_reports_period_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('membership_id', s.mid, 'name', pr.display_name,
      'leads_open', s.leads_open, 'leads_new', s.leads_new) ORDER BY s.leads_open DESC, pr.display_name, s.mid), '[]'::JSONB)
  INTO v_sales
  FROM (
    SELECT l.current_owner_membership_id AS mid,
      count(*) FILTER (WHERE l.lifecycle_state = 'open')::BIGINT AS leads_open,
      count(*) FILTER (WHERE (l.created_at AT TIME ZONE 'Asia/Bishkek')::DATE BETWEEN p_from AND p_to)::BIGINT AS leads_new
    FROM platform.leads l
    WHERE l.organization_id = p_organization_id AND l.current_owner_membership_id IS NOT NULL
    GROUP BY l.current_owner_membership_id
    HAVING count(*) FILTER (WHERE l.lifecycle_state = 'open') > 0
      OR count(*) FILTER (WHERE (l.created_at AT TIME ZONE 'Asia/Bishkek')::DATE BETWEEN p_from AND p_to) > 0
  ) s
  LEFT JOIN platform.organization_memberships m ON m.organization_id = p_organization_id AND m.id = s.mid
  LEFT JOIN platform.profiles pr ON pr.id = m.profile_id;

  SELECT count(*)::BIGINT, count(l.current_owner_membership_id)::BIGINT INTO v_open_total, v_open_owned
  FROM platform.leads l WHERE l.organization_id = p_organization_id AND l.lifecycle_state = 'open';

  SELECT coalesce(jsonb_agg(jsonb_build_object('membership_id', k.mid, 'name', pr.display_name,
      'cases_open', k.cases_open,
      'stages', (SELECT coalesce(jsonb_agg(jsonb_build_object('country', g.country, 'stage', g.stage, 'count', g.cnt)
          ORDER BY g.country, g.stage), '[]'::JSONB)
        FROM (SELECT c.target_country AS country, c.pipeline_stage AS stage, count(*)::BIGINT AS cnt
          FROM platform.student_cases c
          WHERE c.organization_id = p_organization_id AND c.state = 'active' AND c.current_curator_membership_id = k.mid
          GROUP BY c.target_country, c.pipeline_stage) g),
      'tasks_overdue', (SELECT count(*)::BIGINT FROM platform.case_tasks t
        WHERE t.organization_id = p_organization_id AND t.assignee_membership_id = k.mid
          AND t.status IN ('open', 'in_progress', 'blocked')
          AND ((t.due_at IS NOT NULL AND t.due_at < statement_timestamp()) OR (t.due_on IS NOT NULL AND t.due_on < p_today))),
      'documents_waiting', (SELECT count(*)::BIGINT FROM platform.document_slots d
        JOIN platform.student_cases c ON c.organization_id = d.organization_id AND c.id = d.student_case_id
        WHERE d.organization_id = p_organization_id AND c.state = 'active' AND c.current_curator_membership_id = k.mid
          AND d.status = 'submitted' AND d.removed_at IS NULL))
      ORDER BY k.cases_open DESC, pr.display_name, k.mid), '[]'::JSONB)
  INTO v_admissions
  FROM (
    SELECT c.current_curator_membership_id AS mid, count(*)::BIGINT AS cases_open
    FROM platform.student_cases c
    WHERE c.organization_id = p_organization_id AND c.state = 'active' AND c.current_curator_membership_id IS NOT NULL
    GROUP BY c.current_curator_membership_id
  ) k
  LEFT JOIN platform.organization_memberships m ON m.organization_id = p_organization_id AND m.id = k.mid
  LEFT JOIN platform.profiles pr ON pr.id = m.profile_id;

  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'from', p_from, 'to', p_to,
    'leads_open_total', v_open_total, 'leads_open_owned', v_open_owned, 'sales', v_sales, 'admissions', v_admissions);
END
$$;
REVOKE ALL ON FUNCTION platform.department_reports_v1(UUID, DATE, DATE, DATE) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.department_reports_v1(UUID, DATE, DATE, DATE) TO authenticated;
COMMENT ON FUNCTION platform.department_reports_v1(UUID, DATE, DATE, DATE) IS
  'Migration 411: per-employee counts for the «Отделы» report tab. Sales: open leads now and new leads in the period per lead owner, plus organization totals of open leads and owned open leads. Admissions: active cases, cases per country and pipeline step, overdue tasks and documents waiting for review per curator. No student names. Read only. Real system Admin only; others 42501.';

NOTIFY pgrst, 'reload schema';

COMMIT;
