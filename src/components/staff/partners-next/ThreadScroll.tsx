"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import { cn } from "@/lib/utils";

/** Прокручиваемая лента: открывается на последнем сообщении и возвращается к нему, когда пришло новое. Открыли поле ответа — лента стала ниже, но последнее сообщение остаётся на виду. */
export function ThreadScroll({ count, compact, children }: Readonly<{ count: number; /** Под лентой ждёт письмо. */ compact: boolean; children: React.ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [count]);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    let atEnd = true;
    const remember = () => { atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 8; };
    const observer = new ResizeObserver(() => { if (atEnd) box.scrollTop = box.scrollHeight; });
    box.addEventListener("scroll", remember, { passive: true });
    observer.observe(box);
    return () => { box.removeEventListener("scroll", remember); observer.disconnect(); };
  }, []);
  return (
    <div ref={ref} role="region" aria-label="Лента переписки" tabIndex={0} className={cn("flex-1 overflow-y-auto focus-visible:-outline-offset-2!", compact ? "min-h-16" : "min-h-40")}>
      {children}
    </div>
  );
}
