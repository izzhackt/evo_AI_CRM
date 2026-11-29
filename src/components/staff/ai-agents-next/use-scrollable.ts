"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * Ряд с горизонтальной прокруткой (плитки агентов и примеры поручений на телефоне): фокус клавиатуры (`tabIndex`) и имя нужны
 * ему, только пока он правда прокручивается — иначе лишняя остановка Tab с рамкой вокруг всего ряда. `deps` — то, от чего
 * меняется содержимое ряда (другой агент — другие примеры); ширину окна ловит `ResizeObserver`.
 */
export function useScrollable<T extends HTMLElement>(deps: string): readonly [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const check = () => setScrolls(element.scrollWidth > element.clientWidth + 1);
    check();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [deps]);
  return [ref, scrolls] as const;
}
