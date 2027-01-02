// «Телефон» внутри отдела «Продажи» (владелец 02.01.2027): настоящая оболочка в Chromium с настоящими стилями — где стоит строка, где встаёт
// панель набора и куда возвращается фокус, в развёрнутом меню и в рейке. Сотрудники и номера выдуманные, сервера нет.
// PHONE_MENU_SHOTS=<папка> — сохранить снимки.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const SALES = ["lead.read", "lead.sales.workflow.manage", "sales.register.read", "communication.read.full", "communication.read.summary", "client.read",
  "staff.task.read", "task.create", "telephony.call.dial"];
const actor = (permissionKeys) => ({
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002", membershipId: "aaaaaaaa-1111-4111-8111-000000000001",
  organizationId: "cccccccc-1111-4111-8111-000000000001", platformAccessVersion: 1, email: "synthetic@example.invalid", displayName: "Санжар Эскизов",
  systemRole: "staff", presentationRole: null, assignments: [{ label: "Sales" }], permissionKeys,
});

const ENTRY = `
import { createRoot } from "react-dom/client";
import { AppShell } from "./src/components/staff/AppShell.tsx";
import { PhoneProvider } from "./src/components/staff/phone/PhoneProvider.tsx";
const { actor, phone, collapsed } = window.__SETUP;
createRoot(document.getElementById("root")).render(
  <PhoneProvider initial={phone} canCreateLead ownMembershipId={actor.membershipId}>
    <div className="v3-world" data-surface="staff" data-ui="next">
      <AppShell actor={actor} initialNotifications={null} menuCollapsed={collapsed}><main><h1>Страница</h1></main></AppShell>
    </div>
  </PhoneProvider>);`;
const STUBS = {
  "server-only": "",
  "next/navigation": `const router = { push() {}, replace() {}, refresh() {}, prefetch() {}, back() {} }; const params = new URLSearchParams();
export const useRouter = () => router; export const usePathname = () => window.__SETUP.pathname; export const useSearchParams = () => params; export const unstable_rethrow = () => {}; export const unstable_isUnrecognizedActionError = () => false;`,
  "next/link": `import { createElement } from "react";
export const useLinkStatus = () => ({ pending: false });
export default function Link({ prefetch, scroll, onNavigate, unstable_dynamicOnHover, ...props }) { return createElement("a", props); }`,
};
const plugin = {
  name: "phone-menu",
  setup(b) {
    b.onResolve({ filter: /^(?:server-only|next\/navigation|next\/link)$/ }, ({ path }) => ({ path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: STUBS[path], resolveDir: root(""), loader: "js" }));
    b.onResolve({ filter: /\.png$/ }, () => ({ path: "logo", namespace: "png" }));
    b.onLoad({ filter: /.*/, namespace: "png" }, () => ({ contents: 'module.exports = { src: "/logo.png", width: 1843, height: 842 };', loader: "js" }));
    b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
    // Серверные действия оболочки (выход, уведомления) здесь не нужны.
    b.onLoad({ filter: /[\\/]src[\\/].+\.tsx?$/ }, ({ path }) => {
      const source = readFileSync(path, "utf8");
      if (!/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/u.test(source)) return undefined;
      const names = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/gu)].map((match) => match[1]);
      return { contents: names.map((name) => `export async function ${name}() { throw new Error("${name}"); }`).join("\n"), loader: "ts" };
    });
  },
};

const cleanups = [];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });
let kitPromise;
const browserKit = () => kitPromise ??= (async () => {
  let browser;
  try { browser = await require("playwright").chromium.launch({ headless: true }); } catch (error) {
    if (process.env.EVO_REQUIRE_BROWSER === "1") throw error;
    return { skip: "Chromium не запустился" };
  }
  cleanups.push(() => browser.close());
  const dir = mkdtempSync(join(tmpdir(), "phone-menu-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const from = root("src/app/globals.css");
  const [{ css }] = await Promise.all([
    require("postcss")([require("@tailwindcss/postcss")({ base: root("") })]).process(readFileSync(from, "utf8"), { from }),
    build({
      stdin: { contents: ENTRY, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" }, outfile: join(dir, "client.js"), bundle: true, format: "iife",
      platform: "browser", jsx: "automatic", tsconfig: root("tsconfig.json"), absWorkingDir: root(""), logLevel: "silent",
      define: { "process.env.NODE_ENV": '"production"' }, banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' }, plugins: [plugin],
    }),
  ]);
  return { browser, script: readFileSync(join(dir, "client.js"), "utf8"), css: `${css}\n${readFileSync(root("src/app/(staff)/staff.css"), "utf8")}` };
})();

async function open(t, { keys = SALES, missed = 0, collapsed = false, pathname = "/main", phone = true } = {}) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  const page = await kit.browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  t.after(() => page.close());
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const state = { mapped: true, canDial: true, missed, dial: null, calls: [] };
  await page.route("http://localhost:4173/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v3/telephony/phone") return route.fulfill({ json: { release: null, now: new Date().toISOString(), phone: { enabled: true, ...state } } });
    if (path.startsWith("/api/") || path === "/logo.png") return route.fulfill({ status: 204 });
    return route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Меню</title><style>${kit.css}</style><body><div id="root"></div></body></html>` });
  });
  await page.goto("http://localhost:4173/");
  await page.evaluate((setup) => { window.__SETUP = setup; }, { actor: actor(keys), phone: phone ? state : null, collapsed, pathname });
  await page.addScriptTag({ content: kit.script });
  await page.getByTestId("v3-shell").waitFor();
  const panel = page.getByTestId("v3-phone-panel");
  return {
    page, panel, errors,
    row: page.getByTestId("v3-phone-trigger").filter({ visible: true }),
    /** Кнопка отдела: в развёрнутом меню — заголовок, в рейке — значок. */
    sales: page.getByRole("button", { name: /^Продажи/u }),
    field: panel.getByRole("textbox"),
    shot: (name) => process.env.PHONE_MENU_SHOTS ? page.screenshot({ path: join(process.env.PHONE_MENU_SHOTS, `${name}.png`) }) : null,
  };
}
/** Фокус встаёт следующим шагом после закрытия: ждём его не дольше секунды. */
const focused = (locator) => locator.evaluate(async (element) => {
  for (let step = 0; step < 50 && element !== document.activeElement; step += 1) await new Promise((done) => setTimeout(done, 20));
  return element === document.activeElement;
});
/** Панель стоит сбоку от кнопки, а не в углу окна. */
async function beside(panel, anchor) {
  const [box, from] = [await panel.boundingBox(), await anchor.boundingBox()];
  assert.ok(box.x >= from.x + from.width && box.x - from.x - from.width < 40, `сбоку: ${box.x} от ${from.x + from.width}`);
  assert.ok(box.y <= from.y + from.height && box.y + box.height >= from.y, `на высоте кнопки: ${box.y}…${box.y + box.height} и ${from.y}`);
}

test("«Телефон» стоит внутри «Продаж» после Inbox и виден, когда отдел раскрыт", async (t) => {
  const ui = await open(t);
  if (!ui) return;
  assert.equal(await ui.row.count(), 0, "отдел закрыт — строки на виду нет");
  await ui.sales.click();
  await ui.shot("menu-open");
  const items = await ui.page.getByRole("listitem").filter({ has: ui.sales }).getByRole("listitem").allInnerTexts();
  assert.equal(items.indexOf("Телефон"), items.indexOf("Inbox") + 1, items.join(", "));
  await ui.row.click();
  await ui.field.waitFor();
  assert.ok(await focused(ui.field), "номер печатают сразу");
  await beside(ui.panel, ui.row);
  await ui.shot("menu-panel");
  await ui.row.click();
  await ui.panel.waitFor({ state: "detached" });
  await ui.row.click();
  await ui.field.waitFor();
  await ui.page.keyboard.press("Escape");
  await ui.panel.waitFor({ state: "detached" });
  assert.ok(await focused(ui.row), "Esc возвращает на строку");
  assert.deepEqual(ui.errors, []);
});

test("в рейке «Телефон» — в списке «Продаж»: список закрывается, панель встаёт у значка отдела", async (t) => {
  const ui = await open(t, { collapsed: true, missed: 2 });
  if (!ui) return;
  assert.match(await ui.sales.getAttribute("aria-label"), /без перезвона: 2/u);
  await ui.sales.click();
  await ui.row.waitFor();
  await ui.shot("rail-list");
  await ui.row.click();
  await ui.field.waitFor();
  assert.equal(await ui.row.count(), 0, "список закрыт");
  assert.ok(await focused(ui.field));
  await beside(ui.panel, ui.sales);
  await ui.shot("rail-panel");
  // Щелчок внутри панели её не закрывает.
  await ui.panel.getByRole("tab", { name: /Звонки/u }).click();
  assert.ok(await ui.panel.isVisible());
  await ui.page.keyboard.press("Escape");
  await ui.panel.waitFor({ state: "detached" });
  assert.ok(await focused(ui.sales), "Esc возвращает на значок отдела");
  assert.deepEqual(ui.errors, []);
});

test("пропущенные видны на закрытом отделе, а в раскрытом — на самой строке", async (t) => {
  const ui = await open(t, { missed: 3 });
  if (!ui) return;
  await ui.shot("menu-missed");
  assert.equal(await ui.sales.getAttribute("aria-label"), "Продажи: без перезвона: 3");
  await ui.sales.click();
  assert.equal(await ui.sales.getAttribute("aria-label"), null);
  assert.equal(await ui.row.getAttribute("aria-label"), "Телефон, без перезвона: 3");
  assert.match(await ui.row.innerText(), /3/u);
});

test("щелчок мимо закрывает панель; без телефона строки нет; право звонить без «Продаж» оставляет её под «Поиском»", async (t) => {
  const ui = await open(t);
  if (!ui) return;
  await ui.sales.click();
  await ui.row.click();
  await ui.field.waitFor();
  await ui.page.mouse.click(1200, 700);
  await ui.panel.waitFor({ state: "detached" });

  const none = await open(t, { phone: false });
  await none.sales.click();
  assert.equal(await none.row.count(), 0);

  const other = await open(t, { keys: ["staff.task.read", "telephony.call.dial"] });
  assert.equal(await other.sales.count(), 0);
  await other.row.click();
  await other.field.waitFor();
  await beside(other.panel, other.row);
});
