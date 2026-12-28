"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { QUICK_REPLY_FAILURE_COPY, type QuickReplyEntry, type QuickReplyFailure, type QuickReplyVersion } from "@/lib/v3/quick-replies-editor";
import { saveQuickReplyAction } from "@/lib/v3/quick-replies-editor-actions";
import { forgetQuickReplies } from "@/lib/v3/quick-replies-cache";

type Draft = Readonly<{ kind: "text" | "pdf"; entry: QuickReplyEntry | null; title: string; body: string; file: File | null }>;

async function upload(requestId: string, version: QuickReplyVersion, draft: Draft & { file: File }): Promise<QuickReplyFailure | null> {
  const form = new FormData();
  form.set("requestId", requestId);
  form.set("title", draft.title);
  form.set("version", version);
  form.set("file", draft.file);
  if (draft.entry) {
    form.set("id", draft.entry.id);
    form.set("expectedVersion", String(draft.entry.version));
  }
  const response = await fetch("/api/v3/quick-replies/files", { method: "POST", body: form });
  if (response.ok) return null;
  const answer = await response.json().catch(() => null) as { error?: string } | null;
  return answer?.error && answer.error in QUICK_REPLY_FAILURE_COPY ? answer.error as QuickReplyFailure : "unavailable";
}

/** Сохранение и архив одного ответа выбранной версии. Повтор после обрыва идёт с тем же requestId, пока поля не меняли. */
export function useQuickReplySave(version: QuickReplyVersion, done: () => void) {
  const router = useRouter();
  const request = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: (requestId: string) => Promise<QuickReplyFailure | null>) {
    setBusy(true);
    setError(null);
    request.current ??= crypto.randomUUID();
    const failure = await work(request.current).catch(() => "unavailable" as const);
    setBusy(false);
    if (failure) { setError(QUICK_REPLY_FAILURE_COPY[failure]); return; }
    forgetQuickReplies();
    router.refresh();
    done();
  }

  return {
    busy,
    error,
    changed: () => { request.current = null; },
    save: (draft: Draft) => run((requestId) => {
      if (draft.file) return upload(requestId, version, { ...draft, file: draft.file });
      const { entry, title, body } = draft;
      if (!entry) return saveQuickReplyAction(requestId, { op: "create_text", title, body }, version);
      return saveQuickReplyAction(requestId, {
        op: "update", id: entry.id, expectedVersion: entry.version, title, ...(draft.kind === "text" ? { body } : {}),
      }, version);
    }),
    archive: (entry: QuickReplyEntry) => {
      request.current = null;
      return run((requestId) => saveQuickReplyAction(requestId, { op: "archive", id: entry.id, expectedVersion: entry.version }, version));
    },
  };
}
