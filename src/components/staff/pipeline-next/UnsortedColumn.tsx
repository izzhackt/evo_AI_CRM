"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import { BOARD_CARD_CLASS, BOARD_EMPTY } from "@/components/staff/board/Board";
import { LeadTestBadge } from "@/components/staff/LeadTestBadge";
import { DragCard } from "@/components/staff/pipeline-next/drag/DragCard";
import { useLeadDrag } from "@/components/staff/pipeline-next/drag/lead-drag-context";
import { LeadPhoto } from "@/components/staff/pipeline-next/LeadPhoto";
import { LeadSourceIcon } from "@/components/staff/pipeline-next/LeadSourceIcon";
import { UnbrokenPhone } from "@/components/staff/pipeline-next/UnbrokenPhone";
import { PipelineColumnHead } from "@/components/staff/pipeline-next/PipelineColumnHead";
import { COLUMN_STEP, leadCreatedWord } from "@/components/staff/pipeline-next/pipeline-next-model";
import { QUEUE_QUIET_LINK } from "@/components/staff/queue/QueueStates";
import { QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { takeUnsortedLeadAction, type UnsortedTakeState } from "@/lib/sales-unsorted-actions";
import { SALES_UNSORTED_TITLE } from "@/lib/sales-pipeline-steps";
import type { SalesUnsorted } from "@/lib/v3/sales-unsorted";

const FAILED: Readonly<Record<Exclude<UnsortedTakeState["status"], "idle" | "taken">, string>> = {
  gone: "Этого лида уже взял другой сотрудник.",
  forbidden: "У вашей роли нет права взять этот лид.",
  unavailable: "Нет ответа. Обновите страницу и проверьте, взят ли лид.",
};

/**
 * «Взять себе» на карточке (27.12.2026): на вид маленькая кнопка 28 px, чтобы карточка была такой же плотности, что в других колонках.
 * Нажимается полоса 44 px: невидимая накладка `after`, как у переключателя и «?» из набора. Кнопка лежит над ссылкой-карточкой (`z-10`).
 * Накладка выходит на 7 px вверх и на 9 px вниз, до края карточки. Над кнопкой 8 px (`mt-1.5` у формы и зазор карточки): накладка не
 * достаёт до строки сообщения, иначе клик по сообщению забирал бы лида.
 */
const TAKE = "v3-raised relative z-10 inline-flex h-7 items-center rounded-ctl border border-control-edge bg-surface px-2.5 t-label text-fg-2 after:absolute after:inset-x-0 after:-top-2 after:-bottom-2.5 enabled:hover:bg-surface-2 enabled:hover:text-fg disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-2 disabled:text-fg-3";

/**
 * Первая колонка доски, как «Неразобранное» в amoCRM (владелец 26.12.2026): новые чаты, за которые никто не отвечает.
 * Нажатие на карточку открывает чат, «Взять себе» переносит лид в «Лид распределён»; карточку
 * можно и перетащить на этап — это «Взять себе» и сразу нужный этап (28.12.2026). Обратно сюда карточки не кладут. Строки — от свежего сообщения.
 * Карточка той же плотности, что в других колонках (владелец 27.12.2026): сообщение одной строкой.
 */
export function UnsortedColumn({ unsorted, requestIds, today }: Readonly<{
  unsorted: SalesUnsorted;
  requestIds: Readonly<Record<string, string>>;
  today: string;
}>) {
  const drag = useLeadDrag();
  const [result, action, pending] = useActionState(takeUnsortedLeadAction, { status: "idle", leadId: null });
  // Кого отправили: имя для итога (карточка к этому времени уже уехала из колонки) и кнопка, которая ждёт ответа.
  const [sent, setSent] = useState<Readonly<{ leadId: string; name: string }> | null>(null);
  const [shown, setShown] = useState(COLUMN_STEP);
  const visible = unsorted.rows.slice(0, shown);
  const hidden = unsorted.rows.length - visible.length;

  return (
    <section aria-label={SALES_UNSORTED_TITLE} data-testid="v3-pipeline-column" data-stage="unsorted"
      className="grid min-w-0 content-start gap-2 @[43.75rem]:row-span-2 @[43.75rem]:grid-rows-subgrid">
      <PipelineColumnHead title={SALES_UNSORTED_TITLE} count={unsorted.total} leads={null} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <p role="status" aria-live="polite" className={result.status === "idle" ? "sr-only" : "t-meta px-1.5 text-fg"}>
          {result.status === "idle" ? null : result.status === "taken" ? (
            <>
              {sent?.name} — теперь ваш лид.{" "}
              <Link href={`/profile?id=${result.leadId}`} className={QUEUE_QUIET_LINK}>Открыть карточку</Link>
            </>
          ) : <span className="text-warn">{FAILED[result.status]}</span>}
        </p>
        <ul className="flex flex-col gap-1.5">
          {visible.map((lead) => {
            const busy = pending && sent?.leadId === lead.leadId;
            return (
              <li key={lead.leadId}>
                <DragCard id={lead.leadId} source={{ kind: "unsorted", lead }} name={lead.name} enabled={Boolean(drag?.enabled) && !pending}>
                  <article className={`${BOARD_CARD_CLASS} flex min-h-11 items-start gap-2`} data-testid="v3-pipeline-unsorted-card" data-lead-id={lead.leadId}>
                    <LeadPhoto url={lead.photoUrl} className="mt-0.5" />
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
                        {lead.channel === "instagram" ? <span className="self-center"><LeadSourceIcon source="instagram" /></span> : null}
                        <Link href={`/inbox?conversation=${lead.conversationId}`} prefetch={false} draggable={false} title={lead.name}
                          className="t-item line-clamp-2 min-w-min max-w-max flex-auto [overflow-wrap:anywhere] text-fg after:absolute after:inset-0 after:rounded-ctl">
                          <UnbrokenPhone text={lead.name} />
                          {lead.isTest ? <LeadTestBadge className="ml-1.5 align-middle" /> : null}
                        </Link>
                        <time dateTime={lead.lastAt} className="ms-auto shrink-0 whitespace-nowrap t-meta text-fg-3">{leadCreatedWord(lead.lastAt, today)}</time>
                      </p>
                      <p className="min-w-0 truncate t-meta text-fg-2">{lead.lastText ?? "Вложение"}</p>
                      <form action={action} onSubmit={() => setSent({ leadId: lead.leadId, name: lead.name })} className="mt-1.5 flex justify-end">
                        <input type="hidden" name="lead_id" value={lead.leadId} />
                        <input type="hidden" name="request_id" value={requestIds[lead.leadId] ?? ""} />
                        <button type="submit" disabled={pending} aria-label={`${busy ? "Берём…" : "Взять себе"}: ${lead.name}`} className={TAKE}>
                          {busy ? "Берём…" : "Взять себе"}
                        </button>
                      </form>
                    </div>
                  </article>
                </DragCard>
              </li>
            );
          })}
          {unsorted.rows.length === 0 ? <li className="t-meta px-1.5 py-1 text-fg-3">{BOARD_EMPTY.leads}</li> : null}
          {hidden > 0 ? (
            <li className="pt-1">
              <button type="button" onClick={() => setShown(shown + COLUMN_STEP)} className={`${QUEUE_SECONDARY} w-full`}>
                Показать ещё {Math.min(COLUMN_STEP, hidden)}<span className="sr-only"> — {SALES_UNSORTED_TITLE}</span>
              </button>
            </li>
          ) : null}
        </ul>
      </div>
    </section>
  );
}
