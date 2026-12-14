import Link from "next/link";

import type { ReportsOverview } from "@/lib/v3/reports-overview";

import { CasesCard, MoneyCard, PortalCard, SalesCard } from "./OverviewCards";

/**
 * «Главное»: сверху четыре карточки «как дела», ниже — что требует внимания, срочное первым. Пункт списка — одна строка: точка,
 * что случилось, сколько и куда идти. Красная точка — срочно (просрочено, ниже плана); у неё всегда есть слово для читалки.
 */
export function ReportsOverviewView({ overview }: Readonly<{ overview: ReportsOverview }>) {
  const { signals } = overview;
  const wide = overview.money ? "@6xl:grid-cols-4" : "@6xl:grid-cols-3";
  return (
    <div className="grid min-w-0 gap-4 @3xl:gap-5" data-testid="reports-overview">
      <div className={`grid grid-cols-1 gap-4 @3xl:grid-cols-2 @3xl:gap-5 ${wide}`}>
        <SalesCard data={overview.sales} />
        {overview.money ? <MoneyCard data={overview.money} /> : null}
        <CasesCard data={overview.cases} />
        <PortalCard data={overview.portal} />
      </div>
      <section className="v3-soft-card min-w-0 p-5 @3xl:p-6" aria-labelledby="overview-attention" data-testid="overview-attention">
        <div className="flex items-center gap-2">
          <h2 id="overview-attention" className="t-section">Требует внимания</h2>
          {signals.length > 0 ? <span className="v3-soft-count tabular-nums" aria-hidden="true">{signals.length}</span> : null}
        </div>
        {signals.length === 0 ? (
          <p className="mt-3 t-body-compact text-fg-2">Срочного нет.</p>
        ) : (
          <ul className="mt-2">
            {signals.map((signal) => (
              <li key={signal.id} className="v3-attention-row">
                <span className={signal.urgent ? "v3-attention-dot is-urgent" : "v3-attention-dot"} aria-hidden="true" />
                <span className="min-w-0 t-body">
                  {signal.urgent ? <span className="sr-only">Срочно. </span> : null}
                  {signal.text}
                </span>
                <span className="v3-attention-value tabular-nums">{signal.value}</span>
                <Link href={signal.href} className="v3-attention-link">{signal.action}<span className="sr-only">: {signal.text}</span></Link>
              </li>
            ))}
          </ul>
        )}
        {overview.missing > 0 ? <p role="status" className="mt-3 t-meta text-danger">Часть данных не загрузилась: список может быть неполным.</p> : null}
      </section>
    </div>
  );
}
