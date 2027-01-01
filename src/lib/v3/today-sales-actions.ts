"use server";

import { requirePlatformStaffActor } from "../platform-guards";
import { readSalesLeads, type SalesLeadsQuery, type SalesLeadsRead } from "./today-sales-source";

/** Лиды за числом дашборда «Сегодня»: читаются, когда нажали на число. Права проверяет функция базы. */
export async function loadSalesLeadsAction(query: SalesLeadsQuery): Promise<SalesLeadsRead> {
  const actor = await requirePlatformStaffActor();
  return readSalesLeads(actor, query);
}
