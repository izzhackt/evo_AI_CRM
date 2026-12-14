import { HelpTip } from "@/components/kit";
import { n, type CasesOverview, type MoneyOverview, type PortalOverview, type SalesOverview, type Unavailable } from "@/lib/v3/reports-overview";

import { PlanRing } from "./PlanRing";

const CARD = "v3-soft-card min-w-0 p-5 @3xl:p-6";

function Label({ text, help }: Readonly<{ text: string; help?: string }>) {
  return (
    <p className="flex items-center gap-1.5 t-label text-fg-2">
      {text}
      {help ? <HelpTip label={`Пояснение: ${text}`}>{help}</HelpTip> : null}
    </p>
  );
}

function Big({ value, unit }: Readonly<{ value: string; unit?: string }>) {
  return (
    <p className="v3-soft-figure mt-2 tabular-nums">
      {value}{unit ? <small> {unit}</small> : null}
    </p>
  );
}

function Failed({ title }: Readonly<{ title: string }>) {
  return (
    <div className={CARD}>
      <Label text={title} />
      <p className="mt-3 t-body-compact text-danger">Не загрузилось. Обновите страницу.</p>
    </div>
  );
}

export function SalesCard({ data }: Readonly<{ data: SalesOverview | Unavailable }>) {
  if (data.status !== "ready") return <Failed title="Продажи за месяц" />;
  return (
    <div className={CARD} data-testid="overview-sales">
      <Label text={`Продажи за ${data.month}`} help="Записи «Отчёта продаж» с датой продажи в этом месяце против плана месяца. Темп: продажи на сегодня, делённые на прошедшие дни и умноженные на дни месяца." />
      <div className="flex items-center justify-between gap-4">
        <Big value={n(data.sales)} unit={data.target !== null ? `из ${n(data.target)}` : undefined} />
        {data.percent !== null ? <PlanRing percent={data.percent} size={72} caption="плана" /> : null}
      </div>
      <p className="mt-3 t-body-compact text-fg-2">
        {data.target === null ? "План месяца не задан"
          : [data.sales >= data.target ? "план выполнен" : data.pace !== null ? `по темпу выйдет ${n(data.pace)}` : null, `осталось ${n(data.daysLeft)} дн.`].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}

export function MoneyCard({ data }: Readonly<{ data: MoneyOverview | Unavailable }>) {
  if (data.status !== "ready") return <Failed title="Получено за месяц" />;
  const [first, ...rest] = data.lines;
  return (
    <div className={CARD} data-testid="overview-money">
      <Label text={`Получено за ${data.month}`} help="Деньги студентов за месяц: платежи в делах по дате оплаты и оплата при продаже из «Отчёта продаж» за этот месяц. Если одни деньги записаны и там и там, берётся большая запись. Каждая валюта отдельно: валюты не складываются." />
      {first ? <Big value={first.amount} /> : <p className="mt-3 t-body-compact text-fg-2">Платежей в этом месяце пока нет</p>}
      {rest.length > 0 ? <ul className="mt-2 grid gap-0.5 t-body-compact tabular-nums text-fg-2">{rest.map((line) => <li key={line.currency}>{line.amount}</li>)}</ul> : null}
    </div>
  );
}

export function CasesCard({ data }: Readonly<{ data: CasesOverview | Unavailable }>) {
  if (data.status !== "ready") return <Failed title="В работе" />;
  return (
    <div className={CARD} data-testid="overview-cases">
      <Label text="В работе" help="Открытые дела студентов у кураторов на сегодня." />
      <Big value={n(data.open)} unit="дел" />
      {data.phases.length > 1 ? <p className="mt-3 t-body-compact text-fg-2">{data.phases.map((p) => `${p.title.toLowerCase()} ${n(p.count)}`).join(" · ")}</p> : null}
    </div>
  );
}

export function PortalCard({ data }: Readonly<{ data: PortalOverview | Unavailable }>) {
  if (data.status !== "ready") return <Failed title="Заходили на портал" />;
  return (
    <div className={CARD} data-testid="overview-portal">
      <Label text="Заходили на портал" help="Дела с открытым порталом, где студент хотя бы раз вошёл. Портал открыт, когда к делу привязан студент." />
      {data.open === 0 ? <p className="mt-3 t-body-compact text-fg-2">Порталы студентам ещё не открыты</p> : <>
        <div className="flex items-center justify-between gap-4">
          <Big value={n(data.visited)} unit={`из ${n(data.open)}`} />
          {data.percent !== null ? <PlanRing percent={data.percent} size={72} /> : null}
        </div>
        <p className="mt-3 t-body-compact text-fg-2">{data.never > 0 ? `ни разу не входили ${n(data.never)}` : "входили все"}</p>
      </>}
    </div>
  );
}
