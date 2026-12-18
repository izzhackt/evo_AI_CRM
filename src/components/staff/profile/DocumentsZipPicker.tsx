"use client";

import { useState } from "react";

import { Icon } from "@/components/icons";
import { QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export type ZipPickerItem = Readonly<{
  id: string;
  /** Версия, которую можно скачать; `null` - файла нет или сервер его пока не отдаёт: в окне строки нет. */
  versionId: string | null;
  name: string;
  filename: string | null;
  /** Слово статуса из `documentStatusChip`; null - не рисуется. */
  status: string | null;
  /** Документ принят: для быстрого выбора «Только принятые». */
  accepted: boolean;
}>;
export type ZipPickerGroup = Readonly<{ title: string; items: readonly ZipPickerItem[] }>;
type ReadyItem = ZipPickerItem & Readonly<{ versionId: string; group: string }>;

/** Тот же адрес, что разбирает сервер (`createPlatformDocumentZipHandler`): выбранные версии через запятую. */
export function documentsZipHref(versionIds: readonly string[]): string {
  return `/api/v2/document-versions/zip?versions=${versionIds.map(encodeURIComponent).join(",")}`;
}

function fileKind(filename: string | null): string | null {
  const extension = filename?.split(".").pop()?.toUpperCase() ?? "";
  if (extension === "JPEG") return "JPG";
  return /^[A-Z0-9]{2,4}$/u.test(extension) ? extension : null;
}

const sameSet = (a: ReadonlySet<string>, b: readonly string[]) => a.size === b.length && b.every((id) => a.has(id));

/**
 * «Скачать ZIP» в документах дела (владелец 18.12, вариант «окно по центру»). Сверху быстрый выбор: все,
 * только принятые, по группе; ниже список загруженных файлов с кружочками; внизу «Выбрано N» и «Скачать ZIP».
 * Каждый файл проходит то же право и тот же журнал, что «Скачать» в строке.
 */
export function DocumentsZipPicker({ groups, disabled = false }: Readonly<{ groups: readonly ZipPickerGroup[]; disabled?: boolean }>) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const ready: ReadyItem[] = groups.flatMap((group) => group.items.flatMap((item) => (
    item.versionId ? [{ ...item, versionId: item.versionId, group: group.title }] : []
  )));
  if (ready.length === 0) return null;
  const all = ready.map((item) => item.versionId);
  const accepted = ready.filter((item) => item.accepted).map((item) => item.versionId);
  const presets = [
    { label: "Все", ids: all },
    ...(accepted.length > 0 && accepted.length < all.length ? [{ label: "Только принятые", ids: accepted }] : []),
    ...(groups.length > 1 ? groups.flatMap((group) => {
      const ids = ready.filter((item) => item.group === group.title).map((item) => item.versionId);
      return ids.length > 0 ? [{ label: group.title, ids }] : [];
    }) : []),
  ];
  const chosen = all.filter((id) => picked.has(id));
  const toggle = (id: string) => setPicked((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <>
      <button type="button" className={QUEUE_SECONDARY} disabled={disabled} onClick={() => { setPicked(new Set(all)); setOpen(true); }} data-testid="v3-documents-zip">
        <Icon name="download" size={16} className="shrink-0" />
        <span>Скачать ZIP</span>
        <span className="rounded-full bg-surface-2 px-1.5 t-caption tabular-nums text-fg-2">{all.length}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-w-xl flex-col gap-0 overflow-hidden p-0" data-testid="v3-documents-zip-dialog">
          <div className="px-6 pt-6">
            <DialogTitle className="t-record-title">Скачать архив</DialogTitle>
            <DialogDescription className="sr-only">Отметьте файлы: они скачаются одним архивом.</DialogDescription>
          </div>
          {presets.length > 1 ? (
            <div className="flex flex-wrap gap-2 border-b border-border px-6 py-4" role="group" aria-label="Быстрый выбор">
              {presets.map((preset) => {
                const on = sameSet(picked, preset.ids);
                return (
                  <button key={preset.label} type="button" aria-pressed={on} onClick={() => setPicked(new Set(preset.ids))}
                    className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 t-label ${on ? "border-fg bg-fg text-surface" : "border-border bg-surface text-fg hover:border-control-edge"}`}>
                    {preset.label}
                    <span className={`tabular-nums ${on ? "text-surface" : "text-fg-3"}`}>{preset.ids.length}</span>
                  </button>
                );
              })}
            </div>
          ) : <div className="border-b border-border pt-4" />}
          <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-2" aria-label="Файлы" tabIndex={0}>
            {ready.map((item) => {
              const on = picked.has(item.versionId);
              const kind = fileKind(item.filename);
              return (
                <li key={item.id}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-ctl px-3 py-2 hover:bg-surface-2">
                    <span className="relative grid size-6 shrink-0 place-items-center">
                      <input type="checkbox" checked={on} onChange={() => toggle(item.versionId)}
                        className="peer size-6 cursor-pointer appearance-none rounded-full border-2 border-control-edge bg-surface checked:border-fg checked:bg-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring" />
                      <Icon name="check" size={14} className="pointer-events-none absolute hidden text-surface peer-checked:block" />
                    </span>
                    <span className="min-w-0 flex-1 truncate t-label text-fg" title={item.filename ?? undefined}>{item.name}</span>
                    {kind ? <span className="hidden w-11 shrink-0 text-[11px] font-bold text-fg-3 sm:block">{kind}</span> : null}
                    {item.status ? <span className="shrink-0 t-meta text-fg-3">{item.status}</span> : null}
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center gap-3 border-t border-border px-6 py-4">
            <span className="flex-1 t-label text-fg" aria-live="polite">Выбрано {chosen.length}</span>
            <button type="button" className="hidden min-h-11 rounded-ctl px-3 t-label text-fg-2 hover:text-fg sm:block" onClick={() => setOpen(false)}>Отмена</button>
            {chosen.length > 0 ? (
              <a href={documentsZipHref(chosen)} download onClick={() => setOpen(false)} data-testid="v3-documents-zip-download"
                className="v3-raised inline-flex min-h-11 items-center gap-2 rounded-ctl bg-accent px-5 t-label text-on-accent hover:bg-accent-2">
                <Icon name="download" size={16} className="shrink-0" />
                Скачать ZIP
              </a>
            ) : (
              <button type="button" disabled className="min-h-11 rounded-ctl bg-surface-2 px-5 t-label text-fg-3">Скачать ZIP</button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
