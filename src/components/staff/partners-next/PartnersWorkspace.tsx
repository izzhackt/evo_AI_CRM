"use client";

import { SearchIcon } from "lucide-react";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import type { B2bBoardPartner, B2bStage } from "@/lib/v3/b2b";

import { PartnerList } from "./PartnerList";
import { StageStrip } from "./StageStrip";

/**
 * Три колонки во всю высоту стоят только там, где помещаются (`@5xl`): уже — область прокручивается целиком, а у
 * переписки остаётся своя высота, чтобы карточка не накрывала письмо.
 *
 * Рабочая область: полоса этапов (она же фильтр), список и открытый партнёр (`children`: переписка и карточка).
 * Фильтр и поиск живут здесь, а не в адресе: список уже весь на экране, и выбор другого партнёра их не сбрасывает.
 */
export function PartnersWorkspace({ partners, selectedId, nowIso, title, action, children }: Readonly<{
  partners: readonly B2bBoardPartner[]; selectedId: string | null; nowIso: string;
  title: React.ReactNode; action: React.ReactNode; children: React.ReactNode;
}>) {
  const [stage, setStage] = useState<B2bStage | null>(null);
  const [query, setQuery] = useState("");
  const words = query.trim().toLocaleLowerCase("ru");
  const shown = partners.filter((partner) => (stage === null || partner.stage === stage)
    && (words === "" || `${partner.name} ${partner.city ?? ""}`.toLocaleLowerCase("ru").includes(words)));

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2 @5xl:flex-nowrap">
        <div className="min-w-0 flex-1 @5xl:w-52 @5xl:flex-none @6xl:w-64">{title}</div>
        <StageStrip partners={partners} value={stage} onChange={setStage} />
        <div className="shrink-0 @5xl:ml-auto">{action}</div>
      </header>
      <div className="grid min-h-0 flex-1 overflow-y-auto @3xl:grid-cols-[288px_minmax(0,1fr)] @3xl:grid-rows-[minmax(28rem,1fr)_auto] @5xl:grid-cols-[304px_minmax(0,1fr)_288px] @5xl:grid-rows-[minmax(0,1fr)] @5xl:overflow-hidden">
        <div className="flex min-h-0 flex-col border-r border-border bg-surface @max-3xl:max-h-96 @3xl:row-span-2 @3xl:[contain:size] @5xl:row-span-1">
          <div className="relative border-b border-border p-3">
            <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-1/2 text-fg-3" />
            <Input type="search" aria-label="Найти партнёра" placeholder="Название или город" className="pl-9" value={query}
              onChange={(event) => setQuery(event.target.value)} />
          </div>
          <PartnerList partners={shown} selectedId={selectedId} nowIso={nowIso} />
        </div>
        {children}
      </div>
    </>
  );
}
