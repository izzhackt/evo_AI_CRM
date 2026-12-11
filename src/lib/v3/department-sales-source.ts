import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { salesManagerTotals } from "@/lib/sales-report-totals";

import type { RegisterManager } from "./department-reports-view";
import { readSummaryRows } from "./sales-register-page";
import { readSalesManagerLabels, readSalesRegisterWorkspace } from "./sales-register-source";

const NO_MANAGER = "Менеджер не указан";

/**
 * Продажи месяца по менеджерам «Отчёта продаж» для вкладки «Отделы»: те же записи и то же правило счёта, что у блока «Продажи по
 * менеджерам» (`salesManagerTotals`: по дате продажи, архивные и «Убрано из продаж» не входят), только число, без денег. Подпись, сопоставленная
 * с сотрудником («Менеджеры в отчёте»), несёт его id: по нему страница берёт лиды и звонки. Не прочиталось — `null`, а не пустой список.
 */
export async function readDepartmentSales(actor: ActivePlatformActor, period: Readonly<{ from: string }>): Promise<readonly RegisterManager[] | null> {
  const year = Number(period.from.slice(0, 4));
  const month = Number(period.from.slice(5, 7));
  try {
    const selection = { year, month };
    const workspace = await readSalesRegisterWorkspace(actor, selection);
    const summary = await readSummaryRows(actor, workspace, 0, selection);
    if (!summary.rows) return null;
    const labels = await readSalesManagerLabels(actor);
    const mapping = new Map(labels.status === "ready" ? labels.data.labels.map((label) => [label.key, label.mapping] as const) : []);
    const options = new Map(workspace.managerOptions.map((option) => [option.key, option.name] as const));
    // Имя строки сводки — ключ подписи: строки склеиваются ровно по ключу, а слово менеджера берётся из «Менеджеров в отчёте».
    const managers = salesManagerTotals(summary.rows, {}, (row) => row.managerKey || NO_MANAGER)
      .map((group) => ({ name: group.name, count: group.totals.sales }));
    return managers.map((line) => {
      const mapped = mapping.get(line.name) ?? null;
      return {
        key: line.name,
        name: mapped?.displayName ?? options.get(line.name) ?? line.name,
        count: line.count,
        membershipId: mapped?.membershipId ?? null,
      };
    });
  } catch {
    return null;
  }
}
