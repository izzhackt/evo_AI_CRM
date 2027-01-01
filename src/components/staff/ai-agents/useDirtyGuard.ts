"use client";

import { useEffect } from "react";

const CONFIRM_TEXT = "Есть несохранённые изменения. Перейти без сохранения?";

/**
 * Щелчки, на которые уже ответили «Перейти»: при нескольких правленых черновиках охранников
 * несколько, и второй переспрашивал бы о том же переходе.
 */
const confirmed = new WeakSet<Event>();

/**
 * Охрана несохранённых правок (инструкция, настройки, текст черновика): закрытие
 * вкладки браузера и переход по ссылке на другую страницу спрашивают подтверждение,
 * пока `dirty`. Набранное лежит только в памяти — ни в `localStorage`, ни в
 * сессии. Ссылка на тот же адрес, новая вкладка, якорь и `tel:`/`mailto:` не
 * прерываются. Им же пользуется карточка лида, со своим вопросом (`question`).
 */
export function useDirtyGuard(dirty: boolean, question: string = CONFIRM_TEXT): void {
  useEffect(() => {
    if (!dirty) return undefined;
    // `tel:` и `mailto:` открывают другую программу, а страница остаётся, но Chromium всё равно зовёт `beforeunload`
    // прямо во время щелчка — такой вызов пропускаем.
    let external = false;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (external) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const leave = (event: MouseEvent) => {
      if (confirmed.has(event) || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      if (/^(?:tel|mailto):$/u.test(link.protocol)) {
        external = true;
        window.setTimeout(() => { external = false; }, 0);
        return;
      }
      if (link.getAttribute("href")?.startsWith("#")) return;
      if (link.href.split("#")[0] === window.location.href.split("#")[0]) return;
      if (window.confirm(question)) {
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
  }, [dirty, question]);
}
