import { CircleCheckIcon, CircleIcon } from "lucide-react";

import type { LeadTimelineEvent } from "@/lib/v3/lead-timeline";

import { FeedNoteBody } from "./FeedNoteBody";
import { FeedEvent } from "./FeedRow";

/**
 * Событие CRM (миграция 432) в ленте карточки лида без чата — как в ленте чата: задача строкой с кружком или галочкой и
 * «Результатом», остальное (этап, ответственный, передача) — обычной строкой события.
 */
export function FeedJournal({ event, label }: Readonly<{ event: LeadTimelineEvent; label: string }>) {
  if (event.code !== "task_created" && event.code !== "task_done") return <FeedEvent text={event.text} at={event.at} label={label} />;
  const done = event.code === "task_done";
  const Mark = done ? CircleCheckIcon : CircleIcon;
  return (
    <li className="flex min-h-11 gap-x-2 py-2.5" data-feed="task" title={event.actorName ?? undefined}>
      <span aria-hidden="true" className="flex h-[1lh] w-4 shrink-0 items-center justify-center t-body-compact">
        <Mark className={`size-4 ${done ? "text-ok" : "text-fg-3"}`} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 t-body-compact text-fg">
          <span className="min-w-0 flex-1 break-words">{event.text}</span>
          <span className="t-meta text-fg-2"><time dateTime={event.at} className="font-mono tabular-nums">{label}</time></span>
        </p>
        {event.result ? (
          <div className="mt-1">
            <p className="t-meta text-fg-2">Результат</p>
            <FeedNoteBody body={event.result} compact />
          </div>
        ) : null}
      </div>
    </li>
  );
}
