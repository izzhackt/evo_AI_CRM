import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";

import type { HubPick } from "./hub-start";

const AUTO_MEANS = "пишет клиентам без одобрения";

/**
 * «Авто вкл»: агент сам пишет клиентам. На телефоне — тёплый ярлык со смыслом словами, «Авто · без одобрения» (ярлык без смысла
 * оставлял бы главное в подсказке, которой на экране нет); на компьютере — тёплое слово и, если беды нет, смысл рядом («Авто вкл ·
 * пишет клиентам без одобрения»). Видимые слова — рисунок, читалке одна фраза; поле ссылается на неё `aria-describedby` (`id`).
 */
export function NextHubAuto({ id, spelled }: Readonly<{ id: string; spelled: boolean }>) {
  return (
    <span id={id} className="flex shrink-0 items-center gap-1.5" title={`Агент ${AUTO_MEANS}`} data-testid="v3-aia-note-auto">
      <span aria-hidden="true" className="inline-flex h-6 items-center rounded-md bg-warn-weak px-2 text-xs leading-4 font-semibold text-warn @2xl:h-auto @2xl:rounded-none @2xl:bg-transparent @2xl:px-0 @2xl:text-sm @2xl:leading-5">
        <span className="@2xl:hidden">Авто · без одобрения</span>
        <span className="hidden @2xl:inline">Авто вкл</span>
      </span>
      {spelled ? (
        <>
          <span aria-hidden="true" className="hidden text-sm leading-5 text-fg-2 @2xl:inline">·</span>
          <span aria-hidden="true" className="hidden min-w-0 truncate text-sm leading-5 text-fg-2 @2xl:inline">{AUTO_MEANS}</span>
        </>
      ) : null}
      <span className="sr-only">Авто включён: агент {AUTO_MEANS}.</span>
    </span>
  );
}

/**
 * Что с выбранным агентом, если поручение стоит обдумать: «Запуск … не удался · Посмотреть →» после неудачного последнего запуска
 * (и «требует внимания», «остановлен по лимиту»); «Агент выключен · Посмотреть →», если поручение он сейчас не возьмёт. Беда — на
 * виду и на телефоне: там это отдельная строка на всю ширину над кнопкой, слова переносятся, а не обрезаются многоточием, и без
 * точек-разделителей (стоять одной в конце строки им нечего); на компьютере — в одной строке с «Авто вкл», слова обрезаются.
 */
export function NextHubTrouble({ note, id, afterAuto }: Readonly<{ note: NonNullable<HubPick["note"]>; id: string; afterAuto: boolean }>) {
  return (
    <p
      id={id}
      className="order-first flex basis-full flex-wrap items-center gap-x-1.5 text-sm leading-5 text-fg-2 @2xl:order-none @2xl:min-w-0 @2xl:flex-1 @2xl:basis-auto @2xl:flex-nowrap @2xl:whitespace-nowrap"
      data-testid="v3-aia-note"
    >
      {afterAuto ? <span aria-hidden="true" className="hidden @2xl:inline">·</span> : null}
      <span className="min-w-0 @2xl:truncate">{note.words}</span>
      <span aria-hidden="true" className="hidden @2xl:inline">·</span>
      <Link href={note.href} className="inline-flex min-h-11 shrink-0 items-center gap-0.5 font-medium text-fg underline-offset-[3px] hover:underline focus-visible:underline" data-testid="v3-aia-note-link">
        Посмотреть<span className="sr-only"> {note.target}</span><ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
      </Link>
    </p>
  );
}
