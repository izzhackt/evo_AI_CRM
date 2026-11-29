import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";

import type { HubPick } from "./hub-start";

const AUTO_MEANS = "пишет клиентам без одобрения";

/**
 * «Авто вкл»: агент сам пишет клиентам. На компьютере — тёплое слово и, если беды нет, смысл рядом («Авто вкл · пишет клиентам
 * без одобрения»); на телефоне — маленький тёплый ярлык (холст P3 «Премиум» «без перегруза»), смысл — в подсказке и для читалки.
 */
function Auto({ spelled }: Readonly<{ spelled: boolean }>) {
  return (
    <span className="flex shrink-0 items-center gap-1.5" data-testid="v3-aia-note-auto">
      <span title={`Агент ${AUTO_MEANS}`} className="inline-flex h-6 items-center rounded-md bg-warn-weak px-2 text-xs leading-4 font-semibold text-warn @2xl:h-auto @2xl:rounded-none @2xl:bg-transparent @2xl:px-0 @2xl:text-[13px] @2xl:leading-5">
        Авто вкл<span className="sr-only">: {AUTO_MEANS}.</span>
      </span>
      {spelled ? (
        <>
          <span aria-hidden="true" className="hidden @2xl:inline">·</span>
          <span aria-hidden="true" className="hidden min-w-0 truncate @2xl:inline">{AUTO_MEANS}</span>
        </>
      ) : null}
    </span>
  );
}

/**
 * Строка внизу поля поручения — о выбранном агенте и только когда есть что сказать (хаб C, холст P3 «Премиум» 29.11.2026):
 * «Авто вкл · пишет клиентам без одобрения», если агент пишет сам; «Запуск … не удался · Посмотреть →» после неудачного
 * последнего запуска (и «требует внимания», «остановлен по лимиту»); «Агент выключен · Посмотреть →», если поручение он сейчас
 * не возьмёт. Беда — на виду и на телефоне: там слова беды переносятся, а не обрезаются многоточием; «Авто вкл» рядом с ней —
 * без пояснения (оно в подсказке и для читалки).
 */
export function NextHubNote({ pick }: Readonly<{ pick: HubPick }>) {
  if (!pick.auto && !pick.note) return <span aria-hidden="true" />;
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-[13px] leading-5 text-fg-2 @2xl:whitespace-nowrap" data-testid="v3-aia-note">
      {pick.auto ? <Auto spelled={!pick.note} /> : null}
      {pick.note ? (
        <>
          {pick.auto ? <span aria-hidden="true">·</span> : null}
          <span className="min-w-0 @2xl:truncate">{pick.note.words}</span>
          <span aria-hidden="true">·</span>
          <Link href={pick.note.href} className="inline-flex min-h-11 shrink-0 items-center gap-0.5 font-medium text-fg underline-offset-[3px] hover:underline focus-visible:underline" data-testid="v3-aia-note-link">
            Посмотреть<span className="sr-only"> {pick.note.target}</span><ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
          </Link>
        </>
      ) : null}
    </p>
  );
}
