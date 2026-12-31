import { Button } from "@/components/ui/button";
import { formatDayRu } from "@/lib/v3/ai-agents-view";
import { B2B_KIND_LABELS, B2B_PRIORITY_LABELS, b2bSafeUrl, type B2bPartner } from "@/lib/v3/b2b";

import { PartnerForm } from "./PartnerForm";
import { PartnerSection } from "./PartnerSection";

function site(url: string | null): React.ReactNode {
  const href = b2bSafeUrl(url);
  return href ? (
    <a className="text-accent-text underline underline-offset-4" href={href} target="_blank" rel="noreferrer">{new URL(href).hostname.replace(/^www\./, "")}</a>
  ) : null;
}

/** Что известно об организации. Пустых строк нет: показано только записанное. */
export function PartnerFacts({ partner, readOnly }: Readonly<{ partner: B2bPartner; readOnly: boolean }>) {
  const facts: readonly (readonly [string, React.ReactNode])[] = [
    ["Вид", [B2B_KIND_LABELS[partner.kind], partner.city].filter(Boolean).join(" · ")],
    ["Сайт", site(partner.website)],
    ["Напомнить", partner.nextReminderOn ? formatDayRu(partner.nextReminderOn) : null],
    ["Важность", partner.priority === "normal" ? null : B2B_PRIORITY_LABELS[partner.priority]],
    ["Ведёт", partner.ownerName],
    ["Где нашли", site(partner.sourceUrl)],
  ];
  return (
    <PartnerSection id="b2b-about" title="О партнёре" action={readOnly ? null : (
      <PartnerForm partner={partner} trigger={<Button variant="ghost">Изменить</Button>} />
    )}>
      {partner.summary ? <p className="t-body-compact whitespace-pre-wrap break-words text-fg">{partner.summary}</p> : null}
      <dl className="t-body-compact grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
        {facts.filter(([, value]) => value).map(([label, value]) => (
          <div key={label} className="contents"><dt className="text-fg-3">{label}</dt><dd className="min-w-0 break-words text-fg">{value}</dd></div>
        ))}
      </dl>
    </PartnerSection>
  );
}
