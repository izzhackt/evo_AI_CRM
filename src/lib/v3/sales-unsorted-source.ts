import "server-only";

import { createSupabaseServerClient } from "../supabase/server";
import { parseSalesUnsorted, type SalesUnsorted } from "./sales-unsorted";

/** Сбой или нет права — `null`: доска рисуется без колонки, а не падает. */
export async function readSalesUnsorted(): Promise<SalesUnsorted | null> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_sales_unsorted_v1", {});
  return error ? null : parseSalesUnsorted(data);
}

/**
 * Лиды колонки, найденные по номеру (база знает «0…» и «+996…» одним номером; телефоны не отдаются). Не номер, сбой или
 * нет права — пусто: колонка ищет только по тексту, как прежде.
 */
export async function readSalesUnsortedPhoneMatches(query: string | null): Promise<ReadonlySet<string>> {
  if (!query?.trim()) return new Set();
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_sales_unsorted_phone_v1", { p_query: query.trim() });
  return new Set(error || !Array.isArray(data) ? [] : data.filter((id): id is string => typeof id === "string"));
}
