"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { quickReplySizeLabel, type QuickReplyEntry } from "@/lib/v3/quick-replies-editor";
import { previewLine } from "@/lib/v3/quick-replies";
import { QuickReplyEditor, type QuickReplyDraft } from "./QuickReplyEditor";

/** Список ответов и панель редактора. В WhatsApp эти ответы находит «/» по названию. */
export function QuickRepliesScreen({ entries, canEdit }: Readonly<{ entries: readonly QuickReplyEntry[] | null; canEdit: boolean }>) {
  const [draft, setDraft] = useState<QuickReplyDraft | null>(null);
  if (!entries) return <p role="alert" className="t-body text-danger">Не удалось загрузить ответы. Обновите страницу.</p>;
  return (
    <>
      {canEdit ? (
        <div className="mb-4 flex flex-wrap gap-2">
          <Button type="button" onClick={() => setDraft({ kind: "text", entry: null })}>Добавить текст</Button>
          <Button type="button" variant="outline" onClick={() => setDraft({ kind: "pdf", entry: null })}>Загрузить PDF</Button>
        </div>
      ) : null}
      {entries.length === 0 ? (
        <p className="t-body text-fg-3">Пока пусто. Добавьте текст или PDF — в WhatsApp их найдёт «/».</p>
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface">
          {entries.map((entry) => (
            <li key={entry.id}>
              <button type="button" disabled={!canEdit} onClick={() => setDraft({ kind: entry.kind, entry } as QuickReplyDraft)}
                className="flex min-h-14 w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2 disabled:hover:bg-transparent">
                <span className="min-w-0 flex-1">
                  <span className="block truncate t-label text-fg">{entry.title}</span>
                  <span className="block truncate t-meta text-fg-3">
                    {entry.kind === "text" ? previewLine(entry.body) : quickReplySizeLabel(entry.byteSize)}
                  </span>
                </span>
                {entry.kind === "pdf" && !entry.sendable ? <span className="t-meta text-danger">Не отправится</span> : null}
                {entry.kind === "pdf" ? <Badge variant="outline">PDF</Badge> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {draft ? <QuickReplyEditor key={draft.entry?.id ?? draft.kind} draft={draft} onClose={() => setDraft(null)} /> : null}
    </>
  );
}
