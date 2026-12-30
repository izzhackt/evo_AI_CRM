import type { DepartmentReportsRead } from "../department-reports-contract.ts";
import type { FinanceScheduleRead } from "../finance-dashboard-contract.ts";
import type { MonthReceivedRead } from "../month-received-contract.ts";
import type { PortalUsageRead } from "../portal-usage-contract.ts";
import type { SalesCountRead } from "../sales-numbers-contract.ts";
import type { StudentDebtsRead } from "../student-debts-contract.ts";
import { admissionsPhaseCounts } from "./department-reports-view.ts";

/**
 * Вкладка «Главное» страницы «Отчёты» (направление «Мягкие карточки», выбор владельца 14.12.2026): четыре карточки «как дела»
 * и список «Требует внимания». Всё считается из уже готовых чтений базы; чего база не знает (прошлый год, даты этапов, старение
 * долга), того на экране нет. Карточка, чьё чтение не удалось, говорит об этом, а не рисует ноль.
 */

export type OverviewInputs = Readonly<{
  /** Сегодня по поясу организации, `YYYY-MM-DD`. */
  today: string;
  sales: SalesCountRead;
  /** План продаж месяца (число): `null` — не задан, `"unavailable"` — не прочитан. */
  target: number | null | "unavailable";
  /** «Получено за месяц» из дел и «Отчёта продаж» (445); `denied` — карточки нет. */
  payments: MonthReceivedRead;
  departments: DepartmentReportsRead;
  debts: StudentDebtsRead;
  /** График платежей (513): просрочка — сигнал; нет чтения — строки нет. */
  schedule?: FinanceScheduleRead;
  portal: PortalUsageRead;
}>;

export type Unavailable = Readonly<{ status: "unavailable" }>;

export type SalesOverview = Readonly<{
  status: "ready"; month: string; sales: number; target: number | null;
  /** Доля плана, 0–100+; `null` — плана нет. */
  percent: number | null;
  /** Продажи к концу месяца при нынешнем темпе; считается с 7-го дня месяца и только при плане. */
  pace: number | null;
  daysLeft: number;
}>;
export type MoneyLine = Readonly<{ currency: string; amount: string }>;
export type MoneyOverview = Readonly<{ status: "ready"; month: string; lines: readonly MoneyLine[] }>;
export type CasesOverview = Readonly<{ status: "ready"; open: number; phases: readonly Readonly<{ title: string; count: number }>[] }>;
export type PortalOverview = Readonly<{ status: "ready"; open: number; visited: number; percent: number | null; never: number }>;

export type Signal = Readonly<{ id: string; urgent: boolean; text: string; value: string; href: string; action: string }>;

export type ReportsOverview = Readonly<{
  sales: SalesOverview | Unavailable;
  money: MoneyOverview | Unavailable | null;
  cases: CasesOverview | Unavailable;
  portal: PortalOverview | Unavailable;
  signals: readonly Signal[];
  /** Сколько чтений для списка не удалось: список может быть неполным, и экран это говорит. */
  missing: number;
}>;

export const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
export const n = (value: number) => value.toLocaleString("ru-RU");

/** «48 200 USD» из минимальных единиц (строка из базы), без пересчёта валют. */
export function moneyText(minor: string | number, currency: string): string {
  const value = typeof minor === "string" ? Number(BigInt(minor)) / 100 : minor / 100;
  return `${number.format(value)} ${currency}`;
}

const tab = (key: string) => `/finance?tab=${key}`;

export function reportsOverview(input: OverviewInputs): ReportsOverview {
  const [year, month, day] = input.today.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthWord = MONTHS[month - 1];
  const signals: Signal[] = [];
  let missing = 0;

  let sales: SalesOverview | Unavailable = { status: "unavailable" };
  if (input.sales.status === "available" && input.target !== "unavailable") {
    const count = input.sales.count.sales;
    const target = input.target && input.target > 0 ? input.target : null;
    const pace = target !== null && day >= 7 ? Math.round((count * daysInMonth) / day) : null;
    sales = {
      status: "ready", month: monthWord, sales: count, target,
      percent: target !== null ? Math.round((count / target) * 100) : null, pace, daysLeft: daysInMonth - day,
    };
    if (target !== null && pace !== null && pace < target && count < target) {
      signals.push({ id: "pace", urgent: true, text: `По темпу продаж ${monthWord} закроется ниже плана`, value: `${n(pace)} из ${n(target)}`, href: tab("sales"), action: "Продажи" });
    }
  } else missing += 1;

  let money: MoneyOverview | Unavailable | null = null;
  if (input.payments.status === "unavailable") { money = { status: "unavailable" }; missing += 1; }
  else if (input.payments.status === "available") {
    const lines = input.payments.received.totals.map((t) => ({ currency: t.currency, amount: moneyText(t.receivedMinor, t.currency) }));
    money = { status: "ready", month: monthWord, lines };
  }

  let cases: CasesOverview | Unavailable = { status: "unavailable" };
  if (input.departments.status === "available") {
    const rows = input.departments.reports.admissions;
    const open = rows.reduce((sum, row) => sum + row.casesOpen, 0);
    const phases = admissionsPhaseCounts(rows.flatMap((row) => row.stages)).map(({ title, count }) => ({ title, count }));
    cases = { status: "ready", open, phases };
    const overdue = rows.reduce((sum, row) => sum + row.tasksOverdue, 0);
    const documents = rows.reduce((sum, row) => sum + row.documentsWaiting, 0);
    if (overdue > 0) signals.push({ id: "overdue", urgent: true, text: "Просроченные задачи у кураторов", value: n(overdue), href: tab("admissions"), action: "Поступление" });
    if (documents > 0) signals.push({ id: "documents", urgent: false, text: "Документы студентов ждут проверки", value: n(documents), href: tab("admissions"), action: "Поступление" });
  } else missing += 1;

  if (input.schedule?.status === "available") {
    const students = input.schedule.schedule.overdueStudents;
    if (students > 0) signals.push({ id: "payments", urgent: true, text: "Студенты с просроченным платежом", value: n(students), href: tab("finance"), action: "Финансы" });
  } else if (input.schedule) missing += 1;

  if (input.debts.status === "available") {
    const students = input.debts.debts.rowCount;
    if (students > 0) signals.push({ id: "debts", urgent: false, text: "Студенты с долгом по договору", value: n(students), href: `${tab("finance")}#debts`, action: "Долги" });
  } else missing += 1;

  let portal: PortalOverview | Unavailable = { status: "unavailable" };
  if (input.portal.status === "available") {
    const { open, neverSignedIn } = input.portal.usage.cases;
    const visited = Math.max(0, open - neverSignedIn);
    portal = { status: "ready", open, visited, percent: open > 0 ? Math.round((visited / open) * 100) : null, never: neverSignedIn };
    const pending = input.portal.usage.registrations.pending;
    if (pending > 0) signals.push({ id: "registrations", urgent: false, text: "Регистрации студентов ждут решения", value: n(pending), href: "/requests?source=platform_application", action: "Заявки" });
  } else missing += 1;

  signals.sort((a, b) => Number(b.urgent) - Number(a.urgent));
  return { sales, money, cases, portal, signals, missing };
}
