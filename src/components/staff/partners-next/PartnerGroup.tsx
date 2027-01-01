"use client";

import { ChevronDownIcon } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import type { B2bGroup, B2bKind, B2bView } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

import { PartnerRow } from "./PartnerRow";

/** Сколько строк группы видно до «Показать ещё». */
const FIRST = 8;

/** Группа списка. Раскрыты только «Ждут вас» и группа открытого партнёра: остальное ищут редко. Поиск раскрывает всё. */
export function PartnerGroup({ group, selectedId, kind, view, nowIso, searching }: Readonly<{
  group: B2bGroup; selectedId: string | null; kind: B2bKind | null; view?: B2bView; nowIso: string; searching: boolean;
}>) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const [more, setMore] = useState(false);
  const rows = useRef<HTMLUListElement>(null);
  const at = group.partners.findIndex((partner) => partner.id === selectedId);
  const open = choice ?? (group.key === "todo" || at >= 0);
  const shown = open || searching;
  // Кнопка ради одной строки не нужна, а открытый партнёр не должен пропадать из списка.
  const cut = !searching && !more && at < FIRST && group.partners.length > FIRST + 1;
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
      <ul ref={rows} id={list} hidden={!shown} className="pb-2">
        {(cut ? group.partners.slice(0, FIRST) : group.partners).map((partner) => (
          <PartnerRow key={partner.id} partner={partner} selected={partner.id === selectedId} kind={kind} view={view} nowIso={nowIso} />
        ))}
      </ul>
      {shown && cut ? (
        <Button variant="ghost" className="mb-2 w-full justify-start px-2"
          // Кнопка исчезает: фокус — на первую из показанных строк.
          onClick={() => { flushSync(() => setMore(true)); rows.current?.querySelectorAll("a")[FIRST]?.focus(); }}>
          Показать ещё {group.partners.length - FIRST}
        </Button>
      ) : null}
    </section>
  );
}
