"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Длинный текст в две строки; целиком — по «Показать полностью» и в подсказке. Кнопка появляется, только когда текст
 * правда не поместился (это мерит браузер, и при смене ширины — заново).
 */
export function ClampedText({ text, className }: Readonly<{ text: string; className?: string }>) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  useEffect(() => {
    const element = box.current;
    if (!element || open) return;
    const observer = new ResizeObserver(() => setCut(element.scrollHeight > element.clientHeight + 1));
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, open]);

  return (
    <span className={cn("min-w-0", className)}>
      <span id={id} ref={box} title={open ? undefined : text} className={cn("[overflow-wrap:anywhere]", open ? "block" : "line-clamp-2")}>{text}</span>
      {cut || open ? (
        <Button variant="link" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="-ml-1">
          {open ? "Свернуть" : "Показать полностью"}
        </Button>
      ) : null}
    </span>
  );
}
