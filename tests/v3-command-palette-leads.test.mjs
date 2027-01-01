// Ctrl+K и тёзки (№60): вторая строка лида называет этап тем же словом, что доска. Чтения подменены.
//
//   node --conditions=react-server --experimental-strip-types --test tests/v3-command-palette-leads.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const data = { leads: [], handed: null, asked: [] };
globalThis.__paletteLeadsHarness = data;
const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS = {
  "../platform-admissions": stub("export async function listPlatformStudentCases(){return {rows:[],hasNext:false};}"),
  "../platform-sales": stub("export async function listPlatformSalesLeads(){return {rows:globalThis.__paletteLeadsHarness.leads,hasNext:false};}"),
  "./sales-handoff-source": stub("export async function readCompletedSalesHandoffs(_actor,ids){const h=globalThis.__paletteLeadsHarness;h.asked.push([...ids]);if(!h.handed)throw new Error('unavailable');return h.handed;}"),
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
const { STUDENT_SEARCH_READERS } = await import("../src/lib/v3/student-search-readers.ts");
const { paletteLeadRow } = await import("../src/lib/v3/command-palette.ts");

const lead = (n, stageKey) => ({ leadId: ID(n), clientDisplayName: "Эрлан", stageKey, currentOwnerMembershipId: ID(9), clientPhone: `+996700000${n}0${n}` });
const details = async () => (await STUDENT_SEARCH_READERS.leads({}, "эрлан", 6)).rows.map((row) => paletteLeadRow(row).details);

test("a handed-off lead is «Переданы» in the search, as on the board; unread handoffs name no stage", async () => {
  data.leads = [lead(1, "qualified"), lead(2, "qualified")];
  data.handed = new Set([ID(2)]);
  assert.deepEqual(await details(), [["Лид квалифицирован", "тел. …01 01"], ["Переданы", "тел. …02 02"]]);
  assert.deepEqual(data.asked.at(-1), [ID(1), ID(2)]);
  data.handed = null;
  assert.deepEqual(await details(), [["тел. …01 01"], ["тел. …02 02"]]);
  data.leads = [];
  data.asked.length = 0;
  assert.deepEqual(await details(), []);
  assert.deepEqual(data.asked, [], "без строк передачи не читаются");
});
