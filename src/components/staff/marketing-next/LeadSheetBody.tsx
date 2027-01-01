import Link from "next/link";

import { KeyFacts } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { LeadChannelRead } from "@/lib/lead-channel-contract";
import type { MarketingLeadRow } from "@/lib/marketing-contract";
import { formatBishkekMoment, leadRowStageWord } from "@/lib/marketing-view";
import { SALES_STAGE_TITLE } from "@/lib/sales-pipeline-steps";

import { ChannelCell, DealCell } from "./LeadCells";
import { connectionWord } from "./marketing-next-format";

/** Панель лида: все девять данных строки (в таблице на телефоне видны не все) и переход в карточку лида. */
export function LeadSheetBody({ row, saved, onSaved }: Readonly<{ row: MarketingLeadRow; saved?: LeadChannelRead; onSaved: (leadId: string, read: LeadChannelRead) => void }>) {
  return (
    <div className="grid gap-5" data-testid="marketing-lead-sheet">
      <KeyFacts columns={2} facts={[
        { label: "Пришёл", value: <span className="tabular-nums">{formatBishkekMoment(row.createdAt)}</span> },
        { label: "Телефон", value: row.phone ? <span className="tabular-nums">{row.phone}</span> : null },
        { label: "Канал связи", value: connectionWord(row.sourceKey) },
        { label: "Этап", value: leadRowStageWord(row, SALES_STAGE_TITLE) },
        { label: "Откуда узнал", value: <ChannelCell row={row} saved={saved} onSaved={onSaved} /> },
        { label: "Ответственный", value: row.owner?.name ?? "Не назначен" },
        { label: "Кампания", value: row.campaign },
        { label: "Страница", value: row.landingPath ? <span className="break-all">{row.landingPath}</span> : null },
        { label: "Договор и оплата", value: <DealCell row={row} /> },
      ]} />
      <div><Button variant="outline" asChild><Link href={`/profile?id=${row.leadId}`}>Открыть карточку</Link></Button></div>
    </div>
  );
}
