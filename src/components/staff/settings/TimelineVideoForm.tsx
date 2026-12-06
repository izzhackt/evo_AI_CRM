"use client";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { QUEUE_CONFIRM, QUEUE_FIELD, QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { saveTimelineVideoAction } from "@/lib/timeline-video-actions";
import type { TimelineVideoRow } from "@/lib/timeline-videos-contract";
import { TIMELINE_VIDEO_ERROR_WORD, TIMELINE_VIDEO_RETRY, timelineVideoWords as W } from "@/lib/v3/wording";

type Source = "file" | "link" | "keep";
type Phase = Readonly<{ kind: "idle" | "saved" } | { kind: "sending"; percent: number } | { kind: "error"; message: string }>;
const LABEL = "block t-label text-fg-2";
const errorWord = (code: unknown): string => (typeof code === "string" && TIMELINE_VIDEO_ERROR_WORD[code]) || TIMELINE_VIDEO_RETRY;

/**
 * Названия ru/ky и источник ролика: файл mp4 (через `POST /api/v3/settings/timeline-videos` с прогрессом) или ссылка
 * (прямой .mp4 или YouTube, server action). У опубликованного можно поменять только названия. Id запроса держится до
 * определённого ответа: повтор после обрыва вернёт прежнюю квитанцию, а не вторую запись. Смена источника - новый id: иначе
 * повтор вернул бы квитанцию прежнего источника и «Сохранено» без новой записи.
 */
export function TimelineVideoForm({ row, onLockedChange }: Readonly<{ row: TimelineVideoRow; onLockedChange?: (locked: boolean) => void }>) {
  const router = useRouter();
  const id = useId();
  const published = row.video?.state === "published";
  const [source, setSource] = useState<Source>(published ? "keep" : "file");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const request = useRef<string>(crypto.randomUUID());
  const fileRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const [fileName, setFileName] = useState("");
  const busy = phase.kind === "sending";
  useEffect(() => onLockedChange?.(busy), [busy, onLockedChange]);
  useEffect(() => () => xhrRef.current?.abort(), []);

  const settle = (ok: boolean, code: unknown, definite: boolean) => {
    if (definite) request.current = crypto.randomUUID();
    setPhase(ok ? { kind: "saved" } : { kind: "error", message: errorWord(code) });
    if (ok) router.refresh();
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const titles = { title_ru: String(form.get("title_ru") ?? ""), title_ky: String(form.get("title_ky") ?? "") };
    const credit = String(form.get("credit") ?? "");
    if (source === "file") {
      const file = fileRef.current?.files?.[0];
      if (!file) return setPhase({ kind: "error", message: errorWord("no_file") });
      const body = new FormData();
      body.set("request_id", request.current);
      body.set("video_key", row.videoKey);
      body.set("title_ru", titles.title_ru);
      body.set("title_ky", titles.title_ky);
      body.set("credit", credit);
      body.set("file", file);
      const xhr = new XMLHttpRequest();
      xhrRef.current = xhr;
      xhr.open("POST", "/api/v3/settings/timeline-videos");
      xhr.responseType = "json";
      xhr.upload.onprogress = (p) => { if (p.lengthComputable) setPhase({ kind: "sending", percent: Math.min(99, Math.round((p.loaded / p.total) * 100)) }); };
      xhr.onload = () => { xhrRef.current = null; settle(xhr.status === 200, (xhr.response as { error?: unknown } | null)?.error, xhr.status < 500); };
      xhr.onerror = () => { xhrRef.current = null; settle(false, null, false); };
      setPhase({ kind: "sending", percent: 0 });
      xhr.send(body);
      return;
    }
    const link = source === "link" ? String(form.get("link") ?? "").trim() : "";
    if (source === "link" && link === "") return setPhase({ kind: "error", message: errorWord("no_link") });
    const payload = new FormData();
    payload.set("request_id", request.current);
    payload.set("video_key", row.videoKey);
    payload.set("title_ru", titles.title_ru);
    payload.set("title_ky", titles.title_ky);
    payload.set("credit", credit);
    payload.set("link", link);
    setPhase({ kind: "sending", percent: 0 });
    try {
      const result = await saveTimelineVideoAction(payload);
      settle(result.status === "saved", result.status, result.status !== "unavailable");
    } catch {
      settle(false, null, false);
    }
  }

  const sources: readonly Readonly<{ key: Source; label: string }>[] = [
    ...(published ? [{ key: "keep" as const, label: W.sourceKeep }] : []),
    { key: "file", label: W.sourceFile },
    { key: "link", label: W.sourceLink },
  ];
  return (
    <form onSubmit={submit} className="grid gap-4" aria-busy={busy}>
      <label className={LABEL}>{W.titleRu}
        <input name="title_ru" required maxLength={200} defaultValue={row.video?.titleRu ?? row.label.ru} disabled={busy} className={QUEUE_FIELD} />
      </label>
      <label className={LABEL}>{W.titleKy}
        <input name="title_ky" required maxLength={200} defaultValue={row.video?.titleKy ?? row.label.ky} disabled={busy} className={QUEUE_FIELD} />
      </label>
      <label className={LABEL}>{W.credit}
        <input name="credit" maxLength={120} defaultValue={row.video?.credit ?? ""} disabled={busy} className={QUEUE_FIELD} />
        <span className="mt-1 block t-meta text-fg-3">{W.creditHint}</span>
      </label>
      <fieldset className="grid gap-2">
        <legend className={LABEL}>{W.source}</legend>
        <div className="flex flex-wrap gap-3">
          {sources.map((option) => (
            <label key={option.key} className="inline-flex min-h-11 items-center gap-2 t-label text-fg">
              <input type="radio" name={`${id}-source`} checked={source === option.key} onChange={() => { request.current = crypto.randomUUID(); setSource(option.key); }} disabled={busy} />
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>
      {source === "file" ? (
        <div className="grid gap-2">
          <label className={`${QUEUE_SECONDARY} w-fit cursor-pointer has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus-ring`}>
            <input ref={fileRef} type="file" accept="video/mp4" className="sr-only" disabled={busy}
              onChange={(event) => setFileName(event.target.files?.[0]?.name ?? "")} />
            {W.pickFile}
          </label>
          {fileName ? <span className="t-meta text-fg-2 [overflow-wrap:anywhere]">{fileName}</span> : null}
          <p className="t-meta text-fg-3">{W.fileHint}</p>
        </div>
      ) : null}
      {source === "link" ? (
        <label className={LABEL}>{W.linkLabel}
          <input name="link" type="url" inputMode="url" maxLength={2048} placeholder="https://" disabled={busy} className={QUEUE_FIELD} />
          <span className="mt-1 block t-meta text-fg-3">{W.linkHint}</span>
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button className={QUEUE_CONFIRM} disabled={busy}>{phase.kind === "sending" ? (source === "file" ? W.uploading(phase.percent) : W.saving) : W.save}</button>
        {phase.kind === "saved" ? <p role="status" className="t-body-compact text-fg">{W.saved}</p> : null}
        {phase.kind === "error" ? <p role="alert" className="t-body-compact text-danger">{phase.message}</p> : null}
      </div>
    </form>
  );
}
