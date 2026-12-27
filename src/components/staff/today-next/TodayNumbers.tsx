import { CalendarDaysIcon, CalendarPlusIcon, ClockAlertIcon, HourglassIcon, PhoneIcon, SunIcon, type LucideIcon } from "lucide-react";

import type { TodayBand } from "@/lib/v3/today-queue";
import { TODAY_BAND_WORDS } from "@/lib/v3/today-view";
import { cn } from "@/lib/utils";

const TILE: Readonly<Record<TodayBand, Readonly<{ icon: LucideIcon; tone: string }>>> = {
  overdue: { icon: ClockAlertIcon, tone: "bg-danger-weak text-danger" },
  today: { icon: SunIcon, tone: "bg-bg text-fg" },
  calls: { icon: PhoneIcon, tone: "bg-ok-weak text-ok" },
  waiting: { icon: HourglassIcon, tone: "bg-info-weak text-info" },
  no_step: { icon: CalendarPlusIcon, tone: "bg-warn-weak text-warn" },
  upcoming: { icon: CalendarDaysIcon, tone: "bg-bg text-fg" },
};

/** Клетка на группу; под ними стоят колонки таблицы (`TodayTable`), поэтому клетки равные. */
const COLUMNS: Readonly<Record<number, string>> = { 3: "", 4: "@4xl:grid-cols-4", 5: "@4xl:grid-cols-5", 6: "@4xl:grid-cols-6" };
const CELL = "flex h-full w-full min-w-0 items-center gap-3 rounded-card py-2.5 pr-2 pl-3 text-left";

/**
 * Числа групп одной карточкой. Число — кнопка: оставляет в списке только свою группу, второе нажатие возвращает всё. У ноля нажимать
 * нечего. Красное — только непустое «Просрочено»; «—» — прочитано не целиком.
 */
export function TodayNumbers({ bands, counts, group, onSelect }: Readonly<{
  bands: readonly TodayBand[];
  counts: Readonly<Record<TodayBand, number | null>>;
  group: TodayBand | null;
  onSelect: (band: TodayBand | null) => void;
}>) {
  return (
    <ul aria-label="Числа на сегодня" className={cn("v3-soft-card grid grid-cols-2 p-2 @xl:grid-cols-3", COLUMNS[bands.length])} data-today-numbers="">
      {bands.map((band) => {
        const { icon: Icon, tone } = TILE[band];
        const { label, full } = TODAY_BAND_WORDS[band];
        const count = counts[band];
        // Красное — только когда есть что просрочено: у нуля и у «—» значок обычный.
        const iconTone = band === "overdue" && !count ? "bg-bg text-fg" : tone;
        const content = (
          <>
            <span aria-hidden="true" className={cn("grid size-10 shrink-0 place-items-center rounded-card", iconTone)}><Icon size={20} strokeWidth={1.75} /></span>
            <span className="min-w-0">
              <span className="block truncate t-label text-fg-2">{label}</span>
              <span className="v3-soft-figure block tabular-nums">
                <span className={count === 0 ? "text-fg-3" : band === "overdue" && count !== null ? "text-danger" : undefined}>{count ?? "—"}</span>
              </span>
            </span>
          </>
        );
        return (
          <li key={band} className="min-w-0" data-today-number={band}>
            {count === 0 ? <div className={CELL} title={full}>{content}</div> : (
              <button type="button" aria-pressed={band === group} title={full} onClick={() => onSelect(band === group ? null : band)} className={cn("v3-choice hover:bg-surface-2", CELL)}>
                {content}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
