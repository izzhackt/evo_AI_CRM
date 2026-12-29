"use client";

import { X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/** Файл, приложенный к ответу: уйдёт только после «Отправить»; крестик убирает. */
export function AttachmentChip({ title, onRemove }: Readonly<{ title: string; onRemove: () => void }>) {
  const kind = /\.([a-z0-9]{1,4})$/iu.exec(title)?.[1].toUpperCase() ?? "PDF";
  return (
    <div className="mb-2 flex min-w-0 items-center gap-2 rounded-ctl border border-border bg-surface-2 py-0.5 pe-0.5 ps-3" data-testid="v3-inbox-attachment">
      <Badge variant="outline">{kind}</Badge>
      <span className="min-w-0 flex-1 truncate t-body-compact text-fg">{title}</span>
      <Button type="button" variant="ghost" size="icon" aria-label={`Убрать файл: ${title}`} onClick={onRemove}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
