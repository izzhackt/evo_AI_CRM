// «Договор» из карточки лида: суммы прописью, строгие поля, подстановка в Word и права маршрута. Данные выдуманные.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import PizZip from "pizzip";

import { fillContractTemplate } from "../src/lib/server/contract-docx.ts";
import { createContractHandler } from "../src/lib/server/contract-route-handlers.ts";
import {
  CONTRACT_FIELD_LIMITS, contractDefaults, contractFileName, contractPlaceholders, contractProblem, parseContractValues,
} from "../src/lib/v3/contract-fields.ts";
import { amountInWords, amountToMinor, currencyName, formatAmount, integerInWords } from "../src/lib/v3/russian-amount.ts";

const ID = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = (fields) => ({
  systemRole: "staff", presentationRole: null, permissionKeys: [], assignments: [], organizationId: ID(1), membershipId: ID(2), ...fields,
});
const SALES = actor({ permissionKeys: ["lead.read", "lead.sales.workflow.manage"] });
const CURATOR = actor({ permissionKeys: ["case.read.full"] });
const PREVIEW = actor({ systemRole: "admin", presentationRole: "sales" });

const conditions = (fields = {}) => ({
  serviceLabel: "Бакалавриат в Китае", signingDate: "2026-12-26", serviceCostMinor: 150000, serviceCostCurrency: "USD",
  paidMinor: 50000, paidCurrency: "USD", wishesCountries: "Китай", wishesEducationLevel: "Бакалавриат", ...fields,
});
const lead = { clientDisplayName: "Тестов Тест Тестович", clientPhone: "+996000000000", clientEmail: "test@example.invalid" };
const values = (fields = {}) => ({ ...contractDefaults({ lead, conditions: conditions(), today: "2026-12-26" }), ...fields });

test("суммы прописью согласуются с числом и валютой", () => {
  assert.equal(integerInWords(0), "ноль");
  assert.equal(integerInWords(21), "двадцать один");
  assert.equal(integerInWords(1000), "одна тысяча");
  assert.equal(integerInWords(2002), "две тысячи два");
  assert.equal(integerInWords(11_000), "одиннадцать тысяч");
  assert.equal(integerInWords(105_021), "сто пять тысяч двадцать один");
  assert.equal(integerInWords(2_000_001), "два миллиона один");
  assert.equal(amountInWords(150050), "одна тысяча пятьсот 50/100");
  assert.equal(formatAmount(150000), "1\u00a0500");
  assert.equal(formatAmount(150005), "1\u00a0500,05");
  assert.equal(currencyName(100, "USD"), "доллар США");
  assert.equal(currencyName(200, "USD"), "доллара США");
  assert.equal(currencyName(1100, "USD"), "долларов США");
  assert.equal(currencyName(2100, "KGS"), "сом");
  assert.equal(currencyName(500, "KGS"), "сомов");
  assert.equal(currencyName(500, "EUR"), "евро");
  assert.equal(amountToMinor(" 1500,5 "), 150050);
  for (const bad of ["", "1 500", "-1", "1e3", "1.234"]) assert.equal(amountToMinor(bad), null, bad);
});

test("поля запроса читаются строго: ровно известные ключи, даты и суммы настоящие", () => {
  const good = values();
  assert.deepEqual(parseContractValues({ ...good, clientName: "  Тестов  " }).clientName, "Тестов");
  for (const bad of [
    { ...good, extra: "1" },
    Object.fromEntries(Object.entries(good).filter(([key]) => key !== "address")),
    { ...good, currency: "CNY" },
    { ...good, price: "около тысячи" },
    { ...good, contractDate: "2026-02-30" },
    { ...good, reviewDays: "три" },
    { ...good, clientName: "Тестов\u0000" },
    { ...good, clientName: "А".repeat(201) },
    { ...good, phone: 996 },
  ]) assert.equal(parseContractValues(bad), null, JSON.stringify(bad).slice(0, 120));
  assert.equal(parseContractValues(null), null);
});

test("рублёвая сумма в договор не подставляется: шаблон знает доллары, евро и сомы", () => {
  const result = contractDefaults({ lead, conditions: conditions({ serviceCostCurrency: "RUB", paidCurrency: "RUB" }), today: "2027-01-01" });
  assert.deepEqual([result.currency, result.price, result.stage1], ["USD", "", ""]);
  const mixed = contractDefaults({ lead, conditions: conditions({ serviceCostCurrency: "RUB", paidCurrency: "USD" }), today: "2027-01-01" });
  assert.deepEqual([mixed.currency, mixed.price, mixed.stage1], ["USD", "", "500"]);
});

test("из лида и «Условий продажи» подставляется только известное; паспорт пуст", () => {
  const result = contractDefaults({ lead, conditions: conditions(), today: "2027-01-01" });
  assert.equal(result.clientName, "Тестов Тест Тестович");
  assert.equal(result.contractDate, "2026-12-26");
  assert.equal(result.price, "1500");
  assert.equal(result.stage1, "500");
  assert.equal(result.passportNumber, "");
  // Оплата в другой валюте первым платежом не считается.
  assert.equal(contractDefaults({ lead, conditions: conditions({ paidCurrency: "KGS" }), today: "2027-01-01" }).stage1, "");
  const empty = contractDefaults({ lead: { clientDisplayName: null, clientPhone: null, clientEmail: null }, conditions: null, today: "2027-01-01" });
  assert.equal(empty.contractDate, "2027-01-01");
  assert.equal(empty.currency, "USD");
  assert.equal(empty.price, "");
});

test("пустое поле остаётся чертой, заполненное — словами", () => {
  const filled = contractPlaceholders(values({ passportSeries: "ID", passportNumber: "0000000" }));
  assert.equal(filled.contract_date, "«26» декабря 2026 года");
  assert.equal(filled.price, "1\u00a0500");
  assert.equal(filled.price_words, "одна тысяча пятьсот");
  assert.equal(filled.price_currency, "долларов США");
  assert.equal(filled.passport, "серия ID № 0000000");
  const blank = contractPlaceholders(values({ price: "", stage1: "", passportSeries: "", passportNumber: "", address: "" }));
  assert.match(blank.price, /^_+$/);
  assert.equal(blank.price_currency, "сом/долларов США");
  assert.match(blank.client_address, /^_+$/);
  assert.equal(contractFileName({ clientName: "Тестов / Тест: \"1\"" }), "Договор Тестов Тест 1");
  assert.equal(contractFileName({ clientName: "  " }), "Договор");
});

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const run = (text) => `<w:r><w:t>${text}</w:t></w:r>`;
function docx(paragraphs, extra = {}) {
  const zip = new PizZip();
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${
    paragraphs.map((runs) => `<w:p>${runs.map(run).join("")}</w:p>`).join("")}</w:body></w:document>`);
  for (const [name, content] of Object.entries(extra)) zip.file(name, content);
  return zip.generate({ type: "nodebuffer" });
}
const texts = (bytes) => [...new PizZip(bytes).file("word/document.xml").asText().matchAll(/<w:p>(.*?)<\/w:p>/g)]
  .map(([, body]) => [...body.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(([, text]) => text).join(""));

test("метка подставляется, даже если Word разрезал её на куски; чужие метки остаются", () => {
  const filled = fillContractTemplate(
    docx([["Клиент: {cli", "ent_", "name}, ", "{mystery}"], ["{price} ({price_words}) {price_currency}"]], { "word/styles.xml": "<a/>" }),
    { client_name: "Тестов <Тест> & Ко", price: "1500", price_words: "тысяча пятьсот", price_currency: "долларов США" },
  );
  assert.deepEqual(texts(filled), [
    "Клиент: Тестов &lt;Тест&gt; &amp; Ко, {mystery}",
    "1500 (тысяча пятьсот) долларов США",
  ]);
  assert.equal(new PizZip(filled).file("word/styles.xml").asText(), "<a/>");
  assert.throws(() => fillContractTemplate(new PizZip().generate({ type: "nodebuffer" }), {}));
});

const TEMPLATE = docx([["{client_name}"]]);
function handler({ who = SALES, status = "authorized", rpc = { data: { title: "Шаблон.docx", blob: { byte_size: TEMPLATE.length } } } } = {}) {
  const calls = [];
  return {
    calls,
    post: createContractHandler({
      authorize: async () => ({ status, actor: status === "authorized" ? who : null }),
      createUserClient: async () => ({ schema: () => ({ rpc: async (name, args) => { calls.push({ name, args }); return { error: null, ...rpc }; } }) }),
      blobBytes: async () => TEMPLATE,
    }),
  };
}
const request = (body = { leadId: ID(7), values: values() }, origin = "https://crm.test") => new Request("https://crm.test/api/v3/contract", {
  method: "POST", headers: origin ? { origin, "content-type": "application/json" } : {}, body: typeof body === "string" ? body : JSON.stringify(body),
});

test("договор получает только сотрудник продаж со своей страницы CRM", async () => {
  assert.equal((await handler().post(request(undefined, "https://evil.test"))).status, 403);
  assert.equal((await handler().post(request(undefined, null))).status, 403);
  assert.equal((await handler({ status: "anonymous" }).post(request())).status, 401);
  assert.equal((await handler({ who: CURATOR }).post(request())).status, 403);
  assert.equal((await handler({ who: PREVIEW }).post(request())).status, 403);
  for (const body of ["{", { leadId: "1", values: values() }, { leadId: ID(7), values: { ...values(), extra: "x" } },
    { leadId: ID(7), values: values(), more: 1 }, "x".repeat(9000)]) {
    assert.equal((await handler().post(request(body))).status, 400, JSON.stringify(body).slice(0, 40));
  }
});

test("готовый Word заполнен данными и назван по клиенту; без шаблона и без доступа — понятный отказ", async () => {
  const ok = handler();
  const response = await ok.post(request());
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /wordprocessingml/);
  assert.match(response.headers.get("content-disposition"), new RegExp(encodeURIComponent("Договор Тестов Тест Тестович.docx")));
  assert.deepEqual(texts(Buffer.from(await response.arrayBuffer())), ["Тестов Тест Тестович"]);
  assert.deepEqual(ok.calls, [{ name: "contract_template_v1", args: { p_organization_id: ID(1), p_lead_id: ID(7) } }]);
  assert.deepEqual(await (await handler({ rpc: { data: null } }).post(request())).json(), { error: "template_missing" });
  assert.equal((await handler({ rpc: { data: null, error: { code: "42501" } } }).post(request())).status, 403);
  assert.equal((await handler({ rpc: { data: null, error: { code: "XX000" } } }).post(request())).status, 503);
});

// QA №45: слишком длинное ФИО отвечало «Проверьте суммы и даты».
test("форма называет неверное поле и что в нём исправить; сервер отвергает то же самое", () => {
  const good = values();
  assert.equal(contractProblem(good), null);
  assert.equal(contractProblem(values({ clientName: "А".repeat(200), price: "1500,50" })), null, "ровно на пределе — можно");
  for (const [fields, field] of [
    [{ clientName: "А".repeat(201) }, "clientName"],
    [{ program: "Б".repeat(201) }, "program"],
    [{ address: "Адрес\t1" }, "address"],
    [{ contractDate: "2026-02-30" }, "contractDate"],
    [{ reviewDays: "три" }, "reviewDays"],
    [{ price: "1 500" }, "price"],
    [{ clientName: "А".repeat(201), price: "x" }, "clientName"],
  ]) {
    const problem = contractProblem({ ...good, ...fields });
    assert.equal(problem.field, field, JSON.stringify(fields).slice(0, 60));
    assert.ok(problem.message.length > 0);
    assert.equal(parseContractValues({ ...good, ...fields }), null);
  }
  assert.match(contractProblem({ ...good, clientName: "А".repeat(201) }).message, /200/);
});

test("поля формы не дают ввести больше, чем принимает проверка", async () => {
  const bundle = await build({
    stdin: {
      contents: `import { createElement } from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import { ContractBuilder } from "@/components/staff/contract/ContractBuilder";
        export const render = (defaults) => renderToStaticMarkup(createElement(ContractBuilder, { leadId: "l", defaults }));`,
      resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "tsx",
    },
    bundle: true, platform: "node", format: "cjs", jsx: "automatic", write: false, logLevel: "silent",
    tsconfig: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
  });
  const compiled = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
  const html = compiled.exports.render(values());
  const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map(([tag]) => ({
    field: /\bid="contract-([^"]+)"/.exec(tag)?.[1], type: /\btype="([^"]+)"/.exec(tag)?.[1], max: /\bmaxLength="(\d+)"/i.exec(tag)?.[1],
  }));
  assert.equal(inputs.length, Object.keys(CONTRACT_FIELD_LIMITS).length - 1, "все поля, кроме списка валюты");
  for (const { field, type, max } of inputs) {
    assert.equal(max ?? null, type === "date" ? null : String(CONTRACT_FIELD_LIMITS[field]), field);
  }
  assert.doesNotMatch(html, /role="alert"|\saria-invalid=/, "без ошибок до нажатия");
});
