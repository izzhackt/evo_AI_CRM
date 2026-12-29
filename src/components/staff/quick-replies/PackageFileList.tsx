"use client";

import { FileText, Image as ImageIcon, Video, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { quickReplySizeLabel } from "@/lib/v3/quick-replies-editor";
import { QUICK_REPLY_ATTACH_MAX_BYTES, QUICK_REPLY_FILE_ACCEPT } from "@/lib/v3/quick-reply-packages";
import { cn } from "@/lib/utils";
import type { DraftFile } from "./usePackageDraft";

const Icon = ({ mime }: Readonly<{ mime: string }>) => {
  const Kind = mime.startsWith("image/") ? ImageIcon : mime === "video/mp4" ? Video : FileText;
  return <Kind className="size-[18px] shrink-0 text-fg-3" aria-hidden="true" />;
};

/** Файлы пакета и зона, куда их перетаскивают или откуда выбирают сразу несколько. */
export function PackageFileList({ files, onAdd, onDrop }: Readonly<{
  files: readonly DraftFile[];
  onAdd: (files: File[]) => void;
  onDrop: (key: string) => void;
}>) {
  const [over, setOver] = useState(false);
  // Файл, отпущенный мимо зоны, браузер открыл бы вместо страницы, и несохранённый пакет пропал бы.
  useEffect(() => {
    const keep = (event: DragEvent) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); };
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => { window.removeEventListener("dragover", keep); window.removeEventListener("drop", keep); };
  }, []);
  return (
    <div className="grid gap-2">
      {files.length > 0 ? (
        <ul className="divide-y divide-border rounded-card border border-border">
          {files.map((file) => (
            <li key={file.key} className="flex min-h-12 items-center gap-2 px-3 py-1">
              <Icon mime={file.mime} />
              <span className="min-w-0 flex-1">
                <span className="block truncate t-body text-fg">
                  {file.state === "kept"
                    ? <a className="underline underline-offset-4" target="_blank" rel="noreferrer" href={`/api/v3/quick-replies/files/${file.id}`}>{file.name}</a>
                    : file.name}
                </span>
                <span className={cn("block truncate t-meta", file.state === "failed" ? "text-danger" : "text-fg-3")} role={file.state === "failed" ? "alert" : undefined}>
                  {file.state === "failed" ? file.error : file.state === "uploading" ? "Загружается…"
                    : `${quickReplySizeLabel(file.byteSize)}${file.byteSize > QUICK_REPLY_ATTACH_MAX_BYTES ? " · клиент получит ссылку" : ""}`}
                </span>
              </span>
              <Button type="button" variant="ghost" aria-label={`Убрать файл ${file.name}`} disabled={file.state === "uploading"} onClick={() => onDrop(file.key)}>
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <label
        className={cn("flex min-h-16 cursor-pointer flex-col items-center justify-center rounded-card border border-dashed border-input px-3 py-3 text-center focus-within:border-fg",
          over && "bg-surface-2")}
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); onAdd([...event.dataTransfer.files]); }}
      >
        <span className="t-label text-fg">Добавить файлы</span>
        <span className="t-meta text-fg-3">Фото, видео MP4, PDF · до 30 МБ каждый</span>
        <input type="file" multiple accept={QUICK_REPLY_FILE_ACCEPT} className="sr-only"
          onChange={(event) => { onAdd([...(event.target.files ?? [])]); event.target.value = ""; }} />
      </label>
    </div>
  );
}
