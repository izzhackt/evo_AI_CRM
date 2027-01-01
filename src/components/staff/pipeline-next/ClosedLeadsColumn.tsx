"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { BOARD_CARD_CLASS, BOARD_EMPTY } from "@/components/staff/board/Board";
import { LeadTestBadge } from "@/components/staff/LeadTestBadge";
import { LeadPhoto } from "@/components/staff/pipeline-next/LeadPhoto";
import { PipelineColumnHead } from "@/components/staff/pipeline-next/PipelineColumnHead";
import { UnbrokenPhone } from "@/components/staff/pipeline-next/UnbrokenPhone";
import { leadCreatedWord } from "@/components/staff/pipeline-next/pipeline-next-model";
import { CLOSED_STAGE_TITLE } from "@/components/staff/pipeline-next/pipeline-stage-view";
import { QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { countedLeads } from "@/lib/sales-pipeline-steps";
import { appendClosedLeads, fetchClosedLeads, type ClosedColumnLead } from "@/lib/v3/closed-leads-column";
import { pipelineReturnHref, withPipelineReturn } from "@/lib/v3/pipeline-return";
import { closureWords, leadCloseReason } from "@/lib/v3/wording";

type Loaded = Readonly<{ rows: readonly ClosedColumnLead[]; nextCursor: string | null }>;

/**
 * Последняя колонка доски, «Проваленные», как в amoCRM (владелец 28.12.2026): стоит, когда этап отмечен в «Фильтрах». Закрытых тысячи,
 * поэтому колонка читает их сама, по 50, от последних закрытых; доска её не ждёт. Сколько их всего, чтение не говорит — в шапке это видно.
 */
export function ClosedLeadsColumn({ today }: Readonly<{ today: string }>) {
  const search = useSearchParams();
  const listRef = useRef<HTMLUListElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const control = new AbortController();
    fetchClosedLeads(null, control.signal).then((page) => { setLoaded(page); setStatus("ready"); }, () => { if (!control.signal.aborted) setStatus("failed"); });
    return () => control.abort();
  }, [attempt]);

  const rows = loaded?.rows ?? [];
  const more = async () => {
    if (!loaded?.nextCursor) { setStatus("loading"); setAttempt(attempt + 1); return; }
    setStatus("loading");
    try {
      const page = await fetchClosedLeads(loaded.nextCursor);
      setLoaded({ rows: appendClosedLeads(loaded.rows, page.rows), nextCursor: page.nextCursor });
      setStatus("ready");
      requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLElement>("a")[loaded.rows.length]?.focus());
    } catch {
      setStatus("failed");
    }
  };
  return (
    <section aria-label={CLOSED_STAGE_TITLE} data-testid="v3-pipeline-column" data-stage="closed" aria-busy={status === "loading"}
      className="grid min-w-0 content-start gap-2 @[43.75rem]:row-span-2 @[43.75rem]:grid-rows-subgrid">
      <PipelineColumnHead title={CLOSED_STAGE_TITLE} count={loaded && !loaded.nextCursor ? countedLeads(rows) : null} note={loaded ? `последние ${countedLeads(rows)}` : status === "failed" ? "не загрузились" : "загружаем…"} leads={[]} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <ul ref={listRef} className="flex flex-col gap-1.5">
          {rows.map((lead) => (
            <li key={lead.leadId}>
              <article className={`${BOARD_CARD_CLASS} flex min-h-11 items-start gap-2`} data-testid="v3-pipeline-closed-card">
                <LeadPhoto url={lead.photoUrl} className="mt-0.5" />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
                    <Link href={withPipelineReturn(`/profile?id=${lead.leadId}`, pipelineReturnHref(search))} prefetch={false}
                      className="t-item line-clamp-2 min-w-min max-w-max flex-auto [overflow-wrap:anywhere] text-fg after:absolute after:inset-0 after:rounded-ctl">
                      <UnbrokenPhone text={lead.name ?? "Лид без имени"} />
                      {lead.isTest ? <LeadTestBadge className="ml-1.5 align-middle" /> : null}
                    </Link>
                    {lead.closedAt ? <time dateTime={lead.closedAt} className="ms-auto shrink-0 whitespace-nowrap t-meta text-fg-3">{leadCreatedWord(lead.closedAt, today)}</time> : null}
                  </p>
                  {lead.ownerName ? <p className="min-w-0 truncate t-label text-fg-2"><span className="sr-only">Ответственный: </span>{shortPersonName(lead.ownerName)}</p> : null}
                  <p className="min-w-0 truncate t-meta text-fg-2">{(lead.reason === "other" ? lead.note : null) ?? leadCloseReason(lead.reason)}</p>
                </div>
              </article>
            </li>
          ))}
          {loaded && rows.length === 0 ? <li className="t-meta px-1.5 py-1 text-fg-3">{BOARD_EMPTY.leads}</li> : null}
        </ul>
        <p role="status" className={status === "failed" ? "t-meta px-1.5 text-danger" : "sr-only"}>{status === "failed" ? closureWords.lead.unavailable : null}</p>
        {status === "failed" || loaded?.nextCursor ? (
          <button type="button" onClick={() => void more()} disabled={status === "loading"} className={`${QUEUE_SECONDARY} w-full`}>
            {status === "failed" ? "Повторить" : status === "loading" ? "Загружаем…" : <>Показать ещё<span className="sr-only"> — {CLOSED_STAGE_TITLE}</span></>}
          </button>
        ) : null}
      </div>
    </section>
  );
}
