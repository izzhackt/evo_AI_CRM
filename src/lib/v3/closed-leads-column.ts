import type { ClosedLeadRow } from "../platform-closure-contract.ts";

/** Строка колонки «Проваленные»: только то, что стоит на карточке. `photoUrl` и `isTest` — как у `PipelineLead`. */
export type ClosedColumnLead = Pick<ClosedLeadRow, "leadId" | "name" | "ownerName" | "closedAt" | "reason" | "note"> & Readonly<{ photoUrl?: string | null; isTest?: boolean }>;
export type ClosedLeadsColumnPage = Readonly<{ rows: readonly ClosedColumnLead[]; nextCursor: string | null }>;

/** Страница колонки из браузера; отказ или сбой — исключение: колонка говорит «не удалось», а не «лидов нет». */
export async function fetchClosedLeads(cursor: string | null, signal?: AbortSignal): Promise<ClosedLeadsColumnPage> {
  const response = await fetch(`/api/v3/pipeline/closed-leads${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error("closed leads unavailable");
  return await response.json() as ClosedLeadsColumnPage;
}

/** Следующая страница под уже показанными. Лид, закрытый заново между чтениями, второй карточкой не встаёт. */
export function appendClosedLeads(shown: readonly ClosedColumnLead[], next: readonly ClosedColumnLead[]): readonly ClosedColumnLead[] {
  const known = new Set(shown.map((lead) => lead.leadId));
  return [...shown, ...next.filter((lead) => !known.has(lead.leadId))];
}
