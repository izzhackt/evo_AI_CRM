"use client";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { albumRefreshDelay } from "./album-state";
import type { AlbumFile } from "./feed-albums";

/**
 * «Сейчас» для альбома и перечитывание чата, пока он ждёт вложения: файл приходит из Wazzup к уже показанному сообщению,
 * а опрос чата замечает только новые сообщения. Перечитывается не больше девяти раз после последнего файла альбома,
 * только в видимой вкладке, не посреди отправки (`busy`) и не пока фокус в форме «в дело студента» — под вложением или
 * в окне просмотра (новое чтение сбросило бы выбор). Время идёт от чтения страницы на сервере: часы компьютера на него не влияют.
 */
export function useAlbumClock(files: readonly AlbumFile[], readAt: string, busy: boolean): number {
  const router = useRouter();
  const [ticked, setTicked] = useState(0);
  const now = Math.max(ticked, Date.parse(readAt));
  const delay = albumRefreshDelay(files, now);

  useEffect(() => {
    if (delay === null) return;
    const started = Date.now();
    const fire = () => {
      if (document.visibilityState !== "visible") {
        document.addEventListener("visibilitychange", fire, { once: true });
        return;
      }
      setTicked(now + (Date.now() - started));
      const choosing = Boolean(document.activeElement?.closest("form")?.querySelector("select[name=document_slot_id]"));
      if (!busy && !choosing) startTransition(() => router.refresh());
    };
    const timer = setTimeout(fire, delay);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", fire);
    };
  }, [delay, now, busy, router]);

  return now;
}
