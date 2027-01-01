import Link from "next/link";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { B2B_KIND_LABELS, B2B_TODO_LABELS, b2bTodo, type B2bBoardPartner } from "@/lib/v3/b2b";
import { chatDayLabel, chatTime } from "@/lib/v3/whatsapp-chat";
import { cn } from "@/lib/utils";

import { dayWord } from "./dates";

/** «14:20» сегодня, «Вчера», раньше — «05.01»: длинная дата отнимала бы место у названия. */
function when(at: string, nowIso: string): string {
  return chatDayLabel(at, nowIso) === "Сегодня" ? chatTime(at) : dayWord(at, nowIso);
}

/** Две строки: кто и когда; ниже — что с ним сделать, а если ничего, начало последнего сообщения. */
export function PartnerRow({ partner, selected, nowIso }: Readonly<{ partner: B2bBoardPartner; selected: boolean; nowIso: string }>) {
  const todo = b2bTodo(partner);
  const line = partner.lastText
    ? `${partner.lastFromUs ? "Вы: " : ""}${partner.lastText}`
    : [B2B_KIND_LABELS[partner.kind], partner.city].filter(Boolean).join(", ");
  return (
    <li>
      <Link href={`/partners?partner=${partner.id}`} prefetch={false} aria-current={selected ? "true" : undefined}
        // Открытый партнёр остаётся на экране, начатый под перепиской текст не пропадает.
        data-keeps-input={selected ? "" : undefined}
        className={cn("grid grid-cols-[minmax(0,1fr)] gap-1 rounded-ctl px-2 py-2.5 focus-visible:-outline-offset-2!",
          selected ? "bg-accent-weak" : "hover:bg-surface-2")}>
        <span className="flex items-baseline gap-2">
          <span className="t-item min-w-0 flex-1 truncate text-fg" title={partner.name}>{partner.name}</span>
          {partner.lastAt ? <span className="t-meta shrink-0 tabular-nums text-fg-2">{when(partner.lastAt, nowIso)}</span> : null}
        </span>
        {todo ? <span className="flex"><StatusChip label={B2B_TODO_LABELS[todo]} tone="warn" /></span>
          : partner.doNotContact ? <span className="flex"><StatusChip label="Не писать" tone="danger" /></span>
            : <span className="t-meta truncate text-fg-2">{line}</span>}
      </Link>
    </li>
  );
}
