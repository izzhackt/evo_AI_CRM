"use client";

import Link from "next/link";
import { useRef, useState, type MouseEvent } from "react";

import { DueWord } from "@/components/staff/blocks/DueWord";
import { LeadTestBadge } from "@/components/staff/LeadTestBadge";
import { BroadcastCardMark, BroadcastPick } from "@/components/staff/pipeline-next/broadcast/BroadcastCardParts";
import { leadDueWord, leadLabel } from "@/components/staff/pipeline-next/pipeline-next-model";
import { LeadPartnerLink } from "@/components/staff/pipeline-next/LeadPartnerLink";
import { LeadPhoto } from "@/components/staff/pipeline-next/LeadPhoto";
import { LeadSourceIcon } from "@/components/staff/pipeline-next/LeadSourceIcon";
import { OwnerDot } from "@/components/staff/pipeline-next/OwnerDot";
import { UnbrokenPhone } from "@/components/staff/pipeline-next/UnbrokenPhone";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";

/** Сколько строк этапа видно сразу и сколько добавляет «Показать ещё». */
export const STAGE_LIST_STEP = 50;
/** От 43.75rem рамки списка — столбцы; уже (телефон) — те же данные стопкой, ничего не скрыто. Столбца ответственного нет, когда `showOwner` выключен. */
export const GRID = "@[43.75rem]:grid @[43.75rem]:items-center @[43.75rem]:gap-4";
export const COLUMNS = {
  withOwner: "@[43.75rem]:grid-cols-[minmax(0,1.4fr)_minmax(0,1.6fr)_minmax(0,1fr)]",
  withoutOwner: "@[43.75rem]:grid-cols-[minmax(0,1.4fr)_minmax(0,1.6fr)]",
} as const;

/**
 * Этап одним списком (26.11.2026: вкладка этапа рисовала сетку из сотен одинаковых карточек «Номер … / Без действия»). Строка показывает
 * только лида, следующее действие со сроком словом и ответственного (полным именем, «Не назначен», пока
 * его нет; при фильтре «Мои» `showOwner` выключен — ответственного здесь нет). Источника отдельным столбцом и «на этапе N дн» в строке нет
 * (решение владельца 15.11.2026, подтверждено 27.11.2026; боковой панели с возрастом этапа с 28.12.2026 нет). На компьютере — столбцы, на телефоне
 * те же данные тремя короткими строками: имя, действие со сроком, ответственный. Нажимается вся строка (ссылка растянута), открывается карточка
 * лида (в режиме рассылки — ставит галочку). Первые 50, «Показать ещё 50» — фокус на первую новую.
 */
export function PipelineStageList({ leads, selectedId, showOwner, today, hrefFor, openLead }: Readonly<{
  leads: readonly PipelineLead[];
  selectedId: string | null;
  showOwner: boolean;
  today: string;
  hrefFor: (lead: PipelineLead) => string;
  openLead: (lead: PipelineLead) => (event: MouseEvent<HTMLAnchorElement>) => void;
}>) {
  const listRef = useRef<HTMLUListElement>(null);
  const selectedAt = selectedId === null ? -1 : leads.findIndex((lead) => lead.id === selectedId);
  const [shown, setShown] = useState(STAGE_LIST_STEP);
  const limit = Math.max(shown, selectedAt + 1);
  const visible = leads.slice(0, limit);
  const hidden = leads.length - visible.length;
  const grid = `${GRID} ${showOwner ? COLUMNS.withOwner : COLUMNS.withoutOwner}`;
  const more = () => {
    setShown(limit + STAGE_LIST_STEP);
    requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLElement>("a[data-lead-link]")[limit]?.focus());
  };
  return (
    <div className="@container min-w-0" data-testid="v3-pipeline-stage-list">
      <div aria-hidden="true" className={`hidden px-3 pb-2 t-meta text-fg-3 ${grid}`}>
        <span>Лид</span><span>Следующее действие</span>{showOwner ? <span>Ответственный</span> : null}
      </div>
      <ul ref={listRef} className="divide-y divide-border rounded-ctl border border-border bg-surface">
        {visible.map((lead) => {
          const word = leadDueWord(lead, today);
          const owner = lead.workflow.currentOwnerDisplayName;
          return (
            <li key={lead.id} data-testid="v3-pipeline-row" data-lead-id={lead.id} aria-current={lead.id === selectedId ? "true" : undefined}
              className={`relative grid min-h-12 gap-0.5 px-3 py-2 hover:bg-surface-2 aria-[current=true]:bg-surface-2 has-[[data-slot=checkbox][data-state=checked]]:bg-surface-2 ${grid}`}>
              {/* Одна ячейка сетки: фото и имя вместе, иначе фото сдвинуло бы столбцы (вне режима выбора галочки нет). */}
              <span className="flex min-w-0 items-center gap-2">
                <LeadPhoto url={lead.photoUrl} />
                <BroadcastPick lead={lead} className="flex min-w-0 items-center gap-2">
                  <Link href={hrefFor(lead)} prefetch={false} onClick={openLead(lead)} data-lead-link={lead.id}
                    className="t-item line-clamp-2 min-w-0 break-words text-fg after:absolute after:inset-0" title={leadLabel(lead)}>
                    <UnbrokenPhone text={leadLabel(lead)} />
                    {lead.isTest ? <LeadTestBadge className="ml-1.5 align-middle" /> : null}
                    <span className="ml-1.5 inline-flex align-middle"><LeadSourceIcon source={lead.source} /></span>
                  </Link>
                </BroadcastPick>
              </span>
              <span className="flex min-w-0 items-baseline gap-2 t-body-compact">
                {/* Без действия — пустая ячейка: одинаковое «Без действия» в каждой строке ничего не сообщает. */}
                {lead.nextAction ? (
                  <span className="min-w-0 truncate text-fg-2" title={lead.nextAction}>
                    <span className="sr-only">Следующее действие: </span>{lead.nextAction}
                  </span>
                ) : null}
                {word ? <span className="shrink-0"><DueWord view={word} /></span> : null}
                <LeadPartnerLink leadId={lead.id} className="ms-auto" />
                <BroadcastCardMark leadId={lead.id} inline />
              </span>
              {showOwner ? <span className="min-w-0 truncate t-meta text-fg-2"><span className="sr-only">Ответственный: </span>{owner ? <OwnerDot membershipId={lead.workflow.currentOwnerMembershipId} /> : null}{owner ?? "Не назначен"}</span> : null}
            </li>
          );
        })}
        {leads.length === 0 ? <li className="px-3 py-3 t-meta text-fg-3">Нет лидов</li> : null}
      </ul>
      {hidden > 0 ? (
        <button type="button" onClick={more} className="mt-2 flex min-h-11 w-full items-center justify-center rounded-ctl border border-border bg-surface t-item text-fg-2 hover:bg-surface-2 hover:text-fg">
          Показать ещё {Math.min(STAGE_LIST_STEP, hidden)} из {hidden}
        </button>
      ) : null}
    </div>
  );
}
