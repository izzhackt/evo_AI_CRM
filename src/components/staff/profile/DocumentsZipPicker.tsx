"use client";

import { useState } from "react";

import { Icon } from "@/components/icons";
import { QUEUE_CONFIRM, QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type ZipPickerItem = Readonly<{ versionId: string; name: string; filename: string | null }>;

/** Тот же адрес, что разбирает сервер (`createPlatformDocumentZipHandler`): выбранные версии через запятую. */
export function documentsZipHref(versionIds: readonly string[]): string {
  return `/api/v2/document-versions/zip?versions=${versionIds.map(encodeURIComponent).join(",")}`;
}

/**
 * «Скачать ZIP» в документах дела (владелец 18.12, «как можно проще»): кнопка открывает список загруженных файлов,
 * сотрудник отмечает кружочки и скачивает один архив. Каждый файл проходит то же право и журнал, что «Скачать».
 */
export function DocumentsZipPicker({ items, disabled = false }: Readonly<{ items: readonly ZipPickerItem[]; disabled?: boolean }>) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  if (items.length === 0) return null;
  const all = picked.size === items.length;
  const toggle = (id: string) => setPicked((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const chosen = items.filter((item) => picked.has(item.versionId)).map((item) => item.versionId);

  return (
    <>
      <button type="button" className={QUEUE_SECONDARY} disabled={disabled} onClick={() => { setPicked(new Set()); setOpen(true); }} data-testid="v3-documents-zip">
        <Icon name="download" size={16} className="shrink-0" />
        <span>Скачать ZIP</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined} data-testid="v3-documents-zip-dialog">
          <DialogHeader><DialogTitle>Скачать ZIP</DialogTitle></DialogHeader>
          <button type="button" className="justify-self-start t-label text-fg underline underline-offset-4" onClick={() => setPicked(all ? new Set() : new Set(items.map((item) => item.versionId)))}>
            {all ? "Снять все" : "Выбрать все"}
          </button>
          <ul className="-mx-1 grid gap-1">
            {items.map((item) => (
              <li key={item.versionId}>
                <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-ctl px-1 py-1.5 hover:bg-surface-2">
                  <span className="relative grid size-6 shrink-0 place-items-center">
                    <input type="checkbox" checked={picked.has(item.versionId)} onChange={() => toggle(item.versionId)}
                      className="peer size-6 cursor-pointer appearance-none rounded-full border-2 border-control-edge bg-surface checked:border-fg checked:bg-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring" />
                    <Icon name="check" size={14} className="pointer-events-none absolute hidden text-surface peer-checked:block" />
                  </span>
                  <span className="min-w-0">
                    <span className="block t-label text-fg">{item.name}</span>
                    {item.filename ? <span className="block truncate t-meta text-fg-2">{item.filename}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <DialogFooter className="flex-row items-center justify-between">
            <span className="t-label text-fg-2" aria-live="polite">Выбрано: {chosen.length}</span>
            {chosen.length > 0 ? (
              <a href={documentsZipHref(chosen)} download className={QUEUE_CONFIRM} onClick={() => setOpen(false)} data-testid="v3-documents-zip-download">
                <Icon name="download" size={16} className="shrink-0" />
                Скачать
              </a>
            ) : (
              <button type="button" disabled className={QUEUE_CONFIRM}>
                <Icon name="download" size={16} className="shrink-0" />
                Скачать
              </button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
