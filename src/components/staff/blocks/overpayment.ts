import type { CaseAgreement } from "../../../lib/platform-case-agreement-contract.ts";
import { amountInputMinor } from "../../../lib/money-kgs.ts";
import { salesConvertMinor, type SalesEvoRates } from "../../../lib/sales-evo-rate.ts";
import type { SalesRegisterRow } from "../../../lib/platform-sales-register-contract.ts";
import { salesRowPaidTotal } from "../../../lib/sales-register-view.ts";
import { moneyAmount } from "../profile/case-money-view.ts";

/**
 * «Оплата больше договора, верно?» (проверка 30.12.2026, №14): одно правило для всех форм оплаты. Без курсов сравниваются
 * только суммы в валюте договора; запись отчёта и «Условия продажи» пересчитывают и оплату в другой валюте по курсу EVO.
 */
type Money = Readonly<{ minor: string; currency: string }>;

const MINOR = /^\d+$/u;

export function overpaymentQuestion(cost: string, currency: string, paid: readonly Money[]): string | null {
  if (!MINOR.test(cost) || !currency) return null;
  const over = paid.reduce((sum, one) => (one.currency === currency && /^-?\d+$/u.test(one.minor) ? sum + BigInt(one.minor) : sum), -BigInt(cost));
  return over > BigInt(0) ? `Оплата больше договора, верно? Переплата ${moneyAmount(over.toString(), currency)}.` : null;
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "");

/** «Условия продажи»: «Оплачено» против «Стоимости»; оплата в другой валюте — по курсу EVO, если он прочитан. */
export function saleConditionsOverpayment(form: FormData, rates?: SalesEvoRates | null): string | null {
  const currency = text(form, "service_cost_currency");
  const paid = { minor: text(form, "paid_minor"), currency: text(form, "paid_currency") };
  const converted = rates && currency && MINOR.test(paid.minor) ? salesConvertMinor(Number(paid.minor), paid.currency, currency, rates) : null;
  return overpaymentQuestion(text(form, "service_cost_minor"), currency,
    [converted === null ? paid : { minor: String(converted), currency }]);
}

const amount = (value: string) => (MINOR.test(value) ? Number(value) : null);

/** Запись отчёта: первая оплата (или она же в валюте договора) и доплаты; с курсами EVO — как считает «Долг». */
export function salesRecordOverpayment(form: FormData, rates?: SalesEvoRates): string | null {
  let extras: readonly Readonly<{ amount_minor?: string; currency?: string }>[] = [];
  try { extras = JSON.parse(text(form, "extra_payments") || "[]"); } catch { /* Разбор формы скажет сервер. */ }
  const cost = text(form, "service_cost_minor"), currency = text(form, "service_cost_currency");
  const total = salesRowPaidTotal({
    serviceCostCurrency: currency || null,
    paidMinor: amount(text(form, "paid_minor")), paidCurrency: text(form, "paid_currency") || null, paidRaw: "",
    paidContractMinor: amount(text(form, "paid_contract_minor")), paidContractCurrency: text(form, "paid_contract_currency") || null,
    extraPayments: extras.map((one) => ({ amountMinor: amount(one.amount_minor ?? ""), currency: one.currency || null })),
  } as unknown as SalesRegisterRow, rates);
  if (total) return overpaymentQuestion(cost, currency, [{ minor: String(total.minor), currency }]);
  // Курса нет — спрашиваем, только когда переплата видна уже по суммам в валюте договора.
  return overpaymentQuestion(cost, currency, [
    { minor: text(form, "paid_minor"), currency: text(form, "paid_currency") },
    { minor: text(form, "paid_contract_minor"), currency: text(form, "paid_contract_currency") },
    ...extras.map((one) => ({ minor: one.amount_minor ?? "", currency: one.currency ?? "" })),
  ]);
}

/** Оплата по делу: уже оплаченное (за вычетом возвратов) и новая сумма против стоимости договора. */
export function casePaymentOverpayment(agreement: CaseAgreement, form: FormData): string | null {
  if (agreement.costMinor === null || agreement.costCurrency === null) return null;
  const typed = amountInputMinor(text(form, "amount"));
  if (typed === null) return null;
  // Пустой id — новый платёж: он создаётся платежом услуг. С id спрашивается только о платеже услуг EVO (`tranches`):
  // расходы третьих сторон (по чеку студента их тоже можно выбрать) в договор не идут. Сумму больше остатка платежа
  // сервер не примет: вопрос, «Да» на который не может пройти, не задаём — отказ виден сразу.
  const due = text(form, "payment_obligation_id");
  const tranche = agreement.tranches.find((one) => one.id === due);
  if (due && (!tranche || BigInt(typed) > BigInt(tranche.outstandingMinor))) return null;
  return overpaymentQuestion(agreement.costMinor, agreement.costCurrency, [
    ...agreement.payments.map((one) => ({ minor: one.eventType === "refund" ? `-${one.amountMinor}` : one.amountMinor, currency: one.currency })),
    { minor: typed, currency: text(form, "currency") },
  ]);
}
