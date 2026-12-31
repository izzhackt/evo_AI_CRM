import { PencilIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatDayRu } from "@/lib/v3/ai-agents-view";
import { B2B_PRIORITY_LABELS, b2bSafeUrl, type B2bCard } from "@/lib/v3/b2b";

import { PartnerChats } from "./PartnerChats";
import { PartnerContacts } from "./PartnerContacts";
import { PartnerForm } from "./PartnerForm";
import { PartnerLog } from "./PartnerLog";
import { PartnerSection } from "./PartnerSection";
import { StageControl } from "./StageControl";
import { StopControl } from "./StopControl";

/** Справа — карточка организации: этап, контакты, чаты и что о ней известно. */
export function PartnerDetails({ card, readOnly, nowIso }: Readonly<{ card: B2bCard; readOnly: boolean; nowIso: string }>) {
  const { partner } = card;
  const source = b2bSafeUrl(partner.sourceUrl);
  const facts: readonly (readonly [string, React.ReactNode])[] = [
    ["Напомнить", partner.nextReminderOn ? formatDayRu(partner.nextReminderOn) : null],
    ["Важность", partner.priority === "normal" ? null : B2B_PRIORITY_LABELS[partner.priority]],
    ["Ведёт", partner.ownerName],
    ["Где нашли", source ? <a key="source" className="text-accent-text underline underline-offset-4" href={source} target="_blank" rel="noreferrer">{new URL(source).hostname.replace(/^www\./, "")}</a> : null],
  ];
  const known = facts.filter(([, value]) => value !== null);
  return (
    <aside aria-label="Карточка партнёра" tabIndex={0}
      className="min-h-0 min-w-0 overflow-y-auto border-l border-border bg-surface focus-visible:-outline-offset-2 @max-5xl:max-h-80 @max-5xl:border-t">
      <PartnerSection id="b2b-stage-title" title="Этап"><StageControl partner={partner} readOnly={readOnly} /></PartnerSection>
      <PartnerContacts partnerId={partner.id} contacts={card.contacts} readOnly={readOnly} />
      <PartnerChats partnerId={partner.id} chats={card.chats} readOnly={readOnly} />
      <PartnerSection id="b2b-about" title="О партнёре" action={readOnly ? null : (
        <PartnerForm partner={partner} trigger={<Button variant="ghost" size="icon" aria-label="Изменить карточку"><PencilIcon aria-hidden="true" /></Button>} />
      )}>
        {partner.summary ? <p className="t-body-compact whitespace-pre-wrap break-words text-fg">{partner.summary}</p> : null}
        {known.length > 0 ? (
          <dl className="t-body-compact grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
            {known.map(([label, value]) => (
              <div key={label} className="contents"><dt className="text-fg-3">{label}</dt><dd className="min-w-0 break-words text-fg">{value}</dd></div>
            ))}
          </dl>
        ) : null}
        {!partner.summary && known.length === 0 ? <p className="t-body-compact text-fg-3">Пока ничего не записано.</p> : null}
      </PartnerSection>
      <div className="flex flex-wrap gap-1 px-1 py-2">
        <PartnerLog log={card.log} nowIso={nowIso} />
        {readOnly || partner.doNotContact ? null : <StopControl partner={partner} />}
      </div>
    </aside>
  );
}
