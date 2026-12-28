import Link from "next/link";
import { ChevronRightIcon, PlusIcon, PowerOffIcon } from "lucide-react";

import type { HubModel } from "./hub-model";
import { NextHubRow } from "./NextHubRow";

const ROW = "v3-queue-row relative flex min-h-[66px] items-center gap-3 px-4 py-[11px] @2xl:min-h-[72px] @2xl:py-0 @2xl:ps-[1.125rem] @2xl:pe-4";
const DIVIDER = "absolute inset-x-0 top-0 ms-[4.25rem] h-px bg-border";
/** Зазор и отступ черты — те же, что у строк агентов (`NextHubRow`): с выключателями они уже. */
const spacing = (compact: boolean) => (compact ? { gap: "@2xl:gap-3", line: "@2xl:ms-[4.375rem]" } : { gap: "@2xl:gap-4", line: "@2xl:ms-[4.625rem]" });

/**
 * Агенты без правил — одной строкой (холст владельца 27.11.2026): «Европа, ОАЭ, Турция · Правил пока нет — выключены».
 * Администратору — «Написать правила» (вкладка «Правила агента» первого из них): на компьютере пилюлей, на телефоне вся
 * строка. Остальным — только слова: писать правила им нечем.
 */
function RulesRow({ rules, divider, compact }: Readonly<{ rules: NonNullable<HubModel["rules"]>; divider: boolean; compact: boolean }>) {
  const { gap, line } = spacing(compact);
  return (
    <li className={`${ROW} ${gap}`} data-testid="v3-aia-rules-row">
      {divider ? <span aria-hidden="true" className={`${DIVIDER} ${line}`} /> : null}
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-dashed border-border-strong text-fg-3">
        {rules.href ? <PlusIcon className="size-[18px]" /> : <PowerOffIcon className="size-4" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate t-section text-fg-2">{rules.label}</span>
        <span className="truncate t-body-compact text-fg-3">Правил пока нет — {rules.count === 1 ? "выключен" : "выключены"}</span>
      </span>
      {rules.href ? (
        <>
          <Link
            href={rules.href}
            data-testid="v3-aia-write-rules"
            className="hidden min-h-11 shrink-0 items-center rounded-full border border-border-strong bg-surface px-4 t-label whitespace-nowrap text-fg hover:bg-surface-2 @2xl:inline-flex"
          >
            Написать правила
          </Link>
          <Link href={rules.href} data-queue-open="" className="shrink-0 text-fg-3 after:absolute after:inset-0 @2xl:hidden">
            <span className="sr-only">Написать правила</span>
            <ChevronRightIcon aria-hidden="true" className="size-4" />
          </Link>
        </>
      ) : null}
    </li>
  );
}

/**
 * Список «Всех агентов» (хаб C, `?view=all`; строки — вид v2): одна белая панель строк (`NextHubRow`), агенты без правил свёрнуты
 * в последнюю строку. Назван заголовком страницы «Все агенты» — своего заголовка у панели нет. Ссылка в фокусе клавиатуры
 * прокручивается выше панели вкладок телефона (`scroll-margin-bottom`), иначе панель закрывала бы её строку.
 */
export function NextHubAgents({ rows, rules, canSwitch = false }: Readonly<Pick<HubModel, "rows" | "rules"> & { canSwitch?: boolean }>) {
  return (
    <ul
      aria-label="Агенты"
      className="overflow-hidden rounded-[18px] border border-border bg-surface @2xl:rounded-[20px] [&_a]:scroll-mb-[calc(var(--shell-tabbar,0px)+var(--shell-safe-bottom,0px)+1rem)]"
      data-testid="v3-aia-agents"
    >
      {rows.map((row, index) => <NextHubRow key={row.key} row={row} divider={index > 0} canSwitch={canSwitch} />)}
      {rules ? <RulesRow rules={rules} divider={rows.length > 0} compact={canSwitch} /> : null}
    </ul>
  );
}
