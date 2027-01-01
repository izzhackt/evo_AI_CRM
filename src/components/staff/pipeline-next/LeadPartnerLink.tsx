"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useContext, type MouseEvent } from "react";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { useBroadcast } from "@/components/staff/pipeline-next/broadcast/broadcast-context";
import { boardHrefOf } from "@/components/staff/pipeline-next/pipeline-next-model";
import { B2B_TODO_LABELS, b2bHref, type B2bLeadPartners } from "@/lib/v3/b2b";
import { pipelineReturnHref, withPipelineReturn } from "@/lib/v3/pipeline-return";

/** Лиды, которые уже партнёры (владелец 01.01.2027). Пусто — партнёры смотрящему не открыты или не прочитались. */
export const LeadPartnersContext = createContext<B2bLeadPartners>({});

/**
 * «Партнёр» на карточке и в строке лида: лид и партнёр — одна карточка, поэтому переписка открывается отсюда, с возвратом на эту доску
 * к этому лиду; «Ответить», пока партнёр ждёт. Стоит над растянутой ссылкой карточки. В выборе получателей рассылки ссылки нет.
 */
export function LeadPartnerLink({ leadId, className }: Readonly<{ leadId: string; className: string }>) {
  const partner = useContext(LeadPartnersContext)[leadId];
  const search = useSearchParams();
  const pathname = usePathname() ?? "/pipeline";
  const broadcast = useBroadcast();
  if (!partner || broadcast?.picks.picking) return null;
  const here = new URLSearchParams(search?.toString());
  here.delete("partner");
  here.set("lead", leadId);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    window.history.replaceState(null, "", boardHrefOf(pathname, search?.toString() ?? "", { lead: leadId, partner: null }));
  };
  return (
    <span className={`relative z-10 inline-flex shrink-0 items-center gap-1.5 ${className}`}>
      <Link href={withPipelineReturn(b2bHref({ partner: partner.partnerId }), pipelineReturnHref(here))} prefetch={false} draggable={false}
        onClick={open} data-lead-partner={partner.partnerId}
        className="-my-0.5 inline-flex min-h-6 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg">Партнёр</Link>
      {partner.waiting ? <StatusChip label={B2B_TODO_LABELS.reply} tone="warn" size="sm" /> : null}
    </span>
  );
}
