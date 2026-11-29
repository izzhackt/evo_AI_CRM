"use client";

import type { MouseEvent } from "react";

import { cn } from "@/lib/utils";
import { conversationPrompt, conversationStatusWord, type AiAgentConversationRow } from "@/lib/v3/ai-agents-view";

import { conversationDayGroups } from "./chat-model";

/** Обычное нажатие открывает разговор на месте; Ctrl, ⌘, Shift и средняя кнопка — по ссылке, в новой вкладке. */
const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/**
 * Свои разговоры с агентом по дням — «Сегодня», «Вчера», «Ранее» (холст «Чат C v2»): строка в одну линию, названа первым
 * сообщением; открытый — белый, вес 600 и `aria-current`. Слово состояния — только у идущего («идёт») и неудачного
 * («ошибка», красным): обычный «Готово» не подписывается. Строка — ссылка `?run=` (открывается и в новой вкладке),
 * обычное нажатие открывает разговор без перехода, как прежний список.
 */
export function NextChatGroups({ rows, activeId, now, hrefOf, onSelect }: Readonly<{
  rows: readonly AiAgentConversationRow[];
  activeId: string | null;
  /** Часы сервера: от них считаются «Сегодня» и «Вчера». */
  now: string;
  hrefOf: (runId: string) => string;
  onSelect: (runId: string) => void;
}>) {
  if (rows.length === 0) {
    return <p className="px-3 t-body-compact text-fg-3" data-testid="v3-aia-conversations-empty">Здесь появятся ваши разговоры с агентом.</p>;
  }
  return (
    <div className="flex min-h-0 flex-col" data-testid="v3-aia-conversations">
      {conversationDayGroups(rows, now).map((group, index) => (
        <div key={group.label}>
          <h2 className={cn("px-3 pb-1 t-caption text-fg-3", index === 0 ? "pt-1" : "pt-4")}>{group.label}</h2>
          <ul className="flex flex-col gap-0.5">
            {group.rows.map((row) => {
              const here = row.id === activeId;
              const state = conversationStatusWord(row.status);
              const word = state && (state.tone === "working" || state.tone === "danger") ? state : null;
              return (
                <li key={row.id}>
                  <a
                    href={hrefOf(row.id)}
                    aria-current={here ? "page" : undefined}
                    onClick={(event) => { if (!plainClick(event)) return; event.preventDefault(); onSelect(row.id); }}
                    className={cn(
                      "flex min-h-11 items-center gap-2 rounded-nav px-3 transition-colors motion-reduce:transition-none",
                      here ? "bg-surface t-item text-fg" : "t-body-compact text-fg-2 hover:bg-surface-2 hover:text-fg",
                    )}
                    data-testid="v3-aia-conversation-item"
                    data-state={row.status}
                  >
                    <span className="min-w-0 flex-1 truncate">{conversationPrompt(row)}</span>
                    {word ? (
                      <span className={cn("inline-flex shrink-0 items-center gap-1.5 t-meta", word.tone === "danger" ? "text-danger" : "text-fg-3")}>
                        {word.tone === "working" ? <span aria-hidden="true" className="v3-aia-working-dot" /> : null}
                        {word.word.toLowerCase()}
                      </span>
                    ) : null}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
