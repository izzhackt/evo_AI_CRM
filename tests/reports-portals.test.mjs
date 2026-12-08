// «Порталы и приложение» — вкладка страницы «Отчёты» (решение владельца 08.12.2026, миграция 410). Проверяется поведение: вкладку видит только
// настоящий Admin (не просмотр роли, не бухгалтер, не продажник), `?tab=portals` у остальных открывает первую их вкладку и базу не
// спрашивает; ответ базы разбирается строго; цифры на экране — ровно из ответа, у каждой подписан набор; пустое состояние и сбой честные.
// Все данные синтетические: репозиторий публичный. Сама функция базы — миграция 410.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { parsePortalUsage } from "../src/lib/portal-usage-contract.ts";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Мини-загрузчик TS/TSX: границы сервера подменяются явно (`overrides` — по тексту импорта). */
function loader(overrides = {}) {
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`].find((file) => existsSync(new URL(`../${file}`, import.meta.url)) && /\.tsx?$/.test(file));
    new Function("require", "module", "exports", code)((id) => {
      if (id in overrides) return overrides[id];
      if (id === "server-only") return {};
      if (id.endsWith(".json") && id.startsWith("@/")) return JSON.parse(read(join("src", id.slice(2))));
      if (id.endsWith(".json") && id.startsWith(".")) return JSON.parse(read(join(dirname(path), id)));
      if (id.startsWith("@/")) return load(resolveFile(join("src", id.slice(2))) ?? assert.fail(id));
      if (id.startsWith(".")) return load(resolveFile(join(dirname(path), id)) ?? assert.fail(`${path}: ${id}`));
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  }
  return load;
}

const ORG = "10000000-0000-4000-8000-000000000410";
const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [] };
const admin = { ...base, systemRole: "admin", permissionKeys: [] };
const preview = { ...admin, presentationRole: "sales" };
const accountant = { ...base, systemRole: "staff", permissionKeys: ["finance.read.full"] };
const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "sales.register.read", "sales.report.read"] };
const connected = { status: "available", link: { reportKey: "finance", configured: false, reportId: null, pageId: null, version: 0, updatedAt: null } };

const answer = (over = {}) => ({
  schema_version: 1, organization_id: ORG,
  cases: { total: 120, open: 80, closed: 25, none: 15, never_signed_in: 30, signed_in_7d: 21, signed_in_30d: 44 },
  registrations: { pending: 3, submitted_30d: 17 },
  terms_accepted_in: { web: 40, ios: 12, android: 5 }, ...over,
});

const realSource = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => assert.fail("no client") } })("src/lib/v3/portal-usage-source.ts");

async function financePage(actor, tab, { usage = { status: "available", usage: parsePortalUsage(answer(), ORG) } } = {}) {
  const usageReads = [];
  const SalesTabView = () => null;
  const load = loader({
    "@/lib/platform-guards": { requireV3PageActor: async () => actor },
    "@/lib/v3/report-links-source": { readReportLink: async () => connected },
    "@/lib/v3/student-debts-source": { readStudentDebts: async () => ({ status: "denied" }) },
    "@/lib/v3/student-receipts-source": { readStudentReceiptQueue: async () => ({ status: "denied" }) },
    "@/lib/v3/portal-usage-source": { staffCanPortalUsageTab: realSource.staffCanPortalUsageTab, readPortalUsage: async () => { usageReads.push(1); return usage; } },
    "@/components/staff/sales-next/SalesTabView": { SalesTabView },
  });
  const element = await load("src/app/(staff)/finance/page.tsx").default({ searchParams: Promise.resolve(tab === null ? {} : { tab }) });
  const sales = element.type === SalesTabView;
  const tabs = element.props.tabs ? renderToStaticMarkup(element.props.tabs) : "";
  const html = sales ? "" : renderToStaticMarkup(createElement(load("src/components/staff/finance-next/FinanceNextPage.tsx").FinanceNextPage, element.props));
  return { sales, tabs, html, usageReads };
}
const labels = (tabs) => [...tabs.matchAll(/<a [^>]*>([^<]+)<\/a>/gu)].map((match) => match[1].trim());

test("only the real Admin gets the «Порталы и приложение» tab, right after the finance tabs; the others never see it or reach the database", async () => {
  const page = await financePage(admin, "portals");
  const row = labels(page.tabs);
  assert.equal(row[row.indexOf("Долги студентов") + 1], "Порталы и приложение");
  assert.match(page.tabs, /tab=portals/u);
  assert.deepEqual(page.usageReads, [1]);
  assert.match(page.html, /data-testid="v3-portal-usage"/u);
  for (const actor of [accountant, salesperson, preview]) {
    for (const tab of ["portals", null]) {
      const other = await financePage(actor, tab);
      assert.doesNotMatch(other.tabs, /tab=portals|Порталы и приложение/u, `no tab for ${actor.presentationRole ?? actor.systemRole}`);
      assert.doesNotMatch(other.html, /v3-portal-usage"/u);
      assert.deepEqual(other.usageReads, [], "the database is not asked");
    }
  }
  const other = await financePage(admin, null);
  assert.deepEqual(other.usageReads, [], "read only on its own tab");
});

test("the figures on the screen are exactly the answer, each with the set it counts over; no web/app split of sign-ins, no percentages", async () => {
  const { html } = await financePage(admin, "portals");
  const tile = (label, value, hint) => assert.match(html, new RegExp(`${label}[\\s\\S]{0,200}?>${value}<[\\s\\S]{0,200}?${hint}`, "u"), `${label} ${value}`);
  tile("Портал открыт", "80", "из 120 дел");
  tile("Портал не открыт", "15", "дел");
  tile("Портал закрыт", "25", "дел");
  tile("Не входил", "30", "из 80 открытых порталов");
  tile("Входил за 7 дней", "21", "из 80 открытых порталов");
  tile("Входил за 30 дней", "44", "из 80 открытых порталов");
  tile("Ждут решения", "3", "регистраций сейчас");
  tile("Прислано за 30 дней", "17", "регистраций");
  tile("На сайте", "40", "из 57 студентов");
  tile("В приложении, iPhone", "12", "из 57 студентов");
  tile("В приложении, Android", "5", "из 57 студентов");
  assert.doesNotMatch(html, /%/u);
  assert.doesNotMatch(html, /кабинет|платформ|аккаунт/iu);
});

test("an empty organization shows an honest empty state; a failed or refused read shows its own message, not zeros", async () => {
  const empty = parsePortalUsage(answer({ cases: { total: 0, open: 0, closed: 0, none: 0, never_signed_in: 0, signed_in_7d: 0, signed_in_30d: 0 }, registrations: { pending: 0, submitted_30d: 0 }, terms_accepted_in: { web: 0, ios: 0, android: 0 } }), ORG);
  assert.match((await financePage(admin, "portals", { usage: { status: "available", usage: empty } })).html, /Пока нет ни одного дела и ни одной регистрации\./u);
  const failed = await financePage(admin, "portals", { usage: { status: "unavailable" } });
  assert.match(failed.html, /Не удалось загрузить отчёт о порталах/u);
  assert.doesNotMatch(failed.html, /Портал открыт/u);
  assert.match((await financePage(admin, "portals", { usage: { status: "denied" } })).html, /только администратору/u);
});

test("the answer is read tolerantly but checked: unknown extra keys are skipped, missing or bad figures, another organization or sums that do not add up are refused", () => {
  const parsed = parsePortalUsage(answer(), ORG);
  // A new column of the database must not break the shipped screen (owner rule 04.12.2026: tolerant read).
  assert.equal(parsePortalUsage(answer({ extra: 1, cases: { ...answer().cases, later: 2 } }), ORG).cases.open, 80);
  assert.equal(parsed.cases.open, 80);
  assert.equal(parsed.termsAcceptedIn.android, 5);
  const cases = (over) => ({ ...answer().cases, ...over });
  for (const bad of [answer({ organization_id: "10000000-0000-4000-8000-0000000000ff" }), answer({ schema_version: 2 }), answer({ cases: (({ open, ...rest }) => rest)(answer().cases) }),
    answer({ cases: cases({ open: 79 }) }), answer({ cases: cases({ signed_in_7d: 45 }) }), answer({ cases: cases({ never_signed_in: 50 }) }),
    answer({ cases: cases({ total: -1 }) }), answer({ cases: cases({ open: "80" }) }), answer({ registrations: { pending: 3 } }),
    answer({ terms_accepted_in: { web: 1, ios: 1 } }), null, [], "x"]) {
    assert.throws(() => parsePortalUsage(bad, ORG));
  }
});

function usageSource(handler, actor) {
  const rpcs = [];
  const client = { schema: (name) => ({ rpc: async (fn, args) => { rpcs.push([name, fn, args]); return handler(fn, args); } }) };
  const loaded = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => client } })("src/lib/v3/portal-usage-source.ts");
  return { read: () => loaded.readPortalUsage(actor), rpcs };
}

test("the read asks only the database function, never reaches it for a non-Admin or a role preview, and maps a refusal to «denied»", async () => {
  const allowed = usageSource(() => ({ data: answer(), error: null }), admin);
  const result = await allowed.read();
  assert.equal(result.status, "available");
  assert.equal(result.usage.registrations.pending, 3);
  assert.deepEqual(allowed.rpcs, [["platform", "portal_usage_report_v1", { p_organization_id: ORG }]]);
  for (const actor of [accountant, salesperson, preview]) {
    const refused = usageSource(() => assert.fail("no RPC"), actor);
    assert.deepEqual(await refused.read(), { status: "denied" });
    assert.equal(refused.rpcs.length, 0);
  }
  assert.deepEqual(await usageSource(() => ({ data: null, error: { code: "42501" } }), admin).read(), { status: "denied" });
  assert.deepEqual(await usageSource(() => ({ data: null, error: { code: "XX000" } }), admin).read(), { status: "unavailable" });
  assert.deepEqual(await usageSource(() => ({ data: { wrong: true }, error: null }), admin).read(), { status: "unavailable" });
});
