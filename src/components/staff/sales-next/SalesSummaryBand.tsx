import Link from "next/link";

import { PlanRing } from "@/components/staff/reports-overview/PlanRing";

import { SalesPlanActions } from "./SalesPlanCard";
import { SalesRateSheet } from "./SalesRateSheet";
import type { SalesBandData } from "./sales-next-types";
import type { SalesEvoRates } from "@/lib/sales-evo-rate";

/** План и курс в сводке: форма плана (готовая с сервера), «Перенос данных», курс EVO — у тех, кому их можно менять. */
export type SalesBandActions = Readonly<{ planForm: React.ReactNode | null; importHref: string | null; rates: SalesEvoRates | null; unavailable: boolean }>;

const CARD = "v3-soft-card min-w-0 p-5 @3xl:p-6";

/** Мягкая карточка сводки («Мягкие карточки», как «Главное»): подпись, крупное число (справа — кольцо), под ними пояснение во всю ширину. */
function Cell({ label, children, aside, note }: Readonly<{ label: string; children: React.ReactNode; aside?: React.ReactNode; note?: React.ReactNode }>) {
  return (
    <div className={`${CARD} grid grid-cols-[minmax(0,1fr)_auto] content-start gap-x-4`} data-sales-cell={label}>
      <p className="col-span-2 t-label text-fg-2">{label}</p>
      <div className="col-start-1 min-w-0 self-center">{children}</div>
      {aside ? <div className="col-start-2 row-start-2 self-center">{aside}</div> : null}
      {note ? <div className="col-span-2">{note}</div> : null}
    </div>
  );
}

/** Деньги одной валютой — крупно, остальные валюты строками ниже: валюты не складываются. */
const money = (lines: readonly string[] | undefined) => {
  if (lines === undefined) return <p className="mt-3 t-body-compact text-fg-2">выберите месяц</p>;
  const [first, ...rest] = lines;
  return (
    <>
      <p className="v3-soft-figure is-money mt-2 tabular-nums">{first ?? "—"}</p>
      {rest.length > 0 ? <p className="mt-1 grid gap-0.5 t-body-compact tabular-nums text-fg-2">{rest.map((line) => <span key={line}>{line}</span>)}</p> : null}
    </>
  );
};

/**
 * Сводка «Отчёта продаж» (11.12.2026, «самый простой UX»; облик «Мягкие карточки» 15.12.2026): продажи против плана с кольцом, стоимость,
 * оплачено и долг — те же записи, что в таблице и в «Продажах по менеджерам» (по дате продажи). Деньги — по валюте договора, валюта на
 * своей строке. Под карточками — кнопки плана и курса строкой и предупреждения о данных карточкой: они остаются на виду.
 */
export function SalesSummaryBand({ data, actions }: Readonly<{ data: SalesBandData; actions: SalesBandActions | null }>) {
  const showActions = actions && (actions.planForm || actions.importHref || actions.rates);
  const hint = data.salesError ?? data.plan ?? data.basis;
  return (
    <div className="grid min-w-0 gap-4 @3xl:gap-5" data-testid="v3-sales-summary" data-sales={data.sales ?? undefined}>
      <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-2 @3xl:gap-5 @6xl:grid-cols-4">
        <Cell label="Продажи" aside={data.percent !== null ? <PlanRing percent={data.percent} size={72} caption="плана" /> : undefined}
          note={hint ? <p className={`mt-3 t-body-compact ${data.salesError ? "text-danger" : "text-fg-2"}`}>{hint}</p> : undefined}>
          <p className="v3-soft-figure mt-2 tabular-nums">{data.sales === null ? "—" : data.sales.toLocaleString("ru-RU")}</p>
        </Cell>
        <Cell label="Стоимость">{money(data.money?.cost)}</Cell>
        <Cell label="Оплачено">{money(data.money?.paid)}</Cell>
        <Cell label="Долг">{money(data.money?.debt)}</Cell>
      </div>
      {/* Кнопки плана и курса — строкой на столе; карточка — только для предупреждений о данных: пустой карточки с двумя кнопками нет. */}
      {showActions ? (
        <div className="flex flex-wrap items-center gap-2">
          <SalesPlanActions form={actions.planForm} importHref={actions.importHref} />
          {actions.rates ? <SalesRateSheet rates={actions.rates} /> : null}
        </div>
      ) : null}
      {actions?.unavailable || data.notes.length > 0 || data.rateText ? (
        <div className={`${CARD} grid gap-3`}>
          {actions?.unavailable ? <p role="alert" className="t-body-compact text-fg-2">Не удалось проверить доступ к плану и переносу данных.</p> : null}
          {data.notes.map((note) => (
            <p key={note.text} className="flex flex-wrap items-center gap-x-3 t-body-compact text-fg-2" data-sales-note="">
              <span>{note.text}</span>
              {note.link ? <Link href={note.link.href} className="-my-3 inline-flex min-h-11 items-center underline underline-offset-4 hover:text-fg">{note.link.label}</Link> : null}
            </p>
          ))}
          {data.rateText ? <p className="t-meta text-fg-3" data-sales-rate="">{data.rateText}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
