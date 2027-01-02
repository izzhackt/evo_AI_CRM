import Link from "next/link";
import type { MouseEvent } from "react";

import { DueWord } from "@/components/staff/blocks/DueWord";
import { BOARD_CARD_CLASS } from "@/components/staff/board/Board";
import { BroadcastCardMark, BroadcastPick } from "@/components/staff/pipeline-next/broadcast/BroadcastCardParts";
import { LeadTestBadge } from "@/components/staff/LeadTestBadge";
import type { DueWordView } from "@/components/staff/queue/due-bucket";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { LeadStageMenu } from "@/components/staff/pipeline-next/drag/LeadStageMenu";
import { LeadPartnerLink } from "@/components/staff/pipeline-next/LeadPartnerLink";
import { LeadSourceIcon } from "@/components/staff/pipeline-next/LeadSourceIcon";
import { OwnerDot } from "@/components/staff/pipeline-next/OwnerDot";
import { LeadPhoto } from "@/components/staff/pipeline-next/LeadPhoto";
import { leadCreatedWord, leadLabel } from "@/components/staff/pipeline-next/pipeline-next-model";
import { UnbrokenPhone } from "@/components/staff/pipeline-next/UnbrokenPhone";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";

/** Отмеченную для рассылки карточку видно издалека: тёмное ребро и тёплая подложка. */
const PICKED_CARD = "has-[[data-slot=checkbox][data-state=checked]]:border-fg has-[[data-slot=checkbox][data-state=checked]]:bg-surface-2";

/**
 * Карточка лида, как в воронке amoCRM (просьба владельца 25.12.2026): три строки на своих местах у каждого лида. Имя и день, когда лид
 * создан, перед днём — значок источника (26.12.2026); у ответственного — точка его цвета; под именем — ответственный (коротким именем, без круга с инициалами — решение 07.12.2026; виден и под фильтром «Мои»);
 * внизу — следующее действие и его срок справа, без действия — «Без действия», то же слово, что в фильтре «Срок». Возраста этапа здесь нет
 * (был только в убранной боковой панели, 28.12.2026). Нажимается вся карточка: ссылка растянута на неё, открывается карточка лида (в режиме
 * рассылки — ставит галочку). Этап меняют перетаскиванием (`DragCard`) или «⋯» справа от ответственного. На `data-testid` и `data-lead-*` опираются возврат к лиду на доске и стенды.
 */
export function LeadCardNext({ lead, terminal, selected, today, href, onOpen, dueWord }: Readonly<{
  lead: PipelineLead;
  terminal: boolean;
  selected: boolean;
  /** День Бишкека, который прочитала страница: «Сегодня» и «Вчера» у даты создания. */
  today: string;
  href: string;
  onOpen: (event: MouseEvent<HTMLAnchorElement>) => void;
  dueWord: DueWordView | null;
}>) {
  const owner = lead.workflow.currentOwnerDisplayName;
  return (
    <article
      data-testid="v3-pipeline-card"
      data-lead-id={lead.id}
      aria-current={selected ? "true" : undefined}
      className={`${BOARD_CARD_CLASS} flex min-h-11 items-start gap-2 aria-[current=true]:border-control-edge aria-[current=true]:bg-surface-2 ${PICKED_CARD}`}
    >
      <LeadPhoto url={lead.photoUrl} className="mt-0.5" />
      <div className="grid min-w-0 flex-1 gap-0.5">
        {/* День создания стоит рядом с именем, только если имя помещается в одну строку; иначе встаёт под ним, а имя и номер
            телефона не режутся (29.12.2026: с фото им стало теснее). */}
        <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
          <BroadcastPick lead={lead} className="flex min-w-min max-w-max flex-auto items-center gap-2">
            <Link
              href={href}
              prefetch={false}
              draggable={false}
              onClick={onOpen}
              title={leadLabel(lead)}
              data-lead-link={lead.id}
              className="t-item line-clamp-2 min-w-min max-w-max flex-auto [overflow-wrap:anywhere] text-fg after:absolute after:inset-0 after:rounded-ctl group-has-[[data-broadcast-blocked]]:text-fg-3"
            >
              <UnbrokenPhone text={leadLabel(lead)} />
              {lead.isTest ? <LeadTestBadge className="ml-1.5 align-middle" /> : null}
            </Link>
          </BroadcastPick>
          <span className="ms-auto flex shrink-0 items-center gap-1.5">
            <LeadSourceIcon source={lead.source} />
            <time dateTime={lead.createdAt} className="whitespace-nowrap t-meta text-fg-3">{leadCreatedWord(lead.createdAt, today)}</time>
          </span>
        </p>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p className="min-w-0 truncate t-label text-fg-2">
            <span className="sr-only">Ответственный: </span>
            {owner ? <><OwnerDot membershipId={lead.workflow.currentOwnerMembershipId} /><span className="text-fg" title={owner} data-testid="v3-pipeline-card-owner">{shortPersonName(owner)}</span></> : "Не назначен"}
          </p>
          <LeadStageMenu lead={lead} />
        </div>
        {/* Своей строкой: рядом с ответственным в колонке доски им вдвоём не хватает ширины. */}
        <LeadPartnerLink leadId={lead.id} className="justify-self-start" />
        {terminal ? null : (
          <p className="flex min-w-0 items-baseline justify-end gap-2 t-meta">
            {lead.nextAction ? <span className="min-w-0 flex-1 truncate text-fg-2" title={lead.nextAction}>{lead.nextAction}</span> : null}
            {dueWord ? <DueWord view={dueWord} className="shrink-0" /> : null}
            {lead.nextAction ? null : (
              <span className="flex shrink-0 items-center gap-1.5 text-fg-3">
                Без действия
                <span aria-hidden="true" className="size-1.5 rounded-full bg-warn" />
              </span>
            )}
          </p>
        )}
        <BroadcastCardMark leadId={lead.id} />
      </div>
    </article>
  );
}
