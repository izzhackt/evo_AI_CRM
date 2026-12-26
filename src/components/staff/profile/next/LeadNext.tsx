import type { ReactNode } from "react";

import type { LeadNextSource } from "../card/lead-card-types";
import { LeadNextOverview } from "./LeadNextOverview";

/**
 * Карточка лида (`?id=`): у имени — этап и редкое («⋯»), слева то, что заполняет менеджер, справа то, что происходило, с
 * одним полем ввода (26.12.2026, «simple as possible»). Данные те же (`leadWorkParts`), права и команды те же.
 */
export function leadNextParts(source: LeadNextSource): Readonly<{ header: ReactNode; overview: ReactNode; actions: ReactNode }> {
  // Над вкладками — только предупреждение; пустой фрагмент, а не null: иначе `Profile` нарисует свою шапку.
  const header = source.financeStop
    ? <p className="t-body-compact font-medium text-danger">Финансовый стоп: {source.financeStop}</p>
    : <></>;
  return { header, overview: <LeadNextOverview source={source} />, actions: source.actions };
}
