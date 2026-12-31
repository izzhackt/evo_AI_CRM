"use client";

import { useLayoutEffect, useRef } from "react";

/** Прокручиваемая лента: открывается на последнем сообщении и возвращается к нему, когда пришло новое. */
export function ThreadScroll({ count, children }: Readonly<{ count: number; children: React.ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [count]);
  return (
    <div ref={ref} role="region" aria-label="Лента переписки" tabIndex={0} className="min-h-40 flex-1 overflow-y-auto focus-visible:-outline-offset-2!">
      {children}
    </div>
  );
}
