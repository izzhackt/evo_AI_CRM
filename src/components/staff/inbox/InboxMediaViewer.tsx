"use client";

import type { ComponentProps, ReactNode } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const stepCls =
  "v3-raised absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-border bg-surface text-fg hover:bg-surface-2 aria-disabled:cursor-default aria-disabled:bg-surface-2 aria-disabled:text-fg-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** Стрелки в поле выбора, ввода и в видео принадлежат им, а не листанию. */
const OWN_ARROWS = "input, select, textarea, video, audio";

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
  detail,
  steps,
  footer,
  onCloseAutoFocus,
}: Readonly<{
  kind: "pdf" | "image" | "video"; href: string; downloadHref: string | null; title: string; children?: ReactNode;
  /** Когда адрес появляется после нажатия (файл дела приходит с проверкой права) или окно открывает альбом. */
  open?: boolean; onOpenChange?: (open: boolean) => void;
  /** Тихая подпись рядом с названием: размер файла. */
  detail?: string | null;
  /** Листание альбома: null — дальше в эту сторону некуда. */
  steps?: Readonly<{ previous: (() => void) | null; next: (() => void) | null }> | null;
  /** Под файлом: «В дело студента». */
  footer?: ReactNode;
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>["onCloseAutoFocus"];
}>) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent
        data-testid="v3-inbox-media-viewer"
        // Фокус на окно, а не в рамку PDF: внутри рамки Esc достаётся просмотрщику PDF и окно не закрывается.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        onKeyDown={steps ? (event) => {
          if ((event.target as HTMLElement).closest(OWN_ARROWS)) return;
          if (event.key === "ArrowLeft") steps.previous?.();
          else if (event.key === "ArrowRight") steps.next?.();
          else return;
          event.preventDefault();
        } : undefined}
        className="inset-0 flex h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:inset-auto sm:top-1/2 sm:left-1/2 sm:h-[calc(100dvh-2rem)] sm:w-[min(72rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card"
      >
        <div className="flex min-w-0 items-center gap-3 border-b border-border py-2 pr-14 pl-4">
          <DialogTitle className="min-w-0 flex-1 truncate" title={title}>{title}</DialogTitle>
          {detail ? <span className="shrink-0 t-meta text-fg-3">{detail}</span> : null}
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
        {/* Стрелки меняют файл, а фокус остаётся на месте: читалке называем новый файл. */}
        {steps ? <span className="sr-only" aria-live="polite">{title}</span> : null}
        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-surface-2">
          {kind === "pdf" ? (
            <iframe key={href} src={href} title={title} referrerPolicy="no-referrer" className="size-full border-0 bg-surface-2" />
          ) : kind === "video" ? (
            <video key={href} controls preload="metadata" src={href} aria-label={title} className="max-h-full max-w-full p-2" />
          ) : (
            <div className="flex size-full min-h-0 items-center justify-center overflow-auto p-2">
              {/* Подписанный адрес живёт секунды: оптимизатор картинок здесь не нужен. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={href} src={href} alt={title} className="max-h-full max-w-full object-contain" />
            </div>
          )}
          {steps ? <>
            <button type="button" className={`${stepCls} left-2`} aria-label="Предыдущий файл" aria-disabled={!steps.previous} onClick={() => steps.previous?.()}>
              <ChevronLeftIcon aria-hidden="true" className="size-5" />
            </button>
            <button type="button" className={`${stepCls} right-2`} aria-label="Следующий файл" aria-disabled={!steps.next} onClick={() => steps.next?.()}>
              <ChevronRightIcon aria-hidden="true" className="size-5" />
            </button>
          </> : null}
        </div>
        {footer ? <div className="max-h-[40%] shrink-0 overflow-y-auto border-t border-border px-4 pb-3">{footer}</div> : null}
      </DialogContent>
    </Dialog>
  );
}
