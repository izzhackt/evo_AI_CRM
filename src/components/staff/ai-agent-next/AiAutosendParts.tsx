"use client";

import { aiAutosendPartState, type AiAutosendJournalPart } from "@/lib/v3/ai-agent-autosend";

const nameOf = (part: AiAutosendJournalPart) => (part.kind === "text" ? "Текст пакета" : part.name ?? "Файл");

/**
 * Что из пакета быстрых ответов ушло вместе с ответом: по строке на часть, в порядке отправки. В «Проверке без отправки»
 * ничего не уходит — видно только, что помощник приложил бы.
 */
export function AiAutosendParts({ parts, shadow }: Readonly<{ parts: readonly AiAutosendJournalPart[]; shadow: boolean }>) {
  if (parts.length === 0) return null;
  return (
    <section aria-label="Пакет" className="grid gap-1.5" data-testid="v3-ai-autosend-parts">
      <p className="t-label text-fg">{shadow ? "Пакет (не отправлялся)" : "Пакет"}</p>
      <ul className="grid gap-1.5">
        {parts.map((part) => {
          const state = aiAutosendPartState(part);
          return (
            <li key={part.index} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 break-words t-body-compact text-fg">
                {nameOf(part)}
                {part.kind === "link" ? <span className="text-fg-3"> · ссылкой</span> : null}
              </span>
              {shadow ? null : (
                <span className={`t-meta ${state.problem ? "text-danger" : "text-fg-3"}`}>
                  {state.reason ? `${state.label} · ${state.reason}` : state.label}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
