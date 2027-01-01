"use client";

import Link from "next/link";

import { HelpTip } from "@/components/kit";
import { StatusChip } from "@/components/staff/blocks/StatusChip";
import type { FinanceDashboard, Money, MoneyBlock } from "@/lib/v3/finance-dashboard";

import { amount, DEBT_RULE } from "./StudentDebtsNext";

const HELP = {
  received: "Деньги студентов за месяц: платежи в делах по дате оплаты и оплата при продаже из «Отчёта продаж». Если одни деньги записаны и там и там, берётся большая запись. SOM и KGS — одни и те же сомы. Валюты не складываются; «≈ сом» — по курсу EVO.",
  expected: "Неоплаченные платежи по графику активных дел со сроком от сегодня вперёд: на сколько дней — сказано под суммой. «Без срока» — платежи без даты: в график они не попадают.",
  overdue: "Неоплаченные платежи активных дел, срок которых прошёл (по Бишкеку), — те же, что в задаче куратора «Платёж просрочен». Платежи без срока просроченными не считаются.",
};

const list = (lines: readonly Money[]) => lines.map((line) => amount(line.minor, line.currency)).join(" · ");

function Tile({ label, help, testId, children }: Readonly<{ label: string; help: string; testId: string; children: React.ReactNode }>) {
  return (
    <li className="v3-soft-card min-w-0 p-5" data-testid={testId}>
      <p className="flex min-h-6 items-center gap-1.5 t-label text-fg-2">{label}<HelpTip label={`Пояснение: ${label}`}>{help}</HelpTip></p>
      {children}
    </li>
  );
}

const failed = <p className="mt-3 t-body-compact text-danger">Не загрузилось. Обновите страницу.</p>;

/** Крупные суммы по валютам: каждая своей строкой; красным — только проблема. */
function Figures({ lines, tone, empty }: Readonly<{ lines: readonly Money[]; tone?: "danger"; empty: string }>) {
  if (lines.length === 0) return <p className="mt-3 t-body-compact text-fg-2">{empty}</p>;
  return (
    <ul className="mt-2 grid gap-0.5">
      {lines.map((line) => (
        <li key={line.currency} className={`v3-soft-figure is-money tabular-nums ${tone === "danger" ? "text-danger!" : ""}`}>{amount(line.minor, line.currency)}</li>
      ))}
    </ul>
  );
}

const Soms = ({ text }: Readonly<{ text: string | null }>) => text ? <p className="mt-1 t-body-compact tabular-nums text-fg-2">{text}</p> : null;

function MoneyFigures({ block, tone, empty }: Readonly<{ block: MoneyBlock; tone?: "danger"; empty: string }>) {
  return <><Figures lines={block.lines} tone={tone} empty={empty} /><Soms text={block.soms} /></>;
}

export function FinanceTiles({ dashboard }: Readonly<{ dashboard: FinanceDashboard }>) {
  const { received, expected, overdue, debt, month } = dashboard;
  return (
    <ul className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-4" aria-label="Главные цифры">
      <Tile label={`Получено за ${month}`} help={HELP.received} testId="finance-received">
        {received.status === "failed" ? failed : <MoneyFigures block={received} empty="Платежей в этом месяце пока нет" />}
      </Tile>
      <Tile label="Ждём по графику" help={HELP.expected} testId="finance-expected">
        {expected.status === "failed" ? failed : <>
          <MoneyFigures block={expected} empty={`В ближайшие ${expected.days} дней по графику ничего не ждём`} />
          {expected.lines.length > 0 ? <p className="mt-2 t-meta text-fg-2">за {expected.days} дней вперёд · студентов: {expected.students}</p> : null}
          {/* Платежи без даты не станут ни ожидаемыми, ни просроченными: это видно сразу. */}
          {expected.undated.length > 0 ? <p className="mt-2 tabular-nums" data-testid="finance-undated"><StatusChip label={`Без срока: ${list(expected.undated)}`} tone="warn" wrap /></p> : null}
        </>}
      </Tile>
      <Tile label="Просрочено" help={HELP.overdue} testId="finance-overdue">
        {overdue.status === "failed" ? failed : <>
          <MoneyFigures block={overdue} tone="danger" empty="Просроченных платежей нет" />
          {overdue.students > 0 ? <p className="mt-2 t-meta text-fg-2">студентов: {overdue.students}</p> : null}
          {overdue.lines.length === 0 && expected.status !== "failed" && expected.undated.length > 0
            ? <p className="mt-2 t-meta text-fg-2">Платежи без срока просроченными не считаются.</p> : null}
        </>}
      </Tile>
      <Tile label="Долг по договорам" help={DEBT_RULE} testId="finance-debt">
        {debt.status === "failed" ? failed : debt.lines.length === 0 ? <p className="mt-3 t-body-compact text-fg-2">Долгов нет</p> : <>
          <ul className="mt-2 grid gap-2">
            {debt.lines.map((line) => (
              <li key={line.currency} className="min-w-0">
                <p className="v3-soft-figure is-money tabular-nums">{amount(line.debtMinor, line.currency)}</p>
                <p className="t-meta tabular-nums text-fg-2">договоры {amount(line.costMinor, line.currency)} · оплачено {amount(line.paidMinor, line.currency)}</p>
              </li>
            ))}
          </ul>
          <Soms text={debt.soms} />
          <p className="mt-2 t-meta"><Link href="#debts" className="text-accent-text underline underline-offset-4">Кто должен</Link></p>
        </>}
      </Tile>
    </ul>
  );
}
