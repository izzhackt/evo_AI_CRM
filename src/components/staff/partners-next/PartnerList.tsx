import Link from "next/link";

import { StatusChip, type StatusChipTone } from "@/components/staff/blocks/StatusChip";
import { B2B_KIND_LABELS, B2B_STAGE_LABELS, B2B_STAGES, type B2bBoardPartner } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

/** Одна пометка на строку — самая срочная. */
export function partnerFlag(partner: B2bBoardPartner): Readonly<{ label: string; tone: StatusChipTone }> | null {
  if (partner.doNotContact) return { label: "Не писать", tone: "danger" };
  if (partner.pending === "approved") return { label: "Отправить", tone: "warn" };
  if (partner.pending === "draft") return { label: "Ждёт одобрения", tone: "warn" };
  if (partner.awaitingUs) return { label: "Ждёт ответа", tone: "info" };
  if (partner.reminderDue) return { label: "Напомнить", tone: "warn" };
  return null;
}

/** Список по этапам: имя, вид и город, одна пометка. */
export function PartnerList({ partners, selectedId }: Readonly<{ partners: readonly B2bBoardPartner[]; selectedId: string | null }>) {
  return (
    <nav aria-label="Партнёры по этапам" className="grid content-start gap-4">
      {B2B_STAGES.map((stage) => {
        const group = partners.filter((partner) => partner.stage === stage);
        if (group.length === 0) return null;
        return (
          <section key={stage} aria-labelledby={`b2b-stage-${stage}`} className="grid gap-1">
            <h2 id={`b2b-stage-${stage}`} className="t-caption text-fg-3">{B2B_STAGE_LABELS[stage]} · {group.length}</h2>
            <ul className="overflow-hidden rounded-card border border-border bg-surface">
              {group.map((partner) => {
                const flag = partnerFlag(partner);
                const selected = partner.id === selectedId;
                return (
                  <li key={partner.id} className="border-b border-border last:border-b-0">
                    <Link href={`/partners?partner=${partner.id}`} aria-current={selected ? "true" : undefined}
                      className={cn("flex min-h-11 items-start justify-between gap-2 px-3 py-2 hover:bg-surface-2", selected && "bg-accent-weak")}>
                      <span className="min-w-0">
                        <span className={cn("t-item block break-words text-fg", selected && "font-semibold")}>{partner.name}</span>
                        <span className="t-caption block text-fg-3">
                          {[B2B_KIND_LABELS[partner.kind], partner.city].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {flag ? <StatusChip label={flag.label} tone={flag.tone} size="sm" /> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}
