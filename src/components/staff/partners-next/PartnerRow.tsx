import Link from "next/link";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { B2B_HOME_COUNTRY, B2B_KIND_LABELS, B2B_TODO_LABELS, b2bHref, b2bTodo, type B2bBoardPartner, type B2bKind, type B2bView } from "@/lib/v3/b2b";
import { chatDayLabel, chatTime } from "@/lib/v3/whatsapp-chat";
import { cn } from "@/lib/utils";

import { dayWord } from "./dates";

/** «14:20» сегодня, «Вчера», раньше — «05.01»: длинная дата отнимала бы место у названия. */
function when(at: string, nowIso: string): string {
  return chatDayLabel(at, nowIso) === "Сегодня" ? chatTime(at) : dayWord(at, nowIso);
}

/** Две строки: кто и когда; ниже — что с ним сделать и откуда он, если не отсюда, а без дела — начало последнего сообщения. */
export function PartnerRow({ partner, selected, kind, view, nowIso }: Readonly<{
  partner: B2bBoardPartner; selected: boolean; kind: B2bKind | null; view?: B2bView; nowIso: string;
}>) {
  const todo = b2bTodo(partner);
  const abroad = partner.country && partner.country !== B2B_HOME_COUNTRY ? partner.country : null;
  const line = partner.lastText
    ? `${partner.lastFromUs ? "Вы: " : ""}${partner.lastText}`
    : [B2B_KIND_LABELS[partner.kind], partner.city].filter(Boolean).join(", ");
  return (
    <li>
      <Link href={b2bHref({ ...(selected ? view : null), partner: partner.id, kind })} prefetch={false} aria-current={selected ? "true" : undefined}
        // Открытый партнёр остаётся на экране: вкладка, раскрытая история и начатый под перепиской текст не пропадают.
        data-keeps-input={selected ? "" : undefined}
        className={cn("grid grid-cols-[minmax(0,1fr)] gap-1 rounded-ctl px-2 py-2.5 focus-visible:-outline-offset-2!",
          selected ? "bg-accent-weak" : "hover:bg-surface-2")}>
        <span className="flex items-baseline gap-2">
          <span className="t-item min-w-0 flex-1 truncate text-fg" title={partner.name}>{partner.name}</span>
          {partner.lastAt ? <span className="t-meta shrink-0 tabular-nums text-fg-2">{when(partner.lastAt, nowIso)}</span> : null}
        </span>
        {/* Страна — во второй строке: в первой она отнимала место у названия. */}
        <span className="flex min-w-0 items-center gap-2">
          {todo ? <StatusChip label={B2B_TODO_LABELS[todo]} tone="warn" />
            : partner.doNotContact ? <StatusChip label="Не писать" tone="danger" /> : null}
          {abroad ? <span className="t-meta max-w-32 shrink-0 truncate text-fg" title={abroad}>{abroad}</span> : null}
          {todo || partner.doNotContact ? null : <span className="t-meta truncate text-fg-2">{line}</span>}
        </span>
      </Link>
    </li>
  );
}
