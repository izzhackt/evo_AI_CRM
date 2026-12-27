"use client";

import type { ReactNode } from "react";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { leadLabel } from "@/components/staff/pipeline-next/pipeline-next-model";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

import { useBroadcast } from "./broadcast-context";
import type { PickedLead } from "./broadcast-model";
import { recipientChip } from "./broadcast-words";

export const pickedLead = (lead: PipelineLead): PickedLead => ({ id: lead.id, name: leadLabel(lead), stageKey: lead.stageKey });

/**
 * Галочка лида в режиме выбора; стоит над растянутой ссылкой карточки и строки (`relative z-10`). Вне режима — только дети:
 * разметка доски прежняя.
 */
export function BroadcastPick({ lead, className, children }: Readonly<{ lead: PipelineLead; className?: string; children?: ReactNode }>) {
  const broadcast = useBroadcast();
  if (!broadcast?.picks.picking) return children ?? null;
  const { eligibility, selection, toggle } = broadcast.picks;
  const box = (
    <span className="relative z-10 inline-flex shrink-0 self-center">
      <Checkbox checked={selection.picked.has(lead.id)} disabled={!eligibility.ids.has(lead.id)} onCheckedChange={() => toggle(pickedLead(lead))}
        aria-label={`Выбрать: ${leadLabel(lead)}`} data-testid="v3-broadcast-pick" />
    </span>
  );
  return children ? <span className={className}>{box}{children}</span> : box;
}

/** Почему не выбрать («Ждёт ответа», «Клиент не писал») и состояние сообщения этой рассылки. `inline` — в строке списка этапа. */
export function BroadcastCardMark({ leadId, inline = false }: Readonly<{ leadId: string; inline?: boolean }>) {
  const broadcast = useBroadcast();
  if (!broadcast) return null;
  const { picking, eligibility } = broadcast.picks;
  const blocked = picking && eligibility.status === "ready" && !eligibility.ids.has(leadId);
  const recipient = broadcast.run.recipients.get(leadId);
  if (!blocked && !recipient) return null;
  const Tag = inline ? "span" : "p";
  return (
    <Tag className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 t-meta", inline && "shrink-0")}>
      {blocked ? <span className="text-fg-3" data-broadcast-blocked="">{eligibility.waiting.has(leadId) ? "Ждёт ответа" : "Клиент не писал"}</span> : null}
      {recipient ? <StatusChip {...recipientChip(recipient)} size="sm" /> : null}
    </Tag>
  );
}
