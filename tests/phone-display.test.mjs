// Полный номер клиента на экране сотрудника (миграция 416): формат один с базой (`platform_private.whatsapp_full_phone`), а
// проверка формы ответа терпима к старой маске и строга к любой другой строке с цифрами.
import assert from "node:assert/strict";
import test from "node:test";

import { formatFullPhone, isDisplayPhone } from "../src/lib/phone-display.ts";

test("formatFullPhone writes the number as the database does: country code, the rest, the last six digits in pairs", () => {
  // Те же примеры, что в supabase/tests/platform_whatsapp_full_phone.sql (415).
  assert.equal(formatFullPhone("996700124664"), "+996 700 12 46 64");
  assert.equal(formatFullPhone("+996700124664"), "+996 700 12 46 64");
  assert.equal(formatFullPhone("79991234567"), "+7 9991 23 45 67");
  assert.equal(formatFullPhone("14155550123"), "+1 4155 55 01 23");
  assert.equal(formatFullPhone("971501234567"), "+971 501 23 45 67");
  assert.equal(formatFullPhone("4930123456"), "+49 30 12 34 56");
  assert.equal(formatFullPhone("9967001"), "+996 70 01");
  for (const garbage of [null, undefined, "", "996", "0996700124664", "abc"]) assert.equal(formatFullPhone(garbage), null, String(garbage));
  assert.equal(formatFullPhone("+996 (700) 12-46-64"), "+996 700 12 46 64", "punctuation around the digits is ignored");
});

test("every number the writer produces is accepted by the reader's pattern, and digits are never lost", () => {
  for (const digits of ["996700124664", "79991234567", "14155550123", "971501234567", "4930123456", "9967001", "601123456789", "123456789012345"]) {
    const written = formatFullPhone(digits);
    assert.ok(written !== null && isDisplayPhone(written), digits);
    assert.equal(written.replace(/\D/gu, ""), digits, "every digit is kept");
  }
});

test("isDisplayPhone: the whole number and the old mask pass, any other digit string does not", () => {
  for (const good of ["+996 700 12 46 64", "+996 ••• 12 46 64", "+7 ••• 23 45 67", "+7 9991 23 45 67"]) assert.equal(isDisplayPhone(good), true, good);
  for (const bad of ["+996700124664", "996700124664", "0700 124 664", "WhatsApp ••••4664", "+996 700 12 46 64 99 99", "tel:+996700124664", "", null, 996700124664]) {
    assert.equal(isDisplayPhone(bad), false, String(bad));
  }
});
