import Link from "next/link";

import { WidgetCard } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { ChannelLabel, type ChannelKey } from "@/components/staff/marketing/ChannelLabel";
import { LEAD_CHANNELS } from "@/lib/lead-channel-contract";
import type { MarketingOverview } from "@/lib/marketing-contract";
import { unknownSource } from "@/lib/marketing-view";

import { SourceBars, type SourceRow } from "./SourceBars";

/** «Откуда узнали» — ответ клиента или метка сайта; только каналы с лидами. Анкеты Портала — своей строкой, не «Не известно». */
export function HeardCard({ overview, channelsHref }: Readonly<{ overview: MarketingOverview; channelsHref: string }>) {
  const { cohort } = overview;
  const { unknown } = unknownSource(overview);
  const rows: SourceRow[] = [
    ...cohort.channels.filter((row) => row.channel !== "unknown").map((row) => ({ key: row.channel as ChannelKey, title: LEAD_CHANNELS[row.channel], leads: row.leads })),
    { key: "unknown" as ChannelKey, title: LEAD_CHANNELS.unknown, leads: unknown },
    { key: "cabinet" as ChannelKey, title: "Регистрации на Портале", leads: cohort.cabinetForms },
  ].filter((row) => row.leads > 0).map((row) => ({ key: row.key, channel: row.key, leads: row.leads, label: <ChannelLabel channel={row.key}>{row.title}</ChannelLabel> }));
  return (
    <WidgetCard
      title="Откуда узнали"
      help="Что ответил клиент или показала метка сайта. Квалификация, договоры и оплаты по этим источникам — во вкладке «Каналы»."
      actions={<Button variant="outline" asChild><Link href={channelsHref}>Все каналы</Link></Button>}
      bodyClassName="@container"
    >
      <SourceBars rows={rows} total={cohort.total} testId="marketing-heard" />
    </WidgetCard>
  );
}
