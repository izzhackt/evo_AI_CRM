import assert from "node:assert/strict";
import test from "node:test";

import { ADMISSIONS_DIRECT_CURRENCIES } from "../src/lib/admissions-direct-student-contract.ts";
import { SPEND_CURRENCIES } from "../src/lib/marketing-contract.ts";
import { MONEY_CURRENCIES } from "../src/lib/money-currencies.ts";
import { SALES_CURRENCIES } from "../src/lib/platform-sales-register-contract.ts";
import { isUuid, NIL_UUID } from "../src/lib/uuid.ts";

// One source of truth per domain list (CLAUDE.md, rule 1, owner 04.12.2026).

test("sale, direct-student and marketing money use one currency set; the spend form keeps its own order", () => {
  assert.deepEqual([...MONEY_CURRENCIES], ["USD", "EUR", "KGS"]);
  assert.equal(SALES_CURRENCIES, MONEY_CURRENCIES);
  assert.equal(ADMISSIONS_DIRECT_CURRENCIES, MONEY_CURRENCIES);
  assert.deepEqual([...SPEND_CURRENCIES], ["USD", "KGS", "EUR"], "the spend form's display order");
  assert.deepEqual([...SPEND_CURRENCIES].sort(), [...MONEY_CURRENCIES].sort(), "same currencies as the shared set");
});

test("isUuid accepts the 8-4-4-4-12 hex shape in any case and nothing else", () => {
  for (const value of ["7f9c24e8-3b12-4c4d-9e8f-0123456789ab", "7F9C24E8-3B12-4C4D-9E8F-0123456789AB", NIL_UUID]) {
    assert.equal(isUuid(value), true, value);
  }
  for (const value of ["", "7f9c24e8-3b12-4c4d-9e8f-0123456789a", "7f9c24e83b124c4d9e8f0123456789ab", " 7f9c24e8-3b12-4c4d-9e8f-0123456789ab",
    "7f9c24e8-3b12-4c4d-9e8f-0123456789ag", null, undefined, 1, {}]) {
    assert.equal(isUuid(value), false, String(value));
  }
  assert.equal(NIL_UUID, "00000000-0000-0000-0000-000000000000");
});
