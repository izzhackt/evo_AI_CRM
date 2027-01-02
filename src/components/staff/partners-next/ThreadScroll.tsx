"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import { cn } from "@/lib/utils";

/**
 * Прокручиваемая лента: открывается на последнем сообщении и возвращается к нему, когда пришло новое. Добавились ранние —
 * человек остаётся там, где читал. Открыли поле ответа — лента стала ниже, но последнее сообщение остаётся на виду.
 * `relative` держит внутри ленты подписи `sr-only` (они `absolute`): без него они растягивали страницу на всю длину переписки.
 */
export function ThreadScroll({ count, newest, compact, children }: Readonly<{
  count: number; /** Id последнего сообщения. */ newest: string; /** Под лентой ждёт письмо. */ compact: boolean; children: React.ReactNode;
}>) {
  const ref = useRef<HTMLDivElement>(null);
  // Что было последним и сколько ленты оставалось ниже верхней кромки.
  const held = useRef({ newest: "", fromBottom: 0 });
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const earlier = held.current.newest === newest;
    box.scrollTop = earlier ? box.scrollHeight - held.current.fromBottom : box.scrollHeight;
    held.current = { newest, fromBottom: box.scrollHeight - box.scrollTop };
    // Кнопка «Показать раньше» исчезает, когда показано всё: фокус остаётся в ленте.
    if (earlier && document.activeElement === document.body) box.focus({ preventScroll: true });
  }, [count, newest]);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    let atEnd = true;
    const remember = () => {
      held.current.fromBottom = box.scrollHeight - box.scrollTop;
      atEnd = held.current.fromBottom - box.clientHeight < 8;
    };
    const observer = new ResizeObserver(() => { if (atEnd) box.scrollTop = box.scrollHeight; });
    box.addEventListener("scroll", remember, { passive: true });
    observer.observe(box);
    return () => { box.removeEventListener("scroll", remember); observer.disconnect(); };
  }, []);
  return (
    <div ref={ref} role="region" aria-label="Лента переписки" tabIndex={0} className={cn("relative flex-1 overflow-y-auto focus-visible:-outline-offset-2!", compact ? "min-h-16" : "min-h-40")}>
      {children}
    </div>
  );
}
