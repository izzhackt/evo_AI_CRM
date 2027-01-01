"use client";

import { CircleAlertIcon, ClockIcon, FileTextIcon, ImageOffIcon, PlayIcon } from "lucide-react";

import { albumFileWord, type AlbumFileState } from "./album-state";
import type { AlbumFile } from "./feed-albums";

const focusCls = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** Состояние словом: под значком плитки, в карточке документа и в имени для читалки. */
export const ALBUM_STATE_WORDS: Readonly<Record<AlbumFileState, string>> = Object.freeze({
  ready: "",
  sending: "отправляется",
  missing: "нет в CRM",
  loading: "загружается",
  broken: "ошибка загрузки",
  failed: "не ушло",
  unknown: "неизвестно, ушло ли",
  undelivered: "не доставлено",
});

/** Красное — проблема; неизвестный итог — предупреждение, как в строке отправки; остальное спокойное. */
const TONE: Partial<Record<AlbumFileState, string>> = Object.freeze({ broken: "text-danger", failed: "text-danger", unknown: "text-warn", undelivered: "text-danger" });

function StateIcon({ state }: Readonly<{ state: AlbumFileState }>) {
  const Icon = state === "sending" || state === "loading" ? ClockIcon
    : state === "failed" || state === "unknown" || state === "undelivered" ? CircleAlertIcon : ImageOffIcon;
  return <Icon aria-hidden="true" className={`size-5 shrink-0 ${TONE[state] ?? "text-fg-3"}`} />;
}

type ItemProps = Readonly<{
  file: AlbumFile;
  state: AlbumFileState;
  /** «Фото 3 из 10» — имя для читалки и подпись проблемной плитки. */
  label: string;
  /** Открыть в окне просмотра; null — смотреть пока нечего. */
  onOpen: ((opener: HTMLElement) => void) | null;
}>;

/** Миниатюра фиксированного размера: пока вложения нет, место уже занято и лента не прыгает. */
export function AlbumTile({ file, state, label, onOpen, single }: ItemProps & Readonly<{ single: boolean }>) {
  const size = single ? "size-56" : "size-[7.5rem]";
  const tone = TONE[state];
  const name = state === "ready" ? label : `${label}, ${ALBUM_STATE_WORDS[state]}`;
  if (onOpen && file.media?.previewHref) {
    return (
      <button
        type="button"
        aria-label={`Открыть: ${name}`}
        aria-haspopup="dialog"
        onClick={(event) => onOpen(event.currentTarget)}
        className={`relative grid ${size} place-items-center overflow-hidden rounded-nav border border-border bg-surface hover:border-control-edge ${focusCls}`}
      >
        {file.kind === "video" ? (
          <span className="grid justify-items-center gap-1 t-meta text-fg-2"><PlayIcon aria-hidden="true" className="size-6" />Видео</span>
        ) : (
          // Подписанный адрес живёт секунды: next/image с кэшем оптимизации здесь не нужен.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={file.media.previewHref} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        )}
        {tone ? (
          <span className={`absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-surface py-0.5 t-meta ${tone}`}>
            <CircleAlertIcon aria-hidden="true" className="size-3.5" />{ALBUM_STATE_WORDS[state]}
          </span>
        ) : null}
      </button>
    );
  }
  return (
    <span role="img" aria-label={name} className={`grid ${size} content-center justify-items-center gap-1 rounded-nav border border-border bg-surface px-1 text-center`}>
      <StateIcon state={state} />
      {tone ? <span className={`t-meta ${tone}`}>{albumFileWord(file)} {label.split(" ")[1]}</span> : null}
    </span>
  );
}

/** PDF — карточка с именем: у документа имя и есть содержание. */
export function AlbumDocument({ file, state, label, onOpen }: ItemProps) {
  const name = file.name ?? file.media?.fileName ?? label;
  const note = state === "ready" ? ["PDF", file.media?.fileSizeLabel].filter(Boolean).join(" · ") : `PDF · ${ALBUM_STATE_WORDS[state]}`;
  const inner = (
    <>
      {state === "ready" ? <FileTextIcon aria-hidden="true" className="size-5 shrink-0 text-fg-2" /> : <StateIcon state={state} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate t-item text-fg">{name}</span>
        <span className={`block t-meta ${TONE[state] ?? "text-fg-3"}`}>{note}</span>
      </span>
    </>
  );
  const cardCls = "flex min-h-14 w-full min-w-56 items-center gap-2 rounded-nav border border-border bg-surface px-3 py-2 text-start";
  if (!onOpen) return <div className={cardCls} title={name}>{inner}</div>;
  return (
    <button type="button" aria-label={state === "ready" ? `Открыть вложение ${name}` : `Открыть вложение ${name}, ${ALBUM_STATE_WORDS[state]}`} aria-haspopup="dialog" title={name} onClick={(event) => onOpen(event.currentTarget)} className={`${cardCls} hover:border-control-edge ${focusCls}`}>
      {inner}
    </button>
  );
}
