// «Динамика по дням» «Отчёта продаж»: тестовый лид не входит ни в одно число периода (№46). Чтения подменены.
//
//   node --conditions=react-server --experimental-strip-types --test tests/v3-period-test-leads.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const data = { leads: [], tests: null, asked: [] };
globalThis.__periodHarness = data;
const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS = {
  "@/lib/v3/pipeline-source": stub("export async function readAllCanonicalSalesLeads(){return {rows:globalThis.__periodHarness.leads,truncated:false};}"),
  "@/lib/platform-sales-stage-entries": stub("export class PlatformSalesStageEntryError extends Error{}; export async function listPlatformSalesStageEntries(){return {rows:[],hasNext:false,nextCursor:null};}"),
  "@/lib/v3/sales-handoff-source": stub("export async function readCompletedSalesHandoffs(){return new Set();}"),
  "@/lib/platform-lead-test": stub("export async function readTestLeadIds(_actor,ids){const h=globalThis.__periodHarness;h.asked.push([...ids]);return h.tests;}"),
};
registerHooks({ resolve(specifier, context, next) {
  if (STUBS[specifier]) return { shortCircuit: true, url: STUBS[specifier] };
  if (specifier.startsWith("@/")) return { shortCircuit: true, url: new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href };
  if (specifier.startsWith(".") && !/\.[a-z]+$/u.test(specifier)) {
    const url = new URL(`${specifier}.ts`, context.parentURL);
    if (existsSync(fileURLToPath(url))) return { shortCircuit: true, url: url.href };
  }
  return next(specifier, context);
} });
const { readPeriodDashboard } = await import("../src/lib/v3/funnel-source.ts");

const actor = { systemRole: "admin", presentationRole: null, assignments: [], permissionKeys: ["lead.read"] };
const period = { key: "month", from: "2026-12-01", to: "2026-12-31", today: "2026-12-31" };
const lead = (n) => ({ leadId: ID(n), createdAt: "2026-12-10T08:00:00.000Z", stageKey: "new" });

test("the period report counts the leads without the test ones; unread marks count everyone as before", async () => {
  data.leads = [lead(1), lead(2), lead(3)];
  data.tests = new Set([ID(2)]);
  const report = await readPeriodDashboard(actor, period);
  assert.equal(report.figures.counts.leads, 2);
  assert.deepEqual(data.asked.at(-1), [ID(1), ID(2), ID(3)]);
  assert.equal(report.trend.series[0].values.at(-1), 2, "линия «нарастающим итогом» — тоже без тестового");
  data.tests = null;
  assert.equal((await readPeriodDashboard(actor, period)).figures.counts.leads, 3);
});
