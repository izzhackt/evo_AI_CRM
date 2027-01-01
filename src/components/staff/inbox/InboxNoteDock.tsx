"use client";

import { useEffect, useRef } from "react";

import { LeadNoteComposer } from "@/components/staff/profile/LeadNoteComposer";

/**
 * «Заметка» чата, как «Примечание» в amoCRM: то же действие, что у заметки на карточке лида. Кнопка стоит в строке ответа
 * (владелец 26.12.2026: «simple and better»), а там, где отвечать нельзя, — отдельной строкой. Поле заметки открывается
 * над ответом на сером фоне, как сами заметки, чтобы его не спутать с сообщением клиенту.
 */
export function InboxNoteToggle({ open, onToggle }: Readonly<{ open: boolean; onToggle: () => void }>) {
  return (
    <button
      type="button"
      aria-expanded={open}
      title="Заметка по лиду: клиент её не увидит"
      onClick={onToggle}
      className="inline-flex h-11 shrink-0 items-center rounded-ctl px-2 t-label text-fg-2 hover:bg-surface-2 hover:text-fg aria-expanded:bg-surface-2 aria-expanded:text-fg"
    >
      Заметка
    </button>
  );
}

export function InboxNotePanel({ leadId, requestId, guardLeave = false }: Readonly<{ leadId: string; requestId: string; guardLeave?: boolean }>) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.querySelector("textarea")?.focus(); }, []);
  return (
    <div ref={panel} className="shrink-0 border-t border-border bg-surface-2 px-3 pt-2 @2xl:px-4" data-testid="v3-inbox-note-panel">
      <LeadNoteComposer subject={{ leadId, studentCaseId: null }} requestId={requestId} guardLeave={guardLeave} />
    </div>
  );
}
