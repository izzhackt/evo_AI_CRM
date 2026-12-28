"use client";

import { useRef, useState } from "react";

import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

/** Окна «Базы знаний»: создать, переименовать, переместить, привязать к делу, три выгрузки, перенос локальной базы и дерево папок. */
export type LibraryWindow = "folder" | "page" | "rename" | "move" | "assign" | "export" | "export-place" | "export-all" | "import" | "tree";

/**
 * Открыто одно окно за раз; `subject` — материалы, о которых оно (выбранные или один из меню «⋯»). Фокус после закрытия возвращается на
 * кнопку, с которой окно открыли: пункт меню к этому времени уже скрыт. Кнопки больше нет (материал ушёл из списка) — на поиск.
 */
export function useLibraryWindows() {
  const [current, setCurrent] = useState<LibraryWindow | null>(null);
  const [subject, setSubject] = useState<readonly KnowledgeItem[]>([]);
  const opener = useRef<HTMLElement | null>(null);
  return {
    current, subject, setSubject,
    open(next: LibraryWindow, from: HTMLElement | null, items: readonly KnowledgeItem[] = []) {
      opener.current = from;
      setSubject(items);
      setCurrent(next);
    },
    close: () => setCurrent(null),
    returnFocus() {
      const target = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('[aria-label="Поиск по базе знаний"]');
      target?.focus();
    },
  };
}

export type LibraryWindows = ReturnType<typeof useLibraryWindows>;
