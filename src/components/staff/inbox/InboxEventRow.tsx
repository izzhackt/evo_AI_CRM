import { chatTime } from "@/lib/v3/whatsapp-chat";
import type { LeadTimelineEvent } from "@/lib/v3/lead-timeline";

/**
 * Событие CRM в ленте чата (решение владельца 11.12.2026): тихая строка по центру между пузырями,
 * «Этап: Консультация · Бермет С. · 14:20». Без заливки и значков; это не сообщение и не «новое».
 */
export function InboxEventRow({ event }: Readonly<{ event: LeadTimelineEvent }>) {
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
