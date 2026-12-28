import Link from "next/link";

import type { SalesEvoRates } from "@/lib/sales-evo-rate";

import { SalesPlanActions } from "./SalesPlanCard";
import { SalesRateSheet } from "./SalesRateSheet";
import { SalesCurrencyTable, SalesPlanTable, SalesRatesTable } from "./SalesSummaryTables";
import type { SalesSheetSummaryData } from "./sales-next-types";

/** План и курс в сводке: форма плана (готовая с сервера), «Перенос данных», курс EVO — у тех, кому их можно менять. */
export type SalesSummaryActions = Readonly<{ planForm: React.ReactNode | null; importHref: string | null; rates: SalesEvoRates | null; unavailable: boolean }>;

/**
 * Сводка «Отчёта продаж» как в таблице отдела (владелец 27.12.2026): план и факт по менеджерам, поступления по валютам и строка
 * курсов; под ними кнопки плана и курса и предупреждения о данных (остаются на виду).
 */
export function SalesExcelSummary({ data, actions }: Readonly<{ data: SalesSheetSummaryData; actions: SalesSummaryActions | null }>) {
  const { summary } = data;
  const showActions = actions && (actions.planForm || actions.importHref || actions.rates);
  return (
    <div className="grid min-w-0 gap-3" data-testid="v3-sales-summary" data-sales={summary?.total.fact ?? data.sales ?? undefined}>
      {summary ? (
        <div className="grid min-w-0 items-start gap-3 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <SalesPlanTable summary={summary} />
          <SalesCurrencyTable summary={summary} />
        </div>
      ) : data.sales !== null ? <p className="t-body-compact text-fg">Продаж за период: <span className="tabular-nums">{data.sales.toLocaleString("ru-RU")}</span></p> : null}
      <SalesRatesTable rates={data.rates} />
      {showActions ? (
        <div className="flex flex-wrap items-center gap-2">
          <SalesPlanActions form={actions.planForm} importHref={actions.importHref} />
          {actions.rates ? <SalesRateSheet rates={actions.rates} /> : null}
        </div>
      ) : null}
      {actions?.unavailable ? <p role="alert" className="t-body-compact text-fg-2">Не удалось проверить доступ к плану и переносу данных.</p> : null}
      {data.notes.length > 0 ? (
        <ul className="grid gap-1">
          {data.notes.map((note) => (
            <li key={note.text} className="flex flex-wrap items-center gap-x-3 t-body-compact text-fg-2" data-sales-note="">
              <span>{note.text}</span>
              {note.link ? <Link href={note.link.href} className="-my-3 inline-flex min-h-11 items-center underline underline-offset-4 hover:text-fg">{note.link.label}</Link> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
