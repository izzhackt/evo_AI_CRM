"use strict";

// CJS-скрипт с runtime require-hook'ом (Module._extensions): компиляция .ts/.tsx на лету возможна только через require
// (тот же приём, что в today-static-render.cjs и requests-static-render.cjs).
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Настоящие страницы потока «tools» («Календарь», «База знаний» с разделами «Факты», «Документы» и «Шаблоны ответов», «Командный чат»
 * и прежние `/documents`, `/reply-snippets`, `/settings?section=facts`) в четырёх режимах: администратор, администратор
 * без cookie, просмотр роли с cookie, сотрудник с cookie. Подменены только границы страницы: актёр, cookie и читатели данных
 * (синтетика `tools-next-fixtures.cjs`); `page.tsx`, его проверки прав и выбор вида — настоящие. Данные ВЫДУМАНЫ и не являются
 * записями EVO.
 *
 *   node tests/e2e/tools-next-pages.cjs --json
 *     → stdout: JSON [{ name, html | rejected | redirect, factReads }] — разметка страницы без оболочки (для tests/ui-next-tools.test.mjs).
 *       Свойства ленивых входов нового вида проверяются на сериализацию (`assertFlightProps`): не сериализуются — бросает.
 */

const { existsSync, readFileSync } = require("node:fs");
const Module = require("node:module");
require("./next-dynamic-alias.cjs");
const { renderSettled } = require("./render-settled.cjs");
const { assertFlightProps } = require("./flight-props.cjs");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");
const fx = require("./tools-next-fixtures.cjs");

const ROOT = resolve(__dirname, "../..");
const compile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
for (const extension of [".ts", ".tsx"]) {
  Module._extensions[extension] = (module, filename) => { module._compile(compile(readFileSync(filename, "utf8")), filename); };
}
Module._extensions[".png"] = (module, filename) => { module.exports = { src: pathToFileURL(filename).href, width: 1843, height: 842 }; };
// CSS-модуль: имя класса — ключ.
Module._extensions[".css"] = (module) => {
  const classes = new Proxy({}, { get: (_target, key) => (key === "__esModule" ? true : key === "default" ? classes : typeof key === "string" ? key : undefined) });
  module.exports = classes;
};
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function patchedResolve(request, ...rest) {
  if (request === "server-only") return originalResolve.call(this, join(ROOT, "node_modules/server-only/empty.js"), ...rest);
  if (typeof request === "string" && request.startsWith("@/")) {
    const base = join(ROOT, "src", request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) if (existsSync(candidate)) return originalResolve.call(this, candidate, ...rest);
    return originalResolve.call(this, base, ...rest);
  }
  return originalResolve.call(this, request, ...rest);
};

const React = require("react");
const { createElement, cloneElement, isValidElement } = React;
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext, SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { ImageConfigContext } = require("next/dist/shared/lib/image-config-context.shared-runtime");
const { imageConfigDefault } = require("next/dist/shared/lib/image-config");

const routerStub = { back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {} };
/**
 * Формы «Фактов» берут номер запроса у `globalThis.crypto` во время отрисовки (как в браузере): при повторных отдачах `renderSettled`
 * они разошлись бы. Счётчик детерминирован и в начале каждой отдачи возвращается к нулю (`ResetRenderUuid` — корень дерева).
 */
let renderUuid = 0;
globalThis.crypto.randomUUID = () => `00000000-0000-4000-8000-${String(renderUuid++).padStart(12, "0")}`;
function ResetRenderUuid({ children }) { renderUuid = 0; return children; }

const withContexts = (node, pathname = "/knowledge", search = "") =>
  createElement(AppRouterContext.Provider, { value: routerStub },
    createElement(PathnameContext.Provider, { value: pathname },
      createElement(SearchParamsContext.Provider, { value: new URLSearchParams(search) },
        createElement(ImageConfigContext.Provider, { value: { ...imageConfigDefault, unoptimized: true } }, node))));

const AsyncFunction = (async () => {}).constructor;
/** Асинхронные серверные компоненты (`KnowledgeDocuments`, `KnowledgeSnippets`) Next читает сам; здесь — их результат в дерево. */
async function resolveServer(node) {
  if (Array.isArray(node)) return Promise.all(node.map(resolveServer));
  if (!isValidElement(node)) return node;
  if (typeof node.type === "function" && node.type instanceof AsyncFunction) return resolveServer(await node.type(node.props));
  const { children } = node.props;
  if (children === undefined) return node;
  const resolved = await resolveServer(children);
  return Array.isArray(resolved) ? cloneElement(node, undefined, ...resolved) : cloneElement(node, undefined, resolved);
}

const MODES = [
  // Имена сценариев прежние (их читают тесты); переключателя «Нового вида» больше нет — вид один для всех.
  ["admin-cookie", fx.ADMIN],
  ["admin-no-cookie", fx.ADMIN],
  ["preview-cookie", fx.PREVIEW],
  ["staff-cookie", fx.STAFF],
];

const guards = require(join(ROOT, "src/lib/platform-guards.ts"));
const calendarSource = require(join(ROOT, "src/lib/v3/calendar-source.ts"));
const knowledgeSource = require(join(ROOT, "src/lib/v3/knowledge-source.ts"));
const snippetsSource = require(join(ROOT, "src/lib/v3/reply-snippets-source.ts"));
const chatSource = require(join(ROOT, "src/lib/v3/team-chat-source.ts"));
const companyFacts = require(join(ROOT, "src/lib/v3/company-facts-source.ts"));
const supabaseConfig = require(join(ROOT, "src/lib/supabase/config.ts"));
require(join(ROOT, "src/lib/i18n.ts")).getLocale = async () => "ru";

calendarSource.readToday = async () => fx.TODAY;
calendarSource.readNowMinutes = async () => 670;
calendarSource.readCalendarWorkspace = async () => ({
  access: { caseTasks: true, staffTasks: true, tasks: true }, tasks: fx.WEEK, undatedNextCursor: null, cases: fx.CASE_OPTIONS, casesHaveMore: false, assignees: [],
});
calendarSource.readPersonalCalendarTaskTarget = async () => { throw new Error("harness: no task target"); };
knowledgeSource.readCompanyKnowledge = async () => ({
  folders: fx.FOLDERS.filter((folder) => folder.kind === "company").map((folder) => ({ id: folder.id, parentId: folder.parentId === "company" ? null : folder.parentId, name: folder.name, version: folder.version })),
  files: fx.FILES.filter((file) => file.kind === "company").map((file) => ({ id: file.id, folderId: file.folderId === "company" ? null : file.folderId, name: file.name, version: file.version, currentVersionId: file.currentVersionId, size: file.size, addedAt: file.addedAt })),
});
knowledgeSource.readKnowledgeStudents = async () => [{ id: fx.id("dddddddd", 41), name: "Айдана Сыдыкова" }];
knowledgeSource.readKnowledgeDocuments = async () => ({
  documents: fx.FILES.filter((file) => file.kind === "student").map((file) => ({ versionId: file.currentVersionId, caseId: fx.id("dddddddd", 41), name: file.name, size: file.size, addedAt: file.addedAt })), complete: true,
});
snippetsSource.readV3ReplySnippets = async () => fx.SNIPPETS.map((item) => item.snippet);
// Сколько раз страница прочитала факты: «Базе знаний» они нужны только во вкладке «Факты».
let factReads = 0;
companyFacts.readCompanyFacts = async () => { factReads += 1; return { status: "available", data: fx.COMPANY_FACTS }; };
supabaseConfig.getSupabasePublicConfig = () => ({ url: "http://127.0.0.1:9", publishableKey: "synthetic-harness-key" });
let chatFails = false;
chatSource.readV3TeamChatFeed = async () => {
  if (chatFails) throw new Error("synthetic read failure");
  return { page: fx.CHAT.page, channels: fx.CHAT.channels, participants: fx.CHAT.participants };
};

const page = (path) => require(join(ROOT, "src/app", "(staff)", path, "page.tsx")).default;
const SCREENS = [
  ["calendar", "calendar", {}, "/calendar", "view=week&date=2026-09-26"],
  ["knowledge-library", "knowledge", {}, "/knowledge", "area=internal"],
  ["knowledge-documents", "knowledge", { section: "documents" }, "/knowledge", "section=documents"],
  ["knowledge-snippets", "knowledge", { section: "snippets" }, "/knowledge", "section=snippets"],
  ["knowledge-facts", "knowledge", { section: "facts" }, "/knowledge", "section=facts"],
  // Прежний адрес «Настройки → Факты» (до 07.12.2026): страница настроек сразу уводит в «Базу знаний».
  ["settings-facts", "settings", { section: "facts" }, "/settings", "section=facts"],
  ["team-chat", "team-chat", { channel: "general" }, "/team-chat", "channel=general"],
  ["team-chat-failure", "team-chat", { channel: "general" }, "/team-chat", "channel=general", true],
  ["documents-page", "documents", {}, "/documents", ""],
  ["reply-snippets-page", "reply-snippets", {}, "/reply-snippets", ""],
];

async function renderAll(modes) {
  const RealDate = Date;
  const NOW = new RealDate(fx.NOW).getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(NOW); }
    static now() { return NOW; }
  };
  const out = [];
  try {
    for (const [mode, who] of modes) {
      guards.requireV3PageActor = async () => who;
      for (const [name, route, query, pathname, search, fails] of SCREENS) {
        chatFails = Boolean(fails);
        factReads = 0;
        const label = `${name}:${mode}`;
        try {
          const element = await page(route)({ searchParams: Promise.resolve(query) });
          const resolved = await resolveServer(element);
          if (who.systemRole === "admin" && !who.presentationRole) assertFlightProps(resolved.props, `${label}: ленивый вход`);
          out.push({ name: label, html: await renderSettled(createElement(ResetRenderUuid, null, withContexts(resolved, pathname, search))), factReads });
        } catch (error) {
          const text = String(error?.digest ?? error?.message ?? error);
          if (/NEXT_REDIRECT/u.test(text)) out.push({ name: label, redirect: text.split(";")[2] ?? text, factReads });
          else if (/knowledge_forbidden/u.test(text)) out.push({ name: label, rejected: "knowledge_forbidden", factReads });
          else throw error;
        }
      }
    }
  } finally {
    globalThis.Date = RealDate;
  }
  return out;
}

(async () => {
  if (process.argv.includes("--json")) process.stdout.write(JSON.stringify(await renderAll(MODES)));
  else throw new Error("usage: node tests/e2e/tools-next-pages.cjs --json");
})().catch((error) => { console.error(error); process.exit(1); });
