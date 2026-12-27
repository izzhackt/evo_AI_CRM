"use client";

import { PageShell } from "@/components/kit";
import { todayDateLabel } from "@/lib/v3/today-queue";
import { todayTabRows } from "@/lib/v3/today-view";

import { TodayNext } from "./TodayNext";
import { TodayTabs } from "./TodayTabs";
import { useTodayView } from "./useTodayView";

/**
 * «Сегодня» целиком: рамка страницы (число дня под заголовком, у руководителя — вкладки людей) и список. Страница `/main` показывает
 * её через `TodayNextLazy`: одним куском, который грузится, только когда он рисуется (у остальных сотрудников этих клиентских кусков
 * в первой загрузке нет). Облик — мягкие карточки «Отчётов» (`look="soft"`).
 */
export function TodayNextPage(props: React.ComponentProps<typeof TodayNext>) {
  const { selection, asked } = useTodayView(props.board);
  const rows = todayTabRows(props.board, selection, asked);
  return (
    <PageShell
      title="Сегодня"
      testId="v3-operational-dashboard"
      look="soft"
      meta={<time dateTime={props.queue.today}>{todayDateLabel(props.queue.today)}</time>}
      tabs={rows.length ? <TodayTabs rows={rows} group={asked} /> : undefined}
    >
      <TodayNext {...props} />
    </PageShell>
  );
}
