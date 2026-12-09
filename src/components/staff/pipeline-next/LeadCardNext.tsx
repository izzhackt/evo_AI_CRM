import Link from "next/link";
import type { MouseEvent } from "react";

import { DueWord } from "@/components/staff/blocks/DueWord";
import { BOARD_CARD_CLASS } from "@/components/staff/board/Board";
import { LeadTestBadge } from "@/components/staff/LeadTestBadge";
import type { DueWordView } from "@/components/staff/queue/due-bucket";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { leadLabel } from "@/components/staff/pipeline-next/pipeline-next-model";
import { UnbrokenPhone } from "@/components/staff/pipeline-next/UnbrokenPhone";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";

/**
 * Карточка лида на доске нового вида. Четыре данных: имя, срок словом в правом верхнем углу, следующее действие и ответственный
 * (коротким именем «Имя Ф.», без круга с инициалами — решение владельца 07.12.2026) в правом нижнем. 15.11.2026 (карточки были перегружены, списки колонок начинались на разной высоте;
 * срок — в правый верхний угол, ответственный — в правый нижний, и в узкой колонке тоже): имя — до двух строк, а не одна (в одну строку в узкой колонке резались
 * фамилии и последние цифры, по которым различаются лиды звонков — ревью 15.11), возраст этапа —
 * только в панели лида («На этапе»). Нажимается вся карточка: ссылка растянута на неё. Те же `data-testid` и `data-lead-*`, что у
 * прежней карточки: на них опираются возврат фокуса, переходы из «Сегодня» и стенды.
 */
export function LeadCardNext({ lead, terminal, selected, showOwner, href, onOpen, dueWord }: Readonly<{
  lead: PipelineLead;
  terminal: boolean;
  selected: boolean;
  showOwner: boolean;
  href: string;
  onOpen: (event: MouseEvent<HTMLAnchorElement>) => void;
  dueWord: DueWordView | null;
}>) {
  const owner = lead.workflow.currentOwnerDisplayName;
  const word = terminal ? null : dueWord;
  // Без следующего действия строки нет: одинаковое «Без действия» на каждой карточке ничего не сообщает.
  const showAction = Boolean(lead.nextAction);
  const ownerName = showOwner && owner
    ? <span className="shrink-0 whitespace-nowrap t-meta text-fg-3" title={owner} data-testid="v3-pipeline-card-owner">{shortPersonName(owner)}</span>
    : null;
  return (
    <article
      data-testid="v3-pipeline-card"
      data-lead-id={lead.id}
      aria-current={selected ? "true" : undefined}
      className={`${BOARD_CARD_CLASS} @container min-h-11 aria-[current=true]:border-control-edge aria-[current=true]:bg-surface-2`}
    >
      {/* Широкая карточка (от 12rem: телефон, фокус на этапе, широкий экран): срок в одной строке с именем, справа. Узкая (шесть
          колонок на ноутбуке): срок уголком над именем, а имя — во всю ширину под ним, иначе от него осталось бы «Айжа…». */}
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 @[12rem]:flex-nowrap">
        <Link
          href={href}
          prefetch={false}
          scroll={false}
          onClick={onOpen}
          title={leadLabel(lead)}
          data-lead-link={lead.id}
          className={`t-item line-clamp-2 min-w-0 flex-1 break-words text-fg after:absolute after:inset-0 after:rounded-ctl ${word ? "basis-full @[12rem]:basis-auto" : ""}`}
        >
          <UnbrokenPhone text={leadLabel(lead)} />
          {lead.isTest ? <LeadTestBadge className="ml-1.5 align-middle" /> : null}
        </Link>
        {word ? (
          <span className="order-first flex shrink-0 basis-full justify-end @[12rem]:order-none @[12rem]:basis-auto">
            <DueWord view={word} />
          </span>
        ) : null}
        {showAction ? null : ownerName}
      </p>
      {/* Имя ответственного шире круга, что был до 07.12.2026: в узкой карточке (шесть колонок на ноутбуке) оно уходит своей
          строкой вправо, а не съедает действие до «Позво…»; в широкой — в одной строке с действием. */}
      {showAction ? (
        <p className="t-meta flex min-w-0 flex-wrap items-baseline justify-end gap-x-2">
          <span className="min-w-0 flex-[1_1_6rem] truncate text-fg-2" title={lead.nextAction ?? undefined}>
            {lead.nextAction}
          </span>
          {ownerName}
        </p>
      ) : null}
    </article>
  );
}
