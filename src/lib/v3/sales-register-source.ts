import "server-only";
import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor, PlatformActor } from "../platform-auth";
import { createSupabaseServerClient } from "../supabase/server";
import { parseSalesDate, parseSalesInteger, parseSalesUuid, parseSalesRegisterIntakeOptions, parseSalesRegisterWorkspace, type SalesRegisterWorkspace, type SalesRegisterIntakeOptions } from "../platform-sales-register-contract";
import { parseSalesRegisterSearchQuery } from "../sales-register-search";
import { parseSalesManagerLabels, type SalesManagerLabelsRead } from "../sales-manager-labels";
import { parseSalesRegisterDirection, parseSalesRegisterDirections } from "../sales-register-directions";
import { parseSalesRegisterManagement, type SalesRegisterManagementRead } from "../sales-register-management";
import type { SalesSaleSlice } from "../sales-register-navigation";
import { parseSalesRecordLeadLink, parseSalesRecordLeadOptions, type SalesRecordLeadLink, type SalesRecordLeadOption } from "../sales-record-lead-contract";

/** Authority and the selected department target come from the same snapshot. */
export async function readSalesRegisterManagement(actor: ActivePlatformActor, reportMonth: string | null): Promise<SalesRegisterManagementRead> {
  if (isStaffPreview(actor) || !staffHasPermission(actor, "sales.register.read")) return { status: "denied" };
  if (reportMonth !== null && (parseSalesDate(reportMonth) !== reportMonth || !reportMonth.endsWith("-01"))) return { status: "unavailable" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("read_sales_register_management_v1", {
      p_organization_id: actor.organizationId, p_report_month: reportMonth,
    });
    if (error) return { status: error.code === "42501" ? "denied" : "unavailable" };
    return { status: "ready", data: parseSalesRegisterManagement(data, actor.organizationId, reportMonth) };
  } catch { return { status: "unavailable" }; }
}

export async function readSalesRegisterDirections(actor: PlatformActor): Promise<readonly string[]> {
  const unavailable = () => new Error("Sales directions are unavailable.");
  if (!staffHasPermission(actor, "sales.register.read")) throw unavailable();
  const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("read_sales_register_directions_v1", {
    p_organization_id: actor.organizationId,
  });
  if (error) throw unavailable();
  return parseSalesRegisterDirections(data, actor.organizationId);
}

/** Database authority deliberately has no implicit system-Admin grant. */
export async function readSalesRegisterWriteAccess(actor: ActivePlatformActor): Promise<"allowed" | "denied" | "unavailable"> {
  if (isStaffPreview(actor) || !staffHasPermission(actor, "sales.register.manage")) return "denied";
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("sales_register_write_access", {
      p_organization_id: actor.organizationId,
    });
    if (error || typeof data !== "boolean") return "unavailable";
    return data ? "allowed" : "denied";
  } catch { return "unavailable"; }
}

export async function readSalesRegisterIntakeOptions(actor: ActivePlatformActor, query = ""): Promise<SalesRegisterIntakeOptions> {
  if (!staffHasPermission(actor, "sales.register.manage") || !staffHasPermission(actor, "lead.sales.workflow.manage")
    || query.length > 200 || /[\u0000-\u001f\u007f]/.test(query)) throw new Error("Sales intake unavailable.");
  if (await readSalesRegisterWriteAccess(actor) !== "allowed") throw new Error("Sales intake unavailable.");
  const client = await createSupabaseServerClient();
  const args = { p_organization_id: actor.organizationId, p_query: query.trim() };
  // v2 (335) добавляет направления кураторов и страну анкеты лида; база без 335 — прежнее чтение 174, порядок выката любой.
  let { data, error } = await client.schema("platform").rpc("sales_register_intake_options_v2", args);
  if (error && (error.code === "PGRST202" || error.code === "42883")) {
    ({ data, error } = await client.schema("platform").rpc("sales_register_intake_options", args));
  }
  if (error) throw new Error("Sales intake unavailable.");
  return parseSalesRegisterIntakeOptions(data, actor.organizationId);
}

export async function readSalesRegisterWorkspace(actor: PlatformActor, selection: Readonly<{
  year: number; month?: number | null; offset?: number; recordId?: string; archived?: boolean;
  /** Ключ менеджера (253): любое написание сводится сервером к ключу — регистр, пробелы, точки в конце. */
  manager?: string | null; direction?: string | null; needsReview?: boolean | null; query?: string | null;
  /** Э2: записи, названные рядом с «Продажами» (срез, миграция 247). */
  saleSlice?: SalesSaleSlice | null;
}>): Promise<SalesRegisterWorkspace> {
  const unavailable = () => new Error("Sales register is unavailable.");
  if (!staffHasPermission(actor, "sales.register.read")) throw unavailable();
  const year = parseSalesInteger(selection.year, 2100);
  const month = selection.month == null ? null : parseSalesInteger(selection.month, 12);
  const offset = parseSalesInteger(selection.offset ?? 0, 1000000);
  const recordId = selection.recordId === undefined ? null : parseSalesUuid(selection.recordId);
  const manager = selection.manager || null, direction = parseSalesRegisterDirection(selection.direction);
  const query = parseSalesRegisterSearchQuery(selection.query);
  const slice = selection.saleSlice ?? null;
  if (query === null || !year || year < 1900 || offset === null || month === 0 || (selection.month != null && month === null)
    || (selection.recordId !== undefined && !recordId) || (manager !== null && (manager.length > 300 || /[\u0000-\u001f\u007f]/.test(manager)))
    || direction === null || (slice !== null && selection.archived)) throw unavailable();
  const client = await createSupabaseServerClient();
  // Одно чтение v5 (307): строка v3 с отметкой отказа поверх v4 (253: строка v2, ключ менеджера и его варианты);
  // v1–v4 остаются на сервере для отката.
  const { data, error } = await client.schema("platform").rpc("read_sales_register_v5", {
    p_organization_id: actor.organizationId, p_year: year, p_month: month, p_offset: offset,
    p_record_id: recordId, p_archived: selection.archived ?? false,
    p_manager_key: manager, p_direction: direction || null, p_needs_review: selection.needsReview ?? null,
    p_query: query || null, p_sale_slice: slice,
  });
  if (error) throw unavailable();
  const result = parseSalesRegisterWorkspace(data, actor.organizationId);
  // Период по «Дате продажи»: месяц или год выбора.
  const periodFrom = `${year}-${String(month ?? 1).padStart(2, "0")}-01`;
  const periodTo = `${year}-${String(month ?? 12).padStart(2, "0")}-31`;
  const inPeriod = (day: string | null) => day !== null && day >= periodFrom && day <= periodTo;
  const filedInPeriod = (reportMonth: string) => reportMonth.startsWith(`${year}-`) && (month === null || Number(reportMonth.slice(5, 7)) === month);
  if (result.query !== (query || null) || (manager === null) !== (result.managerKey === null)
    || result.year !== year || result.month !== month || result.offset !== offset || (result.selected?.id ?? null) !== recordId
    || result.rows.some(row => row.archived !== (selection.archived ?? false)
      // 427: рабочие записи периода — по дате продажи; архив — по ней же, без даты — по месяцу отчёта; срезы «без даты» и «дата в другом
      // месяце» — по месяцу отчёта, «из другого месяца отчёта» — продажи периода, записанные вне его месяцев.
      || (slice === "filed_elsewhere" ? filedInPeriod(row.reportMonth) || !inPeriod(row.signingDate)
        : slice !== null ? !filedInPeriod(row.reportMonth)
          : selection.archived ? !(row.signingDate === null ? filedInPeriod(row.reportMonth) : inPeriod(row.signingDate))
            : !inPeriod(row.signingDate))
      // Срезы объясняют число «Продажи», а в нём нет отказных записей (307).
      || (slice !== null && row.withdrawal !== null)
      || (slice === "undated" && row.signingDate !== null)
      || (slice === "other_sale_date" && (row.signingDate === null || inPeriod(row.signingDate)))
      || (result.managerKey !== null && row.managerKey !== result.managerKey) || (direction !== "" && row.direction !== direction)
      || (selection.needsReview != null && row.needsReview !== selection.needsReview))) throw unavailable();
  return result;
}

export type SalesRecordLeadLinkRead =
  | Readonly<{ status: "ready"; link: SalesRecordLeadLink }>
  | Readonly<{ status: "denied" }>
  | Readonly<{ status: "unavailable" }>;

/**
 * «Связать с лидом» (254): связь записи для панели — только импортированная
 * запись, которую этот актёр читает. Имя лида приходит, только если у актёра
 * есть `lead.read` на него; иначе — «связано, но не видно», без прочерка наугад.
 */
export async function readSalesRecordLeadLink(actor: ActivePlatformActor, recordId: string): Promise<SalesRecordLeadLinkRead> {
  if (isStaffPreview(actor) || !staffHasPermission(actor, "sales.register.read")) return { status: "denied" };
  const id = parseSalesUuid(recordId);
  if (!id) return { status: "unavailable" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("sales_record_lead_link_v1", {
      p_organization_id: actor.organizationId, p_record_id: id,
    });
    if (error) return { status: error.code === "42501" ? "denied" : "unavailable" };
    return { status: "ready", link: parseSalesRecordLeadLink(data, actor.organizationId, id) };
  } catch { return { status: "unavailable" }; }
}

/**
 * «Связать с лидом» (254): поиск лидов для связи — только `lead.read`,
 * никакого права отчёта не требуется. Запрос короче 2 символов не отправляется.
 */
export async function searchSalesRecordLeadOptions(actor: ActivePlatformActor, query: string): Promise<readonly SalesRecordLeadOption[]> {
  const trimmed = query.trim();
  if (isStaffPreview(actor) || !staffHasPermission(actor, "lead.read") || trimmed.length < 2 || trimmed.length > 200
    || /[\u0000-\u001f\u007f]/u.test(trimmed)) throw new Error("Sales record lead options are unavailable.");
  const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("sales_record_lead_options_v1", {
    p_organization_id: actor.organizationId, p_query: trimmed,
  });
  if (error) throw new Error("Sales record lead options are unavailable.");
  return parseSalesRecordLeadOptions(data, actor.organizationId);
}

/**
 * «Менеджеры в отчёте» (253): ключи написаний с исходными написаниями и
 * числом записей, сопоставление владельца и сотрудники для выбора. Право —
 * `sales.register.import` на организацию (как «Перенос данных»).
 */
export async function readSalesManagerLabels(actor: ActivePlatformActor): Promise<SalesManagerLabelsRead> {
  if (isStaffPreview(actor) || !staffHasPermission(actor, "sales.register.import")) return { status: "denied" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("read_sales_manager_labels_v1", {
      p_organization_id: actor.organizationId,
    });
    if (error) return { status: error.code === "42501" ? "denied" : "unavailable" };
    return { status: "ready", data: parseSalesManagerLabels(data, actor.organizationId) };
  } catch { return { status: "unavailable" }; }
}
