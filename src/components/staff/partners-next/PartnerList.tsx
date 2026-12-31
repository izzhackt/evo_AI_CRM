import { b2bGroups, type B2bBoardPartner } from "@/lib/v3/b2b";

import { PartnerRow } from "./PartnerRow";

/** Список: сверху «Ждут вас» с названным действием, ниже остальные по этапам. */
export function PartnerList({ partners, selectedId, nowIso }: Readonly<{
  partners: readonly B2bBoardPartner[]; selectedId: string | null; nowIso: string;
}>) {
  const groups = b2bGroups(partners);
  return (
    <nav aria-label="Партнёры" tabIndex={0} className="min-h-0 flex-1 scroll-pt-11 overflow-y-auto focus-visible:-outline-offset-2!">
      {groups.length === 0 ? <p className="t-body-compact px-4 py-6 text-fg-2">Никого не нашли.</p> : null}
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`b2b-group-${group.key}`}>
          <h2 id={`b2b-group-${group.key}`}
            className="t-label sticky top-0 z-10 flex items-baseline gap-1.5 border-b border-border bg-surface px-4 pt-4 pb-1.5 text-fg-2">
            {group.label} <span className="tabular-nums text-fg-3">{group.partners.length}</span>
          </h2>
          <ul>
            {group.partners.map((partner) => (
              <PartnerRow key={partner.id} partner={partner} selected={partner.id === selectedId} nowIso={nowIso} />
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
