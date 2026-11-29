// «ИИ-агенты → Чат» на весь экран (решение владельца 26.10.2026; с 27.11.2026 — всегда, как у ChatGPT, холст «Чат C v2»):
// чистые правила прежнего режима (запоминание, Esc, маршрут), исходники рамки и оболочки, а в настоящем Chromium —
// оболочка CRM с рамкой чата и настоящим правилом staff.css: меню, строка логотипа и панель вкладок спрятаны уже в
// серверной разметке (до скриптов), а экраны без рамки чата остаются с меню.
//
//   node --conditions=react-server --experimental-strip-types --test tests/v3-chat-focus.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { AI_AGENT_SHELL_DEFAULT_TAB, isAiAgentChatRoute, isFillRoute } from "../src/lib/v3/board-layout.ts";
import { AI_AGENT_DEFAULT_TAB, parseAiAgentRoute } from "../src/lib/v3/ai-agents-view.ts";
import {
  CHAT_FOCUS_STORAGE_KEY,
  chatFocusEscapeExits,
  hasOpenOverlay,
  isTextEntryTarget,
  readChatFocus,
  subscribeChatFocus,
  writeChatFocus,
} from "../src/lib/v3/chat-focus.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFileSync(root(path), "utf8");

/* ------------------------------------------------------------------ маршрут */

test("режим есть только у «Чата»; высота окна у досок, WhatsApp и чата — как была", () => {
  assert.equal(isAiAgentChatRoute("/ai-agents/director", "command"), true);
  assert.equal(isAiAgentChatRoute("/ai-agents/curator-cn", "command"), true);
  // «Чат» — вкладка по умолчанию (решение владельца 26.10.2026): адрес без `?tab=` — тоже чат,
  // и оболочка думает о вкладке по умолчанию так же, как страница агента.
  assert.equal(AI_AGENT_SHELL_DEFAULT_TAB, AI_AGENT_DEFAULT_TAB);
  assert.equal(parseAiAgentRoute({})?.tab, AI_AGENT_SHELL_DEFAULT_TAB);
  for (const tab of [null, undefined]) assert.equal(isAiAgentChatRoute("/ai-agents/director", tab), true, `без ?tab= (${tab})`);
  assert.equal(isFillRoute("/ai-agents/director"), true, "чат по умолчанию — во всё окно");
  for (const tab of ["runs", "overview", "drafts", "settings", "instructions", ""]) {
    assert.equal(isAiAgentChatRoute("/ai-agents/director", tab), false, `вкладка ${tab}`);
  }
  for (const path of ["/ai-agents", "/ai-agents/director/x", "/pipeline", "/inbox", "/tasks", null, undefined]) {
    assert.equal(isAiAgentChatRoute(path, "command"), false, String(path));
  }
  assert.equal(isFillRoute("/ai-agents/director", "command"), true);
  assert.equal(isFillRoute("/ai-agents/director", "runs"), false);
  assert.equal(isFillRoute("/pipeline"), true);
  assert.equal(isFillRoute("/admissions-pipeline"), true);
  assert.equal(isFillRoute("/inbox"), true);
  assert.equal(isFillRoute("/tasks", "command"), false);
});

/* -------------------------------------------------------------- запоминание */

function fakeWindow({ throwOn = [] } = {}) {
  const data = new Map();
  const listeners = new Set();
  const fail = (name) => { if (throwOn.includes(name)) throw new DOMException("denied", "SecurityError"); };
  const localStorage = {
    getItem: (key) => { fail("getItem"); return data.has(key) ? data.get(key) : null; },
    setItem: (key, value) => { fail("setItem"); data.set(key, String(value)); },
    removeItem: (key) => { fail("removeItem"); data.delete(key); },
  };
  return {
    data,
    listeners,
    window: {
      localStorage,
      addEventListener: (type, listener) => { if (type === "storage") listeners.add(listener); },
      removeEventListener: (type, listener) => { if (type === "storage") listeners.delete(listener); },
    },
  };
}

function withWindow(fake, run) {
  const previous = globalThis.window;
  globalThis.window = fake.window;
  try { return run(); } finally { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; }
}

test("выбор запоминается в хранилище браузера и снимается его удалением", () => {
  const fake = fakeWindow();
  withWindow(fake, () => {
    assert.equal(readChatFocus(), false, "по умолчанию меню на месте");
    writeChatFocus(true);
    assert.equal(fake.data.get(CHAT_FOCUS_STORAGE_KEY), "1");
    assert.equal(readChatFocus(), true);
    writeChatFocus(false);
    assert.equal(fake.data.has(CHAT_FOCUS_STORAGE_KEY), false, "выключенный режим не хранится");
    assert.equal(readChatFocus(), false);
  });
});

test("подписка слышит свои записи и чужую вкладку, и снимается", () => {
  const fake = fakeWindow();
  withWindow(fake, () => {
    let calls = 0;
    const unsubscribe = subscribeChatFocus(() => { calls += 1; });
    assert.equal(fake.listeners.size, 1);
    writeChatFocus(true);
    assert.equal(calls, 1);
    const [onStorage] = [...fake.listeners];
    onStorage({ key: CHAT_FOCUS_STORAGE_KEY });
    onStorage({ key: null });
    assert.equal(calls, 3, "запись из другой вкладки и «очистить всё» слышны");
    onStorage({ key: "другой-ключ" });
    assert.equal(calls, 3, "чужой ключ не будит оболочку");
    unsubscribe();
    assert.equal(fake.listeners.size, 0);
    writeChatFocus(false);
    assert.equal(calls, 3, "после отписки тишина");
  });
});

test("хранилище недоступно или не пишет: режим работает на время вкладки и ничего не бросает", () => {
  for (const throwOn of [["getItem", "setItem", "removeItem"], ["setItem"]]) {
    const fake = fakeWindow({ throwOn });
    withWindow(fake, () => {
      let calls = 0;
      subscribeChatFocus(() => { calls += 1; });
      assert.doesNotThrow(() => writeChatFocus(true), throwOn.join());
      assert.equal(readChatFocus(), true, `${throwOn.join()}: выбор держится до закрытия вкладки`);
      writeChatFocus(false);
      assert.equal(readChatFocus(), false);
      assert.equal(calls, 2);
    });
  }
  // Без window (сервер): «выключено», запись не падает.
  assert.equal(readChatFocus(), false);
  assert.doesNotThrow(() => writeChatFocus(false));
  // Рабочее хранилище снова главнее значения вкладки.
  const fake = fakeWindow();
  withWindow(fake, () => {
    writeChatFocus(true);
    assert.equal(readChatFocus(), true);
    writeChatFocus(false);
  });
});

/* ---------------------------------------------------------------------- Esc */

const el = (tagName, extra = {}) => ({ tagName, getAttribute: () => null, ...extra });
const doc = (selectors = {}) => ({ querySelector: (selector) => selectors[selector] ?? null });
const escape = (over = {}) => ({ key: "Escape", defaultPrevented: false, isComposing: false, target: el("BODY"), ...over });

test("Esc возвращает меню, только когда он ничей другой", () => {
  assert.equal(chatFocusEscapeExits(escape(), doc()), true);
  assert.equal(chatFocusEscapeExits(escape({ key: "Enter" }), doc()), false);
  assert.equal(chatFocusEscapeExits(escape({ defaultPrevented: true }), doc()), false, "уже обработан другим");
  assert.equal(chatFocusEscapeExits(escape({ isComposing: true }), doc()), false, "набор через IME");
  for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) {
    assert.equal(chatFocusEscapeExits(escape({ [modifier]: true }), doc()), false, modifier);
  }
  // Поле ввода: Esc принадлежит ему.
  for (const target of [el("TEXTAREA"), el("INPUT", { type: "text" }), el("INPUT"), el("INPUT", { type: "search" }), el("SELECT"), el("DIV", { isContentEditable: true }), el("DIV", { getAttribute: (name) => (name === "role" ? "combobox" : null) })]) {
    assert.equal(chatFocusEscapeExits(escape({ target }), doc()), false, `${target.tagName} ${target.type ?? ""}`);
  }
  // Кнопка, флажок, ссылка — не поле ввода.
  for (const target of [el("BUTTON"), el("A"), el("INPUT", { type: "checkbox" }), el("INPUT", { type: "radio" }), el("DIV")]) {
    assert.equal(chatFocusEscapeExits(escape({ target }), doc()), true, `${target.tagName} ${target.type ?? ""}`);
  }
  // Открыт диалог, модальный лист или всплывающий слой: Esc закрывает его.
  assert.equal(chatFocusEscapeExits(escape(), doc({ "dialog[open], [aria-modal=\"true\"]": {} })), false);
  assert.equal(chatFocusEscapeExits(escape(), doc({ ":popover-open": {} })), false);
  assert.equal(isTextEntryTarget(null), false);
  assert.equal(isTextEntryTarget(undefined), false);
  assert.equal(isTextEntryTarget("поле"), false);
});

test("браузер без `:popover-open` не ломает Esc", () => {
  const old = { querySelector: (selector) => { if (selector === ":popover-open") throw new SyntaxError("bad selector"); return null; } };
  assert.equal(hasOpenOverlay(old), false);
  assert.equal(chatFocusEscapeExits(escape(), old), true);
});

/* ---------------------------------------------------------------- исходники */

test("исходники: меню только скрывается, кнопка — единственный выход, тот же адрес остаётся в оболочке", () => {
  const shell = read("src/components/staff/AppShell.tsx");
  assert.match(shell, /useChatFocusController\(isAiAgentChatRoute\(pathname, query\.get\("tab"\)\)\)/u);
  assert.match(shell, /chatFocus\.active \? "md:hidden" : "md:flex"/u, "меню остаётся в DOM: уведомления и опрос не пропадают");
  assert.match(shell, /<ChatFocusProvider value=\{chatFocus\.value\}>\{children\}<\/ChatFocusProvider>/u);
  assert.match(shell, /data-chat-focus=\{chatFocus\.active \? "" : undefined\}/u);
  assert.match(shell, /className="group\/shell flex min-h-dvh flex-col md:flex-row"/u);
  assert.doesNotMatch(shell, /requestFullscreen/u, "это не полноэкранный режим браузера (iPhone его не знает, Esc забирает браузер)");

  const focus = read("src/components/staff/ChatFocus.tsx");
  assert.match(focus, /on && chatRoute && buttons > 0/u, "меню прячется, только пока на экране кнопка");
  assert.match(focus, /useSyncExternalStore\(subscribeChatFocus, readChatFocus, \(\) => false\)/u, "сервер и первая отрисовка — «выключено»");
  assert.match(focus, /useLayoutEffect\(\(\) => attach\?\.\(\), \[attach\]\)/u);
  assert.doesNotMatch(focus, /aria-pressed=/u, "имя кнопки меняется с состоянием — состояние не дублируется aria-pressed («Свернуть, нажата» читается наоборот)");
  assert.match(focus, /"max-md:hidden"/u, "на телефоне кнопки нет");
  assert.match(focus, /\{on \? "Свернуть" : "На весь экран"\}/u);
  assert.match(focus, /data-testid="v3-aia-focus-toggle"/u);
  assert.doesNotMatch(focus, /requestFullscreen/u);

  const lib = read("src/lib/v3/chat-focus.ts");
  assert.match(lib, /try \{\s*return typeof window === "undefined" \? null : window\.localStorage;\s*\} catch/u, "доступ к хранилищу обёрнут в try/catch");
});

test("исходники: «Чат» — рамка на весь экран без шапки страницы; оболочка прячет своё правилом staff.css, остальные вкладки прежние", () => {
  const chat = read("src/components/staff/ai-agents-next/NextChat.tsx");
  assert.match(chat, /<main data-testid="v3-ai-agent-page" data-aia-full="" className="flex h-dvh min-h-0 w-full min-w-0 bg-bg">/u, "рамка чата на высоту окна несёт метку полноэкранного чата");
  assert.match(chat, /<CommandWorkspace/u);
  assert.doesNotMatch(chat, /ChatFocusToggle|max-w-\[1240px\]/u, "кнопки «На весь экран» и потолка ширины больше нет: чат всегда на весь экран");
  const page = read("src/components/staff/ai-agents-next/NextAgentPage.tsx");
  assert.match(page, /if \(chat\) return <NextChat props=\{props\} gate=\{gate\}/u, "«Чат» рисует полноэкранная рамка, а не шапка страницы агента");

  const css = read("src/app/(staff)/staff.css");
  assert.match(css, /@media \(width >= 48rem\) \{\n {2}\.v3-world\[data-surface="staff"\] \[data-testid="v3-shell"\]:has\(\[data-aia-full\]\) > \[data-shell-menu\] \{\n {4}display: none;/u, "компьютер: боковое меню спрятано, пока на экране рамка чата");
  assert.match(css, /\.v3-world\[data-surface="staff"\]:has\(\[data-aia-full\]\) \{\n {4}--shell-top: 0px;\n {4}--shell-tabbar: 0px;/u, "телефон: высоты строки логотипа и панели вкладок — ноль");
  assert.match(css, /:has\(\[data-aia-full\]\) > :is\(\[data-testid="v3-shell-topbar"\], \[data-testid="v3-shell-tabbar"\]\) \{\n {4}display: none;/u, "телефон: строка логотипа и панель вкладок спрятаны");
  assert.doesNotMatch(css, /data-aia-workspace|data-aia-chat/u, "правил прежней рамки «Поручить» на телефоне больше нет");

  const tabs = read("src/components/staff/queue/QueueViewTabs.tsx");
  // 14.11.2026: линии под рядом вкладок нет нигде — любой ряд ровно по высоте вкладки, рамка фокуса всегда внутри.
  assert.match(tabs, /<ul className="flex min-w-max items-center gap-1" data-tab-ring="inset">/u);
  assert.match(css, /\.v3-world \[data-tab-ring="inset"\] \.v3-choice:focus-visible \{\n {2}outline-offset: -2px;\n\}/u, "ряд вкладок ровно по высоте вкладки — рамка фокуса внутри, а не обрезана");

  const pageSource = read("src/app/(staff)/ai-agents/[key]/page.tsx");
  // С #1327 рамку чата и шапку остальных вкладок рисует «Новый вид» (NextAgentPage), страница передаёт ему те же свойства.
  assert.doesNotMatch(pageSource, /<AgentChatShell|<PartShell/u);
  assert.match(pageSource, /<NextAgentPageLazy \{\.\.\.bodyProps\}/u);
  assert.doesNotMatch(pageSource, /fill=\{tab === "command"\}/u);

  const body = read("src/components/staff/ai-agents/AgentBody.tsx");
  assert.match(body, /\{chat \? null : <AgentTabs /u, "на «Поручить» вкладки стоят в шапке, второго ряда нет");
  assert.match(read("src/lib/v3/board-layout.ts"), /\(tab \?\? AI_AGENT_SHELL_DEFAULT_TAB\) === "command"/u);
});

/* ----------------------------------------------------------- настоящий браузер */

const LINK_SHIM = `
const React = require("react");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const ONLY = new Set(["prefetch", "scroll", "replace", "shallow", "locale", "passHref", "legacyBehavior", "onNavigate", "as", "unstable_dynamicOnHover"]);
function Link(props) {
  const router = React.useContext(AppRouterContext);
  const rest = {};
  for (const [key, value] of Object.entries(props)) if (!ONLY.has(key) && key !== "href" && key !== "onClick") rest[key] = value;
  const href = String(props.href);
  return React.createElement("a", { ...rest, href, onClick(event) {
    if (props.onClick) props.onClick(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || rest.target) return;
    event.preventDefault();
    let prevented = false;
    if (props.onNavigate) props.onNavigate({ preventDefault() { prevented = true; } });
    if (!prevented) router.push(href);
  } });
}
module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;
`;
const NOTIFICATION_STUB = `
export async function loadStaffNotificationsAction() { return { ok: true, page: { unreadCount: "0", nextCursor: null, items: [] } }; }
export async function markStaffNotificationReadAction() { return { ok: true }; }
export async function markAllStaffNotificationsReadAction() { return { ok: true }; }`;
const APP = `
import { useMemo, useState } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { ImageConfigContext } from "next/dist/shared/lib/image-config-context.shared-runtime";
import { imageConfigDefault } from "next/dist/shared/lib/image-config";
import { AppShell } from "@/components/staff/AppShell";

const ACTOR = {
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002",
  membershipId: "aaaaaaaa-1111-4111-8111-000000000001", organizationId: "eeeeeeee-4444-4444-8444-000000000000", platformAccessVersion: 1,
  email: "synthetic@example.invalid", assignments: [], permissionKeys: [], displayName: "Администратор (синтетический)", systemRole: "admin", presentationRole: null,
};
function Page({ search, pathname }) {
  const params = new URLSearchParams(search);
  // Страница агента без ?tab= — «Чат» (вкладка по умолчанию); другие страницы — не чат.
  const agentPage = pathname.startsWith("/ai-agents/") && !pathname.slice("/ai-agents/".length).includes("/");
  const tab = agentPage ? params.get("tab") ?? "command" : null;
  // «broken» — страница чата без рамки, как экран «агент недоступен»: адрес чата, а рамки чата нет.
  if (tab !== "command" || params.get("broken")) return <main data-testid="other-tab"><h1>Запуски</h1></main>;
  // Рамка чата, как у \`NextChat\`: метка полноэкранного чата и выход «← ИИ-агенты» в её панели.
  return (
    <main data-testid="v3-ai-agent-page" data-aia-full="" className="flex h-dvh min-h-0 w-full min-w-0 bg-bg">
      <nav aria-label="Разговоры с агентом"><a href="/ai-agents" data-testid="v3-aia-chat-back">ИИ-агенты</a></nav>
      <h1>Директор / Аналитик</h1>
      <textarea data-testid="field" aria-label="Поручение агенту" />
    </main>
  );
}
export function App({ initial }) {
  const [loc, setLoc] = useState(initial);
  const router = useMemo(() => ({
    push: (href) => { const url = new URL(href, "http://x"); setLoc({ pathname: url.pathname, search: url.search }); },
    replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {},
  }), []);
  if (typeof window !== "undefined") window.__go = (href) => router.push(href);
  return (
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={loc.pathname}>
        <SearchParamsContext.Provider value={new URLSearchParams(loc.search)}>
          <ImageConfigContext.Provider value={{ ...imageConfigDefault, unoptimized: true }}>
            <div className="v3-world" data-surface="staff">
              <AppShell actor={ACTOR} initialNotifications={null}><Page search={loc.search} pathname={loc.pathname} /></AppShell>
            </div>
          </ImageConfigContext.Provider>
        </SearchParamsContext.Provider>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>
  );
}`;
const BROWSER_SSR = `import { renderToString } from "react-dom/server";
import { App } from "./app.tsx";
export const render = (initial) => renderToString(<App initial={initial} />);`;
const BROWSER_CLIENT = `import { hydrateRoot } from "react-dom/client";
import { App } from "./app.tsx";
hydrateRoot(document.getElementById("root"), <App initial={window.__INITIAL} />, { onRecoverableError: (error) => window.__errors.push(String(error)) });
document.documentElement.dataset.ready = "true";`;

let browserKitPromise;
const browserCleanups = [];
after(async () => { for (const cleanup of browserCleanups) await cleanup(); });
// The PR checks install Chromium and set EVO_REQUIRE_BROWSER=1 (PLAN_CHANGES 22.11.2026): there a browser that does not
// start fails these tests instead of skipping them. Elsewhere (a laptop without Playwright browsers) they still skip.
const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
function browserKit() {
  browserKitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "chat-focus-"));
    let browser;
    try {
      const resolveRoot = root("");
      const common = {
        bundle: true, jsx: "automatic", tsconfig: root("tsconfig.json"), absWorkingDir: resolveRoot, nodePaths: [root("node_modules")], logLevel: "silent",
        define: { "process.env.NODE_ENV": '"production"' },
        plugins: [{
          name: "chat-focus-browser",
          setup(b) {
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
            b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
            b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
            b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_SHIM, resolveDir: resolveRoot, loader: "js" }));
            b.onResolve({ filter: /\.png$/ }, () => ({ path: "logo", namespace: "png" }));
            b.onLoad({ filter: /.*/, namespace: "png" }, () => ({ contents: 'module.exports = { src: "/logo.png", width: 1843, height: 842 };', loader: "js" }));
            b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
            // Серверные действия оболочки (выход, просмотр роли, уведомления) здесь не нужны: уведомления пусты, остальные отказывают.
            b.onLoad({ filter: /[\\/]src[\\/].+\.tsx?$/ }, (args) => {
              const source = readFileSync(args.path, "utf8");
              if (!/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/u.test(source)) return undefined;
              if (args.path.endsWith("staff-notification-actions.ts")) return { contents: NOTIFICATION_STUB, loader: "ts" };
              const names = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/gu)].map((match) => match[1]);
              return { contents: names.map((name) => `export async function ${name}() { throw new Error("server action ${name} is not available in this test"); }`).join("\n"), loader: "ts" };
            });
          },
        }],
      };
      writeFileSync(join(dir, "app.tsx"), APP);
      writeFileSync(join(dir, "ssr.tsx"), BROWSER_SSR);
      writeFileSync(join(dir, "client.tsx"), BROWSER_CLIENT);
      await build({ ...common, entryPoints: [join(dir, "ssr.tsx")], outfile: join(dir, "ssr.cjs"), platform: "node", format: "cjs" });
      // Next читает `process.env.__NEXT_*` в браузерной сборке: без объекта `process` клиент падает до гидратации.
      await build({ ...common, entryPoints: [join(dir, "client.tsx")], outfile: join(dir, "client.js"), platform: "browser", format: "iife", banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' } });
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      if (browserRequired) throw error;
      return { skip: `Chromium не запустился: ${String(error?.message ?? error).split("\n")[0]}` };
    }
    const { render } = createRequire(import.meta.url)(join(dir, "ssr.cjs"));
    const clientJs = readFileSync(join(dir, "client.js"), "utf8");
    // Утилиты, на которые опирается раскладка (виден ли пункт, что скрыто на телефоне), и настоящее правило staff.css
    // для полноэкранного чата — блок от его комментария до фона Эви.
    const staffCss = readFileSync(root("src/app/(staff)/staff.css"), "utf8");
    const fullChat = staffCss.slice(staffCss.indexOf("@media (width >= 48rem) {\n  .v3-world[data-surface=\"staff\"] [data-testid=\"v3-shell\"]:has([data-aia-full])"), staffCss.indexOf("/*\n * Фон чата с агентом «как у Эви»"));
    if (!fullChat.includes("data-aia-full")) throw new Error("правило полноэкранного чата не найдено в staff.css");
    const css = `.hidden{display:none}@media (width >= 48rem){.md\\:hidden{display:none}.md\\:flex{display:flex}}@media (width < 48rem){.max-md\\:hidden{display:none}}${fullChat}`;
    const html = new Map();
    // Ленивые куски нового вида («?» — `HelpTip`) подгружаются асинхронно: первая отдача рисует заглушку в границе Suspense, и такая
    // разметка не гидратируется без ошибки React #419. Сборка Next отдаёт уже загруженные куски; здесь рендерим, пока две отдачи
    // подряд не совпадут и в разметке не останется границы, которую сервер не закончил (`<!--$!-->`).
    // Так тест не проверяет первую отдачу с заглушкой: от ошибки #419 в production защищает предзагрузка динамических
    // модулей в SSR самого Next, а не этот тест.
    const settled = async (initial) => {
      let previous = null;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const markup = render(initial);
        if (markup === previous && !markup.includes("<!--$!-->")) return markup;
        previous = markup;
        await new Promise((done) => setTimeout(done, 15));
      }
      throw new Error("серверная разметка не устоялась");
    };
    const server = createServer(async (request, response) => {
      const url = new URL(request.url, "http://x");
      if (url.pathname === "/client.js") { response.writeHead(200, { "content-type": "text/javascript" }); response.end(clientJs); return; }
      const initial = { pathname: url.pathname, search: url.search };
      const markup = await settled(initial);
      html.set(url.pathname + url.search, markup);
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>chat focus</title><style>${css}</style></head><body><div id="root">${markup}</div>
<script>window.__INITIAL=${JSON.stringify(initial)};window.__errors=[];</script><script src="/client.js"></script></body></html>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browserCleanups.push(async () => { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); });
    return {
      html,
      async open(path, { stored = null, viewport = { width: 1280, height: 800 } } = {}) {
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        // Хранилище задаёт сотрудник заранее: страница видит его уже при первой отрисовке.
        if (stored !== null) await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [CHAT_FOCUS_STORAGE_KEY, stored]);
        const crashed = [];
        page.on("pageerror", (error) => crashed.push(String(error)));
        await page.goto(`${base}${path}`);
        await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 10_000 }).catch((error) => { throw new Error(`${error.message.split("\n")[0]}; ${crashed.join(" | ")}`); });
        return { page, context };
      },
    };
  })();
  return browserKitPromise;
}
const COMMAND = "/ai-agents/director";
const shown = (page, selector) => page.evaluate((css) => { const element = document.querySelector(css); return Boolean(element) && getComputedStyle(element).display !== "none"; }, selector);
const menuShown = (page) => shown(page, "[data-shell-menu]");

test("браузер: чат на весь экран уже в серверной разметке — меню спрятано до скриптов, без мигания и без кнопки", async (t) => {
  const kit = await browserKit();
  if (kit.skip) return t.skip(kit.skip);
  const { page, context } = await kit.open(COMMAND);
  try {
    const server = kit.html.get(COMMAND);
    assert.match(server, /data-shell-menu/u, "меню остаётся в разметке: уведомления и их опрос не пропадают");
    assert.match(server, /data-aia-full=""/u);
    assert.doesNotMatch(server, /v3-aia-focus-toggle|data-chat-focus/u, "кнопки «На весь экран» больше нет — режим включён всегда");
    assert.deepEqual(await page.evaluate(() => window.__errors), [], "гидратация без ошибок");
    assert.equal(await menuShown(page), false, "боковое меню спрятано");
    assert.equal(await shown(page, "[data-testid=v3-aia-chat-back]"), true, "выход — «← ИИ-агенты» в панели чата");
    // Без скриптов (только серверная разметка и CSS) меню тоже спрятано: при загрузке оно не мигает.
    const bare = await context.newPage();
    await bare.route("**/client.js", (route) => route.abort());
    await bare.goto(page.url());
    assert.equal(await menuShown(bare), false, "серверная разметка без скриптов — уже без меню");
    await bare.close();
  } finally { await context.close(); }
});

test("браузер: другие вкладки, страницы и экран без рамки чата — с меню; вернулись в чат — снова на весь экран", async (t) => {
  const kit = await browserKit();
  if (kit.skip) return t.skip(kit.skip);
  const { page, context } = await kit.open(COMMAND);
  try {
    await page.evaluate(() => window.__go("/ai-agents/director?tab=runs"));
    await page.waitForSelector("[data-testid=other-tab]");
    assert.equal(await menuShown(page), true, "вкладка «История работы» — с меню");
    for (const path of ["/ai-agents/director?tab=command", "/ai-agents/director?run=33333333-3333-4333-8333-333333333333", "/ai-agents/director?new=1", "/ai-agents/director"]) {
      await page.evaluate((to) => window.__go(to), path);
      await page.waitForSelector("[data-aia-full]");
      assert.equal(await menuShown(page), false, `${path} — на весь экран`);
    }
    // Адрес чата, а рамки чата нет (агент недоступен, не найден): меню на месте — сотрудник не остаётся без выхода.
    await page.evaluate(() => window.__go("/ai-agents/director?tab=command&broken=1"));
    await page.waitForSelector("[data-testid=other-tab]");
    assert.equal(await menuShown(page), true, "без рамки чата меню не прячется");
    await page.evaluate(() => window.__go("/tasks"));
    await page.waitForSelector("[data-testid=other-tab]");
    assert.equal(await menuShown(page), true);
    assert.deepEqual(await page.evaluate(() => window.__errors), []);
  } finally { await context.close(); }
});

test("браузер: на телефоне чат без строки логотипа и панели вкладок; без рамки чата оболочка прежняя", async (t) => {
  const kit = await browserKit();
  if (kit.skip) return t.skip(kit.skip);
  const { page, context } = await kit.open(COMMAND, { viewport: { width: 390, height: 844 } });
  try {
    assert.equal(await shown(page, "[data-testid=v3-shell-topbar]"), false, "строки с логотипом нет");
    assert.equal(await shown(page, "[data-testid=v3-shell-tabbar]"), false, "панели вкладок нет");
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".v3-world")).getPropertyValue("--shell-tabbar").trim()), "0px", "отступ под панель вкладок — ноль");
    assert.equal(await menuShown(page), false, "меню телефона — лист «Ещё», закрыт");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
    await page.evaluate(() => window.__go("/ai-agents/director?tab=runs"));
    await page.waitForSelector("[data-testid=other-tab]");
    assert.equal(await shown(page, "[data-testid=v3-shell-topbar]"), true, "другая вкладка — строка с логотипом на месте");
    assert.equal(await shown(page, "[data-testid=v3-shell-tabbar]"), true, "и панель вкладок");
  } finally { await context.close(); }
});
