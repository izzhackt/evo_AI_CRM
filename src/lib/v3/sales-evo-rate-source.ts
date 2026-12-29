import "server-only";

import { staffHasPermission } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { parseSalesEvoRates, parseSalesEvoRatesUpdatedAt, type SalesEvoRates } from "@/lib/sales-evo-rate";
import { parseSalesUuid } from "@/lib/platform-sales-register-contract";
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

/**
 * Тот же курс для карточки «Оплата» (509): его читает каждый, кто видит оплату этого дела, — кураторам отчёт продаж закрыт.
 * null — права нет, миграции ещё нет или сбой: суммы остаются без подписи в сомах.
 */
export async function readCaseEvoRates(studentCaseId: string): Promise<SalesEvoRates | null> {
  const caseId = parseSalesUuid(studentCaseId);
  if (!caseId) return null;
  try {
    const { data, error } = await (await createSupabaseServerClient())
      .schema("platform").rpc("staff_case_evo_rates_v1", { p_student_case_id: caseId });
    return error ? null : parseSalesEvoRates(data);
  } catch {
    return null;
  }
}
