import { WidgetCard } from "@/components/kit";
import type { MarketingOverview } from "@/lib/marketing-contract";
import { contactGroups } from "@/lib/marketing-view";

import { connectionWord } from "./marketing-next-format";
import { SourceBars } from "./SourceBars";

/** «Каналы связи» — через что лид появился в CRM (`source_key`): есть у каждого лида, в отличие от «Откуда узнали». */
export function ContactsCard({ overview }: Readonly<{ overview: MarketingOverview }>) {
  const { cohort } = overview;
  const rows = contactGroups(cohort.sourceKeys, connectionWord).map((group) => ({ key: group.label, label: group.label, leads: group.leads }));
  return (
    <WidgetCard title="Каналы связи" help="Через что лид появился в CRM. Это не ответ на вопрос «откуда узнали». В «Другой источник» входят и карточки, перенесённые из amoCRM." bodyClassName="@container">
      <SourceBars rows={rows} total={cohort.total} testId="marketing-contacts" />
    </WidgetCard>
  );
}
