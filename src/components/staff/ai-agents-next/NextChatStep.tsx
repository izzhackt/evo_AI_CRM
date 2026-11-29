"use client";

import { useEffect, useRef, useState } from "react";

import { elapsedClock } from "@/lib/v3/ai-agents-view";

import type { HubGlyph } from "./hub-model";
import { NextChatTile } from "./NextChatTile";

/** Кольцо ожидания: дорожка цветом рамки, дуга — вторым текстом; без движения — неподвижная дуга. */
function Spinner() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" strokeWidth={2.5} strokeLinecap="round" className="size-4 shrink-0 motion-safe:animate-spin">
      <circle cx="12" cy="12" r="9" className="stroke-border" />
      <path d="M12 3a9 9 0 0 1 9 9" className="stroke-fg-2" />
    </svg>
  );
}

/**
 * Одна тихая строка хода работы под лентой (холст «Чат C v2»): шаг агента из настоящих событий запуска — «Смотрит заявки…»
 * (`runningToolWord`), без шага — прежнее «Думает…», и время с последнего сообщения сотрудника, раз в секунду. Сама строка
 * не «живой регион» (иначе читалка зачитывала бы секунды) — о ходе вслух говорит общая строка `Console`. Время считается
 * только в браузере: в серверной разметке его нет, чтобы разметка не расходилась при гидратации.
 */
export function NextChatStep({ glyph, agentTitle, word, since }: Readonly<{ glyph: HubGlyph; agentTitle: string; word: string | null; since: () => number }>) {
  const [elapsed, setElapsed] = useState<number | null>(null);
  // Начало работы читается на каждом тике у свежей `since`: у разговора, открытого посреди продолжения,
  // последнее сообщение сотрудника становится известно только после первого опроса, а не при монтировании.
  const sinceRef = useRef(since);
  useEffect(() => { sinceRef.current = since; });
  useEffect(() => {
    const tick = () => setElapsed(Math.max(0, Date.now() - sinceRef.current()));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <NextChatTile glyph={glyph} className="max-md:hidden" />
      <p className="flex min-h-7 min-w-0 items-center gap-2.5 t-body-compact text-fg-3" data-testid="v3-aia-progress">
        <Spinner />
        <span className="min-w-0" data-testid="v3-aia-working"><span className="sr-only">{agentTitle} работает: </span>{word ? `${word}…` : "Думает…"}</span>
        {elapsed !== null ? <span className="shrink-0 tabular-nums">· {elapsedClock(elapsed)}</span> : null}
      </p>
    </>
  );
}
