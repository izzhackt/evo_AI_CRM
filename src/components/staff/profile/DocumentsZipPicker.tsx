"use client";

import { useState } from "react";

import { Icon } from "@/components/icons";
import { StatusChip, type StatusChipTone } from "@/components/staff/blocks/StatusChip";
import { QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export type ZipPickerItem = Readonly<{
  id: string;
  /** Версия, которую можно скачать; `null` - файла нет или сервер его пока не отдаёт: строка видна, но не выбирается. */
  versionId: string | null;
  name: string;
  filename: string | null;
  chip: Readonly<{ label: string; tone: StatusChipTone }> | null;
}>;
export type ZipPickerGroup = Readonly<{ title: string; items: readonly ZipPickerItem[] }>;

/** Тот же адрес, что разбирает сервер (`createPlatformDocumentZipHandler`): выбранные версии через запятую. */
export function documentsZipHref(versionIds: readonly string[]): string {
  return `/api/v2/document-versions/zip?versions=${versionIds.map(encodeURIComponent).join(",")}`;
}

function fileKind(filename: string | null): string {
  const extension = filename?.split(".").pop()?.toUpperCase() ?? "";
  return extension === "JPEG" ? "JPG" : /^[A-Z0-9]{2,4}$/u.test(extension) ? extension : "ФАЙЛ";
}

function filesWord(count: number): string {
  const tail = count % 100;
  if (tail >= 11 && tail <= 14) return "файлов";
  if (count % 10 === 1) return "файл";
  return count % 10 >= 2 && count % 10 <= 4 ? "файла" : "файлов";
}

/** «Паспорт, Аттестат, Фото 3×4 и ещё 2»: до трёх названий загруженных документов. */
function namesLine(names: readonly string[]): string {
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? `${shown} и ещё ${names.length - 3}` : shown;
}

/**
 * «Скачать ZIP» в документах дела (владелец 18.12: смесь вариантов A и B). Панель справа: документы по группам,
 * кружочек, вид файла, название и статус; без файла - бледная строка. Внизу одна кнопка «Скачать N файлов».
 * Каждый файл проходит то же право и тот же журнал, что «Скачать» в строке.
 */
export function DocumentsZipPicker({ groups, disabled = false }: Readonly<{ groups: readonly ZipPickerGroup[]; disabled?: boolean }>) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const ready = groups.flatMap((group) => group.items.flatMap((item) => item.versionId ? [item.versionId] : []));
  const readyNames = groups.flatMap((group) => group.items.flatMap((item) => item.versionId ? [item.name] : []));
  if (ready.length === 0) return null;
  const chosen = ready.filter((id) => picked.has(id));
  const all = chosen.length === ready.length;
  const toggle = (id: string) => setPicked((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <>
      <span className="hidden min-w-0 max-w-md truncate t-meta text-fg-3 @3xl:block" data-testid="v3-documents-zip-summary" title={readyNames.join(", ")}>
        {ready.length} {filesWord(ready.length)}: {namesLine(readyNames)}
      </span>
      <button type="button" className={QUEUE_SECONDARY} disabled={disabled} onClick={() => { setPicked(new Set(ready)); setOpen(true); }} data-testid="v3-documents-zip">
        <Icon name="download" size={16} className="shrink-0" />
        <span>Скачать ZIP</span>
        <span className="rounded-full bg-surface-2 px-1.5 t-caption tabular-nums text-fg-2">{ready.length}</span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" data-testid="v3-documents-zip-sheet">
          <SheetHeader>
            <SheetTitle>Скачать архив</SheetTitle>
            <SheetDescription>
              {ready.length} {filesWord(ready.length)} загружено ·{" "}
              <button type="button" className="text-fg underline underline-offset-4" onClick={() => setPicked(all ? new Set() : new Set(ready))}>
                {all ? "снять все" : "выбрать все"}
              </button>
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" tabIndex={-1}>
            {groups.map((group) => (
              <section key={group.title} aria-label={group.title}>
                <div className="flex items-center justify-between px-2 pb-1.5 pt-4 t-caption uppercase tracking-[0.06em] text-fg-3">
                  <span>{group.title}</span>
                  <span className="tabular-nums">{group.items.length}</span>
                </div>
                <ul className="grid gap-1">
                  {group.items.map((item) => {
                    const on = item.versionId !== null && picked.has(item.versionId);
                    return (
                      <li key={item.id}>
                        <label className={`flex min-h-14 items-center gap-3 rounded-ctl px-2 py-2 ${item.versionId ? "cursor-pointer hover:bg-surface-2" : "text-fg-3"} ${on ? "bg-surface-2" : ""}`}>
                          <span className="relative grid size-6 shrink-0 place-items-center">
                            <input type="checkbox" checked={on} disabled={!item.versionId} onChange={() => item.versionId && toggle(item.versionId)}
                              className="peer size-6 cursor-pointer appearance-none rounded-full border-2 border-control-edge bg-surface checked:border-fg checked:bg-fg disabled:cursor-default disabled:border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring" />
                            <Icon name="check" size={14} className="pointer-events-none absolute hidden text-surface peer-checked:block" />
                          </span>
                          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-ctl border border-border bg-surface text-[10px] font-bold text-fg-2">
                            {item.versionId ? fileKind(item.filename) : "—"}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={`block t-label ${item.versionId ? "text-fg" : "text-fg-3"}`}>{item.name}</span>
                            <span className="block truncate t-meta text-fg-3">{item.versionId ? item.filename : "Файл не загружен"}</span>
                          </span>
                          {item.chip ? <StatusChip label={item.chip.label} tone={item.chip.tone} /> : null}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
          <SheetFooter className="block px-5 py-4">
            {chosen.length > 0 ? (
              <a href={documentsZipHref(chosen)} download onClick={() => setOpen(false)} data-testid="v3-documents-zip-download"
                className="v3-raised flex min-h-12 w-full items-center justify-center gap-2 rounded-ctl bg-accent px-4 t-label text-on-accent hover:bg-accent-2">
                <Icon name="download" size={16} className="shrink-0" />
                Скачать {chosen.length} {filesWord(chosen.length)}
              </a>
            ) : (
              <button type="button" disabled className="flex min-h-12 w-full items-center justify-center gap-2 rounded-ctl bg-surface-2 px-4 t-label text-fg-3">
                Отметьте файлы
              </button>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
