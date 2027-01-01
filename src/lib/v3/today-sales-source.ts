import "server-only";

import { queueHref } from "../../components/staff/queue/queue-url.ts";
import { isStaffPreview, staffWorksSales } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { isSalesUnsorted, SALES_UNSORTED_TITLE } from "../sales-pipeline-steps.ts";
import { dayInOrganizationTimezone } from "../platform-task-deadline.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { isUuid } from "../uuid.ts";
import { salesStageTitle } from "./stages.ts";
import {
  SALES_LEADS_PAGE, SALES_PERIODS, SALES_SOURCES, SALES_STEPS, parseSalesConversion,
  type SalesConversion, type SalesLead, type SalesPeriod, type SalesSourceFilter, type SalesStep,
} from "./today-sales.ts";
import { closureWords, leadDisplayName } from "./wording.ts";

/** Клиент базы под сессией сотрудника; тесты подставляют свой. */
type Open = () => Promise<Awaited<ReturnType<typeof createSupabaseServerClient>>>;

export type TodaySalesRead =
  | Readonly<{ status: "hidden" }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "available"; data: SalesConversion; actorMembershipId: string }>;

/** Карточка возможна только у того, кто ведёт продажи, и не в просмотре роли; остальные за цифрами в базу не ходят. */
export const canSeeTodaySales = (actor: ActivePlatformActor) => !isStaffPreview(actor) && staffWorksSales(actor);

/**
 * Цифры дашборда продаж (миграция этой задачи). Отдел или только свои лиды — решает функция базы. Сбой не мешает «Сегодня»: карточка
 * говорит, что не прочиталось. Не отклоняется: страница отдаёт этот промис карточке, не дожидаясь его.
 */
export async function readTodaySales(actor: ActivePlatformActor, open: Open = createSupabaseServerClient): Promise<TodaySalesRead> {
  if (!canSeeTodaySales(actor)) return { status: "hidden" };
  try {
    const { data, error } = await (await open()).schema("platform").rpc("staff_sales_conversion_v1", { p_organization_id: actor.organizationId });
    if (error) return error.code === "42501" ? { status: "hidden" } : { status: "unavailable" };
    const parsed = parseSalesConversion(data);
    return parsed ? { status: "available", data: parsed, actorMembershipId: actor.membershipId } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

export type SalesLeadsQuery = Readonly<{
  period: SalesPeriod; source: SalesSourceFilter; step: SalesStep;
  owner: string | null; unowned: boolean; offset: number;
}>;
export type SalesLeadsRead = Readonly<{ status: "ok"; total: number; rows: readonly SalesLead[] }> | Readonly<{ status: "error" }>;

const validQuery = ({ period, source, step, owner, unowned, offset }: SalesLeadsQuery) =>
  SALES_PERIODS.includes(period) && (source === "total" || SALES_SOURCES.includes(source)) && SALES_STEPS.includes(step)
  && (owner === null || isUuid(owner)) && typeof unowned === "boolean" && Number.isSafeInteger(offset) && offset >= 0 && offset <= 10_000;

/** Лиды за числом дашборда: тот же отбор делает база, здесь только слова — имя, этап, ссылка на карточку. */
export async function readSalesLeads(actor: ActivePlatformActor, query: SalesLeadsQuery, open: Open = createSupabaseServerClient): Promise<SalesLeadsRead> {
  if (!canSeeTodaySales(actor) || !validQuery(query)) return { status: "error" };
  try {
    const { data, error } = await (await open()).schema("platform").rpc("staff_sales_conversion_leads_v1", {
      p_organization_id: actor.organizationId, p_period: query.period, p_source: query.source, p_step: query.step,
      p_owner_membership_id: query.owner, p_unowned: query.unowned, p_limit: SALES_LEADS_PAGE, p_offset: query.offset,
    });
    const answer = data as { total?: unknown; rows?: unknown } | null;
    if (error || !answer || typeof answer.total !== "number" || !Array.isArray(answer.rows)) return { status: "error" };
    const rows = (answer.rows as readonly Record<string, unknown>[]).map((row): SalesLead => {
      const id = String(row.lead_id);
      const stage = typeof row.stage === "string" ? row.stage : null;
      const owner = typeof row.owner === "string" && row.owner ? row.owner : null;
      return {
        id,
        name: leadDisplayName(typeof row.source === "string" ? row.source : null, String(row.name ?? ""), typeof row.phone === "string" ? row.phone : null),
        href: queueHref("/profile", { id }),
        createdDay: dayInOrganizationTimezone(new Date(String(row.created_at))),
        // Лида без ответственного никому не распределили: это «Неразобранное», а не «Лид распределён» (владелец 28.12).
        stage: stage === "closed" ? closureWords.lead.closed : isSalesUnsorted(stage, owner) ? SALES_UNSORTED_TITLE : salesStageTitle(stage),
        owner,
      };
    });
    return { status: "ok", total: answer.total, rows };
  } catch {
    return { status: "error" };
  }
}
