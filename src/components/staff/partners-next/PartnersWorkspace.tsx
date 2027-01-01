"use client";

import { SearchIcon } from "lucide-react";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import type { B2bBoardPartner } from "@/lib/v3/b2b";

import { PartnerList } from "./PartnerList";

/**
 * Две колонки на высоту окна: список и открытый партнёр (`children`). Уже `@2xl` они идут друг под другом.
 * Поиск живёт здесь, а не в адресе: список уже весь на экране, и выбор другого партнёра поиск не сбрасывает.
 * Поручение агенту (`command`) прибито к низу левой колонки: список прокручивается над ним.
 */
export function PartnersWorkspace({ partners, selectedId, nowIso, title, command = null, children }: Readonly<{
  partners: readonly B2bBoardPartner[]; selectedId: string | null; nowIso: string; title: React.ReactNode;
  command?: React.ReactNode; children: React.ReactNode;
}>) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLocaleLowerCase("ru");
  const shown = words === "" ? partners
    : partners.filter((partner) => `${partner.name} ${partner.city ?? ""}`.toLocaleLowerCase("ru").includes(words));
  return (
    <div className="grid min-h-0 flex-1 overflow-y-auto @2xl:grid-cols-[320px_minmax(0,1fr)] @2xl:grid-rows-[minmax(0,1fr)] @2xl:overflow-hidden">
      <div className="flex min-h-0 flex-col border-r border-border bg-surface @max-2xl:max-h-96">
        <div className="grid gap-3 p-4">
          {title}
          <div className="relative">
            <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" />
            <Input type="search" aria-label="Найти партнёра" placeholder="Название или город" className="pl-9" value={query}
              onChange={(event) => setQuery(event.target.value)} />
          </div>
        </div>
        <PartnerList partners={shown} selectedId={selectedId} nowIso={nowIso} searching={words !== ""} />
        {command ? <div className="border-t border-border">{command}</div> : null}
      </div>
      {children}
    </div>
  );
}
