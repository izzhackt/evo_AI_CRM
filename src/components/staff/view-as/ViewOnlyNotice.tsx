"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { VIEW_AS_REFUSED_COOKIE, VIEW_ONLY_MESSAGE, viewAsPageFetch } from "@/lib/view-as";

/** Забрать отметку сервера об отказе. */
function takeRefusal(): boolean {
  if (!document.cookie.split("; ").includes(`${VIEW_AS_REFUSED_COOKIE}=1`)) return false;
  document.cookie = `${VIEW_AS_REFUSED_COOKIE}=; Max-Age=0; path=/`;
  return true;
}

/**
 * «Смотреть как»: одно место на все попытки что-то изменить. Оболочка ставит его только под чужими глазами; запрет
 * держит база, здесь — слова. Окно системное (`showModal`): оно выше и панелей, и других окон. Закрытие
 * перезагружает страницу: формы возвращаются к тому, что на самом деле сохранено, и не висят в «Сохраняем…».
 */
export function ViewOnlyNotice() {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const leaving = useRef(false);

  useEffect(() => {
    const refused = () => setOpen(true);
    const originalFetch = window.fetch;
    const pageFetch = viewAsPageFetch(originalFetch.bind(window), { origin: window.location.origin, takeRefusal, refused });
    window.fetch = pageFetch;
    // Загрузки файлов с процентами идут мимо fetch.
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function send(body) {
      this.addEventListener("load", () => {
        const answer = this.responseType === "json" ? this.response as { error?: unknown } | null : null;
        if (this.status === 403 && answer?.error === "view_as_read_only") refused();
      }, { once: true });
      originalSend.call(this, body);
    };
    // Форма, отправляемая браузером прямо на наш маршрут (выгрузка журнала), показала бы ответ сервера текстом.
    const submit = (event: SubmitEvent) => {
      const form = event.target as HTMLFormElement;
      if (form.method !== "post" || !form.getAttribute("action")?.startsWith("/api/")) return;
      event.preventDefault();
      refused();
    };
    document.addEventListener("submit", submit, true);
    // После «Понятно» страница перезагружается без вопроса о черновиках: под чужими глазами их всё равно не сохранить.
    const unload = (event: BeforeUnloadEvent) => { if (leaving.current) event.stopImmediatePropagation(); };
    window.addEventListener("beforeunload", unload, true);
    return () => {
      if (window.fetch === pageFetch) window.fetch = originalFetch;
      XMLHttpRequest.prototype.send = originalSend;
      document.removeEventListener("submit", submit, true);
      window.removeEventListener("beforeunload", unload, true);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);

  if (!open) return null;
  const close = () => {
    setOpen(false);
    leaving.current = true;
    window.location.reload();
  };
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-testid="view-as-refused"
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto w-[min(24rem,calc(100vw-2rem))] max-w-none rounded-card border border-border bg-surface p-5 text-fg shadow-evo-lg backdrop:bg-black/45"
    >
      <h2 id={titleId} className="t-section">{VIEW_ONLY_MESSAGE}</h2>
      <div className="mt-4 flex justify-end">
        <Button type="button" variant="outline" onClick={close}>Понятно</Button>
      </div>
    </dialog>
  );
}
