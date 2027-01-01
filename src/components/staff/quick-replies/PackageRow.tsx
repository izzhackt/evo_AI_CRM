"use client";

import { Badge } from "@/components/ui/badge";
import type { AiAutoPackage } from "@/lib/v3/ai-auto-packages";
import { previewLine } from "@/lib/v3/quick-replies";
import { quickReplyFilesSummary, type QuickReplyPackage } from "@/lib/v3/quick-reply-packages";

/** Строка списка: название, начало текста и что приложено. */
export function PackageRow({ pack, night = null, disabled, onOpen }: Readonly<{
  pack: QuickReplyPackage;
  night?: AiAutoPackage | null;
  disabled: boolean;
  onOpen: () => void;
}>) {
  const summary = quickReplyFilesSummary(pack.files);
  const preview = previewLine(pack.body);
  return (
    <li>
      <button type="button" disabled={disabled} onClick={onOpen}
        className="flex min-h-14 w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2 disabled:hover:bg-transparent">
        <span className="min-w-0 flex-1">
          <span className="block truncate t-label text-fg" title={pack.title}>{pack.title}</span>
          {preview ? <span className="block truncate t-meta text-fg-3">{preview}</span> : null}
        </span>
        {pack.files.some((file) => !file.sendable) ? <span className="shrink-0 t-meta text-danger">Не отправится</span> : null}
        {summary ? <span className="shrink-0 t-meta text-fg-3">{summary}</span> : null}
        {night?.state === "allowed" && !night.problem ? <Badge variant="outline">Автоответ</Badge> : null}
        {night?.state === "allowed" && night.problem ? <span className="shrink-0 t-meta text-danger">Автоответ не отправит</span> : null}
        {night?.state === "changed" ? <span className="shrink-0 t-meta text-danger">Автоответ снят</span> : null}
        {pack.source !== "shared" ? <Badge variant="outline">Мой</Badge> : null}
      </button>
    </li>
  );
}
