"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { QUEUE_CONFIRM, QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { retireTimelineVideoAction } from "@/lib/timeline-video-actions";
import { TIMELINE_VIDEO_ERROR_WORD, TIMELINE_VIDEO_RETRY, timelineVideoWords as W } from "@/lib/v3/wording";

/** «Снять видео»: ссылка пропадает из пути, файл удаляет сервер. Нужно подтверждение; повтор с тем же id безопасен. */
export function TimelineVideoRetire({ videoKey, onLockedChange }: Readonly<{ videoKey: string; onLockedChange?: (locked: boolean) => void }>) {
  const router = useRouter();
  const request = useRef<string>(crypto.randomUUID());
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Readonly<{ ok: boolean; message: string }> | null>(null);

  async function retire() {
    if (pending) return;
    const form = new FormData();
    form.set("request_id", request.current);
    form.set("video_key", videoKey);
    setPending(true);
    onLockedChange?.(true);
    try {
      const result = await retireTimelineVideoAction(form);
      if (result.status !== "unavailable") request.current = crypto.randomUUID();
      const ok = result.status === "retired" || result.status === "unchanged";
      setOutcome({ ok, message: ok ? W.retired : TIMELINE_VIDEO_ERROR_WORD[result.status] ?? TIMELINE_VIDEO_RETRY });
      if (ok) router.refresh();
    } catch {
      setOutcome({ ok: false, message: TIMELINE_VIDEO_RETRY });
    } finally {
      setPending(false);
      onLockedChange?.(false);
    }
  }

  if (outcome?.ok) return <p role="status" className="t-body-compact text-fg-2">{outcome.message}</p>;
  return (
    <div className="grid gap-2" aria-busy={pending}>
      <p className="t-meta text-fg-3">{W.retireHint}</p>
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={QUEUE_CONFIRM} disabled={pending} onClick={retire}>{pending ? W.retiring : W.retireConfirm}</button>
          <button type="button" className={QUEUE_SECONDARY} disabled={pending} onClick={() => setConfirming(false)}>{W.cancel}</button>
        </div>
      ) : (
        <div><button type="button" className={QUEUE_SECONDARY} onClick={() => setConfirming(true)}>{W.retire}</button></div>
      )}
      {outcome ? <p role="alert" className="t-body-compact text-danger">{outcome.message}</p> : null}
    </div>
  );
}
