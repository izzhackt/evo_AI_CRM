import { CircleCheckIcon, CircleIcon } from "lucide-react";

import { chatTime } from "@/lib/v3/whatsapp-chat";
import type { LeadTimelineEvent } from "@/lib/v3/lead-timeline";
import { FeedNoteBody } from "@/components/staff/profile/FeedNoteBody";

/**
 * Событие CRM в ленте чата (решение владельца 11.12.2026): тихая строка по центру между пузырями,
 * «Этап: Консультация · Бермет С. · 14:20». Без заливки и значков; это не сообщение и не «новое».
 * Задачи — карточкой в рамке с кружком или галочкой (владелец 26.12.2026: «как в amoCRM»).
 */
export function InboxEventRow({ event }: Readonly<{ event: LeadTimelineEvent }>) {
  if (event.code === "task_created" || event.code === "task_done") {
    const Mark = event.code === "task_done" ? CircleCheckIcon : CircleIcon;
    return (
      <li className="flex gap-2 rounded-ctl border border-border bg-surface px-3 py-2" data-testid="v3-inbox-crm-event" title={event.actorName ?? undefined}>
        <Mark className={`mt-0.5 size-4 shrink-0 ${event.code === "task_done" ? "text-ok" : "text-fg-3"}`} aria-hidden="true" />
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="t-body-compact text-fg">
            {event.text}
            <span className="t-meta text-fg-3">
              {" · "}
              <time dateTime={event.at} className="tabular-nums">{chatTime(event.at)}</time>
            </span>
          </p>
          {event.result ? (
            <div className="mt-1">
              <p className="t-meta text-fg-3">Результат</p>
              <FeedNoteBody body={event.result} compact />
            </div>
          ) : null}
        </div>
      </li>
    );
  }
  return (
    <li className="flex justify-center px-2" data-testid="v3-inbox-crm-event" title={event.actorName ?? undefined}>
      <p className="max-w-full text-center t-meta text-fg-3 [overflow-wrap:anywhere]">
        {event.text}
        {" · "}
        <time dateTime={event.at} className="tabular-nums">{chatTime(event.at)}</time>
      </p>
    </li>
  );
}
