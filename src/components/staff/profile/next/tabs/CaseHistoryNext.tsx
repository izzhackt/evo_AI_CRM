import Link from "next/link";
import type { ReactNode } from "react";

import { KeyFacts } from "@/components/kit/KeyFacts";
import { Button } from "@/components/ui/button";
import { source as sourceWord } from "@/lib/v3/wording";

import { ClampedText } from "../../../blocks/ClampedText";
import { FeedNoteBody } from "../../FeedNoteBody";
import type { CaseHistoryItem, CaseHistoryView } from "../../case-history-view";
import { caseMomentLabel } from "../../case-work-view";
import type { PersonProfile } from "../../types";
import { MoreSheet } from "../MoreSheet";
import { NamedCard } from "../NamedCard";
import { CaseHistoryRemoved } from "./CaseHistoryRemoved";

/** Сколько строк страницы видно сразу: остальные — в панели «Ещё N», дальше — страницы. */
export const CASE_HISTORY_SHOWN = 10;

/** Ссылка на объект строки: тихое подчёркивание, заметное без наведения; цель — 24 px. */
const ROW_LINK = "inline-flex min-h-6 items-center text-fg underline decoration-border-strong underline-offset-4 hover:decoration-fg";

/** Что: заметка — её текст, событие — его слова (ссылкой на объект), переписка — «Переписка» ссылкой и сообщение. */
function What({ item }: Readonly<{ item: CaseHistoryItem }>) {
  if (item.kind === "note") return <FeedNoteBody body={item.body} />;
  if (item.kind === "chat") {
    return (
      <p className="break-words t-body-compact text-fg">
        <Link href={item.href} prefetch={false} className={ROW_LINK}>Переписка</Link>: {item.text}
      </p>
    );
  }
  return (
    <p className="break-words t-body-compact text-fg">
      {item.href ? <Link href={item.href} prefetch={false} className={ROW_LINK}>{item.text}</Link> : item.text}
    </p>
  );
}

/** Строка «Истории»: что, справа — когда; ниже — кто (и что изменено у задачи). Автор неизвестен — строки «кто» нет. */
function HistoryItem({ item, today }: Readonly<{ item: CaseHistoryItem; today: string }>) {
  const who = [item.by, item.kind === "event" && item.changed ? `Изменено: ${item.changed}` : null].filter(Boolean).join(" · ");
  return (
    <li className="py-3 first:pt-0 last:pb-0" data-testid="v3-history-item" data-kind={item.kind}>
      <div className="flex items-baseline gap-x-4">
        <div className="min-w-0 flex-1"><What item={item} /></div>
        <time dateTime={item.at} className="shrink-0 t-meta font-mono tabular-nums text-fg-3">{caseMomentLabel(item.at, today)}</time>
      </div>
      {item.kind === "event" && item.result ? <p className="mt-0.5 t-body-compact text-fg-2"><ClampedText text={`Результат: ${item.result}`} /></p> : null}
      {who ? <p className="mt-0.5 break-words t-meta text-fg-2" data-testid="v3-history-by">{who}</p> : null}
      {item.kind === "event" && item.removed ? <CaseHistoryRemoved removed={item.removed} today={today} /> : null}
    </li>
  );
}

/** Страницы «Истории»: «К последним» и «Более ранние» — оба курсора (заметок и журнала) в адресе. */
function HistoryPager({ olderHref, latestHref }: Readonly<{ olderHref: string | null; latestHref: string | null }>) {
  if (!olderHref && !latestHref) return null;
  return (
    <nav aria-label="Страницы истории" className="flex flex-wrap gap-x-2 border-t border-border pt-1">
      {latestHref ? <Button asChild variant="ghost"><Link href={latestHref} prefetch={false}>К последним</Link></Button> : null}
      {olderHref ? <Button asChild variant="ghost"><Link href={olderHref} prefetch={false}>Более ранние</Link></Button> : null}
    </nav>
  );
}

/**
 * «История» дела (решение владельца 03.12.2026): сверху «Новая заметка» (тот же компонент и те же права, что у бывшей
 * «Ленты»), ниже одна хронология новое сверху — заметки, события журнала, убранные пункты документов с причиной и файлами,
 * последнее сообщение переписки (`caseHistory`); десять строк на странице, остальные — «Ещё N», дальше — страницы;
 * справа «Источник», как раньше. Права чтения те же: журнал закрыт — сказано словами, заметки остаются.
 */
export function CaseHistoryNext({ profile, history, composer, today, olderHref, latestHref }: Readonly<{
  profile: PersonProfile;
  history: CaseHistoryView;
  /** null — писать заметки нельзя (просмотр роли, «Ждут куратора» без права на дело). */
  composer: ReactNode;
  today: string;
  olderHref: string | null;
  latestHref: string | null;
}>) {
  const handoff = profile.handoff;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]" data-testid="v3-history">
      <NamedCard title="История" id="case-history" testId="v3-history-events">
        <div className="grid grid-cols-1 gap-3">
          {composer}
          {history.journalForbidden ? (
            <p className="t-body-compact text-fg-2" data-testid="v3-history-forbidden">Нет доступа к журналу этого дела.</p>
          ) : null}
          {history.items.length > 0 ? (
            <ol className="divide-y divide-border border-t border-border pt-3" data-testid="v3-history-list">
              {history.items.slice(0, CASE_HISTORY_SHOWN).map((item) => <HistoryItem key={item.key} item={item} today={today} />)}
            </ol>
          ) : (
            <p className="border-t border-border pt-3 t-body-compact text-fg-3">Заметок и событий пока нет.</p>
          )}
          {history.items.length > CASE_HISTORY_SHOWN ? (
            <MoreSheet label={`Ещё ${history.items.length - CASE_HISTORY_SHOWN}`} ariaLabel={`Ещё ${history.items.length - CASE_HISTORY_SHOWN} в истории`}
              title="История" testId="v3-history-overflow">
              <ol className="divide-y divide-border" data-testid="v3-history-overflow-items">
                {history.items.slice(CASE_HISTORY_SHOWN).map((item) => <HistoryItem key={item.key} item={item} today={today} />)}
              </ol>
            </MoreSheet>
          ) : null}
          <HistoryPager olderHref={olderHref} latestHref={latestHref} />
        </div>
      </NamedCard>
      <NamedCard title="Источник" testId="v3-history-source">
        <KeyFacts
          columns={1}
          facts={[
            { label: "Откуда", value: sourceWord(profile.source) ?? "Не известно" },
            { label: "Появился", value: profile.arrived },
            { label: "Передан", value: handoff ? (handoff.override ? `${handoff.at} · с исключением из условий` : handoff.at) : null },
          ]}
        />
      </NamedCard>
    </div>
  );
}
