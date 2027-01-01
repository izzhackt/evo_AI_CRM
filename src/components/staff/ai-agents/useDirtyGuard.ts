"use client";

import { useEffect } from "react";

/** Тот же вопрос задают переходы, которые делает код, а не ссылка. */
export const LEAVE_CONFIRM = "Есть несохранённые изменения. Перейти без сохранения?";

/**
 * Щелчки, на которые уже ответили «Перейти»: при нескольких правленых черновиках охранников
 * несколько, и второй переспрашивал бы о том же переходе.
 */
const confirmed = new WeakSet<Event>();

/**
 * Охрана несохранённых правок (инструкция, настройки, текст черновика): закрытие
 * вкладки браузера и переход по ссылке на другую страницу спрашивают подтверждение,
 * пока `dirty`. Набранное лежит только в памяти — ни в `localStorage`, ни в
 * сессии. Не прерываются ссылка на тот же адрес, новая вкладка, якорь, ссылка в другую
 * программу (`mailto:`, `tel:`) и ссылка с `data-keeps-input`: переход внутри экрана, на котором поле остаётся.
 */
export function useDirtyGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return undefined;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const leave = (event: MouseEvent) => {
      if (confirmed.has(event) || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.hasAttribute("download") || link.hasAttribute("data-keeps-input") || (link.target && link.target !== "_self")) return;
      if (link.getAttribute("href")?.startsWith("#")) return;
      if (!/^https?:$/.test(link.protocol)) return;
      if (link.href.split("#")[0] === window.location.href.split("#")[0]) return;
      if (window.confirm(LEAVE_CONFIRM)) {
        confirmed.add(event);
      } else {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", leave, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", leave, true);
    };
  }, [dirty]);
}
