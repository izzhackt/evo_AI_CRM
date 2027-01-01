import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CASE_MONEY_PANEL,
  caseContractTemplateNote,
  caseMoneySummary,
  caseTrancheState,
  moneyDay,
  moneyMomentDay,
} from "../src/components/staff/profile/case-money-view.ts";
import { contractPaymentHeadline } from "../src/components/staff/profile/case-payment-headline.ts";
import { casePaymentOverpayment, overpaymentQuestion, saleConditionsOverpayment, salesRecordOverpayment }
  from "../src/components/staff/blocks/overpayment.ts";

/**
 * Вкладка «Договор и оплата» (Э8.3, PLAN_CHANGES 28.09 «Э8: срезы по
 * итоговой критике»). Расчёты сводки — напрямую, разметка — настоящей
 * сборкой страницы дела с синтетическими данными
 * (tests/e2e/case-money-static-render.cjs --json) в отдельном процессе.
 * Это не живая проверка данных: права и суммы решает SQL (чтение 189).
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const pages = new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/case-money-static-render.cjs", import.meta.url)), "--json"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)).map((page) => [page.name, page.html]));
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
/** Суммы `financeMoney` разделяют разряды неразрывным пробелом: в ожиданиях — обычный. */
const plainSummary = (agreementValue) => JSON.parse(JSON.stringify(caseMoneySummary(agreementValue)).replace(/[\u00a0\u202f]/gu, " "));
/** Сплошной красный класс кнопки (`bg-accent`), без `hover:bg-accent-2`. */
const SOLID_RED = /(?<![\w:-])bg-accent(?![\w-])/gu;

/** Лист «Договор и оплата» целиком (от его `<section>` до закрывающего тега). */
function sheet(html) {
  const start = html.indexOf("<section", html.lastIndexOf("<", html.indexOf("data-case-money")) - 1);
  const open = html.lastIndexOf("<section", html.indexOf("data-case-money"));
  let depth = 0;
  const pattern = /<section\b|<\/section>/gu;
  pattern.lastIndex = open;
  for (let token = pattern.exec(html); token; token = pattern.exec(html)) {
    depth += token[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return html.slice(open, token.index + token[0].length);
  }
  assert.fail(`money sheet is not closed (${start})`);
}

/** То, что видно без «⋯»: панели (`<section … hidden="">`) и закрытые `<details>` вырезаются. */
function visible(html) {
  let out = html;
  for (const [tag, open] of [["section", /<section[^>]*\bhidden=""[^>]*>/u], ["details", /<details(?![^>]*\sopen="")[^>]*>/u], ["div", /<div[^>]*\bpopover="auto"[^>]*>/u]]) {
    for (let match = open.exec(out); match; match = open.exec(out)) {
      let depth = 0;
      const pattern = new RegExp(`<${tag}\\b|</${tag}>`, "gu");
      pattern.lastIndex = match.index;
      let end = out.length;
      for (let token = pattern.exec(out); token; token = pattern.exec(out)) {
        depth += token[0].startsWith("</") ? -1 : 1;
        if (depth === 0) { end = token.index + token[0].length; break; }
      }
      out = out.slice(0, match.index) + out.slice(end);
    }
  }
  return out;
}

const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const CASE = "cccccccc-2222-4222-8222-000000000001";
const id = (n) => `71717171-5555-4555-8555-${String(n).padStart(12, "0")}`;
function agreement(fields) {
  return {
    organizationId: ORG, studentCaseId: CASE, costMinor: "150000", costCurrency: "USD", contractCurrent: null, contractHistory: [],
    tranches: [], trancheSumMinor: "0", costMismatch: false, payments: [], paidMinor: "0", remainingMinor: "150000",
    currencyMismatch: false, canWrite: true, ...fields,
  };
}
const tranche = (n, amount, currency, outstanding, fields = {}) => ({ id: id(n), label: `Транш ${n}`, amountMinor: amount, currency,
  dueOn: null, totalPaidMinor: String(BigInt(amount) - BigInt(outstanding)), outstandingMinor: outstanding, ...fields });
const payment = (n, amount, currency, eventType = "payment") => ({ id: id(100 + n), obligationId: id(1), amountMinor: amount, currency,
  occurredOn: "2026-09-10", actorDisplayName: null, eventType, receipts: [] });

test("one currency: paid from the payment events, remaining from the server, overpayment named", () => {
  const same = plainSummary(agreement({
    payments: [payment(1, "40000", "USD"), payment(2, "20000", "USD")], paidMinor: "60000", remainingMinor: "90000",
    tranches: [tranche(1, "150000", "USD", "90000")], trancheSumMinor: "150000",
  }));
  assert.equal(same.cost, "1 500,00 USD");
  assert.deepEqual(same.paid, ["600,00 USD"]);
  assert.deepEqual(same.remaining, { values: ["900,00 USD"], note: null });
  assert.equal(same.refunds, false);
  assert.equal(same.tranchesAgainstCost, null);

  const over = plainSummary(agreement({ payments: [payment(1, "160000", "USD")], remainingMinor: "-10000" }));
  assert.deepEqual(over.remaining, { values: ["100,00 USD"], note: null, overpaid: true });

  const partial = plainSummary(agreement({ tranches: [tranche(1, "100000", "USD", "100000")], trancheSumMinor: "100000", costMismatch: true }));
  assert.equal(partial.tranchesAgainstCost, "Транши: 1 000,00 USD из 1 500,00 USD");
});

test("no cost: nothing is invented — no remaining, the reason in words", () => {
  const none = plainSummary(agreement({ costMinor: null, costCurrency: null, remainingMinor: null }));
  assert.equal(none.cost, null);
  assert.equal(none.costWithoutCurrency, false);
  assert.deepEqual(none.paid, []);
  assert.deepEqual(none.remaining, { values: [], note: "стоимость не указана" });
  // Сумма есть, валюты нет — остаток не считается, и причина — именно валюта.
  const noCurrency = plainSummary(agreement({ costCurrency: null, remainingMinor: null }));
  assert.equal(noCurrency.costWithoutCurrency, true);
  assert.deepEqual(noCurrency.remaining, { values: [], note: "валюта стоимости не указана" });
});

test("different currencies: each currency separately, cost currency first, no conversion, a settled currency not named", () => {
  const cross = plainSummary(agreement({
    currencyMismatch: true, remainingMinor: null, paidMinor: "3060000",
    tranches: [tranche(1, "60000", "USD", "0"), tranche(2, "5000000", "KGS", "2000000")],
    payments: [payment(3, "500000", "KGS", "refund"), payment(2, "3500000", "KGS"), payment(1, "60000", "USD")],
  }));
  assert.deepEqual(cross.paid, ["600,00 USD", "30 000,00 KGS"]);
  assert.equal(cross.refunds, true);
  assert.deepEqual(cross.remaining, { values: ["20 000,00 KGS"], note: "по траншам, без пересчёта валют" });
  assert.equal(cross.tranchesAgainstCost, null);

  // Переплата в одной из валют названа, как и при одной валюте, — с валютой.
  const over = plainSummary(agreement({
    currencyMismatch: true, remainingMinor: null,
    tranches: [tranche(1, "60000", "USD", "-5000"), tranche(2, "5000000", "KGS", "2000000")],
  }));
  assert.deepEqual(over.remaining, { values: ["−50,00 USD", "20 000,00 KGS"], note: "по траншам, без пересчёта валют · переплата в USD" });
});

test("tranche state and dates: «оплачен», «просрочен» only with a remaining sum; ДД.ММ, year only when not this year", () => {
  assert.equal(caseTrancheState(tranche(1, "60000", "USD", "0"), "2026-09-23"), "paid");
  assert.equal(caseTrancheState(tranche(2, "90000", "USD", "90000", { dueOn: "2026-09-20" }), "2026-09-23"), "overdue");
  assert.equal(caseTrancheState(tranche(3, "90000", "USD", "90000", { dueOn: "2026-09-30" }), "2026-09-23"), null);
  assert.equal(caseTrancheState(tranche(4, "90000", "USD", "90000"), "2026-09-23"), null);
  assert.equal(moneyDay("2026-09-20", "2026-09-23"), "20.09");
  assert.equal(moneyDay("2027-01-15", "2026-09-23"), "15.01.27");
  // Момент — день Бишкека (UTC+6): 17.09 20:30 UTC — уже 18.09.
  assert.equal(moneyMomentDay("2026-09-17T20:30:00.000Z", "2026-09-23"), "18.09");
});

test("the template warning speaks to the viewer: who adds it, or what the Admin does here", () => {
  const workspace = (fields) => ({ templates: [], reviewedSources: [], canManageTemplates: false, ...fields });
  const template = (status) => ({ status });
  assert.equal(caseContractTemplateNote(workspace({ templates: [template("approved")] })), null);
  assert.deepEqual(caseContractTemplateNote(workspace({})), { text: "Шаблона договора нет — его добавляет Администратор.", link: null });
  assert.deepEqual(caseContractTemplateNote(workspace({ templates: [template("draft")] })),
    { text: "Утверждённого шаблона договора нет — его утверждает Администратор.", link: null });
  const admin = { canManageTemplates: true };
  assert.match(caseContractTemplateNote(workspace(admin)).text, /нужен проверенный источник шаблона/u);
  assert.equal(caseContractTemplateNote(workspace(admin)).link, null, "no link to a screen CRM does not have");
  // Раскрытие «Создать версию шаблона» — прямо под предупреждением: слова указывают на него, второй ссылки нет.
  assert.deepEqual(caseContractTemplateNote(workspace({ ...admin, reviewedSources: [{}] })),
    { text: "Шаблона договора нет — создайте его в «Создать версию шаблона» ниже.", link: null });
  assert.deepEqual(caseContractTemplateNote(workspace({ ...admin, templates: [template("retired"), template("draft")] })).link,
    { href: "#contract-template-list", label: "Шаблоны договора" });
});

test("the sheet: a summary in rows, rare work behind «⋯», the release-gate testid on the visible sheet", () => {
  const admin = pages.get("admin-same-currency");
  const money = sheet(admin);
  // Проверка выпуска (scripts/release/evo-production-browser-smoke.mjs) ждёт видимым именно этот элемент с id дела.
  assert.match(money, /^<section[^>]*data-case-money=""[^>]*data-testid="v3-profile-contract-workspace" data-student-case-id="cccccccc-2222-4222-8222-000000000001"/u);
  assert.equal((admin.match(/data-testid="v3-profile-contract-workspace"/gu) ?? []).length, 1);
  const shown = visible(money);
  assert.match(text(shown), /^Договор и оплата Стоимость 1 500,00 USD Договор dogovor-sydykova-2026\.pdf 18\.09 · Эрмек Токтосунов Скачать Заменить Оплачено 600,00 USD Остаток 900,00 USD Транши/u);
  for (const testId of ["v3-case-agreement", "v3-case-agreement-tranches", "v3-case-agreement-payment", "v3-case-agreement-upload"]) {
    assert.match(shown, new RegExp(`data-testid="${testId}"`, "u"), testId);
  }
  // «⋯»: пять пунктов по порядку; их панели на странице, но скрыты до выбора.
  const menu = money.slice(money.indexOf('popover="auto"'), money.indexOf("</div>", money.indexOf('popover="auto"')));
  assert.deepEqual([...menu.matchAll(/<button[^>]*>([^<]+)<\/button>/gu)].map((match) => match[1]),
    ["Подготовка договора по шаблону", "Обязательства", "Стопы", "Дополнительные финансовые операции", "Служебные сведения"]);
  for (const panel of Object.values(CASE_MONEY_PANEL)) {
    assert.match(money, new RegExp(`<section id="${panel}" data-money-panel="" hidden=""`, "u"), panel);
  }
  // Прежний якорь итога операции договора — внутри своей панели (её открывает адрес `#contract-workflow`).
  assert.ok(money.indexOf('id="contract-workflow"') > money.indexOf('id="money-contract"'));
  assert.ok(money.indexOf('id="contract-workflow"') < money.indexOf('id="money-service"') || money.indexOf('id="money-service"') < money.indexOf('id="money-contract"'));
  assert.match(money, /data-testid="v3-profile-finance-controls"/u, "stop management stays on the page, in its panel");
  // Жаргон и сырые id — только в «Служебных сведениях».
  for (const jargon of [/Контекст Sales/u, /\bgate\b/u, /\bworkflow\b/u, /ID дела/u, /Версии записей/u, /\bactive\b/u]) {
    assert.doesNotMatch(text(shown), jargon, String(jargon));
  }
  assert.doesNotMatch(text(money), /Контекст Sales|Состояние дела active|gate \d/u);
});

test("one solid red at most: the header «Принять дело»; the sheet itself has none, no side stripe, no native «Choose File»", () => {
  for (const [name, html] of pages) {
    const money = sheet(html);
    assert.doesNotMatch(money, /(?<![\w:-])bg-accent(?![\w-])|\bv3-edge-danger\b|(?<![\w:-])text-danger\b/u, `${name}: no red fill, stripe or red text in the sheet`);
    for (const input of money.match(/<input[^>]*type="file"[^>]*>/gu) ?? []) assert.match(input, /class="sr-only"/u, `${name}: ${input}`);
  }
  const awaiting = pages.get("curator-no-contract");
  assert.equal((awaiting.match(SOLID_RED) ?? []).length, 1, "«Принять дело» stays the page's only solid red");
  assert.match(text(visible(sheet(awaiting))), /Договор не загружен Загрузить договор PDF, JPEG, PNG · до 25 МБ/u);
});

test("a finance stop is a summary row with a chip word and a way to its panel", () => {
  const shown = visible(sheet(pages.get("admin-stop")));
  assert.match(shown, /data-testid="v3-case-money-stop"/u);
  assert.match(text(shown), /Финансовый стоп стоп активен Второй платёж просрочен — подачу в вуз не начинаем до оплаты\. Стопы/u);
  assert.match(shown, /<span class="v3-chip t-caption" data-tone="danger">стоп активен<\/span>/u);
});

test("different currencies on the page: each currency separately, dates in Bishkek mono", () => {
  const shown = text(visible(sheet(pages.get("admin-cross-currency"))));
  assert.match(shown, /Оплачено 600,00 USD · 30 000,00 KGS с учётом возвратов Остаток 20 000,00 KGS по траншам, без пересчёта валют/u);
  assert.match(sheet(pages.get("admin-cross-currency")), /<time dateTime="2026-09-21" class="flex min-h-11 items-center font-mono t-meta tabular-nums text-fg-2">21\.09<\/time>/u);
  assert.doesNotMatch(shown, /\d{2}\.\d{2}\.\d{4}/u, "no toLocaleDateString dates");
});

test("the template warnings on the page address the viewer", () => {
  assert.match(text(sheet(pages.get("curator-template"))), /Шаблона договора нет — его добавляет Администратор\./u);
  assert.doesNotMatch(sheet(pages.get("curator-template")), /data-testid="platform-contract-template-create-panel"/u);
  assert.match(text(sheet(pages.get("admin-template"))), /Шаблона договора нет — нужен проверенный источник шаблона\./u);
  assert.doesNotMatch(sheet(pages.get("admin-template-source")), /<a href="#contract-template-create"/u, "no second «Создать версию шаблона»");
  assert.match(text(sheet(pages.get("admin-template-source"))), /Шаблона договора нет — создайте его в «Создать версию шаблона» ниже\. Создать версию шаблона Ключ шаблона/u);
  assert.match(sheet(pages.get("admin-template-source")), /<details id="contract-template-create"/u);
  // Без утверждённого шаблона выбирать нечего — подсказки «Выберите утверждённый шаблон…» нет.
  for (const [name, html] of pages) assert.doesNotMatch(text(sheet(html)), /Выберите утверждённый шаблон/u, name);
  assert.match(read("src/components/staff/profile/ContractDraftReportWorkspace.tsx"),
    /\{approvedTemplates\.length > 0 \? \(\s*<p[^>]*>\s*Выберите утверждённый шаблон/u);
  // Кнопки подготовки — тёмные нейтральные, не красные.
  assert.doesNotMatch(read("src/components/staff/profile/ContractDraftReportWorkspace.tsx"), /\bbtnCls\b/u);
  assert.doesNotMatch(read("src/components/staff/profile/CaseAgreementForms.tsx"), /\bbtnCls\b/u);
  assert.doesNotMatch(read("src/components/staff/profile/FinanceEntryForms.tsx"), /\bbtnCls\b/u);
});

test("wide sheet: summary rows top-aligned, the term and the action on the value's first line; phone: «Транш · кто» on its own line", () => {
  const money = sheet(pages.get("admin-same-currency"));
  const row = money.match(/<div class="([^"]*@xl:grid[^"]*)" data-testid="v3-case-money-contract">/u)?.[1] ?? "";
  assert.match(row, /(?:^| )@xl:items-start(?: |$)/u, "no vertical centering against a multi-line value");
  assert.doesNotMatch(row, /@xl:items-center/u);
  const contract = money.slice(money.indexOf('data-testid="v3-case-money-contract"'));
  assert.match(contract, /^[^>]*><dt class="[^"]*@xl:pt-3\.5[^"]*">Договор<\/dt><dd class="[^"]*@xl:py-3[^"]*">/u);
  // Оплата: «Транш · кто» — последней строкой на узком листе (basis-full), в колонке 3 от 42rem; чек — на строке суммы справа.
  const payments = money.slice(money.indexOf('data-testid="v3-case-agreement-payment"'));
  const meta = payments.match(/<span class="([^"]*)">Первый платёж · Айгүл Осмонова<\/span>/u)?.[1] ?? "";
  for (const token of ["order-last", "basis-full", "@2xl:order-none"]) assert.ok(meta.split(" ").includes(token), token);
  assert.match(payments, /<span class="ms-auto flex items-center justify-end gap-x-4">/u);
});

test("service panel: «Продажа: этап · источник» is the stored sale stage at handoff, never the board column «Переданы»", async () => {
  const service = sheet(pages.get("admin-same-currency"));
  const panel = service.slice(service.indexOf('<section id="money-service"'));
  assert.match(text(panel), /Продажа: этап · источник Лид квалифицирован · сайт/u);
  assert.doesNotMatch(text(panel), /Переданы/u);
  // «handed_off» — производная колонка доски, не хранимый этап: чтение передачи его не пропускает (fail closed),
  // обычная передача — только из «qualified».
  const { PLATFORM_SALES_STAGES } = await import("../src/lib/platform-sales-contract.ts");
  assert.ok(!PLATFORM_SALES_STAGES.includes("handed_off"));
  const handoff = read("src/lib/platform-student-handoff.ts");
  assert.match(handoff, /stageKey: oneOf\(row\.stage_key, PLATFORM_SALES_STAGES\)/u);
  assert.match(handoff, /normalizedHandoffMode !== "sales_report" && salesContext\.stageKey !== "qualified"\) return failure\("unavailable"\)/u);
});

test("a malformed address anchor does not take the sheet down: the decode is guarded", () => {
  const source = read("src/components/staff/profile/CaseMoney.tsx");
  assert.match(source, /try \{\s*id = decodeURIComponent\(window\.location\.hash\.slice\(1\)\);\s*\} catch \{\s*return;\s*\}/u);
  assert.equal((source.match(/decodeURIComponent\(/gu) ?? []).length, 1, "no unguarded decode elsewhere");
});

test("10.11.2026: schedule helpers — short sums, the remainder by the schedule without a cost, payments under their own payment", async () => {
  const view = await import("../src/components/staff/profile/case-money-view.ts");
  assert.equal(view.moneyShort("600,00 USD"), "600 USD");
  assert.equal(view.moneyShort("600,50 USD"), "600,50 USD");
  assert.equal(view.moneyShort("1\u00a0800,00 USD").replace(/\u00a0/gu, " "), "1 800 USD");
  const noCost = { ...agreement({}), costMinor: null, costCurrency: null, remainingMinor: null, tranches: [tranche(1, "60000", "USD", "0"), tranche(2, "120000", "USD", "120000")] };
  const plain = (value) => value.replace(/[\u00a0\u202f]/gu, " ");
  assert.deepEqual(view.caseScheduleRemaining(noCost).values.map(plain), ["1 200 USD"]);
  assert.equal(view.caseScheduleRemaining(noCost).note, null);
  assert.deepEqual(view.caseScheduleRemaining({ ...noCost, tranches: [] }), { values: [], note: null });
  // Переплата по графику — словом, иначе «−100 USD» читается как долг.
  const overpaid = view.caseScheduleRemaining({ ...noCost, tranches: [tranche(1, "60000", "USD", "-10000")] });
  assert.equal(overpaid.values.length, 1);
  assert.equal(overpaid.note, "переплата в USD");
  // Копейки, которые есть, не теряются; нулевые — убираются.
  assert.equal(plain(view.moneyAmount("60050", "USD")), "600,50 USD");
  assert.equal(plain(view.moneyAmount("5", "USD")), "0,05 USD");
  // Шапка графика: сумма платежей против стоимости — коротко и без слова «Транши».
  const partialCost = { ...agreement({}), costMinor: "150000", costCurrency: "USD", costMismatch: true, currencyMismatch: false, trancheSumMinor: "100000" };
  assert.equal(plain(view.caseScheduleAgainstCost(partialCost)), "В графике: 1 000 USD из 1 500 USD");
  assert.equal(view.caseScheduleAgainstCost({ ...partialCost, costMismatch: false }), null);
  assert.equal(view.caseScheduleAgainstCost({ ...partialCost, currencyMismatch: true }), null);
  const grouped = view.casePaymentsBySchedule({ ...noCost, payments: [
    payment(1, "60000", "USD"),
    { ...payment(2, "10000", "USD"), obligationId: id(99) },
  ] });
  assert.equal(grouped.byTranche.get(noCost.tranches[0].id)?.length, 1);
  assert.equal(grouped.other.length, 1, "a payment of an archived payment is not lost");
});

test("payment card lines: paid events and open tranches in one list, archived payments kept, share only in one currency", async () => {
  const view = await import("../src/components/staff/profile/case-money-view.ts");
  const plain = (value) => value.replace(/[\u00a0\u202f]/gu, " ");
  const same = agreement({
    payments: [payment(1, "40000", "USD"), payment(2, "20000", "USD")], paidMinor: "60000", remainingMinor: "90000",
    tranches: [tranche(1, "60000", "USD", "0", { dueOn: "2026-09-01" }), tranche(2, "90000", "USD", "90000", { dueOn: "2026-09-20" })],
    trancheSumMinor: "150000",
  });
  const lines = view.casePaymentLines(same, "2026-09-23");
  assert.deepEqual(lines.lines.map((line) => `${line.date}:${line.kind}:${line.status}:${plain(line.amountLabel)}`), [
    "2026-09-10:payment:paid:400 USD",
    "2026-09-10:payment:paid:200 USD",
    "2026-09-20:plan:overdue:900 USD",
  ]);
  assert.equal(lines.archived.length, 0);
  // «Изменить» (название, срок) закрытого платежа - в «⋯» первой из его оплат; ещё не закрытый правится из своей строки графика.
  const editable = lines.lines.filter((line) => line.kind === "payment" && line.canEdit);
  assert.deepEqual(editable.map((line) => line.id), [id(101)], "одна оплата закрытого платежа несёт «Изменить»");
  assert.equal(editable[0].tranche.id, id(1));
  const partial = view.casePaymentLines(agreement({ tranches: [tranche(1, "60000", "USD", "20000")], payments: [payment(1, "40000", "USD")] }), "2026-09-23");
  assert.deepEqual(partial.lines.map((line) => `${line.kind}:${line.kind === "payment" ? line.canEdit : "-"}`), ["payment:false", "plan:-"], "оплаты не закрытого платежа без своего «Изменить»: у него строка графика");
  // Строка остатка частично оплаченного платежа — «остаток из 600 USD», а не второй платёж с тем же названием.
  assert.equal(plain(partial.lines.find((line) => line.kind === "plan").remainderOf), "600 USD");
  assert.deepEqual(lines.lines.filter((line) => line.kind === "plan").map((line) => line.remainderOf), [null], "неоплаченный платёж — не остаток");
  // Оплата целиком возвращена: `totalPaidMinor` без возвратов, но ничего не оплачено — строка не «остаток из» своей же суммы.
  const refunded = view.casePaymentLines(agreement({
    tranches: [{ ...tranche(1, "150000", "USD", "150000"), totalPaidMinor: "50000" }],
    payments: [payment(1, "50000", "USD"), { ...payment(2, "50000", "USD"), eventType: "refund" }],
  }), "2026-09-23");
  assert.equal(refunded.lines.find((line) => line.kind === "plan").remainderOf, null);
  const partlyRefunded = view.casePaymentLines(agreement({
    tranches: [{ ...tranche(1, "150000", "USD", "120000"), totalPaidMinor: "50000" }],
    payments: [payment(1, "50000", "USD"), { ...payment(2, "20000", "USD"), eventType: "refund" }],
  }), "2026-09-23");
  assert.equal(plain(partlyRefunded.lines.find((line) => line.kind === "plan").remainderOf), "1 500 USD");
  const table = read("src/components/staff/profile/PaymentTable.tsx");
  assert.match(table, /line\.kind === "plan" && line\.remainderOf \? <> · \{caseMoneyWords\.schedule\.remainderOf\} /u);
  assert.equal(view.casePaidPercent(same), 40);
  // Вниз до целого: полоса и подпись не скажут «100%», пока что-то не оплачено.
  assert.equal(view.casePaidPercent({ ...same, remainingMinor: "60" }), 99);
  assert.equal(view.casePaidPercent({ ...same, remainingMinor: "50000" }), 66, "66,7% is 66, not 67");
  assert.equal(view.casePaidPercent({ ...same, currencyMismatch: true, remainingMinor: null }), null);
  assert.equal(view.casePaidPercent({ ...same, costMinor: null, costCurrency: null, remainingMinor: null }), null);
  const archived = view.casePaymentLines({ ...same, payments: [{ ...payment(1, "40000", "USD"), obligationId: id(99) }] }, "2026-09-23");
  assert.equal(archived.archived.length, 1, "a payment of an archived tranche stays visible");
  assert.equal(view.caseSaleCostHref("/profile?id=1&tab=overview#sale-conditions"), "/profile?id=1&tab=overview#sale-cost");
});

test("«Обязательства» и «Обзор»: тот же вид суммы, что в таблице, оплаченная часть платежа и строка по id", () => {
  const source = read("src/lib/v3/profile-source.ts");
  // Один вид денег на карточку: «3 500 USD», а не «3 500,00 $».
  assert.match(source, /function formatMoney\(amountMinor: number, currency: string\): string \{\n\s+return moneyAmount\(String\(amountMinor\), currency\);/u);
  assert.doesNotMatch(source, /style: "currency"/u);
  assert.match(source, /id: obligation\.paymentObligationId,/u);
  assert.match(source, /paidPart: obligation\.outstandingMinor > 0 && obligation\.totalPaidMinor - obligation\.totalRefundedMinor > 0/u);
  for (const file of ["src/components/staff/profile/next/tabs/MoneyObligations.tsx", "src/components/staff/profile/tabs.tsx"]) {
    const panel = read(file);
    // Два платежа «Первый платёж» — две строки: ключ — id обязательства, а не название.
    assert.match(panel, /key=\{payment\.id\}/u, file);
    assert.doesNotMatch(panel, /key=\{payment\.name\}/u, file);
    assert.match(panel, /payment\.paidPart \? <>оплачено <span className="tabular-nums">\{payment\.paidPart\}<\/span>/u, file);
  }
  const obligations = text(sheet(pages.get("admin-same-currency")));
  assert.match(obligations, /1 500 USD/u, "итог «Обязательств» — тем же видом, что таблица");
  assert.doesNotMatch(obligations, /\d \$/u);
});

test("«Условия продажи» of a case lead to the lead card (the case has no sale-data group); no readable lead - no link", () => {
  const linked = pages.get("admin-lead-linked");
  assert.match(linked, /<a [^>]*href="\/profile\?id=dddddddd-3333-4333-8333-000000000001&amp;tab=overview#sale-conditions"[^>]*>Условия продажи<\/a>/u);
  assert.doesNotMatch(linked, /panel=sales|case=cccccccc-2222-4222-8222-000000000001&amp;tab=overview[^"]*#sale-conditions/u, "no link to a case group that does not exist");
  // Дело прямого студента (лид закрыт для лидовых чтений): условий в чтении нет - ссылки нет.
  assert.doesNotMatch(pages.get("admin-same-currency"), />Условия продажи<|#sale-conditions/u);
});

test("the card percent is counted from the contract cost: 100% only when all is paid, overpayment in words", () => {
  const head = (fields) => JSON.parse(JSON.stringify(contractPaymentHeadline(agreement(fields))).replace(/[\u00a0\u202f]/gu, " "));
  assert.deepEqual(head({ remainingMinor: "90000" }), { paidPercent: 40, paidBasis: "contract", paidRemaining: "900 USD", overpaid: null });
  assert.equal(head({ remainingMinor: "60" }).paidPercent, 99, "99,96% is not «100%»");
  assert.equal(head({ remainingMinor: "50000" }).paidPercent, 66, "the header and the bar share one rule");
  assert.deepEqual(head({ remainingMinor: "0" }), { paidPercent: 100, paidBasis: "contract", paidRemaining: null, overpaid: null });
  assert.deepEqual(head({ remainingMinor: "-20000" }), { paidPercent: 100, paidBasis: "contract", paidRemaining: null, overpaid: "200 USD" });
  assert.equal(contractPaymentHeadline(agreement({ costMinor: null, costCurrency: null, remainingMinor: null })), null);
  // Разные валюты — процента нет вовсе: доля по графику читалась бы как «оплачено всё» (№1).
  assert.deepEqual(head({ currencyMismatch: true, remainingMinor: null }), { paidPercent: null, paidBasis: "mixed", paidRemaining: null, overpaid: null });
  assert.equal(contractPaymentHeadline(null), null);
});

// №14 проверки 30.12.2026: оплата больше договора — сначала вопрос, а не молчаливое сохранение.
const plain = (value) => value?.replace(/[\u00a0\u202f]/gu, " ") ?? value;
const formOf = (fields) => { const form = new FormData(); for (const [key, value] of Object.entries(fields)) form.set(key, value); return form; };

test("overpayment is asked about only when it shows in the contract currency", () => {
  assert.equal(overpaymentQuestion("150000", "USD", [{ minor: "150000", currency: "USD" }]), null);
  assert.equal(plain(overpaymentQuestion("150000", "USD", [{ minor: "150001", currency: "USD" }])),
    "Оплата больше договора, верно? Переплата 0,01 USD.");
  assert.equal(overpaymentQuestion("150000", "USD", [{ minor: "90000000", currency: "KGS" }]), null, "другая валюта не пересчитывается");
  for (const [cost, currency] of [["", "USD"], ["150000", ""], ["invalid", "USD"]]) {
    assert.equal(overpaymentQuestion(cost, currency, [{ minor: "900000", currency: "USD" }]), null);
  }
});

test("the sale conditions and the report record count what is being saved", () => {
  const cost = { service_cost_minor: "150000", service_cost_currency: "USD" };
  assert.match(plain(saleConditionsOverpayment(formOf({ ...cost, paid_minor: "500000", paid_currency: "USD" }))), /Переплата 3 500 USD/u);
  assert.equal(saleConditionsOverpayment(formOf({ ...cost, paid_minor: "", paid_currency: "" })), null);
  const extras = JSON.stringify([{ amount_minor: "60000", currency: "USD" }, { amount_minor: "9000000", currency: "KGS" }]);
  assert.match(plain(salesRecordOverpayment(formOf({ ...cost, paid_minor: "100000", paid_currency: "USD", extra_payments: extras }))),
    /Переплата 100 USD/u);
  // Первая оплата в другой валюте: берётся сумма в валюте договора.
  assert.match(plain(salesRecordOverpayment(formOf({ ...cost, paid_minor: "9000000", paid_currency: "KGS",
    paid_contract_minor: "160000", paid_contract_currency: "USD" }))), /Переплата 100 USD/u);
  assert.equal(salesRecordOverpayment(formOf({ ...cost, paid_minor: "100000", paid_currency: "USD", extra_payments: "{" })), null);
  // Оплата в сомах без суммы в валюте договора — по курсу EVO, как «Долг» отчёта: 500 000 KGS при 87,5 = 5 714,29 USD.
  const som = formOf({ ...cost, paid_minor: "50000000", paid_currency: "KGS" });
  assert.match(plain(salesRecordOverpayment(som, { USD: 87.5 })), /Переплата 4 214,29 USD/u);
  assert.equal(salesRecordOverpayment(som), null, "без курса переплаты не видно");
});

test("the sale conditions compare a payment in another currency by the EVO rate", () => {
  const cost = { service_cost_minor: "150000", service_cost_currency: "USD" };
  // 500 000 KGS при 87,5 = 5 714,29 USD.
  const som = formOf({ ...cost, paid_minor: "50000000", paid_currency: "KGS" });
  assert.match(plain(saleConditionsOverpayment(som, { USD: 87.5 })), /Переплата 4 214,29 USD/u);
  assert.equal(saleConditionsOverpayment(formOf({ ...cost, paid_minor: "13125000", paid_currency: "KGS" }), { USD: 87.5 }), null, "ровно договор");
  for (const rates of [null, undefined, {}, { EUR: 100 }]) assert.equal(saleConditionsOverpayment(som, rates), null, "без курса не спрашиваем");
});

test("a case payment is compared with what is already paid, refunds subtracted", () => {
  const paid = agreement({ payments: [payment(1, "100000", "USD"), payment(2, "20000", "USD", "refund")] });
  assert.equal(casePaymentOverpayment(paid, formOf({ amount: "700", currency: "USD" })), null);
  assert.match(plain(casePaymentOverpayment(paid, formOf({ amount: "800,00", currency: "USD" }))), /Переплата 100 USD/u);
  assert.equal(casePaymentOverpayment(paid, formOf({ amount: "800", currency: "KGS" })), null);
  assert.equal(casePaymentOverpayment(agreement({ costMinor: null, costCurrency: null }), formOf({ amount: "9000", currency: "USD" })), null);
  // График больше договора: вопрос есть, пока сумма помещается в платёж. Чек принимается и на расходы третьих сторон
  // (их нет среди платежей услуг EVO): стоимость договора они не превышают. Больше остатка платежа сервер не примет.
  const planned = agreement({ tranches: [tranche(1, "200000", "USD", "120000")], payments: [payment(1, "80000", "USD")] });
  const due = (paymentObligationId, amount = "800") => formOf({ amount, currency: "USD", payment_obligation_id: paymentObligationId });
  assert.match(plain(casePaymentOverpayment(planned, due(id(1)))), /Переплата 100 USD/u);
  assert.match(plain(casePaymentOverpayment(planned, due(""))), /Переплата 100 USD/u, "новый платёж — услуги EVO");
  assert.equal(casePaymentOverpayment(planned, due(id(9))), null);
  assert.match(plain(casePaymentOverpayment(planned, due(id(1), "1200"))), /Переплата 500 USD/u, "ровно остаток платежа ещё проходит");
  assert.equal(casePaymentOverpayment(planned, due(id(1), "1200,01")), null);
});
