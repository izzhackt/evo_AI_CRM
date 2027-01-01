import {
  financeMoney,
  type CaseAgreement,
  type CaseAgreementPayment,
  type CaseAgreementTranche,
} from "../../../lib/platform-case-agreement-contract.ts";
import type { MoneySum } from "../../../lib/money-kgs.ts";
import type { CaseRowKind } from "../../../lib/platform-case-removal-contract.ts";
import type { PlatformCaseContractWorkspace } from "../../../lib/platform-contract-workflow.ts";
import { dayInOrganizationTimezone } from "../../../lib/platform-task-deadline.ts";
import { caseMoneyWords } from "../../../lib/v3/wording.ts";

import { formatQueueDay } from "../queue/due-bucket.ts";

/**
 * Вкладка «Договор и оплата» (Э8.3): чистые расчёты сводки и адреса панелей.
 * Серверные части и клиентский лист берут их отсюда: константы из модуля с
 * "use client" на сервере были бы ссылками на клиент, а не значениями.
 */

/** Пункт «⋯»: id панели на странице и её название. */
export type CaseMoneyPanelEntry = Readonly<{ id: string; label: string }>;

/**
 * id панелей — они же якоря адреса (`tab=money#money-stops`). Подготовка
 * договора держит и прежний якорь `#contract-workflow` (адрес итога операции
 * договора): он внутри своей панели и открывает её.
 */
export const CASE_MONEY_PANEL = {
  contract: "money-contract",
  obligations: "money-obligations",
  stops: "money-stops",
  operations: "money-operations",
  service: "money-service",
} as const;

/** Действие строки сводки: подчёркнутая подпись 44 px, без рамки. */
export const CASE_MONEY_ROW_ACTION = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/** День «ДД.ММ» (год «.ГГ» — только не в текущем году) для даты `YYYY-MM-DD` по Бишкеку. */
export function moneyDay(day: string, today: string): string {
  return formatQueueDay(day, today);
}

/**
 * Сумма без нулевых копеек (10.11.2026, «стильно минималистично»): «600 USD», а «600,50 USD» — как было. Для сумм
 * карточки дела: вкладка «Деньги» и через `formatMoney` в profile-source «Обзор» и «Обязательства»; суммы в отчётах и
 * формах не трогаются.
 */
export function moneyShort(text: string): string {
  return text.replace(/,00(?= [A-Z]{3}$)/u, "");
}

/** Сумма из копеек и валюты в коротком виде (`moneyShort`). */
export function moneyAmount(minor: string, currency: string): string {
  return moneyShort(financeMoney(minor, currency));
}

/** День момента по Бишкеку, «ДД.ММ». */
export function moneyMomentDay(iso: string, today: string): string {
  return formatQueueDay(dayInOrganizationTimezone(new Date(iso)), today);
}

type Sum = Readonly<{ currency: string; minor: bigint }>;

/**
 * Суммы по валютам. Порядок — `order` (валюта стоимости, затем валюты
 * траншей), остальные — в порядке появления. Валюты не пересчитываются.
 */
function byCurrency(entries: readonly Sum[], order: readonly string[]): readonly Sum[] {
  const sums = new Map<string, bigint>();
  for (const currency of order) if (entries.some((entry) => entry.currency === currency)) sums.set(currency, BigInt(0));
  for (const entry of entries) sums.set(entry.currency, (sums.get(entry.currency) ?? BigInt(0)) + entry.minor);
  return [...sums].map(([currency, minor]) => ({ currency, minor }));
}

function paidSums(payments: readonly CaseAgreementPayment[], order: readonly string[]): readonly Sum[] {
  return byCurrency(payments.map((payment) => ({
    currency: payment.currency,
    minor: payment.eventType === "refund" ? -BigInt(payment.amountMinor) : BigInt(payment.amountMinor),
  })), order);
}

/** Оплачено по каждой валюте: оплаты минус возвраты — те же события, что сумма сервера. */
export function casePaidByCurrency(payments: readonly CaseAgreementPayment[], order: readonly string[] = []): readonly string[] {
  return paidSums(payments, order).map((sum) => financeMoney(sum.minor.toString(), sum.currency));
}

/**
 * Остаток по траншам в каждой валюте (для разных валют стоимости и траншей).
 * Валюта, где остатка нет, не называется; остатка нет нигде — один ноль.
 */
export function caseOutstandingByCurrency(tranches: readonly CaseAgreementTranche[], order: readonly string[] = []): readonly string[] {
  return openSums(tranches, order).map((sum) => financeMoney(sum.minor.toString(), sum.currency));
}

function openSums(tranches: readonly CaseAgreementTranche[], order: readonly string[]): readonly Sum[] {
  const sums = outstandingSums(tranches, order);
  const open = sums.filter((sum) => sum.minor !== BigInt(0));
  return open.length > 0 ? open : sums.slice(0, 1);
}

/** Валюты, где остаток по траншам ниже нуля, — переплата; порядок тот же, что у остатка. */
export function caseOverpaidCurrencies(tranches: readonly CaseAgreementTranche[], order: readonly string[] = []): readonly string[] {
  return outstandingSums(tranches, order).filter((sum) => sum.minor < BigInt(0)).map((sum) => sum.currency);
}

function outstandingSums(tranches: readonly CaseAgreementTranche[], order: readonly string[]): readonly Sum[] {
  return byCurrency(tranches.map((tranche) => ({ currency: tranche.currency, minor: BigInt(tranche.outstandingMinor) })), order);
}

export type CaseMoneySummary = Readonly<{
  /** «1 500,00 USD»; null — стоимость не указана. */
  cost: string | null;
  /** Стоимость без валюты: сумма есть, валюты нет. */
  costWithoutCurrency: boolean;
  /** Оплачено по валютам; пусто — оплат нет. */
  paid: readonly string[];
  /** Были возвраты: оплачено — с их учётом. */
  refunds: boolean;
  /** Остаток: значения и пояснение словами; пусто — посчитать не из чего. `overpaid` — договор переплачен, значение — на сколько. */
  remaining: Readonly<{ values: readonly string[]; note: string | null; overpaid?: true }>;
  /** Сумма траншей не равна стоимости (одна валюта): «Транши: X из Y». */
  tranchesAgainstCost: string | null;
}>;

/**
 * Сводка из чтения 189. Одна валюта — остаток сервера (стоимость минус
 * оплаченное). Разные валюты стоимости и траншей — ни одна сумма не
 * пересчитывается: оплачено и остаток по траншам — по каждой валюте
 * отдельно; остаток сервера (`remaining_minor`) и его оплачено (сумма разных
 * валют) здесь не используются.
 */
export function caseMoneySummary(agreement: CaseAgreement): CaseMoneySummary {
  const cost = agreement.costMinor !== null && agreement.costCurrency
    ? financeMoney(agreement.costMinor, agreement.costCurrency) : null;
  const order = [...(agreement.costCurrency ? [agreement.costCurrency] : []), ...agreement.tranches.map((tranche) => tranche.currency)];
  const paid = casePaidByCurrency(agreement.payments, order);
  const refunds = agreement.payments.some((payment) => payment.eventType === "refund");
  let remaining: CaseMoneySummary["remaining"];
  if (agreement.currencyMismatch) {
    // Переплата называется, как и при одной валюте, — с валютой: суммы разных валют не сравниваются.
    const overpaid = caseOverpaidCurrencies(agreement.tranches, order);
    remaining = {
      values: caseOutstandingByCurrency(agreement.tranches, order),
      note: `по траншам, без пересчёта валют${overpaid.length > 0 ? ` · переплата в ${overpaid.join(", ")}` : ""}`,
    };
  } else if (agreement.remainingMinor !== null && agreement.costCurrency) {
    // Переплата договора — словом «Переплата» и суммой без минуса, а не долгом «−100 USD» (проверка 30.12.2026, №14).
    const over = BigInt(agreement.remainingMinor) < BigInt(0);
    remaining = {
      values: [financeMoney(over ? agreement.remainingMinor.slice(1) : agreement.remainingMinor, agreement.costCurrency)],
      note: null,
      ...(over ? { overpaid: true as const } : {}),
    };
  } else {
    // Сумма есть, валюты нет — остаток не считается, и сказано почему.
    remaining = { values: [], note: agreement.costMinor !== null && !agreement.costCurrency ? "валюта стоимости не указана" : "стоимость не указана" };
  }
  return {
    cost,
    costWithoutCurrency: agreement.costMinor !== null && !agreement.costCurrency,
    paid,
    refunds,
    remaining,
    tranchesAgainstCost: !agreement.currencyMismatch && agreement.costMismatch && agreement.costCurrency && cost
      ? `Транши: ${financeMoney(agreement.trancheSumMinor, agreement.costCurrency)} из ${cost}` : null,
  };
}

/** Те же стоимость, «оплачено» и остаток, что в сводке, но числами: из них считается подпись в сомах (`KgsHint`). */
export function caseMoneySums(agreement: CaseAgreement): Readonly<Record<"cost" | "paid" | "remaining", readonly MoneySum[]>> {
  const { costMinor, costCurrency, remainingMinor, tranches } = agreement;
  const order = [...(costCurrency ? [costCurrency] : []), ...tranches.map((tranche) => tranche.currency)];
  const plain = (sums: readonly Sum[]) => sums.map((sum) => ({ currency: sum.currency, minor: sum.minor.toString() }));
  const bySchedule = agreement.currencyMismatch || costMinor === null;
  return {
    cost: costMinor !== null && costCurrency ? [{ currency: costCurrency, minor: costMinor }] : [],
    paid: plain(paidSums(agreement.payments, order)),
    // Переплата договора подписана словом, поэтому и в сомах она без минуса.
    remaining: bySchedule ? plain(openSums(tranches, order))
      : remainingMinor !== null && costCurrency ? [{ currency: costCurrency, minor: remainingMinor.replace("-", "") }] : [],
  };
}

/**
 * Сколько осталось по графику платежей (10.11.2026): стоимость договора не обязательна — остаток считается по платежам,
 * которые уже записаны. Платежей нет — пусто (посчитать не из чего). Остаток ниже нуля — переплата, и это сказано словом:
 * голое «−100 USD» читается как долг.
 */
export function caseScheduleRemaining(agreement: CaseAgreement): CaseMoneySummary["remaining"] {
  if (agreement.tranches.length === 0) return { values: [], note: null };
  const order = [...(agreement.costCurrency ? [agreement.costCurrency] : []), ...agreement.tranches.map((tranche) => tranche.currency)];
  const overpaid = caseOverpaidCurrencies(agreement.tranches, order);
  return {
    values: caseOutstandingByCurrency(agreement.tranches, order).map(moneyShort),
    note: overpaid.length > 0 ? `${caseMoneyWords.schedule.overpaid} ${overpaid.join(", ")}` : null,
  };
}

/** Шапка «Графика платежей»: сумма платежей не равна стоимости (одна валюта) — «В графике: X из Y», без нулевых копеек. */
export function caseScheduleAgainstCost(agreement: CaseAgreement): string | null {
  if (agreement.currencyMismatch || !agreement.costMismatch || !agreement.costCurrency || agreement.costMinor === null) return null;
  return `${caseMoneyWords.schedule.againstCost}: ${moneyAmount(agreement.trancheSumMinor, agreement.costCurrency)} из ${moneyAmount(agreement.costMinor, agreement.costCurrency)}`;
}

/** Оплаты каждого платежа графика: по id платежа, в порядке чтения. Оплата чужого (архивного) платежа — в `other`. */
export function casePaymentsBySchedule(agreement: CaseAgreement): Readonly<{
  byTranche: ReadonlyMap<string, readonly CaseAgreementPayment[]>;
  other: readonly CaseAgreementPayment[];
}> {
  const known = new Set(agreement.tranches.map((tranche) => tranche.id));
  const byTranche = new Map<string, CaseAgreementPayment[]>();
  const other: CaseAgreementPayment[] = [];
  for (const payment of agreement.payments) {
    if (!known.has(payment.obligationId)) { other.push(payment); continue; }
    byTranche.set(payment.obligationId, [...(byTranche.get(payment.obligationId) ?? []), payment]);
  }
  return { byTranche, other };
}

/** Состояние транша словом: оплачен, просрочен (срок прошёл, есть остаток), иначе — без слова. */
export function caseTrancheState(tranche: CaseAgreementTranche, today: string): "paid" | "overdue" | null {
  const outstanding = BigInt(tranche.outstandingMinor);
  if (outstanding <= BigInt(0) && BigInt(tranche.totalPaidMinor) > BigInt(0)) return "paid";
  if (tranche.dueOn && tranche.dueOn < today && outstanding > BigInt(0)) return "overdue";
  return null;
}

/**
 * Доля оплаченного от стоимости, целые 0–100, вниз: «100» только когда всё оплачено. Одно число для шапки дела и
 * полосы вкладки «Деньги». Одна валюта и указанная стоимость — иначе полосы нет: суммы разных валют не пересчитываются
 * и не выдумываются. Переплата — полная полоса; слово «переплата» остаётся у остатка.
 */
export function casePaidPercent(agreement: CaseAgreement): number | null {
  if (agreement.currencyMismatch || agreement.costMinor === null || agreement.costCurrency === null || agreement.remainingMinor === null) return null;
  const cost = BigInt(agreement.costMinor);
  if (cost <= BigInt(0)) return null;
  const paid = cost - BigInt(agreement.remainingMinor);
  if (paid <= BigInt(0)) return 0;
  if (paid >= cost) return 100;
  return Number((paid * BigInt(100)) / cost);
}

/** «Условия продажи» ведут на группу; «Изменить стоимость» — на поле суммы в ней. */
export function caseSaleCostHref(saleConditionsHref: string): string {
  const base = saleConditionsHref.split("#")[0] ?? saleConditionsHref;
  return `${base}#sale-cost`;
}

export type CaseMoneyPaymentLine = Readonly<{
  kind: "payment";
  id: string;
  date: string;
  amountLabel: string;
  status: "paid" | "refund";
  who: string | null;
  trancheLabel: string;
  payment: CaseAgreementPayment;
  tranche: CaseAgreementTranche;
  /** Закрытый (оплаченный) платёж виден только своими оплатами, поэтому его «Изменить» (название, срок) — в «⋯» первой из них. */
  canEdit: boolean;
}>;

export type CaseMoneyPlanLine = Readonly<{
  kind: "plan";
  id: string;
  date: string | null;
  amountLabel: string;
  status: "expected" | "overdue" | "paid";
  tranche: CaseAgreementTranche;
  /** Сумма всего платежа («1 500 USD»), если строка — остаток частично оплаченного: «остаток из 1 500 USD». Иначе null. */
  remainderOf: string | null;
}>;

export type CaseMoneyLine = CaseMoneyPaymentLine | CaseMoneyPlanLine;

/**
 * Один список вкладки «Оплата»: записанные оплаты и ещё не закрытые платежи графика.
 * Закрытый платёж виден своими оплатами, а не второй строкой на ту же сумму.
 * Оплата архивного платежа не теряется — она в `archived`.
 */
export function casePaymentLines(agreement: CaseAgreement, today: string): Readonly<{
  lines: readonly CaseMoneyLine[];
  archived: readonly CaseAgreementPayment[];
}> {
  const { byTranche, other } = casePaymentsBySchedule(agreement);
  const lines: CaseMoneyLine[] = [];
  for (const tranche of agreement.tranches) {
    const outstanding = BigInt(tranche.outstandingMinor);
    const paid = BigInt(tranche.totalPaidMinor);
    const payments = byTranche.get(tranche.id) ?? [];
    const open = outstanding > BigInt(0) || paid === BigInt(0);
    if (open) {
      lines.push({
        kind: "plan",
        id: tranche.id,
        date: tranche.dueOn,
        amountLabel: moneyAmount(outstanding > BigInt(0) ? tranche.outstandingMinor : tranche.amountMinor, tranche.currency),
        status: caseTrancheState(tranche, today) === "overdue" ? "overdue" : "expected",
        tranche,
        // Остаток — только когда что-то оплачено за вычетом возвратов: `totalPaidMinor` без возвратов, а полностью
        // возвращённая оплата оставляет весь платёж, и «остаток из» его же суммы ничего не говорит (как paidPart «Обязательств»).
        remainderOf: outstanding > BigInt(0) && outstanding < BigInt(tranche.amountMinor) ? moneyAmount(tranche.amountMinor, tranche.currency) : null,
      });
    } else if (payments.length === 0) {
      lines.push({
        kind: "plan",
        id: tranche.id,
        date: tranche.dueOn,
        amountLabel: moneyAmount(tranche.amountMinor, tranche.currency),
        status: "paid",
        tranche,
        remainderOf: null,
      });
    }
    for (const [index, payment] of payments.entries()) {
      lines.push({
        kind: "payment",
        id: payment.id,
        date: payment.occurredOn,
        amountLabel: moneyAmount(payment.amountMinor, payment.currency),
        status: payment.eventType === "refund" ? "refund" : "paid",
        who: payment.actorDisplayName,
        trancheLabel: tranche.label,
        payment,
        tranche,
        canEdit: !open && index === 0,
      });
    }
  }
  lines.sort((left, right) => {
    const byDate = (left.date ?? "9999-99-99").localeCompare(right.date ?? "9999-99-99");
    if (byDate !== 0) return byDate;
    return (left.kind === "payment" ? 0 : 1) - (right.kind === "payment" ? 0 : 1);
  });
  return { lines, archived: other };
}

/** Что уходит в «Удалить»: вид строки, её id, сумма и (для остатка) уже оплаченное. */
export type CaseRowRemoval = Readonly<{ kind: CaseRowKind; rowId: string; amountMinor: string; currency: string; paidMinor: string | null; refund?: true }>;

/**
 * «Удалить» есть у каждой строки (решение владельца 29.12.2026): платёж графика целиком, остаток частично оплаченного,
 * оплата и возврат. Нет его только у строк, которые база убрать не даст: платёж с оплатой и возвратом, где ничего не
 * осталось оплаченным, и закрытый платёж без своих оплат.
 */
export function caseRowRemoval(line: CaseMoneyLine): CaseRowRemoval | null {
  if (line.kind === "payment") return casePaymentRemoval(line.payment);
  const { id, amountMinor, totalPaidMinor, outstandingMinor, currency } = line.tranche;
  const amount = BigInt(amountMinor);
  const outstanding = BigInt(outstandingMinor);
  if (outstanding <= BigInt(0)) return null;
  if (outstanding < amount) {
    return { kind: "remainder", rowId: id, amountMinor: outstandingMinor, currency, paidMinor: (amount - outstanding).toString() };
  }
  // База убирает из графика только платёж без единой оплаты и возврата (505).
  return BigInt(totalPaidMinor) === BigInt(0) ? { kind: "unpaid_plan", rowId: id, amountMinor, currency, paidMinor: null } : null;
}

function casePaymentRemoval(payment: CaseAgreementPayment): CaseRowRemoval {
  return { kind: "payment", rowId: payment.id, amountMinor: payment.amountMinor, currency: payment.currency, paidMinor: null,
    ...(payment.eventType === "refund" ? { refund: true as const } : {}) };
}

export type CaseContractTemplateNote = Readonly<{
  text: string;
  link: Readonly<{ href: string; label: string }> | null;
}>;

/**
 * Предупреждение о шаблоне договора — тому, кто смотрит. Утверждённый шаблон
 * есть — предупреждать не о чем. Кто управляет шаблонами (Admin), получает
 * своё действие: утвердить — ссылкой на «Шаблоны договора» ниже; создать —
 * словами о раскрытии «Создать версию шаблона» прямо под предупреждением,
 * без второй ссылки с тем же названием. Без проверенного источника создать
 * шаблон нельзя, и экрана источников в CRM нет — это сказано прямо, без
 * ссылки. Остальным — кто это сделает.
 */
export function caseContractTemplateNote(workspace: PlatformCaseContractWorkspace): CaseContractTemplateNote | null {
  if (workspace.templates.some((template) => template.status === "approved")) return null;
  const words = caseMoneyWords.template;
  const unapproved = workspace.templates.some((template) => template.status === "draft");
  if (!workspace.canManageTemplates) {
    return { text: unapproved ? words.unapprovedForStaff : words.missingForStaff, link: null };
  }
  if (unapproved) return { text: words.unapprovedForAdmin, link: { href: "#contract-template-list", label: words.listLink } };
  if (workspace.reviewedSources.length === 0) return { text: words.missingNoSource, link: null };
  return { text: words.missingForAdmin, link: null };
}
