// «Воронка продаж» (28.12.2026): карточку лида переставляют на другой этап. Настоящая доска в Chromium с подменёнными серверными
// действиями: что уходит на сервер и что видно до и после ответа. Отдельно — серверное действие «взять и поставить на этап» с
// подменённой базой. Данные выдуманные.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const id = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(900);

const ENTRY = `
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BroadcastContext } from "./src/components/staff/pipeline-next/broadcast/broadcast-context.ts";
import { PipelineBoardNext } from "./src/components/staff/pipeline-next/PipelineBoardNext.tsx";
import { LeadPartnersContext } from "./src/components/staff/pipeline-next/LeadPartnerLink.tsx";
import { b2bCooperation } from "./src/lib/v3/b2b.ts";
import { SALES_STAGE_TITLE } from "./src/lib/sales-pipeline-steps.ts";
const stages = Object.entries(SALES_STAGE_TITLE).map(([key, title]) => ({ key, title, gate: false, terminal: key === "handed_off" }));
const picking = { stages, run: { current: null, recipients: new Map() },
  picks: { picking: true, eligibility: { status: "ready", ids: new Set(), waiting: new Set() }, selection: { picked: new Set() }, toggle() {} } };
function App() {
  const [props, setProps] = useState(window.__SETUP);
  window.__setProps = (patch) => setProps((current) => ({ ...current, ...patch }));
  const links = props.leadPartners ?? {};
  const cooperation = b2bCooperation(props.partners ?? null, links, props.leads);
  return <BroadcastContext value={props.picking ? picking : null}><LeadPartnersContext value={links}>
    <PipelineBoardNext stages={props.ticked ? stages.filter((stage) => props.ticked.includes(stage.key)) : stages} ownerOptions={[]} handedExpanded={false} filteredStage={props.filteredStage ?? "all"} showOwner today="2026-12-28"
      leads={cooperation.leads} unsorted={props.unsorted} canMove={props.canMove} partners={cooperation.column} trailing={<section data-stage="closed">Закрытые</section>} />
  </LeadPartnersContext></BroadcastContext>;
}
createRoot(document.getElementById("root")).render(<App />);`;

// Действия отвечают, когда скажет тест (`__answer`), поэтому видно и доску до ответа.
const wait = "return new Promise((resolve) => { window.__answer = resolve; });";
const STUBS = {
  "next/navigation": `const router = { refresh() { window.__refreshed += 1; } }; const params = new URLSearchParams(window.__SETUP.search ?? "");
export const useRouter = () => router; export const usePathname = () => "/pipeline"; export const useSearchParams = () => params;`,
  "next/link": `import { createElement } from "react";
export default function Link({ prefetch, scroll, ...props }) { return createElement("a", props); }`,
  "@/lib/platform-sales-actions": `export function updatePlatformSalesWorkflowAction(previous, form) { window.__sent.push(Object.fromEntries(form.entries())); ${wait} }`,
  "@/lib/sales-unsorted-actions": `export async function takeUnsortedLeadAction(previous) { return previous; }
export function takeUnsortedLeadToStageAction(input) { window.__sent.push(input); ${wait} }`,
};
const stub = (modules) => ({
  name: "stubs",
  setup(b) {
    for (const name of Object.keys(modules)) {
      const filter = new RegExp(`^${name.replaceAll(".", "\\.")}$`);
      b.onResolve({ filter }, () => ({ path: name, namespace: "stub" }));
    }
    b.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: modules[path], resolveDir: root(""), loader: "js" }));
  },
});

const lead = (n, name, stageKey, workflow = {}) => ({
  id: id(n), name, stageKey, source: "whatsapp", phone: null, nextAction: "Позвонить", nextActionAt: "29.12", due: "later", stageAgeDays: 1,
  createdAt: "2026-12-20T06:00:00.000Z", latestNote: null, href: `/profile?id=${id(n)}`,
  workflow: { leadId: id(n), currentOwnerMembershipId: ME, currentOwnerDisplayName: "Санжар Эскизов", stageKey, nextActionText: "Позвонить", nextActionDueDate: "2026-12-29", workflowVersion: "3", ...workflow },
});
const LEADS = [lead(1, "Айбек Тестовый", "new"), lead(2, "Нурай Примерная", "no_answer"),
  lead(3, "Звонок Ничейный", "new", { currentOwnerMembershipId: null, currentOwnerDisplayName: null })];
const UNSORTED = { total: 1, requestIds: {}, rows: [{ leadId: id(4), name: "Чат Выдуманный", conversationId: id(5), channel: "whatsapp", lastText: "Здравствуйте", lastAt: "2026-12-28T06:00:00.000Z" }] };

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
const cleanups = [];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });
let kitPromise;
function browserKit() {
  kitPromise ??= (async () => {
    let browser;
    try {
      const { chromium } = createRequire(root("package.json"))("playwright");
      const dir = mkdtempSync(join(tmpdir(), "sales-board-moves-"));
      cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
      const outfile = join(dir, "client.js");
      await build({
        stdin: { contents: ENTRY, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" }, outfile, bundle: true, format: "iife", platform: "browser",
        jsx: "automatic", tsconfig: root("tsconfig.json"), absWorkingDir: root(""), logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, plugins: [stub(STUBS)],
      });
      browser = await chromium.launch({ headless: true });
      cleanups.push(() => browser.close());
      return { browser, script: readFileSync(outfile, "utf8") };
    } catch (error) {
      await browser?.close();
      if (browserRequired) throw error;
      return { skip: `Chromium не запустился: ${error.message}` };
    }
  })();
  return kitPromise;
}

// Стилей набора здесь нет: колонкам хватает ряда, у кнопок и меню — вид браузера.
const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0} [data-testid=v3-pipeline-board]{display:flex;gap:4px;height:500px;overflow:auto} section{flex:0 0 130px;min-width:0}</style>
<div id="root"></div><p id="outside" style="margin-top:80px">вне доски</p>`;
async function open(t, setup = {}) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  const page = await kit.browser.newPage({ viewport: { width: 1500, height: 900 } });
  cleanups.push(() => page.close());
  await page.context().route("http://localhost:4173/**", (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
  await page.goto("http://localhost:4173/");
  const { first = "Айбек Тестовый", ...state } = setup;
  await page.evaluate((value) => { window.__SETUP = value; window.__sent = []; window.__refreshed = 0; }, { leads: LEADS, unsorted: UNSORTED, canMove: true, ...state });
  await page.addScriptTag({ content: kit.script });
  const column = (stage) => page.locator(`section[data-stage="${stage}"]`);
  const link = (name) => page.getByRole("link", { name, exact: true });
  await page.getByRole("link", { name: first, exact: true }).waitFor();
  return {
    page, column, link,
    sent: () => page.evaluate(() => window.__sent),
    answer: (value) => page.evaluate(async (result) => { window.__answer(result); await new Promise((resolve) => setTimeout(resolve, 50)); }, value),
    /** Мышью: взять карточку за имя и отпустить над целью. */
    drag: async (name, target) => {
      const from = await link(name).boundingBox();
      const to = await target.boundingBox();
      await page.mouse.move(from.x + 5, from.y + 5);
      await page.mouse.down();
      await page.mouse.move(from.x + 15, from.y + 12, { steps: 3 });
      await page.mouse.move(to.x + to.width / 2, to.y + Math.min(to.height / 2, 200), { steps: 8 });
      await page.waitForTimeout(50);
      await page.mouse.up();
    },
    in: (stage, name) => column(stage).getByRole("link", { name, exact: true }).count(),
  };
}

test("карточка встаёт на новый этап до ответа; на сервер уходит только новый этап с версией лида", async (t) => {
  const board = await open(t);
  if (!board) return;
  await board.drag("Айбек Тестовый", board.column("region"));
  assert.equal(await board.in("region", "Айбек Тестовый"), 1, "сервер ещё не ответил, карточка уже там");
  const [{ request_id: requestId, ...form }, ...rest] = await board.sent();
  assert.equal(rest.length, 0);
  assert.match(requestId, UUID_V4);
  assert.deepEqual(form, {
    lead_id: id(1), expected_version: "3", stage_key: "region", current_owner_membership_id: ME,
    next_action_text: "Позвонить", next_action_due_date: "2026-12-29", clear_next_action: "false", reason: "",
  });
  await board.answer({ status: "saved", version: "4" });
  assert.equal(await board.in("region", "Айбек Тестовый"), 1);
  assert.match(await board.page.getByTestId("v3-pipeline-move-done").textContent(), /Айбек Тестовый.*Регион/u);
  assert.equal(new URL(board.page.url()).pathname, "/", "перетаскивание не открывает карточку лида");
  // Доска ещё не перечитана, а лида двигают снова: версия — из квитанции.
  await board.drag("Айбек Тестовый", board.column("qualified"));
  assert.equal((await board.sent())[1].expected_version, "4");
  await board.answer({ status: "saved", version: "5" });
  // Перечитали: дальше лид там, где его назвал сервер, даже если это другой этап.
  await board.page.evaluate((leads) => window.__setProps({ leads }), [lead(1, "Айбек Тестовый", "potential", { workflowVersion: "6" })]);
  await board.column("potential").getByRole("link", { name: "Айбек Тестовый" }).waitFor();
});

test("сервер отказал — карточка вернулась, причина на экране, доску перечитывают", async (t) => {
  const board = await open(t);
  if (!board) return;
  await board.drag("Айбек Тестовый", board.column("no_answer"));
  assert.equal(await board.in("no_answer", "Айбек Тестовый"), 1);
  await board.answer({ status: "stale", version: null });
  assert.equal(await board.in("new", "Айбек Тестовый"), 1);
  assert.match(await board.page.getByRole("alert").textContent(), /Айбек Тестовый.*не перемещён.*изменил/u);
  assert.equal(await board.page.evaluate(() => window.__refreshed), 1);
});

test("лишнего запроса нет: та же колонка, мимо доски, «Неразобранное», колонка закрытых, лид без ответственного", async (t) => {
  const board = await open(t);
  if (!board) return;
  for (const target of [board.column("new"), board.page.locator("#outside"), board.column("unsorted"), board.column("closed")]) {
    await board.drag("Айбек Тестовый", target);
  }
  assert.equal(await board.page.getByRole("alert").count(), 0);
  await board.drag("Звонок Ничейный", board.column("no_answer"));
  assert.match(await board.page.getByRole("alert").textContent(), /Звонок Ничейный.*«Ведёт»/u);
  assert.deepEqual(await board.sent(), []);
  assert.equal(await board.in("new", "Звонок Ничейный"), 1);
});

test("нажатие открывает карточку лида, ⌘/Ctrl — в новой вкладке; ни то ни другое не двигает лида", async (t) => {
  const board = await open(t);
  if (!board) return;
  const [tab] = await Promise.all([
    board.page.context().waitForEvent("page"),
    board.link("Нурай Примерная").click({ modifiers: ["ControlOrMeta"] }),
  ]);
  await tab.waitForURL(/\/profile\?id=/u);
  await tab.close();
  assert.deepEqual(await board.sent(), []);
  await Promise.all([board.page.waitForURL(/\/profile\?id=/u), board.link("Нурай Примерная").click()]);
});

test("с клавиатуры: «⋯ → Переместить в…»; фокус остаётся на перемещённом лиде", async (t) => {
  const board = await open(t);
  if (!board) return;
  await board.page.getByRole("button", { name: "Переместить лида: Айбек Тестовый" }).focus();
  await board.page.keyboard.press("Enter");
  const items = board.column("new").getByTestId("v3-pipeline-move").first().getByRole("button");
  await items.first().waitFor();
  const words = await items.allTextContents();
  assert.ok(!words.includes("Лид распределён") && !words.includes("Переданы"), "нет ни своего этапа, ни передачи");
  await items.filter({ hasText: /^Регион$/u }).focus();
  await board.page.keyboard.press("Enter");
  await board.column("region").getByRole("link", { name: "Айбек Тестовый" }).waitFor();
  await board.page.waitForFunction(() => document.activeElement?.textContent === "Айбек Тестовый");
  assert.equal((await board.sent())[0].stage_key, "region");
});

test("«⋯» предлагает только этапы, которые есть на доске; если двигать некуда, кнопки нет", async (t) => {
  const board = await open(t, { ticked: ["new", "qualified"] });
  if (!board) return;
  const trigger = board.page.getByRole("button", { name: "Переместить лида: Айбек Тестовый" });
  await trigger.focus();
  await board.page.keyboard.press("Enter");
  const items = board.column("new").getByTestId("v3-pipeline-move").first().getByRole("button");
  await items.first().waitFor();
  assert.deepEqual(await items.allTextContents(), ["Лид квалифицирован"]);
  await board.page.keyboard.press("Escape");
  await board.page.evaluate(() => window.__setProps({ ticked: ["new"] }));
  await trigger.waitFor({ state: "detached", timeout: 3000 });
  assert.equal(await board.in("new", "Айбек Тестовый"), 1);
  await board.page.evaluate(() => window.__setProps({ ticked: ["new", "region"] }));
  await trigger.waitFor();
});

test("«Неразобранное» на этап: одно действие «взять и поставить»; после отказа чат снова в «Неразобранном»", async (t) => {
  const board = await open(t);
  if (!board) return;
  await board.drag("Чат Выдуманный", board.column("qualified"));
  const [{ takeRequestId, moveRequestId, ...input }] = await board.sent();
  assert.deepEqual(input, { leadId: id(4), stage: "qualified" });
  assert.match(takeRequestId, UUID_V4);
  assert.notEqual(takeRequestId, moveRequestId);
  assert.match(await board.column("qualified").getByTestId("v3-pipeline-taking").textContent(), /Чат Выдуманный/u);
  assert.equal(await board.in("unsorted", "Чат Выдуманный"), 0);
  await board.answer({ status: "gone" });
  assert.equal(await board.in("unsorted", "Чат Выдуманный"), 1);
  assert.match(await board.page.getByRole("alert").textContent(), /уже взял другой/u);
});

test("не двигают: без права менять лидов, в просмотре чужими глазами и пока выбирают получателей рассылки", async (t) => {
  for (const setup of [{ canMove: false }, { picking: true }]) {
    const board = await open(t, setup);
    if (!board) return;
    assert.equal(await board.page.getByRole("button", { name: /^Переместить лида/u }).count(), 0);
    await board.drag("Нурай Примерная", board.column("region"));
    await board.drag("Чат Выдуманный", board.column("region"));
    assert.deepEqual(await board.sent(), [], JSON.stringify(setup));
  }
});

/* ---------------------------------------------------------------- серверное действие «взять и поставить на этап» */

let actionPromise;
/** Настоящее действие и настоящий модуль продаж; подменены вход, кэш страниц и база (`__rpc`). */
function serverAction() {
  actionPromise ??= (async () => {
    const dir = mkdtempSync(join(tmpdir(), "sales-take-move-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const outfile = join(dir, "action.mjs");
    const client = `export const createSupabaseServerClient = async () => ({ schema: () => ({ rpc: async (name, args) => globalThis.__rpc(name, args) }) });`;
    await build({
      entryPoints: [root("src/lib/sales-unsorted-actions.ts")], outfile, bundle: true, format: "esm", platform: "node", tsconfig: root("tsconfig.json"), logLevel: "silent",
      plugins: [stub({
        "server-only": "", "next/cache": "export const revalidatePath = () => {};", "./supabase/server": client,
        "./platform-guards": `export const requirePlatformMutationCapability = async () => ({ organizationId: "${id(800)}", membershipId: "${ME}", systemRole: "staff", permissionKeys: ["lead.read", "lead.sales.workflow.manage"], presentationRole: null });`,
      })],
    });
    return (await import(pathToFileURL(outfile).href)).takeUnsortedLeadToStageAction;
  })();
  return actionPromise;
}
const detail = (owner) => ({
  lead_id: id(4), organization_id: id(800), client_id: id(6), client_display_name: "Чат Выдуманный", client_phone: null, client_email: null, source_key: "whatsapp",
  lifecycle_state: "open", stage_key: "new", current_owner_membership_id: owner, current_owner_display_name: owner ? "Санжар Эскизов" : null, next_action_text: "Ответить",
  next_action_due_date: "2026-12-30", workflow_version: 2, is_connected: true, open_duplicate_candidate_count: 0, linked_student_case_count: 0, linked_conversation_count: 0,
  created_at: "2026-12-28T06:00:00+00:00", updated_at: "2026-12-28T06:05:00+00:00", external_identifiers: [], provenance: [], linked_student_cases: [], linked_conversations: [],
});
async function takeTo(stage, answers) {
  const calls = [];
  globalThis.__rpc = (name, args) => { calls.push([name, args]); return answers[name](args); };
  const action = await serverAction();
  const { status } = await action({ leadId: id(4), stage, takeRequestId: id(10), moveRequestId: id(11) });
  return { status, calls, names: calls.map(([name]) => name) };
}
const TAKEN = { staff_sales_unsorted_take_v1: () => ({ data: {}, error: null }), staff_sales_lead_detail: () => ({ data: [detail(ME)], error: null }) };

test("взять и поставить: лид берут, перечитывают и двигают с его настоящей версией и следующим действием", async () => {
  const done = await takeTo("region", {
    ...TAKEN,
    mutate_sales_lead_workflow: (args) => ({ error: null, data: {
      request_id: args.p_request_id, organization_id: id(800), lead_id: args.p_lead_id, stage_key: args.p_stage_key, current_owner_membership_id: args.p_owner_membership_id,
      next_action_text: args.p_next_action_text, next_action_due_date: args.p_next_action_due_date, workflow_version: 3, changed_at: "2026-12-28T06:06:00+00:00",
    } }),
  });
  assert.equal(done.status, "moved");
  assert.deepEqual(done.names, ["staff_sales_unsorted_take_v1", "staff_sales_lead_detail", "mutate_sales_lead_workflow"]);
  const args = done.calls[2][1];
  assert.deepEqual([args.p_expected_workflow_version, args.p_stage_key, args.p_owner_membership_id, args.p_next_action_text, args.p_next_action_due_date, args.p_clear_next_action],
    ["2", "region", ME, "Ответить", "2026-12-30", false]);
  assert.notEqual(args.p_request_id, done.calls[0][1].p_request_id);
});

test("взять и поставить: на «Лид распределён» — только взять; занятого не двигают; отказ в этапе говорит, что лид взят", async () => {
  const first = await takeTo("new", TAKEN);
  assert.deepEqual([first.status, first.names], ["taken", ["staff_sales_unsorted_take_v1"]]);
  const gone = await takeTo("region", { staff_sales_unsorted_take_v1: () => ({ data: null, error: { code: "PT409", message: "unsorted_already_taken" } }) });
  assert.deepEqual([gone.status, gone.names.length], ["gone", 1]);
  const stale = await takeTo("region", { ...TAKEN, mutate_sales_lead_workflow: () => ({ data: null, error: { code: "PT409", message: "workflow_version_conflict" } }) });
  assert.equal(stale.status, "taken_only");
  const other = await takeTo("region", { ...TAKEN, staff_sales_lead_detail: () => ({ data: [detail(id(901))], error: null }) });
  assert.deepEqual([other.status, other.names.length], ["taken_only", 2], "лида успели передать другому: этап не трогаем");
});

// Партнёры «Сотрудничества» (владелец 01.01.2027): карточки из «Партнёров», а не лиды. Имена и даты выдуманы.
const partner = (n, name, extra = {}) => ({ id: id(n), name, kind: "university", country: "Малайзия", stage: "replied", waiting: false, lastAt: "2026-12-20T06:00:00.000Z", leadIds: [], ...extra });
const PARTNERS = [partner(20, "Вуз Выдуманный", { waiting: true }), partner(21, "Агентство Пример", { kind: "agency", country: "Китай" })];
const COOPERATING = [...LEADS, lead(6, "Лид Партнёрский", "partnership")];
const cards = (board) => board.column("partnership").getByTestId("v3-pipeline-partner");

test("партнёры стоят в «Сотрудничестве»: в шапке оба числа, «Ответить» только у ждущих ответа", async (t) => {
  const board = await open(t, { leads: COOPERATING, partners: PARTNERS });
  if (!board) return;
  assert.equal(await cards(board).count(), 2);
  assert.match(await board.column("partnership").textContent(), /1 лид, 2 партнёра/u);
  assert.equal(await cards(board).nth(0).getByText("Ответить").count(), 1);
  assert.equal(await cards(board).nth(1).getByText("Ответить").count(), 0);
  assert.match(await cards(board).nth(1).textContent(), /Агентство, Китай/u);
});

test("карточку партнёра не перетащить, а лид, брошенный на партнёров, ложится в «Сотрудничество» и партнёры не пропадают", async (t) => {
  const board = await open(t, { leads: COOPERATING, partners: PARTNERS });
  if (!board) return;
  await board.drag("Вуз Выдуманный", board.column("no_answer"));
  assert.deepEqual(await board.sent(), []);
  assert.equal(await board.in("partnership", "Вуз Выдуманный"), 1);
  assert.equal(await board.in("no_answer", "Вуз Выдуманный"), 0);
  await board.drag("Айбек Тестовый", cards(board).nth(0));
  assert.equal((await board.sent())[0].stage_key, "partnership");
  assert.equal(await board.in("partnership", "Айбек Тестовый"), 1);
  assert.equal(await cards(board).count(), 2);
});

test("партнёры не загрузились — колонка говорит об этом, лиды на месте", async (t) => {
  const board = await open(t, { leads: COOPERATING, partners: "failed" });
  if (!board) return;
  assert.match(await board.column("partnership").textContent(), /Партнёры не загрузились/u);
  assert.equal(await board.in("partnership", "Лид Партнёрский"), 1);
  assert.equal(await cards(board).count(), 0);
});

test("партнёры порциями по 20; нажатие открывает «Партнёров» с возвратом на эту доску и к этому партнёру", async (t) => {
  const many = Array.from({ length: 50 }, (_, index) => partner(100 + index, `Партнёр Выдуманный ${index + 1}`));
  const board = await open(t, { partners: many });
  if (!board) return;
  assert.equal(await cards(board).count(), 20);
  await board.page.getByRole("button", { name: "Показать ещё 20 партнёров" }).click();
  assert.equal(await cards(board).count(), 40);
  await board.page.waitForFunction(() => document.activeElement?.textContent === "Партнёр Выдуманный 21");
  const link = board.link("Партнёр Выдуманный 3");
  const href = new URL(await link.getAttribute("href"), "http://localhost:4173");
  assert.equal(href.pathname, "/partners");
  assert.equal(href.searchParams.get("partner"), id(102));
  assert.equal(href.searchParams.get("returnTo"), `/pipeline?partner=${id(102)}`);
  await Promise.all([board.page.waitForURL(/\/partners\?/u), link.click()]);
  await board.page.goBack();
  assert.equal(new URL(board.page.url()).searchParams.get("partner"), id(102), "«Назад» возвращает к этой карточке");
});

test("пришли назад с ?partner=: карточка видна, даже дальше первых 20, и в фокусе", async (t) => {
  const many = Array.from({ length: 50 }, (_, index) => partner(100 + index, `Партнёр Выдуманный ${index + 1}`));
  const board = await open(t, { partners: many, search: `partner=${id(130)}` });
  if (!board) return;
  await board.page.waitForFunction(() => document.activeElement?.textContent === "Партнёр Выдуманный 31");
  assert.equal(await cards(board).nth(30).getAttribute("aria-current"), "true");
});

// Лид, который уже партнёр (план агентов 6.2 п. 1): в колонке одна карточка — карточка лида.
const LINKS = { [id(6)]: { partnerId: id(20), waiting: true } };
const LINKED = [partner(20, "Вуз Выдуманный", { waiting: true, leadIds: [id(6)] }), PARTNERS[1]];

test("лид-партнёр — одна карточка: ссылка «Партнёр» с возвратом к лиду и «Ответить»", async (t) => {
  const board = await open(t, { leads: COOPERATING, partners: LINKED, leadPartners: LINKS });
  if (!board) return;
  assert.equal(await cards(board).count(), 1);
  assert.match(await board.column("partnership").textContent(), /1 лид, 1 партнёр(?!а)/u);
  const card = board.column("partnership").getByTestId("v3-pipeline-card");
  assert.equal(await card.getByText("Ответить").count(), 1);
  const link = card.getByRole("link", { name: "Партнёр", exact: true });
  const href = new URL(await link.getAttribute("href"), "http://localhost:4173");
  assert.deepEqual([href.pathname, href.searchParams.get("partner"), href.searchParams.get("returnTo")], ["/partners", id(20), `/pipeline?lead=${id(6)}`]);
  await Promise.all([board.page.waitForURL(/\/partners\?/u), link.click()]);
  await board.page.goBack();
  assert.equal(new URL(board.page.url()).searchParams.get("lead"), id(6), "«Назад» возвращает к этому лиду");
});

test("в списке одного этапа у строки лида та же ссылка «Партнёр»; при выборе получателей рассылки её нет", async (t) => {
  const board = await open(t, { leads: COOPERATING, partners: LINKED, leadPartners: LINKS, filteredStage: "partnership", first: /Лид Партнёрский/u });
  if (!board) return;
  const row = board.page.getByTestId("v3-pipeline-row");
  assert.equal(await row.getByRole("link", { name: "Партнёр", exact: true }).count(), 1);
  assert.equal(await row.getByText("Ответить").count(), 1);
  await board.page.evaluate(() => window.__setProps({ picking: true }));
  await board.page.waitForFunction(() => !document.querySelector("a[data-lead-partner]"));
});
