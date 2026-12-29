"use client";

import { useEffect, useRef, type RefObject } from "react";

import { isRendered, queueFocusAfterRemoval } from "../../queue/queue-navigation";

/**
 * Кнопка, на которой стоял фокус, пропала вместе со строкой («Перенести на завтра», «Вернуть», сохранённый результат): клавиатура
 * продолжает с соседней строки, а в опустевшей стопке — с её названия, не с начала страницы. Строка только переехала (в «Позже» — к
 * завтрашним) — фокус остаётся на ней. Прокрутка не двигается; если человек уже занялся другим, фокус у него не отбираем.
 */
export function useKeepRowFocus(keys: readonly string[], title: RefObject<HTMLElement | null>) {
  const held = useRef<Readonly<{ key: string; element: Element }> | null>(null);
  const shown = useRef(keys);
  // Слушатель один на всё время: подписка заново на каждой отрисовке пропускала бы фокус, который «Отменить» берёт в тот же миг.
  useEffect(() => {
    const remember = ({ target }: FocusEvent) => {
      const element = target instanceof Element ? target : null;
      const key = element?.closest<HTMLElement>("[data-queue-row]")?.dataset.queueRow;
      held.current = element && key ? { key, element } : null;
    };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, []);
  useEffect(() => {
    const before = shown.current;
    shown.current = keys;
    const last = held.current;
    if (!last || last.element.isConnected || document.activeElement !== document.body) return;
    held.current = null;
    const next = keys.includes(last.key) ? last.key : queueFocusAfterRemoval(before, last.key, new Set(before.filter((key) => !keys.includes(key))));
    const row = [...document.querySelectorAll<HTMLElement>("[data-queue-row]")].find((element) => element.dataset.queueRow === next && isRendered(element));
    (row?.querySelector<HTMLElement>("[data-queue-open]") ?? title.current)?.focus({ preventScroll: true });
  });
}
