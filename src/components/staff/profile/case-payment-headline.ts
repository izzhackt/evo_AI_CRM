import type { CaseAgreement } from "../../../lib/platform-case-agreement-contract.ts";

import { casePaidPercent, moneyAmount } from "./case-money-view.ts";

/**
 * «Оплата N%» карточки дела считается от стоимости договора — та же доля, что полоса на вкладке «Деньги»
 * (`casePaidPercent`), а не от суммы платежей графика: график бывает меньше договора, и «100%» выходило при почти
 * неоплаченном договоре (проверка 30.12.2026, №1). Стоимости нет или договор не прочитан — null: карточка
 * показывает долю по графику и говорит это словом «по графику». Валюты разные — процента нет («разные валюты»):
 * доля по графику считает только платежи и читалась бы как «оплачено всё», пока стоимость в другой валюте не оплачена.
 */
export type ContractPaymentHeadline = Readonly<{
  paidPercent: number | null;
  paidBasis: "contract" | "mixed";
  paidRemaining: string | null;
  overpaid: string | null;
}>;

export function contractPaymentHeadline(agreement: CaseAgreement | null): ContractPaymentHeadline | null {
  if (agreement?.currencyMismatch) return { paidPercent: null, paidBasis: "mixed", paidRemaining: null, overpaid: null };
  if (!agreement || agreement.costCurrency === null || agreement.remainingMinor === null) return null;
  const percent = casePaidPercent(agreement);
  if (percent === null) return null;
  const left = BigInt(agreement.remainingMinor);
  return {
    paidPercent: percent,
    paidBasis: "contract",
    paidRemaining: left > BigInt(0) ? moneyAmount(String(left), agreement.costCurrency) : null,
    overpaid: left < BigInt(0) ? moneyAmount(String(-left), agreement.costCurrency) : null,
  };
}
