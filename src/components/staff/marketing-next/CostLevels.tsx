import { KeyFacts } from "@/components/kit";
import type { MarketingOverview } from "@/lib/marketing-contract";
import { costPerLead, formatPerLead } from "@/lib/marketing-view";

import { leadsWord } from "./marketing-next-format";

/**
 * «Цена лида из Instagram-рекламы» по трём уровням: по метке, со слов клиента и вместе с лидами без известного источника.
 * Расход в разных валютах — слова вместо цены, валюты не складываются; меньше 10 лидов — только их число.
 */
export function CostLevels({ overview }: Readonly<{ overview: MarketingOverview }>) {
  const cost = costPerLead(overview);
  if (cost.status === "no_spend") return null;
  return (
    <div data-testid="marketing-cost" className="grid gap-2">
      <h3 className="t-item text-fg">Цена лида из Instagram-рекламы</h3>
      {cost.status === "mixed_currencies"
        ? <p className="t-body-compact text-fg-2">Расход в разных валютах ({cost.currencies.join(", ")}): цена не считается, валюты не складываются.</p>
        : (
          <KeyFacts columns={3} facts={cost.levels.map((level) => ({
            label: level.title,
            value: (
              <span data-cost-level={level.key}>
                {level.leads === 0 ? <><span className="t-item">—</span> <span className="text-fg-3">лидов нет</span></>
                  : level.perLeadMinor === null ? <><span className="t-item">—</span> <span className="text-fg-3">мало лидов для цены: {leadsWord(level.leads)}</span></>
                  : <><span className="t-item tabular-nums">{formatPerLead(level.perLeadMinor, cost.currency)}</span> <span className="text-fg-3">на {leadsWord(level.leads)}</span></>}
              </span>
            ),
          }))} />
        )}
    </div>
  );
}
