"use client";

import { useState } from "react";

import { SectionTabs } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  QUICK_REPLY_VERSION_LABELS, quickRepliesHref, quickReplySizeLabel, quickReplyVersionNote, type QuickReplyEntry, type QuickReplyVersion,
} from "@/lib/v3/quick-replies-editor";
import { previewLine } from "@/lib/v3/quick-replies";
import { QuickReplyEditor, type QuickReplyDraft } from "./QuickReplyEditor";

const VERSIONS: readonly QuickReplyVersion[] = ["own", "common"];

/**
 * Список ответов и панель редактора. В WhatsApp эти ответы находит «/» по названию. У отдела продаж две вкладки: своя версия и
 * общая (владелец 28.12.2026); у кого своей нет, видит только общую.
 */
export function QuickRepliesScreen({ entries, canEdit, version, hasOwn, started }: Readonly<{
  entries: readonly QuickReplyEntry[] | null;
  canEdit: boolean;
  /** Чьи ответы на экране — их и меняют все кнопки. */
  version: QuickReplyVersion;
  hasOwn: boolean;
  /** Своя версия уже отделилась от общей. */
  started: boolean;
}>) {
  const [draft, setDraft] = useState<QuickReplyDraft | null>(null);
  if (!entries) return <p role="alert" className="t-body text-danger">Не удалось загрузить ответы. Обновите страницу.</p>;
  return (
    <>
      {hasOwn ? (
        <SectionTabs label="Версия ответов" className="mb-3" value={version}
          tabs={VERSIONS.map((key) => ({ key, label: QUICK_REPLY_VERSION_LABELS[key], href: quickRepliesHref(key) }))} />
      ) : null}
      <p className="mb-4 t-body-compact text-fg-2" data-testid="quick-replies-version-note">{quickReplyVersionNote(version, started)}</p>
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
      {draft ? <QuickReplyEditor key={draft.entry?.id ?? draft.kind} draft={draft} version={version} onClose={() => setDraft(null)} /> : null}
    </>
  );
}
