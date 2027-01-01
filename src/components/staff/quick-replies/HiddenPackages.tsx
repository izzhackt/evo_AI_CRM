"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { QUICK_REPLY_FAILURE_COPY } from "@/lib/v3/quick-replies-editor";
import { forgetQuickReplies } from "@/lib/v3/quick-replies-cache";
import type { QuickReplyPackages } from "@/lib/v3/quick-reply-packages";
import { quickReplyPackageCommandAction } from "@/lib/v3/quick-reply-packages-actions";

/** Общие пакеты, которые сотрудник убрал у себя: свёрнуты, каждый можно вернуть. */
export function HiddenPackages({ hidden }: Readonly<{ hidden: QuickReplyPackages["hidden"] }>) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (hidden.length === 0) return null;
  async function restore(id: string, expectedVersion: number) {
    setBusy(id);
    setError(null);
    const failure = await quickReplyPackageCommandAction(crypto.randomUUID(), { op: "restore", id, expectedVersion }).catch(() => "unavailable" as const);
    setBusy(null);
    if (failure) { setError(QUICK_REPLY_FAILURE_COPY[failure]); return; }
    forgetQuickReplies();
    router.refresh();
  }
  return (
    <details className="min-w-0 rounded-card border border-border bg-surface px-4 py-2">
      <summary className="min-h-11 cursor-pointer content-center t-label text-fg-2">Убранные: {hidden.length}</summary>
      <ul className="divide-y divide-border">
        {hidden.map((pack) => (
          <li key={pack.id} className="flex min-h-12 items-center gap-3">
            <span className="min-w-0 flex-1 truncate t-body text-fg" title={pack.title}>{pack.title}</span>
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void restore(pack.id, pack.version)}>Вернуть</Button>
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="t-body text-danger">{error}</p> : null}
    </details>
  );
}
