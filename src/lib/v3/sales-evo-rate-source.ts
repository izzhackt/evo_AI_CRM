import "server-only";

import { staffHasPermission } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { parseSalesEvoRates, type SalesEvoRates } from "@/lib/sales-evo-rate";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Курс EVO отчёта продаж (427). Сбой или отказ — null: долг по оплате в другой валюте тогда не считается, а не угадывается. */
export async function readSalesEvoRates(actor: ActivePlatformActor): Promise<SalesEvoRates | null> {
  if (!staffHasPermission(actor, "sales.register.read")) return null;
  try {
    const { data, error } = await (await createSupabaseServerClient())
      .schema("platform").rpc("staff_sales_fx_rates_v1", { p_organization_id: actor.organizationId });
    return error ? null : parseSalesEvoRates(data);
  } catch {
    return null;
  }
}
