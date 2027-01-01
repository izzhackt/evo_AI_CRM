import { QueueTabLink } from "@/components/staff/queue/QueueTabLink";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { MarketingNextProps } from "./marketing-next-types";

/**
 * Период: ссылки (период живёт в адресе — экран можно переслать и вернуться назад; пока сервер отвечает, крутится значок), а у «Периода» — форма
 * из двух обязательных дат методом GET: диапазон с одним концом сервер молча заменил бы месяцем. Фильтры лидов форма несёт
 * скрытыми полями (`hidden`), как раньше.
 */
export function MarketingPeriodBar({ period }: Readonly<{ period: NonNullable<MarketingNextProps["period"]> }>) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      {/* Без общей рамки (14.11.2026): период рядом с вкладками и такой же лёгкий. */}
      <nav aria-label="Период" className="min-w-0">
        <ul className="flex min-w-0 flex-wrap items-center gap-0.5">
          {period.choices.map((choice) => (
            <li key={choice.key}>
              <QueueTabLink href={choice.href} current={choice.active} prefetch={false} className="v3-choice t-label inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-nav px-2.5 text-fg-2 hover:bg-surface-2 hover:text-fg">
                {choice.title}
              </QueueTabLink>
            </li>
          ))}
        </ul>
      </nav>
      {period.range ? (
        <form method="get" action="/marketing" className="flex flex-wrap items-end gap-2" aria-label="Свой период">
          {Object.entries(period.hidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
          <input type="hidden" name="period" value="custom" />
          <div className="grid gap-1"><Label htmlFor="mk-from">Начало</Label><Input id="mk-from" type="date" name="from" required defaultValue={period.range.from} max={period.range.max} className="w-40" /></div>
          <div className="grid gap-1"><Label htmlFor="mk-to">Конец</Label><Input id="mk-to" type="date" name="to" required defaultValue={period.range.to} max={period.range.max} className="w-40" /></div>
          <Button type="submit" variant="outline">Показать</Button>
        </form>
      ) : null}
    </div>
  );
}
