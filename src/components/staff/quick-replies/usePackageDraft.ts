"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { QUICK_REPLY_FAILURE_COPY, type QuickReplyFailure } from "@/lib/v3/quick-replies-editor";
import { forgetQuickReplies } from "@/lib/v3/quick-replies-cache";
import {
  quickReplyFileName, quickReplyFileProblem, quickReplyMimeByName, quickReplyUniqueName, type QuickReplyMime, type QuickReplyPackage,
} from "@/lib/v3/quick-reply-packages";
import { quickReplyPackageCommandAction, saveQuickReplyPackageAction, type QuickReplyPackageSave } from "@/lib/v3/quick-reply-packages-actions";

/** Файл в редакторе: уже лежащий в пакете, загружаемый, загруженный или отклонённый. */
export type DraftFile = Readonly<{
  key: string;
  name: string;
  byteSize: number;
  mime: QuickReplyMime;
}> & (
  | Readonly<{ state: "kept"; id: string }>
  | Readonly<{ state: "uploading" }>
  | Readonly<{ state: "uploaded"; blobId: string }>
  | Readonly<{ state: "failed"; error: string }>
);

type Uploaded = Readonly<{ blobId: string; name: string; mime: QuickReplyMime; byteSize: number }>;
const failureCopy = (code: unknown) =>
  QUICK_REPLY_FAILURE_COPY[typeof code === "string" && code in QUICK_REPLY_FAILURE_COPY ? (code as QuickReplyFailure) : "unavailable"];

async function upload(file: File): Promise<Uploaded | string> {
  const form = new FormData();
  form.set("file", file);
  const response = await fetch("/api/v3/quick-replies/uploads", { method: "POST", body: form });
  const answer = await response.json().catch(() => null) as { uploaded?: Uploaded; error?: unknown } | null;
  return response.ok && answer?.uploaded ? answer.uploaded : failureCopy(answer?.error);
}

/** Поля и файлы одного пакета, загрузка и сохранение. Повтор после обрыва идёт с тем же requestId, пока поля не меняли. */
export function usePackageDraft(pack: QuickReplyPackage | null, done: () => void) {
  const router = useRouter();
  const request = useRef<string | null>(null);
  const [title, setTitle] = useState(pack?.title ?? "");
  const [body, setBody] = useState(pack?.body ?? "");
  const [files, setFiles] = useState<readonly DraftFile[]>(() =>
    (pack?.files ?? []).map((file) => ({ key: file.id, id: file.id, name: file.name, byteSize: file.byteSize, mime: file.mime, state: "kept" })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = () => { request.current = null; setError(null); };

  async function add(list: readonly File[]) {
    changed();
    const taken = files.map((file) => file.name);
    const queue: { key: string; file: File }[] = [];
    const rows = list.map((file): DraftFile => {
      const known = quickReplyMimeByName(file.name);
      const base = { key: crypto.randomUUID(), byteSize: file.size, mime: known ?? "application/pdf" };
      const problem = quickReplyFileProblem(file);
      // Отклонённый файл называется так, как его выбрали: в пакет он не попадёт.
      if (problem) return { ...base, name: file.name, state: "failed", error: problem };
      const name = quickReplyUniqueName(quickReplyFileName(file.name, base.mime), taken);
      taken.push(name);
      queue.push({ key: base.key, file });
      return { ...base, name, state: "uploading" };
    });
    setFiles((current) => [...current, ...rows]);
    // По одному: сканирование и запись большого файла не должны стоять друг у друга на пути.
    for (const { key, file } of queue) {
      const result = await upload(file).catch(() => QUICK_REPLY_FAILURE_COPY.unavailable);
      setFiles((current) => current.map((row): DraftFile => {
        if (row.key !== key) return row;
        const base = { key, name: row.name, byteSize: row.byteSize, mime: row.mime };
        if (typeof result === "string") return { ...base, state: "failed", error: result };
        // Тип сервер берёт по байтам и называет файл под него: PNG, названный «фото.jpg», сохраняется под именем сервера.
        const name = quickReplyUniqueName(result.name, current.filter((other) => other.key !== key).map((other) => other.name));
        return { key, name, mime: result.mime, byteSize: result.byteSize, state: "uploaded", blobId: result.blobId };
      }));
    }
  }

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

  // Ничего не меняли — сохранять нечего: у продаж сохранение общего пакета создало бы его копию.
  const before = pack?.files ?? [];
  const unchanged = pack !== null && title.trim() === pack.title.trim() && body === (pack.body ?? "") && files.length === before.length
    && files.every((file, index) => file.state === "kept" && file.id === before[index].id);

  return {
    title, body, files, busy, error, unchanged,
    uploading: files.some((file) => file.state === "uploading"),
    setTitle: (value: string) => { changed(); setTitle(value); },
    setBody: (value: string) => { changed(); setBody(value); },
    add,
    drop: (key: string) => { changed(); setFiles((current) => current.filter((file) => file.key !== key)); },
    save: () => run((requestId) => saveQuickReplyPackageAction(requestId, {
      ...(pack ? { id: pack.id, expectedVersion: pack.version } : {}),
      title: title.trim(),
      body,
      files: files.flatMap((file): QuickReplyPackageSave["files"][number][] => file.state === "kept" ? [{ id: file.id }]
        : file.state === "uploaded" ? [{ blobId: file.blobId, name: file.name, mime: file.mime }] : []),
    })),
    remove: () => { request.current = null; return run((requestId) => quickReplyPackageCommandAction(requestId, { op: "remove", id: pack!.id, expectedVersion: pack!.version })); },
    restore: () => { request.current = null; return run((requestId) => quickReplyPackageCommandAction(requestId, { op: "restore", id: pack!.id, expectedVersion: pack!.version })); },
  };
}
