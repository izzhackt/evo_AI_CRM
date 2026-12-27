"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import { BOARD_CARD_CLASS, BOARD_EMPTY } from "@/components/staff/board/Board";
import { LeadSourceIcon } from "@/components/staff/pipeline-next/LeadSourceIcon";
import { PipelineColumnHead } from "@/components/staff/pipeline-next/PipelineColumnHead";
import { COLUMN_STEP, leadCreatedWord } from "@/components/staff/pipeline-next/pipeline-next-model";
import { QUEUE_QUIET_LINK } from "@/components/staff/queue/QueueStates";
import { QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { takeUnsortedLeadAction, type UnsortedTakeState } from "@/lib/sales-unsorted-actions";
import type { SalesUnsorted } from "@/lib/v3/sales-unsorted";

const FAILED: Readonly<Record<Exclude<UnsortedTakeState["status"], "idle" | "taken">, string>> = {
  gone: "Этого лида уже взял другой сотрудник.",
  forbidden: "У вашей роли нет права взять этот лид.",
  unavailable: "Нет ответа. Обновите страницу и проверьте, взят ли лид.",
};

/**
 * Первая колонка доски, как «Неразобранное» в amoCRM (владелец 26.12.2026): новые чаты, за которые никто не отвечает.
 * Нажатие на карточку открывает чат, «Взять себе» переносит лид в «Лид распределён». Строки — от свежего сообщения.
 */
export function UnsortedColumn({ unsorted, requestIds, today }: Readonly<{
  unsorted: SalesUnsorted;
  requestIds: Readonly<Record<string, string>>;
  today: string;
}>) {
  const [result, action, pending] = useActionState(takeUnsortedLeadAction, { status: "idle", leadId: null });
  // Кого отправили: имя для итога (карточка к этому времени уже уехала из колонки) и кнопка, которая ждёт ответа.
  const [sent, setSent] = useState<Readonly<{ leadId: string; name: string }> | null>(null);
  const [shown, setShown] = useState(COLUMN_STEP);
  const visible = unsorted.rows.slice(0, shown);
  const hidden = unsorted.rows.length - visible.length;

  return (
    <section aria-label="Неразобранное" data-testid="v3-pipeline-column" data-stage="unsorted"
      className="grid min-w-0 content-start gap-2 @[43.75rem]:row-span-2 @[43.75rem]:grid-rows-subgrid">
      <PipelineColumnHead title="Неразобранное" count={unsorted.total} leads={null} />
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
                <article className={`${BOARD_CARD_CLASS} grid gap-1`} data-testid="v3-pipeline-unsorted-card" data-lead-id={lead.leadId}>
                  <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
                    {lead.channel === "instagram" ? <span className="self-center"><LeadSourceIcon source="instagram" /></span> : null}
                    <Link href={`/inbox?conversation=${lead.conversationId}`} prefetch={false} title={lead.name}
                      className="t-item line-clamp-2 min-w-min max-w-max flex-1 [overflow-wrap:anywhere] text-fg after:absolute after:inset-0 after:rounded-ctl">
                      {lead.name}
                    </Link>
                    <time dateTime={lead.lastAt} className="ms-auto shrink-0 whitespace-nowrap t-meta text-fg-3">{leadCreatedWord(lead.lastAt, today)}</time>
                  </p>
                  <p className="line-clamp-2 [overflow-wrap:anywhere] t-body-compact text-fg-2">{lead.lastText ?? "Вложение"}</p>
                  <form action={action} onSubmit={() => setSent({ leadId: lead.leadId, name: lead.name })}>
                    <input type="hidden" name="lead_id" value={lead.leadId} />
                    <input type="hidden" name="request_id" value={requestIds[lead.leadId] ?? ""} />
                    <button type="submit" disabled={pending} aria-label={`${busy ? "Берём…" : "Взять себе"}: ${lead.name}`}
                      className={`${QUEUE_SECONDARY} relative z-10 w-full`}>
                      {busy ? "Берём…" : "Взять себе"}
                    </button>
                  </form>
                </article>
              </li>
            );
          })}
          {unsorted.rows.length === 0 ? <li className="t-meta px-1.5 py-1 text-fg-3">{BOARD_EMPTY.leads}</li> : null}
          {hidden > 0 ? (
            <li className="pt-1">
              <button type="button" onClick={() => setShown(shown + COLUMN_STEP)} className={`${QUEUE_SECONDARY} w-full`}>
                Показать ещё {Math.min(COLUMN_STEP, hidden)}<span className="sr-only"> — Неразобранное</span>
              </button>
            </li>
          ) : null}
        </ul>
      </div>
    </section>
  );
}
