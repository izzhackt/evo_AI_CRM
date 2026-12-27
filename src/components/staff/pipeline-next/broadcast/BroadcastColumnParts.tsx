"use client";

import type { ReactNode } from "react";

import type { PipelineLead } from "@/components/staff/pipeline-next/types";
import { Checkbox } from "@/components/ui/checkbox";

import { useBroadcast } from "./broadcast-context";
import { columnPickState } from "./broadcast-model";
import { pickedLead } from "./BroadcastCardParts";

/** Выбраны не все: черта, а не галочка. */
const MIXED = "data-[state=indeterminate]:border-fg data-[state=indeterminate]:[&_svg]:hidden data-[state=indeterminate]:before:absolute data-[state=indeterminate]:before:h-0.5 data-[state=indeterminate]:before:w-2.5 data-[state=indeterminate]:before:bg-fg";

/** Галочка «вся колонка»: все, кому можно, в этапе при текущем фильтре, и те, что ещё не нарисованы («Ещё N»). */
export function BroadcastColumnPick({ title, leads, children }: Readonly<{ title: string; leads: readonly PipelineLead[]; children?: ReactNode }>) {
  const broadcast = useBroadcast();
  if (!broadcast?.picks.picking || leads.length === 0) return children ?? null;
  const { eligibility, selection, toggleColumn } = broadcast.picks;
  const state = columnPickState(leads, eligibility.ids, selection);
  const box = (
    <Checkbox checked={state === "all" ? true : state === "some" ? "indeterminate" : false} disabled={state === "empty"} className={MIXED}
      onCheckedChange={() => toggleColumn(leads.map(pickedLead))} aria-label={`Выбрать всю колонку «${title}»`} data-testid="v3-broadcast-column-pick" />
  );
  return children ? <div className="flex min-w-0 items-center justify-center gap-2">{box}{children}</div> : box;
}

/** Под названием колонки в режиме выбора: «можно N из M»; у «Неразобранного» (`leads={null}`) — почему нельзя. */
export function BroadcastColumnNote({ leads, children }: Readonly<{ leads: readonly PipelineLead[] | null; children?: ReactNode }>) {
  const broadcast = useBroadcast();
  if (!broadcast?.picks.picking || leads?.length === 0) return children ?? null;
  const { status, ids } = broadcast.picks.eligibility;
  const words = leads === null ? "сначала взять себе"
    : status === "ready" ? `можно ${leads.filter((lead) => ids.has(lead.id)).length} из ${leads.length}`
    : status === "loading" ? "проверяем…" : "не проверено";
  return <span className="block t-meta tabular-nums text-fg-3" data-testid="v3-broadcast-column-note">{words}</span>;
}

/** Открыт один этап: та же галочка «весь этап» строкой над списком. */
export function BroadcastStageRow({ title, leads }: Readonly<{ title: string; leads: readonly PipelineLead[] }>) {
  const broadcast = useBroadcast();
  if (!broadcast?.picks.picking || leads.length === 0) return null;
  return (
    <label className="flex min-h-11 items-center gap-2 px-1 t-meta text-fg-2">
      <BroadcastColumnPick title={title} leads={leads} />
      Весь этап:
      <BroadcastColumnNote leads={leads} />
    </label>
  );
}
