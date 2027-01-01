import { shortPersonName } from "@/components/staff/queue/person-name";
import { Button } from "@/components/ui/button";
import { B2B_PRIORITY_LABELS, b2bSafeUrl, type B2bPartner } from "@/lib/v3/b2b";

import { shortDay } from "./dates";
import { FoldedText } from "./FoldedText";
import { PartnerForm } from "./PartnerForm";
import { PartnerSection } from "./PartnerSection";
import { StageControl } from "./StageControl";

function site(url: string | null): React.ReactNode {
  const href = b2bSafeUrl(url);
  return href ? (
    <a className="text-accent-text underline underline-offset-4" href={href} target="_blank" rel="noreferrer">{new URL(href).hostname.replace(/^www\./, "")}</a>
  ) : null;
}

/** Этап и что известно об организации. Пустых строк нет: показано только записанное. */
export function PartnerFacts({ partner, readOnly, nowIso }: Readonly<{ partner: B2bPartner; readOnly: boolean; nowIso: string }>) {
  const facts: readonly (readonly [string, React.ReactNode])[] = [
    ["Страна", partner.country],
    ["Сайт", site(partner.website)],
    ["Напомнить", partner.nextReminderOn ? shortDay(partner.nextReminderOn, nowIso) : null],
    ["Важность", partner.priority === "normal" ? null : B2B_PRIORITY_LABELS[partner.priority]],
    ["Ведёт", partner.ownerName ? <span title={partner.ownerName}>{shortPersonName(partner.ownerName)}</span> : null],
    ["Где нашли", site(partner.sourceUrl)],
  ];
  return (
    <PartnerSection id="b2b-about" title="О партнёре" action={readOnly ? null : (
      <PartnerForm partner={partner} trigger={<Button variant="ghost">Изменить</Button>} />
    )}>
      {partner.summary ? <FoldedText text={partner.summary} /> : null}
      <dl className="t-body-compact grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5">
        <dt className="text-fg-3">Этап</dt>
        <dd className="min-w-0"><StageControl partner={partner} readOnly={readOnly} /></dd>
        {facts.filter(([, value]) => value).map(([label, value]) => (
          <div key={label} className="contents"><dt className="text-fg-3">{label}</dt><dd className="min-w-0 break-words text-fg">{value}</dd></div>
        ))}
      </dl>
    </PartnerSection>
  );
}
