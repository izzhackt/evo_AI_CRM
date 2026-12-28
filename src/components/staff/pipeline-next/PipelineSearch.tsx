"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { ListFilterIcon } from "lucide-react";

import { Icon } from "@/components/icons";
import { FilterSection, useRemovedChipFocus } from "@/components/staff/list-next/LinkFilters";
import type { LinkFilterMenu } from "@/components/staff/list-next/link-filters-model";
import { Button } from "@/components/ui/button";
import { pipelineHref, type PipelineQuery } from "@/lib/v3/pipeline-query";

const MAX_QUERY_LENGTH = 200;

/**
 * Поиск «Воронки продаж» с фильтрами под ним, как в amoCRM (владелец 28.12.2026: «поиск басканда фильтр сразу чыксын»): панель открывается,
 * как только поле получило фокус, и набору не мешает — фокус остаётся в поле. Enter ищет, Esc и нажатие мимо закрывают. Панель одна: кнопка
 * «Фильтры» открывает её же. Она стоит в разметке сразу за полем, а не в портале, поэтому Tab ведёт из поля в неё, а дальше закрывает.
 */
export function PipelineSearch({ query, stage, menus, marked, resetHref, children }: Readonly<{
  query: PipelineQuery;
  stage: string | null;
  menus: readonly LinkFilterMenu[];
  /** В панели выбрано что-то не по умолчанию: точка на кнопке и «Сбросить». */
  marked: boolean;
  resetHref: string;
  /** «Этап» галочками — левая половина панели. */
  children: React.ReactNode;
}>) {
  const router = useRouter();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // Поле показывает запрос адреса: чип или «Сбросить» сняли поиск — текст уходит вместе с ним.
  const [text, setText] = useState({ from: query.q, value: query.q ?? "" });
  if (text.from !== query.q) setText({ from: query.q, value: query.q ?? "" });
  useRemovedChipFocus(trigger, pipelineHref(query, stage));

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const leave = (event: FocusEvent) => { if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false); };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    // Первая Esc закрывает панель и не стирает набранное; следующая стирает его, как в любом поле поиска.
    event.preventDefault();
    setOpen(false);
    if (document.activeElement !== input.current) trigger.current?.focus();
  };
  const submit = () => {
    setOpen(false);
    router.push(pipelineHref({ ...query, q: text.value.trim() || null }, stage));
  };
  return (
    <div ref={root} onBlur={leave} onKeyDown={escape} className="relative flex min-w-0 flex-1 items-center gap-2 @2xl:max-w-[32rem] @2xl:gap-3">
      <form method="get" action="/pipeline" role="search" className="flex min-w-0 flex-1" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        {/* Enter раньше, чем ожил скрипт: обычная форма, остальные фильтры несут скрытые поля. */}
        {[...new URLSearchParams(pipelineHref({ ...query, q: null }, stage).split("?")[1])].map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <label className="relative flex min-w-0 flex-1 items-center">
          <span className="sr-only">Поиск</span>
          <Icon name="search" size={18} className="pointer-events-none absolute start-3 text-fg-3" />
          <input ref={input} type="search" enterKeyHint="search" autoComplete="off" spellCheck={false} name="q" value={text.value} maxLength={MAX_QUERY_LENGTH}
            placeholder="Поиск и фильтры" onChange={(event) => setText({ from: query.q, value: event.target.value })} onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
            className="t-body-compact min-h-11 w-full min-w-0 rounded-ctl border border-control-edge bg-surface pe-2.5 ps-9 text-fg placeholder:text-fg-3 placeholder-shown:text-ellipsis" />
        </label>
      </form>
      <Button ref={trigger} variant="outline" className="relative" aria-label={marked ? "Фильтры: есть выбранные" : "Фильтры"} aria-expanded={open} aria-controls={panelId}
        onClick={() => setOpen(!open)} data-testid="list-filters">
        <ListFilterIcon aria-hidden="true" />
        <span className="max-sm:sr-only">Фильтры</span>
        {marked ? <span aria-hidden="true" className="size-2 rounded-full bg-fg" data-testid="list-filters-chosen" /> : null}
      </Button>
      {/* tabIndex: нажатие на слово этапа ставит фокус на саму панель, а не на область страницы за ней, — иначе панель закрылась бы до галочки. */}
      <div id={panelId} tabIndex={-1} role="group" aria-label="Фильтры" hidden={!open} data-testid="list-filters-panel"
        className="absolute start-0 top-full outline-none z-40 mt-1.5 max-h-[calc(100dvh-var(--shell-top)-7rem)] w-[min(42rem,calc(100cqw-2rem))] overflow-y-auto rounded-card border border-border bg-popover p-3 shadow-evo-lg @[58rem]:w-[min(42rem,calc(100cqw-24rem))]">
        {open ? (
          <div className="grid items-start gap-x-5 gap-y-3 @[43.75rem]:grid-cols-2">
            {children}
            <div className="grid min-w-0">
              {menus.map((menu) => <FilterSection key={menu.key} menu={menu} />)}
              <div className="mt-3 flex justify-end gap-2">
                {marked ? <Button variant="ghost" asChild><Link href={resetHref} scroll={false}>Сбросить</Link></Button> : null}
                <Button variant="outline" onClick={() => { setOpen(false); trigger.current?.focus(); }}>Готово</Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
