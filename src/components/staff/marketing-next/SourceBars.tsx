import { ShareMeter, type ChannelKey } from "@/components/staff/marketing/ChannelLabel";
import { MARKETING_MIN_FOR_SHARE, sharePercent } from "@/lib/marketing-view";

import { n } from "./marketing-next-format";

export type SourceRow = Readonly<{ key: string; label: React.ReactNode; channel?: ChannelKey; leads: number }>;

/** Лиды по источникам полосами: подпись, полоса, число и доля. Цвет полосы — у канала из строки; без него нейтральный. */
export function SourceBars({ rows, total, testId }: Readonly<{ rows: readonly SourceRow[]; total: number; testId: string }>) {
  return (
    <ul className="grid gap-3" data-testid={testId}>
      {rows.map((row) => (
        <li key={row.key} data-channel={row.channel} className="grid grid-cols-[minmax(0,1fr)_5rem_5.5rem] items-center gap-x-3 @lg:grid-cols-[minmax(0,1fr)_7.5rem_6rem]">
          <span className="t-body-compact min-w-0 text-fg [overflow-wrap:anywhere]">{row.label}</span>
          <span className="-mt-1.5 block"><ShareMeter part={row.leads} whole={total} /></span>
          <span className="t-body-compact text-right tabular-nums text-fg">
            {n(row.leads)}{total >= MARKETING_MIN_FOR_SHARE ? <span className="text-fg-3"> · {sharePercent(row.leads, total)}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
