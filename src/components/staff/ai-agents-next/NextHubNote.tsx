import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";

import { StatusChip } from "@/components/staff/blocks/StatusChip";

import type { HubPick } from "./hub-start";

/**
 * Строка внизу поля поручения — о выбранном агенте и только когда есть что сказать (хаб C, холст владельца 29.11.2026):
 * «Авто · пишет клиентам без одобрения», если агент пишет сам; «Запуск … не удался · Посмотреть» после неудачного последнего
 * запуска (и «требует внимания», «остановлен по лимиту»); «Агент выключен · Посмотреть», если поручение он сейчас не возьмёт.
 * «Авто» остаётся на виду и рядом с бедой — тогда без слов (они у чипа в подсказке и для читалки).
 */
export function NextHubNote({ pick }: Readonly<{ pick: HubPick }>) {
  if (!pick.auto && !pick.note) return <span aria-hidden="true" />;
  return (
    <p className="flex min-w-0 items-center gap-2 t-meta text-fg-3" data-testid="v3-aia-note">
      {pick.auto ? (
        <span className="shrink-0" data-testid="v3-aia-note-auto">
          <StatusChip label="Авто" tone="warn" title="Агент сам пишет клиентам без одобрения" />
          {pick.note ? <span className="sr-only">: пишет клиентам без одобрения.</span> : null}
        </span>
      ) : null}
      {pick.note ? (
        <>
          <span className="min-w-0 truncate">{pick.note.words}</span>
          <span aria-hidden="true">·</span>
          <Link href={pick.note.href} className="inline-flex min-h-11 shrink-0 items-center gap-0.5 t-caption font-medium text-fg underline-offset-[3px] hover:underline focus-visible:underline" data-testid="v3-aia-note-link">
            Посмотреть<span className="sr-only"> {pick.note.target}</span><ArrowRightIcon aria-hidden="true" className="size-3 shrink-0" strokeWidth={2.25} />
          </Link>
        </>
      ) : (
        <span className="min-w-0 truncate">пишет клиентам без одобрения</span>
      )}
    </p>
  );
}
