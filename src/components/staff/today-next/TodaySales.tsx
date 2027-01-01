"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { HelpTip } from "@/components/kit/HelpTip";
import { Button } from "@/components/ui/button";
import {
  SALES_PERIODS, SALES_PERIOD_WORDS, salesCounts, salesListHref, salesOwner,
  type SalesPeriod, type SalesSourceFilter,
} from "@/lib/v3/today-sales";
import type { TodaySalesRead } from "@/lib/v3/today-sales-source";
import type { TodayBoard } from "@/lib/v3/today-team";
import { todayHref } from "@/lib/v3/today-view";

import { TodaySalesFunnel } from "./TodaySalesFunnel";
import { TodaySalesSources } from "./TodaySalesSources";
import { useTodayView } from "./useTodayView";

/**
 * «Лиды и конверсия» над очередью отдела продаж (31.12.2026). Цифры трёх периодов уже на странице: период, источник и вкладка
 * человека только выбирают строки. Вкладка не про продажи — карточки нет. Что видит смотрящий (отдел или свои), решила база.
 */
export function TodaySales({ board, read, refreshing }: Readonly<{ board: TodayBoard; read: Exclude<TodaySalesRead, { status: "hidden" }>; refreshing: boolean }>) {
  const router = useRouter();
  const [retrying, retry] = useTransition();
  const retried = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // «Повторить» исчезает вместе с ошибкой: клавиатура переходит на заголовок появившейся карточки, а не в начало страницы.
  useEffect(() => {
    if (!retried.current || read.status !== "available") return;
    retried.current = false;
    if (document.activeElement === document.body) heading.current?.focus();
  }, [read.status]);
  const { selection, asked } = useTodayView(board);
  const [period, setPeriod] = useState<SalesPeriod>("month");
  const [source, setSource] = useState<SalesSourceFilter>("total");
  if (read.status === "unavailable") {
    if (selection.department && selection.department.section !== "sales") return null;
    // Как в списке: занятая кнопка остаётся на месте (`aria-disabled`, не `disabled`) и не теряет фокус.
    const busy = retrying || refreshing;
    return (
      <p role="alert" className="flex min-h-11 flex-wrap items-center gap-x-3 rounded-card border border-border bg-surface px-4 py-1 t-body-compact" data-today-sales="unavailable">
        <span className="text-danger">Лиды и конверсия не прочитались.</span>
        <Button variant="link" className="px-0 aria-disabled:text-fg-3" aria-disabled={busy || undefined} onClick={() => {
          if (busy) return;
          retried.current = true;
          retry(() => router.refresh());
        }}>{busy ? "Загружаем…" : "Повторить"}</Button>
      </p>
    );
  }
  const owner = salesOwner(read.data.scope, board, selection, read.actorMembershipId);
  if (!owner) return null;
  const back = todayHref(selection.who, asked);
  return (
    <section aria-labelledby="today-sales" className="v3-soft-card flex min-w-0 flex-col gap-3 p-4 @container" data-today-sales={read.data.scope}>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-1.5">
          <h2 id="today-sales" ref={heading} tabIndex={-1} className="t-section text-fg">{read.data.scope === "own" ? "Мои лиды и конверсия" : "Лиды и конверсия"}</h2>
          <HelpTip label="Пояснение: лиды и конверсия">
            <p>Лиды, созданные за период по Бишкеку, без прямых заявок на поступление, строк «Отчёта продаж», тестовых лидов и партнёров («Это партнёр»). Лиды на этапе «Сотрудничество» считаются. Месяц — 30 дней.</p>
            <p>Проценты — доля от этих лидов; меньше 10 — только число. Конверсия — переданы в поступление; у свежих лидов она ещё растёт.</p>
            <p>«Квалифицированы» и «Переданы» считаются как в «Маркетинге», встреча — только отмеченная в CRM.</p>
            <p>У перенесённых из amoCRM нет истории этапов: квалификация и встречи у них занижены. Сделки, закрытые до переноса, здесь не все, поэтому с теми днями не сравниваем.</p>
            <p>Вне итога только «Звонки (авто)» — карточки, заведённые телефонией с незнакомых номеров.</p>
          </HelpTip>
        </div>
        <div role="group" aria-label="Период" className="v3-segments flex w-fit items-center rounded-ctl px-0.5">
          {SALES_PERIODS.map((key) => (
            <button key={key} type="button" aria-pressed={key === period} onClick={() => setPeriod(key)} className="v3-choice inline-flex min-h-11 items-center rounded-card px-4 t-label text-fg-2 hover:text-fg">{SALES_PERIOD_WORDS[key].label}</button>
          ))}
        </div>
      </header>
      <TodaySalesSources rows={read.data.rows} period={period} owner={owner} selected={source} onSelect={setSource} />
      <TodaySalesFunnel counts={salesCounts(read.data.rows, period, owner, source)} period={period} href={(step) => salesListHref(back, { step, period, source })} />
    </section>
  );
}
