// Командный чат, «Настройки» и «Китайский» по находкам проверки 30.12: настоящие компоненты в Chromium, серверные действия и
// маршруты подменены. Проверяется, что видит сотрудник и что уходит на сервер. Все данные выдуманные.
//
//   node --experimental-strip-types --test tests/staff-qa-screens-ui.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import * as telephonySettings from "../src/lib/v3/telephony-settings.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const ORIGIN = "http://localhost:4173";

const ENTRY = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { ChineseLessonForm } from "./src/components/staff/marketing-next/ChineseLessonForm.tsx";
import { DepartmentsNext } from "./src/components/staff/settings-next/DepartmentsNext.tsx";
import { PaymentDetailsNext } from "./src/components/staff/settings-next/PaymentDetailsNext.tsx";
import { RoleMembers } from "./src/components/staff/settings-next/RoleMembers.tsx";
import { RolesNext } from "./src/components/staff/settings-next/RolesNext.tsx";
import { StaffNext } from "./src/components/staff/settings-next/StaffNext.tsx";
import { TelephonyNext } from "./src/components/staff/settings-next/TelephonyNext.tsx";
import { TeamChatComposer } from "./src/components/staff/team-chat/TeamChatComposer.tsx";
import { TeamChatMessageRow } from "./src/components/staff/team-chat/TeamChatMessageRow.tsx";
import { useAdmissionsBoard } from "./src/components/staff/admissions-board/useAdmissionsBoard.ts";
// Движок доски поступления без вёрстки: перемещение, «Отменить», строка итога и этап узкого вида.
function BoardProbe(props) {
  const board = useAdmissionsBoard(props);
  return createElement("div", null,
    createElement("button", { type: "button", onClick: () => board.moveCard(props.rows[0].studentCaseId, { stage: "visa" }, "menu") }, "Перевести"),
    board.toasts.map((toast) => createElement("button", { key: toast.key, type: "button", onClick: toast.onUndo }, "Отменить")),
    createElement("p", { role: "status" }, board.moveText ?? ""),
    createElement("span", { "data-narrow": "" }, board.narrowStage));
}
const COMPONENTS = { BoardProbe, ChineseLessonForm, DepartmentsNext, PaymentDetailsNext, RoleMembers, RolesNext, StaffNext, TelephonyNext, TeamChatComposer, TeamChatMessageRow };
const app = createRoot(document.getElementById("root"));
const noop = () => {};
window.__mount = (name, props) => app.render(createElement(COMPONENTS[name], {
  onSaved: noop, onFailure: noop, onResumeEdit: async () => null, onReply: noop, onEdit: noop, onDelete: noop, onQuote: noop, ...props,
}));
document.documentElement.dataset.ready = "true";`;

// Серверные действия подменяются по списку экспортов настоящего файла: вызов записывается, ответ задаёт проверка.
function actionStubs(path) {
  const names = [...readFileSync(path, "utf8").matchAll(/^export async function (\w+)/gmu)].map((match) => match[1]);
  return names.map((name) => `export async function ${name}(...args) {
    window.__calls.push({ name: "${name}", args: args.map((arg) => arg instanceof FormData ? Object.fromEntries(arg) : arg) });
    return window.__answers?.["${name}"] ?? { status: "saved", receipt: { messageId: null } };
  }`).join("\n");
}
const LINK_STUB = `import { createElement } from "react";
export default function Link({ prefetch, ...props }) { return createElement("a", props); }`;
const NAVIGATION_STUB = `const router = { refresh() { window.__refreshed += 1; }, push() {}, replace() {} };
export function useRouter() { return router; }
export function usePathname() { return window.location.pathname; }
export function useSearchParams() { return new URLSearchParams(window.location.search); }
export function unstable_isUnrecognizedActionError() { return false; }`;

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kitPromise;
const cleanups = [];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });

function browserKit() {
  kitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "staff-qa-screens-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    let browser;
    try {
      const out = join(dir, "client.js");
      await build({
        stdin: { contents: ENTRY, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" },
        outfile: out, bundle: true, format: "iife", platform: "browser", jsx: "automatic", tsconfig: root("tsconfig.json"),
        absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
        define: { "process.env.NODE_ENV": '"production"' },
        banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' },
        plugins: [{
          name: "staff-qa-screens-test",
          setup(b) {
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
            b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
            b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
            b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_STUB, resolveDir: root(""), loader: "js" }));
            b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "next-navigation", namespace: "navigation" }));
            b.onLoad({ filter: /.*/, namespace: "navigation" }, () => ({ contents: NAVIGATION_STUB, loader: "js" }));
            b.onLoad({ filter: /-actions\.ts$/ }, ({ path }) => ({ contents: actionStubs(path), loader: "js" }));
          },
        }],
      });
      // Ненастоящий микрофон Chromium и согласие на него — для записи голосового.
      browser = await chromium.launch({ headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
      cleanups.push(() => browser.close());
      return { browser, script: readFileSync(out, "utf8") };
    } catch (error) {
      await browser?.close();
      if (browserRequired) throw error;
      return { skip: `Chromium не запустился: ${error.message}` };
    }
  })();
  return kitPromise;
}

/** Новая страница с собранными компонентами; `routes` отвечают вместо сервера. */
async function open(t, { path = "/", routes = {} } = {}) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  const page = await kit.browser.newPage({ viewport: { width: 1280, height: 900 } });
  cleanups.push(() => page.close());
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }));
  for (const [pattern, handler] of Object.entries(routes)) await page.route(`${ORIGIN}${pattern}`, handler);
  await page.goto(`${ORIGIN}${path}`);
  await page.evaluate(() => { window.__calls = []; window.__refreshed = 0; });
  await page.addScriptTag({ content: kit.script });
  await page.waitForSelector("html[data-ready=true]");
  const mount = (name, props) => page.evaluate(([component, input]) => window.__mount(component, input), [name, props]);
  const calls = (name) => page.evaluate((action) => window.__calls.filter((call) => call.name === action), name);
  return { page, mount, calls, errors };
}

/* ---------------------------------------------------------------- командный чат */

const ME = "30000000-0000-4000-8000-000000000001";
const AIGERIM = "30000000-0000-4000-8000-000000000002";
const AIDAI = "30000000-0000-4000-8000-000000000003";
const SANZHAR = "30000000-0000-4000-8000-000000000004";
const PEOPLE = [
  { membershipId: AIGERIM, displayName: "Айгерим Условная", role: null },
  { membershipId: AIDAI, displayName: "Айдай Примерова", role: null },
  { membershipId: SANZHAR, displayName: "Санжар Эскизов", role: null },
];
const COMPOSER = { channel: "general", participants: PEOPLE, storageScope: `synthetic:${ME}`, quotes: {} };

test("«@» suggests colleagues while typing; the keyboard picks one without sending, and the pick is mentioned", async (t) => {
  const kit = await open(t);
  if (!kit) return;
  const { page, mount, calls, errors } = kit;
  await mount("TeamChatComposer", COMPOSER);
  const field = page.getByRole("textbox");
  await field.click();
  await page.keyboard.type("Привет @ай");
  const list = page.getByRole("listbox");
  await list.waitFor();
  assert.deepEqual(await page.getByRole("option").allTextContents(), ["Айгерим Условная", "Айдай Примерова"]);
  assert.equal(await field.getAttribute("aria-controls"), await list.getAttribute("id"));

  await page.keyboard.press("ArrowDown");
  assert.equal(await page.getByRole("option", { selected: true }).textContent(), "Айдай Примерова");
  await page.keyboard.press("Enter");
  assert.equal(await field.inputValue(), "Привет @Айдай П. ");
  await list.waitFor({ state: "detached" });
  assert.equal((await calls("postTeamChatV2Action")).length, 0, "choosing a name does not send the message");

  await page.keyboard.type("посмотри");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__calls.some((call) => call.name === "postTeamChatV2Action"));
  const [sent] = await calls("postTeamChatV2Action");
  assert.equal(sent.args[0].input.body, "Привет @Айдай П. посмотри");
  assert.deepEqual(sent.args[0].input.mentionedMembershipIds, [AIDAI]);
  assert.deepEqual(errors, []);
});

test("Escape closes the suggestions, and erasing the name removes the mention", async (t) => {
  const kit = await open(t);
  if (!kit) return;
  const { page, mount, errors } = kit;
  await mount("TeamChatComposer", COMPOSER);
  const field = page.getByRole("textbox");
  await field.click();
  await page.keyboard.type("@Сан");
  await page.getByRole("listbox").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("listbox").waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), "@Сан", "Escape keeps the typed text");

  await field.fill("");
  await page.keyboard.type("@Сан");
  await page.getByRole("option", { name: "Санжар Эскизов" }).click();
  assert.equal(await field.inputValue(), "@Санжар Э. ");
  await page.getByLabel("Упомянуть коллегу").click();
  assert.equal(await page.getByRole("checkbox", { name: "Санжар Эскизов" }).isChecked(), true);
  await field.fill("без имени");
  assert.equal(await page.getByRole("checkbox", { name: "Санжар Эскизов" }).isChecked(), false);
  assert.deepEqual(errors, []);
});

test("a name cut out and pasted back still notifies the colleague", async (t) => {
  const kit = await open(t);
  if (!kit) return;
  const { page, mount, calls, errors } = kit;
  await mount("TeamChatComposer", COMPOSER);
  const field = page.getByRole("textbox");
  await field.click();
  await page.keyboard.type("@Сан");
  await page.keyboard.press("Enter");
  await field.fill("посмотри ");
  await field.fill("посмотри @Санжар Э.");
  await field.press("Enter");
  await page.waitForFunction(() => window.__calls.some((call) => call.name === "postTeamChatV2Action"));
  const [sent] = await calls("postTeamChatV2Action");
  assert.deepEqual(sent.args[0].input.mentionedMembershipIds, [SANZHAR]);
  assert.deepEqual(errors, []);
});

test("a one-word name picked before a line break closes the list, and Enter then sends", async (t) => {
  const kit = await open(t);
  if (!kit) return;
  const { page, mount, calls, errors } = kit;
  const single = { membershipId: "30000000-0000-4000-8000-000000000005", displayName: "Тестбек", role: null };
  await mount("TeamChatComposer", { ...COMPOSER, participants: [...PEOPLE, single] });
  const field = page.getByRole("textbox");
  await field.fill("\nдальше");
  await field.evaluate((node) => { node.focus(); node.setSelectionRange(0, 0); });
  await page.keyboard.type("@Тес");
  await page.getByRole("option", { name: "Тестбек" }).waitFor();
  await page.keyboard.press("Enter");
  await page.getByRole("listbox").waitFor({ state: "detached" });
  await page.keyboard.type(",");
  assert.equal(await field.inputValue(), "@Тестбек,\nдальше", "the caret stays right after the name");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__calls.some((call) => call.name === "postTeamChatV2Action"));
  const [sent] = await calls("postTeamChatV2Action");
  assert.equal(sent.args[0].input.body, "@Тестбек,\nдальше");
  assert.deepEqual(sent.args[0].input.mentionedMembershipIds, [single.membershipId]);
  assert.deepEqual(errors, []);
});

test("a file the server will never accept offers only «Убрать»; a broken upload can be repeated", async (t) => {
  let status = 413;
  const kit = await open(t, { routes: { "/api/v3/team-chat-attachments": (route) => route.fulfill({ status, contentType: "application/json", body: "{}" }) } });
  if (!kit) return;
  const { page, mount, errors } = kit;
  await mount("TeamChatComposer", COMPOSER);
  const staged = page.locator("li[data-state=failed]");
  const pick = (name) => page.locator("input[type=file]").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic") });

  await pick("large.pdf");
  await staged.waitFor();
  assert.equal(await staged.getByRole("button", { name: "Повторить" }).count(), 0);
  await staged.getByRole("button", { name: /Убрать/u }).click();
  await staged.waitFor({ state: "detached" });

  status = 500;
  await pick("broken.pdf");
  await staged.waitFor();
  assert.equal(await staged.getByRole("button", { name: "Повторить" }).count(), 1);
  assert.deepEqual(errors, []);
});

test("«Отправить» on a voice recording sends the message with the voice file, not the draft from before it", async (t) => {
  const voice = { id: "50000000-0000-4000-8000-000000000002", kind: "voice", fileName: "voice.webm", mimeType: "audio/webm", byteSize: 2048, durationMs: 1200 };
  const kit = await open(t, { routes: { "/api/v3/team-chat-attachments": (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ attachment: voice }) }) } });
  if (!kit) return;
  const { page, mount, calls, errors } = kit;
  await mount("TeamChatComposer", COMPOSER);
  await page.getByRole("button", { name: "Записать голосовое" }).click();
  const recorder = page.getByRole("group", { name: "Запись голосового" });
  await page.waitForTimeout(1200);
  await recorder.getByRole("button", { name: "Отправить" }).click();
  await page.waitForFunction(() => window.__calls.some((call) => call.name === "postTeamChatV2Action"), null, { timeout: 5000 });
  const [posted] = await calls("postTeamChatV2Action");
  assert.deepEqual(posted.args[0].input.attachmentIds, [voice.id], "the message carries the recording");
  assert.deepEqual(errors, []);
});

const VOICE = {
  id: "40000000-0000-4000-8000-00000000000A", channelKey: "general", sequence: "1", authorMembershipId: AIGERIM,
  authorName: "Айгерим Условная", body: "", parentMessageId: null, mentionedMembershipIds: [], version: "1",
  createdAt: "2026-12-30T06:00:00.000Z", editedAt: null, deletedAt: null, replyCount: 0,
  attachments: [{ id: "50000000-0000-4000-8000-000000000001", kind: "voice", fileName: "voice.webm", mimeType: "audio/webm", byteSize: 2048, durationMs: 4000 }],
};

test("a voice message without text carries the «seen» marker for a colleague, not for its author", async (t) => {
  const kit = await open(t);
  if (!kit) return;
  const { page, mount, errors } = kit;
  const marked = () => page.locator("[data-chat-body]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-chat-body")));
  await mount("TeamChatMessageRow", { message: VOICE, quote: null, ownMembershipId: ME, canModerate: false, participants: PEOPLE });
  await page.locator("article").waitFor();
  assert.deepEqual(await marked(), [VOICE.id.toLowerCase()]);
  await mount("TeamChatMessageRow", { message: VOICE, quote: null, ownMembershipId: AIGERIM, canModerate: false, participants: PEOPLE });
  assert.deepEqual(await marked(), []);
  assert.deepEqual(errors, []);
});

/* ---------------------------------------------------------------- «Настройки» */

const DEPARTMENT = { id: "60000000-0000-4000-8000-000000000001", name: "Отдел проверки", description: null, status: "active", version: 1, memberCount: 0 };

/**
 * Как Next: запись с его собственным состоянием (`__NA`) маршрутизатор не замечает и после сохранения вернул бы
 * в строку прежний адрес, без выбранной записи.
 */
const likeNextHistory = (page) => page.evaluate(() => {
  const original = window.history.replaceState.bind(window.history);
  original({ __NA: true }, "");
  window.__routerUrl = window.location.href;
  window.history.replaceState = (data, unused, url) => {
    if (!data?.__NA && url) window.__routerUrl = new URL(url, window.location.href).href;
    original({ ...data, __NA: true }, unused, url);
  };
});

const ROLE = {
  id: "70000000-0000-4000-8000-000000000001", label: "Проверочная роль", description: null, status: "active", version: 1,
  bundleId: null, bundleVersion: null, permissionKeys: [], draftPermissionKeys: [], memberCount: 0,
};
const STAFFER = {
  membershipId: "80000000-0000-4000-8000-000000000001", displayName: "Проверочный Сотрудник", status: "active", version: 1,
  metadata: { version: 1, departmentId: null, jobTitle: "Проверяющий", directions: [] },
};
const ROLE_WORKSPACE = {
  schemaVersion: 1, permissions: [], roles: [ROLE], departments: [],
  members: [{ membershipId: STAFFER.membershipId, displayName: STAFFER.displayName, systemRole: "staff", accessVersion: 1, assignments: [] }],
};

for (const [component, view, key, id, name, props] of [
  ["RolesNext", "roles", "role", ROLE.id, ROLE.label, { workspace: ROLE_WORKSPACE }],
  ["StaffNext", "people", "member", STAFFER.membershipId, STAFFER.displayName,
    { data: { members: [STAFFER], requests: [], available: true, departments: [] }, roles: ROLE_WORKSPACE, organizationId: "10000000-0000-4000-8000-000000000001" }],
]) {
  test(`${component}: the opened record stays in the address the router keeps after a save`, async (t) => {
    const kit = await open(t, { path: `/settings?section=staff&view=${view}` });
    if (!kit) return;
    const { page, mount, errors } = kit;
    await likeNextHistory(page);
    await mount(component, props);
    await page.getByRole("cell", { name }).click();
    await page.getByRole("dialog").waitFor();
    assert.equal(new URL(page.url()).searchParams.get(key), id);
    assert.equal(new URL(await page.evaluate(() => window.__routerUrl)).searchParams.get(key), id, "the router keeps it too");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(new URL(await page.evaluate(() => window.__routerUrl)).searchParams.get(key), null);
    assert.deepEqual(errors, []);
  });
}

test("an opened department has its own address; a link to it opens the panel, an unknown one says so", async (t) => {
  const kit = await open(t, { path: "/settings?section=staff&view=departments" });
  if (!kit) return;
  const { page, mount, errors } = kit;
  await likeNextHistory(page);
  await mount("DepartmentsNext", { departments: [DEPARTMENT] });
  await page.getByRole("cell", { name: DEPARTMENT.name }).click();
  await page.getByRole("dialog").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("department"), DEPARTMENT.id);
  assert.equal(new URL(await page.evaluate(() => window.__routerUrl)).searchParams.get("department"), DEPARTMENT.id, "the router keeps it too");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).searchParams.get("department"), null);
  assert.equal(new URL(page.url()).searchParams.get("view"), "departments");

  await mount("DepartmentsNext", { departments: [DEPARTMENT], selectedDepartmentId: DEPARTMENT.id });
  await page.getByRole("dialog", { name: DEPARTMENT.name }).waitFor();
  await page.keyboard.press("Escape");
  await mount("DepartmentsNext", { departments: [DEPARTMENT], selectedDepartmentId: "60000000-0000-4000-8000-000000000009" });
  await page.getByRole("alert").waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.deepEqual(errors, []);
});

test("a role panel names the people who have the role", async (t) => {
  const kit = await open(t);
  if (!kit) return;
  const { page, mount, errors } = kit;
  const member = (id, displayName, roleIds) => ({ membershipId: id, displayName, assignments: roleIds.map((roleId) => ({ roleId })) });
  await mount("RoleMembers", { roleId: "role-a", members: [member(ME, "Проверочный Сотрудник", ["role-a"]), member(AIDAI, "Айдай Примерова", ["role-b"])] });
  await page.getByRole("listitem").first().waitFor();
  assert.deepEqual(await page.getByRole("listitem").allTextContents(), ["Проверочный С."]);
  assert.equal(await page.getByTitle("Проверочный Сотрудник").count(), 1);
  assert.deepEqual(errors, []);
});

const TELEPHONY_SERVER = { ingestEnabled: true, crmKey: "configured", crmKeyRotating: false, pbx: "ready" };
const overview = (version, callbackWorkMinutes) => telephonySettings.normalizeTelephonyOverview({
  schemaVersion: 1, organizationId: "10000000-0000-4000-8000-000000000001", now: "2026-12-30T10:00:00.000Z",
  settings: {
    version, updatedAt: null,
    flags: { projectionEnabled: false, uiEnabled: false, dialEnabled: false, missedTaskEnabled: false, unknownLeadEnabled: false, backfillEnabled: false, outboundPaused: false },
    hours: { timezone: "Asia/Bishkek", workingDays: [1, 2, 3, 4, 5], workFrom: "10:00", workTo: "19:00", callbackWorkMinutes },
    escalationMembershipId: null,
    dial: { prefixes: ["+996"], limitUserDay: 150, limitUserGapSeconds: 5, limitOrgHour: 60, limitOrgDay: 400 },
    ceilings: { leadsHour: 10, leadsDay: 40, tasksHour: 30, tasksDay: 120 },
  },
  escalation: null,
  health: {
    status: "ok", now: "2026-12-30T10:00:00.000Z", flags: { projection_enabled: false, outbound_paused: false, backfill_enabled: false },
    directory: { active: 0, inactive: 0, unmapped: 0, last_seen_at: null },
    schedule: {
      retry_run_at: null, settle_run_at: null, users_sync_run_at: null, users_sync_success_at: null, reconcile_run_at: null,
      reconcile_success_at: null, reconcile_cursor_at: null, reconcile_lag_seconds: null, reconcile_daily_run_at: null,
      reconcile_daily_success_at: null, backfill_run_at: null, backfill_cursor_at: null, backfill_done_at: null, probe_run_at: null, probe_success_at: null,
    },
    pbx: { last_ok_at: null, last_error_at: null, last_error_code: null, facts: null },
    last_event_at: null, internal_calls_total: 0,
    evidence: { window_hours: 24, received: 0, rejected: 0, incomplete: 0 },
    automation_stop: { stopped_at: null, code: null }, summaries: {},
    divergence: { window_hours: 24, reconciled_calls: 0, calls: 0 }, work: {},
  },
  extensions: [], staff: [],
});

test("telephony keeps «Сохранено» when the saved version arrives, and the fields show the saved value", async (t) => {
  const kit = await open(t, { routes: {
    "/api/v3/telephony/settings": (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ receipt: { status: "saved", version: 4, changed: [], replayed: false } }) }),
  } });
  if (!kit) return;
  const { page, mount, errors } = kit;
  const section = (version, minutes) => ({
    read: { status: "ready", overview: overview(version, minutes), server: TELEPHONY_SERVER, inboundUrl: "https://crm.example.org/inbound" },
    readOnly: false, nowIso: "2026-12-30T10:00:00.000Z",
  });
  assert.ok(section(3, 15).read.overview, "the synthetic overview is accepted by the real reader");
  await mount("TelephonyNext", section(3, 15));
  const minutes = page.locator("#tel-callbackWorkMinutes");
  await page.locator("[data-testid=v3-telephony-more] > summary").click();
  await minutes.fill("20");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  const status = page.getByTestId("v3-telephony-settings-status");
  await page.waitForFunction(() => window.__refreshed === 1);
  const saved = await status.textContent();

  await mount("TelephonyNext", section(4, 20));
  assert.equal(await minutes.inputValue(), "20");
  assert.equal(await status.textContent(), saved, "the confirmation stays after the page reloads the settings");
  assert.equal(await page.getByRole("button", { name: "Сохранить настройки" }).getAttribute("aria-disabled"), "true", "nothing left to save");

  await mount("TelephonyNext", section(5, 45));
  assert.equal(await minutes.inputValue(), "45", "a newer version replaces the fields");
  assert.deepEqual(errors, []);
});

test("saving empty payment details says students see nothing; filled ones say they see them", async (t) => {
  const kit = await open(t, { routes: { "/api/v3/settings/payment-details": (route) => route.fulfill({ contentType: "application/json", body: "{}" }) } });
  if (!kit) return;
  const { page, mount, errors } = kit;
  const details = { versionNo: 1, text: "", hasQr: false, updatedAt: null, updatedByDisplayName: null };
  await mount("PaymentDetailsNext", { read: { status: "ok", details }, readOnly: false, requestId: "synthetic-request" });
  const status = page.getByRole("status");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await status.waitFor();
  assert.match(await status.textContent(), /не видят/u);
  await page.getByRole("textbox").fill("Получатель: Проверочная организация");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.waitForFunction(() => window.__refreshed === 2);
  assert.doesNotMatch(await status.textContent(), /не видят/u);
  assert.deepEqual(errors, []);
});

/* ---------------------------------------------------------------- «Китайский» */

test("removing the lesson asks first and does nothing when the answer is «no»", async (t) => {
  const kit = await open(t);
  if (!kit) return;
  const { page, mount, calls, errors } = kit;
  await mount("ChineseLessonForm", { lesson: { id: "lesson-1", startsAt: "2027-01-10T12:00:00.000Z", joinUrl: "https://example.org/lesson", title: null } });
  const remove = page.getByRole("button", { name: "Снять урок" });
  page.once("dialog", (dialog) => { void dialog.dismiss(); });
  await remove.click();
  assert.equal((await calls("clearChineseLessonAction")).length, 0);
  page.once("dialog", (dialog) => { void dialog.accept(); });
  await remove.click();
  await page.waitForFunction(() => window.__calls.some((call) => call.name === "clearChineseLessonAction"));
  assert.equal((await calls("clearChineseLessonAction")).length, 1);
  assert.deepEqual(errors, []);
});

/* ---------------------------------------------------------------- воронка поступления */

test("«Отменить» on a shared board names the column the card returns to, and the narrow view follows it (№8)", async (t) => {
  const kit = await open(t, { path: "/admissions-pipeline" });
  if (!kit) return;
  const { page, mount, errors } = kit;
  await page.evaluate(() => { window.__answers = { moveCasePipelineAction: { status: "saved", pipelineStage: "visa", pipelineVersion: 2 } }; });
  // Итальянское дело хранится в `new`, а на «Все страны» стоит в «Сбор документов» — как в самом деле.
  await mount("BoardProbe", { rows: [{ studentCaseId: "case-1", studentDisplayName: "Тест Карточка", pipelineStage: "new", targetCountry: "IT" }],
    query: { q: null, country: null, curator: null } });
  assert.equal(await page.locator("[data-narrow]").textContent(), "documents", "the narrow view opens on the card's column");
  await page.getByRole("button", { name: "Перевести" }).click();
  await page.getByRole("button", { name: "Отменить" }).click();
  await page.getByRole("status").filter({ hasText: "Перемещение отменено" }).waitFor();
  const note = await page.getByRole("status").textContent();
  assert.match(note, /снова в «[^»]*Документы[^»]*»/u);
  assert.doesNotMatch(note, /Новые/u);
  assert.equal(await page.locator("[data-narrow]").textContent(), "documents");
  assert.equal(new URL(page.url()).searchParams.get("stage"), "documents", "the address follows the card without a server round trip");

  // Поздний ответ после ухода с доски не пишет `?stage=` в чужой адрес.
  await page.evaluate(() => window.history.replaceState(null, "", "/students?stage=visa"));
  await page.getByRole("button", { name: "Перевести" }).click();
  await page.getByRole("button", { name: "Отменить" }).click();
  await page.getByRole("status").filter({ hasText: "Перемещение отменено" }).waitFor();
  assert.equal(new URL(page.url()).search, "?stage=visa");
  assert.deepEqual(errors, []);
});

test("Enter while a file uploads does not send; it sends once the file is in", async (t) => {
  const file = { id: "50000000-0000-4000-8000-000000000003", kind: "file", fileName: "plan.pdf", mimeType: "application/pdf", byteSize: 2048, durationMs: null };
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const kit = await open(t, { routes: { "/api/v3/team-chat-attachments": async (route) => { await held; await route.fulfill({ contentType: "application/json", body: JSON.stringify({ attachment: file }) }); } } });
  if (!kit) return;
  const { page, mount, calls, errors } = kit;
  await mount("TeamChatComposer", COMPOSER);
  const field = page.getByRole("textbox", { name: "Сообщение в канал" });
  await field.fill("План на неделю");
  await page.locator("input[type=file]").setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic") });
  await page.locator("li[data-state=uploading]").waitFor();
  await field.press("Enter");
  await page.waitForTimeout(300);
  assert.equal((await calls("postTeamChatV2Action")).length, 0, "nothing is sent while the file uploads");
  release();
  await page.getByRole("button", { name: "Убрать plan.pdf" }).waitFor();
  await field.press("Enter");
  await page.waitForFunction(() => window.__calls.some((call) => call.name === "postTeamChatV2Action"), null, { timeout: 5000 });
  const [posted] = await calls("postTeamChatV2Action");
  assert.deepEqual(posted.args[0].input.attachmentIds, [file.id]);
  assert.deepEqual(errors, []);
});
