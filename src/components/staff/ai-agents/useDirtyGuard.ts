"use client";

import { useEffect } from "react";

/** Тот же вопрос задают переходы, которые делает код, а не ссылка. */
export const LEAVE_CONFIRM = "Есть несохранённые изменения. Перейти без сохранения?";

/**
 * Щелчки и возвраты «Назад», на которые уже ответили «Перейти»: при нескольких правленых черновиках охранников
 * несколько, и второй переспрашивал бы о том же переходе.
 */
const confirmed = new WeakSet<Event>();

/** Охранники, у которых сейчас есть правки: по ним спрашивает `mayLeave`. */
const active = new Set<Readonly<{ question: string }>>();

/**
 * Спросить перед переходом из кода (`router.push` из поиска или уведомлений): такой переход не виден ни щелчком по
 * ссылке, ни возвратом «Назад». Без правок — сразу да.
 */
export function mayLeave(): boolean {
  const [first] = active;
  return first === undefined || window.confirm(first.question);
}

/**
 * Охрана несохранённых правок (инструкция, настройки, текст черновика): закрытие
 * вкладки браузера, переход по ссылке на другую страницу и «Назад»/«Вперёд» спрашивают подтверждение,
 * пока `dirty`. Набранное лежит только в памяти — ни в `localStorage`, ни в
 * сессии. Не прерываются ссылка на тот же адрес, новая вкладка, якорь, ссылка в другую программу (`mailto:`, `tel:`),
 * ссылка, открывающая окно на этой же странице (`data-opens-here`), и ссылка с `data-keeps-input`: переход внутри
 * экрана, на котором поле остаётся. Им же пользуется карточка лида, со своим вопросом (`question`).
 */
export function useDirtyGuard(dirty: boolean, question: string = LEAVE_CONFIRM): void {
  useEffect(() => {
    if (!dirty) return undefined;
    const guard = { question };
    active.add(guard);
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
      if (!link || link.hasAttribute("download") || link.hasAttribute("data-keeps-input") || link.hasAttribute("data-opens-here")
        || (link.target && link.target !== "_self")) return;
      if (/^(?:tel|mailto):$/u.test(link.protocol)) {
        external = true;
        window.setTimeout(() => { external = false; }, 0);
        return;
      }
      if (link.getAttribute("href")?.startsWith("#")) return;
      if (!/^https?:$/.test(link.protocol)) return;
      if (link.href.split("#")[0] === window.location.href.split("#")[0]) return;
      if (window.confirm(question)) {
        confirmed.add(event);
      } else {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    // «Назад» и «Вперёд»: отменяем переход до того, как Next сменит страницу (Navigation API). `popstate` для этого
    // не годится: слушатель Next подписан раньше и уже успевает уйти. Второе «Назад» подряд без нового щелчка или
    // ввода браузер отменить не даёт — это его защита от «ловушки».
    const traversals = (window as Window & { navigation?: EventTarget }).navigation;
    const traverse = (event: Event) => {
      const move = event as Event & { navigationType?: string; destination?: { url: string } };
      if (move.navigationType !== "traverse" || !event.cancelable || event.defaultPrevented || confirmed.has(event)) return;
      if (move.destination?.url.split("#")[0] === window.location.href.split("#")[0]) return;
      if (window.confirm(question)) {
        confirmed.add(event);
      } else {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", leave, true);
    traversals?.addEventListener("navigate", traverse);
    return () => {
      active.delete(guard);
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", leave, true);
      traversals?.removeEventListener("navigate", traverse);
    };
  }, [dirty, question]);
}
