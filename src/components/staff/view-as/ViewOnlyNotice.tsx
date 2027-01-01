"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { useUiPortalContainer } from "@/components/ui/portal";
import { VIEW_ONLY_REFUSED_EVENT } from "@/components/staff/view-as/view-only";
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
  // Открытая панель прячет от чтения всё, что уже было на странице, и отключает мышь вне себя. Окно рисуется в корне
  // приложения в момент отказа — позже панели — и само включает себе мышь.
  const container = useUiPortalContainer();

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
    window.addEventListener(VIEW_ONLY_REFUSED_EVENT, refused);
    return () => {
      window.removeEventListener(VIEW_ONLY_REFUSED_EVENT, refused);
      if (window.fetch === pageFetch) window.fetch = originalFetch;
      XMLHttpRequest.prototype.send = originalSend;
      document.removeEventListener("submit", submit, true);
      window.removeEventListener("beforeunload", unload, true);
    };
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    leaving.current = true;
    window.location.reload();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    if (!dialog.open) dialog.showModal();
    // Открытая под окном панель считала бы нажатие по нему нажатием мимо себя, а Escape — своим: они только окну.
    const ownPointer = (event: Event) => event.stopPropagation();
    const ownEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    dialog.addEventListener("pointerdown", ownPointer);
    window.addEventListener("keydown", ownEscape, true);
    return () => {
      dialog.removeEventListener("pointerdown", ownPointer);
      window.removeEventListener("keydown", ownEscape, true);
    };
  }, [open, close]);

  if (!open) return null;
  return createPortal(
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-testid="view-as-refused"
      onCancel={(event) => { event.preventDefault(); close(); }}
      style={{ pointerEvents: "auto" }}
      className="m-auto w-[min(24rem,calc(100vw-2rem))] max-w-none rounded-card border border-border bg-surface p-5 text-fg shadow-evo-lg backdrop:bg-black/45"
    >
      <h2 id={titleId} className="t-section">{VIEW_ONLY_MESSAGE}</h2>
      <div className="mt-4 flex justify-end">
        <Button type="button" variant="outline" onClick={close}>Понятно</Button>
      </div>
    </dialog>,
    container ?? document.body,
  );
}
