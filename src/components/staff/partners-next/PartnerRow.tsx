import Link from "next/link";

import { StatusChip, type StatusChipTone } from "@/components/staff/blocks/StatusChip";
import { B2B_KIND_LABELS, B2B_TODO_LABELS, b2bTodo, type B2bBoardPartner, type B2bTodo } from "@/lib/v3/b2b";
import { chatDayLabel, chatTime } from "@/lib/v3/whatsapp-chat";
import { cn } from "@/lib/utils";

import { KindTile } from "./PartnerIcons";

const TODO_TONES: Readonly<Record<B2bTodo, StatusChipTone>> = { send: "warn", approve: "warn", reply: "info", remind: "neutral" };

/** «14:20» сегодня, раньше — «Вчера» или «5 октября». */
function when(at: string, nowIso: string): string {
  const day = chatDayLabel(at, nowIso);
  return day === "Сегодня" ? chatTime(at) : day;
}

/** Строка как в почте: имя и время, начало последнего сообщения, а у тех, кто ждёт человека, — что с ними сделать. */
export function PartnerRow({ partner, selected, nowIso }: Readonly<{ partner: B2bBoardPartner; selected: boolean; nowIso: string }>) {
  const todo = b2bTodo(partner);
  const line = partner.lastText
    ? `${partner.lastFromUs ? "Вы: " : ""}${partner.lastText}`
    : [B2B_KIND_LABELS[partner.kind], partner.city].filter(Boolean).join(" · ");
  return (
    <li className="border-b border-border">
      <Link href={`/partners?partner=${partner.id}`} aria-current={selected ? "true" : undefined}
        className={cn("flex gap-3 px-4 py-3 focus-visible:-outline-offset-2!", selected ? "bg-accent-weak" : "hover:bg-surface-2")}>
        <KindTile kind={partner.kind} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="t-item min-w-0 flex-1 truncate text-fg" title={partner.name}>{partner.name}</span>
            {partner.lastAt ? <span className="t-meta shrink-0 tabular-nums text-fg-2">{when(partner.lastAt, nowIso)}</span> : null}
          </span>
          <span className="t-meta block truncate text-fg-2">{line}</span>
          {todo || partner.doNotContact ? (
            <span className="mt-1.5 flex">
              {todo ? <StatusChip label={B2B_TODO_LABELS[todo]} tone={TODO_TONES[todo]} /> : <StatusChip label="Не писать" tone="danger" />}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}
