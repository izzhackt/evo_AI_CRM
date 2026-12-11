import { WidgetCard } from "@/components/kit";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import type { SalesManagersData, SalesManagersLine } from "./sales-next-types";

const sums = (lines: readonly string[]) => (lines.length > 0 ? lines.map((line) => <span key={line} className="block whitespace-nowrap">{line}</span>) : "—");

/**
 * «Продажи по менеджерам»: число продаж, стоимость и долг каждого менеджера и итог — по тем же записям и правилам, что сводка над ней
 * (итог равен «Продажам» сводки). Суммы — по валюте договора, валюта на своей строке. Продаж нет — карточки нет. Порог раскладки — по
 * ширине карточки: уже 37rem таблица от края до края и прокручивается вбок.
 */
export function SalesManagerSummaryCard({ data, caption }: Readonly<{ data: SalesManagersData | null; caption: string }>) {
  if (!data || data.managers.length === 0) return null;
  const row = (line: SalesManagersLine, total: boolean) => (
    <TableRow key={line.name + (total ? ":total" : "")} className={total ? "border-t-2 border-border font-medium" : undefined} data-summary-row={total ? "total" : "manager"}>
      <TableCell className="min-w-28 max-w-56 whitespace-normal break-words">{line.name}</TableCell>
      <TableCell className="text-right tabular-nums">{line.count.toLocaleString("ru-RU")}</TableCell>
      <TableCell className="text-right tabular-nums">{sums(line.cost)}</TableCell>
      <TableCell className="text-right tabular-nums">{sums(line.debt)}</TableCell>
    </TableRow>
  );
  return (
    <WidgetCard title="Продажи по менеджерам" help={caption} bodyClassName="@container p-0">
      <div className="overflow-x-auto @min-[37rem]:px-5" data-testid="sales-manager-summary" role="region" aria-label="Продажи по менеджерам" tabIndex={0}>
        <Table className="@min-[37rem]:w-auto @min-[37rem]:min-w-[34rem]">
          <TableHeader>
            <TableRow>
              <TableHead>Менеджер</TableHead>
              <TableHead className="text-right">Продаж</TableHead>
              <TableHead className="text-right">Стоимость</TableHead>
              <TableHead className="text-right">Долг</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.managers.map((line) => row(line, false))}
            {row(data.total, true)}
          </TableBody>
        </Table>
      </div>
    </WidgetCard>
  );
}
