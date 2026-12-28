"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDownUpIcon, CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { searchFilter } from "@/lib/search-match";

import { chosenOf, type LinkFilterMenu } from "./link-filters-model";

/** Длиннее этого список не помещается без прокрутки: сверху появляется поиск по вариантам. */
const SEARCH_FROM = 9;
const ROW = "flex min-h-11 items-center gap-2 rounded-nav px-2.5 py-2 t-body-compact text-fg hover:bg-surface-2 focus-visible:-outline-offset-2";

/** Стрелки ходят по полю поиска и вариантам, как в обычном меню. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (step === 0) return;
  event.preventDefault();
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("input, a[href]")];
  const at = stops.indexOf(document.activeElement as HTMLElement);
  stops[at === -1 ? 0 : (at + step + stops.length) % stops.length]?.focus();
}

/**
 * Один фильтр — одна кнопка в строке над списком (28.12.2026, «Университеты»): открывается меню вариантов с числом записей у каждого,
 * нажатие сразу отбирает. Выбранный фильтр — закрашенная кнопка со значением: нажатие меняет выбор, крестик рядом снимает.
 * Варианты — ссылки (фильтр живёт в адресе), переход ведёт хозяин (`onOpen`): у него видно, что список обновляется.
 * `kind="order"` — порядок списка: у него всегда что-то выбрано, крестика нет.
 */
export function FilterMenu({ menu, onOpen, kind = "filter" }: Readonly<{ menu: LinkFilterMenu; onOpen: (href: string) => void; kind?: "filter" | "order" }>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const [all, ...rest] = menu.options;
  const search = useMemo(() => searchFilter(menu.options.slice(1), (option) => [option.label]), [menu.options]);
  const shown = query.trim() ? search(query) : [...(all ? [all] : []), ...rest];
  const chosen = kind === "filter" ? chosenOf(menu) : null;
  const value = menu.valueLabel ?? chosen?.option.label ?? "";
  const toggle = (next: boolean) => { setOpen(next); if (next) setQuery(""); };
  const go = (href: string, selected = false) => { setOpen(false); if (!selected) onOpen(href); };
  return (
    <div className={`inline-flex max-w-full items-center ${chosen ? "rounded-ctl bg-accent-weak" : ""}`} data-testid={`filter-menu-${menu.key}`}>
      <Popover open={open} onOpenChange={toggle}>
        <PopoverTrigger asChild>
          <Button ref={trigger} variant={kind === "order" || chosen ? "ghost" : "outline"} aria-label={value ? `${menu.label}: ${value}` : undefined}
            className={chosen ? "min-w-0 pe-1.5 font-semibold text-fg hover:bg-surface-3" : kind === "order" ? "px-3 text-fg" : ""}>
            {kind === "order" ? <ArrowDownUpIcon aria-hidden="true" /> : null}
            <span className="min-w-0 truncate">{value || menu.label}</span>
            {kind === "filter" && !chosen ? <ChevronDownIcon aria-hidden="true" className="text-fg-3" /> : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent ref={panel} align="start" aria-label={menu.label} className="w-72 gap-1 p-1.5" onKeyDown={moveFocus}
          onOpenAutoFocus={(event) => { event.preventDefault(); panel.current?.querySelector<HTMLElement>("input, a[aria-current], a[href]")?.focus(); }}>
          {rest.length >= SEARCH_FROM ? (
            <Input type="search" value={query} placeholder="Найти в списке" aria-label={`${menu.label}: найти в списке`} autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && query.trim() && shown[0]) go(shown[0].href, shown[0].selected); }} />
          ) : null}
          <ul aria-label={menu.label} className="max-h-80 overflow-y-auto overscroll-contain">
            {shown.map((option) => (
              <li key={option.key}>
                <Link href={option.href} prefetch={false} aria-current={option.selected ? "true" : undefined} className={`${ROW} aria-[current=true]:font-semibold`}
                  onNavigate={(event) => { event.preventDefault(); go(option.href, option.selected); }}>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{option.label}</span>
                  {typeof option.count === "number" ? <span className="tabular-nums text-fg-3">{option.count}</span> : null}
                  <CheckIcon aria-hidden="true" className={`size-4 shrink-0 ${option.selected ? "" : "invisible"}`} />
                </Link>
              </li>
            ))}
            {shown.length === 0 ? <li className="px-2.5 py-3 t-body-compact text-fg-2">Такого варианта нет</li> : null}
          </ul>
          {menu.link ? <Link href={menu.link.href} className={`${ROW} border-t border-border text-fg-2 underline underline-offset-4`}>{menu.link.label}</Link> : null}
        </PopoverContent>
      </Popover>
      {chosen ? (
        <Link href={chosen.clearHref} prefetch={false} aria-label={`Убрать фильтр: ${menu.label}: ${value}`} data-testid="list-filter-applied"
          className="grid h-11 w-9 shrink-0 place-items-center rounded-ctl text-fg hover:bg-surface-3"
          onNavigate={(event) => { event.preventDefault(); trigger.current?.focus(); onOpen(chosen.clearHref); }}>
          <XIcon aria-hidden="true" className="size-4" />
        </Link>
      ) : null}
    </div>
  );
}
