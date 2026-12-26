import "server-only";

import { createSupabaseServerClient } from "../supabase/server";
import { parseSalesUnsorted, type SalesUnsorted } from "./sales-unsorted";

/** Сбой или нет права — `null`: доска рисуется без колонки, а не падает. */
export async function readSalesUnsorted(): Promise<SalesUnsorted | null> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_sales_unsorted_v1", {});
  return error ? null : parseSalesUnsorted(data);
}
