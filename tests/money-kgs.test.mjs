import assert from "node:assert/strict";
import test from "node:test";

import { caseMoneySums } from "../src/components/staff/profile/case-money-view.ts";
import { amountInputMinor, kgsHint } from "../src/lib/money-kgs.ts";

const RATES = { USD: 87.5, EUR: 100 };
const hint = (sums, rates = RATES) => kgsHint(sums.map(([minor, currency]) => ({ minor, currency })), rates)?.replace(/\s/gu, " ") ?? null;

test("a sum in dollars or euros gets an approximate sum in whole soms", () => {
  assert.equal(hint([["60000", "USD"]]), "≈ 52 500 сом");
  assert.equal(hint([["1", "EUR"], ["9999", "EUR"]]), "≈ 10 000 сом");
  assert.equal(hint([["-5000", "USD"]]), "≈ −4 375 сом", "a refund or an overpayment keeps its sign");
});

test("sums in several currencies are added up in soms", () => {
  assert.equal(hint([["60000", "USD"], ["3000000", "KGS"]]), "≈ 82 500 сом");
});

test("soms written as SOM count as soms", () => {
  assert.equal(hint([["100000", "EUR"], ["2000000", "SOM"]]), "≈ 120 000 сом");
  assert.equal(hint([["2000000", "SOM"]]), null, "already in soms");
  assert.equal(hint([["2000000", "SOM"], ["1000000", "KGS"]]), null, "already in soms, written both ways");
});

test("no hint when there is nothing to add or nothing to count by", () => {
  assert.equal(hint([["3000000", "KGS"]]), null, "already in soms");
  assert.equal(hint([]), null);
  assert.equal(hint([["0", "USD"]]), null);
  assert.equal(hint([["60000", "USD"]], null), null, "the rate was not read");
  assert.equal(hint([["60000", "MYR"]]), null, "no rate for this currency");
  assert.equal(hint([["60000", "USD"], ["100", "MYR"]]), null, "a partial total would be wrong");
  assert.equal(hint([["60000", "USD"], ["-5000", "EUR"]]), null, "an overpayment does not reduce a debt in another currency");
});

test("the amount field is read as it is typed", () => {
  assert.equal(amountInputMinor("1500"), "150000");
  assert.equal(amountInputMinor("600,5"), "60050");
  assert.equal(amountInputMinor("600.05"), "60005");
  for (const value of ["", " ", "12,", "abc", "-5", "1,234"]) assert.equal(amountInputMinor(value), null, value);
});

const agreement = (over) => ({ costMinor: "150000", costCurrency: "USD", remainingMinor: "90000", currencyMismatch: false,
  tranches: [{ id: "t1", currency: "USD", outstandingMinor: "90000" }],
  payments: [{ currency: "USD", eventType: "payment", amountMinor: "70000" }, { currency: "USD", eventType: "refund", amountMinor: "10000" }], ...over });

test("the summary sums behind the hint are the ones the summary shows", () => {
  assert.deepEqual(caseMoneySums(agreement()), { cost: [{ currency: "USD", minor: "150000" }], paid: [{ currency: "USD", minor: "60000" }],
    remaining: [{ currency: "USD", minor: "90000" }] });
  const cross = caseMoneySums(agreement({ currencyMismatch: true, remainingMinor: null,
    tranches: [{ id: "t1", currency: "USD", outstandingMinor: "0" }, { id: "t2", currency: "KGS", outstandingMinor: "2000000" }] }));
  assert.deepEqual(cross.remaining, [{ currency: "KGS", minor: "2000000" }], "a settled currency is not counted");
  const noCost = caseMoneySums(agreement({ costMinor: null, costCurrency: null, remainingMinor: null }));
  assert.deepEqual([noCost.cost, noCost.remaining], [[], [{ currency: "USD", minor: "90000" }]], "without a cost the schedule remainder is used");
});
