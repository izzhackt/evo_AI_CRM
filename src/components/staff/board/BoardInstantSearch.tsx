"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { Icon } from "@/components/icons";
import { FilterPanel } from "@/components/staff/list-next/LinkFilters";

/** Пауза набора перед обновлением адреса и выдачи (≤150 мс по решению владельца 04.12.2026). */
const PAUSE_MS = 120;

/**
 * Текущий запрос доски из адреса. Поле ниже меняет адрес через `history.replaceState`, а Next.js сам обновляет
 * `useSearchParams`, поэтому доска фильтруется на месте без запроса к серверу.
 */
export function useLiveSearchParam(name = "q"): string {
  return useSearchParams().get(name) ?? "";
}

const CLEAR_EVENT = "evo:board-search-clear";

/** Стереть запрос доски (кнопка «Очистить поиск» в пустой выдаче): поле ниже стирает текст и адрес. */
export function clearLiveSearchParam(): void {
  window.dispatchEvent(new Event(CLEAR_EVENT));
}

/** Адрес с запросом из адреса страницы: ссылки фильтров, собранные сервером до набора, не теряют набранный запрос. */
function withLiveQuery(href: string, name: string, value: string): string {
  const url = new URL(href, "http://local");
  if (value.trim()) url.searchParams.set(name, value.trim()); else url.searchParams.delete(name);
  return `${url.pathname}${url.search}`;
}

/** Панель «Фильтры» доски, у ссылок которой запрос — текущий из адреса, а не тот, с которым страница открылась. */
export function LiveFilterPanel({ menus, resetHref, name = "q" }: Readonly<ComponentProps<typeof FilterPanel> & { name?: string }>) {
  const live = useLiveSearchParam(name);
  const liveMenus = menus.map((menu) => ({ ...menu, options: menu.options.map((option) => ({ ...option, href: withLiveQuery(option.href, name, live) })) }));
  return <FilterPanel menus={liveMenus} resetHref={resetHref} />;
}

/**
 * Поиск доски, который отбирает карточки сразу при наборе (без Enter): после паузы 120 мс запрос пишется в адрес
 * (`?q=`, ссылкой можно поделиться). Esc и кнопка «Очистить поиск» стирают запрос. Без скрипта — обычная форма GET.
 * Страница ставит `key` по своему адресу: после перехода (фильтр, «Сбросить») поле показывает запрос нового адреса.
 * `serverSubmit`: доска усечена (400 дел), и Enter ищет по всем делам на сервере.
 */
export function BoardInstantSearch({ action, name = "q", defaultValue, placeholder, label, maxLength, hidden, serverSubmit = false }: Readonly<{
  action: string;
  name?: string;
  defaultValue: string;
  placeholder: string;
  label: string;
  maxLength: number;
  /** Остальные выбранные фильтры для формы без скрипта. */
  hidden: ReactNode;
  serverSubmit?: boolean;
}>) {
  const [text, setText] = useState(defaultValue);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // Адрес изменили не отсюда («Очистить поиск» в пустой выдаче, «Назад»): поле показывает запрос адреса.

  const write = (value: string) => {
    const url = new URL(window.location.href);
    const trimmed = value.trim();
    if (trimmed) url.searchParams.set(name, trimmed); else url.searchParams.delete(name);
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, "", next);
  };
  const change = (value: string, now = false) => {
    setText(value);
    if (timer.current) clearTimeout(timer.current);
    if (now) write(value); else timer.current = setTimeout(() => write(value), PAUSE_MS);
  };
  const clear = useRef(() => change("", true));
  useEffect(() => { clear.current = () => change("", true); });
  useEffect(() => {
    const onClear = () => clear.current();
    window.addEventListener(CLEAR_EVENT, onClear);
    return () => window.removeEventListener(CLEAR_EVENT, onClear);
  }, []);
  return (
    <form method="get" action={action} role="search" aria-label={label} onSubmit={(event) => { if (serverSubmit) return; event.preventDefault(); change(text, true); }}
      className="flex min-w-48 grow basis-full items-center gap-2 @2xl:max-w-[30rem] @2xl:basis-0">
      {hidden}
      <div className="relative flex min-w-0 flex-1 items-center">
        <label className="contents">
          <span className="sr-only">{label}</span>
          <Icon name="search" size={18} className="pointer-events-none absolute start-3 text-fg-3" />
          <input
            ref={input}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            name={name}
            value={text}
            maxLength={maxLength}
            placeholder={placeholder}
            onChange={(event) => change(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape" && text) { event.preventDefault(); change("", true); } }}
            className="t-body-compact min-h-11 w-full min-w-0 rounded-ctl border border-control-edge bg-surface pe-11 ps-9 text-fg placeholder:text-fg-3 [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
        {text ? (
          <button type="button" onClick={() => { change("", true); input.current?.focus(); }}
            className="absolute end-0 inline-flex size-11 items-center justify-center rounded-ctl text-fg-3 hover:text-fg">
            <Icon name="x" size={16} />
            <span className="sr-only">Очистить поиск</span>
          </button>
        ) : null}
      </div>
    </form>
  );
}
