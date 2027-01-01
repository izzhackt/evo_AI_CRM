// «Новый вид» (решение владельца 27.10.2026), поток «ИИ-агенты»: хаб и страница агента из набора виджетов.
// Данные синтетические (tests/e2e/ai-agents-next-fixtures.cjs). Проверяется: настоящие страницы `/ai-agents` и
// `/ai-agents/[key]` (границы данных и прав подменены) рисуют новый вид каждой роли — переключателя вида нет (#1327);
// новый вид строится из набора и не теряет предупреждений;
// пояснения ушли за «?»; условия запуска те же, что у прежнего `AgentBody`. Живую вёрстку, фокус и доступность
// меряет tests/e2e/ai-agents-next-static-render.cjs.
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agents-next-ui.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { AI_AGENT_CATALOG } from "../src/lib/ai-agents/contract.ts";
import { AI_AGENT_STARTERS, aiAgentsListOnly, dayTimeRu, nextScheduledRunRu } from "../src/lib/v3/ai-agents-view.ts";
import { diffBlocks, diffLines } from "../src/lib/v3/line-diff.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFileSync(root(path), "utf8");
const require = createRequire(import.meta.url);
const { makeFixtures, ACTOR } = require("./e2e/ai-agents-next-fixtures.cjs");
const { assertFlightProps } = require("./e2e/flight-props.cjs");
const F = makeFixtures(AI_AGENT_CATALOG);

/* ------------------------------------------------------------------ сборка страниц */

const FIXTURES_PATH = root("tests/e2e/ai-agents-next-fixtures.cjs");
const LINK_SHIM = `const React = require("react");
function Link(props) { const { href, prefetch, scroll, replace, children, ...rest } = props; return React.createElement("a", { ...rest, href: String(href) }, children); }
module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;`;
const ACTION_STUB = `const f = async () => ({ status: "idle", code: null, message: null, requestId: null });
module.exports = { setAiAgentsPowerAction: f, setAiAgentEnabledAction: f, updateAiAgentAction: f, saveAiAgentInstructionsAction: f, syncAiAgentAction: f, startAiAgentRunAction: f, followUpAiAgentRunAction: f,
  pollAiAgentRunAction: async () => ({ ok: false, code: "unavailable" }), interruptAiAgentRunAction: f, loadAiAgentRunTranscriptAction: async () => ({ ok: false, code: "unavailable" }), decideAiAgentDraftAction: f, setAiAgentBrainAction: f, setAiAgentAutopilotAction: f };`;
/** Действия с файлами агента: «Мозг агента» зовёт их из браузера, а серверная часть (вход, база) в разметку не входит. */
const FILE_ACTIONS_STUB = [...read("src/lib/platform-ai-agent-actions.ts").matchAll(/^export async function (\w+)/gmu)]
  .map(([, name]) => `export const ${name} = async () => ({ status: "idle", requestId: null });`).join("\n");
/** Границы данных и прав страниц: чтения возвращают синтетические данные, сверка и базы нет.  */
const STUBS = {
  // Пробный мир: у «Куратора ОАЭ» и «Куратора Турция» правил нет (как в фикстурах). В настоящем каталоге с 31.12.2026 они есть
  // у всех семи, но вид агента без правил и «тупик» куратора остаются частью интерфейса и проверяются на этих двух.
  "@/content/ai-agents": `import { AI_AGENT_DEFAULTS as REAL, AI_AGENT_PREAMBLE, AI_AGENT_PROHIBITIONS } from "@/content/ai-agents/index.ts";
export { AI_AGENT_PREAMBLE, AI_AGENT_PROHIBITIONS };
const unset = (key) => ({ key, instructions: "", schedulePrompt: null, hasInstructions: false });
export const AI_AGENT_DEFAULTS = { ...REAL, "curator-ae": unset("curator-ae"), "curator-tr": unset("curator-tr") };`,
  "@/lib/platform-guards": `export async function requireV3PageActor() { return globalThis.__world.actor; }`,
  "@/lib/supabase/server": `export async function createSupabaseServerClient() { return {}; }`,
  "@/lib/server/ai-agents/config-hash": `export const computeAiAgentConfigHash = () => "a".repeat(64); export const resolveAiAgentsMcpUrl = () => "https://crm.example.invalid/api/mcp/v1";`,
  // «Не синхронизирован» (03.12.2026): что вернул бы сервер, и с какими агентами страница спросила.
  "@/lib/server/ai-agents/sync-badges": `export const readAiAgentSyncBadges = async (...args) => { (globalThis.__syncCalls ??= []).push(args); return globalThis.__world.unsynced ?? {}; };`,
  "@/lib/server/ai-agents/runtime": `export const aiAgentsRuntimeAvailability = () => ({ configured: globalThis.__world.configured !== false });
export const aiAgentsWhatsappDailyCapCents = () => 1000;
export const readAiAgentWhatsappCap = async () => ({ spentCents: 230, reservedCents: 0 });
export const reconcileAiAgentRuns = async () => undefined;`,
  "@/lib/v3/ai-agents-source": `import { AI_AGENT_CATALOG } from "@/lib/ai-agents/contract";
import { aiAgentPreviewKeys } from "@/lib/server/ai-agents/agent-access";
import { aiAgentsListOnly } from "@/lib/v3/ai-agents-view";
import fixtures from ${JSON.stringify(FIXTURES_PATH)};
const F = fixtures.makeFixtures(AI_AGENT_CATALOG);
// Как настоящие чтения: агентов сотрудника отбирает база (world.agents; администратору — все семь) и сводку считает по ним же, чужой
// агент — отказ; в просмотре роли база отвечает администратору, лишних убирает настоящий aiAgentPreviewKeys.
const allowed = (actor) => { const own = globalThis.__world.agents ?? AI_AGENT_CATALOG.map((entry) => entry.key); const preview = aiAgentPreviewKeys(actor); return preview ? own.filter((key) => preview.includes(key)) : own; };
export const readAiAgentsPower = async () => globalThis.__world.power ?? null;
export const readAiAgents = async (actor) => { const read = globalThis.__world.list ?? F.available(F.LIST); return read.status === "available" ? F.available(aiAgentsListOnly(read.data, allowed(actor))) : read; };
export const readAiAgent = async (actor, key) => (allowed(actor).includes(key) ? F.available(F.detail(key, globalThis.__world.detailOver)) : { status: "denied" });
export const readAiAgentDigests = async () => F.available({ digests: F.DIGESTS });
export const readAiAgentRuns = async () => F.available({ runs: F.RUNS, hasMore: false });
export const readAiAgentRun = async () => F.available(F.RUN_DETAIL);
export const readAiAgentDrafts = async () => F.available(F.DRAFTS);
// «Авторежим» куратора: без world.autopilot — как база без миграции.
export const readAiAgentAutopilot = async (_actor, key) => { (globalThis.__autopilotCalls ??= []).push(key); return globalThis.__world.autopilot ?? { status: "not_ready" }; };
// «Мозг агента»: чьи папки страница спросила (globalThis.__brainCalls).
export const readAiAgentBrain = async (_actor, key, folder) => { (globalThis.__brainCalls ??= []).push([key, folder]); return F.available(F.brain(folder)); };
// Дочитывание хаба записывает свои вызовы (globalThis.__nowCalls) и отдаёт то, что отдаёт сервер.
export const readAiAgentsHubNow = async (...args) => { (globalThis.__nowCalls ??= []).push(args); return globalThis.__world.now ?? F.HUB_NOW; };`,
  "next/navigation": `export function notFound() { throw new Error("NEXT_NOT_FOUND"); }
export function redirect(url) { throw new Error("NEXT_REDIRECT:" + url); }
export function useRouter() { return { push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} }; }`,
};

const ENTRY = `
import { renderToStaticMarkup } from "react-dom/server";
import HubPage from "@/app/(staff)/ai-agents/page";
import AgentPage from "@/app/(staff)/ai-agents/[key]/page";
import { AgentBody } from "@/components/staff/ai-agents/AgentBody";
import { NextAgentPage } from "@/components/staff/ai-agents-next/NextAgentPage";
import { NextAgentsView } from "@/components/staff/ai-agents-next/NextAgentsView";
import { NextAgentSwitches } from "@/components/staff/ai-agents-next/NextAgentSwitches";
import { NextOverview } from "@/components/staff/ai-agents-next/NextOverview";
import { NextSettings } from "@/components/staff/ai-agents-next/NextSettings";
import { RulesDiff } from "@/components/staff/ai-agents-next/NextRulesViews";
import { openSettings, settingsOnRead, settingsPatch, settingsProblems } from "@/components/staff/ai-agents-next/next-settings-model";
import { NextRunSheetBody } from "@/components/staff/ai-agents-next/NextRunSheet";
import { DraftCard } from "@/components/staff/ai-agents/DraftCard";
import { agentGate as realAgentGate } from "@/components/staff/ai-agents-next/agent-gate";
import { hubStart } from "@/components/staff/ai-agents-next/hub-start";
import { nextAgentDefaults, nextAgentsHasDefault } from "@/lib/server/ai-agents/next-defaults";
import { AI_AGENT_KEYS } from "@/lib/ai-agents/contract";
import { aiAgentsListOnly } from "@/lib/v3/ai-agents-view";
// Список так, как его отдаёт сервер (readAiAgents): сводка за 7 дней — суммы агентов списка.
const served = (read) => (read.status === "available" ? { ...read, data: aiAgentsListOnly(read.data, AI_AGENT_KEYS) } : read);
// Новый вид страницы подгружают лениво (\`NextAgentsViewLazy\`, \`NextAgentPageLazy\`): модуль приходит асинхронно, поэтому рисуем, пока
// разметка не устоится (две отдачи подряд совпали); у прежнего вида это те же две отдачи.
const settle = async (render) => {
  let previous = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    let markup = null;
    try { markup = render(); } catch (error) { if (!/suspended while responding to synchronous input/u.test(String(error?.message))) throw error; }
    if (markup !== null && markup === previous) return markup;
    previous = markup;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("разметка не устоялась");
};
export const html = {
  hubPage: async (world, search = {}) => { globalThis.__world = world; const element = await HubPage({ searchParams: Promise.resolve(search) }); return settle(() => renderToStaticMarkup(element)); },
  hubElement: async (world, search = {}) => { globalThis.__world = world; return HubPage({ searchParams: Promise.resolve(search) }); },
  agentPage: async (world, key, search = {}) => { globalThis.__world = world; const element = await AgentPage({ params: Promise.resolve({ key }), searchParams: Promise.resolve(search) }); return settle(() => renderToStaticMarkup(element)); },
  agentElement: async (world, key, search = {}) => { globalThis.__world = world; return AgentPage({ params: Promise.resolve({ key }), searchParams: Promise.resolve(search) }); },
  legacyBody: (props) => renderToStaticMarkup(<AgentBody {...props} />),
  // Каталог текстов читает сервер (страница): новому виду он приходит готовым, как в страницах ai-agents.
  nextPage: (props) => renderToStaticMarkup(<NextAgentPage {...props} defaults={nextAgentDefaults(props.detail.key, props.tab)} />),
  nextHub: (read, runtimeConfigured, preview, extra = {}) => renderToStaticMarkup(<NextAgentsView read={served(read)} view={extra.view} running={extra.running} runtimeConfigured={runtimeConfigured} preview={preview} previewRole={extra.previewRole} hasDefault={extra.hasDefault ?? nextAgentsHasDefault()} assistant={extra.assistant ?? true} />),
  // Модель старта хаба C на списке, как его отдаёт сервер.
  start: (list, extra = {}) => hubStart({ list: aiAgentsListOnly(list, AI_AGENT_KEYS), running: {}, runtimeConfigured: true, preview: false, hasDefault: nextAgentsHasDefault(), ...extra }),
  rulesDiff: (standard, own) => renderToStaticMarkup(<RulesDiff standard={standard} own={own} />),
  switches: (props) => renderToStaticMarkup(<NextAgentSwitches {...props} />),
  overview: (props) => renderToStaticMarkup(<NextOverview {...props} />),
  settings: (props) => renderToStaticMarkup(<NextSettings {...props} />),
  runSheet: (props) => renderToStaticMarkup(<NextRunSheetBody {...props} />),
  draftCard: (props) => renderToStaticMarkup(<DraftCard {...props} />),
  agentGate: (input) => realAgentGate({ defaultHasInstructions: nextAgentsHasDefault()[input.detail.key], ...input }),
  // Форма «Настроек» вне React: те же функции, которыми NextSettings открывает форму, принимает новое чтение и считает патч.
  settingsModel: { openSettings, settingsOnRead, patch: (state, detail) => settingsPatch(state.form, state.base, detail, settingsProblems(state.form)) },
};
`;

let bundle;
async function views() {
  if (bundle) return bundle;
  const dir = mkdtempSync(join(tmpdir(), "aia-next-"));
  try {
    writeFileSync(join(dir, "entry.tsx"), ENTRY);
    const outfile = join(dir, "out.cjs");
    const base = root("");
    await build({
      entryPoints: [join(dir, "entry.tsx")], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic",
      tsconfig: root("tsconfig.json"), absWorkingDir: base, nodePaths: [root("node_modules")], logLevel: "silent",
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [{
        name: "aia-next-test",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
          // Вне сборки Next `next/dynamic` — версия для pages router (рисует пустоту); сборка берёт версию для App Router, её берём и мы.
          b.onResolve({ filter: /^next\/dynamic$/ }, () => ({ path: root("node_modules/next/dist/shared/lib/app-dynamic.js") }));
          b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
          b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_SHIM, resolveDir: base, loader: "js" }));
          b.onResolve({ filter: /^@\/lib\/platform-ai-agents-actions$/ }, () => ({ path: "actions-stub", namespace: "actions" }));
          b.onLoad({ filter: /.*/, namespace: "actions" }, () => ({ contents: ACTION_STUB, loader: "js" }));
          b.onResolve({ filter: /^@\/lib\/platform-ai-agent-actions$/ }, () => ({ path: "file-actions-stub", namespace: "file-actions" }));
          b.onLoad({ filter: /.*/, namespace: "file-actions" }, () => ({ contents: FILE_ACTIONS_STUB, loader: "js" }));
          b.onResolve({ filter: /^(@\/content\/ai-agents|@\/lib\/platform-guards|@\/lib\/supabase\/server|@\/lib\/server\/ai-agents\/config-hash|@\/lib\/server\/ai-agents\/sync-badges|@\/lib\/server\/ai-agents\/runtime|@\/lib\/v3\/ai-agents-source|next\/headers|next\/navigation)$/ }, (args) => ({ path: args.path, namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], resolveDir: base, loader: "ts" }));
          b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
          // Маскоты агентов — статический импорт картинок, как в сборке Next: путь, ширина, высота.
          b.onLoad({ filter: /\.webp$/ }, (args) => ({ contents: `export default { src: ${JSON.stringify(`/_next/static/media/${args.path.split("/").pop()}`)}, width: 160, height: 160 };`, loader: "js" }));
        },
      }],
    });
    bundle = createRequire(root("package.json"))(outfile).html;
    return bundle;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Клиент вошедшего сотрудника для настоящего `ai-agents-source.ts`: записывает вызов RPC и отвечает тем, что положил тест для этого RPC (globalThis.__rpc.map). */
const FAKE_SUPABASE = `exports.createSupabaseServerClient = async () => ({
  schema: (schema) => ({ rpc: async (name, args) => { globalThis.__rpc.calls.push({ schema, name, args }); const answer = globalThis.__rpc.map[name]; return answer ? answer(args) : { data: null, error: { code: "XX000", message: "нет ответа" } }; } }),
});`;
let realSourceModule;
/** НАСТОЯЩИЕ `readAiAgents` и `readAiAgentsHubNow` из `src/lib/v3/ai-agents-source.ts`: подменены только `server-only` и клиент базы. */
async function realSource() {
  if (realSourceModule) return realSourceModule;
  const dir = mkdtempSync(join(tmpdir(), "aia-source-"));
  try {
    writeFileSync(join(dir, "entry.ts"), `export { readAiAgents, readAiAgentsHubNow } from ${JSON.stringify(root("src/lib/v3/ai-agents-source.ts"))};`);
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.ts")], outfile, bundle: true, platform: "node", format: "cjs", tsconfig: root("tsconfig.json"),
      absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
      plugins: [{
        name: "aia-source-real",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
          b.onResolve({ filter: /supabase\/server(\.ts)?$/ }, () => ({ path: "fake-supabase", namespace: "fake-supabase" }));
          b.onLoad({ filter: /.*/, namespace: "fake-supabase" }, () => ({ contents: FAKE_SUPABASE, loader: "js" }));
        },
      }],
    });
    realSourceModule = createRequire(root("package.json"))(outfile);
    return realSourceModule;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ADMIN = ACTOR;
const assignment = (n, kind, key = null) => ({
  id: `cccccccc-5555-4555-8555-${String(n).padStart(12, "0")}`, roleId: `cccccccc-6666-4666-8666-${String(n).padStart(12, "0")}`,
  label: `Роль синтетическая ${n}`, bundleId: `cccccccc-7777-4777-8777-${String(n).padStart(12, "0")}`, bundleVersion: 1, scope: { kind, key, resourceKind: null },
});
/** Руководитель отдела продаж: «Продажи (Closer)» — только его и администратора (владелец 28.12.2026), рядовым продажникам база его не отдаёт. */
const STAFF = { ...ACTOR, systemRole: "staff", presentationRole: null, displayName: "Сотрудник Синтетический", permissionKeys: ["ai.agent.use", "ai.agent.manage", "lead.read", "lead.sales.workflow.manage"], assignments: [assignment(1, "own")] };
/** Куратор Китая: полный просмотр дела, назначение с областью «направление CN». */
const CURATOR = { ...ACTOR, systemRole: "staff", presentationRole: null, displayName: "Куратор Синтетический", permissionKeys: ["ai.agent.use", "lead.read", "case.read.full", "profile.read.full"], assignments: [assignment(2, "direction", "CN")] };
/** Куратор своих дел: направление (Малайзия) стоит в карточке сотрудника; в снимке прав приложения его нет — знает база. */
const CURATOR_OWN = { ...CURATOR, assignments: [assignment(3, "own")] };
/** Сотрудник без роли продаж и сопровождения. */
const ACCOUNTANT = { ...ACTOR, systemRole: "staff", presentationRole: null, displayName: "Бухгалтер Синтетический", permissionKeys: ["ai.agent.use", "finance.read.full"], assignments: [assignment(4, "organization", ACTOR.organizationId)] };
const PREVIEW = { ...ACTOR, presentationRole: "sales" };
const PREVIEW_CURATOR = { ...ACTOR, presentationRole: "admissions" };
/** Не администратору база отдаёт `isAdmin: false`: «Написать правила» и «Поручить» Директору — только администратору. */
const STAFF_LIST = { list: F.available({ ...F.LIST, isAdmin: false, canManage: false }) };
/** Каких агентов отдаёт сотруднику база (`ai_agent_role_keys`; на живой базе — supabase/tests/platform_curator_own_scope.sql). */
const DB_AGENTS = new Map([[STAFF, ["sales"]], [CURATOR, ["curator-cn"]], [CURATOR_OWN, ["curator-my"]], [ACCOUNTANT, []]]);
const world = (actor, cookie, extra = {}) => ({ actor, cookie, agents: DB_AGENTS.get(actor), ...extra });
const strip = (markup) => markup.replace(/<!-- -->/gu, "");

/* ------------------------------------------------------------------ новый вид — единственный */

test("хаб: новый вид у каждой роли — администратор с cookie и без, продажник, куратор, просмотр роли (#1327)", async () => {
  const { hubPage, hubElement } = await views();
  const on = strip(await hubPage(world(ADMIN, "next")));
  // Свойства, которые страница отдаёт ленивому входу, проходят границу сервер → клиент: данные, не функции и не объекты классов.
  assertFlightProps((await hubElement(world(ADMIN, "next"))).props, "NextAgentsViewLazy");
  assert.match(on, /data-testid="v3-aia-hub"/u);
  assert.match(on, /data-testid="v3-aia-composer"/u, "поле «Что поручить?»");
  for (const [index, markup] of [
    strip(await hubPage(world(ADMIN, undefined))),
    strip(await hubPage(world(STAFF, "next", STAFF_LIST))),
    strip(await hubPage(world(STAFF, undefined, STAFF_LIST))),
    strip(await hubPage(world(CURATOR, "next", STAFF_LIST))),
  ].entries()) {
    // Числа недели — своей страницей (решение Айвара 29.11.2026): на старте у каждой роли только ссылка на неё.
    assert.equal(hrefOf(anchorOf(markup, "v3-aia-week-link")), "/ai-agents?view=week", `«Работа за 7 дней» у каждой роли (${index})`);
    assert.doesNotMatch(markup, /v3-aia-week-line|За 7 дней:/u, `чисел недели над стартом нет (${index})`);
    assert.match(markup, /data-testid="v3-aia-hub"/u);
    assert.equal((markup.match(/<h1/gu) ?? []).length, 1, `один h1 (${index})`);
  }
  // Просмотр роли «Продажи»: Closer не для рядовых продажников, помощник в чате остаётся.
  assert.match(strip(await hubPage(world(PREVIEW, "next"))), /Вам доступен помощник в чате ОП\./u);
});

test("страница агента: на каждой вкладке новый вид у каждой роли (#1327); менять может только администратор, остальные — только просмотр", async () => {
  const { agentPage, agentElement } = await views();
  for (const [search, marker] of [
    [{ tab: "overview" }, "v3-aia-overview"], [{ tab: "runs" }, "v3-aia-runs"], [{ tab: "drafts" }, "v3-aia-drafts"],
    [{ tab: "instructions" }, "v3-aia-instructions"], [{ tab: "settings" }, "v3-aia-settings"], [{}, "v3-aia-workspace"],
  ]) {
    const on = strip(await agentPage(world(ADMIN, "next"), "director", search));
    assertFlightProps((await agentElement(world(ADMIN, "next"), "director", search)).props, `NextAgentPageLazy ${JSON.stringify(search)}`);
    assert.match(on, new RegExp(`data-testid="${marker}`, "u"), `${JSON.stringify(search)}: вкладка на месте`);
    assert.match(on, /data-slot="(?:card|switch|button)"/u, `${JSON.stringify(search)}: виджеты набора`);
    // «Чат» — на весь экран без шапки страницы (холст «Чат C v2»): переключатели «Включён» и «Авто» — на «Странице агента».
    const chat = marker === "v3-aia-workspace";
    if (chat) assert.doesNotMatch(on, /role="switch"/u, "в чате переключателей нет");
    else assert.match(on, /data-testid="v3-aia-switch-enabled"/u, `${JSON.stringify(search)}: администратор — настоящий переключатель`);
    // Руководитель отдела продаж открывает своего агента — «Продажи (Closer)».
    for (const [label, world_] of [["руководитель продаж", world(STAFF, "next")], ["руководитель продаж без cookie", world(STAFF, undefined)]]) {
      const other = strip(await agentPage(world_, "sales", search));
      assert.match(other, new RegExp(`data-testid="${marker}`, "u"), `${JSON.stringify(search)}: ${label}: вкладка на месте`);
      assert.match(other, /data-slot="(?:card|switch|button)"/u, `${JSON.stringify(search)}: ${label}: новый вид`);
      // Переключатели «Включён» и «Авто» меняет только настоящий администратор: остальные видят их только для чтения.
      if (!chat) assert.match(other, /data-testid="v3-aia-switch-enabled-readonly"/u, `${JSON.stringify(search)}: ${label}: «Включён» — только просмотр`);
      assert.doesNotMatch(other, /data-testid="v3-aia-switch-enabled"/u, `${JSON.stringify(search)}: ${label}: переключателя нет`);
    }
  }
  // Запуск целиком: адрес `?run=` тот же, содержимое — карточки набора.
  const run = strip(await agentPage(world(ADMIN, "next"), "director", { tab: "runs", run: "11111111-1111-4111-8111-000000000001" }));
  assert.match(run, /data-testid="v3-aia-run-detail"/u);
  assert.match(run, /Вся история работы/u);
  // Неизвестная вкладка и ключ — 404 в обоих видах (до выбора вида).
  await assert.rejects(agentPage(world(ADMIN, "next"), "director", { tab: "nope" }), /NEXT_NOT_FOUND/u);
  await assert.rejects(agentPage(world(ADMIN, "next"), "nope", {}), /NEXT_NOT_FOUND/u);
});

test("страница агента не своей роли не рисуется: продажник, куратор, просмотр роли и сотрудник без роли уходят на хаб; своего агента открывают", async () => {
  const { agentPage } = await views();
  for (const [label, actor, key] of [
    ["продажник → Директор", STAFF, "director"], ["продажник → Куратор Китай", STAFF, "curator-cn"],
    ["куратор Китая → Продажи", CURATOR, "sales"], ["куратор Китая → Директор", CURATOR, "director"], ["куратор Китая → Куратор Малайзия", CURATOR, "curator-my"],
    ["просмотр «Продажи» → Куратор Китай", PREVIEW, "curator-cn"], ["просмотр «Продажи» → Продажи", PREVIEW, "sales"], ["просмотр «Сопровождение» → Продажи", PREVIEW_CURATOR, "sales"],
    ["просмотр «Сопровождение» → Директор", PREVIEW_CURATOR, "director"], ["сотрудник без роли → Продажи", ACCOUNTANT, "sales"],
    ["куратор своих дел Малайзии → Куратор Китай", CURATOR_OWN, "curator-cn"], ["куратор своих дел Малайзии → Куратор Европа", CURATOR_OWN, "curator-eu"],
  ]) {
    for (const search of [{}, { tab: "overview" }, { tab: "drafts" }, { tab: "runs", run: "11111111-1111-4111-8111-000000000001" }]) {
      await assert.rejects(agentPage(world(actor, "next", STAFF_LIST), key, search), /^Error: NEXT_REDIRECT:\/ai-agents$/u, `${label} ${JSON.stringify(search)}`);
    }
  }
  assert.match(strip(await agentPage(world(CURATOR, "next", STAFF_LIST), "curator-cn", { tab: "overview" })), /data-testid="v3-aia-overview/u, "куратор Китая открывает «Куратора Китай»");
  assert.match(strip(await agentPage(world(PREVIEW_CURATOR, "next"), "curator-my", { tab: "overview" })), /data-testid="v3-aia-overview/u, "просмотр «Сопровождение» — любой агент-куратор");
  assert.match(strip(await agentPage(world(STAFF, "next", STAFF_LIST), "sales", {})), /data-testid="v3-aia-workspace"/u, "продажник открывает чат «Продаж»");
});

test("?run= запуска другого агента на странице агента: «Такого запуска нет», чат его не продолжает, и в браузер запуск не уходит", async () => {
  const { agentPage, agentElement } = await views();
  // Подменённое чтение запуска отдаёт запуск «Директора» (F.RUN_DETAIL, черновик `dr-run-1`): для страницы «Продаж» он чужой.
  const run = "11111111-1111-4111-8111-000000000001";
  for (const [label, world_] of [["администратор", world(ADMIN, "next")], ["продажник", world(STAFF, "next", STAFF_LIST)]]) {
    const runs = strip(await agentPage(world_, "sales", { tab: "runs", run }));
    assert.match(runs, /data-testid="v3-aia-run-missing"/u, `${label}: «История работы» — «Такого запуска нет»`);
    assert.doesNotMatch(runs, /data-testid="v3-aia-run-detail"/u, label);
    assert.deepEqual((await agentElement(world_, "sales", { tab: "runs", run })).props.run, { status: "missing" }, `${label}: в свойствах страницы запуска нет`);
    const chat = (await agentElement(world_, "sales", { run })).props;
    assert.deepEqual([chat.run, chat.resume.runId], [{ status: "missing" }, null], `${label}: чат не продолжает чужой разговор`);
    assert.doesNotMatch(JSON.stringify(chat), /dr-run-1|"actions":\[\{/u, `${label}: черновики и действия чужого запуска в браузер не уходят`);
  }
  // Запуск своего агента открывается, как прежде.
  assert.match(strip(await agentPage(world(ADMIN, "next"), "director", { tab: "runs", run })), /data-testid="v3-aia-run-detail"/u);
  assert.equal((await agentElement(world(ADMIN, "next"), "director", { run })).props.resume.runId, run);
});

/* ------------------------------------------------------------------ хаб C «Старт как ChatGPT» (выбор владельца 29.11.2026) */

const textOf = (markup) => markup.replace(/<[^>]*>/gu, " ").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const rowOf = (markup, key) => markup.match(new RegExp(`<li[^>]*data-testid="v3-aia-row-${key}"[\\s\\S]*?</li>`, "u"))?.[0] ?? "";
const anchorOf = (markup, testid) => markup.match(new RegExp(`<a\\b[^>]*data-testid="${testid}"[^>]*>`, "u"))?.[0] ?? "";
const rowKeys = (markup) => [...markup.matchAll(/data-testid="v3-aia-row-([a-z0-9-]+)"/gu)].map((match) => match[1]);
const hrefOf = (tag) => tag.match(/href="([^"]+)"/u)?.[1] ?? null;
const lineOf = (markup, key) => textOf(markup.match(new RegExp(`data-testid="v3-aia-line-${key}">([^<]*)<`, "u"))?.[1] ?? "");
/** Плитки старта по порядку: ключ, тег (кнопка выбора или пункт списка без выбора) и `aria-pressed`. */
const picksOf = (markup) => [...markup.matchAll(/<(button|div)\b([^>]*)data-testid="v3-aia-pick-([a-z0-9-]+)"([^>]*)>/gu)]
  .map((match) => ({ key: match[3], tag: match[1], pressed: /aria-pressed="(true|false)"/u.exec(`${match[2]}${match[4]}`)?.[1] ?? null }));
const pickKeys = (markup) => picksOf(markup).map((pick) => pick.key);
const tileOf = (markup, key) => markup.match(new RegExp(`<(button|div)\\b[^>]*data-testid="v3-aia-pick-${key}"[^>]*>[\\s\\S]*?</\\1>`, "u"))?.[0] ?? "";
const pendingOf = (markup) => markup.match(/<a[^>]*data-testid="v3-aia-pending"[\s\S]*?<\/a>/u)?.[0] ?? null;
/** «Работа агентов за 7 дней»: итоги парами «подпись — число», ключи строк агентов по порядку и строка агента целиком. */
const totalsOf = (markup) => [...(markup.match(/<dl[^>]*data-testid="v3-aia-week-totals"[\s\S]*?<\/dl>/u)?.[0] ?? "").matchAll(/<dt[^>]*>([^<]*)<\/dt><dd[^>]*>([^<]*)<\/dd>/gu)]
  .map((match) => [match[1], match[2].replace(/ /gu, " ")]);
const weekKeys = (markup) => [...markup.matchAll(/data-testid="v3-aia-week-row-([a-z0-9-]+)"/gu)].map((match) => match[1]);
const weekRowOf = (markup, key) => markup.match(new RegExp(`<li[^>]*data-testid="v3-aia-week-row-${key}"[\\s\\S]*?</li>`, "u"))?.[0] ?? "";
const quietOf = (markup) => textOf(markup.match(/<li[^>]*data-testid="v3-aia-week-quiet"[\s\S]*?<\/li>/u)?.[0] ?? "");
/** Хаб в состоянии «агенты дочитаны»: повод идущего запуска, как отдаёт страница (инициалов адресатов нет с 07.12.2026). */
const NOW_VIEW = { running: F.HUB_NOW.running };

test("хаб C: старт «Что поручить агентам?» — тихая строка сверху, плитки агентов роли кнопками, поле выбранному агенту, «N ждут решения» и «Все агенты»; строк списка на старте нет", async () => {
  const { nextHub } = await views();
  const hub = strip(nextHub(F.available(F.LIST), true, false, NOW_VIEW));
  assert.equal((hub.match(/<h1/gu) ?? []).length, 1);
  assert.match(hub, /<h1 class="v3-aia-title t-page-title text-center text-fg">Что поручить агентам\?<\/h1>/u, "единственный h1 — вопрос по центру");
  // Холст P3 «Премиум» (выбор владельца 29.11.2026): фон — узор Эви, как у чата агента; сверху на компьютере — три тихие ссылки
  // «Все агенты →», «Работа за 7 дней →», «Помощник в чате ОП →»; на телефоне их строки нет, под примерами — одна «Все агенты →».
  assert.match(hub, /<main data-testid="v3-ai-agents" data-aia-view="start" class="v3-evi-bg /u, "фон старта — тот же узор, что у чата агента");
  assert.doesNotMatch(hub, /v3-aia-week-line|За 7 дней:|запусков ·|без ошибок/u, "строки чисел за 7 дней над стартом нет");
  assert.match(hub, /<div class="hidden min-w-0 flex-wrap items-center gap-x-6 @2xl:ms-auto @2xl:flex"><a\b[^>]*data-testid="v3-aia-all"[^>]*>Все агенты<svg[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg><\/a><a\b[^>]*data-testid="v3-aia-week-link"[^>]*>Работа за 7 дней<svg[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg><\/a><\/div>/u, "в верхней строке компьютера — две тихие ссылки со стрелкой");
  assert.equal(hrefOf(anchorOf(hub, "v3-aia-week-link")), "/ai-agents?view=week");
  // Помощник в чате ОП (решение владельца 26.12.2026) — плитка-ссылка в ряду агентов, только на компьютере; ссылки сверху нет.
  assert.equal(anchorOf(hub, "v3-aia-gemini"), "", "тихой ссылки на помощника на старте нет");
  const assistant = anchorOf(hub, "v3-aia-assistant");
  assert.equal(hrefOf(assistant), "/ai-agent", "плитка помощника ведёт на его страницу");
  assert.match(assistant, /\bhidden\b[^"]*@2xl:flex/u, "плитка помощника — только на компьютере");
  assert.ok(hub.indexOf('data-testid="v3-aia-assistant"') > hub.indexOf('data-testid="v3-aia-picks"'), "плитка помощника — в ряду агентов");
  for (const gone of ["v3-aia-week-link-phone", "v3-aia-gemini-phone"]) assert.equal(anchorOf(hub, gone), "", `${gone}: на телефоне старта ссылки нет («без перегруза»)`);
  assert.equal(hrefOf(anchorOf(hub, "v3-aia-all-phone")), "/ai-agents?view=all", "на телефоне — одна «Все агенты →» под примерами");
  assert.match(hub, /<div class="mt-2 self-stretch px-1 @2xl:hidden"><a\b[^>]*data-testid="v3-aia-all-phone"/u);
  assert.doesNotMatch(hub, /data-testid="v3-aia-preview"/u, "вне просмотра роли чипа нет");
  // Плитки — настоящие кнопки `aria-pressed` в группе «Кому поручить»; порядок постоянный (продажи, аналитика, кураторы); выбран первый готовый.
  assert.match(hub, /<div role="group" aria-label="Кому поручить"/u);
  assert.deepEqual(picksOf(hub), [
    { key: "sales", tag: "button", pressed: "true" }, { key: "b2b", tag: "button", pressed: "false" }, { key: "director", tag: "button", pressed: "false" },
    { key: "curator-cn", tag: "button", pressed: "false" }, { key: "curator-my", tag: "button", pressed: "false" },
    { key: "curator-eu", tag: "button", pressed: "false" },
  ]);
  for (const key of pickKeys(hub)) assert.match(tileOf(hub, key), /type="button"/u, `${key}: кнопка, а не отправка формы`);
  // Имя: для читалки полное, глазами до `@4xl` (телефон и окно 1024 px — пять плиток и «+» в один ряд) — короткое (входит в полное), шире — полное.
  assert.match(tileOf(hub, "curator-my"), /<span class="sr-only">Куратор Малайзия<\/span><span aria-hidden="true" class="@4xl:hidden">Малайзия<\/span><span aria-hidden="true" class="hidden @4xl:inline">Куратор Малайзия<\/span>/u);
  assert.match(tileOf(hub, "sales"), /<span aria-hidden="true" class="@4xl:hidden">Продажи<\/span>/u);
  assert.match(tileOf(hub, "director"), /<span aria-hidden="true" class="@4xl:hidden">Директор<\/span>/u);
  // Ячейка не уже 96 px от `@2xl` (короткие имена) и 136 px от `@4xl` (полные); плитка готового агента — белая, не серая.
  assert.match(tileOf(hub, "sales"), /@2xl:min-w-\[6rem\][^"]*@4xl:min-w-\[8\.5rem\]/u);
  for (const key of pickKeys(hub)) assert.doesNotMatch(tileOf(hub, key), /data-muted/u, `${key}: включён и синхронизирован — плитка живая`);
  // Слов под плитками нет (решение Айвара 29.11.2026): знак в правом нижнем углу — только когда он важен. Неудачный запуск —
  // «!» на красном круге (форма, а не только цвет), слова — в имени кнопки и подсказке; готовым — ни знака, ни слов.
  assert.doesNotMatch(hub, /v3-aia-word-/u, "слова состояния под плитками нет");
  const failedTile = tileOf(hub, "curator-cn");
  const sign = failedTile.match(/<span class="relative"><span aria-hidden="true" data-glyph="CN"[^>]*>[\s\S]*?<\/span><span aria-hidden="true" data-testid="v3-aia-sign-curator-cn" data-sign="problem" class="([^"]*)"><svg[^>]*>[\s\S]*?<\/svg><\/span><span aria-hidden="true" data-testid="v3-aia-check"/u);
  assert.ok(sign, "«!» — в углу самой плитки, рисунком");
  for (const token of ["absolute", "-bottom-[7px]", "-end-[7px]", "rounded-full", "bg-danger", "text-on-accent", "border-surface"]) assert.ok(sign[1].split(" ").includes(token), `знак «!»: ${token}`);
  assert.match(failedTile, /title="Куратор Китай — последний запуск не удался"/u, "подсказка под курсором");
  assert.match(failedTile, /<span class="sr-only">Куратор Китай — последний запуск не удался<\/span>/u, "имя кнопки для читалки — со словами");
  for (const key of ["sales", "director", "curator-my"]) {
    assert.doesNotMatch(tileOf(hub, key), /v3-aia-sign-/u, `${key}: готовому — без знака`);
    assert.doesNotMatch(tileOf(hub, key), / — /u, `${key}: и без слов состояния`);
  }
  // Выбранная плитка — тёмное кольцо (контур) и графитовая галочка в правом верхнем углу; галочка — рисунок, видна только у нажатой.
  const check = tileOf(hub, "sales").match(/<span aria-hidden="true" data-testid="v3-aia-check" class="([^"]*)">/u);
  assert.ok(check, "галочка выбора — в углу плитки");
  for (const token of ["absolute", "-top-2.5", "-end-2.5", "hidden", "group-aria-pressed/tile:flex", "bg-fg", "text-surface"]) assert.ok(check[1].split(" ").includes(token), `галочка: ${token}`);
  assert.match(tileOf(hub, "sales"), /data-glyph="chat" class="[^"]*\bv3-aia-tile size-14 rounded-\[18px\][^"]*group-aria-pressed\/tile:outline-fg/u, "плитка 56 px, скругление 18 px, кольцо выбранной — контуром");
  // «+» агентов без правил — администратору, за чертой; ведёт в «Правила агента» первого из них; на телефоне его нет.
  const rules = hub.match(/<a\b[^>]*data-testid="v3-aia-rules-pick"[\s\S]*?<\/a>/u)[0];
  assert.equal(hrefOf(rules), "/ai-agents/curator-ae?tab=instructions");
  assert.match(textOf(rules), /^ОАЭ, Турция ?: правил пока нет, выключены\. Написать правила$/u);
  assert.match(rules, /class="[^"]*\bhidden\b[^"]*@2xl:flex/u);
  // Поле — выбранному агенту: упоминание «@ Агент ×» в поле (короткое имя на телефоне), подпись с его именем, «Авто вкл» строкой
  // внизу, «Поручить» заперта, пока поле пустое, примеры этого агента строками со значком ↳.
  const mention = hub.match(/<span[^>]*data-testid="v3-aia-mention"[\s\S]*?<\/button><\/span>/u)?.[0] ?? "";
  assert.match(mention, /<span aria-hidden="true" class="me-1 text-fg-2">@<\/span><span aria-hidden="true" class="min-w-0 truncate @2xl:hidden">Продажи<\/span><span aria-hidden="true" class="hidden min-w-0 truncate @2xl:inline">Продажи \(Closer\)<\/span>/u, "упоминание — рисунок, агент назван в подписи поля");
  const clear = mention.match(/<button[^>]*data-testid="v3-aia-mention-clear"[^>]*>/u)?.[0] ?? "";
  assert.match(clear, /type="button"/u);
  assert.match(clear, /aria-label="Убрать агента: Продажи \(Closer\)"/u, "«×» называет, кого убирает");
  assert.match(clear, /class="[^"]*\bsize-11\b/u, "«×» — цель 44 px");
  assert.match(hub, /<label class="sr-only" for="[^"]+">Поручение агенту «Продажи \(Closer\)»<\/label><textarea[^>]*placeholder="Текст поручения"/u);
  // «Авто вкл»: на телефоне ярлык со смыслом словами («Авто · без одобрения»), на компьютере — «Авто вкл · пишет клиентам без одобрения»;
  // читалке одна фраза, и поле поручения ссылается на неё `aria-describedby`. Беды у «Продаж» нет — строки беды нет.
  const autoSpan = hub.match(/<span id="[^"]+"[^>]*data-testid="v3-aia-note-auto"[\s\S]*?Авто включён[^<]*<\/span><\/span>/u)[0];
  assert.equal(textOf(autoSpan), "Авто · без одобрения Авто вкл · пишет клиентам без одобрения Авто включён: агент пишет клиентам без одобрения.");
  assert.match(autoSpan, /<span aria-hidden="true" class="[^"]*\bbg-warn-weak\b[^"]*\btext-warn\b[^"]*"><span class="@2xl:hidden">Авто · без одобрения<\/span><span class="hidden @2xl:inline">Авто вкл<\/span><\/span>/u, "телефон: тёплый ярлык со смыслом словами, компьютер — «Авто вкл»");
  assert.match(autoSpan, /<span aria-hidden="true" class="hidden min-w-0 truncate[^"]*@2xl:inline">пишет клиентам без одобрения<\/span>/u, "компьютер: смысл рядом словами");
  assert.match(autoSpan, /<span class="sr-only">Авто включён: агент пишет клиентам без одобрения\.<\/span>/u, "читалке — одна фраза");
  assert.match(autoSpan, /title="Агент пишет клиентам без одобрения"/u, "и подсказка под курсором");
  const autoId = autoSpan.match(/^<span id="([^"]+)"/u)[1];
  assert.match(hub, new RegExp(`<textarea[^>]*aria-describedby="${autoId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}"`, "u"), "поле ссылается на «Авто вкл» aria-describedby");
  assert.doesNotMatch(hub, /data-testid="v3-aia-note"/u, "у «Продаж» беды нет — строки беды нет");
  const send = hub.match(/<button[^>]*data-testid="v3-aia-hub-send"[^>]*>/u)[0];
  assert.match(send, /aria-label="Поручить"/u);
  assert.match(send, /disabled=""/u, "пустое поле — отправлять нечего");
  const chips = [...(hub.match(/<ul[^>]*data-testid="v3-aia-chips"[\s\S]*?<\/ul>/u)?.[0] ?? "").matchAll(/<button[^>]*>[\s\S]*?<\/button>/gu)].map((match) => textOf(match[0]));
  assert.deepEqual(chips, [...AI_AGENT_STARTERS.sales], "примеры «Продаж»");
  assert.match(hub, /data-testid="v3-aia-chips"[^>]*><li class="flex min-w-0"><button[^>]*><svg[^>]*lucide-corner-down-right[^>]*aria-hidden="true"|data-testid="v3-aia-chips"[^>]*><li class="flex min-w-0"><button[^>]*><svg[^>]*aria-hidden="true"[^>]*lucide-corner-down-right/u, "пример — строка со значком ↳");
  // «[13] ждут решения →» над заголовком (вариант V2): 13 черновиков (7 + 3 + 3), ведёт к «Продажам», у них больше всех; без инициалов.
  const pending = pendingOf(hub);
  assert.equal(hrefOf(pending), "/ai-agents/sales?tab=drafts");
  // Число — у всех агентов роли, ссылка открывает очередь одного: он назван серым рядом и числом (7 из 13), имя для читалки — полное.
  assert.equal(textOf(pending), "13 ждут решения · Продажи 7 : очередь «Продажи (Closer)», 7 из 13");
  assert.match(pending, /<span aria-hidden="true" class="[^"]*text-fg-2" data-testid="v3-aia-pending-agent"><span>·<\/span><span class="min-w-0 truncate">Продажи 7<\/span><\/span>/u, "агент и его число — рисунок рядом с общим числом");
  assert.match(pending, /<span class="sr-only">: очередь «Продажи \(Closer\)», 7 из 13<\/span>/u, "читалке — полное имя и счёт");
  assert.doesNotMatch(pending, /АТ|ЭС|НБ|Разобрать/u, "чип без инициалов и без «Разобрать»");
  assert.match(pending, /<span class="inline-flex h-6 min-w-\[1\.625rem\] shrink-0 items-center justify-center rounded-full bg-fg [^"]*text-surface tabular-nums">13<\/span>/u, "число — белыми цифрами в графитовом круге, не красным");
  assert.match(pending, /\bmin-h-11\b/u);
  assert.ok(hub.indexOf('data-testid="v3-aia-pending"') < hub.indexOf("<h1"), "чип — над заголовком");
  assert.equal(hrefOf(anchorOf(hub, "v3-aia-all")), "/ai-agents?view=all", "«Все агенты и их работа» — подробный список");
  // Подробный список — только на «Всех агентах»: на старте нет ни строк, ни островка, ни маскотов, ни плашки, ни плиток-сводок.
  assert.deepEqual(rowKeys(hub), []);
  for (const gone of ["v3-aia-island", "v3-aia-agents", "v3-aia-rules-row", "v3-aia-ask-", "v3-aia-hub-agent", "<img", "v3-aia-now", "data-slot=\"stat-tile\"", "Вы смотрите раздел"]) {
    assert.doesNotMatch(hub, new RegExp(gone.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"), `«${gone}» на старте нет`);
  }
  for (const raw of ["website_lead", "completed", "curator-cn<", ">sales<"]) assert.doesNotMatch(hub, new RegExp(raw, "u"), `ключ базы «${raw}» на экран не попадает`);
});

test("хаб C, «Все агенты и их работа» (`view=all`): своя шапка с возвратом, строки вида v2, «правил пока нет» строкой, «N ждут решения»; поля и плиток нет", async () => {
  const { nextHub } = await views();
  const all = strip(nextHub(F.available(F.LIST), true, false, { ...NOW_VIEW, view: "all" }));
  assert.equal((all.match(/<h1/gu) ?? []).length, 1);
  assert.match(all, /<h1 class="t-page-title text-fg">Все агенты<\/h1>/u);
  assert.equal(hrefOf(anchorOf(all, "v3-aia-back")), "/ai-agents", "возврат — на старт");
  assert.doesNotMatch(all, /v3-aia-week-line|За 7 дней:/u, "числа недели — на своей странице");
  assert.match(all, /<h1 class="t-page-title text-fg">Все агенты<\/h1><\/div><div class="flex flex-wrap items-center gap-x-5"><a\b[^>]*data-testid="v3-aia-week-link"[^>]*>Работа за 7 дней<svg[\s\S]*?<\/a><a\b[^>]*data-testid="v3-aia-gemini"[^>]*>Помощник в чате ОП<svg/u, "в шапке рядом с заголовком — тихие ссылки «Работа за 7 дней →» и «Помощник в чате ОП →» (на телефоне старта их нет)");
  assert.equal(hrefOf(anchorOf(all, "v3-aia-week-link")), "/ai-agents?view=week");
  assert.equal(hrefOf(anchorOf(all, "v3-aia-gemini")), "/ai-agent");
  assert.doesNotMatch(all, /class="v3-evi-bg/u, "«Все агенты» — на обычном столе");
  assert.doesNotMatch(all, /data-testid="v3-aia-composer"|data-testid="v3-aia-pick-/u, "поле и плитки — на старте");
  // Строки: больше всего ждут решения — выше, дальше каталог; у каждой — имя ссылкой на «Обзор», «Поручить» — в новый разговор.
  assert.match(all, /<ul aria-label="Агенты"[^>]*data-testid="v3-aia-agents"/u);
  assert.deepEqual(rowKeys(all), ["sales", "director", "curator-my", "b2b", "curator-cn", "curator-eu"]);
  for (const key of rowKeys(all)) {
    assert.equal(hrefOf(rowOf(all, key).match(/<a\b[^>]*data-queue-open=""[^>]*>/u)?.[0] ?? ""), `/ai-agents/${key}?tab=overview`, `${key}: вся строка ведёт на «Обзор»`);
  }
  for (const key of ["sales", "director", "curator-my"]) assert.equal(hrefOf(anchorOf(all, `v3-aia-ask-${key}`)), `/ai-agents/${key}?new=1`, `${key}: «Поручить» — новый разговор`);
  assert.equal(anchorOf(all, "v3-aia-ask-curator-cn"), "", "у запуска с ошибкой — «Посмотреть», а не «Поручить»");
  assert.equal(hrefOf(anchorOf(all, "v3-aia-error-curator-cn")), "/ai-agents/curator-cn?tab=runs");
  assert.match(textOf(rowOf(all, "curator-cn")), /Посмотреть ошибку: Куратор Китай/u, "имя действия называет агента");
  assert.match(rowOf(all, "sales"), /Поручить<span class="sr-only">: Продажи \(Closer\)<\/span>/u, "имя «Поручить» называет агента");
  // Ссылка в фокусе прокручивается выше панели вкладок телефона.
  assert.match(all, /<ul[^>]*class="[^"]*\[&amp;_a\]:scroll-mb-\[calc\(var\(--shell-tabbar,0px\)\+var\(--shell-safe-bottom,0px\)\+1rem\)\][^"]*"[^>]*data-testid="v3-aia-agents"/u);
  // Агенты без правил — одной строкой; «Написать правила» — в правила первого из них.
  const rules = all.match(/<li[^>]*data-testid="v3-aia-rules-row"[\s\S]*?<\/li>/u)[0];
  assert.match(textOf(rules), /^ОАЭ, Турция Правил пока нет — выключены Написать правила/u);
  assert.equal(hrefOf(anchorOf(all, "v3-aia-write-rules")), "/ai-agents/curator-ae?tab=instructions");
  for (const key of ["curator-ae", "curator-tr"]) assert.doesNotMatch(all, new RegExp(`v3-aia-row-${key}`, "u"), `${key}: не отдельной строкой`);
  assert.equal(textOf(pendingOf(all)), "13 ждут решения · Разобрать : Продажи (Closer)", "«Разобрать» называет для читалки, чью очередь открывает (7 из 13 — на самой вкладке); инициалов адресатов нет (07.12.2026)");
  assert.doesNotMatch(all, /v3-aia-island|<img|Считает продажи, воронку/u, "без островка, маскотов и строки роли агента");
});

test("«Все агенты»: у каждого агента свой выключатель «Включён» — только администратору и вне «Смотреть как» (владелец 28.12.2026)", async () => {
  const { nextHub } = await views();
  const switchOf = (markup, key) => markup.match(new RegExp(`<button\\b[^>]*data-testid="v3-aia-list-switch-${key}"[^>]*>`, "u"))?.[0] ?? "";
  const oneOff = { ...F.LIST, agents: F.LIST.agents.map((agent) => (agent.key === "director" ? { ...agent, enabled: false } : agent)) };
  const admin = strip(nextHub(F.available(oneOff), true, false, { view: "all" }));
  for (const key of rowKeys(admin)) {
    assert.match(switchOf(admin, key), /role="switch"/u, `${key}: выключатель в строке`);
    assert.match(switchOf(admin, key), new RegExp(`aria-checked="${key !== "director"}"`, "u"), `${key}: показывает свой «Включён»`);
  }
  assert.match(switchOf(admin, "sales"), /aria-label="Включён: Продажи \(Closer\)"/u, "выключатель называет агента");
  // Агенты без правил выключателя не получают: включить их без правил нельзя.
  assert.equal(switchOf(admin, "curator-ae"), "");
  const staff = strip(nextHub(F.available({ ...F.LIST, isAdmin: false, canManage: false }), true, false, { view: "all" }));
  const preview = strip(nextHub(F.available(F.LIST), true, true, { view: "all" }));
  for (const [who, markup] of [["сотрудник", staff], ["«Смотреть как»", preview]]) {
    assert.doesNotMatch(markup, /v3-aia-list-switch-/u, `${who}: переключать нечем`);
    assert.ok(rowKeys(markup).length > 0, `${who}: строки на месте`);
  }
});

test("хаб C, «Все агенты»: строка агента говорит правду — что делает или когда работал, состояние словом, «Авто» — только у включённого, кто пишет сам", async () => {
  const { nextHub } = await views();
  const hub = (list, extra = {}, configured = true) => strip(nextHub(F.available(list), configured, false, { view: "all", ...extra }));
  const idle = hub(F.LIST, NOW_VIEW);
  assert.equal(lineOf(idle, "sales"), "Последний запуск сегодня, 13:10");
  assert.equal(lineOf(idle, "director"), "Следующий запуск: пн, 2 ноя, 09:00", "расписание «по понедельникам в 09:00» — когда следующий");
  assert.equal(lineOf(idle, "curator-cn"), "Запуск 3 ч назад не удался");
  assert.match(textOf(rowOf(idle, "curator-cn")), /Ошибка/u);
  assert.match(rowOf(idle, "curator-cn"), /class="inline-flex shrink-0 items-center gap-2 t-label text-danger"/u, "ошибка — красным словом");
  assert.match(textOf(rowOf(idle, "director")), /Готово/u);
  // Идёт запуск: повод и начало из дочитанного; без него — то, что знает список.
  const running = hub(F.LIST_RUNNING, NOW_VIEW);
  assert.equal(lineOf(running, "sales"), "Новая заявка с сайта · начал в 16:18");
  assert.equal(lineOf(running, "director"), "По расписанию · начал в 16:00");
  assert.match(textOf(rowOf(running, "sales")), /Работает · с 16:18/u, "телефон: состояние и время одной строкой");
  assert.match(rowOf(running, "sales"), /<span aria-hidden="true" class="v3-aia-bars/u, "полоски «Работает» — рисунок");
  assert.equal(lineOf(hub(F.LIST_RUNNING), "sales"), "Выполняет поручение");
  // Выключен, не готов, ни разу не запускался, нужно внимание.
  const off = hub(F.LIST_OFF);
  assert.match(textOf(rowOf(off, "sales")), /Выключен/u);
  assert.doesNotMatch(textOf(rowOf(off, "sales")), /Выключен ·/u, "телефон: «Выключен · сегодня, 13:10» читалось бы как «выключили сегодня»");
  const unsynced = hub(F.LIST_UNSYNCED);
  assert.equal(lineOf(unsynced, "sales"), "Нужна синхронизация");
  assert.match(textOf(rowOf(unsynced, "sales")), /Не готов/u);
  const broken = hub(F.listVariant({ sales: { sync: F.sync({ status: "error", error: "сбой", claudeAgentId: null, agentVersion: null, environmentId: null, vaultId: null }) } }));
  assert.equal(lineOf(broken, "sales"), "Ошибка синхронизации");
  const never = hub(F.listVariant({ "curator-my": { stats: { lastRunAt: null, lastRunStatus: null } } }));
  assert.equal(lineOf(never, "curator-my"), "Ещё не запускался");
  assert.doesNotMatch(rowOf(never, "curator-my"), /text-danger|text-warn/u);
  const attention = hub(F.listVariant({ "curator-my": { stats: { lastRunStatus: "needs_attention" } } }));
  assert.equal(lineOf(attention, "curator-my"), "Запуск 3 ч назад требует внимания");
  assert.match(textOf(rowOf(attention, "curator-my")), /Нужно внимание/u);
  // «Авто» — только у включённого агента с «Авто»: выключенный ничего никому не пишет.
  assert.match(rowOf(idle, "sales"), /data-testid="v3-aia-auto-sales"><span class="v3-chip t-caption" data-tone="warn" title="Агент сам пишет клиентам без одобрения">Авто<\/span><span class="sr-only">: пишет клиентам без одобрения<\/span>/u);
  assert.equal((idle.match(/data-testid="v3-aia-auto-/gu) ?? []).length, 1);
  assert.equal((off.match(/data-testid="v3-aia-auto-/gu) ?? []).length, 0);
  assert.match(hub(F.listVariant({ director: { autoSend: true } })), /data-testid="v3-aia-auto-director"/u);
  // Ссылки строки — цели не меньше 44 px (пилюля 34 px внутри); на старте — тихие ссылки и «Посмотреть» в поле.
  for (const testid of ["v3-aia-ask-sales", "v3-aia-error-curator-cn", "v3-aia-write-rules"]) assert.match(anchorOf(idle, testid), /\bmin-h-1[12]\b/u, `${testid}: цель не ниже 44 px`);
  const start = strip(nextHub(F.available(F.LIST), true, false, NOW_VIEW));
  for (const testid of ["v3-aia-week-link", "v3-aia-all", "v3-aia-all-phone", "v3-aia-pending"]) assert.match(anchorOf(start, testid), /\bmin-h-11\b/u, `${testid}: цель не ниже 44 px`);
  assert.match(anchorOf(idle, "v3-aia-week-link"), /\bmin-h-11\b/u, "«Работа за 7 дней» в шапке «Всех агентов»: цель не ниже 44 px");
  // Последний запуск выбранного агента не удался: в поле — «Посмотреть» (тоже 44 px) в «Историю работы», читалке — чья ошибка.
  const failed = strip(nextHub(F.available(F.listVariant({ sales: { stats: { lastRunStatus: "failed" } } })), true, false));
  const look = failed.match(/<a\b[^>]*data-testid="v3-aia-note-link"[\s\S]*?<\/a>/u)[0];
  assert.match(look, /\bmin-h-11\b/u);
  assert.equal(hrefOf(look), "/ai-agents/sales?tab=runs");
  const trouble = failed.match(/<p[^>]*data-testid="v3-aia-note"[\s\S]*?<\/p>/u)[0];
  assert.equal(textOf(trouble), "· Запуск 3 ч назад не удался · Посмотреть ошибку: Продажи (Closer)", "беда — своя строка рядом с «Авто вкл», которое остаётся (ярлык со смыслом и для читалки)");
  // Телефон: беда — отдельная строка на всю ширину НАД «Авто» и кнопкой, без точек (они только на компьютере), слова переносятся.
  assert.match(trouble.match(/^<p[^>]*>/u)[0], /class="order-first flex basis-full flex-wrap [^"]*@2xl:order-none[^"]*@2xl:flex-1[^"]*@2xl:whitespace-nowrap"/u);
  assert.equal((trouble.match(/<span aria-hidden="true" class="hidden @2xl:inline">·<\/span>/gu) ?? []).length, 2, "обе точки — только на компьютере");
  assert.match(textOf(failed.match(/<span id="[^"]+"[^>]*data-testid="v3-aia-note-auto"[\s\S]*?<\/span><\/span>(?=<p)/u)[0]), /^Авто · без одобрения/u, "«Авто» — до беды в разметке, но выше её на телефоне порядок отдаёт беде");
  const described = failed.match(/<textarea[^>]*aria-describedby="([^"]+)"/u)[1].split(" ");
  assert.equal(described.length, 2, "поле ссылается и на «Авто», и на строку беды");
  for (const id of described) assert.match(failed, new RegExp(`id="${id.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}"`, "u"));
});

test("хаб: «Не синхронизирован» (03.12.2026) — чип у имени в «Всех агентах» с причиной словами, «!» и слова у плитки старта; сервер спрашивает только агентов роли, «Работа за 7 дней» — не спрашивает", async () => {
  const { hubPage } = await views();
  const unsynced = { sales: { reason: "Claude отклонил ключ API" }, director: { reason: null } };
  globalThis.__syncCalls = [];
  const all = strip(await hubPage(world(ADMIN, "next", { unsynced }), { view: "all" }));
  assert.match(rowOf(all, "sales"), /data-testid="v3-aia-unsynced-sales"><span class="v3-chip t-caption" data-tone="danger" title="Claude отклонил ключ API">Не синхронизирован<\/span><span class="sr-only">: Claude отклонил ключ API<\/span>/u, "упавшая синхронизация — красный чип, причина в подсказке и для читалки");
  assert.equal(lineOf(all, "sales"), "Claude отклонил ключ API", "причина видна строкой, а не только под курсором");
  assert.match(rowOf(all, "director"), /data-tone="warn" title="Изменения ещё не отправлены в Claude">Не синхронизирован<\/span>/u, "не отправлено, ошибки нет — жёлтый чип");
  assert.notEqual(lineOf(all, "director"), "Изменения ещё не отправлены в Claude");
  for (const key of ["curator-cn", "curator-my"]) assert.doesNotMatch(rowOf(all, key), /v3-aia-unsynced/u, `${key}: синхронизирован — чипа нет`);
  assert.deepEqual([...globalThis.__syncCalls[0][1]].sort(), AI_AGENT_CATALOG.map((agent) => agent.key).sort(), "администратору — все агенты списка");
  const start = strip(await hubPage(world(ADMIN, "next", { unsynced })));
  assert.match(start, /title="Продажи \(Closer\) — не синхронизирован с Claude: Claude отклонил ключ API"/u, "плитка: состояние в имени и подсказке");
  assert.match(start, /data-testid="v3-aia-sign-sales"/u, "плитка: знак «!»");
  assert.match(start, /title="Директор \/ Аналитик — не синхронизирован с Claude"/u);
  globalThis.__syncCalls = [];
  await hubPage(world(ADMIN, "next", { unsynced }), { view: "week" });
  assert.equal(globalThis.__syncCalls.length, 0, "«Работе за 7 дней» значок не нужен");
  globalThis.__syncCalls = [];
  await hubPage(world(STAFF, "next", STAFF_LIST), { view: "all" });
  assert.deepEqual(globalThis.__syncCalls.map((call) => call[1]), [["sales"]], "продажнику — только «Продажи»");
});

test("хаб C, честные состояния: без ключа Claude — одна строка вместо поля, агенты списком; поручить некому — так и сказано; просмотр роли — чип и поле без отправки; «Раздел готовится», отказ, «агентов нет»", async () => {
  const { nextHub } = await views();
  const noKey = strip(nextHub(F.available(F.LIST), false, false));
  assert.equal((noKey.match(/data-testid="v3-aia-key-missing"/gu) ?? []).length, 1, "о ключе — одна строка");
  assert.match(textOf(noKey.match(/<p[^>]*data-testid="v3-aia-key-missing"[\s\S]*?<\/p>/u)[0]), /Ключ Claude не задан: агенты не запустятся\. Его добавляет администратор\./u);
  assert.doesNotMatch(noKey, /data-testid="v3-aia-composer"|aria-pressed=/u, "без ключа поручить некому: ни поля, ни выбора");
  assert.match(noKey, /<div role="list" aria-label="Агенты"/u, "агенты остаются на виду — списком");
  assert.deepEqual(picksOf(noKey).map((pick) => `${pick.tag}:${pick.key}`), ["div:sales", "div:b2b", "div:director", "div:curator-cn", "div:curator-my", "div:curator-eu"]);
  assert.match(tileOf(noKey, "curator-cn"), /title="Куратор Китай — последний запуск не удался"[\s\S]*data-sign="problem"[\s\S]*<span class="sr-only">Куратор Китай — последний запуск не удался<\/span>/u, "со своим знаком и словами");
  assert.doesNotMatch(strip(nextHub(F.available(F.LIST), true, false)), /v3-aia-key-missing|v3-aia-nobody/u);
  const noKeyAll = strip(nextHub(F.available(F.LIST), false, false, { view: "all" }));
  assert.equal((noKeyAll.match(/data-testid="v3-aia-key-missing"/gu) ?? []).length, 1, "и на «Всех агентах» — одна строка");
  assert.doesNotMatch(noKeyAll, /data-testid="v3-aia-ask-/u);
  assert.deepEqual(rowKeys(noKeyAll), ["sales", "director", "curator-my", "b2b", "curator-cn", "curator-eu"], "агенты остаются на виду");
  // Ни один агент роли сейчас не берёт поручение — слова вместо поля, плитки говорят почему.
  const off = strip(nextHub(F.available(F.LIST_OFF), true, false));
  assert.match(off, /data-testid="v3-aia-nobody">Сейчас поручить некому: агенты выключены или не готовы\.</u);
  assert.doesNotMatch(off, /data-testid="v3-aia-composer"|aria-pressed=/u, "выключенным не поручают");
  for (const key of pickKeys(off)) {
    // Выключен — не беда и не работа: знака нет, «выключен» — в имени и подсказке плитки, почему поручить некому — строкой ниже.
    assert.match(tileOf(off, key), /title="[^"]+ — выключен"[\s\S]*<span class="sr-only">[^<]+ — выключен<\/span>/u, `${key}: «выключен» в имени и подсказке`);
    assert.doesNotMatch(tileOf(off, key), /v3-aia-sign-/u, `${key}: без знака`);
  }
  assert.match(tileOf(strip(nextHub(F.available(F.LIST_UNSYNCED), true, false)), "sales"), /<span class="sr-only">Продажи \(Closer\) — нужна синхронизация<\/span>/u);
  // Один выключен, остальные готовы: его плитка выбирается (поле скажет почему), сначала выбран первый готовый.
  const mixed = strip(nextHub(F.available(F.listVariant({ sales: { enabled: false } })), true, false));
  assert.deepEqual(picksOf(mixed).slice(0, 2), [{ key: "sales", tag: "button", pressed: "false" }, { key: "b2b", tag: "button", pressed: "true" }]);
  assert.match(tileOf(mixed, "sales"), /title="Продажи \(Closer\) — выключен"/u);
  // Просмотр роли: маленький чип вместо плашки, то же поле, но отправить нельзя; без «+».
  const preview = strip(nextHub(F.available(F.LIST), true, true, { previewRole: "Продажи" }));
  assert.equal(textOf(preview.match(/<p[^>]*data-testid="v3-aia-preview"[\s\S]*?<\/p>/u)[0]), "Глазами роли «Продажи» · действия отключены");
  assert.doesNotMatch(preview, /Вы смотрите раздел глазами роли/u, "большой плашки нет");
  assert.match(preview, /data-testid="v3-aia-composer"/u, "просмотр видит то же поле, что роль");
  assert.match(preview.match(/<button[^>]*data-testid="v3-aia-hub-send"[^>]*>/u)[0], /disabled=""/u, "но отправить нельзя");
  assert.doesNotMatch(preview, /data-testid="v3-aia-rules-pick"/u, "в просмотре роли «+» нет");
  const previewAll = strip(nextHub(F.available(F.LIST), true, true, { view: "all", previewRole: "Продажи" }));
  assert.match(previewAll, /data-testid="v3-aia-preview"/u);
  assert.doesNotMatch(previewAll, /data-testid="v3-aia-ask-|data-testid="v3-aia-write-rules"/u, "ни «Поручить», ни «Написать правила»");
  // Не прочиталось — заголовок «ИИ-агенты» и слова; поле и плитки не рисуются.
  const notReady = nextHub({ status: "not_ready" }, true, false);
  assert.match(notReady, /<h1 class="t-page-title text-fg">ИИ-агенты<\/h1>/u);
  assert.match(notReady, /Раздел готовится/u);
  const denied = nextHub({ status: "denied" }, true, false);
  assert.match(denied, /Нет доступа к этому разделу\./u);
  assert.doesNotMatch(denied, /Повторить|v3-aia-week-line|v3-aia-composer/u);
  assert.match(nextHub({ status: "unavailable" }, true, false), /Не удалось загрузить агентов\.[\s\S]*href="\/ai-agents"[^>]*>Повторить/u);
  assert.match(nextHub({ status: "unavailable" }, true, false, { view: "all" }), /href="\/ai-agents\?view=all"[^>]*>Повторить/u, "повтор — тот же вид");
  // Сотрудник без агентов роли — честное «нет», без поля и «N ждут»; кому открыт помощник в чате ОП — сказано про него.
  const empty = F.available({ ...F.LIST, agents: [], summary: { enabled: 0, runs7d: 0, costCents7d: 0, draftsPending: 0 } });
  const none = strip(nextHub(empty, true, false, { assistant: false }));
  assert.match(none, /Для вашей роли ИИ-агентов нет\./u);
  assert.doesNotMatch(none, /v3-aia-composer|v3-aia-pending|v3-aia-week-line|v3-aia-pick-/u);
  assert.match(strip(nextHub(empty, true, false)), /Вам доступен помощник в чате ОП\./u);
});

test("хаб C по ролям (правило владельца 27.11.2026): плитки, «+», числа и «N ждут» — только агентов своей роли; на «Всех агентах» — те же агенты строками", async () => {
  const { hubPage } = await views();
  const admin = strip(await hubPage(world(ADMIN, "next")));
  assert.deepEqual(pickKeys(admin), ["sales", "b2b", "director", "curator-cn", "curator-my", "curator-eu"]);
  assert.match(admin, /data-testid="v3-aia-rules-pick"/u, "администратору — «+» агентов без правил");
  const adminAll = strip(await hubPage(world(ADMIN, "next"), { view: "all" }));
  assert.deepEqual(rowKeys(adminAll), ["sales", "director", "curator-my", "b2b", "curator-cn", "curator-eu"]);
  assert.match(adminAll, /data-testid="v3-aia-rules-row"/u);
  // Агент роли один (решение владельца 30.11.2026): ряда плиток и «×» нет, агент назван подписью «@ Продажи» в поле; «N ждут» не называет агента.
  const sales = strip(await hubPage(world(STAFF, "next", STAFF_LIST)));
  assert.deepEqual(pickKeys(sales), [], "у роли с одним агентом плиток нет");
  assert.doesNotMatch(sales, /data-testid="v3-aia-picks"|aria-label="Кому поручить"|v3-aia-mention-clear|Убрать агента/u, "ни ряда, ни «×»");
  assert.match(sales, /<label class="sr-only" for="[^"]+">Поручение агенту «Продажи \(Closer\)»<\/label>/u, "поручение по-прежнему «Продажам»");
  assert.match(sales.match(/<span[^>]*data-testid="v3-aia-mention"[\s\S]*?<\/span><\/span>/u)[0], /<span aria-hidden="true" class="me-1 text-fg-2">@<\/span><span aria-hidden="true" class="min-w-0 truncate @2xl:hidden">Продажи<\/span><span aria-hidden="true" class="hidden min-w-0 truncate @2xl:inline">Продажи \(Closer\)<\/span>/u, "одна подпись «@ Продажи (Closer)»");
  assert.match(sales, /<span[^>]*data-testid="v3-aia-mention"[^>]*class="[^"]*\bpe-2\.5\b/u, "без «×» правый отступ подписи свой");
  assert.doesNotMatch(sales, /v3-aia-rules-pick|Директор|Куратор/u, "ни Директора, ни кураторов, ни их «+»");
  assert.equal(textOf(pendingOf(sales)), "7 ждут решения", "«N ждут» — только «Продаж»; агент роли один — называть нечего");
  const salesAll = strip(await hubPage(world(STAFF, "next", STAFF_LIST), { view: "all" }));
  assert.deepEqual(rowKeys(salesAll), ["sales"]);
  assert.doesNotMatch(salesAll, /v3-aia-rules-row|Директор|Куратор/u);
  const curator = strip(await hubPage(world(CURATOR, "next", STAFF_LIST)));
  assert.deepEqual(pickKeys(curator), [], "куратор Китая — агент один: плиток нет");
  assert.match(curator, /<label class="sr-only" for="[^"]+">Поручение агенту «Куратор Китай»<\/label>/u, "куратор Китая — только «Куратор Китай»");
  assert.doesNotMatch(curator, /Продажи|Директор|Малайзия/u);
  assert.equal(pendingOf(curator), null, "у «Куратора Китай» ничего не ждёт — строки нет");
  assert.match(curator, /data-testid="v3-aia-chips"[\s\S]*У каких студентов просрочены документы или задачи\?/u, "примеры куратора");
  assert.match(textOf(curator.match(/<p[^>]*data-testid="v3-aia-note"[\s\S]*?<\/p>/u)[0]), /^Запуск 3 ч назад не удался · Посмотреть ошибку: Куратор Китай$/u, "строка поля — о неудачном запуске");
  const curatorNote = curator.match(/<p[^>]*data-testid="v3-aia-note"[\s\S]*?<\/p>/u)[0];
  assert.doesNotMatch(curatorNote.match(/^<p[^>]*>/u)[0], /(?<![@:\w-])whitespace-nowrap/u, "на телефоне строка беды переносится, а не обрезается");
  assert.equal(curator.match(/<textarea[^>]*aria-describedby="([^"]+)"/u)?.[1].split(" ").length, 1, "поле ссылается на строку беды (Авто у куратора нет)");
  assert.match(curatorNote, /<span class="min-w-0 @2xl:truncate">Запуск 3 ч назад не удался<\/span>/u, "слова беды обрезаются многоточием только на компьютере");
  // Куратор своих дел с Малайзией в карточке (решение владельца 28.12.2026): только «Куратор Малайзия», выбирать не из чего.
  const own = strip(await hubPage(world(CURATOR_OWN, "next", STAFF_LIST)));
  assert.deepEqual(pickKeys(own), []);
  assert.match(own, /<label class="sr-only" for="[^"]+">Поручение агенту «Куратор Малайзия»<\/label>/u);
  const ownAll = strip(await hubPage(world(CURATOR_OWN, "next", STAFF_LIST), { view: "all" }));
  assert.deepEqual(rowKeys(ownAll), ["curator-my"]);
  for (const markup of [own, ownAll]) assert.doesNotMatch(markup, /Китай|Европа|ОАЭ|Турция|Продажи|Директор|v3-aia-rules/u, "ни чужих направлений, ни продаж, ни «+»");
  // Два направления — две плитки и ни одной лишней; у агента без правил — строка без «Написать правила» (пишет администратор).
  const pair = strip(await hubPage(world(CURATOR_OWN, "next", { ...STAFF_LIST, agents: ["curator-cn", "curator-my"] })));
  assert.deepEqual(pickKeys(pair), ["curator-cn", "curator-my"]);
  const pairAll = strip(await hubPage(world(CURATOR_OWN, "next", { ...STAFF_LIST, agents: ["curator-eu", "curator-ae"] }), { view: "all" }));
  assert.deepEqual(rowKeys(pairAll), ["curator-eu"]);
  assert.match(textOf(pairAll.match(/<li[^>]*data-testid="v3-aia-rules-row"[\s\S]*?<\/li>/u)[0]), /Правил пока нет — выключен[а-я]*$/u, "без «Написать правила»");
  // Куратор ОАЭ: его агенту правил ещё не написали — тупик не изображаем вопросом: заголовок «ИИ-агенты», что случилось и чей ход,
  // пустого ряда плиток и поля нет, агент — в «Всех агентах»; ссылки «Написать правила» у не администратора нет.
  const uae = strip(await hubPage(world(CURATOR_OWN, "next", { ...STAFF_LIST, agents: ["curator-ae"] })));
  assert.doesNotMatch(uae, /data-testid="v3-aia-picks"|data-testid="v3-aia-composer"|role="list" aria-label="Агенты"|Что поручить агентам|v3-aia-nobody|выключены или не готовы/u);
  assert.deepEqual(uae.match(/<h1[^>]*>[^<]*<\/h1>/gu), ['<h1 class="t-page-title text-center text-fg">ИИ-агенты</h1>']);
  assert.equal(textOf(uae.match(/<div[^>]*data-testid="v3-aia-unset"[\s\S]*?<\/p>/u)[0]), "ИИ-агенты Для вашего направления агент ещё не настроен. Правила пишет администратор.");
  assert.equal(anchorOf(uae, "v3-aia-rules-link"), "", "правила пишет администратор — не ему и ссылки нет");
  assert.equal(hrefOf(anchorOf(uae, "v3-aia-all")), "/ai-agents?view=all");
  const previewSales = strip(await hubPage(world(PREVIEW, "next")));
  assert.deepEqual(pickKeys(previewSales), [], "просмотр роли «Продажи»: агентов нет");
  assert.match(previewSales, /Вам доступен помощник в чате ОП\./u);
  const previewCurator = strip(await hubPage(world(PREVIEW_CURATOR, "next")));
  assert.deepEqual(pickKeys(previewCurator), ["curator-cn", "curator-my", "curator-eu"]);
  assert.match(previewCurator, /Глазами роли «Приёмная» · действия отключены/u);
  assert.deepEqual(rowKeys(strip(await hubPage(world(PREVIEW_CURATOR, "next"), { view: "all" }))), ["curator-my", "curator-cn", "curator-eu"]);
  assert.match(strip(await hubPage(world(ACCOUNTANT, "next", STAFF_LIST))), /Для вашей роли ИИ-агентов нет\./u);
  // Незнакомый вид — старт.
  assert.match(strip(await hubPage(world(ADMIN, "next"), { view: "nope" })), /Что поручить агентам\?/u);
});

test("«Помощник в чате ОП» — отдела продаж (решение владельца 28.12.2026): администратору и продажнику ссылка есть, куратору и просмотру «Приёмной» — ни плитки, ни ссылки", async () => {
  const { hubPage, hubElement } = await views();
  const all = async (actor, extra) => strip(await hubPage(world(actor, "next", extra), { view: "all" }));
  assert.equal(hrefOf(anchorOf(strip(await hubPage(world(ADMIN, "next"))), "v3-aia-assistant")), "/ai-agent", "администратору — плитка на старте");
  assert.equal(hrefOf(anchorOf(await all(ADMIN), "v3-aia-gemini")), "/ai-agent");
  assert.equal(hrefOf(anchorOf(await all(STAFF, STAFF_LIST), "v3-aia-gemini")), "/ai-agent", "продажнику — ссылка во «Всех агентах»");
  for (const [label, actor, extra] of [
    ["куратор Китая", CURATOR, STAFF_LIST], ["куратор Малайзии", CURATOR_OWN, STAFF_LIST],
    ["куратор двух направлений", CURATOR_OWN, { ...STAFF_LIST, agents: ["curator-cn", "curator-my"] }],
    ["куратор без направления", CURATOR_OWN, { ...STAFF_LIST, agents: [] }],
    ["просмотр «Приёмной»", PREVIEW_CURATOR, {}], ["сотрудник без отдела", ACCOUNTANT, STAFF_LIST],
  ]) {
    for (const view of [undefined, "all", "week"]) {
      const element = await hubElement(world(actor, "next", extra), view ? { view } : {});
      assert.equal(element.props.assistant, false, label);
      assert.doesNotMatch(strip(await hubPage(world(actor, "next", extra), view ? { view } : {})), /href="\/ai-agent"|Помощник в чате ОП/u, `${label}, ${view ?? "старт"}`);
    }
  }
});

test("куратору без направления страница говорит, чего не хватает и где это указать; другим без агентов — что для роли их нет (28.12.2026)", async () => {
  const { hubPage } = await views();
  for (const view of [undefined, "all", "week"]) {
    const search = view ? { view } : {};
    const none = strip(await hubPage(world(CURATOR_OWN, "next", { ...STAFF_LIST, agents: [] }), search));
    assert.equal((none.match(/<h1/gu) ?? []).length, 1);
    assert.match(textOf(none), /Не указано ваше направление Агент-куратор открывается по направлению\./u, view ?? "старт");
    assert.doesNotMatch(none, /Для вашей роли ИИ-агентов нет|v3-aia-composer|v3-aia-pick/u);
    const other = strip(await hubPage(world(ACCOUNTANT, "next", STAFF_LIST), search));
    assert.match(other, /Для вашей роли ИИ-агентов нет\./u);
    assert.doesNotMatch(other, /направление/u);
  }
});

test("«Работа агентов за 7 дней» (`?view=week`, решение Айвара 29.11.2026): возврат на старт, один h1, три итога, строка на каждого работавшего агента роли, кто не работал — одной строкой; без графиков и таблиц", async () => {
  const { nextHub } = await views();
  const week = strip(nextHub(F.available(F.LIST), true, false, { view: "week" }));
  assert.equal((week.match(/<h1/gu) ?? []).length, 1);
  assert.match(week, /<main data-testid="v3-ai-agents" data-aia-view="week" class="@container mx-auto w-full max-w-\[48rem\]/u, "колонкой 720 px, как «Все агенты»");
  assert.match(week, /<h1 class="t-page-title text-fg">Работа агентов за 7 дней<\/h1>/u);
  assert.equal(hrefOf(anchorOf(week, "v3-aia-back")), "/ai-agents", "возврат — на старт");
  assert.equal(textOf(week.match(/<a\b[^>]*data-testid="v3-aia-back"[\s\S]*?<\/a>/u)[0]), "ИИ-агенты");
  // Итоги — по агентам роли (у администратора — все): 4 × 17 запусков, 4 × 2 ошибки (у агентов без запусков ошибок не бывает), 4 × 4,12 $.
  assert.deepEqual(totalsOf(week), [["Запусков", "68"], ["Без ошибок", "88%"], ["Расход", "16,48 $"]]);
  assert.match(week, /<dd class="t-figure text-fg">68<\/dd>/u, "итог — крупной цифрой");
  // Строки — те, кто работал, в постоянном порядке старта; имя — ссылка на «Обзор» на всю строку; когда последний запуск; три числа.
  assert.match(week, /<ul aria-label="Агенты"[^>]*data-testid="v3-aia-week-agents"/u);
  assert.deepEqual(weekKeys(week), ["sales", "director", "curator-cn", "curator-my"]);
  for (const key of weekKeys(week)) assert.equal(hrefOf(weekRowOf(week, key).match(/<a\b[^>]*data-queue-open=""[^>]*>/u)?.[0] ?? ""), `/ai-agents/${key}?tab=overview`, `${key}: строка ведёт на «Обзор»`);
  const sales = weekRowOf(week, "sales");
  assert.equal(textOf(sales), "Продажи (Closer) 17 запусков · 2 с ошибкой · расход 4,12 $ Последний запуск сегодня, 13:10 17 запусков 2 с ошибкой расход 4,12 $");
  assert.match(sales, /<span class="t-body-compact text-fg-2 tabular-nums @2xl:hidden">17 запусков · 2 с ошибкой · /u, "телефон: числа одной строкой под именем");
  assert.equal((sales.match(/<span class="hidden justify-self-end t-body-compact whitespace-nowrap text-fg-2 tabular-nums @2xl:block">/gu) ?? []).length, 3, "компьютер: три числа — своими колонками");
  assert.match(sales, /@2xl:grid-cols-\[2\.5rem_minmax\(0,1fr\)_6\.5rem_6\.5rem_4\.5rem_1\.125rem\]/u);
  // Кто не запускался за 7 дней — одной строкой, коротко; без ссылки.
  assert.equal(quietOf(week), "Партнёры, Европа, ОАЭ, Турция Запусков за 7 дней не было");
  assert.doesNotMatch(week.match(/<li[^>]*data-testid="v3-aia-week-quiet"[\s\S]*?<\/li>/u)[0], /<a\b/u);
  // Ни графиков, ни таблиц, ни поля поручения, ни плиток старта.
  assert.doesNotMatch(week, /<table|v3-aia-day-bars|data-testid="v3-aia-composer"|data-testid="v3-aia-pick-|data-testid="v3-aia-pending"|data-testid="v3-aia-week-link/u);
  for (const raw of ["failed", "completed", "curator-cn<", ">sales<"]) assert.doesNotMatch(week, new RegExp(raw, "u"), `ключ базы «${raw}» на экран не попадает`);
  // Без ошибок — так и сказано; один без запусков — полным именем; ошибок не больше запусков.
  const three = F.LIST.agents.filter((agent) => ["sales", "director", "curator-my"].includes(agent.key));
  const variant = strip(nextHub(F.available({ ...F.LIST, agents: three.map((agent) => (agent.key === "director" ? { ...agent, stats: { ...agent.stats, failed7d: 0 } } : agent.key === "curator-my" ? { ...agent, stats: { ...agent.stats, runs7d: 0, costCents7d: 0 } } : agent)) }), true, false, { view: "week" }));
  assert.deepEqual(weekKeys(variant), ["sales", "director"]);
  assert.match(textOf(weekRowOf(variant, "director")), /^Директор \/ Аналитик 17 запусков · без ошибок · расход 4,12 \$ /u);
  assert.equal(quietOf(variant), "Куратор Малайзия Запусков за 7 дней не было");
  assert.deepEqual(totalsOf(variant), [["Запусков", "34"], ["Без ошибок", "94%"], ["Расход", "8,24 $"]]);
  // Запусков за 7 дней не было — честное пустое состояние, без нулевых итогов и строк.
  const idle = Object.fromEntries(F.LIST.agents.map((agent) => [agent.key, { stats: { runs7d: 0, failed7d: 0, costCents7d: 0 } }]));
  const none = strip(nextHub(F.available(F.listVariant(idle)), true, false, { view: "week" }));
  assert.match(none, /data-testid="v3-aia-week-empty"[\s\S]*За 7 дней запусков не было\./u);
  assert.doesNotMatch(none, /v3-aia-week-totals|v3-aia-week-row-|v3-aia-week-quiet/u);
  assert.equal((none.match(/<h1/gu) ?? []).length, 1);
  // Просмотр роли — тот же чип; не прочиталось — те же слова, «Повторить» — на эту же страницу.
  assert.match(strip(nextHub(F.available(F.LIST), true, true, { view: "week", previewRole: "Продажи" })), /Глазами роли «Продажи» · действия отключены/u);
  assert.match(nextHub({ status: "unavailable" }, true, false, { view: "week" }), /Не удалось загрузить агентов\.[\s\S]*href="\/ai-agents\?view=week"[^>]*>Повторить/u);
  assert.match(nextHub({ status: "not_ready" }, true, false, { view: "week" }), /Раздел готовится/u);
});

test("«Работа агентов за 7 дней» по ролям (правило владельца 27.11.2026): итоги и строки — только агентов своей роли", async () => {
  const { hubPage } = await views();
  const admin = strip(await hubPage(world(ADMIN, "next"), { view: "week" }));
  assert.deepEqual(weekKeys(admin), ["sales", "director", "curator-cn", "curator-my"]);
  assert.equal(quietOf(admin), "Партнёры, Европа, ОАЭ, Турция Запусков за 7 дней не было");
  const sales = strip(await hubPage(world(STAFF, "next", STAFF_LIST), { view: "week" }));
  assert.deepEqual(weekKeys(sales), ["sales"]);
  assert.deepEqual(totalsOf(sales), [["Запусков", "17"], ["Без ошибок", "88%"], ["Расход", "4,12 $"]], "итоги — только «Продаж»");
  assert.doesNotMatch(sales, /Директор|Куратор|v3-aia-week-quiet/u, "ни Директора, ни кураторов");
  const curator = strip(await hubPage(world(CURATOR, "next", STAFF_LIST), { view: "week" }));
  assert.deepEqual(weekKeys(curator), ["curator-cn"], "куратор Китая — только «Куратор Китай»");
  assert.doesNotMatch(curator, /Продажи|Директор|Малайзия/u);
  const previewSales = strip(await hubPage(world(PREVIEW, "next"), { view: "week" }));
  assert.match(previewSales, /Вам доступен помощник в чате ОП\./u);
  const previewCurator = strip(await hubPage(world(PREVIEW_CURATOR, "next"), { view: "week" }));
  assert.deepEqual(weekKeys(previewCurator), ["curator-cn", "curator-my"]);
  assert.deepEqual(totalsOf(previewCurator), [["Запусков", "34"], ["Без ошибок", "88%"], ["Расход", "8,24 $"]]);
  assert.equal(quietOf(previewCurator), "Европа, ОАЭ, Турция Запусков за 7 дней не было");
  assert.match(previewCurator, /Глазами роли «Приёмная» · действия отключены/u);
  assert.match(strip(await hubPage(world(ACCOUNTANT, "next", STAFF_LIST), { view: "week" })), /Для вашей роли ИИ-агентов нет\./u);
});

test("хаб C, модель плиток (`hubStart`): порядок и короткие имена, слово только когда оно меняет дело, строка поля и кто берёт поручение", async () => {
  const { start } = await views();
  const by = (model) => Object.fromEntries(model.picks.map((pick) => [pick.key, pick]));
  const idle = start(F.LIST);
  assert.deepEqual(idle.picks.map((pick) => [pick.key, pick.short]), [["sales", "Продажи"], ["b2b", "Партнёры"], ["director", "Директор"], ["curator-cn", "Китай"], ["curator-my", "Малайзия"], ["curator-eu", "Европа"]]);
  assert.deepEqual(idle.picks.map((pick) => pick.status?.word ?? null), [null, null, null, "Ошибка", null, null], "«Готово» — без слова");
  // Знак в углу — только когда важен: «!» у неудачного запуска; слова — для имени и подсказки (решение Айвара 29.11.2026).
  assert.deepEqual(idle.picks.map((pick) => [pick.sign, pick.state]), [[null, null], [null, null], [null, null], ["problem", "последний запуск не удался"], [null, null], [null, null]]);
  assert.deepEqual(by(idle)["curator-cn"].note, { words: "Запуск 3 ч назад не удался", href: "/ai-agents/curator-cn?tab=runs", target: "ошибку: Куратор Китай" });
  assert.equal(by(idle).sales.auto, true);
  assert.equal(by(idle).sales.note, null, "у «Продаж» сказать нечего, кроме «Авто»");
  assert.ok(idle.picks.every((pick) => pick.ready && pick.usable), "ключ задан, все включены и синхронизированы");
  assert.deepEqual(idle.rules, { label: "ОАЭ, Турция", count: 2, href: "/ai-agents/curator-ae?tab=instructions" });
  // Число — у всех агентов роли; ссылка открывает «Продажи», у них 7 — агент назван, чтобы 13 не обманывало.
  assert.deepEqual(idle.waiting, { total: 13, href: "/ai-agents/sales?tab=drafts", agent: { title: "Продажи (Closer)", short: "Продажи", count: 7 } });
  assert.equal(start({ ...F.LIST, agents: F.LIST.agents.filter((agent) => agent.key === "sales") }).waiting?.agent, null, "агент роли один — называть нечего");
  const running = by(start(F.LIST_RUNNING));
  assert.deepEqual([running.sales.status?.word, running.sales.status?.tone, running.sales.status?.icon], ["Работает", "working", "bars"]);
  assert.deepEqual([running.sales.sign, running.sales.state], ["working", "работает"], "работает — спокойная точка");
  const attention = by(start(F.listVariant({ "curator-my": { stats: { lastRunStatus: "needs_attention" } }, director: { stats: { lastRunStatus: "interrupted" } } })));
  assert.deepEqual([attention["curator-my"].status?.word, attention["curator-my"].status?.tone], ["Нужно внимание", "warn"]);
  assert.deepEqual(attention["curator-my"].note, { words: "Запуск 3 ч назад требует внимания", href: "/ai-agents/curator-my?tab=runs", target: "запуск: Куратор Малайзия" });
  assert.deepEqual([attention["curator-my"].sign, attention["curator-my"].state], ["problem", "последний запуск требует внимания"]);
  assert.equal(attention.director.status, null, "«Прерван» дела не меняет — без слова");
  assert.deepEqual([attention.director.sign, attention.director.state], [null, null], "и без знака");
  const budget = by(start(F.listVariant({ "curator-my": { stats: { lastRunStatus: "budget_reached" } } })));
  assert.deepEqual([budget["curator-my"].sign, budget["curator-my"].state], ["problem", "последний запуск остановлен по лимиту"]);
  const off = by(start(F.listVariant({ sales: { enabled: false } })));
  assert.equal(off.sales.status?.word, "Выключен");
  assert.deepEqual([off.sales.sign, off.sales.state], [null, "выключен"], "выключен — без знака, словами в имени");
  assert.equal(off.sales.ready, false);
  assert.equal(off.sales.usable, false, "выключенный сам поручения не берёт — плитка серая");
  assert.equal(off.sales.auto, false, "выключенный никому не пишет");
  assert.deepEqual(off.sales.note, { words: "Агент выключен", href: "/ai-agents/sales?tab=overview", target: "агента: Продажи (Closer)" });
  const unsynced = by(start(F.LIST_UNSYNCED));
  assert.equal(unsynced.sales.status?.word, "Не готов");
  assert.equal(unsynced.sales.usable, false, "не синхронизирован — плитка серая");
  assert.deepEqual([unsynced.sales.sign, unsynced.sales.state], [null, "нужна синхронизация"]);
  assert.equal(unsynced.sales.note?.words, "Нужна синхронизация");
  const broken = by(start(F.listVariant({ sales: { sync: F.sync({ status: "error", error: "сбой", claudeAgentId: null, agentVersion: null, environmentId: null, vaultId: null }) } })));
  assert.deepEqual([broken.sales.status?.word, broken.sales.sign, broken.sales.state], ["Ошибка", "problem", "ошибка синхронизации"], "ошибка синхронизации — тоже «!»");
  assert.ok(start(F.LIST, { runtimeConfigured: false }).picks.every((pick) => !pick.ready && pick.usable), "без ключа Claude поручение не берёт никто, но сами агенты в порядке — плитки живые");
  assert.equal(start(F.LIST, { preview: true }).rules, null, "в просмотре роли «+» нет");
  assert.equal(start({ ...F.LIST, isAdmin: false }).rules, null, "не администратору «+» нет");
});

test("хаб C, «N ждут решения»: число — черновики агентов роли, чип ведёт в «На одобрение» агента, у кого их больше всего; нечего ждать — чипа нет", async () => {
  const { nextHub } = await views();
  const of = (list, extra = {}) => pendingOf(strip(nextHub(F.available(list), true, false, extra)));
  const moved = of(F.listVariant({ sales: { stats: { draftsPending: 0 } }, director: { stats: { draftsPending: 1 } }, "curator-my": { stats: { draftsPending: 4 } } }));
  assert.equal(hrefOf(moved), "/ai-agents/curator-my?tab=drafts");
  assert.equal(textOf(moved), "5 ждут решения · Малайзия 4 : очередь «Куратор Малайзия», 4 из 5", "5 у роли, у «Малайзии» 4: ссылка называет, куда ведёт, и счёт");
  // Все ждущие — у одного агента: число совпадает с его очередью, второго числа нет; имя всё равно называет, куда ведёт ссылка.
  const allOne = of(F.listVariant({ sales: { stats: { draftsPending: 0 } }, director: { stats: { draftsPending: 0 } }, "curator-cn": { stats: { draftsPending: 0 } }, "curator-my": { stats: { draftsPending: 6 } } }));
  assert.equal(textOf(allOne), "6 ждут решения · Малайзия : очередь «Куратор Малайзия»");
  assert.match(textOf(of(F.listVariant({ sales: { stats: { draftsPending: 0 } }, director: { stats: { draftsPending: 1 } }, "curator-my": { stats: { draftsPending: 0 } } }))), /^1 ждёт решения/u);
  assert.equal(of(F.listVariant(Object.fromEntries(F.LIST.agents.map((agent) => [agent.key, { stats: { draftsPending: 0 } }])))), null);
  // Чип старта — тихий: белый, волосяная рамка, полное скругление, без тени и инициалов (холст P3, вариант V2).
  const pending = of(F.LIST, NOW_VIEW);
  assert.doesNotMatch(pending, /\bsticky\b|\bshadow|АТ|ЭС|НБ/u, "тихий чип, а не тёмный островок; инициалов нет");
  assert.match(pending, /<span class="inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-border bg-surface /u, "видимый чип 36 px внутри ссылки 44 px");
  // На «Всех агентах» — прежняя строка «N ждут решения · Разобрать», без кругов с инициалами адресатов (решение владельца 07.12.2026).
  const all = pendingOf(strip(nextHub(F.available(F.LIST), true, false, { ...NOW_VIEW, view: "all" })));
  assert.equal(textOf(all), "13 ждут решения · Разобрать : Продажи (Closer)");
  assert.doesNotMatch(all, /rounded-full border-2/u, "кругов с буквами нет");
});

test("хаб C, роль с одним агентом (решение владельца 30.11.2026): ни ряда плиток, ни «×» — только подпись «@ Агент»; у администратора с «+» ряд остаётся", async () => {
  const { nextHub } = await views();
  const only = (key, extra = {}) => F.available({ ...F.LIST, isAdmin: false, canManage: false, agents: F.LIST.agents.filter((agent) => agent.key === key), ...extra });
  const one = strip(nextHub(only("sales"), true, false));
  assert.doesNotMatch(one, /data-testid="v3-aia-picks"|data-testid="v3-aia-pick-|aria-pressed|aria-label="Кому поручить"|v3-aia-mention-clear/u, "ряда выбора и «×» нет");
  assert.match(one, /<span[^>]*data-testid="v3-aia-mention"/u, "подпись агента в поле остаётся");
  assert.match(one, /<label class="sr-only" for="[^"]+">Поручение агенту «Продажи \(Closer\)»<\/label>/u, "поле по-прежнему адресовано агенту");
  assert.match(one, /data-testid="v3-aia-hub-send"/u);
  // Куратор одной страны — то же.
  const cn = strip(nextHub(only("curator-cn"), true, false));
  assert.doesNotMatch(cn, /data-testid="v3-aia-picks"|v3-aia-mention-clear/u);
  assert.match(cn, /Поручение агенту «Куратор Китай»/u);
  // Два агента — ряд и «×» есть.
  const two = strip(nextHub(F.available({ ...F.LIST, agents: F.LIST.agents.filter((agent) => ["sales", "director"].includes(agent.key)) }), true, false));
  assert.deepEqual(pickKeys(two), ["sales", "director"]);
  assert.match(two, /data-testid="v3-aia-mention-clear"/u);
  // Один агент с правилами, но у администратора есть и агенты без правил («+»): ряд остаётся — в нём ссылка «Написать правила».
  const withRules = strip(nextHub(F.available({ ...F.LIST, agents: F.LIST.agents.filter((agent) => ["sales", "curator-ae"].includes(agent.key)) }), true, false));
  assert.deepEqual(pickKeys(withRules), ["sales"]);
  assert.match(withRules, /data-testid="v3-aia-rules-pick"/u);
  assert.match(withRules, /data-testid="v3-aia-mention-clear"/u, "«×» остаётся: назад к «+»");
  // Единственный агент не берёт поручение: поля нет, плитка (со знаком и состоянием) остаётся — она единственное, что о нём говорит.
  const off = strip(nextHub(only("sales", { agents: F.LIST_OFF.agents.filter((agent) => agent.key === "sales") }), true, false));
  assert.deepEqual(pickKeys(off), ["sales"]);
  assert.match(off, /data-testid="v3-aia-nobody"/u);
});

test("хаб C, плитка агента, который не берёт поручение (выключен, не синхронизирован), — плоская, пунктиром, имя серым; живая — белая; сплошными токенами, без прозрачности", async () => {
  const { nextHub } = await views();
  const mixed = strip(nextHub(F.available(F.listVariant({ sales: { enabled: false } })), true, false));
  const salesTile = tileOf(mixed, "sales");
  assert.match(salesTile, /<span aria-hidden="true" data-glyph="chat" data-muted="" class="[^"]*\btext-fg-3\b[^"]*\bborder-dashed\b[^"]*\bborder-border-strong\b[^"]*\bbg-transparent\b/u, "значок серым, рамка пунктиром, подложки нет");
  assert.doesNotMatch(salesTile, /data-glyph="chat"[^>]*class="[^"]*\b(?:text-fg|bg-surface|border-border)\b(?!-)/u, "прежних токенов живой плитки у серой нет");
  assert.match(salesTile, /<span class="mt-4 block max-w-full truncate text-sm leading-5 font-medium group-aria-pressed\/tile:font-semibold group-aria-pressed\/tile:text-fg text-fg-3">/u, "имя — серым токеном (текст не просвечивает)");
  assert.match(salesTile, /<span class="sr-only">Продажи \(Closer\) — выключен<\/span>/u, "слова состояния для читалки остаются");
  for (const key of ["director", "curator-cn", "curator-my"]) assert.doesNotMatch(tileOf(mixed, key), /data-muted/u, `${key}: живая плитка`);
  // Знак беды у серой плитки остаётся: не синхронизирован с ошибкой — «!» и пунктир вместе.
  const broken = strip(nextHub(F.available(F.listVariant({ sales: { sync: F.sync({ status: "error", error: "сбой", claudeAgentId: null, agentVersion: null, environmentId: null, vaultId: null }) } })), true, false));
  assert.match(tileOf(broken, "sales"), /data-muted=""[\s\S]*data-testid="v3-aia-sign-sales" data-sign="problem"/u);
  // Ни один из агентов не включён — все плитки серые (списком, без выбора); нет ключа Claude — плитки живые: агенты в порядке.
  for (const key of pickKeys(strip(nextHub(F.available(F.LIST_OFF), true, false)))) assert.match(tileOf(strip(nextHub(F.available(F.LIST_OFF), true, false)), key), /data-muted=""/u, key);
  for (const key of pickKeys(strip(nextHub(F.available(F.LIST), false, false)))) assert.doesNotMatch(tileOf(strip(nextHub(F.available(F.LIST), false, false)), key), /data-muted/u, key);
  // Тень серой плитки снимает правило ai-agents.css (утилита её не перебьёт: тень плитки задана классом `.v3-aia-tile`).
  assert.match(read("src/app/(staff)/ai-agents.css"), /\.v3-world \.v3-aia-tile\[data-muted\] \{\n {2}box-shadow: none;\n\}/u);
});

test("хаб C, тупик: у роли агенты без правил — «ИИ-агенты», «Для вашего направления агент ещё не настроен…» и ссылка «Написать правила» только администратору", async () => {
  const { nextHub } = await views();
  // Администратор, правил нет ни у одного: слова те же, ссылка — в правила первого агента (его ход).
  const bare = F.listVariant(Object.fromEntries(F.LIST.agents.map((agent) => [agent.key, { hasInstructionsOverride: false }])));
  const admin = strip(nextHub(F.available(bare), true, false, { hasDefault: {} }));
  assert.deepEqual(admin.match(/<h1[^>]*>[^<]*<\/h1>/gu), ['<h1 class="t-page-title text-center text-fg">ИИ-агенты</h1>'], "один h1, вопроса нет");
  assert.equal(textOf(admin.match(/<div[^>]*data-testid="v3-aia-unset"[\s\S]*?<\/svg><\/a>/u)[0]), "ИИ-агенты Для вашего направления агент ещё не настроен. Правила пишет администратор. Написать правила");
  assert.equal(hrefOf(anchorOf(admin, "v3-aia-rules-link")), "/ai-agents/director?tab=instructions");
  assert.match(anchorOf(admin, "v3-aia-rules-link"), /\bmin-h-11\b/u, "цель не ниже 44 px");
  assert.doesNotMatch(admin, /Что поручить агентам|выключены или не готовы|data-testid="v3-aia-(?:picks|composer|nobody)"/u);
  // Не администратор и просмотр роли: те же слова, ссылки нет.
  const staff = strip(nextHub(F.available({ ...bare, isAdmin: false, canManage: false }), true, false, { hasDefault: {} }));
  assert.match(staff, /data-testid="v3-aia-unset"/u);
  assert.equal(anchorOf(staff, "v3-aia-rules-link"), "");
  const preview = strip(nextHub(F.available(bare), true, true, { hasDefault: {}, previewRole: "Приёмная" }));
  assert.match(preview, /data-testid="v3-aia-unset"/u);
  assert.equal(anchorOf(preview, "v3-aia-rules-link"), "", "в просмотре роли действий нет");
  // Ключ Claude не задан — для тупика это ничего не меняет: сказано главное, строки о ключе нет.
  assert.doesNotMatch(strip(nextHub(F.available(bare), false, false, { hasDefault: {} })), /v3-aia-key-missing/u);
  // Есть агент с правилами — обычный старт.
  assert.match(strip(nextHub(F.available(F.LIST), true, false)), /Что поручить агентам\?/u);
});

test("«На одобрение»: внизу «Ещё N у других агентов» ссылками (как на `main`); число «ждут решения» старта называет, чью очередь открывает", async () => {
  const { nextPage, agentElement } = await views();
  const elsewhere = [{ key: "director", title: "Директор / Аналитик", count: 3 }, { key: "curator-my", title: "Куратор Малайзия", count: 3 }];
  const page = strip(nextPage(F.bodyProps("drafts", { elsewhere })));
  const line = page.match(/<div[^>]*data-testid="v3-aia-drafts-elsewhere"[\s\S]*?<\/ul><\/div>/u)?.[0] ?? "";
  assert.equal(textOf(line), "Ещё 6 черновиков у других агентов: Директор / Аналитик · 3 Куратор Малайзия · 3");
  assert.deepEqual([...line.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>/gu)].map((match) => match[1]), ["/ai-agents/director?tab=drafts", "/ai-agents/curator-my?tab=drafts"]);
  for (const link of line.matchAll(/<a\b[^>]*>/gu)) assert.match(link[0], /\bmin-h-11\b[^"]*\bunderline\b/u, "цель 44 px, подчёркнута (как прежде на главной)");
  assert.ok(page.indexOf("v3-aia-drafts-elsewhere") > page.indexOf("data-testid=\"v3-aia-drafts\""), "строка — под таблицей");
  // «Все» — это про этого агента: строки нет; других ждущих нет — строки нет; один «Ещё 1 черновик».
  assert.doesNotMatch(strip(nextPage(F.bodyProps("drafts", { elsewhere, draftsFilter: "all" }))), /v3-aia-drafts-elsewhere/u);
  assert.doesNotMatch(strip(nextPage(F.bodyProps("drafts", { elsewhere: [] }))), /v3-aia-drafts-elsewhere/u);
  assert.doesNotMatch(strip(nextPage(F.bodyProps("drafts"))), /v3-aia-drafts-elsewhere/u);
  assert.match(textOf(strip(nextPage(F.bodyProps("drafts", { elsewhere: [elsewhere[0]].map((one) => ({ ...one, count: 1 })) })))), /Ещё 1 черновик у других агентов: Директор \/ Аналитик · 1/u);
  // Страница агента отдаёт её только на вкладке «На одобрение» и только про агентов роли: «Продажам» и «Куратору Китая» чужих нет.
  const props = async (actor, key, tab, extra = {}) => (await agentElement(world(actor, "next", extra), key, { tab })).props.elsewhere;
  assert.deepEqual(await props(ADMIN, "sales", "drafts"), elsewhere, "у кого ждут больше — выше, дальше каталог; у «Куратора Китай» не ждёт ничего — его нет");
  assert.equal(await props(ADMIN, "sales", "overview"), undefined, "на других вкладках список не нужен");
  assert.deepEqual(await props(STAFF, "sales", "drafts", STAFF_LIST), [], "продажник — своего агента, чужих нет");
  assert.deepEqual(await props(CURATOR, "curator-cn", "drafts", STAFF_LIST), []);
  assert.deepEqual(await props(CURATOR_OWN, "curator-cn", "drafts", { ...STAFF_LIST, agents: ["curator-cn", "curator-my"] }), [elsewhere[1]], "два агента-куратора роли: у второго ждут — он назван, Директора и «Продаж» нет");
  // Читается один раз и только для «На одобрение» (как переключатель агента — для «Чата»).
  const source = read("src/app/(staff)/ai-agents/[key]/page.tsx");
  assert.match(source, /chat \|\| tab === "drafts" \? readAiAgents\(actor\) : Promise\.resolve\(null\)/u);
  assert.match(source, /elsewhere: tab === "drafts" && agentsRead\?\.status === "available" \? waitingElsewhere\(agentsRead\.data, key\) : undefined/u);
});

test("хаб C на токенах: текст ≥4,5:1 (имена под плитками, «!» знака, строка поля, «N ждут», итоги недели), знаки, кольцо выбранной плитки и рамка фокуса ≥3:1; крупный заголовок — правилом ai-agents.css; заготовка загрузки — форма старта", () => {
  const staff = read("src/app/(staff)/staff.css");
  const base = staff.match(/\.v3-world \{[\s\S]*?\n\}/u)[0];
  const token = (block, name) => block.match(new RegExp(`--${name}: (#[0-9a-f]{6});`, "u"))?.[1];
  const look = staff.match(/\.v3-world\[data-surface="staff"\] \{\n {2}--bg: #f3f1ec;[\s\S]*?\n\}/u)[0];
  const channel = (hex) => { const value = parseInt(hex.slice(1), 16); return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((part) => { const c = part / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); };
  const luminance = (hex) => { const [r, g, b] = channel(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (light + 0.05) / (dark + 0.05); };
  const [text, text2, text3, surface, surface2, ok, warn, danger, onAccent] = ["text", "text-2", "text-3", "surface", "surface-2", "ok", "warn", "danger", "on-accent"].map((name) => token(base, name));
  const [bg, ring] = [token(look, "bg"), token(look, "focus-ring")];
  const warnWeak = token(base, "warn-weak");
  // Старт стоит на фоне чата агента (белый лист с узором Эви `--chat-watermark`): текст проверяется и на листе, и на узоре.
  const watermark = staff.match(/\.v3-world\[data-surface="staff"\] \{\n {2}--chat-watermark: (#[0-9a-f]{6});/u)?.[1];
  assert.ok(watermark, "узор чата — свой токен");
  for (const [what, fg, backs] of [
    ["имя под плиткой", text2, [surface, watermark]], ["имя серой плитки (агент не берёт поручение)", text3, [surface, watermark]], ["выбранное имя", text, [surface, watermark]], ["«Работает» на столе", ok, [bg]], ["«Ошибка» на столе", danger, [bg]],
    ["«Нужно внимание» на столе", warn, [bg]], ["строка поля на листе", text2, [surface]], ["«ждут решения» в чипе", text, [surface]], ["число чипа — белым на графите", surface, [text]],
    ["упоминание агента в поле", text, [surface2]], ["«@» упоминания", text2, [surface2]], ["ярлык «Авто вкл»", warn, [warnWeak, surface]],
    ["пример поручения", text2, [surface, watermark, surface2]], ["тихие ссылки старта", text, [surface, watermark]], ["«Все агенты» на телефоне", text2, [surface, watermark]],
    ["вторая строка «Всех агентов» на листе", text3, [surface]], ["«!» знака на красном круге", onAccent, [danger]], ["подпись итога недели на листе", text3, [surface]],
    ["итог недели на листе", text, [surface]], ["числа агента за неделю на листе", text2, [surface]], ["тихая ссылка «Работа за 7 дней» на столе", text, [bg]],
  ]) for (const back of backs) assert.ok(contrast(fg, back) >= 4.5, `${what} на ${back}: ${contrast(fg, back).toFixed(2)}:1`);
  // Знаки в углу плитки — рисунок (SC 1.4.11, ≥3:1) и на фоне старта, и на белой плитке, которую они перекрывают.
  for (const [what, fill] of [["красный круг «!»", danger], ["зелёная точка «работает»", ok], ["графитовая галочка выбора", text], ["значок серой плитки", text3]]) {
    for (const [where, back] of [["на узоре", watermark], ["на плитке", surface]]) assert.ok(contrast(fill, back) >= 3, `${what} ${where}: ${contrast(fill, back).toFixed(2)}:1`);
  }
  for (const back of [surface, watermark]) {
    assert.ok(contrast(text, back) >= 3, `кольцо выбранной плитки: ${contrast(text, back).toFixed(2)}:1`);
    assert.ok(contrast(ring, back) >= 3, `рамка фокуса плитки: ${contrast(ring, back).toFixed(2)}:1`);
  }
  // Заголовок старта — роль `t-page-title`, но крупнее (холст): правило в ai-agents.css по ширине области, а не утилиты поверх роли.
  const css = read("src/app/(staff)/ai-agents.css");
  assert.match(css, /\.v3-world \.v3-aia-title \{\n {2}font-size: 30px;\n {2}line-height: 36px;/u);
  assert.match(css, /@container \(width >= 42rem\) \{\n {2}\.v3-world \.v3-aia-title \{\n {4}font-size: 40px;\n {4}line-height: 44px;/u);
  // Тёмной полосы «Сейчас» и островка больше нет: их стили ушли вместе с ними.
  assert.doesNotMatch(css, /v3-aia-hero|v3-aia-island/u);
  // Низкое окно: отступы старта ужаты только на компьютере (контейнер от 42rem) и только по высоте окна; на обычной высоте — отступы холста.
  const low = css.match(/@media \(max-height: 44rem\) \{\n {2}@container \(width >= 42rem\) \{([\s\S]*?)\n {2}\}\n\}/u)?.[1] ?? "";
  for (const [hook, rule] of [["top", "min-height: 3rem"], ["stage", "padding-top: 0.5rem"], ["wait", "margin-bottom: 0.5rem"], ["picks", "margin-top: 1.25rem"], ["field", "margin-top: 1.25rem"]]) {
    assert.match(low, new RegExp(`\\.v3-world \\.v3-aia-${hook} \\{\\n {6}[^}]*${rule.replace(/[.]/gu, "\\.")}`, "u"), `низкое окно: .v3-aia-${hook} — ${rule}`);
  }
  // «Поручить» в строке «Всех агентов» видна без наведения и на устройстве с касанием (не только `hover: none`).
  assert.match(css, /@media \(hover: none\), \(any-pointer: coarse\) \{\n {2}\.v3-world \.v3-aia-ask \{\n {4}opacity: 1;/u);
  // Заготовка загрузки — форма старта: та же высота области, заголовок для читалки, плитки и поле.
  const loading = read("src/app/(staff)/ai-agents/loading.tsx");
  const fill = "min-h-[calc(100svh-var(--shell-top,0px)-var(--shell-tabbar,0px)-var(--shell-safe-bottom,0px))]";
  assert.ok(loading.includes(fill) && read("src/components/staff/ai-agents-next/NextHub.tsx").includes(fill), "старт и заготовка — на высоту окна без строки и панели вкладок");
  assert.equal((loading.match(/<h1/gu) ?? []).length, 1);
  assert.match(loading, /<h1 className="t-page-title sr-only">ИИ-агенты<\/h1>/u, "роль заголовка страницы — и у заголовка для читалки");
  assert.match(read("src/components/staff/ai-agents-next/NextHubAll.tsx"), /max-w-\[48rem\]/u, "«Все агенты» — колонкой 720 px, как список v2");
  assert.match(read("src/components/staff/ai-agents-next/NextHubWeek.tsx"), /max-w-\[48rem\]/u, "«Работа за 7 дней» — той же колонкой");
  // Сверху на заготовке — тихие ссылки только на компьютере: на телефоне строки чисел больше нет, ссылки внизу.
  assert.match(loading, /<div className="hidden @2xl:flex @2xl:min-h-11 @2xl:items-center @2xl:justify-end">/u);
});

test("главная дочитывает хаб (`readAiAgentsHubNow`) один раз — списком роли; список недоступен — не дочитывает; адресаты черновиков в браузер не уходят", async () => {
  const { hubPage, hubElement } = await views();
  globalThis.__nowCalls = [];
  await hubPage(world(STAFF, "next", STAFF_LIST));
  assert.equal(globalThis.__nowCalls.length, 1, "одно чтение на страницу");
  const [actor, list, ...rest] = globalThis.__nowCalls[0];
  assert.deepEqual(actor, STAFF, "от имени вошедшего сотрудника");
  assert.deepEqual(list.agents.map((agent) => agent.key), ["sales"], "только агенты роли");
  assert.deepEqual(rest, [], "без просьбы о черновиках: инициалов нигде нет (07.12.2026)");
  for (const status of ["denied", "unavailable", "not_ready", "missing"]) {
    globalThis.__nowCalls = [];
    await hubPage(world(ADMIN, "next", { list: { status } }));
    assert.deepEqual(globalThis.__nowCalls, [], `список агентов «${status}»: не дочитывается`);
  }
  const props = (await hubElement(world(ADMIN, "next"))).props;
  assert.deepEqual(props.running, F.HUB_NOW.running);
  assert.equal("faces" in props, false, "инициалов адресатов нет — в браузер не уходит ничего о них");
  assert.deepEqual(Object.keys(props.hasDefault).sort(), ["b2b", "curator-ae", "curator-cn", "curator-eu", "curator-my", "curator-tr", "director", "sales"], "администратору — про всех восемь агентов");
  assert.equal(JSON.stringify(props).includes("Синтетический"), false, "имена адресатов в браузер не уходят");
  // «Все агенты» дочитывают так же, как старт: без черновиков, имена и инициалы клиентов в браузер не уходят (07.12.2026).
  globalThis.__nowCalls = [];
  const allProps = (await hubElement(world(ADMIN, "next"), { view: "all" })).props;
  assert.equal(globalThis.__nowCalls[0].length, 2);
  assert.equal("faces" in allProps, false);
  assert.equal(JSON.stringify(allProps).includes("Синтетический"), false);
  // Роль получает булево «есть ли правила по умолчанию» только про своих агентов: про чужих браузеру не говорят ничего.
  assert.deepEqual(Object.keys((await hubElement(world(STAFF, "next", STAFF_LIST))).props.hasDefault), ["sales"], "продажнику — только «Продажи»");
  assert.deepEqual(Object.keys((await hubElement(world(CURATOR, "next", STAFF_LIST))).props.hasDefault), ["curator-cn"], "куратору Китая — только «Куратор Китай»");
  assert.deepEqual(Object.keys((await hubElement(world(PREVIEW, "next"))).props.hasDefault), [], "просмотру роли «Продажи» — как самой роли: агентов нет");
  assert.deepEqual(Object.keys((await hubElement(world(ACCOUNTANT, "next", STAFF_LIST))).props.hasDefault), [], "без агентов — пусто");
  // Вид (`?view=all` — «Все агенты») и чьими глазами смотрит администратор — тоже простые данные.
  assert.equal(props.view, "start");
  assert.equal(props.previewRole, null);
  assert.equal((await hubElement(world(ADMIN, "next"), { view: "all" })).props.view, "all");
  assert.equal((await hubElement(world(ADMIN, "next"), { view: "week" })).props.view, "week");
  assert.equal((await hubElement(world(ADMIN, "next"), { view: ["all", "all"] })).props.view, "start", "повтор параметра — старт");
  assert.equal((await hubElement(world(ADMIN, "next"), { view: ["week", "week"] })).props.view, "start");
  // «Работе за 7 дней» хватает чисел списка: она не дочитывает, чем заняты агенты и кому черновики.
  globalThis.__nowCalls = [];
  const week = (await hubElement(world(STAFF, "next", STAFF_LIST), { view: "week" })).props;
  assert.deepEqual(globalThis.__nowCalls, [], "без дочитывания");
  assert.deepEqual(week.running, {});
  assert.equal((await hubElement(world(PREVIEW_CURATOR, "next"))).props.previewRole, "Приёмная");
});

test("настоящие `readAiAgents` и `readAiAgentsHubNow` с подставным клиентом: сотруднику — ровно ответ базы, в просмотре роли лишних убирает приложение; хаб дочитывает только нужное; сбой не роняет хаб", async () => {
  const { readAiAgents, readAiAgentsHubNow } = await realSource();
  const answer = (map) => { globalThis.__rpc = { calls: [], map }; };
  answer({ ai_agents_list_v1: () => ({ data: F.LIST, error: null }) });
  const all = await readAiAgents(ADMIN);
  assert.equal(all.status, "available");
  assert.equal(all.data.agents.length, 8);
  assert.deepEqual(globalThis.__rpc.calls, [{ schema: "platform", name: "ai_agents_list_v1", args: { p_organization_id: ADMIN.organizationId } }]);
  // Просмотр роли: база отвечает администратору всеми восемью.
  const sales = await readAiAgents(PREVIEW);
  assert.deepEqual(sales.data.agents, []);
  assert.deepEqual(sales.data.summary, { enabled: 0, runs7d: 0, costCents7d: 0, draftsPending: 0 }, "сводка — по агентам роли, не по всем восьми");
  assert.equal((await readAiAgents(PREVIEW_CURATOR)).data.agents.every((agent) => agent.key.startsWith("curator-")), true);
  // Сотрудник: второго правила у приложения нет — что отдала база, то и на экране.
  const own = aiAgentsListOnly(F.LIST, ["curator-my"]);
  answer({ ai_agents_list_v1: () => ({ data: own, error: null }) });
  const curator = (await readAiAgents(CURATOR_OWN)).data;
  assert.deepEqual([curator.agents.map((agent) => agent.key), curator.summary], [["curator-my"], own.summary]);
  answer({ ai_agents_list_v1: () => ({ data: null, error: { code: "42501", message: "ai_agent_forbidden" } }) });
  assert.deepEqual(await readAiAgents(STAFF), { status: "denied" });
  // Дочитывание: последний запуск — только у агента, чей последний запуск идёт; черновиков хаб не читает (инициалов нет, 07.12.2026).
  const RUNNING = F.listVariant({ sales: { stats: { runsRunning: 1, lastRunStatus: "running" } }, director: { stats: { runsRunning: 1, lastRunStatus: "running" } } });
  const drafts = { sales: [["Клиент А", 40], ["Клиент Б", 90]], director: [["Клиент В", 10]], "curator-my": [["Клиент Г", 60]] };
  const draftRow = (key, [label, minutes], index) => ({ ...F.DRAFTS_ALL.drafts[0], id: `dr-${key}-${index}`, agentKey: key, targetLabel: label, createdAt: new Date(Date.parse(F.NOW) - minutes * 60_000).toISOString() });
  answer({
    ai_agents_runs_list_v1: (args) => ({ data: { runs: [{ ...F.RUNS[7], agentKey: args.p_key, status: args.p_key === "sales" ? "running" : "completed", triggerKind: "website_lead" }], hasMore: true }, error: null }),
    ai_agents_drafts_list_v1: (args) => ({ data: { drafts: (drafts[args.p_key] ?? []).map((row, index) => draftRow(args.p_key, row, index)), counts: F.DRAFTS_ALL.counts }, error: null }),
  });
  const now = await readAiAgentsHubNow(ADMIN, RUNNING);
  const calls = globalThis.__rpc.calls.map((call) => [call.name, call.args.p_key, call.args.p_limit]);
  assert.deepEqual(calls.sort(), [["ai_agents_runs_list_v1", "director", 1], ["ai_agents_runs_list_v1", "sales", 1]], "только запуски идущих агентов, черновики не читаются");
  assert.deepEqual(now, { running: { sales: { triggerKind: "website_lead", startedAt: F.RUNS[7].startedAt } } }, "закончившийся запуск Директора — не «работает»");
  for (const leak of ["Клиент", "Здравствуйте", "sourceMessage", "reason", "conversationId"]) assert.equal(JSON.stringify(now).includes(leak), false, `наружу не уходит «${leak}»`);
  // Список роли продажника — чтения только его агента.
  globalThis.__rpc.calls = [];
  await readAiAgentsHubNow(STAFF, { ...RUNNING, agents: RUNNING.agents.filter((agent) => agent.key === "sales") });
  assert.deepEqual(globalThis.__rpc.calls.map((call) => call.args.p_key), ["sales"]);
  // Список шире своего (как бы ни собрал его вызывающий): в запусках чужого агента база отказывает — о нём не говорят.
  const running = globalThis.__rpc.map.ai_agents_runs_list_v1;
  answer({ ai_agents_runs_list_v1: (args) => (args.p_key === "sales" ? running(args) : { data: null, error: { code: "42501", message: "ai_agent_forbidden" } }) });
  assert.deepEqual(Object.keys((await readAiAgentsHubNow(STAFF, RUNNING)).running), ["sales"]);
  globalThis.__rpc.calls = [];
  await readAiAgentsHubNow(ACCOUNTANT, { ...RUNNING, agents: [] });
  assert.deepEqual(globalThis.__rpc.calls, [], "сотрудник без агентов — ни одного чтения");
  // Отказ любого чтения — пусто, без исключения.
  answer({ ai_agents_runs_list_v1: () => ({ data: null, error: { code: "XX000", message: "boom" } }), ai_agents_drafts_list_v1: () => { throw new Error("сеть"); } });
  assert.deepEqual(await readAiAgentsHubNow(ADMIN, RUNNING), { running: {} });
});

test("`nextScheduledRunRu` и `dayTimeRu`: следующий запуск по простому плану расписания временем Бишкека; сложное расписание не угадываем", () => {
  const NOW = F.NOW; // вторник, 27 окт 2026, 16:30 по Бишкеку
  assert.equal(nextScheduledRunRu("0 9 * * 1", "Asia/Bishkek", NOW), "пн, 2 ноя, 09:00");
  assert.equal(nextScheduledRunRu("30 20 * * *", "Asia/Bishkek", NOW), "вт, 27 окт, 20:30", "сегодня, если время ещё не прошло");
  assert.equal(nextScheduledRunRu("0 9 * * *", "Asia/Bishkek", NOW), "ср, 28 окт, 09:00");
  assert.equal(nextScheduledRunRu("0 9 * * 1-5", "Asia/Bishkek", "2026-10-30T10:00:00.000Z"), "пн, 2 ноя, 09:00", "по будням: после пятницы — понедельник");
  assert.equal(nextScheduledRunRu("0 9 * * *", "Europe/Istanbul", NOW), "ср, 28 окт, 12:00", "09:00 Стамбула — 12:00 Бишкека");
  for (const cron of [null, "", "*/15 * * * *", "0 9 1 * *"]) assert.equal(nextScheduledRunRu(cron, "Asia/Bishkek", NOW), null, String(cron));
  assert.equal(dayTimeRu("2026-10-27T07:10:00.000Z", NOW), "сегодня, 13:10");
  assert.equal(dayTimeRu("2026-10-26T12:05:00.000Z", NOW), "вчера, 18:05");
  assert.equal(dayTimeRu("2026-10-20T03:00:00.000Z", NOW), "20 окт, 09:00");
  assert.equal(dayTimeRu(null, NOW), "—");
});

/** Картинки разметки и скрыты ли они от читалки: сами (`aria-hidden`) или предком. Разметка React вложена правильно, хватает стека тегов. */
function imagesOf(markup) {
  const VOID = new Set(["img", "br", "hr", "input", "meta", "link", "source", "wbr"]);
  const open = [];
  const found = [];
  for (const match of markup.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gu)) {
    const [, closing, name, attrs] = match;
    const tag = name.toLowerCase();
    if (closing) { const at = open.map((entry) => entry.tag).lastIndexOf(tag); if (at >= 0) open.length = at; continue; }
    const hidden = /\saria-hidden="true"/u.test(attrs);
    if (tag === "img") found.push({ alt: /\salt="([^"]*)"/u.exec(attrs)?.[1] ?? null, hidden: hidden || open.some((entry) => entry.hidden) });
    else if (!VOID.has(tag) && !attrs.endsWith("/")) open.push({ tag, hidden });
  }
  return found;
}


test("«Обзор» и «История работы» после #1451: «За 7 дней» — числа над графиками; «идёт»; «Итог будет, когда агент закончит» и «Без итога»", async () => {
  const { nextPage } = await views();
  // «Обзор» (14.11.2026): одна карточка «За 7 дней», «Запусков» и «Расход» над своими графиками; «Ждут решения» — на вкладке, не плиткой.
  const overview = strip(nextPage(F.bodyProps("overview")));
  const week = overview.match(/<div[^>]*data-testid="v3-aia-week"[\s\S]*$/u)[0];
  assert.match(week, /aria-labelledby="aia-week-runs"[\s\S]*Запуски по дням[\s\S]*aria-labelledby="aia-week-spend"[\s\S]*Расход по дням/u, "каждое число — над своим графиком");
  assert.doesNotMatch(overview, /data-slot="stat-tile"/u);
  // Расхода за 7 дней не было — половина остаётся со словами, а не пустым графиком.
  const base = F.detail("director");
  const noSpend = strip(nextPage(F.bodyProps("overview", { detail: { ...base, charts: { ...base.charts, spendPerDay: base.charts.spendPerDay.map((point) => ({ ...point, costCents: 0 })) } } })));
  assert.match(noSpend, /Расхода за 7 дней нет\./u);
  assert.match(noSpend, /Запуски по дням/u);
  // «История работы»: идущий запуск — «идёт» и «Итог будет…»; законченный без слов — «Без итога».
  const running = { ...F.RUNS[7], promptPreview: null, summary: null };
  const finished = { ...F.RUNS[0], id: "11111111-1111-4111-8111-0000000000f1", promptPreview: null, summary: null, durationSeconds: null };
  const page = strip(nextPage(F.bodyProps("runs", { runs: F.available({ runs: [running, finished], hasMore: false }) })));
  const rows = page.match(/<tbody[\s\S]*?<\/tbody>/u)[0].match(/<tr[\s\S]*?<\/tr>/gu);
  assert.equal(rows.length, 2);
  assert.match(textOf(rows[0]), /Итог будет, когда агент закончит/u, "идущий запуск без слов — обещание итога, а не прочерк");
  assert.match(textOf(rows[0]), / идёт /u, "время и расход идущего запуска — «идёт» (`\\b` в JS не знает кириллицы)");
  assert.doesNotMatch(textOf(rows[0]), /— · 0,00/u);
  assert.match(textOf(rows[1]), /Без итога/u, "законченный без слов — «Без итога»");
  assert.doesNotMatch(textOf(rows[1]), /Итог будет/u);
  assert.match(textOf(rows[1]), /0,11 \$/u, "у законченного время неизвестно, а расход назван");
  assert.doesNotMatch(textOf(rows[1]), /—/u, "неизвестное время не рисуется прочерком");
});


test("маскоты — декоративные картинки: пустое `alt` и `aria-hidden` (сами или предком) в шапке страницы агента; на хабе и в чате их нет (решение владельца)", async () => {
  const { nextHub, nextPage } = await views();
  assert.deepEqual(imagesOf(strip(nextHub(F.available(F.LIST), true, false))), [], "хаб v2 без маскотов");
  const overview = imagesOf(strip(nextPage(F.bodyProps("overview"))));
  const chat = imagesOf(strip(nextPage(F.bodyProps("command"))));
  const emptyChat = imagesOf(strip(nextPage(F.bodyProps("command", { resume: { runId: null, sendAuthority: false, run: null }, conversations: [] }))));
  const locked = imagesOf(strip(nextPage(F.bodyProps("command", { detail: F.detail("curator-ae", { hasInstructionsOverride: false, enabled: false }), resume: { runId: null, sendAuthority: false, run: null } }))));
  assert.ok(overview.length >= 1, "маскот в шапке вкладок «Страницы агента»");
  // Чат на весь экран (холст «Чат C v2»): вместо маскота — плитка агента со значком, картинок нет ни в разговоре, ни в пустом и закрытом чате.
  for (const [name, images] of [["чат", chat], ["пустой чат", emptyChat], ["закрытый чат", locked]]) assert.deepEqual(images, [], `${name}: без маскотов`);
  for (const image of overview) assert.deepEqual(image, { alt: "", hidden: true }, "обзор: маскот декоративен");
  // Шапка с маскотом не уходит «?» на отдельную строку: ряд не переносится, название сужается само; на телефоне маскот 32 px.
  const header = strip(nextPage(F.bodyProps("overview")));
  assert.match(header, /<div class="flex min-w-0 items-center gap-x-2 gap-y-1 flex-nowrap"><a aria-label="ИИ-агенты"[^>]*sm:hidden"[^>]*>[\s\S]*?<\/a><img [^>]*class="v3-aia-mascot shrink-0 object-contain size-8 sm:size-10"[^>]*\/><h1 class="t-page-title text-fg min-w-0">/u);
});

/* ------------------------------------------------------------------ условия запуска: те же, что у прежнего AgentBody */

test("условия запуска совпадают с прежним видом: слова причины и состояние поля «Чат» по сценариям", async () => {
  const { legacyBody, agentGate } = await views();
  const scenarios = [
    ["готов", {}, {}],
    ["просмотр роли", { preview: true }, {}],
    ["директор, не администратор", { canEdit: false }, {}],
    ["ключ Claude не задан", { runtimeConfigured: false }, {}],
    ["агент выключен", {}, { enabled: false }],
    ["не синхронизирован", {}, { sync: F.sync({ status: "never", claudeAgentId: null, agentVersion: null, environmentId: null, vaultId: null }) }],
    ["правил нет", {}, { key: "curator-ae", enabled: true, hasInstructionsOverride: false }],
  ];
  for (const [name, bodyOver, detailOver] of scenarios) {
    const key = detailOver.key ?? "director";
    const detail = { ...F.detail(key), ...detailOver };
    const props = F.bodyProps("command", { detail, ...bodyOver, resume: { runId: null, sendAuthority: false } });
    const legacy = strip(legacyBody(props));
    const gate = agentGate({ detail, canEdit: props.canEdit, preview: props.preview, runtimeConfigured: props.runtimeConfigured });
    assert.equal(legacy.includes('data-testid="v3-aia-input"'), gate.canRun, `${name}: поле поручения есть тогда и только тогда, когда можно запускать`);
    if (gate.blockedNote) assert.ok(legacy.includes(gate.blockedNote), `${name}: слова причины те же («${gate.blockedNote}»)`);
    else assert.equal(legacy.includes("Писать агенту пока нельзя"), false, `${name}: чат открыт`);
    assert.equal(gate.canRun, gate.blockedNote === null, `${name}: запрет и причина совпадают`);
  }
  // Первый несделанный шаг у администратора.
  assert.equal(agentGate({ detail: F.detail("curator-ae", { hasInstructionsOverride: false }), canEdit: true, preview: false, runtimeConfigured: true }).step, "instructions");
  assert.equal(agentGate({ detail: F.detail("director", { enabled: false }), canEdit: true, preview: false, runtimeConfigured: true }).step, "enable");
  assert.equal(agentGate({ detail: F.detail("director", { sync: F.sync({ status: "never", claudeAgentId: null }) }), canEdit: true, preview: false, runtimeConfigured: true }).step, "sync");
  assert.equal(agentGate({ detail: F.detail("director"), canEdit: false, preview: false, runtimeConfigured: true }).step, null, "не администратору шагов нет");
});

/* ------------------------------------------------------------------ вкладки */

test("шапка страницы агента: «?» с ролью, «Включён» и «Авто» переключателями набора, шесть вкладок-ссылок, число на «На одобрение»", async () => {
  const { nextPage } = await views();
  const page = strip(nextPage(F.bodyProps("overview")));
  assert.match(page, /<h1[^>]*>Директор \/ Аналитик<\/h1>/u);
  assert.match(page, /aria-label="Пояснение: Директор \/ Аналитик"/u);
  assert.doesNotMatch(page, /Считает продажи, воронку/u, "строка роли — за «?»");
  assert.equal((page.match(/role="switch"/gu) ?? []).length, 2, "ровно два переключателя: «Включён» и «Авто»");
  assert.match(page, /data-testid="v3-aia-switch-enabled"/u);
  assert.match(page, /data-testid="v3-aia-switch-auto"/u);
  // «Чат» — явным `?tab=command`: адрес без вкладки у агента, которому нельзя дать задачу, открывает «Обзор» (владелец 27.11.2026).
  for (const [label, tab] of [["Чат", "command"], ["Обзор", "overview"], ["История работы", "runs"], ["На одобрение", "drafts"], ["Правила агента", "instructions"], ["Настройки", "settings"]]) {
    const href = `/ai-agents/director?tab=${tab}`;
    assert.match(page, new RegExp(`<a[^>]*href="${href.replace(/[?]/gu, "\\?")}"[^>]*>(?:<svg[\\s\\S]*?</svg>)?(?:<span[^>]*>)?${label}`, "u"), label);
  }
  assert.match(page, /aria-current="page"[^>]*>(?:<svg[\s\S]*?<\/svg>)?(?:<span[^>]*>)?Обзор/u, "вкладка со значком раздела (13.11.2026)");
  assert.match(page, /На одобрение<\/span><span class="sm:hidden">Одобрение<\/span><span[^>]*>3<span class="sr-only"> ждут решения<\/span><\/span>/u);
  // 25.11.2026: на телефоне у каждой вкладки подпись (короткая), значков без слов нет.
  assert.doesNotMatch(page, /max-sm:sr-only/u);
  // Состояние и переключатели — одной строкой под именем, а не в ряду заголовка.
  assert.match(page, /data-testid="v3-aia-head-row"[\s\S]*data-testid="v3-aia-status"[\s\S]*data-testid="v3-aia-switches-header"/u);
  // 27.11.2026: на телефоне состояние, переключатели и ряд вкладок — одна карточка шапки; ряд прокручивается внутри неё без
  // своей рамки. На компьютере карточка — `sm:contents`, вкладки встают после плашек порядком сетки.
  assert.match(page, /data-testid="v3-aia-head"[\s\S]*data-testid="v3-aia-head-row"[\s\S]*data-aia-card-tabs=""[\s\S]*data-testid="v3-aia-tabs"/u);
  assert.match(page, /class="[^"]*min-w-0 overflow-hidden rounded-card border border-border bg-surface sm:contents"[^>]*data-testid="v3-aia-head"/u);
  assert.match(read("src/components/staff/ai-agents-next/NextAgentTabs.tsx"), /max-sm:border-0 max-sm:bg-transparent/u);
  assert.match(page, /<a[^>]*href="\/ai-agents"[^>]*><svg[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg> ИИ-агенты<\/a>/u, "возврат на старт называется как страница, куда ведёт: «← ИИ-агенты»");
  assert.doesNotMatch(page, /Все ИИ-агенты/u, "«Все ИИ-агенты» обещало список, а открывался старт");
  // Не администратор видит состояние словом, а не переключатели.
  const staff = strip(nextPage(F.bodyProps("overview", { canEdit: false })));
  assert.equal((staff.match(/role="switch"/gu) ?? []).length, 0);
  assert.match(staff, /data-testid="v3-aia-switch-enabled-readonly"[\s\S]*Включён/u);
});

test("предупреждения остаются на виду во всех вкладках: ключ Claude, просмотр роли, синхронизация, правил нет", async () => {
  const { nextPage } = await views();
  const noKey = strip(nextPage(F.bodyProps("runs", { runtimeConfigured: false })));
  assert.match(noKey, /data-testid="v3-aia-key-missing"/u);
  // 13.11.2026: о ключе — одна плашка; чат, «Правила» и «Настройки» её не повторяют.
  for (const tab of ["instructions", "settings"]) {
    const html = strip(nextPage(F.bodyProps(tab, { runtimeConfigured: false })));
    assert.equal((html.match(/Ключ Claude API не задан/gu) ?? []).length, 1, `${tab}: фраза о ключе один раз`);
  }
  // В чате на весь экран плашка стоит над лентой на любой ширине: пустой чат ту же причину не повторяет.
  const chat = strip(nextPage(F.bodyProps("command", { runtimeConfigured: false, resume: { runId: null, sendAuthority: false, run: null } })));
  assert.match(chat, /data-testid="v3-aia-chat-window"[\s\S]*data-testid="v3-aia-key-missing"[\s\S]*Писать агенту пока нельзя/u);
  assert.doesNotMatch(chat, /Ключ Claude API не задан в CRM — его добавляет администратор\./u, "причина сказана плашкой — второй раз не повторяется");
  const preview = strip(nextPage(F.bodyProps("overview", { preview: true, canEdit: false })));
  assert.match(preview, /Вы смотрите раздел глазами роли/u);
  const failed = F.bodyProps("overview", { detail: F.detail("director", { sync: F.sync({ status: "error", error: "сбой сети" }) }) });
  const page = strip(nextPage(failed));
  assert.match(page, /data-testid="v3-aia-sync-error"[\s\S]*Синхронизация с Claude не удалась: Claude вернул ошибку\./u);
  assert.doesNotMatch(page, /сбой сети/u, "технический текст из БД на экран не попадает");
  assert.match(page, /Повторить синхронизацию/u);
  assert.match(strip(nextPage(F.bodyProps("drafts", { needsSync: true }))), /data-testid="v3-aia-needs-sync"[\s\S]*Изменения не отправлены в Claude/u);
  // «Настройки» говорят о синхронизации в своей карточке, а не второй плашкой над вкладками.
  const settings = strip(nextPage(F.bodyProps("settings", { needsSync: true })));
  assert.doesNotMatch(settings, /data-testid="v3-aia-needs-sync"/u);
  assert.match(settings, /data-testid="v3-aia-sync-panel"[\s\S]*Изменения не отправлены в Claude — агент работает по прежним настройкам\./u);
  const noRules = F.detail("curator-ae", { hasInstructionsOverride: false, enabled: false });
  const rules = strip(nextPage(F.bodyProps("instructions", { detail: noRules })));
  assert.match(rules, /data-testid="v3-aia-no-instructions"[\s\S]*Правил нет\. Без них агента не включить\./u);
  // 27.12.2026: к своему тексту код общих правил не добавляет, поэтому поле агента без правил начинается с них; читателю заготовку не показывают.
  assert.match(rules, /<textarea[^>]*>\s*# Общие правила агентов EVO/u);
  assert.doesNotMatch(strip(nextPage(F.bodyProps("instructions", { detail: noRules, canEdit: false }))), /Общие правила агентов EVO/u);
  assert.match(strip(nextPage(F.bodyProps("overview", { detail: noRules }))), /data-testid="v3-aia-setup"[\s\S]*Агент не настроен/u, "три шага запуска вместо пустых блоков");
});

test("«Обзор»: плитки, последний отчёт, графики, «Работа агента»; инструменты и прошлые отчёты в панелях", async () => {
  const { nextPage } = await views();
  const page = strip(nextPage(F.bodyProps("overview")));
  assert.equal((page.match(/data-slot="stat-tile"/gu) ?? []).length, 0, "14.11.2026: плиток нет — числа стоят над своими графиками");
  assert.match(page, /data-testid="v3-aia-week"/u);
  assert.match(page, /За 7 дней/u);
  assert.match(page, /<h3 id="aia-week-runs"[^>]*>Запусков<\/h3>/u);
  assert.match(page, /<h3 id="aia-week-spend"[^>]*>Расход<\/h3>/u);
  assert.match(page, /Последний отчёт/u);
  assert.match(page, /Неделя 12–18 октября/u);
  assert.match(page, /Запуски по дням/u);
  assert.match(page, /Расход по дням/u);
  assert.match(page, /Работа агента/u);
  assert.match(page, /Что делает агент/u);
  assert.match(page, /Прошлые отчёты/u);
  assert.doesNotMatch(page, /data-testid="v3-aia-tool-bars"/u, "столбики инструментов — в панели, не на экране");
  assert.doesNotMatch(page, /Неделя 5–11 октября/u, "прошлые отчёты — в панели");
  assert.doesNotMatch(page, /<details[^>]*data-testid="v3-aia-tools-panel"/u, "инструменты — не раскрывающаяся строка: второстепенное — в панели");
  assert.doesNotMatch(page, />Ждут решения</u, "число черновиков — на вкладке «На одобрение», второй раз на «Обзоре» не повторяется");
  const never = strip(nextPage(F.bodyProps("overview", { detail: F.detail("director", { stats: F.stats({ lastRunAt: null, lastRunStatus: null, runs7d: 0 }), lastDigest: null }) })));
  assert.match(page, /data-testid="v3-aia-status"[^>]*><span>Последний запуск /u, "под именем — когда агент работал последний раз");
  assert.match(never, /data-testid="v3-aia-status"[^>]*>Ещё не запускался</u);
  const busy = strip(nextPage(F.bodyProps("overview", { detail: F.detail("director", { stats: F.stats({ runsRunning: 2 }) }) })));
  assert.match(busy, /Работает: 2 поручения/u);
  assert.match(never, /Запусков ещё не было/u);
  assert.match(never, /Поручить первую задачу/u);
  assert.equal((never.match(/data-slot="stat-tile"/gu) ?? []).length, 0, "у не работавшего агента нет четырёх нулевых плиток");
  assert.doesNotMatch(page, /Что делает агент\s*<span/u, "на кнопке нет числа без единицы: вызовы за 30 дней названы в панели");
  assert.match(read("src/components/staff/ai-agents-next/NextOverviewSheets.tsx"), /Вызовы инструментов за 30 дней: \$\{total\}/u, "единица и период — в описании панели, а не на кнопке");
});

test("«Работа агента»: выключенный агент — одно предупреждение, а не по одному под каждым фактом; один факт занимает всю ширину", async () => {
  const { nextPage } = await views();
  const off = F.detail("director", { enabled: false, triggerWebsiteLead: true, triggerWhatsappInbound: true });
  const both = strip(nextPage(F.bodyProps("overview", { detail: off })));
  assert.equal((both.match(/Агент выключен — не запускается\./gu) ?? []).length, 1, "расписание и события, а предупреждение одно");
  assert.match(both, /Расписание[\s\S]*Реагирует на события[\s\S]*Агент выключен — не запускается\./u, "одна строка под обоими фактами");
  assert.match(both, /<dl class="grid gap-x-4 gap-y-3 grid-cols-1 @md:grid-cols-2"/u, "два факта — по половине от 28rem блока, на телефоне столбцом");
  const single = strip(nextPage(F.bodyProps("overview", { detail: F.detail("director", { enabled: false }) })));
  assert.equal((single.match(/Агент выключен — не запускается\./gu) ?? []).length, 1);
  assert.match(single, /<dl class="grid gap-x-4 gap-y-3 grid-cols-1"/u, "один факт (расписание) — на всю ширину, а не в половине");
  const nothing = strip(nextPage(F.bodyProps("overview", { detail: F.detail("director", { enabled: false, scheduleCron: null }) })));
  assert.doesNotMatch(nothing, /Агент выключен — не запускается\./u, "нечего не запускать — предупреждения нет");
  assert.doesNotMatch(strip(nextPage(F.bodyProps("overview"))), /Агент выключен/u, "включённый — без предупреждения");
});

test("«История работы»: таблица запусков, строка открывает панель; карточки телефона; «Показать ещё» — прежним адресом", async () => {
  const { nextPage } = await views();
  const page = strip(nextPage(F.bodyProps("runs", { runs: F.available({ runs: F.RUNS_MANY, hasMore: true }) })));
  assert.match(page, /data-slot="data-table"/u);
  assert.match(page, /role="region"[^>]*aria-label="История работы агента"/u);
  assert.match(page, /Подготовь недельный отчёт за прошлую неделю/u);
  assert.match(page, /Остановлен по лимиту/u);
  assert.match(page, /Дневной лимит на WhatsApp исчерпан/u, "причина остановки — словами, а не пустой итог");
  assert.match(page, /href="\/ai-agents\/director\?tab=runs&amp;limit=60"/u, "тот же шаг чтения, что раньше");
  assert.match(page, /data-slot="data-table-cards"/u, "карточки для телефона рядом с таблицей");
  // Сервер отдал «последние 30 и есть ещё»: один листатель, без «1–25 из 30», поиск назван поиском среди показанных.
  assert.equal((page.match(/<tbody[\s\S]*?<\/tbody>/u)[0].match(/<tr/gu) ?? []).length, 30, "все загруженные запуски — без страниц таблицы");
  assert.doesNotMatch(page, /data-slot="data-table-pagination"|\d+–\d+ из \d+/u, "общего числа и второго листателя нет");
  assert.match(page, /data-testid="v3-aia-runs-more"[\s\S]*Показать ещё[\s\S]*Показаны последние 30 запусков/u);
  assert.match(page, /placeholder="Поиск среди показанных"/u);
  const whole = strip(nextPage(F.bodyProps("runs")));
  assert.doesNotMatch(whole, /Показать ещё|Показаны последние|data-testid="v3-aia-runs-more"/u, "загружено всё — ни кнопки, ни оговорки");
  assert.match(whole, /placeholder="Поиск по поручениям"/u);
  const capped = strip(nextPage(F.bodyProps("runs", { runsLimit: 120, runs: F.available({ runs: F.RUNS_MANY, hasMore: true }) })));
  assert.doesNotMatch(capped, /Показать ещё/u, "потолок чтения — кнопки нет");
  assert.match(capped, /Показаны последние 30 запусков/u, "а оговорка остаётся: показано не всё");
  const empty = strip(nextPage(F.bodyProps("runs", { runs: F.available({ runs: [], hasMore: false }) })));
  assert.match(empty, /Запусков ещё не было/u);
  assert.match(empty, /href="\/ai-agents\/director"[^>]*>Поручить/u);
});

test("запуск целиком: карточка, действия таблицей (ошибка первой), черновики запуска, переписка по кнопке; нет такого запуска — слова", async () => {
  const { nextPage } = await views();
  const props = F.bodyProps("runs", { runId: F.RUN_DETAIL.run.id, run: F.available(F.RUN_DETAIL), runs: null });
  const page = strip(nextPage(props));
  assert.match(page, /data-testid="v3-aia-run-detail"/u);
  assert.match(page, /1 действие не выполнено/u, "«Готово» при ошибках говорит об этом");
  const firstRow = page.match(/<tbody[^>]*>\s*<tr[^>]*>([\s\S]*?)<\/tr>/u)?.[1] ?? "";
  assert.match(firstRow, /ошибка · лимит запросов/u, "неудавшееся действие — первым");
  assert.match(page, /Черновики этого запуска/u);
  assert.match(page, /Показать переписку/u);
  assert.match(page, /Технические данные/u);
  assert.doesNotMatch(page, /Читается у Claude, в CRM не хранится\./u, "пояснение — за «?»");
  assert.match(strip(nextPage(F.bodyProps("runs", { runId: "11111111-1111-4111-8111-000000000077", run: { status: "missing" }, runs: null }))), /data-testid="v3-aia-run-missing"[\s\S]*Такого запуска нет\./u);
  assert.match(strip(nextPage(F.bodyProps("runs", { runs: { status: "unavailable" } }))), /Не удалось загрузить запуски\./u);
  assert.match(strip(nextPage(F.bodyProps("runs", { runs: { status: "not_ready" } }))), /Раздел готовится/u);
});

test("«На одобрение»: ряд «Ждут решения · Все», таблица, строка открывает панель; не имеющему права — слова", async () => {
  const { nextPage } = await views();
  const page = strip(nextPage(F.bodyProps("drafts")));
  assert.match(page, /Ждут решения<span[^>]*>3<\/span>/u);
  assert.match(page, /Все<span[^>]*>5<\/span>/u);
  assert.match(page, /WhatsApp · Клиент Синтетический 1/u);
  assert.match(page, /Портал студента · Клиент Синтетический 3/u);
  assert.doesNotMatch(page, /data-testid="v3-aia-draft"/u, "карточка черновика — в панели, не в списке");
  assert.doesNotMatch(page, /data-testid="v3-aia-drafts-readonly"/u);
  assert.match(strip(nextPage(F.bodyProps("drafts", { canManage: false }))), /data-testid="v3-aia-drafts-readonly"[\s\S]*Решает сотрудник с правом управлять ИИ-агентами\./u);
  // Риск виден в строке, не открывая её: здоровый черновик — слово «Ждёт решения», без строк; остался в очереди — с причиной; срок близок — с «действует до».
  const rows = page.match(/<tbody[\s\S]*?<\/tbody>/u)[0].match(/<tr[\s\S]*?<\/tr>/gu);
  assert.equal(rows.length, 3, "под «Ждут решения» — только ждущие, как отдаёт сервер");
  assert.doesNotMatch(rows[0], /Остаётся в очереди|действует до/u);
  assert.match(rows[1], /data-testid="v3-aia-draft-note"[^>]*>Остаётся в очереди: WhatsApp сейчас не подключён/u);
  assert.match(rows[2], /data-testid="v3-aia-draft-expires"[^>]*>действует до /u);
  // 13.11.2026: над тремя строками поиск не нужен — он появляется, когда строк больше пяти.
  assert.doesNotMatch(page, /placeholder="Поиск по черновикам"/u);
  assert.doesNotMatch(page, /data-slot="data-table-pagination"|\d+–\d+ из \d+|v3-aia-drafts-capped/u, "список ограничен сервером: ни «из N», ни второго листателя");
  assert.match(page.match(/<ul class="grid grid-cols-1 gap-2 md:hidden"[\s\S]*?<\/ul>/u)[0], /line-clamp-2 break-words t-meta text-fg-3 md:hidden">Здравствуйте!/u, "на телефоне ответ агента — вторая строка заголовка карточки");
  const all = strip(nextPage(F.bodyProps("drafts", { draftsFilter: "all" })));
  assert.match(all, /Отправлен<\/span>/u, "вкладка «Все» показывает и решённые");
  // Сервер отдаёт последние 50: когда в очереди больше, экран так и говорит и не называет 50 общим числом.
  const big = { drafts: F.DRAFTS.drafts, counts: { ...F.DRAFTS.counts, pending: 140 } };
  const capped = strip(nextPage(F.bodyProps("drafts", { drafts: F.available(big) })));
  assert.match(capped, /data-testid="v3-aia-drafts-capped"[^>]*>Показаны последние 3 из 140/u);
  assert.match(capped, /placeholder="Поиск среди показанных"/u);
  assert.match(capped, /Ждут решения<span[^>]*>140<\/span>/u, "число на вкладке — настоящее");
  const none = strip(nextPage(F.bodyProps("drafts", { drafts: F.available({ drafts: [], counts: { pending: 0, approved: 0, sending: 0, sent: 0, discarded: 0, failed: 0, expired: 0 } }) })));
  assert.match(none, /Нет черновиков, которые ждут решения\./u);
  assert.doesNotMatch(none, /Ждут решения<span/u, "ряда нет, пока черновиков не было вообще");
});

test("«Правила агента» и «Настройки»: карточки набора; не администратор читает; пояснения за «?»", async () => {
  const { nextPage } = await views();
  const rules = strip(nextPage(F.bodyProps("instructions")));
  assert.match(rules, /Правила агента/u);
  assert.match(rules, /Стандартные правила EVO/u);
  assert.doesNotMatch(rules, /Общие правила EVO/u, "27.12.2026: у агента одно поле, отдельных общих правил нет");
  // 13.11.2026: правила открываются размеченными («Просмотр»), поле — во вкладке «Править».
  assert.match(rules, /data-testid="v3-aia-instructions-view"/u);
  assert.match(rules, /data-testid="v3-aia-instructions-edit-tab"[^>]*>(?:<svg[^]*?<\/svg>)?Править</u);
  assert.doesNotMatch(rules, /<details/u);
  // План владельца 01.01.2027: общие запреты добавляются всегда и свёрнуты над текстом; со стандартными правилами сравнивать нечего.
  assert.match(rules, /data-testid="v3-aia-prohibitions"[\s\S]*aria-expanded="false"[\s\S]*Общие запреты[\s\S]*добавляются к правилам всегда/u);
  assert.doesNotMatch(rules, /v3-aia-instructions-diff-tab/u);
  const own = F.detail("director", { instructionsOverride: "Свои правила директора." });
  for (const canEdit of [true, false]) {
    const custom = strip(nextPage(F.bodyProps("instructions", { detail: own, canEdit })));
    assert.match(custom, /data-testid="v3-aia-instructions-diff-tab"[^>]*>(?:<svg[^]*?<\/svg>)?Отличия</u, `${canEdit}`);
    assert.match(custom, /v3-aia-prohibitions/u);
    assert.equal(/v3-aia-instructions-edit-tab/u.test(custom), canEdit, `${canEdit}: «Править» только администратору`);
  }
  const readOnly = strip(nextPage(F.bodyProps("instructions", { canEdit: false })));
  assert.doesNotMatch(readOnly, /<textarea/u);
  assert.match(readOnly, /aria-label="Текст правил агента"/u);
  const settings = strip(nextPage(F.bodyProps("settings")));
  for (const title of ["Модель и расход", "Расписание и события", "Синхронизация с Claude"]) assert.match(settings, new RegExp(title, "u"), title);
  assert.equal((settings.match(/>Технические данные</gu) ?? []).length, 1, "одна кнопка «Технические данные»: ID агента правится в её панели, пустой карточки «Агент в Claude» нет");
  assert.doesNotMatch(settings, /<h[23][^>]*>Агент в Claude</u);
  assert.doesNotMatch(settings, /Сохранить настройки/u, "14.11.2026: без правок запертой «Сохранить» нет — панель появляется с первой правкой");
  assert.match(settings, /Лимит на WhatsApp/u, "дневной лимит остаётся на виду");
  assert.doesNotMatch(settings, /0 — без потолка\./u, "пояснение к потолку — за «?»");
  assert.doesNotMatch(settings, /ID агента в Claude/u, "технический ID — за кнопкой «Технические данные»");
  const read = strip(nextPage(F.bodyProps("settings", { canEdit: false })));
  assert.match(read, /data-testid="v3-aia-settings-read"/u);
  assert.match(read, /Параметры агента/u);
  assert.doesNotMatch(read, /Параметры меняет системный администратор\./u, "пояснение — за «?»");
  assert.doesNotMatch(read, /data-testid="v3-aia-settings-save"/u);
});

test("«Отличия» правил: свои строки «+», убранные зачёркнуты, рядом — заголовок; остальное сворачивается", async () => {
  const standard = ["# Роль", "## Продажи", "Здравствуй.", "Уточни имя.", "", "## Цены", "Цены — из фактов.", "Уточни срок."].join("\n");
  const own = standard.replace("Цены — из фактов.", "Цены называй сразу.");
  assert.deepEqual(diffLines(standard, standard).filter((line) => line.kind !== "same"), []);
  assert.deepEqual(diffBlocks(diffLines(standard, standard)), []);
  assert.deepEqual(diffLines(standard, own).filter((line) => line.kind !== "same"), [
    { kind: "standard", text: "Цены — из фактов." }, { kind: "own", text: "Цены называй сразу." },
  ]);
  const blocks = diffBlocks(diffLines(standard, own));
  assert.deepEqual(blocks[0], { kind: "skip", count: 4 }, "далёкое от правки свёрнуто");
  assert.deepEqual(blocks.slice(1).map((block) => block.text), ["## Цены", "Цены — из фактов.", "Цены называй сразу.", "Уточни срок."], "раздел правки и строка рядом");
  const { rulesDiff } = await views();
  const markup = rulesDiff(standard, own);
  assert.match(markup, /line-through[^"]*"><span class="sr-only">Только в стандартных: <\/span>Цены — из фактов\./u);
  assert.match(markup, /<span class="sr-only">Только в вашем тексте: <\/span>Цены называй сразу\./u);
  assert.match(markup, /Строк без изменений: 4/u);
  assert.match(rulesDiff(standard, `${standard}\n`), /Отличий от стандартных нет\./u);
  assert.match(rulesDiff(standard, `${standard}\n#1 по важности`), />#1 по важности</u, "решётки снимаются только у заголовков");
});

test("«Своё…» — пункт «Как часто», поле cron только у своего расписания; без расписания нет поля поручения (13.11.2026)", async () => {
  const { nextPage } = await views();
  const normal = strip(nextPage(F.bodyProps("settings")));
  assert.doesNotMatch(normal, /Своё расписание \(cron\)/u, "отдельной кнопки cron нет — это пункт списка");
  assert.doesNotMatch(normal, /id="aia-cron"/u);
  const custom = strip(nextPage(F.bodyProps("settings", { detail: F.detail("director", { scheduleCron: "5 4 1 * *" }) })));
  assert.match(custom, /id="aia-cron"/u, "своё расписание: поле на месте");
  assert.match(custom, /id="aia-prompt"/u, "есть расписание — есть поручение");
  const none = strip(nextPage(F.bodyProps("settings", { detail: F.detail("director", { scheduleCron: null }) })));
  assert.doesNotMatch(none, /id="aia-prompt"/u, "«Как часто: Нет» — поля поручения нет");
});

test("панель запуска: у поручения нет подписи «Поручение» под заголовком «Поручение»; поручение и итог одного размера", async () => {
  const { runSheet } = await views();
  const props = { agentKey: "director", viewerMembershipId: F.ACTOR.membershipId, canAct: true, canStopAny: true, canRun: true };
  const command = strip(runSheet({ ...props, run: F.RUNS[0] }));
  assert.doesNotMatch(command, /<h3[^>]*>Поручение<\/h3>/u, "для поручения подпись лишняя: заголовок панели уже «Поручение»");
  assert.match(command, /<p class="[^"]*t-body text-fg">Подготовь недельный отчёт/u, "поручение — тем же кеглем, что итог агента");
  assert.doesNotMatch(command, /t-body-compact text-fg">Подготовь/u);
  const scheduled = strip(runSheet({ ...props, run: F.RUNS[1] }));
  assert.match(scheduled, /<h3[^>]*>Поручение<\/h3>/u, "у запуска не по поручению заголовок панели другой, подпись остаётся");
});

test("карточка черновика в панели: без рамки и повторного заголовка, состояние и ссылка на переписку остаются; прежний вид не изменился", async () => {
  const { draftCard } = await views();
  const CONVERSATION = "11111111-1111-4111-8111-0000000000c2";
  const draft = { ...F.DRAFTS_ALL.drafts[1], conversationId: CONVERSATION };
  const props = { draft, canManage: true, now: F.NOW };
  const legacy = strip(draftCard(props));
  const bare = strip(draftCard({ ...props, bare: true }));
  assert.match(legacy, /<article class="rounded-card border border-border bg-surface p-4"/u, "прежняя карточка — как была");
  assert.match(legacy, /<h3 id="aia-draft-dr-2"[^>]*>WhatsApp · <a[^>]*>Клиент Синтетический 2<\/a><\/h3>/u);
  assert.doesNotMatch(bare, /<article class=|<h3|Клиент Синтетический 2<\/a>/u, "ни рамки, ни заголовка с адресатом: он в заголовке панели");
  assert.match(bare, /Ждёт решения/u, "слово состояния остаётся");
  assert.match(bare, new RegExp(`href="/inbox\\?conversation=${CONVERSATION}"[^>]*>Открыть чат`, "u"), "переписка по-прежнему в один шаг");
  assert.match(bare, /Остаётся в очереди: WhatsApp сейчас не подключён/u, "причина — до того, как одобрять");
  assert.match(bare, /Подключите WhatsApp/u);
  assert.match(strip(draftCard({ ...props, bare: true, draft: F.DRAFTS_ALL.drafts[2] })), /действует до /u, "близкий срок остаётся в панели");
  assert.match(bare, /data-testid="v3-aia-approve"/u, "решение — теми же кнопками");
});

test("Wazzup: черновик с `receive_only` копируется, а подписи «Только чтение…» нет ни на карточке, ни в строке очереди (владелец 27.12)", async () => {
  const { draftCard, nextPage } = await views();
  const [whatsapp, , portal] = F.DRAFTS_RECEIVE_ONLY.drafts;
  const props = { draft: whatsapp, canManage: true, now: F.NOW };
  const legacy = strip(draftCard(props));
  const bare = strip(draftCard({ ...props, bare: true }));
  const NO_LINE = /Только чтение|amoCRM|v3-aia-draft-readonly/u;
  const COPY = /<button[^>]*data-testid="v3-aia-copy-text"[^>]*>Скопировать текст</u;
  for (const [name, html] of [["прежняя карточка", legacy], ["карточка в панели", bare]]) {
    assert.doesNotMatch(html, NO_LINE, `${name}: подписи нет`);
    assert.match(html, /<textarea/u, `${name}: текст можно поправить`);
    assert.match(html, COPY, `${name}: кнопка копирования`);
    assert.doesNotMatch(html, /Остаётся в очереди|Подключите WhatsApp/u, `${name}: это не сбой подключения`);
    assert.match(html, /data-testid="v3-aia-approve"[\s\S]*data-testid="v3-aia-discard"/u, `${name}: решение теми же кнопками`);
  }
  // Всё, что ниже заголовка, у обоих видов одно и то же.
  const tail = (html) => html.slice(html.indexOf("<textarea"));
  assert.equal(tail(bare), tail(legacy));
  // Главное действие - копирование (как у обычного «Одобрить»), «Одобрить» остаётся вторичной кнопкой.
  const cls = (html, id) => html.match(new RegExp(`<button[^>]*class="([^"]*)"[^>]*data-testid="${id}"`, "u"))?.[1];
  const ordinary = strip(draftCard({ ...props, bare: true, draft: F.DRAFTS_ALL.drafts[0] }));
  assert.equal(cls(bare, "v3-aia-copy-text"), cls(ordinary, "v3-aia-approve"));
  assert.notEqual(cls(bare, "v3-aia-approve"), cls(ordinary, "v3-aia-approve"));
  assert.doesNotMatch(ordinary, /v3-aia-copy-text/u, "обычный черновик копирования не получает");
  // Без права решать: копирование остаётся (продавцу надо отправить текст), решающих кнопок и поля нет.
  const viewer = strip(draftCard({ ...props, bare: true, canManage: false }));
  assert.doesNotMatch(viewer, NO_LINE);
  assert.match(viewer, COPY);
  assert.doesNotMatch(viewer, /v3-aia-approve|v3-aia-discard|<textarea/u);
  // Решённый черновик и черновик кабинета студента копирования не получают.
  for (const draft of [{ ...whatsapp, status: "sent", sentAt: F.NOW, decidedAt: F.NOW }, { ...whatsapp, status: "discarded", decidedAt: F.NOW }, portal]) {
    assert.doesNotMatch(strip(draftCard({ ...props, bare: true, draft })), /v3-aia-copy-text/u, `${draft.status}/${draft.channel}`);
  }
  // Строка очереди: у WhatsApp под «Ждёт решения» ничего нет; кабинет студента - прежние слова.
  const page = strip(nextPage(F.bodyProps("drafts", { drafts: F.available(F.DRAFTS_RECEIVE_ONLY) })));
  const rows = page.match(/<tbody[\s\S]*?<\/tbody>/u)[0].match(/<tr[\s\S]*?<\/tr>/gu);
  assert.equal(rows.length, 3);
  for (const row of rows.slice(0, 2)) {
    assert.match(row, /Ждёт решения/u);
    assert.doesNotMatch(row, /v3-aia-draft-note|Только чтение|Остаётся в очереди/u);
  }
  assert.match(rows[2], /data-testid="v3-aia-draft-note"/u, "у чужого канала слова прежние");
});

test("рамка страницы агента — `PageShell` набора со слотом `back`; ключевые утилиты переключателя запертого вида в наборе", async () => {
  const { nextPage } = await views();
  const page = strip(nextPage(F.bodyProps("overview")));
  assert.match(page, /<main data-testid="v3-ai-agent-page" class="mx-auto w-full px-4 py-8 sm:px-6 max-w-\[1240px\]"><a[^>]*href="\/ai-agents"[^>]*>[\s\S]*ИИ-агенты<\/a><div data-slot="page-header"/u, "возврат стоит над шапкой в той же рамке, что хаб");
  assert.match(read("src/components/staff/ai-agents-next/NextAgentPage.tsx"), /<PageShell[\s\S]*?back=\{<NextBackLink phone="arrow" \/>\}/u, "на телефоне возврат стрелкой перед маскотом");
  assert.match(read("src/components/staff/ai-agents-next/NextAgentUnavailable.tsx"), /<PageShell[^>]*back=\{<NextBackLink \/>\}/u);
  assert.doesNotMatch(read("src/components/staff/ai-agents-next/NextAgentPage.tsx") + read("src/components/staff/ai-agents-next/NextAgentUnavailable.tsx"), /<main\b/u, "своей рамки <main> у страниц нет");
  const sw = read("src/components/ui/switch.tsx");
  for (const cls of ["aria-disabled:cursor-not-allowed", "aria-disabled:border-border", "aria-disabled:bg-surface-2", "aria-disabled:data-checked:bg-fg-3"]) assert.ok(sw.includes(cls), `переключатель с aria-disabled выглядит запертым: ${cls}`);
});

test("«Чат» на весь экран (холст «Чат C v2»): панель «← ИИ-агенты», агент, «Новый чат», разговоры по дням; шапка с названием и «⋯», фон Эви, черновики в ответе", async () => {
  const { nextPage } = await views();
  const agents = [
    { key: "director", title: "Директор / Аналитик", glyph: { kind: "trend" }, status: { word: "Готово", tone: "neutral", icon: "check" }, href: "/ai-agents/director" },
    { key: "sales", title: "Продажи (Closer)", glyph: { kind: "chat" }, status: { word: "Работает", tone: "working", icon: "bars" }, href: "/ai-agents/sales" },
  ];
  const chat = strip(nextPage(F.bodyProps("command", { chat: { agents, drafts: F.RUN_DETAIL.drafts } })));
  assert.match(chat, /<main data-testid="v3-ai-agent-page" data-aia-full=""/u, "рамка на весь экран: оболочка прячет меню (staff.css)");
  assert.match(chat, /<nav aria-label="Разговоры с агентом"[^>]*data-testid="v3-aia-sidebar"/u);
  assert.match(chat, /data-testid="v3-aia-chat-back" href="\/ai-agents"/u, "«← ИИ-агенты» — на хаб");
  assert.match(chat, /data-testid="v3-aia-agent-switch"/u, "агентов роли больше одного — меню агентов");
  assert.match(chat, /data-testid="v3-aia-new"/u);
  assert.match(chat, /<h2[^>]*>Сегодня<\/h2>/u, "свои разговоры по дням");
  assert.match(chat, /class="v3-evi-bg /u, "окно чата — на фоне Эви");
  assert.equal((chat.match(/<h1/gu) ?? []).length, 1);
  assert.match(chat, /<h1 class="min-w-0 truncate t-page-title text-fg" data-testid="v3-aia-chat-title">Подготовь недельный отчёт за прошлую неделю<\/h1>/u, "h1 — название разговора (первое сообщение)");
  assert.match(chat, /aria-label="Ещё" data-testid="v3-aia-more"/u);
  assert.match(chat, /data-testid="v3-aia-send"/u);
  assert.match(chat, /<ul aria-label="Черновики ответов"[\s\S]*data-testid="v3-aia-draft"[\s\S]*Клиент Синтетический 1[\s\S]*Одобрить и отправить/u, "черновик разговора — в ответе агента");
  assert.doesNotMatch(chat, /role="switch"|data-testid="v3-aia-tabs"|v3-aia-focus-toggle|<img/u, "без шапки страницы агента, кнопки «На весь экран» и маскотов");
  // Результат решения («Отправлено», «Отклонён») — «живая» строка, куда уходит фокус, пока кнопки исчезают: не <body>.
  const sentDraft = { ...F.RUN_DETAIL.drafts[0], status: "sent", sentAt: F.RUN_DETAIL.drafts[0].createdAt, decidedByName: "Менеджер Синтетический" };
  const sentChat = strip(nextPage(F.bodyProps("command", { chat: { agents, drafts: [sentDraft] } })));
  assert.match(sentChat, /<p tabindex="-1" role="status" class="[^"]*text-ok" data-testid="v3-aia-draft-sent">/u, "«Отправлено» — role=status, принимает фокус программно");
  const discarded = strip(nextPage(F.bodyProps("command", { chat: { agents, drafts: [{ ...sentDraft, status: "discarded", sentAt: null }] } })));
  assert.match(discarded, /<p tabindex="-1" role="status" class="[^"]*" data-testid="v3-aia-draft-state">/u, "состояние отклонённого — тоже");
  // WhatsApp через Wazzup: черновик в чате копируется, подписи «Только чтение…» нет (владелец 27.12).
  const wazzupDraft = { ...F.RUN_DETAIL.drafts[0], channel: "whatsapp", status: "pending", failureCode: "receive_only" };
  const wazzup = strip(nextPage(F.bodyProps("command", { chat: { agents, drafts: [wazzupDraft] } })));
  assert.match(wazzup, /data-testid="v3-aia-copy-text"/u);
  assert.doesNotMatch(wazzup, /Только чтение|amoCRM|v3-aia-draft-readonly/u);
  const draftSource = read("src/components/staff/ai-agents-next/NextChatDraft.tsx");
  assert.match(draftSource, /regain\.current = Boolean\(card\.current\?\.contains\(document\.activeElement\)\);/u, "фокус запоминается, только если он был в карточке");
  assert.match(draftSource, /result\.current \?\? card\.current\?\.querySelector<HTMLElement>\('\[data-testid="v3-aia-approve"\]'\)/u, "результат — на строку, отказ — снова на «Одобрить и отправить»");
  assert.doesNotMatch(draftSource, /next\.focus|nextElementSibling/u, "следующий черновик фокус сам не получает: второе «Enter» не отправило бы его без чтения");
  // Агент роли один — меню нет, остаётся строка с агентом.
  const single = strip(nextPage(F.bodyProps("command", { chat: { agents: agents.slice(0, 1), drafts: [] } })));
  assert.doesNotMatch(single, /data-testid="v3-aia-agent-switch"/u);
  assert.match(single, /data-testid="v3-aia-agent-current"/u);
  // Новый чат: шапка без названия, h1 — имя агента, его роль одним предложением, примеры поручений.
  const fresh = strip(nextPage(F.bodyProps("command", { resume: { runId: null, sendAuthority: false, run: null }, chat: { agents, drafts: [] } })));
  assert.equal((fresh.match(/<h1/gu) ?? []).length, 1);
  assert.match(fresh, /data-testid="v3-aia-intro"[\s\S]*<h1 class="t-page-title text-fg">Директор \/ Аналитик<\/h1>/u);
  assert.match(fresh, /data-testid="v3-aia-starters"/u);
  assert.match(fresh, /aria-current="true"[^>]*data-testid="v3-aia-new"/u, "«Новый чат» отмечен");
});

/* ------------------------------------------------------------------ переключатели и права */

test("«Авто» у «Партнёров» — ежедневный запуск по расписанию, а не отправка клиентам", async () => {
  const { switches } = await views();
  const props = { agentKey: "b2b", enabled: true, autoSend: false, configVersion: 3, hasInstructions: true, canEdit: true };
  const auto = (markup) => strip(markup).match(/<button[^>]*id="aia-sw-auto-b2b"[^>]*>/u)[0];
  assert.match(auto(switches({ ...props, scheduleCron: "0 9 * * *" })), /aria-checked="true"/u, "есть расписание — «Авто» горит");
  assert.match(auto(switches({ ...props, scheduleCron: null })), /aria-checked="false"/u, "нет расписания — не горит, даже если бы база хранила отправку");
  assert.match(auto(switches({ ...props, autoSend: true, scheduleCron: null })), /aria-checked="false"/u);
  const readonly = strip(switches({ ...props, scheduleCron: "0 9 * * *", canEdit: false }));
  assert.match(readonly, /data-testid="v3-aia-switch-auto-readonly"/u);
  assert.doesNotMatch(readonly, /role="switch"/u);
});

test("«Включён» и «Авто»: заперты без правил, ведут к их написанию; не администратору — слова", async () => {
  const { switches } = await views();
  const locked = strip(switches({ agentKey: "curator-ae", enabled: false, autoSend: false, configVersion: 3, hasInstructions: false, canEdit: true }));
  assert.match(locked, /data-testid="v3-aia-switch-needs-instructions"[^>]*>Сначала напишите правила/u);
  assert.match(locked, /href="\/ai-agents\/curator-ae\?tab=instructions"/u);
  const free = strip(switches({ agentKey: "director", enabled: true, autoSend: true, configVersion: 3, hasInstructions: true, canEdit: true }));
  assert.doesNotMatch(free, /v3-aia-switch-needs-instructions/u);
  assert.match(free, /<button[^>]*id="aia-sw-auto-director"[^>]*>/u);
  assert.match(free.match(/<button[^>]*id="aia-sw-auto-director"[^>]*>/u)[0], /aria-checked="true"/u, "«Авто» включён");
  assert.match(free.match(/<button[^>]*id="aia-sw-enabled-director"[^>]*>/u)[0], /aria-checked="true"/u, "«Включён» включён");
  const readonly = strip(switches({ agentKey: "director", enabled: true, autoSend: true, configVersion: 3, hasInstructions: true, canEdit: false }));
  assert.doesNotMatch(readonly, /role="switch"/u);
  assert.match(readonly, /Включён/u);
  assert.match(readonly, /Авто: вкл/u);
  // Выключенный агент: «Авто» не горит ни у администратора, ни в слове (даже если в базе значение осталось), и не включается.
  const offAuto = strip(switches({ agentKey: "director", enabled: false, autoSend: true, configVersion: 3, hasInstructions: true, canEdit: true }));
  const offAutoSwitch = offAuto.match(/<button[^>]*id="aia-sw-auto-director"[^>]*>/u)[0];
  assert.match(offAutoSwitch, /aria-checked="false"/u, "у выключенного агента «Авто» не горит");
  assert.match(offAutoSwitch, /aria-disabled="true"/u, "и заперт, пока агент выключен");
  const offReadonly = strip(switches({ agentKey: "director", enabled: false, autoSend: true, configVersion: 3, hasInstructions: true, canEdit: false }));
  assert.doesNotMatch(offReadonly, /Авто: вкл/u, "не администратору «Авто: вкл» у выключенного не говорится");
});

/* ------------------------------------------------------------------ каталог текстов остаётся на сервере */

/** Файлы, которые войдут в клиентский файл от `entry`: значения и ленивые `import()`; `import type` и серверные действия граф не продолжают. */
function clientGraph(entry) {
  const seen = new Set();
  const queue = [entry];
  const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`].find((file) => /\.tsx?$/u.test(file) && existsSync(root(file)));
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = read(file);
    if (/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/u.test(source)) continue; // клиент получает ссылку на действие, не код
    const ids = [
      ...[...source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gu)].map((match) => match[1]),
      ...[...source.matchAll(/(?:^|\n)\s*import\s*["']([^"']+)["']/gu)].map((match) => match[1]),
      ...[...source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/gu)].map((match) => match[1]),
    ];
    for (const id of ids) {
      const base = id.startsWith("@/") ? `src/${id.slice(2)}` : id.startsWith(".") ? join(file, "..", id) : null;
      const next = base && resolveFile(base);
      if (next) queue.push(next);
    }
  }
  return seen;
}

test("клиентский граф нового вида «ИИ-агентов» не содержит каталог текстов агентов (он остаётся на сервере)", () => {
  const graph = clientGraph("src/components/staff/ai-agents-next/NextAgentsLazy.tsx");
  for (const file of ["NextHub.tsx", "NextHubComposer.tsx", "NextAgentTab.tsx", "NextRules.tsx", "NextSettings.tsx", "agent-gate.ts"]) assert.ok(graph.has(`src/components/staff/ai-agents-next/${file}`), `обход графа дошёл до ${file}`);
  assert.ok(graph.size > 40, `граф разобран (${graph.size} файлов)`);
  const leaked = [...graph].filter((file) => file.startsWith("src/content/ai-agents/") || file.includes("next-defaults"));
  assert.deepEqual(leaked, [], "каталог текстов (30 КБ gzip) уходил бы в публичный /_next/static: страница отдаёт новому виду только нужное вкладке");
  // Серверный помощник нельзя подключить из клиентского модуля: `server-only` остановит сборку.
  assert.match(read("src/lib/server/ai-agents/next-defaults.ts"), /^import "server-only";/u);
});

test("«Мозг агента»: папки читаются только администратору и только на «Настройках»; «Университеты» — у кого они есть", async () => {
  const { agentPage, agentElement } = await views();
  const open = async (actor, key, search, extra) => { globalThis.__brainCalls = []; const { props } = await agentElement(world(actor, "next", extra), key, search); return { brain: props.brain, calls: globalThis.__brainCalls }; };
  const own = await open(ADMIN, "sales", { tab: "settings", folder: "facts" });
  assert.deepEqual(own.calls, [["sales", ""], ["sales", "facts"]], "ряд папок и открытая папка");
  assert.deepEqual([own.brain.folder, own.brain.read.status, own.brain.hasCatalog], ["facts", "available", true]);
  assert.match(strip(await agentPage(world(ADMIN, "next"), "sales", { tab: "settings" })), /data-testid="v3-aia-brain"/u);
  // У «Директора» поиска по вузам нет: папки в ряду нет, и её адрес ведёт к словам «Такой папки больше нет».
  const director = await open(ADMIN, "director", { tab: "settings", folder: "catalog" });
  assert.deepEqual([director.brain.hasCatalog, director.brain.read.status], [false, "missing"]);
  assert.match(strip(await agentPage(world(ADMIN, "next"), "director", { tab: "settings", folder: "catalog" })), /Такой папки больше нет\./u);
  for (const [label, actor, key, search, extra] of [
    ["продажник", STAFF, "sales", { tab: "settings" }, STAFF_LIST], ["куратор", CURATOR, "curator-cn", { tab: "settings" }, STAFF_LIST],
    ["просмотр роли", PREVIEW_CURATOR, "curator-cn", { tab: "settings" }, undefined], ["другая вкладка", ADMIN, "sales", { tab: "instructions" }, undefined],
  ]) {
    const { brain, calls } = await open(actor, key, search, extra);
    assert.deepEqual([brain, calls], [undefined, []], `${label}: в базу за папками не ходим и в браузер их не отдаём`);
    assert.doesNotMatch(strip(await agentPage(world(actor, "next", extra), key, search)), /v3-aia-brain/u, label);
  }
});

test("страница отдаёт новому виду из каталога только нужное: хаб — булевы, вкладка — свои тексты", async () => {
  const { AI_AGENT_DEFAULTS, AI_AGENT_PREAMBLE, AI_AGENT_PROHIBITIONS } = await import("../src/content/ai-agents/index.ts");
  const { hubElement, agentElement } = await views();
  const hub = (await hubElement(world(ADMIN, "next"))).props;
  // В пробном мире ОАЭ и Турция без правил (STUBS["@/content/ai-agents"]); остальные пять — как в настоящем каталоге.
  const catalog = { ...AI_AGENT_DEFAULTS, "curator-ae": { hasInstructions: false }, "curator-tr": { hasInstructions: false } };
  assert.deepEqual(hub.hasDefault, Object.fromEntries(Object.entries(catalog).map(([key, value]) => [key, value.hasInstructions])));
  assert.ok(Object.values(hub.hasDefault).includes(false) && Object.values(hub.hasDefault).includes(true), "и «есть», и «нет» (curator-ae)");
  const snippets = [AI_AGENT_PREAMBLE, AI_AGENT_PROHIBITIONS, ...Object.values(AI_AGENT_DEFAULTS).flatMap((value) => [value.instructions, value.schedulePrompt ?? ""])].filter(Boolean).map((text) => text.slice(0, 80));
  assert.ok(snippets.length >= 5);
  const hasText = (value) => snippets.some((snippet) => JSON.stringify(value).includes(JSON.stringify(snippet).slice(1, -1)));
  assert.equal(hasText(hub), false, "хаб: в свойствах нет ни одного текста агента");
  for (const [search, expected] of [
    [{ tab: "overview" }, { hasInstructions: true }], [{ tab: "runs" }, { hasInstructions: true }], [{ tab: "drafts" }, { hasInstructions: true }], [{}, { hasInstructions: true }],
    [{ tab: "instructions" }, { hasInstructions: true, instructions: AI_AGENT_DEFAULTS.director.instructions, prohibitions: AI_AGENT_PROHIBITIONS }],
    [{ tab: "settings" }, { hasInstructions: true, schedulePrompt: AI_AGENT_DEFAULTS.director.schedulePrompt }],
  ]) {
    const props = (await agentElement(world(ADMIN, "next"), "director", search)).props;
    assert.deepEqual(props.defaults, expected, `director ${JSON.stringify(search)}: defaults`);
    assert.equal(hasText({ ...props, defaults: undefined }), false, `director ${JSON.stringify(search)}: тексты каталога только в defaults`);
    assert.equal(hasText(props.defaults), "instructions" in expected || "schedulePrompt" in expected, `director ${JSON.stringify(search)}: текст только там, где он нужен`);
  }
  const empty = (await agentElement(world(ADMIN, "next"), "curator-ae", { tab: "instructions" })).props.defaults;
  assert.equal(empty.hasInstructions, false);
  assert.equal(empty.instructions, "", "у curator-ae инструкции ещё нет");
  assert.equal(empty.starter, AI_AGENT_PREAMBLE, "поле агента без правил начинается с общих правил EVO");
});

test("проверка сборки: файл для браузера с текстом агента — ошибка, чистая статика и несуществующий каталог — нет", async () => {
  const { AI_AGENT_PREAMBLE } = await import("../src/content/ai-agents/index.ts");
  const { findPromptLeaks, promptMarkers } = await import("../scripts/checks/check-client-bundle-prompts.mjs");
  const markers = promptMarkers();
  const dir = mkdtempSync(join(tmpdir(), "aia-static-"));
  try {
    mkdirSync(join(dir, "chunks"), { recursive: true });
    writeFileSync(join(dir, "chunks", "clean.js"), 'export const label="ИИ-агенты",rules="Общие правила EVO",hint="Подсказывает ответ, сам ничего не отправляет.";');
    const script = root("scripts/checks/check-client-bundle-prompts.mjs");
    const run = (path) => spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", script, path], { encoding: "utf8" });
    assert.equal(run(dir).status, 0, "чистая статика");
    assert.deepEqual(findPromptLeaks(dir), []);
    for (const [name, text] of [
      ["preamble", AI_AGENT_PREAMBLE.split("\n")[0]],
      ["prohibitions", [...markers].find(([, owner]) => owner === "общие запреты")[0]],
      ["director", [...markers].find(([, owner]) => owner === "инструкция director")[0]],
      ["schedule", [...markers].find(([, owner]) => owner === "поручение по расписанию director")[0]],
    ]) {
      writeFileSync(join(dir, "chunks", `${name}.js`), `module.exports={text:${JSON.stringify(text)}};`);
      const result = run(dir);
      assert.equal(result.status, 1, `${name}: текст агента в файле для браузера`);
      assert.match(result.stderr, new RegExp(`chunks[\\/]${name}\\.js`, "u"));
      rmSync(join(dir, "chunks", `${name}.js`));
    }
    assert.equal(run(join(dir, "нет-такого")).status, 2, "нет каталога — сначала сборка");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // Проверка идёт сразу за `next build`, не в конце цепочки (два теста закрепляют её конец: сборки обслуживающих задач).
  const build = JSON.parse(read("package.json")).scripts;
  assert.match(build.build, /^next build && npm run check:client-bundle && /u);
  assert.equal(build["check:client-bundle"], "node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/checks/check-client-bundle-prompts.mjs");
});

/* ------------------------------------------------------------------ исходники */

test("исходники: каждый файл нового вида ≤150 строк, без обходов (сырой HTML, service-клиент), прежний каталог не тронут", () => {
  const dir = "src/components/staff/ai-agents-next";
  // Вместе с подпапками («Мозг агента» — `brain/`): правила вида у них те же.
  const files = readdirSync(root(dir), { recursive: true }).map((file) => file.replaceAll("\\", "/")).filter((file) => /\.tsx?$/u.test(file));
  assert.ok(files.length >= 15, "виджеты разбиты по файлам");
  for (const file of files) {
    const text = read(`${dir}/${file}`);
    assert.ok(text.split("\n").length <= 150, `${file}: ${text.split("\n").length} строк`);
    assert.doesNotMatch(text, /dangerouslySetInnerHTML/u, file);
    assert.doesNotMatch(text, /createPlatformSupabaseServiceClient|service_role|amocrm|kommo/iu, file);
    assert.doesNotMatch(text, /from "\.\.\//u, `${file}: прежние компоненты — по @/-адресу`);
    assert.doesNotMatch(text, /\bopacity-\d|\/\d{2}\b(?=[ "`])/u, `${file}: без прозрачности текста и фонов`);
    assert.doesNotMatch(text, /<button\b|<input\b|<select\b|<textarea\b/u, `${file}: формы и кнопки — примитивы набора, не сырые теги`);
    // Шкала раздела — 12/14/16/20/24/28 px (`text-xs`/`text-sm`/`text-base`/`text-xl`, роли `t-*`): без 13, 15, 17, 18 px; без разрядки.
    assert.doesNotMatch(text, /\btext-\[[\d.]+(?:px|rem)\]|\btext-lg\b/u, `${file}: кегль не со шкалы раздела`);
    assert.doesNotMatch(text, /\btracking-\[|\bindent-\[/u, `${file}: разрядки у текста нет`);
  }
  // Прежний каталог содержит только файлы (его читает прежний тест на сырой HTML) — новые виджеты лежат рядом.
  for (const entry of readdirSync(root("src/components/staff/ai-agents"), { withFileTypes: true })) assert.equal(entry.isFile(), true, entry.name);
  const hubPage = read("src/app/(staff)/ai-agents/page.tsx");
  const agentPage = read("src/app/(staff)/ai-agents/[key]/page.tsx");
  for (const page of [hubPage, agentPage]) assert.doesNotMatch(page, /isNextUi|@\/lib\/ui-next"/u, "выбора вида нет: новый вид единственный");
  assert.match(agentPage, /<NextAgentPageLazy \{\.\.\.bodyProps\} defaults=\{nextAgentDefaults\(key, tab\)\} \/>/u, "новый вид получает те же свойства, что `AgentBody`, и тексты вкладки");
  // Новый вид — ленивый вход: в первую загрузку страниц у остальных сотрудников его таблицы, панели и Radix не входят.
  assert.match(hubPage, /import \{ NextAgentsViewLazy \} from "@\/components\/staff\/ai-agents-next\/NextAgentsLazy";/u);
  assert.match(agentPage, /import \{ NextAgentPageLazy, NextAgentUnavailableLazy \} from "@\/components\/staff\/ai-agents-next\/NextAgentsLazy";/u);
  for (const page of [hubPage, agentPage]) assert.doesNotMatch(page, /from "@\/components\/staff\/ai-agents-next\/Next(AgentsView|AgentPage|AgentUnavailable)"/u, "новый вид не импортируется статически");
  const lazy = read(`${dir}/NextAgentsLazy.tsx`);
  assert.match(lazy, /^"use client";/u);
  for (const name of ["NextAgentsView", "NextAgentPage", "NextAgentUnavailable"]) assert.match(lazy, new RegExp(`import\\("\\./${name}"\\)\\.then\\(\\(module\\) => module\\.${name}\\)`, "u"));
  assert.doesNotMatch(agentPage, /<AgentBody|<AgentChatShell|<AgentSwitches/u, "прежней разметки в странице нет");
  assert.match(agentPage, /const canEdit = actor\.systemRole === "admin" && !preview;/u, "менять может только настоящий администратор вне просмотра роли");
});

test("фокус (ревью 30.11): курсор в поле старта и пустого чата — только с мышью или тачпадом; «Остановить» с клавиатуры возвращает его в поле; тихие ссылки остаются перед полем", async () => {
  const { nextHub } = await views();
  const pointer = read("src/components/staff/ai-agents-next/pointer.ts");
  assert.match(pointer, /window\.matchMedia\("\(pointer: fine\)"\)\.matches/u);
  const composer = read("src/components/staff/ai-agents-next/NextHubComposer.tsx");
  assert.match(composer, /if \(opened\.current\) return;\s*opened\.current = true;\s*if \(!disabled && pick\?\.ready && hasFinePointer\(\)\) field\.current\?\.focus\(\{ preventScroll: true \}\);/u, "старт: один раз, поле доступно, мышь есть");
  assert.doesNotMatch(composer, /autoFocus/u, "атрибут autofocus не нужен: он сработал бы и на телефоне");
  // Порядок Tab: тихие ссылки сверху, пилюля, плитки — раньше поля в разметке (курсор в поле ничего не отнимает).
  const hub = strip(nextHub(F.available(F.LIST), true, false, NOW_VIEW));
  assert.ok(["v3-aia-all", "v3-aia-week-link", "v3-aia-pending", "v3-aia-picks", "v3-aia-assistant", "v3-aia-hub-input"].map((id) => hub.indexOf(`data-testid="${id}"`)).every((at, index, all) => at > (all[index - 1] ?? -1)), "ссылки → пилюля → плитки → поле");
  const workspace = read("src/components/staff/ai-agents/CommandWorkspace.tsx");
  assert.match(workspace, /focus: canRun && resume\.runId === null && hasFinePointer\(\),/u, "пустой чат, куда можно писать: курсор в поле; открытый разговор — нет");
  const field = read("src/components/staff/ai-agents/AgentComposer.tsx");
  assert.match(field, /if \(wasWorking\.current && !working && keepFocus\.current\) \{\s*keepFocus\.current = false;\s*textareaRef\.current\?\.focus\(\{ preventScroll: true \}\);/u, "кончил работать — курсор в поле");
  assert.match(field, /onFocus=\{\(event\) => \{ keepFocus\.current = working && event\.currentTarget\.matches\(":focus-visible"\); \}\}/u, "запоминаем только фокус с клавиатуры: мышью и пальцем его не отнимаем");
  assert.match(field, /onBlur=\{\(\) => \{ if \(working\) keepFocus\.current = false; \}\}/u, "ушёл с кнопки, пока агент работал, — не возвращаем");
});

test("«Чат»: агенту, которому сейчас нельзя дать задачу, адрес без `?tab=` открывает «Обзор»; явный «Чат» — запертый чат с причиной (владелец 27.11.2026)", async () => {
  const { agentPage } = await views();
  const noKey = world(ADMIN, "next", { configured: false });
  for (const search of [{}, { new: "1" }]) {
    await assert.rejects(agentPage(noKey, "director", search), /^Error: NEXT_REDIRECT:\/ai-agents\/director\?tab=overview$/u, `${JSON.stringify(search)}: на «Обзор»`);
  }
  const explicit = strip(await agentPage(noKey, "director", { tab: "command" }));
  assert.match(explicit, /data-aia-full=""[\s\S]*Писать агенту пока нельзя/u, "явный «Чат» — запертый чат со словами причины");
  assert.match(strip(await agentPage(noKey, "director", { run: "11111111-1111-4111-8111-000000000001" })), /data-aia-full=""/u, "разговор по ссылке `?run=` открывается в чате");
  // Просмотр роли считается как сама роль: агент роли готов — чат (запертый словами «в просмотре роли»), а не «Обзор».
  assert.match(strip(await agentPage(world(PREVIEW_CURATOR, "next"), "curator-my", {})), /data-aia-full=""[\s\S]*В просмотре роли писать агенту нельзя\./u);
});

test("«Настройки»: синхронизация без новой версии не поднимает «Сохранить настройки», правка человека — поднимает и переживает её", async () => {
  const { settingsModel: m } = await views();
  // «Куратор Европа» включили: агента в Claude ещё нет, форма открыта на версии 13.
  const before = F.detail("curator-eu", { enabled: true, configVersion: 13, sync: F.sync({ status: "never", claudeAgentId: null }) });
  const opened = m.openSettings(before);
  assert.deepEqual(m.patch(opened, before), {}, "открытая форма — без правок");
  // Синхронизация записала ID агента в Claude; версия настроек та же (sync_finish её не трогает), страница перечитана.
  const synced = { ...before, sync: { ...before.sync, status: "ok", claudeAgentId: "agent_01EuropeSynth01" } };
  const afterSync = m.settingsOnRead(opened, synced);
  assert.deepEqual(m.patch(afterSync, synced), {}, "после синхронизации правок нет: панели «Сохранить настройки» нет");
  assert.equal(afterSync.form.claudeId, "agent_01EuropeSynth01", "поле ID показывает агента, которого привязала синхронизация");
  assert.equal(m.settingsOnRead(afterSync, synced), afterSync, "повторное чтение тех же данных ничего не меняет");
  // Человек правит потолок расхода — это правка; синхронизация во время правки её не стирает.
  const edited = { ...opened, form: { ...opened.form, budget: "7" } };
  assert.deepEqual(m.patch(edited, before), { runBudgetUsd: 7 });
  const editedThenSynced = m.settingsOnRead(edited, synced);
  assert.deepEqual(m.patch(editedThenSynced, synced), { runBudgetUsd: 7 }, "правка осталась, ID агента не уходит в патч");
  // Запись прошла (новая версия) — форма заново равна серверу.
  const saved = { ...synced, runBudgetUsd: 7, configVersion: 14 };
  assert.deepEqual(m.patch(m.settingsOnRead(editedThenSynced, saved), saved), {});
});

test("«Настройки»: расписание сервера в другом написании — не правка", async () => {
  const { settingsModel: m } = await views();
  const detail = F.detail("director", { scheduleCron: "00 9 * * 7" });
  const state = m.openSettings(detail);
  assert.deepEqual(m.patch(state, detail), {}, "«00 9 * * 7» и «0 9 * * 0» — одно расписание");
  assert.deepEqual(m.patch({ ...state, form: { ...state.form, time: "10:00" } }, detail), { scheduleCron: "0 10 * * 0" });
});

test("выключатель всех агентов (владелец 28.12.2026): администратору кнопка и «Включить», остальным при выключенных — только строка, без плиток и поля", async () => {
  const { hubPage } = await views();
  const power = (off, canSwitch) => ({ off, canSwitch, changedAt: off ? "2026-12-28T05:00:00.000Z" : null, changedByName: off ? "Администратор Синтетический" : null });
  const render = async (actor, extra, search) => strip(await hubPage(world(actor, "next", extra), search));

  const on = await render(ADMIN, { power: power(false, true) });
  assert.match(on, /data-testid="v3-aia-power-off"/u);
  assert.doesNotMatch(on, /data-aia-off/u);
  const offAdmin = await render(ADMIN, { power: power(true, true) });
  assert.match(offAdmin, /data-testid="v3-aia-power-on"/u);
  assert.match(offAdmin, /Все ИИ-агенты выключены/u);
  assert.match(offAdmin, /data-testid="v3-aia-composer"/u, "администратор проверяет агентов и при выключенных");

  for (const search of [undefined, { view: "all" }, { view: "week" }]) {
    const offStaff = await render(STAFF, { ...STAFF_LIST, agents: [], power: power(true, false) }, search);
    assert.match(offStaff, /ИИ-агенты выключены администратором\./u, JSON.stringify(search));
    assert.doesNotMatch(offStaff, /data-testid="v3-aia-(?:power-on|power-off|composer|picks)"|агентов нет|Что поручить агентам/u, JSON.stringify(search));
  }
  const plainStaff = await render(STAFF, { ...STAFF_LIST, power: power(false, false) });
  assert.doesNotMatch(plainStaff, /data-testid="v3-aia-power/u, "пока агенты включены, остальным выключателя не видно");

  // Выключенный агент сам клиентам не пишет и по расписанию не идёт: ни старт, ни чат этого не обещают.
  assert.match(on, /data-testid="v3-aia-note-auto"/u, "у «Продаж» включено «Авто»");
  assert.doesNotMatch(offAdmin, /v3-aia-note-auto|Авто вкл|без одобрения/u);
  assert.doesNotMatch(await render(ADMIN, { power: power(true, true) }, { view: "all" }), /data-testid="v3-aia-auto-|Следующий запуск/u);
  const { agentPage } = await views();
  const chat = async (extra) => strip(await agentPage(world(ADMIN, "next", { detailOver: { autoSend: true }, ...extra }), "sales", { tab: "command", new: "1" }));
  assert.match(await chat({ power: power(false, true) }), /Авто вкл/u);
  const chatOff = await chat({ power: power(true, true) });
  assert.match(chatOff, /Все ИИ-агенты выключены/u);
  assert.doesNotMatch(chatOff, /Авто вкл|data-testid="v3-aia-direct"/u);
});

test("авторежим: карточка только на «Обзоре» куратора; режим меняет администратор, куратор видит слово; без миграции карточки нет", async () => {
  const { agentPage } = await views();
  const row = { caseId: "c1111111-1111-4111-8111-111111111111", name: "Тестовый Студент", reason: "documents", action: "message", outcome: null, skip: null, text: "Здравствуйте! Пример напоминания." };
  const view = {
    mode: "dry_run", changedByName: null, changedAt: null, lastRunOn: null,
    today: { messages: 2, tasks: 1, proposals: 0, skipped: 3 }, waiting: { drafts: 1, proposals: 2, tasks: 1 },
    log: [{ ...row, outcome: "skipped", skip: "daily_cap", text: null }], next: [row],
  };
  const autopilot = { autopilot: F.available(view) };
  globalThis.__autopilotCalls = [];
  const admin = strip(await agentPage(world(ADMIN, "next", autopilot), "curator-cn", { tab: "overview" }));
  assert.match(admin, /data-testid="v3-aia-autopilot-mode"/u);
  assert.match(admin, /aria-pressed="true"[^>]*>Вхолостую</u);
  assert.match(admin, /href="\/profile\?case=c1111111-1111-4111-8111-111111111111"/u, "имя ведёт в дело");
  assert.match(admin, /href="\/ai-agents\/curator-cn\?tab=drafts"/u, "черновики ждут на своей вкладке");
  const curator = strip(await agentPage(world(CURATOR, "next", { ...STAFF_LIST, ...autopilot }), "curator-cn", { tab: "overview" }));
  assert.match(curator, /data-testid="v3-aia-autopilot"/u);
  assert.doesNotMatch(curator, /data-testid="v3-aia-autopilot-mode"/u, "переключателя у куратора нет");
  assert.match(curator, /Вхолостую/u);
  const director = strip(await agentPage(world(ADMIN, "next", autopilot), "director", { tab: "overview" }));
  assert.doesNotMatch(director, /data-testid="v3-aia-autopilot"/u);
  assert.deepEqual(globalThis.__autopilotCalls, ["curator-cn", "curator-cn"], "у директора авторежим не читается");
  const missing = strip(await agentPage(world(ADMIN, "next"), "curator-cn", { tab: "overview" }));
  assert.doesNotMatch(missing, /data-testid="v3-aia-autopilot"/u);
});
