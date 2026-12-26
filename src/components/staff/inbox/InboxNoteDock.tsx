"use client";

import { useState } from "react";

import { LeadNoteComposer } from "@/components/staff/profile/LeadNoteComposer";

/** «Заметка» под лентой чата, как «Примечание» в amoCRM: то же действие, что у заметки на карточке лида. */
export function InboxNoteDock({ leadId, requestId }: Readonly<{ leadId: string; requestId: string }>) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shrink-0 border-t border-border bg-surface px-4 py-1" data-testid="v3-inbox-note-dock">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-11 items-center t-label text-fg underline decoration-fg-3 underline-offset-4 hover:decoration-fg"
      >
        {open ? "Скрыть заметку" : "Добавить заметку"}
      </button>
      {open ? <div className="pb-2"><LeadNoteComposer subject={{ leadId, studentCaseId: null }} requestId={requestId} /></div> : null}
    </div>
  );
}
