"use client";

import { useState } from "react";

import { GuardedBody, useSheetGuard } from "@/components/staff/admin-next/SheetGuard";
import { sheetEscape } from "@/components/staff/panel/sheet-escape";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { QUICK_REPLY_BODY_LIMIT } from "@/lib/v3/quick-replies";
import {
  QUICK_REPLY_TITLE_LIMIT, QUICK_REPLY_VERSION_LABELS, quickReplyPdfProblem, quickReplyTitleFromFileName, type QuickReplyEntry, type QuickReplyVersion,
} from "@/lib/v3/quick-replies-editor";
import { useQuickReplySave } from "./useQuickReplySave";

export type QuickReplyDraft =
  | Readonly<{ kind: "text"; entry: Extract<QuickReplyEntry, { kind: "text" }> | null }>
  | Readonly<{ kind: "pdf"; entry: Extract<QuickReplyEntry, { kind: "pdf" }> | null }>;

/** Один ответ выбранной версии (она названа в заголовке): название и текст либо PDF. «Убрать» уносит в архив и спрашивает второй раз. */
export function QuickReplyEditor({ draft, version, onClose }: Readonly<{ draft: QuickReplyDraft; version: QuickReplyVersion; onClose: () => void }>) {
  const { kind, entry } = draft;
  const [title, setTitle] = useState(entry?.title ?? "");
  const [body, setBody] = useState(draft.kind === "text" ? draft.entry?.body ?? "" : "");
  const [file, setFile] = useState<File | null>(null);
  const [removing, setRemoving] = useState(false);
  const { busy, error, save, archive, changed } = useQuickReplySave(version, onClose);
  // Esc, щелчок мимо и крестик над несохранённой правкой спрашивают; пока идёт сохранение, панель не закрывается.
  const guard = useSheetGuard();
  const problem = file ? quickReplyPdfProblem(file) : null;
  const complete = title.trim() !== "" && (kind === "text" ? body.trim() !== "" && body.length <= QUICK_REPLY_BODY_LIMIT : entry !== null || file !== null);
  const heading = kind === "text" ? (entry ? "Текст" : "Новый текст") : (entry ? "PDF" : "Новый PDF");

  return (
    <Sheet open onOpenChange={(open) => { if (!open && guard.allowClose(busy)) onClose(); }}>
      <SheetContent aria-describedby={undefined} onEscapeKeyDown={sheetEscape}>
        {/* tabIndex: сюда `sheetEscape` уводит курсор из поля первой Esc. */}
        <SheetHeader><SheetTitle tabIndex={-1}>{heading} · {QUICK_REPLY_VERSION_LABELS[version].toLowerCase()}</SheetTitle></SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4"><GuardedBody guard={guard}><form id="quick-reply-form" className="flex flex-col gap-4"
          onSubmit={(event) => { event.preventDefault(); if (complete && !problem) void save({ kind, entry, title: title.trim(), body, file }); }}>
          {kind === "pdf" ? (
            <label className="block t-label text-fg">{entry ? "Заменить файл" : "Файл PDF до 10 МБ"}
              <Input type="file" accept="application/pdf,.pdf" className="mt-1 py-2" onChange={(event) => {
                const next = event.target.files?.[0] ?? null;
                setFile(next);
                changed();
                if (next && !title.trim()) setTitle(quickReplyTitleFromFileName(next.name));
              }} />
            </label>
          ) : null}
          {problem ? <p role="alert" className="t-meta text-danger">{problem}</p> : null}
          <label className="block t-label text-fg">Название
            <Input value={title} maxLength={QUICK_REPLY_TITLE_LIMIT} className="mt-1" placeholder={kind === "pdf" ? "Страна и университет" : undefined}
              onChange={(event) => { setTitle(event.target.value); changed(); }} />
          </label>
          {kind === "text" ? (
            <label className="block t-label text-fg">Текст
              <Textarea value={body} rows={10} maxLength={QUICK_REPLY_BODY_LIMIT} className="mt-1"
                onChange={(event) => { setBody(event.target.value); changed(); }} />
            </label>
          ) : null}
          {kind === "pdf" && entry ? (
            <a className="t-body text-accent-text underline underline-offset-4" target="_blank" rel="noreferrer" href={`/api/v3/quick-replies/files/${entry.id}`}>Открыть PDF</a>
          ) : null}
          {error ? <p role="alert" className="t-body text-danger">{error}</p> : null}
        </form></GuardedBody></div>
        <SheetFooter>
          {entry ? (
            <Button type="button" variant="destructive" disabled={busy} className="sm:mr-auto"
              onClick={() => { if (removing) void archive(entry); else setRemoving(true); }}>
              {removing ? "Точно убрать?" : "Убрать"}
            </Button>
          ) : null}
          <Button type="submit" form="quick-reply-form" disabled={busy || !complete || problem !== null}>{busy ? "Сохраняем…" : "Сохранить"}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
