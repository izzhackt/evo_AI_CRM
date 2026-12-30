"use client";

import { Slash } from "lucide-react";
import { useEffect, useRef } from "react";

import { Badge } from "@/components/ui/badge";
import { previewLine, type QuickReply } from "@/lib/v3/quick-replies";

export const quickReplyOptionId = (listId: string, index: number) => `${listId}-option-${index}`;

/**
 * Список «/» над полем ответа. Список и подсказки — по мотивам «Slash Menu» (chatcn, 21st.dev/@aadixc0de/components/slash-menu):
 * фокус остаётся в поле, строки выбирает клавиатура поля через `aria-activedescendant`, движения нет.
 * Своя тема chatcn не берётся: цвета и шрифты — токены CRM.
 */
export function QuickReplyMenu({ listId, items, activeIndex, message, onPick, onHover }: Readonly<{
  listId: string;
  items: readonly QuickReply[];
  activeIndex: number;
  /** Пустое состояние или загрузка: строки не рисуются. */
  message: string | null;
  onPick: (reply: QuickReply) => void;
  onHover: (index: number) => void;
}>) {
  const active = useRef<HTMLLIElement | null>(null);
  useEffect(() => { active.current?.scrollIntoView?.({ block: "nearest" }); }, [activeIndex, items]);

  return (
    <div
      data-testid="v3-inbox-quick-replies"
      // Фокус не уходит из поля: нажатие мышью выбирает строку, а не снимает курсор.
      onMouseDown={(event) => event.preventDefault()}
      className="absolute inset-x-3 bottom-full z-20 mb-1 overflow-hidden rounded-card border border-border bg-surface shadow-evo-lg @2xl:inset-x-4 @2xl:max-w-lg"
    >
      {message ? (
        <p role="status" className="flex items-start gap-2 px-3 py-2.5 t-body-compact text-fg-2">
          <Slash size={16} aria-hidden className="mt-0.5 shrink-0" />
          {message}
        </p>
      ) : (
        <>
        <p role="status" className="sr-only">{items[activeIndex] ? `${items[activeIndex].title}, ${activeIndex + 1} из ${items.length}` : ""}</p>
        <ul id={listId} role="listbox" aria-label="Быстрые ответы" className="max-h-[min(16rem,40dvh)] overflow-y-auto p-1">
          {items.map((reply, index) => (
            <li
              key={reply.id}
              id={quickReplyOptionId(listId, index)}
              ref={index === activeIndex ? active : undefined}
              role="option"
              aria-selected={index === activeIndex}
              className={`cursor-pointer rounded-ctl px-2.5 py-1.5 ${index === activeIndex ? "bg-accent-weak" : ""}`}
              onClick={() => onPick(reply)}
              onMouseMove={() => { if (index !== activeIndex) onHover(index); }}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className={`min-w-0 flex-1 truncate t-body text-fg ${index === activeIndex ? "font-semibold" : ""}`}>{reply.title}</span>
                {reply.summary ? <Badge variant="outline">{reply.summary}</Badge> : null}
              </span>
              {reply.body ? <span className="block truncate t-meta text-fg-2">{previewLine(reply.body)}</span> : null}
            </li>
          ))}
        </ul>
        </>
      )}
    </div>
  );
}
