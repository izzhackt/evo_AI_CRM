import Link from "next/link";

import { Card } from "@/components/ui/card";

import { SalesPlanActions } from "./SalesPlanCard";
import { SalesRateSheet } from "./SalesRateSheet";
import type { SalesBandData } from "./sales-next-types";
import type { SalesEvoRates } from "@/lib/sales-evo-rate";

/** План и курс в сводке: форма плана (готовая с сервера), «Перенос данных», курс EVO — у тех, кому их можно менять. */
export type SalesBandActions = Readonly<{ planForm: React.ReactNode | null; importHref: string | null; rates: SalesEvoRates | null; unavailable: boolean }>;

const LINES = "grid gap-0.5 t-item tabular-nums whitespace-nowrap";

/** Ячейка сводки. Сетка 2×2 на узкой карточке и 4 в ряд от 44rem — границы ставит сама ячейка по своему номеру. */
function Cell({ index, label, children, hint }: Readonly<{ index: number; label: string; children: React.ReactNode; hint?: string | null }>) {
  const edge = [index % 2 === 1 ? "border-s" : "", index >= 2 ? "border-t @min-[44rem]:border-t-0" : "", index === 2 ? "@min-[44rem]:border-s" : ""].join(" ");
  return (
    <div className={`grid min-w-0 content-start gap-1 border-border px-4 py-3 ${edge}`} data-sales-cell={label}>
      <p className="t-caption text-fg-3">{label}</p>
      {children}
      {hint ? <p className="t-meta text-fg-3">{hint}</p> : null}
    </div>
  );
}

const money = (lines: readonly string[] | undefined) => (lines === undefined ? <p className="t-body-compact text-fg-3">выберите месяц</p>
  : lines.length === 0 ? <p className="t-item text-fg-3">—</p> : <p className={LINES}>{lines.map((line) => <span key={line}>{line}</span>)}</p>);

/**
 * Сводка «Отчёта продаж» одной карточкой (11.12.2026, «самый простой UX»): продажи против плана, стоимость, оплачено и долг — те же записи,
 * что в таблице и в «Продажах по менеджерам» (по дате продажи). Деньги — по валюте договора, валюта на своей строке. Под числами —
 * действия (план, курс, перенос) и предупреждения о данных: они остаются на виду.
 */
export function SalesSummaryBand({ data, actions }: Readonly<{ data: SalesBandData; actions: SalesBandActions | null }>) {
  const showActions = actions && (actions.planForm || actions.importHref || actions.rates);
  return (
    <Card size="sm" className="@container gap-0 py-0 data-[size=sm]:gap-0 data-[size=sm]:py-0" data-testid="v3-sales-summary" data-sales={data.sales ?? undefined}>
      <div className="grid grid-cols-2 @min-[44rem]:grid-cols-4">
        <Cell index={0} label="Продажи" hint={data.salesError ?? data.plan ?? data.basis}>
          <p className="t-figure text-fg">{data.sales === null ? "—" : data.sales.toLocaleString("ru-RU")}</p>
        </Cell>
        <Cell index={1} label="Стоимость">{money(data.money?.cost)}</Cell>
        <Cell index={2} label="Оплачено">{money(data.money?.paid)}</Cell>
        <Cell index={3} label="Долг">{money(data.money?.debt)}</Cell>
      </div>
      {showActions || data.notes.length > 0 || data.rateText ? (
        <div className="grid gap-2 border-t border-border px-4 py-3">
          {showActions ? (
            <div className="flex flex-wrap items-center gap-2">
              <SalesPlanActions form={actions.planForm} importHref={actions.importHref} />
              {actions.rates ? <SalesRateSheet rates={actions.rates} /> : null}
            </div>
          ) : null}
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
    </Card>
  );
}
