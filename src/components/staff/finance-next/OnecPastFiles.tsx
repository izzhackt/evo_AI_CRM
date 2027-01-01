"use client";

import { shortPersonName } from "@/components/staff/queue/person-name";
import { Button } from "@/components/ui/button";
import type { OnecPastFile } from "@/lib/integrations/onec/model";

import { onecDay } from "./onec-status-text";

const BISHKEK = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Bishkek", day: "2-digit", month: "2-digit", year: "numeric" });

/** «Прошлые файлы»: когда, кто, за какие даты, сколько записей — и тот же файл ещё раз. */
export function OnecPastFiles({ files, disabled, onDownload }: Readonly<{ files: readonly OnecPastFile[]; disabled: boolean; onDownload: (batchId: string) => void }>) {
  if (files.length === 0) return null;
  return (
    <details className="min-w-0 t-body-compact" data-testid="onec-past">
      <summary className="cursor-pointer text-accent-text underline underline-offset-4">Прошлые файлы: {files.length}</summary>
      <ul className="mt-2 grid gap-2">
        {files.map((file) => (
          <li key={file.batchId} className="flex flex-wrap items-center justify-between gap-x-4">
            <span className="tabular-nums">
              {BISHKEK.format(new Date(file.createdAt))} · {file.by ? shortPersonName(file.by) : "Сотрудник"} ·{" "}
              {onecDay(file.periodFrom)} – {onecDay(file.periodTo)} · записей: {file.rows}
            </span>
            <Button variant="link" className="h-auto p-0" disabled={disabled} onClick={() => onDownload(file.batchId)}>Скачать</Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
