"use client";

import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import type { B2bGroup } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

import { PartnerRow } from "./PartnerRow";

/** Группа списка: сколько в ней и сами партнёры. Ненужный этап сворачивают; «Не интересно» свёрнуто сразу. Поиск раскрывает всё. */
export function PartnerGroup({ group, selectedId, nowIso, searching }: Readonly<{
  group: B2bGroup; selectedId: string | null; nowIso: string; searching: boolean;
}>) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? (group.key !== "declined" || group.partners.some((partner) => partner.id === selectedId));
  const shown = open || searching;
  const list = `b2b-group-${group.key}`;
  return (
    <section>
      <h2 className="sticky top-0 z-10 bg-surface">
        <button type="button" aria-expanded={shown} aria-controls={list} disabled={searching} onClick={() => setChoice(!open)}
          className="t-label flex min-h-11 w-full items-center gap-1.5 rounded-ctl px-2 text-fg-2 enabled:hover:text-fg focus-visible:-outline-offset-2!">
          {group.label} <span className="tabular-nums text-fg-3">{group.partners.length}</span>
          <ChevronDownIcon aria-hidden="true"
            className={cn("ml-auto size-4 text-fg-3 transition-transform duration-150 motion-reduce:transition-none", shown ? null : "-rotate-90")} />
        </button>
      </h2>
      <ul id={list} hidden={!shown} className="pb-2">
        {group.partners.map((partner) => (
          <PartnerRow key={partner.id} partner={partner} selected={partner.id === selectedId} nowIso={nowIso} />
        ))}
      </ul>
    </section>
  );
}
