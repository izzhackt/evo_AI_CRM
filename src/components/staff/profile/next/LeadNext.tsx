import type { ReactNode } from "react";

import type { LeadNextSource } from "../card/lead-card-types";
import { LeadNextOverview } from "./LeadNextOverview";

/**
 * Карточка лида (`?id=`): у имени — этап и редкое («⋯»), слева то, что заполняет менеджер, справа переписка или заметки и
 * события до низа окна (27.12.2026). Данные те же (`leadWorkParts`), права и команды те же.
 */
export function leadNextParts(source: LeadNextSource): Readonly<{
  header: ReactNode;
  overview: ReactNode;
  /** «Обзор» с «Анкетой» лида с делом под полями слева, в их прокрутке (её собирает `Profile`). */
  overviewWith: (footer: ReactNode) => ReactNode;
  actions: ReactNode;
}> {
  // Над вкладками — только предупреждение; пустой фрагмент, а не null: иначе `Profile` нарисует свою шапку.
  const header = source.financeStop
    ? <p className="t-body-compact font-medium text-danger">Финансовый стоп: {source.financeStop}</p>
    : <></>;
  const overviewWith = (footer: ReactNode) => <LeadNextOverview source={source} footer={footer} />;
  return { header, overview: overviewWith(null), overviewWith, actions: source.actions };
}
