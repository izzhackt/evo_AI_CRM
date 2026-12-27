import "server-only";

import { staffHasPermission } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { parseSalesEvoRates, parseSalesEvoRatesUpdatedAt, type SalesEvoRates } from "@/lib/sales-evo-rate";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Курс EVO отчёта продаж (427). Сбой или отказ — null: долг по оплате в другой валюте тогда не считается, а не угадывается. */
export async function readSalesEvoRates(actor: ActivePlatformActor): Promise<SalesEvoRates | null> {
  return (await readSalesEvoRatesDated(actor)).rates;
}

/** Тот же курс и день последней правки — «дата» строки курсов в отчёте продаж. */
export async function readSalesEvoRatesDated(actor: ActivePlatformActor): Promise<Readonly<{ rates: SalesEvoRates | null; updatedAt: string | null }>> {
  const none = { rates: null, updatedAt: null };
  if (!staffHasPermission(actor, "sales.register.read")) return none;
  try {
    const { data, error } = await (await createSupabaseServerClient())
      .schema("platform").rpc("staff_sales_fx_rates_v1", { p_organization_id: actor.organizationId });
    return error ? none : { rates: parseSalesEvoRates(data), updatedAt: parseSalesEvoRatesUpdatedAt(data) };
  } catch {
    return none;
  }
}
