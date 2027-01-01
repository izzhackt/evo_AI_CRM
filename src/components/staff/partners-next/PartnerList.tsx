import { b2bGroups, type B2bBoardPartner, type B2bKind, type B2bView } from "@/lib/v3/b2b";

import { PartnerGroup } from "./PartnerGroup";

/** Список: сверху «Ждут вас» с названным действием, ниже остальные по этапам, свёрнутые. */
export function PartnerList({ partners, selectedId, kind, view, nowIso, searching }: Readonly<{
  partners: readonly B2bBoardPartner[]; selectedId: string | null; kind: B2bKind | null; view?: B2bView; nowIso: string; searching: boolean;
}>) {
  const groups = b2bGroups(partners);
  const quiet = !searching && groups.length > 0 && groups[0].key !== "todo";
  return (
    <nav aria-label="Партнёры" tabIndex={0} className="min-h-0 flex-1 scroll-pt-11 overflow-y-auto px-2 pb-4 focus-visible:-outline-offset-2!">
      {groups.length === 0 ? <p className="t-body-compact px-2 py-2 text-fg-2">Никого не нашли.</p> : null}
      {quiet ? <p className="t-body-compact px-2 py-2 text-fg-2">Сейчас никто не ждёт.</p> : null}
      {groups.map((group) => (
        <PartnerGroup key={group.key} group={group} selectedId={selectedId} kind={kind} view={view} nowIso={nowIso} searching={searching} />
      ))}
    </nav>
  );
}
