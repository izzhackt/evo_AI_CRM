"use client";

import { AlertTriangleIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { WidgetCard } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { MarketingOverview } from "@/lib/marketing-contract";
import { hasSpendRecords, isEmptyOverview, marketingSignals, nextSpendStart, unknownSource } from "@/lib/marketing-view";

import { n, ofLeadsWord } from "./marketing-next-format";
import type { MarketingOverviewBody } from "./marketing-next-types";
import { QuickSpendForm } from "./QuickSpendForm";
import { SpendAddSheet } from "./SpendAddSheet";

// Форма расхода прижата к низу строки (подпись над полями), строка из текста и кнопки — по центру.
function Item({ name, warn, action, form, children }: Readonly<{ name: string; warn?: boolean; action?: React.ReactNode; form?: boolean; children: React.ReactNode }>) {
  return (
    <li className={`flex flex-wrap ${form ? "items-end" : "items-center"} justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0`} data-todo={name}>
      <div className="flex min-w-0 items-start gap-2">
        {warn ? <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-[18px] shrink-0 text-warn" /> : null}
        <div className="min-w-0 t-body-compact text-fg">{children}</div>
      </div>
      {action}
    </li>
  );
}

/**
 * «Что сделать» — только то, что ждёт действия: записать расход (без него нет цены лида), разметить источник, проверить
 * расход без лидов, разобрать расхождение договоров с «Отчётом продаж». Нечего делать — карточки нет.
 */
export function TodoCard({ overview, body }: Readonly<{ overview: MarketingOverview; body: MarketingOverviewBody }>) {
  // После записи расхода сервер присылает новые числа, и пункт исчез бы вместе с ответом: строка «записан» держится до смены периода.
  const rangeKey = `${body.range.from}:${body.range.to}`;
  const [savedFor, setSavedFor] = useState<string | null>(null);
  const saved = savedFor === rangeKey;
  const onSaved = () => setSavedFor(rangeKey);
  const signals = marketingSignals(overview, body.recent);
  const spendDue = !hasSpendRecords(overview) && !isEmptyOverview(overview);
  const { unknown } = unknownSource(overview);
  const manyUnknown = signals.some((signal) => signal.key === "unknown_share");
  const lull = signals.find((signal) => signal.key === "spend_without_leads");
  const recon = overview.sales.reconciliation;
  if (!spendDue && !saved && unknown === 0 && !lull && recon.matches) return null;
  return (
    <WidgetCard title="Что сделать">
      <ul className="divide-y divide-border" data-testid="marketing-todo">
        {spendDue || saved ? (
          <Item name="spend" form={!saved} action={<SpendAddSheet quiet label="Другие даты или кампания" requestId={body.addId} defaultStart={nextSpendStart(overview, body.range)} defaultEnd={body.range.to} onSaved={onSaved} />}>
            {saved ? <p role="status">Расход записан.</p> : <QuickSpendForm key={rangeKey} requestId={body.quickId} range={body.range} rangeLabel={body.rangeLabel} onSaved={onSaved} />}
          </Item>
        ) : null}
        {unknown > 0 ? (
          <Item name="unknown" warn={manyUnknown} action={<Button variant="outline" asChild><Link href={body.unknownHref}>Указать источник</Link></Button>}>
            Не известно, откуда узнали, — у {ofLeadsWord(unknown)}{overview.cohort.cabinetForms > 0 ? " (без регистраций на Портале)" : ""}
          </Item>
        ) : null}
        {lull ? <Item name="lull" warn>{lull.text}</Item> : null}
        {recon.matches ? null : (
          <Item name="recon" warn action={<Button variant="outline" asChild><Link href={body.channelsHref}>Проверить</Link></Button>}>
            Договоры по каналам не сходятся с «Отчётом продаж»: {recon.difference > 0 ? "+" : ""}{n(recon.difference)}
          </Item>
        )}
      </ul>
    </WidgetCard>
  );
}
