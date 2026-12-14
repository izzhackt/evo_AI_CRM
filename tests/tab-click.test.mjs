import assert from "node:assert/strict";
import test from "node:test";

import { isRepeatTabClick } from "../src/lib/tab-click.ts";

const here = { origin: "https://crm.example.test", pathname: "/admissions-pipeline", search: "?country=MY&tab=visa" };

test("вкладка, которая уже открывается, второй запрос не шлёт", () => {
  assert.equal(isRepeatTabClick({ pending: true, href: "/admissions-pipeline?country=MY", here }), true);
});

test("нажатие на вкладку с текущим адресом не шлёт запрос; другая вкладка или другой фильтр — шлёт", () => {
  assert.equal(isRepeatTabClick({ pending: false, href: "/admissions-pipeline?country=MY&tab=visa", here }), true);
  assert.equal(isRepeatTabClick({ pending: false, href: "https://crm.example.test/admissions-pipeline?country=MY&tab=visa", here }), true);
  assert.equal(isRepeatTabClick({ pending: false, href: "/admissions-pipeline?country=MY", here }), false, "другая вкладка");
  assert.equal(isRepeatTabClick({ pending: false, href: "/admissions-pipeline?country=CN&tab=visa", here }), false, "другая страна");
  assert.equal(isRepeatTabClick({ pending: false, href: "/tasks", here }), false, "другая страница");
});
