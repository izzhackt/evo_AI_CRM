import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  moveBlocked, moveRefusal, placeLeads, recentWith, takeRefusal, type LeadMove, type LeadMoves, type RecentDrops,
} from "@/components/staff/pipeline-next/drag/lead-moves";
import { leadLabel } from "@/components/staff/pipeline-next/pipeline-next-model";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";
import { buildWorkflowForm } from "@/components/staff/profile/card/workflow-form";
import { updatePlatformSalesWorkflowAction, type PlatformSalesWorkflowActionState } from "@/lib/platform-sales-actions";
import type { PlatformSalesStage } from "@/lib/platform-sales-contract";
import { countedLeads, SALES_STAGE_TITLE } from "@/lib/sales-pipeline-steps";
import { takeUnsortedLeadToStageAction } from "@/lib/sales-unsorted-actions";
import type { SalesUnsorted, UnsortedLead } from "@/lib/v3/sales-unsorted";

const IDLE: PlatformSalesWorkflowActionState = { status: "idle", requestId: "", version: null, changedAt: null };
export type TakenLead = Readonly<{ leadId: string; name: string; to: PlatformSalesStage }>;

const mapWith = <Value,>(map: ReadonlyMap<string, Value>, key: string, value: Value | null): ReadonlyMap<string, Value> => {
  const next = new Map(map);
  if (value === null) next.delete(key);
  else next.set(key, value);
  return next;
};

/**
 * Перемещения на доске продаж: то же действие и та же проверка версии, что у выбора этапа в карточке лида
 * (`updatePlatformSalesWorkflowAction`), а лид из «Неразобранного» сначала берут себе. Доску перечитывает само действие
 * (`revalidatePath`); после отказа её просит перечитать этот код.
 */
export function useLeadMoves(leads: readonly PipelineLead[], unsorted: SalesUnsorted | null) {
  const router = useRouter();
  const [moves, setMoves] = useState<LeadMoves>(new Map<string, LeadMove>());
  const [takes, setTakes] = useState<ReadonlyMap<string, TakenLead>>(new Map<string, TakenLead>());
  const [recent, setRecent] = useState<RecentDrops>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // Взятый лид ушёл из «Неразобранного» — дальше его показывает сама доска. Забываем о нём: он может туда вернуться.
  const [seen, setSeen] = useState(unsorted);
  if (seen !== unsorted) {
    setSeen(unsorted);
    setTakes((current) => new Map([...current].filter(([leadId]) => unsorted?.rows.some((row) => row.leadId === leadId))));
  }

  async function moveLead(lead: PipelineLead, to: PlatformSalesStage) {
    if (lead.stageKey === to || lead.stageKey === "handed_off" || moves.get(lead.id)?.version === null) return;
    const name = leadLabel(lead);
    const blocked = moveBlocked(lead, name);
    setError(blocked);
    setDone(null);
    if (blocked) return;
    setMoves((current) => mapWith(current, lead.id, { to, version: null }));
    setRecent((current) => recentWith(current, lead.id, to));
    const form = buildWorkflowForm(lead.workflow, { stage: to }, crypto.randomUUID(), null);
    const result = await updatePlatformSalesWorkflowAction(IDLE, form).catch(() => null);
    if (result?.status === "saved" && result.version) {
      const { version } = result;
      setMoves((current) => mapWith(current, lead.id, { to, version }));
      setDone(`Лид «${name}» перемещён в «${SALES_STAGE_TITLE[to]}».`);
      return;
    }
    setMoves((current) => mapWith(current, lead.id, null));
    setError(moveRefusal(name, result?.status ?? null));
    // Без связи перечитывать нечем: браузер ушёл бы со страницы на ошибку сети.
    if (result) router.refresh();
  }

  async function takeLead(lead: UnsortedLead, to: PlatformSalesStage) {
    if (takes.has(lead.leadId)) return;
    setError(null);
    setDone(null);
    setTakes((current) => mapWith(current, lead.leadId, { leadId: lead.leadId, name: lead.name, to }));
    setRecent((current) => recentWith(current, lead.leadId, to));
    const result = await takeUnsortedLeadToStageAction({
      leadId: lead.leadId, stage: to, takeRequestId: crypto.randomUUID(), moveRequestId: crypto.randomUUID(),
    }).catch(() => null);
    const refused = takeRefusal(lead.name, result?.status ?? null);
    if (refused === null) {
      setDone(`${lead.name} — теперь ваш лид, этап «${SALES_STAGE_TITLE[to]}».`);
      return;
    }
    setTakes((current) => mapWith(current, lead.leadId, null));
    setError(refused);
  }

  const taking = (unsorted?.rows ?? []).flatMap((row) => takes.get(row.leadId) ?? []);
  const hidden = new Set(taking.map((take) => take.leadId));
  return {
    leads: placeLeads(leads, moves, recent),
    unsorted: unsorted && hidden.size > 0
      ? { total: unsorted.total - countedLeads(unsorted.rows.filter((row) => hidden.has(row.leadId))), rows: unsorted.rows.filter((row) => !hidden.has(row.leadId)) }
      : unsorted,
    taking, error, done, moveLead, takeLead,
    /** Ответа по этому лиду ещё нет: второй раз его не берут. */
    busy: (leadId: string) => moves.get(leadId)?.version === null,
  };
}
