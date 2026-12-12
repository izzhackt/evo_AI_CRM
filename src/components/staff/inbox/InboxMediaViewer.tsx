"use client";

import type { ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/**
 * Окно просмотра вложения: PDF в рамке, фото крупно. Кнопка-запуск приходит снаружи (`children`); Esc и возврат фокуса на неё — от Dialog.
 * Адрес — тот же `/api/v3/communication-media/<id>` (проверка права и короткая подписанная ссылка); на телефоне окно на весь экран.
 */
export function InboxMediaViewer({
  kind,
  href,
  downloadHref,
  title,
  open,
  onOpenChange,
  children,
}: Readonly<{
  kind: "pdf" | "image"; href: string; downloadHref: string | null; title: string; children: ReactNode;
  /** Только когда адрес появляется после нажатия (файл дела приходит с проверкой права): окно тогда управляется снаружи. */
  open?: boolean; onOpenChange?: (open: boolean) => void;
}>) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        data-testid="v3-inbox-media-viewer"
        // Фокус на окно, а не в рамку PDF: внутри рамки Esc достаётся просмотрщику PDF и окно не закрывается.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        className="inset-0 h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none p-0 sm:inset-auto sm:top-1/2 sm:left-1/2 sm:h-[calc(100dvh-2rem)] sm:w-[min(72rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card"
      >
        <div className="flex min-w-0 items-center gap-3 border-b border-border py-2 pr-14 pl-4">
          <DialogTitle className="min-w-0 flex-1 truncate" title={title}>{title}</DialogTitle>
          {downloadHref ? (
            <a
              href={downloadHref}
              className="inline-flex min-h-11 shrink-0 items-center t-label text-fg underline decoration-fg-3 underline-offset-2 hover:decoration-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              Скачать
            </a>
          ) : null}
        </div>
        <DialogDescription className="sr-only">Просмотр вложения</DialogDescription>
        {kind === "pdf" ? (
          <iframe src={href} title={title} referrerPolicy="no-referrer" className="size-full border-0 bg-surface-2" />
        ) : (
          <div className="flex min-h-0 items-center justify-center overflow-auto bg-surface-2 p-2">
            {/* Подписанный адрес живёт секунды: оптимизатор картинок здесь не нужен. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={href} alt={title} className="max-h-full max-w-full object-contain" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
